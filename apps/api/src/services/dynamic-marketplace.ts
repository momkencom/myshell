import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { inferToolRisk } from "@myshell/security";
import type {
  AppActionDefinition,
  AppActionParam,
  AppAuthMethod,
  AppManifestRecord,
  AppProtocol,
  OperationRisk,
} from "@myshell/contracts";
import {
  appAccounts,
  appInstallations,
  db,
  encryptSecretValue,
  decryptSecretValue,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  maskSecretValue,
} from "@myshell/database";
import {
  buildAuthHeadersForService,
  readResponseTextLimited,
  validateServiceEndpointUrl,
} from "../proxy-security.js";
import { fetchDirectService } from "../proxy-transport.js";
import {
  APP_ACTIONS,
  buildProviderActionRequest,
  type BuiltProviderActionRequest,
} from "./app-actions.js";
import { getOAuthProviderConfig, getOAuthProviderCredentials } from "./app-oauth.js";
import { ensureOfficialMarketplaceCatalogSeeded } from "./marketplace-seed.js";

const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const VALID_METHODS = new Set<AppActionDefinition["method"]>(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const VALID_AUTH_TYPES = new Set(["bearer_token", "oauth2", "github_app", "api_key", "basic", "none"]);

export interface DynamicMarketplaceAppRecord extends AppManifestRecord {
  catalogId?: string;
  isDynamic: boolean;
  isPublished: boolean;
  authType?: string;
  authStrategy?: "oauth2" | "github-app" | "token" | "api-key" | "basic" | "none";
  isOfficialOAuth?: boolean;
  oauthReady?: boolean;
}

export interface EndpointProbeResult {
  appId: string;
  targetBaseUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number;
  contentType?: string;
  error?: string;
  toolsCount: number;
  authType: string;
  checkedAt: string;
}

export interface PrivateCustomAppToolInput {
  name: string;
  labelAr?: string;
  description: string;
  descriptionAr?: string;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson?: Record<string, unknown>;
}

export interface PrivateCustomAppRecord {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  docsUrl: string | null;
  recommendedTransport: "direct-http" | "device-tunnel";
  authType: string;
  authHeaderName: string | null;
  baseUrl: string;
  iconUrl: string | null;
  protocols: AppProtocol[];
  createdAt: string;
  updatedAt: string;
  tools: Array<typeof marketplaceAppToolDefinitions.$inferSelect>;
  account: {
    id: string;
    accountLabel: string;
    endpointUrl: string;
    hasToken: boolean;
    tokenMasked: string | null;
    mcpEnabled: boolean;
    allowedRisks: OperationRisk[];
    requireApprovalFor: OperationRisk[];
    status: string;
  } | null;
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

export function mapDbAuthTypeToMethods(authType: string): AppAuthMethod[] {
  switch (authType) {
    case "oauth2":
    case "github_app":
      return ["oauth2"];
    case "api_key":
      return ["api-key"];
    case "basic":
      return ["basic"];
    case "none":
      return ["none"];
    case "bearer_token":
    default:
      return ["bearer-token"];
  }
}

export function mapDbAuthTypeToHeaderAuthType(authType?: string): "bearer" | "api-key" | "basic" | "none" {
  switch (authType) {
    case "api_key":
      return "api-key";
    case "basic":
      return "basic";
    case "none":
      return "none";
    case "oauth2":
    case "github_app":
    case "bearer_token":
    default:
      return "bearer";
  }
}

function mapAuthTypeToStrategy(
  authType: string,
  oauthCredsStrategy?: "oauth2" | "github-app",
): NonNullable<DynamicMarketplaceAppRecord["authStrategy"]> {
  if (oauthCredsStrategy) return oauthCredsStrategy;
  switch (authType) {
    case "github_app":
      return "github-app";
    case "oauth2":
      return "oauth2";
    case "api_key":
      return "api-key";
    case "basic":
      return "basic";
    case "none":
      return "none";
    case "bearer_token":
    default:
      return "token";
  }
}

function normalizeRisk(raw: string | undefined): OperationRisk {
  if (raw && VALID_RISKS.has(raw as OperationRisk)) {
    return raw as OperationRisk;
  }
  return "read";
}

function normalizeMethod(raw: string | undefined): AppActionDefinition["method"] {
  const upper = (raw ?? "POST").toUpperCase();
  if (VALID_METHODS.has(upper as AppActionDefinition["method"])) {
    return upper as AppActionDefinition["method"];
  }
  return "POST";
}

function extractParamsFromSchema(schema: Record<string, unknown> | null | undefined): AppActionParam[] {
  if (!schema || typeof schema !== "object") return [];
  const props = schema["properties"];
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  const requiredSet = new Set(
    Array.isArray(schema["required"])
      ? schema["required"].filter((item): item is string => typeof item === "string")
      : [],
  );

  const params: AppActionParam[] = [];
  for (const [key, rawDef] of Object.entries(props as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(key)) continue;
    const def = (rawDef && typeof rawDef === "object" ? rawDef : {}) as Record<string, unknown>;
    const desc = typeof def["description"] === "string" ? def["description"] : key;
    const labelAr = typeof def["labelAr"] === "string" && def["labelAr"].trim() ? def["labelAr"].trim() : desc;
    const example =
      typeof def["example"] === "string"
        ? def["example"]
        : typeof def["default"] === "string"
          ? def["default"]
          : "";
    const typeLabel = typeof def["type"] === "string" ? def["type"] : "string";
    params.push({
      key,
      labelEn: desc.length <= 64 ? desc : key,
      labelAr: labelAr.length <= 64 ? labelAr : key,
      placeholder: example || (typeLabel === "object" ? "{}" : key),
      required: requiredSet.has(key),
      multiline: Boolean(def["multiline"]) || typeLabel === "object" || typeLabel === "array",
    });
  }
  return params;
}

function loadToolsMapForApps(appIds: string[]): Map<string, Array<typeof marketplaceAppToolDefinitions.$inferSelect>> {
  const toolsByAppId = new Map<string, Array<typeof marketplaceAppToolDefinitions.$inferSelect>>();
  if (appIds.length === 0) return toolsByAppId;
  const idSet = new Set(appIds);
  const tools = db.select().from(marketplaceAppToolDefinitions).all();
  for (const tool of tools) {
    if (!idSet.has(tool.appId)) continue;
    const list = toolsByAppId.get(tool.appId) ?? [];
    list.push(tool);
    toolsByAppId.set(tool.appId, list);
  }
  return toolsByAppId;
}

function readGlobalPublishedDbRows(): {
  apps: Array<typeof marketplaceAppCatalog.$inferSelect>;
  toolsByAppId: Map<string, Array<typeof marketplaceAppToolDefinitions.$inferSelect>>;
} {
  ensureOfficialMarketplaceCatalogSeeded(false);
  try {
    const apps = db
      .select()
      .from(marketplaceAppCatalog)
      .where(
        and(
          eq(marketplaceAppCatalog.visibility, "global"),
          isNull(marketplaceAppCatalog.ownerUid),
          eq(marketplaceAppCatalog.isPublished, true),
        ),
      )
      .all();
    return {
      apps,
      toolsByAppId: loadToolsMapForApps(apps.map((a) => a.id)),
    };
  } catch {
    return { apps: [], toolsByAppId: new Map() };
  }
}

function readPrivateUserDbRow(
  ownerUid: string,
  appIdOrSlug: string,
): {
  app?: typeof marketplaceAppCatalog.$inferSelect;
  tools: Array<typeof marketplaceAppToolDefinitions.$inferSelect>;
} {
  const key = appIdOrSlug.trim();
  const slugKey = normalizeSlug(key);
  try {
    const row = db
      .select()
      .from(marketplaceAppCatalog)
      .where(
        and(
          eq(marketplaceAppCatalog.ownerUid, ownerUid),
          eq(marketplaceAppCatalog.visibility, "private"),
          or(eq(marketplaceAppCatalog.id, key), eq(marketplaceAppCatalog.slug, slugKey || key)),
        ),
      )
      .limit(1)
      .get();
    if (!row) return { tools: [] };
    const tools = db
      .select()
      .from(marketplaceAppToolDefinitions)
      .where(eq(marketplaceAppToolDefinitions.appId, row.id))
      .all();
    return { app: row, tools };
  } catch {
    return { tools: [] };
  }
}

function parseProtocols(_raw: unknown): AppProtocol[] {
  // Dynamic marketplace entries represent MCP servers exclusively.
  return ["mcp"];
}

function parseAuthMethods(raw: unknown, authType: string): AppAuthMethod[] {
  const allowed = new Set<AppAuthMethod>(["api-key", "bearer-token", "oauth2", "basic", "none"]);
  if (Array.isArray(raw)) {
    const list = raw.filter((v): v is AppAuthMethod => typeof v === "string" && allowed.has(v as AppAuthMethod));
    if (list.length > 0) return list;
  }
  return mapDbAuthTypeToMethods(authType);
}

function dbRowToManifest(
  row: typeof marketplaceAppCatalog.$inferSelect,
  tools: Array<typeof marketplaceAppToolDefinitions.$inferSelect>,
): DynamicMarketplaceAppRecord {
  const isPrivate = row.visibility === "private" || Boolean(row.ownerUid);
  const slug = normalizeSlug(row.slug) || row.id;
  const category = row.category.trim().toLowerCase().replace(/\s+/g, "-") || "developer-tools";
  const protocols = parseProtocols(row.protocolsJson);
  const baseAuthMethods = parseAuthMethods(row.authMethodsJson, row.authType);
  const capabilities =
    Array.isArray(row.capabilitiesJson) && row.capabilitiesJson.length > 0
      ? row.capabilitiesJson.filter((c): c is string => typeof c === "string" && Boolean(c.trim()))
      : tools.length > 0
        ? tools.slice(0, 8).map((t) => t.name)
        : ["tools.list", "tools.call"];

  const provider = isPrivate ? undefined : getOAuthProviderConfig(slug);
  const creds = provider ? getOAuthProviderCredentials(provider) : null;
  const isOfficialOAuth =
    !isPrivate && (row.authType === "oauth2" || row.authType === "github_app" || Boolean(provider));
  const authMethods =
    isOfficialOAuth && !baseAuthMethods.includes("oauth2")
      ? (["oauth2", ...baseAuthMethods] as AppAuthMethod[])
      : baseAuthMethods;

  return {
    catalogId: row.id,
    id: slug,
    name: row.name,
    publisher: row.publisher || (isPrivate ? "Private Custom App" : "MyShell"),
    category,
    description: row.description,
    icon: row.iconUrl?.trim() || "braces",
    protocols,
    authMethods,
    capabilities,
    featured: Boolean(row.featured),
    defaultBaseUrl: row.baseUrl,
    ...(row.docsUrl ? { docsUrl: row.docsUrl } : {}),
    recommendedTransport: row.recommendedTransport === "device-tunnel" ? "device-tunnel" : "direct-http",
    ...(Array.isArray(row.plannedTriggersJson) && row.plannedTriggersJson.length > 0
      ? { plannedTriggers: row.plannedTriggersJson }
      : {}),
    visibility: isPrivate ? "private" : "global",
    isPrivate,
    ownerUid: row.ownerUid ?? null,
    ...(row.authHeaderName ? { authHeaderName: row.authHeaderName } : {}),
    isDynamic: true,
    isPublished: Boolean(row.isPublished),
    authType: row.authType,
    isOfficialOAuth,
    oauthReady: isOfficialOAuth ? Boolean(creds) : false,
    authStrategy: mapAuthTypeToStrategy(row.authType, creds?.authStrategy),
    toolsCount: tools.length,
  };
}

function dbToolToActionDefinition(
  appSlug: string,
  tool: typeof marketplaceAppToolDefinitions.$inferSelect,
): AppActionDefinition {
  const cleanName =
    tool.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || tool.id;
  const actionId = tool.actionKey?.trim() || `${appSlug}.${cleanName}`;
  return {
    id: actionId,
    appId: appSlug,
    labelEn: tool.name,
    labelAr: tool.labelAr?.trim() || tool.name,
    descriptionEn: tool.description || tool.name,
    descriptionAr: tool.descriptionAr?.trim() || tool.description || tool.name,
    risk: normalizeRisk(tool.riskLevel),
    method: normalizeMethod(tool.method),
    defaultPath: tool.path || "/",
    params: extractParamsFromSchema(tool.parametersSchemaJson),
    ...(typeof tool.mcpToolName === "string" && tool.mcpToolName.trim() ? { mcpToolName: tool.mcpToolName } : {}),
    ...(tool.mcpToolName && tool.parametersSchemaJson && typeof tool.parametersSchemaJson === "object" && !Array.isArray(tool.parametersSchemaJson) ? { mcpInputSchema: tool.parametersSchemaJson as Record<string, unknown> } : {}),
  };
}

/**
 * Returns the global published Marketplace catalog strictly from SQLite.
 */
export function getUnifiedMarketplaceApps(): DynamicMarketplaceAppRecord[] {
  const { apps, toolsByAppId } = readGlobalPublishedDbRows();
  return apps
    .map((row) => dbRowToManifest(row, toolsByAppId.get(row.id) ?? []))
    .sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
}

/**
 * Resolves a published global app manifest OR (when viewerUid is supplied)
 * an owner-scoped private custom app manifest.
 */
export function getUnifiedAppManifest(
  appIdOrSlug: string,
  viewerUid?: string,
): DynamicMarketplaceAppRecord | undefined {
  const key = appIdOrSlug.trim().toLowerCase();
  if (!key) return undefined;
  const globalMatch = getUnifiedMarketplaceApps().find(
    (app) => app.id.toLowerCase() === key || app.catalogId?.toLowerCase() === key,
  );
  if (globalMatch) return globalMatch;

  if (viewerUid) {
    const priv = readPrivateUserDbRow(viewerUid, appIdOrSlug);
    if (priv.app) {
      return dbRowToManifest(priv.app, priv.tools);
    }
  }
  return undefined;
}

/**
 * Returns database-defined actions for a published global app or an owner's private custom app.
 */
export function getUnifiedAppActions(appIdOrSlug: string, viewerUid?: string): AppActionDefinition[] {
  const key = appIdOrSlug.trim().toLowerCase();
  if (!key) return [];

  const { apps, toolsByAppId } = readGlobalPublishedDbRows();
  const matchedGlobal = apps.find(
    (row) => normalizeSlug(row.slug) === key || row.id.toLowerCase() === key,
  );
  if (matchedGlobal) {
    const slug = normalizeSlug(matchedGlobal.slug) || matchedGlobal.id;
    const tools = toolsByAppId.get(matchedGlobal.id) ?? [];
    return tools.map((tool) => dbToolToActionDefinition(slug, tool));
  }

  if (viewerUid) {
    const priv = readPrivateUserDbRow(viewerUid, appIdOrSlug);
    if (priv.app) {
      const slug = normalizeSlug(priv.app.slug) || priv.app.id;
      return priv.tools.map((tool) => dbToolToActionDefinition(slug, tool));
    }
  }

  return [];
}

function validateSafePathValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\") || /[\r\n\0?#]/.test(trimmed)) {
    return null;
  }
  return encodeURIComponent(trimmed);
}

