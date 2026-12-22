import crypto from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import type {
  AppInstallationRecord,
  DeviceLocalDiscoveryReport,
  DevicePluginAuthMode,
  DevicePluginAuthPublic,
  DevicePluginEnvPublic,
  LocalMcpRuntimePayload,
  MarketplaceInstallMode,
  MarketplaceInstallStatus,
  MarketplaceInstallStep,
  MarketplaceInstalledToolRecord,
  MarketplaceItemType,
  MarketplaceLocalConfig,
  MarketplaceLocalTransport,
  MarketplacePromptDefinition,
  MarketplaceResourceDefinition,
  OperationRisk,
} from "@myshell/contracts";
import {
  appInstallations,
  db,
  decryptSecretValue,
  devices,
  encryptSecretValue,
  marketplaceAppCatalog,
  maskSecretValue,
  type DbDiscoveredItemTool,
  type DbMarketplaceLocalConfig,
  type EncryptedSecretPayload,
} from "@myshell/database";
import { parseMcpConfigJson } from "@myshell/agent";
import { redactSensitiveOutput } from "@myshell/security";
import type { MyShellStore } from "../store/myshell.store.js";

const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const VALID_TRANSPORTS = new Set<MarketplaceLocalTransport>([
  "stdio-mcp",
  "http-mcp",
  "local-http",
  "dual-http-mcp",
]);
const VALID_AUTH_MODES = new Set<DevicePluginAuthMode>([
  "none",
  "bearer",
  "api-key",
  "basic",
  "custom-headers",
]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const SAFE_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const SAFE_HEADER_RE = /^[A-Za-z0-9-]{1,64}$/;
const MAX_LOGS = 80;
const MAX_RESOURCE_READ_BYTES = 128 * 1024;

interface StoredAuthConfig {
  mode: DevicePluginAuthMode;
  tokenMasked?: string;
  apiKeyName?: string;
  apiKeyIn?: "header" | "query";
  apiKeyMasked?: string;
  basicUsername?: string;
  basicPasswordMasked?: string;
  customHeaders?: Array<{ name: string; maskedHint?: string }>;
}

interface StoredAuthSecrets {
  bearerToken?: EncryptedSecretPayload;
  apiKey?: EncryptedSecretPayload;
  basicPassword?: EncryptedSecretPayload;
  customHeaders?: Record<string, EncryptedSecretPayload>;
}

interface StoredEnvConfigEntry {
  key: string;
  isSecret: boolean;
  value?: string;
  maskedHint?: string;
}

type StoredEnvSecrets = Record<string, EncryptedSecretPayload>;

export interface LocalMcpAuthInput {
  mode: DevicePluginAuthMode;
  bearerToken?: string;
  clearBearerToken?: boolean;
  apiKeyName?: string;
  apiKeyIn?: "header" | "query";
  apiKey?: string;
  clearApiKey?: boolean;
  basicUsername?: string;
  basicPassword?: string;
  clearBasicPassword?: boolean;
  customHeaders?: Array<{ name: string; value?: string; keepExisting?: boolean }>;
}

export interface LocalMcpEnvInput {
  key: string;
  isSecret: boolean;
  value?: string;
  keepExisting?: boolean;
}

export type LocalMcpLifecycleAction =
  | "install"
  | "start"
  | "stop"
  | "restart"
  | "health"
  | "check-prereqs"
  | "discover"
  | "logs"
  | "uninstall";

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeItemSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

export function normalizeNamespaceToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 32);
}

export function buildMarketplaceToolNamespace(
  deviceId: string,
  itemSlug: string,
  toolName: string,
): string {
  const d = normalizeNamespaceToken(deviceId.slice(-8)) || "dev";
  const s = normalizeNamespaceToken(itemSlug) || "item";
  const t = normalizeNamespaceToken(toolName) || "tool";
  return `mkt_${d}_${s}__${t}`.slice(0, 64);
}

export function buildMarketplacePromptName(
  itemSlug: string,
  promptName: string,
): string {
  const s = normalizeNamespaceToken(itemSlug) || "item";
  const p = normalizeNamespaceToken(promptName) || "prompt";
  return `${s}__${p}`.slice(0, 64);
}

export function renderPromptTemplate(
  template: string,
  args: Record<string, unknown>,
  overrides?: Record<string, string>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    if (args[key] !== undefined && args[key] !== null) {
      return typeof args[key] === "string" ? args[key] : JSON.stringify(args[key]);
    }
    if (overrides?.[key] !== undefined) {
      return overrides[key];
    }
    return `{{${key}}}`;
  });
}

function normalizeRisk(raw: string | undefined): OperationRisk {
  if (raw && VALID_RISKS.has(raw as OperationRisk)) {
    return raw as OperationRisk;
  }
  return "write";
}

function normalizeTransport(raw: string | undefined): MarketplaceLocalTransport {
  if (raw && VALID_TRANSPORTS.has(raw as MarketplaceLocalTransport)) {
    return raw as MarketplaceLocalTransport;
  }
  return "stdio-mcp";
}

function normalizeAuthMode(raw: string | undefined): DevicePluginAuthMode {
  if (raw && VALID_AUTH_MODES.has(raw as DevicePluginAuthMode)) {
    return raw as DevicePluginAuthMode;
  }
  return "none";
}

