import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import type {
  AppActionDefinition,
  AppActionParam,
  AppAuthMethod,
  AppManifestRecord,
  AppProtocol,
  MarketplaceInstallMode,
  MarketplaceItemType,
  MarketplaceLocalConfig,
  MarketplacePromptDefinition,
  MarketplaceResourceDefinition,
  OperationRisk,
  ServiceTransport,
} from "@myshell/contracts";
import {
  appAccounts,
  appInstallations,
  db,
  encryptSecretValue,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  maskSecretValue,
} from "@myshell/database";
import {
  isPrivateOrLoopbackHost,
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
  itemType: MarketplaceItemType;
  installMode: MarketplaceInstallMode;
  localConfig: MarketplaceLocalConfig | null;
  instructionsMarkdown: string | null;
  prompts: MarketplacePromptDefinition[];
  resources: MarketplaceResourceDefinition[];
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

function parseProtocols(raw: unknown): AppProtocol[] {
  if (Array.isArray(raw)) {
    const list = raw.filter((v): v is AppProtocol => v === "rest" || v === "mcp");
    if (list.length > 0) return list;
  }
  return ["rest", "mcp"];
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
        : ["http.request"];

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
    ...(row.logoUrl ? { logoUrl: row.logoUrl } : {}),
    ...(row.sourceRepo ? { sourceRepo: row.sourceRepo } : {}),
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
    itemType: (row.itemType as MarketplaceItemType) || "mcp-server",
    installMode: (row.installMode as MarketplaceInstallMode) || "remote-mcp",
    localConfig: row.localConfigJson ?? null,
    instructionsMarkdown: row.instructionsMarkdown ?? null,
    prompts: Array.isArray(row.promptsJson) ? (row.promptsJson as MarketplacePromptDefinition[]) : [],
    resources: Array.isArray(row.resourcesJson) ? (row.resourcesJson as MarketplaceResourceDefinition[]) : [],
    promptsCount: Array.isArray(row.promptsJson) ? row.promptsJson.length : 0,
    resourcesCount: Array.isArray(row.resourcesJson) ? row.resourcesJson.length : 0,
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

  // Shape JSON-RPC 2.0 requests cleanly for any seeded MCP server action
  if (action.id.endsWith(".tools.list")) {
    return {
      ok: true,
      action,
      method: "POST",
      path: "",
      headers: { Accept: "application/json, text/event-stream" },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    };
  }
  if (action.id.endsWith(".tools.call")) {
    const toolName =
      typeof rawParams["toolName"] === "string" ? rawParams["toolName"].trim() : "";
    if (!toolName || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(toolName)) {
      return { ok: false, error: "invalid-param:toolName" };
    }
    let toolArgs: Record<string, unknown> = {};
    const argsRaw = rawParams["arguments"];
    if (typeof argsRaw === "string" && argsRaw.trim()) {
      try {
        const parsed = JSON.parse(argsRaw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { ok: false, error: "invalid-param:arguments" };
        }
        toolArgs = parsed as Record<string, unknown>;
      } catch {
        return { ok: false, error: "invalid-param:arguments" };
      }
    } else if (argsRaw && typeof argsRaw === "object" && !Array.isArray(argsRaw)) {
      toolArgs = argsRaw as Record<string, unknown>;
    }
    return {
      ok: true,
      action,
      method: "POST",
      path: "",
      headers: { Accept: "application/json, text/event-stream" },
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: toolName, arguments: toolArgs },
      },
    };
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
export type DeviceTunnelProbeDispatcher = (
  targetUrl: string,
  transport: "direct-http" | "device-tunnel",
) => Promise<{
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
}>;

export async function probeMarketplaceAppEndpoint(
  appId: string,
  expectedOwnerUid?: string,
  probeDispatcher?: DeviceTunnelProbeDispatcher,
): Promise<EndpointProbeResult | null> {
  const slugKey = normalizeSlug(appId);
  const row = expectedOwnerUid
    ? db
        .select()
        .from(marketplaceAppCatalog)
        .where(
          and(
            or(eq(marketplaceAppCatalog.id, appId), eq(marketplaceAppCatalog.slug, slugKey || appId)),
            eq(marketplaceAppCatalog.ownerUid, expectedOwnerUid),
            eq(marketplaceAppCatalog.visibility, "private"),
          ),
        )
        .limit(1)
        .get()
    : db
        .select()
        .from(marketplaceAppCatalog)
        .where(
          and(
            or(eq(marketplaceAppCatalog.id, appId), eq(marketplaceAppCatalog.slug, slugKey || appId)),
            eq(marketplaceAppCatalog.visibility, "global"),
          ),
        )
        .limit(1)
        .get();
  if (!row) return null;

  const tools = db
    .select({ id: marketplaceAppToolDefinitions.id })
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.appId, row.id))
    .all();

  const checkedAt = new Date().toISOString();
  const isPrivateHost = isPrivateOrLoopbackHost(row.baseUrl);
  const transport: ServiceTransport =
    row.recommendedTransport === "device-tunnel" || isPrivateHost ? "device-tunnel" : "direct-http";

  const urlCheck = validateServiceEndpointUrl(row.baseUrl, transport);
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

  if (transport === "device-tunnel") {
    if (probeDispatcher) {
      const probeRes = await probeDispatcher(urlCheck.url.toString(), "device-tunnel");
      return {
        appId: row.id,
        targetBaseUrl: row.baseUrl,
        reachable: probeRes.reachable,
        httpStatus: probeRes.httpStatus,
        latencyMs: probeRes.latencyMs,
        ...(probeRes.error ? { error: probeRes.error } : {}),
        toolsCount: tools.length,
        authType: row.authType,
        checkedAt,
      };
    }
    return {
      appId: row.id,
      targetBaseUrl: row.baseUrl,
      reachable: false,
      httpStatus: null,
      latencyMs: 0,
      error: "device-tunnel-offline",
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
      itemType: (row.itemType as MarketplaceItemType) || "mcp-server",
      installMode: (row.installMode as MarketplaceInstallMode) || "remote-mcp",
      localConfig: row.localConfigJson ?? null,
      instructionsMarkdown: row.instructionsMarkdown ?? null,
      prompts: Array.isArray(row.promptsJson) ? (row.promptsJson as MarketplacePromptDefinition[]) : [],
      resources: Array.isArray(row.resourcesJson) ? (row.resourcesJson as MarketplaceResourceDefinition[]) : [],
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
  itemType?: MarketplaceItemType;
  installMode?: MarketplaceInstallMode;
  deviceId?: string;
  localConfig?: MarketplaceLocalConfig | null;
  instructionsMarkdown?: string | null;
  prompts?: MarketplacePromptDefinition[];
  resources?: MarketplaceResourceDefinition[];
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
        ...(input.itemType ? { itemType: input.itemType } : {}),
        ...(input.installMode ? { installMode: input.installMode } : {}),
        ...(input.localConfig !== undefined ? { localConfigJson: input.localConfig } : {}),
        ...(input.instructionsMarkdown !== undefined ? { instructionsMarkdown: input.instructionsMarkdown } : {}),
        ...(Array.isArray(input.prompts) ? { promptsJson: input.prompts } : {}),
        ...(Array.isArray(input.resources) ? { resourcesJson: input.resources } : {}),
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
        publisher: "Private Custom Item",
        category: input.category?.trim().slice(0, 64) || "custom",
        description: input.description?.trim().slice(0, 500) || "Private custom marketplace item",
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
        itemType: input.itemType ?? "mcp-server",
        installMode: input.installMode ?? (transport === "device-tunnel" ? "local-device" : "remote-mcp"),
        localConfigJson: input.localConfig ?? null,
        instructionsMarkdown: input.instructionsMarkdown ?? null,
        promptsJson: Array.isArray(input.prompts) ? input.prompts : null,
        resourcesJson: Array.isArray(input.resources) ? input.resources : null,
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

  // Ensure device-scoped installation when a target deviceId is supplied
  if (input.deviceId?.trim()) {
    const targetDeviceId = input.deviceId.trim();
    const existingInstall = db
      .select()
      .from(appInstallations)
      .where(
        and(
          eq(appInstallations.userUid, input.ownerUid),
          eq(appInstallations.appId, cleanSlug),
          eq(appInstallations.deviceId, targetDeviceId),
        ),
      )
      .limit(1)
      .get();
    if (!existingInstall) {
      db.insert(appInstallations)
        .values({
          id: `appinst-${randomUUID().slice(0, 12)}`,
          userUid: input.ownerUid,
          appId: cleanSlug,
          deviceId: targetDeviceId,
          installMode: input.installMode ?? (transport === "device-tunnel" ? "local-device" : "remote-mcp"),
          enabled: true,
          status: "installed",
          exposeViaMcp: input.mcpEnabled ?? true,
          defaultRisk: "write",
          endpointUrl: baseUrlNormalized,
          localConfigJson: input.localConfig ?? null,
          installedAt: now,
          updatedAt: now,
        })
        .run();
    }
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