/**
 * Builds a validated HTTP request strictly from DB-backed app actions.
 * Preserves specialized vendor request shaping (e.g. Linear GraphQL, MCP JSON-RPC,
 * GitHub/Notion headers) when a seeded tool keeps its original actionKey/method/path.
 */
export function buildUnifiedActionRequest(
  appId: string,
  actionId: string,
  rawParams: Record<string, unknown> = {},
  viewerUid?: string,
): BuiltProviderActionRequest {
  const manifest = getUnifiedAppManifest(appId, viewerUid);
  if (!manifest) {
    return { ok: false, error: "app-not-found" };
  }
  const actions = getUnifiedAppActions(appId, viewerUid);
  const action = actions.find((item) => item.id === actionId);
  if (!action) {
    return { ok: false, error: "app-action-not-found" };
  }

  if (action.mcpToolName) {
    for (const param of action.params) {
      if (param.required && (rawParams[param.key] === undefined || rawParams[param.key] === null || rawParams[param.key] === "")) {
        return { ok: false, error: `missing-param:${param.key}` };
      }
    }
    return {
      ok: true,
      action,
      method: "POST",
      path: "/",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
      mcpToolName: action.mcpToolName,
      ...(action.mcpInputSchema ? { mcpInputSchema: action.mcpInputSchema } : {}),
      body: rawParams,
    };
  }

  // If this DB action matches an unmodified built-in action template, use its
  // specialized GraphQL / JSON-RPC / vendor header builder.
  const builtInTemplate = APP_ACTIONS.find(
    (tpl) => tpl.appId === manifest.id && tpl.id === action.id,
  );
  if (
    builtInTemplate &&
    builtInTemplate.method === action.method &&
    builtInTemplate.defaultPath === action.defaultPath
  ) {
    return buildProviderActionRequest(manifest.id, action.id, rawParams);
  }

  for (const param of action.params) {
    if (!param.required) continue;
    const val = rawParams[param.key];
    if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
      return { ok: false, error: `missing-param:${param.key}` };
    }
  }

  const usedInPath = new Set<string>();
  let resolvedPath = action.defaultPath.startsWith("/")
    ? action.defaultPath
    : `/${action.defaultPath}`;

  if (
    resolvedPath.includes("..") ||
    resolvedPath.includes("\\") ||
    resolvedPath.includes("://") ||
    /[\r\n\0]/.test(resolvedPath)
  ) {
    return { ok: false, error: "invalid-action-path" };
  }

  const paramTokenRe = /:([a-zA-Z0-9_]+)/g;
  const matches = [...resolvedPath.matchAll(paramTokenRe)];
  for (const match of matches) {
    const paramName = match[1];
    if (!paramName) continue;
    const rawVal = rawParams[paramName];
    const encoded =
      typeof rawVal === "string" || typeof rawVal === "number"
        ? validateSafePathValue(String(rawVal))
        : null;
    if (!encoded) {
      return { ok: false, error: `invalid-param:${paramName}` };
    }
    resolvedPath = resolvedPath.replace(match[0], encoded);
    usedInPath.add(paramName);
  }

  // Also support OpenAPI-style {param} placeholders
  const braceTokenRe = /\{([a-zA-Z0-9_]+)\}/g;
  const braceMatches = [...resolvedPath.matchAll(braceTokenRe)];
  for (const match of braceMatches) {
    const paramName = match[1];
    if (!paramName) continue;
    const rawVal = rawParams[paramName];
    const encoded =
      typeof rawVal === "string" || typeof rawVal === "number"
        ? validateSafePathValue(String(rawVal))
        : null;
    if (!encoded) {
      return { ok: false, error: `invalid-param:${paramName}` };
    }
    resolvedPath = resolvedPath.replace(match[0], encoded);
    usedInPath.add(paramName);
  }

  const remaining: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawParams)) {
    if (usedInPath.has(key) || val === undefined) continue;
    if (typeof val === "string" && (val.trim().startsWith("{") || val.trim().startsWith("["))) {
      try {
        remaining[key] = JSON.parse(val);
        continue;
      } catch {
        // pass raw string if not JSON
      }
    }
    remaining[key] = val;
  }

  const headers: Record<string, string> = {
    Accept: manifest.id === "github" ? "application/vnd.github+json" : "application/json",
    ...(manifest.id === "github" ? { "X-GitHub-Api-Version": "2022-11-28" } : {}),
    ...(manifest.id === "notion" ? { "Notion-Version": "2022-06-28" } : {}),
  };

  if (action.method === "GET" || action.method === "DELETE") {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(remaining)) {
      if (v === null || v === "") continue;
      qs.set(k, typeof v === "string" ? v : JSON.stringify(v));
    }
    const qsStr = qs.toString();
    if (qsStr) {
      resolvedPath += (resolvedPath.includes("?") ? "&" : "?") + qsStr;
    }
    return {
      ok: true,
      action,
      method: action.method,
      path: resolvedPath,
      headers,
    };
  }

  return {
    ok: true,
    action,
    method: action.method,
    path: resolvedPath,
    headers,
    ...(Object.keys(remaining).length > 0 ? { body: remaining } : {}),
  };
}