export function sanitizeLocalConfig(raw?: Partial<MarketplaceLocalConfig> | null): MarketplaceLocalConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const host = typeof raw.httpHost === "string" && LOOPBACK_HOSTS.has(raw.httpHost.trim())
    ? raw.httpHost.trim()
    : "127.0.0.1";
  const port = typeof raw.httpPort === "number" && Number.isInteger(raw.httpPort) && raw.httpPort >= 1 && raw.httpPort <= 65535
    ? raw.httpPort
    : undefined;
  const cleanArgs = (list: unknown): string[] =>
    Array.isArray(list)
      ? list.filter((a): a is string => typeof a === "string").map((a) => a.slice(0, 512)).slice(0, 64)
      : [];
  const cleanSteps = (list: unknown): MarketplaceInstallStep[] => {
    if (!Array.isArray(list)) return [];
    const out: MarketplaceInstallStep[] = [];
    for (const item of list.slice(0, 16)) {
      if (!item || typeof item !== "object") continue;
      const step = item as Partial<MarketplaceInstallStep>;
      if (typeof step.command !== "string" || !step.command.trim()) continue;
      out.push({
        label: typeof step.label === "string" && step.label.trim() ? step.label.trim().slice(0, 120) : step.command.trim().slice(0, 80),
        command: step.command.trim().slice(0, 256),
        args: cleanArgs(step.args),
        ...(typeof step.workingSubdir === "string" && step.workingSubdir.trim() && !step.workingSubdir.includes("..")
          ? { workingSubdir: step.workingSubdir.trim().slice(0, 200) }
          : {}),
      });
    }
    return out;
  };
  const sourceType =
    raw.sourceType === "github" || raw.sourceType === "package" || raw.sourceType === "local"
      ? raw.sourceType
      : "catalog";

  return {
    sourceType,
    ...(typeof raw.sourceUrl === "string" && /^https?:\/\//i.test(raw.sourceUrl.trim())
      ? { sourceUrl: raw.sourceUrl.trim().slice(0, 400) }
      : {}),
    ...(typeof raw.sourceRef === "string" && raw.sourceRef.trim()
      ? { sourceRef: raw.sourceRef.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.packageSpec === "string" && raw.packageSpec.trim()
      ? { packageSpec: raw.packageSpec.trim().slice(0, 200) }
      : {}),
    ...(typeof raw.localPath === "string" && raw.localPath.trim()
      ? { localPath: raw.localPath.trim().slice(0, 512) }
      : {}),
    transport: normalizeTransport(raw.transport),
    ...(cleanSteps(raw.installSteps).length > 0 ? { installSteps: cleanSteps(raw.installSteps) } : {}),
    ...(Array.isArray(raw.prerequisites)
      ? { prerequisites: raw.prerequisites.filter((p): p is string => typeof p === "string").slice(0, 16) }
      : {}),
    ...(typeof raw.command === "string" && raw.command.trim()
      ? { command: raw.command.trim().slice(0, 512) }
      : {}),
    args: cleanArgs(raw.args),
    ...(typeof raw.workingSubdir === "string" && raw.workingSubdir.trim() && !raw.workingSubdir.includes("..")
      ? { workingSubdir: raw.workingSubdir.trim().slice(0, 200) }
      : {}),
    httpHost: host,
    ...(port !== undefined ? { httpPort: port } : {}),
    healthPath: typeof raw.healthPath === "string" && raw.healthPath.startsWith("/")
      ? raw.healthPath.slice(0, 128)
      : "/health",
    ...(typeof raw.mcpCommand === "string" && raw.mcpCommand.trim()
      ? { mcpCommand: raw.mcpCommand.trim().slice(0, 512) }
      : {}),
    ...(cleanArgs(raw.mcpArgs).length > 0 ? { mcpArgs: cleanArgs(raw.mcpArgs) } : {}),
    mcpEndpointPath: typeof raw.mcpEndpointPath === "string" && raw.mcpEndpointPath.startsWith("/")
      ? raw.mcpEndpointPath.slice(0, 128)
      : "/mcp",
    ...(Array.isArray(raw.suggestedEnvKeys)
      ? {
          suggestedEnvKeys: raw.suggestedEnvKeys
            .filter((k): k is string => typeof k === "string" && SAFE_ENV_KEY_RE.test(k))
            .slice(0, 24),
        }
      : {}),
    ...(raw.defaultRisk ? { defaultRisk: normalizeRisk(raw.defaultRisk) } : {}),
    ...(raw.defaultAuthMode ? { defaultAuthMode: raw.defaultAuthMode } : {}),
  };
}

function toPublicAuth(
  authModeRaw: string,
  authConfig: StoredAuthConfig,
  authSecrets: StoredAuthSecrets,
): DevicePluginAuthPublic {
  const mode = normalizeAuthMode(authModeRaw);
  const publicAuth: DevicePluginAuthPublic = { mode };
  if (mode === "bearer") {
    publicAuth.hasToken = Boolean(authSecrets.bearerToken);
    const hint = authConfig.tokenMasked ?? authSecrets.bearerToken?.maskedHint;
    if (hint) publicAuth.tokenMasked = hint;
  } else if (mode === "api-key") {
    publicAuth.apiKeyName = authConfig.apiKeyName || "X-API-Key";
    publicAuth.apiKeyIn = authConfig.apiKeyIn === "query" ? "query" : "header";
    publicAuth.hasApiKey = Boolean(authSecrets.apiKey);
    const hint = authConfig.apiKeyMasked ?? authSecrets.apiKey?.maskedHint;
    if (hint) publicAuth.apiKeyMasked = hint;
  } else if (mode === "basic") {
    if (authConfig.basicUsername) publicAuth.basicUsername = authConfig.basicUsername;
    publicAuth.hasBasicPassword = Boolean(authSecrets.basicPassword);
    const hint = authConfig.basicPasswordMasked ?? authSecrets.basicPassword?.maskedHint;
    if (hint) publicAuth.basicPasswordMasked = hint;
  }
  if (authConfig.customHeaders && authConfig.customHeaders.length > 0) {
    publicAuth.customHeaders = authConfig.customHeaders.map((h) => {
      const secretPayload = authSecrets.customHeaders?.[h.name];
      const maskedHint = h.maskedHint ?? secretPayload?.maskedHint;
      return {
        name: h.name,
        hasValue: Boolean(secretPayload),
        ...(maskedHint ? { maskedHint } : {}),
      };
    });
  }
  return publicAuth;
}

function toPublicEnv(
  envConfig: StoredEnvConfigEntry[],
  envSecrets: StoredEnvSecrets,
): DevicePluginEnvPublic[] {
  return envConfig.map((entry) => {
    if (entry.isSecret) {
      const secret = envSecrets[entry.key];
      const hint = entry.maskedHint ?? secret?.maskedHint;
      return {
        key: entry.key,
        isSecret: true,
        hasValue: Boolean(secret),
        ...(hint ? { maskedHint: hint } : {}),
      };
    }
    return {
      key: entry.key,
      isSecret: false,
      value: entry.value ?? "",
      hasValue: Boolean(entry.value),
    };
  });
}

