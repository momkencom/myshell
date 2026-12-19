import { eq } from "drizzle-orm";
import type {
  AppActionDefinition,
  AppActionParam,
  AppAuthMethod,
  AppManifestRecord,
  OperationRisk,
} from "@myshell/contracts";
import {
  db,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
} from "@myshell/database";
import {
  readResponseTextLimited,
  validateServiceEndpointUrl,
} from "../proxy-security.js";
import { fetchDirectService } from "../proxy-transport.js";
import {
  buildProviderActionRequest,
  getAppActions,
  type BuiltProviderActionRequest,
} from "./app-actions.js";
import { APP_MARKETPLACE } from "./apps-marketplace.catalog.js";
import { getOAuthProviderConfig, getOAuthProviderCredentials } from "./app-oauth.js";

const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const VALID_METHODS = new Set<AppActionDefinition["method"]>(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export interface DynamicMarketplaceAppRecord extends AppManifestRecord {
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
    const example = typeof def["example"] === "string" ? def["example"] : typeof def["default"] === "string" ? def["default"] : "";
    const typeLabel = typeof def["type"] === "string" ? def["type"] : "string";
    params.push({
      key,
      labelEn: desc.length <= 48 ? desc : key,
      labelAr: desc.length <= 48 ? desc : key,
      placeholder: example || (typeLabel === "object" ? "{}" : key),
      required: requiredSet.has(key),
      multiline: typeLabel === "object" || typeLabel === "array",
    });
  }
  return params;
}

function readPublishedDbRows(): {
  apps: Array<typeof marketplaceAppCatalog.$inferSelect>;
  toolsByAppId: Map<string, Array<typeof marketplaceAppToolDefinitions.$inferSelect>>;
} {
  try {
    const apps = db
      .select()
      .from(marketplaceAppCatalog)
      .where(eq(marketplaceAppCatalog.isPublished, true))
      .all();
    if (apps.length === 0) {
      return { apps: [], toolsByAppId: new Map() };
    }
    const tools = db.select().from(marketplaceAppToolDefinitions).all();
    const toolsByAppId = new Map<string, Array<typeof marketplaceAppToolDefinitions.$inferSelect>>();
    for (const tool of tools) {
      const list = toolsByAppId.get(tool.appId) ?? [];
      list.push(tool);
      toolsByAppId.set(tool.appId, list);
    }
    return { apps, toolsByAppId };
  } catch {
    return { apps: [], toolsByAppId: new Map() };
  }
}

function dbRowToManifest(
  row: typeof marketplaceAppCatalog.$inferSelect,
  tools: Array<typeof marketplaceAppToolDefinitions.$inferSelect>,
): DynamicMarketplaceAppRecord {
  const protocols: AppManifestRecord["protocols"] = ["rest", "mcp"];
  const slug = normalizeSlug(row.slug) || row.id;
  const category = row.category.trim().toLowerCase().replace(/\s+/g, "-") || "developer-tools";
  const authMethods = mapDbAuthTypeToMethods(row.authType);
  return {
    id: slug,
    name: row.name,
    publisher: "Marketplace Admin",
    category,
    description: row.description,
    icon: row.iconUrl && /^https?:\/\//i.test(row.iconUrl) ? "globe" : "braces",
    protocols,
    authMethods,
    capabilities: tools.length > 0 ? tools.slice(0, 8).map((t) => t.name) : ["http.request"],
    featured: true,
    defaultBaseUrl: row.baseUrl,
    recommendedTransport: "direct-http",
    isDynamic: true,
    isPublished: row.isPublished,
    authType: row.authType,
  };
}

function dbToolToActionDefinition(
  appSlug: string,
  tool: typeof marketplaceAppToolDefinitions.$inferSelect,
): AppActionDefinition {
  const cleanName = tool.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || tool.id;
  return {
    id: `${appSlug}.${cleanName}`,
    appId: appSlug,
    labelEn: tool.name,
    labelAr: tool.name,
    descriptionEn: tool.description || tool.name,
    descriptionAr: tool.description || tool.name,
    risk: normalizeRisk(tool.riskLevel),
    method: normalizeMethod(tool.method),
    defaultPath: tool.path || "/",
    params: extractParamsFromSchema(tool.parametersSchemaJson),
  };
}

/**
 * Returns the unified Marketplace catalog: first-party hardcoded apps merged
 * with all published dynamic apps authored in Admin Marketplace.
 */