/**
 * Performs a real server-side SSRF-safe reachability probe against a
 * Marketplace catalog app's configured baseUrl using DNS-pinned fetch.
 */
export async function probeMarketplaceAppEndpoint(
  appId: string,
  expectedOwnerUid?: string,
): Promise<EndpointProbeResult | null> {
  const row = expectedOwnerUid
    ? db
        .select()
        .from(marketplaceAppCatalog)
        .where(
          and(
            eq(marketplaceAppCatalog.id, appId),
            eq(marketplaceAppCatalog.ownerUid, expectedOwnerUid),
            eq(marketplaceAppCatalog.visibility, "private"),
          ),
        )
        .limit(1)
        .get()
    : db
        .select()
        .from(marketplaceAppCatalog)
        .where(and(eq(marketplaceAppCatalog.id, appId), eq(marketplaceAppCatalog.visibility, "global")))
        .limit(1)
        .get();
  if (!row) return null;

  const tools = db
    .select({ id: marketplaceAppToolDefinitions.id })
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.appId, row.id))
    .all();

  const checkedAt = new Date().toISOString();
  const urlCheck = validateServiceEndpointUrl(row.baseUrl, "direct-http");
  if (!urlCheck.ok) {
    return {
      appId: row.id,
      targetBaseUrl: row.baseUrl,
      reachable: false,
      httpStatus: null,
      latencyMs: 0,
      error: urlCheck.error,
      toolsCount: tools.length,
      authType: row.authType,
      checkedAt,
    };
  }

  const startedAt = Date.now();
  try {
    let result = await fetchDirectService(urlCheck.url.toString(), {
      method: "HEAD",
      headers: { Accept: "application/json, */*" },
      signal: AbortSignal.timeout(5_000),
      maxResponseBytes: 16 * 1024,
    });
    if (result.response.status === 405) {
      await readResponseTextLimited(result.response, 4 * 1024).catch(() => {});
      result = await fetchDirectService(urlCheck.url.toString(), {
        method: "GET",
        headers: { Accept: "application/json, */*" },
        signal: AbortSignal.timeout(5_000),
        maxResponseBytes: 16 * 1024,
      });
    }
    const contentType = result.response.headers.get("content-type") ?? undefined;
    await readResponseTextLimited(result.response, 4 * 1024).catch(() => {});
    const latencyMs = Date.now() - startedAt;
    return {
      appId: row.id,
      targetBaseUrl: row.baseUrl,
      reachable: result.response.status < 500,
      httpStatus: result.response.status,
      latencyMs,
      ...(contentType ? { contentType } : {}),
      toolsCount: tools.length,
      authType: row.authType,
      checkedAt,
    };
  } catch (err) {
    return {
      appId: row.id,
      targetBaseUrl: row.baseUrl,
      reachable: false,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "endpoint-probe-failed",
      toolsCount: tools.length,
      authType: row.authType,
      checkedAt,
    };
  }
}