export function mergeAuthInput(
  input: LocalMcpAuthInput | undefined,
  prevConfig: StoredAuthConfig,
  prevSecrets: StoredAuthSecrets,
): { authMode: DevicePluginAuthMode; authConfig: StoredAuthConfig; authSecrets: StoredAuthSecrets } {
  if (!input) {
    return { authMode: normalizeAuthMode(prevConfig.mode), authConfig: prevConfig, authSecrets: prevSecrets };
  }
  const mode = normalizeAuthMode(input.mode);
  const nextConfig: StoredAuthConfig = { mode };
  const nextSecrets: StoredAuthSecrets = {};

  if (mode === "bearer") {
    if (input.clearBearerToken) {
      // cleared
    } else if (typeof input.bearerToken === "string" && input.bearerToken.trim()) {
      const val = input.bearerToken.trim();
      nextSecrets.bearerToken = encryptSecretValue(val);
      nextConfig.tokenMasked = maskSecretValue(val);
    } else if (prevSecrets.bearerToken) {
      nextSecrets.bearerToken = prevSecrets.bearerToken;
      if (prevConfig.tokenMasked) nextConfig.tokenMasked = prevConfig.tokenMasked;
    }
  } else if (mode === "api-key") {
    const keyName = input.apiKeyName?.trim() || prevConfig.apiKeyName || "X-API-Key";
    nextConfig.apiKeyName = SAFE_HEADER_RE.test(keyName) ? keyName : "X-API-Key";
    nextConfig.apiKeyIn = input.apiKeyIn === "query" ? "query" : "header";
    if (input.clearApiKey) {
      // cleared
    } else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
      const val = input.apiKey.trim();
      nextSecrets.apiKey = encryptSecretValue(val);
      nextConfig.apiKeyMasked = maskSecretValue(val);
    } else if (prevSecrets.apiKey) {
      nextSecrets.apiKey = prevSecrets.apiKey;
      if (prevConfig.apiKeyMasked) nextConfig.apiKeyMasked = prevConfig.apiKeyMasked;
    }
  } else if (mode === "basic") {
    const username = input.basicUsername?.trim() || prevConfig.basicUsername || "";
    if (username) nextConfig.basicUsername = username.slice(0, 128);
    if (input.clearBasicPassword) {
      // cleared
    } else if (typeof input.basicPassword === "string" && input.basicPassword.length > 0) {
      nextSecrets.basicPassword = encryptSecretValue(input.basicPassword);
      nextConfig.basicPasswordMasked = maskSecretValue(input.basicPassword);
    } else if (prevSecrets.basicPassword) {
      nextSecrets.basicPassword = prevSecrets.basicPassword;
      if (prevConfig.basicPasswordMasked) nextConfig.basicPasswordMasked = prevConfig.basicPasswordMasked;
    }
  }

  if (Array.isArray(input.customHeaders)) {
    const headerDefs: Array<{ name: string; maskedHint?: string }> = [];
    const headerSecrets: Record<string, EncryptedSecretPayload> = {};
    for (const h of input.customHeaders.slice(0, 20)) {
      const name = typeof h.name === "string" ? h.name.trim() : "";
      if (!name || !SAFE_HEADER_RE.test(name)) continue;
      if (typeof h.value === "string" && h.value.length > 0) {
        headerSecrets[name] = encryptSecretValue(h.value);
        headerDefs.push({ name, maskedHint: maskSecretValue(h.value) });
      } else if (h.keepExisting && prevSecrets.customHeaders?.[name]) {
        headerSecrets[name] = prevSecrets.customHeaders[name];
        const prevDef = prevConfig.customHeaders?.find((p) => p.name === name);
        headerDefs.push({ name, ...(prevDef?.maskedHint ? { maskedHint: prevDef.maskedHint } : {}) });
      }
    }
    if (headerDefs.length > 0) {
      nextConfig.customHeaders = headerDefs;
      nextSecrets.customHeaders = headerSecrets;
    }
  }

  return { authMode: mode, authConfig: nextConfig, authSecrets: nextSecrets };
}

export function mergeEnvInput(
  input: LocalMcpEnvInput[] | undefined,
  prevConfig: StoredEnvConfigEntry[],
  prevSecrets: StoredEnvSecrets,
): { envConfig: StoredEnvConfigEntry[]; envSecrets: StoredEnvSecrets } {
  if (!Array.isArray(input)) {
    return { envConfig: prevConfig, envSecrets: prevSecrets };
  }
  const envConfig: StoredEnvConfigEntry[] = [];
  const envSecrets: StoredEnvSecrets = {};
  for (const item of input.slice(0, 40)) {
    const key = typeof item.key === "string" ? item.key.trim() : "";
    if (!key || !SAFE_ENV_KEY_RE.test(key)) continue;
    if (item.isSecret) {
      if (typeof item.value === "string" && item.value.length > 0) {
        envSecrets[key] = encryptSecretValue(item.value);
        envConfig.push({ key, isSecret: true, maskedHint: maskSecretValue(item.value) });
      } else if (item.keepExisting && prevSecrets[key]) {
        envSecrets[key] = prevSecrets[key];
        const prevDef = prevConfig.find((e) => e.key === key);
        envConfig.push({ key, isSecret: true, ...(prevDef?.maskedHint ? { maskedHint: prevDef.maskedHint } : {}) });
      } else {
        envConfig.push({ key, isSecret: true });
      }
    } else {
      envConfig.push({
        key,
        isSecret: false,
        value: typeof item.value === "string" ? item.value.slice(0, 2048) : "",
      });
    }
  }
  return { envConfig, envSecrets };
}