export function getUnifiedMarketplaceApps(): DynamicMarketplaceAppRecord[] {
  const byId = new Map<string, DynamicMarketplaceAppRecord>();
  for (const app of APP_MARKETPLACE) {
    const provider = getOAuthProviderConfig(app.id);
    const creds = provider ? getOAuthProviderCredentials(provider) : null;
    const isOfficialOAuth = Boolean(provider);
    const authMethods: AppAuthMethod[] = isOfficialOAuth
      ? ["oauth2"]
      : app.authMethods;
    byId.set(app.id, {
      ...app,
      authMethods,
      isDynamic: false,
      isPublished: true,
      isOfficialOAuth,
      oauthReady: Boolean(creds),
      ...(isOfficialOAuth
        ? { authStrategy: creds?.authStrategy ?? provider?.authStrategy ?? "oauth2" }
        : {
            authStrategy: app.authMethods.includes("api-key")
              ? "api-key"
              : app.authMethods.includes("basic")
                ? "basic"
                : app.authMethods.includes("none")
                  ? "none"
                  : "token",
          }),
    });
  }

  const { apps, toolsByAppId } = readPublishedDbRows();
  for (const row of apps) {
    const tools = toolsByAppId.get(row.id) ?? [];
    const manifest = dbRowToManifest(row, tools);
    const provider = getOAuthProviderConfig(manifest.id);
    const creds = provider ? getOAuthProviderCredentials(provider) : null;
    const isOfficialOAuth =
      row.authType === "oauth2" || row.authType === "github_app" || Boolean(provider);
    const existing = byId.get(manifest.id);
    if (existing) {
      const mergedBaseUrl = manifest.defaultBaseUrl || existing.defaultBaseUrl;
      byId.set(manifest.id, {
        ...existing,
        name: manifest.name || existing.name,
        description: manifest.description || existing.description,
        authMethods: isOfficialOAuth ? ["oauth2"] : manifest.authMethods,
        ...(mergedBaseUrl ? { defaultBaseUrl: mergedBaseUrl } : {}),
        capabilities:
          tools.length > 0
            ? [...new Set([...existing.capabilities, ...manifest.capabilities])]
            : existing.capabilities,
        isDynamic: true,
        isPublished: true,
        authType: row.authType,
        isOfficialOAuth,
        oauthReady: Boolean(creds),
        ...(isOfficialOAuth
          ? { authStrategy: creds?.authStrategy ?? (row.authType === "github_app" ? "github-app" : "oauth2") }
          : {}),
      });
    } else {
      byId.set(manifest.id, {
        ...manifest,
        isOfficialOAuth,
        oauthReady: Boolean(creds),
        ...(isOfficialOAuth
          ? { authStrategy: creds?.authStrategy ?? (row.authType === "github_app" ? "github-app" : "oauth2") }
          : {}),
      });
    }
  }

  return [...byId.values()];
}

export function getUnifiedAppManifest(appIdOrSlug: string): DynamicMarketplaceAppRecord | undefined {
  const key = appIdOrSlug.trim().toLowerCase();
  return getUnifiedMarketplaceApps().find((app) => app.id.toLowerCase() === key);
}

/**
 * Returns unified actions for an app (built-in actions + any published DB tool definitions).
 */
export function getUnifiedAppActions(appId: string): AppActionDefinition[] {
  const key = appId.trim().toLowerCase();
  const builtIn = getAppActions(key);
  const byActionId = new Map<string, AppActionDefinition>();
  for (const action of builtIn) {
    byActionId.set(action.id, action);
  }

  const { apps, toolsByAppId } = readPublishedDbRows();
  const matchedDbApp = apps.find(
    (row) => normalizeSlug(row.slug) === key || row.id === appId,
  );
  if (matchedDbApp) {
    const slug = normalizeSlug(matchedDbApp.slug) || matchedDbApp.id;
    const tools = toolsByAppId.get(matchedDbApp.id) ?? [];
    for (const tool of tools) {
      const def = dbToolToActionDefinition(slug, tool);
      if (!byActionId.has(def.id)) {
        byActionId.set(def.id, def);
      }
    }
  }

  return [...byActionId.values()];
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
 * Builds a validated HTTP request for either a built-in action or a dynamic
 * DB-defined marketplace tool.
 */
export function buildUnifiedActionRequest(
  appId: string,
  actionId: string,
  rawParams: Record<string, unknown> = {},
): BuiltProviderActionRequest {
  const builtInResult = buildProviderActionRequest(appId, actionId, rawParams);
  if (builtInResult.ok || builtInResult.error !== "app-action-not-found") {
    return builtInResult;
  }

  const actions = getUnifiedAppActions(appId);
  const action = actions.find((item) => item.id === actionId);
  if (!action) {
    return { ok: false, error: "app-action-not-found" };
  }

  // Validate required params
  for (const param of action.params) {
    if (!param.required) continue;
    const val = rawParams[param.key];
    if (val === undefined || val === null || (typeof val === "string" && val.trim() === "")) {
      return { ok: false, error: `missing-param:${param.key}` };
    }
  }

  // Substitute safe :param segments in the path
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
    const encoded = typeof rawVal === "string" || typeof rawVal === "number"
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
    remaining[key] = val;
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (action.method === "GET" || action.method === "DELETE") {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(remaining)) {
      if (v === null) continue;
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
    body: remaining,
  };
}

/**
 * Performs a real server-side SSRF-safe reachability probe against a
 * Marketplace catalog app's configured baseUrl using DNS-pinned fetch.
 */
export async function probeMarketplaceAppEndpoint(appId: string): Promise<EndpointProbeResult | null> {
  const appRows = db
    .select()
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, appId))
    .limit(1)
    .all();
  const row = appRows[0];
  if (!row) return null;

  const tools = db
    .select({ id: marketplaceAppToolDefinitions.id })
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.appId, appId))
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