export type McpToolsPageCollection =
  | { ok: true; tools: unknown[] }
  | { ok: false; error: string };

/**
 * Collects a complete, bounded tools/list cursor chain. The callback owns
 * transport; this helper validates JSON-RPC page identity and pagination.
 */
export async function collectMcpToolsPages(
  sendPage: (cursor: string | undefined, requestId: number) => Promise<unknown>,
): Promise<McpToolsPageCollection> {
  const tools: unknown[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let page = 0;

  do {
    page++;
    if (page > 10 || tools.length >= 50) {
      return { ok: false, error: "mcp-tools-list-pagination-limit-exceeded" };
    }
    const response = await sendPage(cursor, 1 + page);
    if (!response || typeof response !== "object" || Array.isArray(response)) {
      return { ok: false, error: "mcp-tools-list-failed" };
    }
    const rpc = response as Record<string, unknown>;
    const result = rpc["result"] as Record<string, unknown> | undefined;
    if (rpc["id"] !== 1 + page || rpc["error"] ||
        !result || typeof result !== "object" || Array.isArray(result) ||
        !Array.isArray(result["tools"])) {
      return { ok: false, error: "mcp-tools-list-failed" };
    }
    const pageTools = result["tools"] as unknown[];
    if (tools.length + pageTools.length > 50) {
      return { ok: false, error: "mcp-tools-list-tool-limit-exceeded" };
    }
    tools.push(...pageTools);
    const nextCursor = result["nextCursor"];
    if (nextCursor === undefined || nextCursor === null || nextCursor === "") {
      cursor = undefined;
    } else if (typeof nextCursor !== "string" || nextCursor.length > 2048 || seenCursors.has(nextCursor)) {
      return { ok: false, error: "mcp-tools-list-invalid-cursor" };
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  } while (cursor);

  return { ok: true, tools };
}

/**
 * Performs an MCP Streamable HTTP initialize + tools/list handshake for a
 * global Marketplace app. Only direct-http is supported here; private-network
 * targets must use an explicitly implemented device relay, never cloud fetch.
 */
export interface McpHandshakeTransportResponse {
  parsed: unknown;
  sessionId?: string;
}

export async function performMcpToolsHandshake(
  send: (payload: Record<string, unknown>, sessionId?: string, protocolVersion?: string) => Promise<McpHandshakeTransportResponse>,
  notify: (sessionId: string | undefined, protocolVersion: string) => Promise<void>,
): Promise<{ ok: true; tools: unknown[]; sessionId?: string; protocolVersion: string } | { ok: false; error: string }> {
  try {
    const initialized = await send({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "MyShell Marketplace", version: "1.0.0" } },
    });
    const initResponse = initialized.parsed as Record<string, unknown> | undefined;
    if (!initResponse || initResponse["id"] !== 1 || initResponse["error"]) return { ok: false, error: "mcp-initialize-failed" };
    const initResult = initResponse["result"] as Record<string, unknown> | undefined;
    if (!initResult || typeof initResult !== "object" || typeof initResult["protocolVersion"] !== "string") {
      return { ok: false, error: "mcp-initialize-invalid-result" };
    }
    const sessionId = initialized.sessionId;
    const protocolVersion = initResult["protocolVersion"] as string;
    await notify(sessionId, protocolVersion);
    const collection = await collectMcpToolsPages(async (cursor, requestId) => {
      const listed = await send({
        jsonrpc: "2.0", id: requestId, method: "tools/list", params: cursor ? { cursor } : {},
      }, sessionId, protocolVersion);
      return listed.parsed;
    });
    if (!collection.ok) return collection;
    return { ok: true, tools: collection.tools, ...(sessionId ? { sessionId } : {}), protocolVersion };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 240) : "mcp-discovery-failed" };
  }
}