function resolveRuntimeSecrets(
  authMode: string,
  authConfig: StoredAuthConfig,
  authSecrets: StoredAuthSecrets,
  envConfig: StoredEnvConfigEntry[],
  envSecrets: StoredEnvSecrets,
): {
  resolvedHeaders: Record<string, string>;
  resolvedQueryParams: Record<string, string>;
  resolvedEnv: Record<string, string>;
} {
  const resolvedHeaders: Record<string, string> = {};
  const resolvedQueryParams: Record<string, string> = {};
  const resolvedEnv: Record<string, string> = {};

  if (authMode === "bearer" && authSecrets.bearerToken) {
    resolvedHeaders["Authorization"] = `Bearer ${decryptSecretValue(authSecrets.bearerToken)}`;
  } else if (authMode === "api-key" && authSecrets.apiKey) {
    const val = decryptSecretValue(authSecrets.apiKey);
    const name = authConfig.apiKeyName || "X-API-Key";
    if (authConfig.apiKeyIn === "query") {
      resolvedQueryParams[name] = val;
    } else {
      resolvedHeaders[name] = val;
    }
  } else if (authMode === "basic" && authSecrets.basicPassword) {
    const user = authConfig.basicUsername || "";
    const pass = decryptSecretValue(authSecrets.basicPassword);
    resolvedHeaders["Authorization"] = `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
  }

  if (authSecrets.customHeaders) {
    for (const [name, enc] of Object.entries(authSecrets.customHeaders)) {
      resolvedHeaders[name] = decryptSecretValue(enc);
    }
  }

  for (const entry of envConfig) {
    if (entry.isSecret) {
      const enc = envSecrets[entry.key];
      if (enc) resolvedEnv[entry.key] = decryptSecretValue(enc);
    } else if (entry.value !== undefined) {
      resolvedEnv[entry.key] = entry.value;
    }
  }

  return { resolvedHeaders, resolvedQueryParams, resolvedEnv };
}

function mapInstallationRow(
  row: typeof appInstallations.$inferSelect,
  catalogRow: typeof marketplaceAppCatalog.$inferSelect | undefined,
  deviceName: string | undefined,
): AppInstallationRecord {
  const authConfig = safeParseJson<StoredAuthConfig>(row.authConfigJson, { mode: normalizeAuthMode(row.authMode) });
  const authSecrets = safeParseJson<StoredAuthSecrets>(row.authSecretsJson, {});
  const envConfig = safeParseJson<StoredEnvConfigEntry[]>(row.envConfigJson, []);
  const envSecrets = safeParseJson<StoredEnvSecrets>(row.envSecretsJson, {});
  const promptOverrides = safeParseJson<Record<string, string>>(row.promptOverridesJson, {});
  const logs = safeParseJson<string[]>(row.lastLogsJson, []);
  const discoveredTools = Array.isArray(row.discoveredToolsJson)
    ? (row.discoveredToolsJson as DbDiscoveredItemTool[]).map((t) => ({
        toolName: t.toolName,
        namespacedName: t.namespacedName,
        description: t.description,
        ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
        risk: normalizeRisk(t.risk),
        enabled: Boolean(t.enabled),
        ...(t.lastDiscoveredAt ? { lastDiscoveredAt: t.lastDiscoveredAt } : {}),
      }))
    : [];

  const itemType = (catalogRow?.itemType as MarketplaceItemType | undefined) ?? "mcp-server";
  const installMode = (row.installMode as MarketplaceInstallMode | undefined) ?? "remote-mcp";
  const prompts = Array.isArray(catalogRow?.promptsJson) ? catalogRow.promptsJson : [];
  const resources = Array.isArray(catalogRow?.resourcesJson) ? catalogRow.resourcesJson : [];

  return {
    id: row.id,
    appId: row.appId,
    deviceId: row.deviceId,
    ...(deviceName ? { deviceName } : {}),
    itemType,
    itemName: catalogRow?.name ?? row.appId,
    itemSlug: catalogRow?.slug ?? row.appId,
    itemIcon: catalogRow?.iconUrl ?? "braces",
    installMode,
    enabled: Boolean(row.enabled),
    status: (row.status as MarketplaceInstallStatus) || "installed",
    exposeViaMcp: Boolean(row.exposeViaMcp),
    defaultRisk: normalizeRisk(row.defaultRisk),
    ...(row.endpointUrl ? { endpointUrl: row.endpointUrl } : {}),
    localConfig: row.localConfigJson ?? catalogRow?.localConfigJson ?? null,
    authMode: row.authMode,
    auth: toPublicAuth(row.authMode, authConfig, authSecrets),
    env: toPublicEnv(envConfig, envSecrets),
    promptOverrides,
    discoveredTools,
    ...(row.lastHealthAt ? { lastHealthAt: row.lastHealthAt } : {}),
    ...(row.lastHealthMessage ? { lastHealthMessage: row.lastHealthMessage } : {}),
    ...(row.lastError ? { lastError: row.lastError } : {}),
    lastLogs: logs,
    promptsCount: prompts.length,
    resourcesCount: resources.length,
    installedAt: row.installedAt,
    updatedAt: row.updatedAt,
  };
}

function loadCatalogMap(userUid: string): Map<string, typeof marketplaceAppCatalog.$inferSelect> {
  const rows = db
    .select()
    .from(marketplaceAppCatalog)
    .where(or(isNull(marketplaceAppCatalog.ownerUid), eq(marketplaceAppCatalog.ownerUid, userUid)))
    .all();
  const map = new Map<string, typeof marketplaceAppCatalog.$inferSelect>();
  for (const row of rows) {
    map.set(normalizeItemSlug(row.slug) || row.id, row);
    map.set(row.id, row);
  }
  return map;
}

function loadDeviceNameMap(userUid: string): Map<string, string> {
  const rows = db
    .select({ id: devices.id, name: devices.name })
    .from(devices)
    .where(eq(devices.userUid, userUid))
    .all();
  return new Map(rows.map((d) => [d.id, d.name]));
}

export function listEnrichedInstallations(
  userUid: string,
  filters?: { deviceId?: string; appId?: string },
): AppInstallationRecord[] {
  const conditions = [eq(appInstallations.userUid, userUid)];
  if (filters?.deviceId) conditions.push(eq(appInstallations.deviceId, filters.deviceId));
  if (filters?.appId) conditions.push(eq(appInstallations.appId, filters.appId));

  const rows = db
    .select()
    .from(appInstallations)
    .where(and(...conditions))
    .orderBy(desc(appInstallations.updatedAt))
    .all();
  const catalogMap = loadCatalogMap(userUid);
  const deviceMap = loadDeviceNameMap(userUid);

  return rows.map((row) =>
    mapInstallationRow(
      row,
      catalogMap.get(normalizeItemSlug(row.appId)) ?? catalogMap.get(row.appId),
      deviceMap.get(row.deviceId),
    ),
  );
}

export function getEnrichedInstallation(
  userUid: string,
  installationId: string,
): AppInstallationRecord | undefined {
  const row = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.id, installationId), eq(appInstallations.userUid, userUid)))
    .limit(1)
    .get();
  if (!row) return undefined;
  const catalogMap = loadCatalogMap(userUid);
  const deviceMap = loadDeviceNameMap(userUid);
  return mapInstallationRow(
    row,
    catalogMap.get(normalizeItemSlug(row.appId)) ?? catalogMap.get(row.appId),
    deviceMap.get(row.deviceId),
  );
}

export function updateMarketplaceInstallation(
  userUid: string,
  installationId: string,
  input: {
    enabled?: boolean;
    exposeViaMcp?: boolean;
    defaultRisk?: OperationRisk;
    endpointUrl?: string;
    localConfig?: Partial<MarketplaceLocalConfig>;
    auth?: LocalMcpAuthInput;
    env?: LocalMcpEnvInput[];
    promptOverrides?: Record<string, string>;
  },
): AppInstallationRecord | null {
  const existing = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.id, installationId), eq(appInstallations.userUid, userUid)))
    .limit(1)
    .get();
  if (!existing) return null;

  const prevAuthCfg = safeParseJson<StoredAuthConfig>(existing.authConfigJson, {
    mode: normalizeAuthMode(existing.authMode),
  });
  const prevAuthSecrets = safeParseJson<StoredAuthSecrets>(existing.authSecretsJson, {});
  const prevEnvCfg = safeParseJson<StoredEnvConfigEntry[]>(existing.envConfigJson, []);
  const prevEnvSecrets = safeParseJson<StoredEnvSecrets>(existing.envSecretsJson, {});

  const { authMode, authConfig, authSecrets } = mergeAuthInput(input.auth, prevAuthCfg, prevAuthSecrets);
  const { envConfig, envSecrets } = mergeEnvInput(input.env, prevEnvCfg, prevEnvSecrets);
  const mergedLocalConfig = input.localConfig
    ? sanitizeLocalConfig({ ...(existing.localConfigJson ?? { transport: "stdio-mcp" }), ...input.localConfig })
    : existing.localConfigJson;

  const now = new Date().toISOString();
  db.update(appInstallations)
    .set({
      ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
      ...(typeof input.exposeViaMcp === "boolean" ? { exposeViaMcp: input.exposeViaMcp } : {}),
      ...(input.defaultRisk ? { defaultRisk: normalizeRisk(input.defaultRisk) } : {}),
      ...(typeof input.endpointUrl === "string" ? { endpointUrl: input.endpointUrl.trim() || null } : {}),
      localConfigJson: mergedLocalConfig ?? null,
      authMode,
      authConfigJson: JSON.stringify(authConfig),
      authSecretsJson: JSON.stringify(authSecrets),
      envConfigJson: JSON.stringify(envConfig),
      envSecretsJson: JSON.stringify(envSecrets),
      ...(input.promptOverrides ? { promptOverridesJson: JSON.stringify(input.promptOverrides) } : {}),
      updatedAt: now,
    })
    .where(eq(appInstallations.id, installationId))
    .run();

  return getEnrichedInstallation(userUid, installationId) ?? null;
}

export function deleteMarketplaceInstallationById(
  userUid: string,
  installationId: string,
): boolean {
  const deleted = db
    .delete(appInstallations)
    .where(and(eq(appInstallations.id, installationId), eq(appInstallations.userUid, userUid)))
    .returning({ id: appInstallations.id })
    .all();
  return deleted.length > 0;
}

function buildRuntimePayloadFromRow(
  row: typeof appInstallations.$inferSelect,
  catalogRow: typeof marketplaceAppCatalog.$inferSelect | undefined,
  extra?: Partial<LocalMcpRuntimePayload>,
): LocalMcpRuntimePayload {
  const cfg: DbMarketplaceLocalConfig = row.localConfigJson ?? catalogRow?.localConfigJson ?? { transport: "stdio-mcp" };
  const authCfg = safeParseJson<StoredAuthConfig>(row.authConfigJson, { mode: normalizeAuthMode(row.authMode) });
  const authSecrets = safeParseJson<StoredAuthSecrets>(row.authSecretsJson, {});
  const envCfg = safeParseJson<StoredEnvConfigEntry[]>(row.envConfigJson, []);
  const envSecrets = safeParseJson<StoredEnvSecrets>(row.envSecretsJson, {});
  const { resolvedHeaders, resolvedQueryParams, resolvedEnv } = resolveRuntimeSecrets(
    row.authMode,
    authCfg,
    authSecrets,
    envCfg,
    envSecrets,
  );

  return {
    pluginId: row.id,
    slug: normalizeItemSlug(catalogRow?.slug ?? row.appId) || row.appId,
    sourceType: cfg.sourceType ?? "local",
    ...(cfg.sourceUrl ? { sourceUrl: cfg.sourceUrl } : {}),
    ...(cfg.sourceRef ? { sourceRef: cfg.sourceRef } : {}),
    ...(cfg.packageSpec ? { packageSpec: cfg.packageSpec } : {}),
    ...(cfg.localPath ? { localPath: cfg.localPath } : {}),
    transport: normalizeTransport(cfg.transport),
    ...(cfg.prerequisites ? { prerequisites: cfg.prerequisites } : {}),
    ...(cfg.installSteps ? { installSteps: cfg.installSteps } : {}),
    ...(cfg.command ? { command: cfg.command } : {}),
    ...(cfg.args ? { args: cfg.args } : {}),
    ...(cfg.workingSubdir ? { workingSubdir: cfg.workingSubdir } : {}),
    ...(cfg.httpHost ? { httpHost: cfg.httpHost } : {}),
    ...(cfg.httpPort !== undefined ? { httpPort: cfg.httpPort } : {}),
    ...(cfg.healthPath ? { healthPath: cfg.healthPath } : {}),
    ...(cfg.mcpCommand ? { mcpCommand: cfg.mcpCommand } : {}),
    ...(cfg.mcpArgs ? { mcpArgs: cfg.mcpArgs } : {}),
    ...(cfg.mcpEndpointPath ? { mcpEndpointPath: cfg.mcpEndpointPath } : {}),
    authMode: normalizeAuthMode(row.authMode),
    resolvedHeaders,
    resolvedQueryParams,
    resolvedEnv,
    ...extra,
  };
}

function appendLogs(prevRaw: string | null | undefined, message: string): string {
  const prev = safeParseJson<string[]>(prevRaw, []);
  const redacted = redactSensitiveOutput(message).text.slice(0, 1200);
  const next = [...prev, `[${new Date().toISOString()}] ${redacted}`].slice(-MAX_LOGS);
  return JSON.stringify(next);
}

export async function runLocalMcpAction(
  store: MyShellStore,
  userUid: string,
  installationId: string,
  action: LocalMcpLifecycleAction,
  options: { actor: string; source?: "mcp" | "console" | "internal"; approvalGranted?: boolean; approvalRequestId?: string },
): Promise<{
  allowed: boolean;
  reason: string;
  output?: string;
  installation?: AppInstallationRecord;
  redactedCount: number;
}> {
  const row = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.id, installationId), eq(appInstallations.userUid, userUid)))
    .limit(1)
    .get();
  if (!row) {
    return { allowed: false, reason: "installation-not-found", redactedCount: 0 };
  }

  const catalogRow = loadCatalogMap(userUid).get(normalizeItemSlug(row.appId)) ?? loadCatalogMap(userUid).get(row.appId);
  const payload = buildRuntimePayloadFromRow(row, catalogRow);
  const risk: OperationRisk =
    action === "health" || action === "check-prereqs" || action === "discover" || action === "logs"
      ? "read"
      : "write";

  const dispatchRes = await store.dispatchLocalMcpCommand(userUid, {
    deviceId: row.deviceId,
    toolName: `plugin.${action}`,
    risk,
    actor: options.actor,
    runtimePayload: payload,
    ...(options.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
    ...(options.approvalRequestId !== undefined ? { approvalRequestId: options.approvalRequestId } : {}),
    source: options.source ?? "console",
  });

  const now = new Date().toISOString();
  const updates: Partial<typeof appInstallations.$inferInsert> = {
    updatedAt: now,
    lastLogsJson: appendLogs(row.lastLogsJson, `${action}: ${dispatchRes.allowed ? "ok" : dispatchRes.reason} ${dispatchRes.output ?? ""}`),
  };

  if (action === "health") {
    updates.lastHealthAt = now;
    updates.lastHealthMessage = redactSensitiveOutput(dispatchRes.output ?? dispatchRes.reason).text.slice(0, 400);
    updates.status = dispatchRes.allowed ? "running" : "error";
    updates.lastError = dispatchRes.allowed ? null : dispatchRes.reason;
  } else if (action === "install") {
    updates.status = dispatchRes.allowed ? "installed" : "error";
    updates.lastError = dispatchRes.allowed ? null : dispatchRes.reason;
  } else if (action === "start" || action === "restart") {
    updates.status = dispatchRes.allowed ? "running" : "error";
    updates.lastError = dispatchRes.allowed ? null : dispatchRes.reason;
  } else if (action === "stop") {
    updates.status = dispatchRes.allowed ? "stopped" : row.status;
  } else if (action === "discover" && dispatchRes.allowed && dispatchRes.output) {
    try {
      const parsed = JSON.parse(dispatchRes.output) as {
        tools?: Array<{ name?: string; description?: string; inputSchema?: Record<string, unknown> }>;
      };
      if (Array.isArray(parsed.tools)) {
        const slug = normalizeItemSlug(catalogRow?.slug ?? row.appId) || row.appId;
        const tools: DbDiscoveredItemTool[] = parsed.tools
          .filter((t): t is { name: string; description?: string; inputSchema?: Record<string, unknown> } =>
            typeof t?.name === "string" && Boolean(t.name.trim()),
          )
          .slice(0, 128)
          .map((t) => ({
            toolName: t.name.trim(),
            namespacedName: buildMarketplaceToolNamespace(row.deviceId, slug, t.name.trim()),
            description: typeof t.description === "string" ? t.description.slice(0, 500) : t.name.trim(),
            ...(t.inputSchema && typeof t.inputSchema === "object" ? { inputSchema: t.inputSchema } : {}),
            risk: normalizeRisk(row.defaultRisk),
            enabled: true,
            lastDiscoveredAt: now,
          }));
        updates.discoveredToolsJson = tools;
      }
    } catch {
      // Keep previous discovered tools if output is non-JSON
    }
  }

  db.update(appInstallations).set(updates).where(eq(appInstallations.id, row.id)).run();
  const updated = getEnrichedInstallation(userUid, row.id);
  return {
    allowed: dispatchRes.allowed,
    reason: dispatchRes.reason,
    ...(dispatchRes.output !== undefined ? { output: dispatchRes.output } : {}),
    ...(updated ? { installation: updated } : {}),
    redactedCount: dispatchRes.redactedCount,
  };
}

export async function invokeLocalMcpTool(
  store: MyShellStore,
  userUid: string,
  installationId: string,
  toolName: string,
  args: Record<string, unknown>,
  options: { actor: string; source?: "mcp" | "console" | "internal"; approvalGranted?: boolean; approvalRequestId?: string },
): Promise<{
  allowed: boolean;
  reason: string;
  output?: string;
  redactedCount: number;
}> {
  const row = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.id, installationId), eq(appInstallations.userUid, userUid)))
    .limit(1)
    .get();
  if (!row) {
    return { allowed: false, reason: "installation-not-found", redactedCount: 0 };
  }
  const catalogRow = loadCatalogMap(userUid).get(normalizeItemSlug(row.appId)) ?? loadCatalogMap(userUid).get(row.appId);
  const discovered = Array.isArray(row.discoveredToolsJson) ? row.discoveredToolsJson : [];
  const toolMeta = discovered.find((t) => t.toolName === toolName);
  const risk = normalizeRisk(toolMeta?.risk ?? row.defaultRisk);
  const payload = buildRuntimePayloadFromRow(row, catalogRow, {
    toolName,
    toolArguments: args,
  });

  const dispatchRes = await store.dispatchLocalMcpCommand(userUid, {
    deviceId: row.deviceId,
    toolName: "plugin.invoke",
    risk,
    actor: options.actor,
    runtimePayload: payload,
    ...(options.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
    ...(options.approvalRequestId !== undefined ? { approvalRequestId: options.approvalRequestId } : {}),
    source: options.source ?? "console",
  });

  db.update(appInstallations)
    .set({
      updatedAt: new Date().toISOString(),
      lastLogsJson: appendLogs(
        row.lastLogsJson,
        `invoke ${toolName}: ${dispatchRes.allowed ? "ok" : dispatchRes.reason}`,
      ),
    })
    .where(eq(appInstallations.id, row.id))
    .run();

  return {
    allowed: dispatchRes.allowed,
    reason: dispatchRes.reason,
    ...(dispatchRes.output !== undefined ? { output: dispatchRes.output } : {}),
    redactedCount: dispatchRes.redactedCount,
  };
}

export async function discoverLocalMcpServersOnDevice(
  store: MyShellStore,
  userUid: string,
  deviceId: string,
  configJson?: string,
): Promise<{
  allowed: boolean;
  reason: string;
  report?: DeviceLocalDiscoveryReport;
}> {
  const existingSlugs = new Set(
    listEnrichedInstallations(userUid, { deviceId }).map((inst) => normalizeItemSlug(inst.itemSlug ?? inst.appId)),
  );

  // If the user pasted mcpServers JSON (e.g., HexStrike-AI stdio config), parse it immediately
  if (typeof configJson === "string" && configJson.trim()) {
    const parsed = parseMcpConfigJson(configJson, "Pasted mcpServers JSON", "inline-json");
    const discovered = parsed.servers.map((svc) => ({
      ...svc,
      alreadyConfigured: existingSlugs.has(normalizeItemSlug(svc.slug)),
    }));
    const warnings = [
      ...(parsed.warning ? [parsed.warning] : []),
      ...(discovered.length === 0 && !parsed.warning ? ["No valid mcpServers entries found in JSON."] : []),
    ];
    return {
      allowed: true,
      reason: discovered.length > 0 ? "json-parsed" : "no-servers-in-json",
      report: {
        scannedAt: new Date().toISOString(),
        discovered,
        runtimes: [],
        configSourcesChecked: [
          {
            label: "Pasted mcpServers JSON",
            path: "inline-json",
            exists: true,
            serverCount: discovered.length,
          },
        ],
        warnings,
      },
    };
  }

  const dispatchRes = await store.dispatchLocalMcpCommand(userUid, {
    deviceId,
    toolName: "plugin.discover-local",
    risk: "read",
    actor: "workspace-owner",
    runtimePayload: {
      pluginId: "discovery",
      slug: "discovery",
      sourceType: "local",
      transport: "stdio-mcp",
      authMode: "none",
    },
    source: "console",
  });

  if (!dispatchRes.allowed || !dispatchRes.output) {
    return { allowed: false, reason: dispatchRes.reason };
  }

  try {
    const report = JSON.parse(dispatchRes.output) as DeviceLocalDiscoveryReport;
    if (Array.isArray(report.discovered)) {
      report.discovered = report.discovered.map((svc) => ({
        ...svc,
        alreadyConfigured: existingSlugs.has(normalizeItemSlug(svc.slug)),
      }));
    }
    return { allowed: true, reason: "ok", report };
  } catch {
    return { allowed: false, reason: "invalid-discovery-output" };
  }
}

export function attachLocalMcpToDevice(
  userUid: string,
  deviceId: string,
  input: {
    slug: string;
    name: string;
    description?: string;
    localConfig: MarketplaceLocalConfig;
    auth?: LocalMcpAuthInput;
    env?: LocalMcpEnvInput[];
    defaultRisk?: OperationRisk;
    exposeViaMcp?: boolean;
  },
): { appId: string; installation: AppInstallationRecord } {
  const cleanSlug = normalizeItemSlug(input.slug || input.name) || `local-mcp-${crypto.randomUUID().slice(0, 6)}`;
  const cleanName = input.name.trim().slice(0, 120) || cleanSlug;
  const localConfig = sanitizeLocalConfig({
    ...input.localConfig,
    sourceType: input.localConfig.sourceType ?? "local",
  }) ?? { transport: "stdio-mcp", sourceType: "local" };

  // Find existing global or owner-private catalog item by slug, or create a private local mcp-server item
  const existingCatalog = db
    .select()
    .from(marketplaceAppCatalog)
    .where(
      and(
        eq(marketplaceAppCatalog.slug, cleanSlug),
        or(isNull(marketplaceAppCatalog.ownerUid), eq(marketplaceAppCatalog.ownerUid, userUid)),
      ),
    )
    .limit(1)
    .get();

  const now = new Date().toISOString();
  let appSlug = cleanSlug;
  if (!existingCatalog) {
    const appId = `priv-${crypto.randomUUID().slice(0, 10)}`;
    const baseUrl = localConfig.httpPort
      ? `http://${localConfig.httpHost || "127.0.0.1"}:${localConfig.httpPort}`
      : "http://127.0.0.1:0";
    db.insert(marketplaceAppCatalog)
      .values({
        id: appId,
        ownerUid: userUid,
        visibility: "private",
        slug: cleanSlug,
        name: cleanName,
        publisher: "Local Device MCP",
        category: "ai-tools",
        description: input.description?.trim().slice(0, 400) || `Local MCP server attached on device ${deviceId}`,
        protocolsJson: ["mcp"],
        authMethodsJson: ["none"],
        capabilitiesJson: ["mcp.tools", "local.device"],
        featured: false,
        recommendedTransport: "device-tunnel",
        authType: "none",
        baseUrl,
        isPublished: true,
        iconUrl: "terminal",
        itemType: "mcp-server",
        installMode: "local-device",
        localConfigJson: localConfig,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  } else {
    appSlug = normalizeItemSlug(existingCatalog.slug) || existingCatalog.id;
  }

  const existingInst = db
    .select()
    .from(appInstallations)
    .where(
      and(
        eq(appInstallations.userUid, userUid),
        eq(appInstallations.appId, appSlug),
        eq(appInstallations.deviceId, deviceId),
      ),
    )
    .limit(1)
    .get();

  const { authMode, authConfig, authSecrets } = mergeAuthInput(
    input.auth,
    safeParseJson<StoredAuthConfig>(existingInst?.authConfigJson, { mode: "none" }),
    safeParseJson<StoredAuthSecrets>(existingInst?.authSecretsJson, {}),
  );
  const { envConfig, envSecrets } = mergeEnvInput(
    input.env,
    safeParseJson<StoredEnvConfigEntry[]>(existingInst?.envConfigJson, []),
    safeParseJson<StoredEnvSecrets>(existingInst?.envSecretsJson, {}),
  );

  let installationId: string;
  if (existingInst) {
    installationId = existingInst.id;
    db.update(appInstallations)
      .set({
        installMode: "local-device",
        enabled: true,
        exposeViaMcp: input.exposeViaMcp ?? existingInst.exposeViaMcp,
        defaultRisk: normalizeRisk(input.defaultRisk ?? existingInst.defaultRisk),
        localConfigJson: localConfig,
        authMode,
        authConfigJson: JSON.stringify(authConfig),
        authSecretsJson: JSON.stringify(authSecrets),
        envConfigJson: JSON.stringify(envConfig),
        envSecretsJson: JSON.stringify(envSecrets),
        updatedAt: now,
      })
      .where(eq(appInstallations.id, existingInst.id))
      .run();
  } else {
    installationId = `appinst-${crypto.randomUUID().slice(0, 12)}`;
    db.insert(appInstallations)
      .values({
        id: installationId,
        userUid,
        appId: appSlug,
        deviceId,
        installMode: "local-device",
        enabled: true,
        status: "installed",
        exposeViaMcp: input.exposeViaMcp ?? true,
        defaultRisk: normalizeRisk(input.defaultRisk ?? localConfig.defaultRisk ?? "write"),
        localConfigJson: localConfig,
        authMode,
        authConfigJson: JSON.stringify(authConfig),
        authSecretsJson: JSON.stringify(authSecrets),
        envConfigJson: JSON.stringify(envConfig),
        envSecretsJson: JSON.stringify(envSecrets),
        installedAt: now,
        updatedAt: now,
      })
      .run();
  }

  return {
    appId: appSlug,
    installation: getEnrichedInstallation(userUid, installationId)!,
  };
}

// --- Unified MyShell MCP Server Exposure (tools, prompts, resources) ---

export interface McpExposedMarketplaceTool {
  namespacedName: string;
  installationId: string;
  itemName: string;
  itemType: MarketplaceItemType;
  deviceId: string;
  deviceName: string;
  toolName: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  risk: OperationRisk;
}

export interface McpExposedMarketplacePrompt {
  name: string;
  title?: string;
  description: string;
  itemName: string;
  itemType: MarketplaceItemType;
  deviceId: string;
  deviceName: string;
  installationId: string;
  arguments?: MarketplacePromptDefinition["arguments"];
  template: string;
  overrides?: Record<string, string>;
}

export interface McpExposedMarketplaceResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  content: string;
  itemName: string;
  itemType: MarketplaceItemType;
  deviceId: string;
  deviceName: string;
  installationId: string;
}

export function listMarketplaceCapabilitiesForMcp(userUid: string): {
  tools: McpExposedMarketplaceTool[];
  prompts: McpExposedMarketplacePrompt[];
  resources: McpExposedMarketplaceResource[];
} {
  const rows = db
    .select()
    .from(appInstallations)
    .where(and(eq(appInstallations.userUid, userUid), eq(appInstallations.enabled, true), eq(appInstallations.exposeViaMcp, true)))
    .all();

  const catalogMap = loadCatalogMap(userUid);
  const deviceMap = loadDeviceNameMap(userUid);

  const tools: McpExposedMarketplaceTool[] = [];
  const prompts: McpExposedMarketplacePrompt[] = [];
  const resources: McpExposedMarketplaceResource[] = [];

  for (const row of rows) {
    const slug = normalizeItemSlug(row.appId) || row.appId;
    const cat = catalogMap.get(slug) ?? catalogMap.get(row.appId);
    const itemName = cat?.name ?? row.appId;
    const itemType = (cat?.itemType as MarketplaceItemType | undefined) ?? "mcp-server";
    const deviceName = deviceMap.get(row.deviceId) ?? row.deviceId;
    const overrides = safeParseJson<Record<string, string>>(row.promptOverridesJson, {});

    // 1. Discovered tools from local MCP server installations
    if (Array.isArray(row.discoveredToolsJson)) {
      for (const tool of row.discoveredToolsJson as DbDiscoveredItemTool[]) {
        if (!tool.enabled) continue;
        tools.push({
          namespacedName: tool.namespacedName || buildMarketplaceToolNamespace(row.deviceId, slug, tool.toolName),
          installationId: row.id,
          itemName,
          itemType,
          deviceId: row.deviceId,
          deviceName,
          toolName: tool.toolName,
          description: tool.description || tool.toolName,
          ...(tool.inputSchema ? { inputSchema: tool.inputSchema } : {}),
          risk: normalizeRisk(tool.risk ?? row.defaultRisk),
        });
      }
    }

    // 2. Expose prompts from Agents, Skills, and Extensions
    if (Array.isArray(cat?.promptsJson)) {
      for (const prompt of cat.promptsJson as MarketplacePromptDefinition[]) {
        if (!prompt?.name || !prompt?.template) continue;
        prompts.push({
          name: buildMarketplacePromptName(slug, prompt.name),
          ...(prompt.title ? { title: prompt.title } : {}),
          description: `[${itemType} · ${itemName} · ${deviceName}] ${prompt.description || prompt.name}`,
          itemName,
          itemType,
          deviceId: row.deviceId,
          deviceName,
          installationId: row.id,
          ...(Array.isArray(prompt.arguments) ? { arguments: prompt.arguments } : {}),
          template: prompt.template,
          overrides,
        });
      }
    }

    // 3. Expose agent/skill instructions as a primary markdown resource
    if (cat?.instructionsMarkdown?.trim()) {
      const instructionsUri = `myshell://marketplace/${row.deviceId}/${slug}/instructions.md`;
      resources.push({
        uri: instructionsUri,
        name: `${itemName} Instructions`,
        description: `[${itemType} · ${deviceName}] System instructions and guidance for ${itemName}`,
        mimeType: "text/markdown",
        content: cat.instructionsMarkdown.slice(0, MAX_RESOURCE_READ_BYTES),
        itemName,
        itemType,
        deviceId: row.deviceId,
        deviceName,
        installationId: row.id,
      });
    }

    // 4. Expose declared resources from Agents, Skills, and Extensions
    if (Array.isArray(cat?.resourcesJson)) {
      for (const resource of cat.resourcesJson as MarketplaceResourceDefinition[]) {
        if (!resource?.uri || !resource?.name) continue;
        const scopedUri = resource.uri.startsWith("myshell://")
          ? resource.uri
          : `myshell://marketplace/${row.deviceId}/${slug}/${resource.uri.replace(/^\/+/, "")}`;
        resources.push({
          uri: scopedUri,
          name: resource.name,
          description: `[${itemType} · ${itemName} · ${deviceName}] ${resource.description || resource.name}`,
          mimeType: resource.mimeType || "text/plain",
          content: (resource.content ?? "").slice(0, MAX_RESOURCE_READ_BYTES),
          itemName,
          itemType,
          deviceId: row.deviceId,
          deviceName,
          installationId: row.id,
        });
      }
    }
  }

  return { tools, prompts, resources };
}