export async function discoverAdminMarketplaceMcpTools(appId: string): Promise<{
  ok: boolean;
  message: string;
  toolsCount: number;
  discoveredAt: string | null;
}> {
  const row = db
    .select()
    .from(marketplaceAppCatalog)
    .where(and(
      eq(marketplaceAppCatalog.id, appId),
      eq(marketplaceAppCatalog.visibility, "global"),
      isNull(marketplaceAppCatalog.ownerUid),
    ))
    .limit(1)
    .get();
  if (!row) return { ok: false, message: "app-not-found", toolsCount: 0, discoveredAt: null };

  const now = new Date().toISOString();
  const fail = (message: string) => {
    db.update(marketplaceAppCatalog)
      .set({ mcpDiscoveryStatus: "error", mcpDiscoveryError: message.slice(0, 240), updatedAt: now })
      .where(eq(marketplaceAppCatalog.id, row.id))
      .run();
    return { ok: false, message, toolsCount: 0, discoveredAt: null };
  };

  if (row.recommendedTransport !== "direct-http") {
    return fail("mcp-device-tunnel-discovery-not-supported");
  }
  const checked = validateServiceEndpointUrl(row.baseUrl, "direct-http");
  if (!checked.ok) return fail(checked.error);
  if (row.authType === "oauth2" || row.authType === "github_app") {
    return fail("mcp-oauth-credential-flow-not-configured");
  }

  let token: string | undefined;
  if (row.mcpAuthTokenCiphertext && row.mcpAuthTokenIv && row.mcpAuthTokenAuthTag) {
    try {
      token = decryptSecretValue({
        ciphertext: row.mcpAuthTokenCiphertext,
        iv: row.mcpAuthTokenIv,
        authTag: row.mcpAuthTokenAuthTag,
      });
    } catch {
      return fail("mcp-credential-decryption-failed");
    }
  }
  if (row.authType !== "none" && !token) return fail("mcp-auth-credential-required");

  const authType = row.authType === "api_key" ? "api-key" : row.authType === "basic" ? "basic" : row.authType === "none" ? "none" : "bearer";
  const headers = {
    ...buildAuthHeadersForService(authType, token, row.authHeaderName ?? undefined),
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
  };
  const send = async (payload: Record<string, unknown>, sessionId?: string, protocolVersion?: string) => {
    const requestHeaders = {
      ...headers,
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      ...(protocolVersion ? { "MCP-Protocol-Version": protocolVersion } : {}),
    };
    const result = await fetchDirectService(checked.url.toString(), {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12_000),
      maxResponseBytes: 256 * 1024,
    });
    if (result.truncated) throw new Error("mcp-response-too-large");
    if (result.response.status < 200 || result.response.status >= 300) {
      await readResponseTextLimited(result.response, 2 * 1024).catch(() => {});
      throw new Error(`mcp-http-${result.response.status}`);
    }
    const content = await readResponseTextLimited(result.response, 256 * 1024);
    if (content.truncated) throw new Error("mcp-response-too-large");
    const contentType = result.response.headers.get("content-type") ?? "";
    let parsed: unknown;
    if (contentType.includes("text/event-stream")) {
      const data = content.text.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).filter(Boolean);
      for (const item of data) {
        try {
          const candidate = JSON.parse(item) as Record<string, unknown>;
          if (candidate["jsonrpc"] === "2.0") { parsed = candidate; break; }
        } catch { /* ignore SSE comments and non-JSON data frames */ }
      }
    } else if (content.text.trim()) {
      try { parsed = JSON.parse(content.text); } catch { throw new Error("mcp-invalid-json-response"); }
    }
    return { parsed, sessionId: result.response.headers.get("mcp-session-id") ?? sessionId };
  };

  try {
    const handshake = await performMcpToolsHandshake(send, async (sessionId, protocolVersion) => {
      const notificationHeaders = {
        ...headers,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
        "MCP-Protocol-Version": protocolVersion,
      };
      const notification = await fetchDirectService(checked.url.toString(), {
        method: "POST",
        headers: notificationHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        signal: AbortSignal.timeout(8_000),
        maxResponseBytes: 8 * 1024,
      });
      if (notification.response.status < 200 || notification.response.status >= 300) {
        throw new Error(`mcp-initialized-notification-http-${notification.response.status}`);
      }
    });
    if (!handshake.ok) return fail(handshake.error);
    const discoveredItems = handshake.tools;

    const discovered = discoveredItems.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const tool = item as Record<string, unknown>;
      const name = typeof tool["name"] === "string" ? tool["name"].trim() : "";
      if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) return [];
      const inputSchema = tool["inputSchema"];
      const schema = inputSchema && typeof inputSchema === "object" && !Array.isArray(inputSchema)
        ? inputSchema as Record<string, unknown>
        : { type: "object", properties: {} };
      if (JSON.stringify(schema).length > 64 * 1024) return [];
      const description = typeof tool["description"] === "string" ? tool["description"].slice(0, 2000) : name;
      return [{ name, description, schema }];
    });
    if (discovered.length === 0 && discoveredItems.length > 0) {
      return fail("mcp-tools-list-invalid-tools");
    }
    const uniqueNames = new Set<string>();
    const uniqueActionKeys = new Set<string>();
    for (const tool of discovered) {
      const actionKey = `${normalizeSlug(row.slug)}.${tool.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").slice(0, 48)}`;
      if (uniqueNames.has(tool.name) || uniqueActionKeys.has(actionKey)) {
        return fail("mcp-tools-list-duplicate-tool-name");
      }
      uniqueNames.add(tool.name);
      uniqueActionKeys.add(actionKey);
    }
    db.transaction((trx) => {
      trx.delete(marketplaceAppToolDefinitions).where(eq(marketplaceAppToolDefinitions.appId, row.id)).run();
      for (const tool of discovered) {
        const actionKey = `${normalizeSlug(row.slug)}.${tool.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").slice(0, 48)}`;
        trx.insert(marketplaceAppToolDefinitions).values({
          id: `tool-${randomUUID().slice(0, 12)}`,
          appId: row.id,
          actionKey,
          mcpToolName: tool.name,
          name: tool.name.slice(0, 80),
          description: tool.description,
          method: "POST",
          path: "/",
          parametersSchemaJson: tool.schema,
          riskLevel: inferToolRisk(tool.name),
        }).run();
      }
      trx.update(marketplaceAppCatalog).set({
        mcpDiscoveryStatus: "ready",
        mcpDiscoveredAt: now,
        mcpDiscoveryError: null,
        // Capabilities describe protocol operations, not individual discovered tool names.
        capabilitiesJson: ["tools.list", "tools.call"],
        updatedAt: now,
      }).where(eq(marketplaceAppCatalog.id, row.id)).run();
    });
    return { ok: true, message: `discovered-${discovered.length}-mcp-tools`, toolsCount: discovered.length, discoveredAt: now };
  } catch (error) {
    return fail(error instanceof Error ? error.message.slice(0, 240) : "mcp-discovery-failed");
  }
}

export const ADMIN_MCP_REFRESH_INTERVAL_MS = 5 * 60_000;
const ADMIN_MCP_REFRESH_SUCCESS_INTERVAL_MS = 6 * 60 * 60_000;
const ADMIN_MCP_REFRESH_RETRY_INTERVAL_MS = 15 * 60_000;
const ADMIN_MCP_REFRESH_PENDING_GRACE_MS = 2 * 60_000;
const ADMIN_MCP_REFRESH_STALE_CLAIM_MS = 15 * 60_000;
const ADMIN_MCP_REFRESH_BATCH_SIZE = 3;
let adminMcpRefreshRunning = false;

/**
 * Refreshes a bounded batch of global MCP catalog apps whose discovery is due.
 * Conditional SQLite updates claim each app across API processes. A failed
 * discovery preserves the last known tools and is retried after a backoff.
 */
export async function refreshDueAdminMarketplaceMcpTools(now = Date.now()): Promise<{
  checked: number;
  refreshed: number;
  failed: number;
  skipped: number;
}> {
  if (adminMcpRefreshRunning) return { checked: 0, refreshed: 0, failed: 0, skipped: 1 };
  adminMcpRefreshRunning = true;
  const nowIso = new Date(now).toISOString();
  try {
    const apps = db.select().from(marketplaceAppCatalog)
      .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
      .all();
    const due = apps.filter((app) => {
      if (app.recommendedTransport !== "direct-http") return false;
      const updatedAt = Date.parse(app.updatedAt);
      const discoveredAt = app.mcpDiscoveredAt ? Date.parse(app.mcpDiscoveredAt) : 0;
      if (app.mcpDiscoveryStatus === "discovering") {
        return !Number.isFinite(updatedAt) || now - updatedAt >= ADMIN_MCP_REFRESH_STALE_CLAIM_MS;
      }
      if (app.mcpDiscoveryStatus === "ready") {
        return !Number.isFinite(discoveredAt) || now - discoveredAt >= ADMIN_MCP_REFRESH_SUCCESS_INTERVAL_MS;
      }
      if (app.mcpDiscoveryStatus === "error") {
        return !Number.isFinite(updatedAt) || now - updatedAt >= ADMIN_MCP_REFRESH_RETRY_INTERVAL_MS;
      }
      return !Number.isFinite(updatedAt) || now - updatedAt >= ADMIN_MCP_REFRESH_PENDING_GRACE_MS;
    }).slice(0, ADMIN_MCP_REFRESH_BATCH_SIZE);

    let refreshed = 0;
    let failed = 0;
    let skipped = 0;
    for (const app of due) {
      const claim = db.update(marketplaceAppCatalog)
        .set({ mcpDiscoveryStatus: "discovering", mcpDiscoveryError: null, updatedAt: nowIso })
        .where(and(
          eq(marketplaceAppCatalog.id, app.id),
          eq(marketplaceAppCatalog.mcpDiscoveryStatus, app.mcpDiscoveryStatus),
          eq(marketplaceAppCatalog.updatedAt, app.updatedAt),
        )).run();
      if (claim.changes !== 1) {
        skipped++;
        continue;
      }
      const result = await discoverAdminMarketplaceMcpTools(app.id);
      if (result.ok) refreshed++;
      else failed++;
    }
    return { checked: due.length, refreshed, failed, skipped };
  } finally {
    adminMcpRefreshRunning = false;
  }
}

// --- Per-User Private Custom Apps (Strictly Owner-Isolated) ---

export function listPrivateCustomApps(ownerUid: string): PrivateCustomAppRecord[] {
  const apps = db
    .select()
    .from(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.ownerUid, ownerUid), eq(marketplaceAppCatalog.visibility, "private")))
    .orderBy(desc(marketplaceAppCatalog.updatedAt))
    .all();

  if (apps.length === 0) return [];
  const toolsByApp = loadToolsMapForApps(apps.map((a) => a.id));
  const accounts = db.select().from(appAccounts).where(eq(appAccounts.userUid, ownerUid)).all();
  const accountByAppId = new Map<string, typeof appAccounts.$inferSelect>();
  for (const acc of accounts) {
    if (!accountByAppId.has(acc.appId)) {
      accountByAppId.set(acc.appId, acc);
    }
  }

  return apps.map((row) => {
    const slug = normalizeSlug(row.slug) || row.id;
    const acc = accountByAppId.get(slug) ?? accountByAppId.get(row.id) ?? null;
    return {
      id: row.id,
      slug,
      name: row.name,
      category: row.category,
      description: row.description,
      docsUrl: row.docsUrl,
      recommendedTransport: row.recommendedTransport === "device-tunnel" ? "device-tunnel" : "direct-http",
      authType: row.authType,
      authHeaderName: row.authHeaderName,
      baseUrl: row.baseUrl,
      iconUrl: row.iconUrl,
      protocols: parseProtocols(row.protocolsJson),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      tools: toolsByApp.get(row.id) ?? [],
      account: acc
        ? {
            id: acc.id,
            accountLabel: acc.accountLabel,
            endpointUrl: acc.endpointUrl,
            hasToken: Boolean(acc.accessTokenCiphertext),
            tokenMasked: acc.tokenMasked,
            mcpEnabled: Boolean(acc.mcpEnabled),
            allowedRisks: Array.isArray(acc.allowedRisksJson) ? (acc.allowedRisksJson as OperationRisk[]) : ["read"],
            requireApprovalFor: Array.isArray(acc.requireApprovalForJson)
              ? (acc.requireApprovalForJson as OperationRisk[])
              : ["write", "destructive", "privileged"],
            status: acc.status,
          }
        : null,
    };
  });
}

export function upsertPrivateCustomApp(input: {
  ownerUid: string;
  id?: string;
  slug: string;
  name: string;
  category?: string;
  description?: string;
  docsUrl?: string;
  recommendedTransport?: "direct-http" | "device-tunnel";
  authType?: string;
  authHeaderName?: string;
  baseUrl: string;
  iconUrl?: string;
  protocols?: AppProtocol[];
  accountLabel?: string;
  token?: string;
  mcpEnabled?: boolean;
  allowedRisks?: OperationRisk[];
  requireApprovalFor?: OperationRisk[];
  tools?: PrivateCustomAppToolInput[];
}): PrivateCustomAppRecord {
  const cleanSlug = normalizeSlug(input.slug);
  if (!cleanSlug) throw new Error("invalid-app-slug");
  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) throw new Error("app-name-required");

  const transport =
    input.recommendedTransport === "device-tunnel" ? "device-tunnel" : "direct-http";
  const urlCheck = validateServiceEndpointUrl(input.baseUrl.trim(), transport);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error || "invalid-base-url");
  }
  const baseUrlNormalized = urlCheck.url.toString().replace(/\/+$/, "");

  const cleanAuthType =
    input.authType && VALID_AUTH_TYPES.has(input.authType) && input.authType !== "oauth2" && input.authType !== "github_app"
      ? input.authType
      : "bearer_token";

  const cleanHeaderName =
    cleanAuthType === "api_key"
      ? (input.authHeaderName?.trim().replace(/[\r\n:]/g, "").slice(0, 64) || "X-API-Key")
      : null;

  const cleanDocsUrl =
    input.docsUrl && /^https?:\/\//i.test(input.docsUrl.trim()) ? input.docsUrl.trim().slice(0, 300) : null;
  const cleanIconUrl =
    input.iconUrl && (input.iconUrl.trim().length <= 40 && /^[a-z0-9-]+$/i.test(input.iconUrl.trim()))
      ? input.iconUrl.trim()
      : input.iconUrl && /^https?:\/\//i.test(input.iconUrl.trim())
        ? input.iconUrl.trim()
        : "braces";

  const protocols = parseProtocols(input.protocols);
  const authMethods = mapDbAuthTypeToMethods(cleanAuthType);

  // Guard against colliding with a global marketplace slug
  ensureOfficialMarketplaceCatalogSeeded(false);
  const globalCollision = db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.slug, cleanSlug), isNull(marketplaceAppCatalog.ownerUid)))
    .limit(1)
    .get();
  if (globalCollision) {
    throw new Error("app-slug-conflicts-with-marketplace");
  }

  const existing = input.id
    ? db
        .select()
        .from(marketplaceAppCatalog)
        .where(
          and(
            eq(marketplaceAppCatalog.id, input.id),
            eq(marketplaceAppCatalog.ownerUid, input.ownerUid),
            eq(marketplaceAppCatalog.visibility, "private"),
          ),
        )
        .limit(1)
        .get()
    : undefined;
  if (input.id && !existing) {
    throw new Error("private-app-not-found");
  }

  const appId = existing?.id ?? `priv-${randomUUID().slice(0, 10)}`;
  const ownerSlugCollision = db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(
      and(
        eq(marketplaceAppCatalog.ownerUid, input.ownerUid),
        eq(marketplaceAppCatalog.slug, cleanSlug),
      ),
    )
    .limit(1)
    .get();
  if (ownerSlugCollision && ownerSlugCollision.id !== appId) {
    throw new Error("app-slug-already-exists");
  }

  const now = new Date().toISOString();
  const toolsList = Array.isArray(input.tools) ? input.tools.slice(0, 50) : [];
  const capabilities =
    toolsList.length > 0
      ? toolsList.slice(0, 8).map((t) => t.name.trim()).filter(Boolean)
      : ["http.request"];

  if (existing) {
    const previousSlug = normalizeSlug(existing.slug) || existing.id;
    db.update(marketplaceAppCatalog)
      .set({
        slug: cleanSlug,
        name: cleanName,
        category: input.category?.trim().slice(0, 64) || "custom",
        description: input.description?.trim().slice(0, 500) || "Private custom integration",
        docsUrl: cleanDocsUrl,
        protocolsJson: protocols,
        authMethodsJson: authMethods,
        capabilitiesJson: capabilities.length > 0 ? capabilities : ["http.request"],
        recommendedTransport: transport,
        authType: cleanAuthType,
        authHeaderName: cleanHeaderName,
        baseUrl: baseUrlNormalized,
        iconUrl: cleanIconUrl,
        updatedAt: now,
      })
      .where(eq(marketplaceAppCatalog.id, appId))
      .run();

    if (previousSlug !== cleanSlug) {
      db.update(appInstallations)
        .set({ appId: cleanSlug, updatedAt: now })
        .where(and(eq(appInstallations.userUid, input.ownerUid), eq(appInstallations.appId, previousSlug)))
        .run();
      db.update(appAccounts)
        .set({ appId: cleanSlug, updatedAt: now })
        .where(and(eq(appAccounts.userUid, input.ownerUid), eq(appAccounts.appId, previousSlug)))
        .run();
    }

    if (Array.isArray(input.tools)) {
      db.delete(marketplaceAppToolDefinitions).where(eq(marketplaceAppToolDefinitions.appId, appId)).run();
    }
  } else {
    db.insert(marketplaceAppCatalog)
      .values({
        id: appId,
        ownerUid: input.ownerUid,
        visibility: "private",
        slug: cleanSlug,
        name: cleanName,
        publisher: "Private Custom App",
        category: input.category?.trim().slice(0, 64) || "custom",
        description: input.description?.trim().slice(0, 500) || "Private custom integration",
        docsUrl: cleanDocsUrl,
        protocolsJson: protocols,
        authMethodsJson: authMethods,
        capabilitiesJson: capabilities.length > 0 ? capabilities : ["http.request"],
        featured: false,
        recommendedTransport: transport,
        authType: cleanAuthType,
        authHeaderName: cleanHeaderName,
        authConfigJson: null,
        baseUrl: baseUrlNormalized,
        isPublished: true,
        iconUrl: cleanIconUrl,
        plannedTriggersJson: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  if (Array.isArray(input.tools)) {
    for (const tool of toolsList) {
      const toolName = typeof tool.name === "string" ? tool.name.trim().slice(0, 80) : "";
      if (!toolName) continue;
      const toolMethod = normalizeMethod(tool.method);
      const toolRisk = normalizeRisk(tool.riskLevel);
      const rawPath = typeof tool.path === "string" && tool.path.trim() ? tool.path.trim() : "/";
      const cleanPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      if (cleanPath.includes("..") || cleanPath.includes("://") || /[\r\n\0\\]/.test(cleanPath)) {
        throw new Error("invalid-tool-path");
      }
      const cleanToolSlug =
        toolName
          .toLowerCase()
          .replace(/[^a-z0-9_.-]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 48) || "action";

      db.insert(marketplaceAppToolDefinitions)
        .values({
          id: `tool-${randomUUID().slice(0, 10)}`,
          appId,
          actionKey: `${cleanSlug}.${cleanToolSlug}`,
          name: toolName,
          labelAr: typeof tool.labelAr === "string" && tool.labelAr.trim() ? tool.labelAr.trim().slice(0, 80) : toolName,
          description: typeof tool.description === "string" && tool.description.trim() ? tool.description.trim().slice(0, 400) : toolName,
          descriptionAr:
            typeof tool.descriptionAr === "string" && tool.descriptionAr.trim()
              ? tool.descriptionAr.trim().slice(0, 400)
              : typeof tool.description === "string" && tool.description.trim()
                ? tool.description.trim().slice(0, 400)
                : toolName,
          method: toolMethod,
          path: cleanPath,
          parametersSchemaJson:
            tool.parametersSchemaJson && typeof tool.parametersSchemaJson === "object" && !Array.isArray(tool.parametersSchemaJson)
              ? tool.parametersSchemaJson
              : {},
          riskLevel: toolRisk,
        })
        .run();
    }
  }

  // Ensure owner installation + encrypted credential account are ready to run immediately
  const existingInstall = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.userUid, input.ownerUid), eq(appInstallations.appId, cleanSlug)))
    .limit(1)
    .get();
  if (!existingInstall) {
    db.insert(appInstallations)
      .values({
        id: `inst-${randomUUID().slice(0, 10)}`,
        userUid: input.ownerUid,
        appId: cleanSlug,
        enabled: true,
        installedAt: now,
        updatedAt: now,
      })
      .run();
  }

  const existingAccount = db
    .select()
    .from(appAccounts)
    .where(and(eq(appAccounts.userUid, input.ownerUid), eq(appAccounts.appId, cleanSlug)))
    .limit(1)
    .get();
  const rawToken = typeof input.token === "string" ? input.token.trim() : "";
  const enc = rawToken ? encryptSecretValue(rawToken) : null;
  const accountLabel = input.accountLabel?.trim().slice(0, 120) || `${cleanName} (${urlCheck.url.hostname})`;
  const validRisks = (list: unknown, fallback: OperationRisk[]): OperationRisk[] => {
    if (!Array.isArray(list)) return fallback;
    const filtered = list.filter((r): r is OperationRisk => typeof r === "string" && VALID_RISKS.has(r as OperationRisk));
    return filtered;
  };
  const allowedRisks = validRisks(input.allowedRisks, existingAccount?.allowedRisksJson as OperationRisk[] | undefined ?? ["read"]);
  const requireApprovalFor = validRisks(
    input.requireApprovalFor,
    existingAccount?.requireApprovalForJson as OperationRisk[] | undefined ?? ["write", "destructive", "privileged"],
  );
  const mcpEnabled = input.mcpEnabled ?? existingAccount?.mcpEnabled ?? true;

  if (existingAccount) {
    db.update(appAccounts)
      .set({
        accountLabel,
        endpointUrl: baseUrlNormalized,
        mcpEnabled,
        allowedRisksJson: allowedRisks,
        requireApprovalForJson: requireApprovalFor,
        ...(enc
          ? {
              accessTokenCiphertext: enc.ciphertext,
              accessTokenIv: enc.iv,
              accessTokenAuthTag: enc.authTag,
              tokenMasked: maskSecretValue(rawToken),
            }
          : cleanAuthType === "none"
            ? {
                accessTokenCiphertext: null,
                accessTokenIv: null,
                accessTokenAuthTag: null,
                tokenMasked: null,
              }
            : {}),
        updatedAt: now,
      })
      .where(eq(appAccounts.id, existingAccount.id))
      .run();
  } else {
    db.insert(appAccounts)
      .values({
        id: `acc-${randomUUID().slice(0, 10)}`,
        userUid: input.ownerUid,
        appId: cleanSlug,
        authMethod: "token",
        accountLabel,
        endpointUrl: baseUrlNormalized,
        scopesJson: [],
        accessTokenCiphertext: enc?.ciphertext ?? null,
        accessTokenIv: enc?.iv ?? null,
        accessTokenAuthTag: enc?.authTag ?? null,
        tokenMasked: rawToken ? maskSecretValue(rawToken) : null,
        mcpEnabled,
        allowedRisksJson: allowedRisks,
        requireApprovalForJson: requireApprovalFor,
        status: "unknown",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  return listPrivateCustomApps(input.ownerUid).find((app) => app.id === appId)!;
}

export function deletePrivateCustomApp(ownerUid: string, appIdOrSlug: string): boolean {
  const { app } = readPrivateUserDbRow(ownerUid, appIdOrSlug);
  if (!app) return false;
  const slug = normalizeSlug(app.slug) || app.id;
  db.delete(appAccounts)
    .where(and(eq(appAccounts.userUid, ownerUid), or(eq(appAccounts.appId, slug), eq(appAccounts.appId, app.id))))
    .run();
  db.delete(appInstallations)
    .where(and(eq(appInstallations.userUid, ownerUid), or(eq(appInstallations.appId, slug), eq(appInstallations.appId, app.id))))
    .run();
  db.delete(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.id, app.id), eq(marketplaceAppCatalog.ownerUid, ownerUid)))
    .run();
  return true;
}
