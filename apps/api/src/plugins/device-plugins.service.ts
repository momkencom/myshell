import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type {
  DeviceLocalDiscoveryReport,
  DevicePluginAuthMode,
  DevicePluginAuthPublic,
  DevicePluginEnvPublic,
  DevicePluginInstallStep,
  DevicePluginPrerequisiteReport,
  DevicePluginRecord,
  DevicePluginRuntimePayload,
  DevicePluginSourceType,
  DevicePluginStatus,
  DevicePluginToolRecord,
  DevicePluginTransport,
  OperationRisk,
} from "@myshell/contracts";
import {
  db,
  decryptSecretValue,
  devicePlugins,
  devicePluginTools,
  encryptSecretValue,
  maskSecretValue,
  type EncryptedSecretPayload,
} from "@myshell/database";
import { parseMcpConfigJson } from "@myshell/agent";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import type { MyShellStore } from "../store/myshell.store.js";
import {
  buildPluginToolNamespace,
  getEffectivePluginRecipe as getDevicePluginRecipe,
  isAllowedLoopbackHost,
  isValidEnvKey,
  isValidOperationRisk,
  isValidPluginAuthMode,
  isValidPluginSource,
  isValidPluginTransport,
  normalizePluginSlug,
  validateGitRepoUrl,
  validateHeaderName,
  validateHttpPort,
  validateInstallSteps,
  validateRelativeSubpath,
  validateStructuredArgs,
  validateStructuredCommand,
} from "./plugin-recipes.js";

interface StoredAuthConfig {
  mode: DevicePluginAuthMode;
  tokenVaultSecretId?: string;
  tokenMasked?: string;
  apiKeyName?: string;
  apiKeyIn?: "header" | "query";
  apiKeyVaultSecretId?: string;
  apiKeyMasked?: string;
  basicUsername?: string;
  basicPasswordVaultSecretId?: string;
  basicPasswordMasked?: string;
  customHeaders?: Array<{
    name: string;
    maskedHint?: string;
    vaultSecretId?: string;
  }>;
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
  vaultSecretId?: string;
}

type StoredEnvSecrets = Record<string, EncryptedSecretPayload>;

export interface PluginAuthInput {
  mode: DevicePluginAuthMode;
  bearerToken?: string;
  clearBearerToken?: boolean;
  tokenVaultSecretId?: string;
  apiKeyName?: string;
  apiKeyIn?: "header" | "query";
  apiKey?: string;
  clearApiKey?: boolean;
  apiKeyVaultSecretId?: string;
  basicUsername?: string;
  basicPassword?: string;
  clearBasicPassword?: boolean;
  basicPasswordVaultSecretId?: string;
  customHeaders?: Array<{
    name: string;
    value?: string;
    vaultSecretId?: string;
    keepExisting?: boolean;
  }>;
}

export interface PluginEnvInput {
  key: string;
  isSecret: boolean;
  value?: string;
  vaultSecretId?: string;
  keepExisting?: boolean;
}

export interface UpsertDevicePluginInput {
  slug?: string;
  name: string;
  description?: string;
  recipeId?: string;
  sourceType: DevicePluginSourceType;
  sourceUrl?: string;
  sourceRef?: string;
  packageSpec?: string;
  localPath?: string;
  transport: DevicePluginTransport;
  installSteps?: DevicePluginInstallStep[];
  command?: string;
  args?: string[];
  workingSubdir?: string;
  httpHost?: string;
  httpPort?: number;
  healthPath?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpEndpointPath?: string;
  auth?: PluginAuthInput;
  env?: PluginEnvInput[];
  defaultRisk?: OperationRisk;
  exposeViaMcp?: boolean;
}

export type DevicePluginLifecycleAction =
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

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("UNIQUE constraint failed") || msg.includes("uidx_device_plugins_device_slug");
}

function mapToolRow(row: typeof devicePluginTools.$inferSelect): DevicePluginToolRecord {
  const parsedSchema = safeParseJson<Record<string, unknown> | undefined>(
    row.inputSchemaJson,
    undefined,
  );
  return {
    id: row.id,
    pluginId: row.pluginId,
    deviceId: row.deviceId,
    toolName: row.toolName,
    namespacedName: row.namespacedName,
    description: row.description,
    ...(parsedSchema ? { inputSchema: parsedSchema } : {}),
    risk: isValidOperationRisk(row.risk) ? row.risk : "write",
    enabled: Boolean(row.enabled),
    lastDiscoveredAt: row.lastDiscoveredAt,
  };
}

function toPublicAuth(
  authModeRaw: string,
  authConfig: StoredAuthConfig,
  authSecrets: StoredAuthSecrets,
): DevicePluginAuthPublic {
  const mode = isValidPluginAuthMode(authModeRaw) ? authModeRaw : "none";
  const publicAuth: DevicePluginAuthPublic = { mode };

  if (mode === "bearer") {
    const hasInline = Boolean(authSecrets.bearerToken);
    const hasVault = Boolean(authConfig.tokenVaultSecretId);
    publicAuth.hasToken = hasInline || hasVault;
    const tokenMasked = authConfig.tokenMasked ?? authSecrets.bearerToken?.maskedHint;
    if (tokenMasked) {
      publicAuth.tokenMasked = tokenMasked;
    }
    if (authConfig.tokenVaultSecretId) {
      publicAuth.tokenVaultSecretId = authConfig.tokenVaultSecretId;
    }
  } else if (mode === "api-key") {
    publicAuth.apiKeyName = authConfig.apiKeyName || "X-API-Key";
    publicAuth.apiKeyIn = authConfig.apiKeyIn === "query" ? "query" : "header";
    const hasInline = Boolean(authSecrets.apiKey);
    const hasVault = Boolean(authConfig.apiKeyVaultSecretId);
    publicAuth.hasApiKey = hasInline || hasVault;
    const apiKeyMasked = authConfig.apiKeyMasked ?? authSecrets.apiKey?.maskedHint;
    if (apiKeyMasked) {
      publicAuth.apiKeyMasked = apiKeyMasked;
    }
    if (authConfig.apiKeyVaultSecretId) {
      publicAuth.apiKeyVaultSecretId = authConfig.apiKeyVaultSecretId;
    }
  } else if (mode === "basic") {
    if (authConfig.basicUsername) publicAuth.basicUsername = authConfig.basicUsername;
    const hasInline = Boolean(authSecrets.basicPassword);
    const hasVault = Boolean(authConfig.basicPasswordVaultSecretId);
    publicAuth.hasBasicPassword = hasInline || hasVault;
    const basicPasswordMasked =
      authConfig.basicPasswordMasked ?? authSecrets.basicPassword?.maskedHint;
    if (basicPasswordMasked) {
      publicAuth.basicPasswordMasked = basicPasswordMasked;
    }
    if (authConfig.basicPasswordVaultSecretId) {
      publicAuth.basicPasswordVaultSecretId = authConfig.basicPasswordVaultSecretId;
    }
  }

  if (authConfig.customHeaders && authConfig.customHeaders.length > 0) {
    publicAuth.customHeaders = authConfig.customHeaders.map((h) => {
      const secretPayload = authSecrets.customHeaders?.[h.name];
      const hasValue = Boolean(secretPayload || h.vaultSecretId);
      const maskedHint = h.maskedHint ?? secretPayload?.maskedHint;
      return {
        name: h.name,
        hasValue,
        ...(maskedHint ? { maskedHint } : {}),
        ...(h.vaultSecretId ? { vaultSecretId: h.vaultSecretId } : {}),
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
      const secretPayload = envSecrets[entry.key];
      const maskedHint = entry.maskedHint ?? secretPayload?.maskedHint;
      return {
        key: entry.key,
        isSecret: true,
        hasValue: Boolean(secretPayload || entry.vaultSecretId),
        ...(maskedHint ? { maskedHint } : {}),
        ...(entry.vaultSecretId ? { vaultSecretId: entry.vaultSecretId } : {}),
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

function mapPluginRow(
  row: typeof devicePlugins.$inferSelect,
  tools: DevicePluginToolRecord[],
): DevicePluginRecord {
  const authConfig = safeParseJson<StoredAuthConfig>(row.authConfigJson, {
    mode: isValidPluginAuthMode(row.authMode) ? row.authMode : "none",
  });
  const authSecrets = safeParseJson<StoredAuthSecrets>(row.authSecretsJson, {});
  const envConfig = safeParseJson<StoredEnvConfigEntry[]>(row.envConfigJson, []);
  const envSecrets = safeParseJson<StoredEnvSecrets>(row.envSecretsJson, {});

  return {
    id: row.id,
    deviceId: row.deviceId,
    slug: row.slug,
    name: row.name,
    description: row.description,
    ...(row.recipeId ? { recipeId: row.recipeId } : {}),
    sourceType: isValidPluginSource(row.sourceType) ? row.sourceType : "local",
    ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
    ...(row.sourceRef ? { sourceRef: row.sourceRef } : {}),
    ...(row.packageSpec ? { packageSpec: row.packageSpec } : {}),
    ...(row.localPath ? { localPath: row.localPath } : {}),
    transport: isValidPluginTransport(row.transport) ? row.transport : "stdio-mcp",
    installSteps: safeParseJson<DevicePluginInstallStep[]>(row.installStepsJson, []),
    ...(row.command ? { command: row.command } : {}),
    args: safeParseJson<string[]>(row.argsJson, []),
    ...(row.workingSubdir ? { workingSubdir: row.workingSubdir } : {}),
    httpHost: row.httpHost || "127.0.0.1",
    ...(row.httpPort ? { httpPort: row.httpPort } : {}),
    healthPath: row.healthPath || "/health",
    ...(row.mcpCommand ? { mcpCommand: row.mcpCommand } : {}),
    mcpArgs: safeParseJson<string[]>(row.mcpArgsJson, []),
    mcpEndpointPath: row.mcpEndpointPath || "/mcp",
    auth: toPublicAuth(row.authMode, authConfig, authSecrets),
    env: toPublicEnv(envConfig, envSecrets),
    defaultRisk: isValidOperationRisk(row.defaultRisk) ? row.defaultRisk : "write",
    exposeViaMcp: Boolean(row.exposeViaMcp),
    status: (row.status as DevicePluginStatus) || "not-installed",
    ...(row.lastHealthAt ? { lastHealthAt: row.lastHealthAt } : {}),
    ...(row.lastHealthMessage ? { lastHealthMessage: row.lastHealthMessage } : {}),
    ...(row.lastError ? { lastError: row.lastError } : {}),
    lastLogs: safeParseJson<string[]>(row.lastLogsJson, []),
    tools,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildCustomHeadersStorage(
  customHeadersInput: PluginAuthInput["customHeaders"] | undefined,
  existingConfig: StoredAuthConfig,
  existingSecrets: StoredAuthSecrets,
): {
  headers: Array<{ name: string; maskedHint?: string; vaultSecretId?: string }>;
  secrets: Record<string, EncryptedSecretPayload>;
} {
  if (customHeadersInput === undefined) {
    return {
      headers: existingConfig.customHeaders ?? [],
      secrets: existingSecrets.customHeaders ?? {},
    };
  }
  const existingHeadersMap = new Map(
    (existingConfig.customHeaders ?? []).map((item) => [item.name, item]),
  );
  const existingCustomSecrets = existingSecrets.customHeaders ?? {};
  const nextHeaders: Array<{ name: string; maskedHint?: string; vaultSecretId?: string }> = [];
  const nextCustomSecrets: Record<string, EncryptedSecretPayload> = {};

  for (const h of customHeadersInput.slice(0, 16)) {
    const rawName = h.name?.trim() ?? "";
    if (!rawName) continue;
    const name = validateHeaderName(rawName);
    if (h.vaultSecretId && h.vaultSecretId.trim()) {
      nextHeaders.push({
        name,
        vaultSecretId: h.vaultSecretId.trim(),
        maskedHint: "Vault secret",
      });
    } else if (h.value !== undefined && h.value.length > 0) {
      if (/[\r\n\0]/.test(h.value)) throw new Error("invalid-header-value");
      const enc = encryptSecretValue(h.value);
      nextCustomSecrets[name] = enc;
      nextHeaders.push({ name, maskedHint: enc.maskedHint });
    } else if (h.keepExisting) {
      const prevMeta = existingHeadersMap.get(name);
      const prevSec = existingCustomSecrets[name];
      if (prevSec) {
        nextCustomSecrets[name] = prevSec;
        nextHeaders.push({ name, maskedHint: prevSec.maskedHint });
      } else if (prevMeta?.vaultSecretId) {
        nextHeaders.push({
          name,
          vaultSecretId: prevMeta.vaultSecretId,
          maskedHint: prevMeta.maskedHint ?? "Vault secret",
        });
      }
    }
  }
  return { headers: nextHeaders, secrets: nextCustomSecrets };
}

function buildAuthStorage(
  input: PluginAuthInput | undefined,
  existingConfig: StoredAuthConfig,
  existingSecrets: StoredAuthSecrets,
): { mode: DevicePluginAuthMode; config: StoredAuthConfig; secrets: StoredAuthSecrets } {
  const mode = input?.mode ?? existingConfig.mode ?? "none";
  if (!isValidPluginAuthMode(mode)) {
    throw new Error("invalid-plugin-auth-mode");
  }

  const customHeaders = buildCustomHeadersStorage(
    input?.customHeaders,
    existingConfig,
    existingSecrets,
  );
  const attachCustomHeaders = (
    config: StoredAuthConfig,
    secrets: StoredAuthSecrets,
  ): { mode: DevicePluginAuthMode; config: StoredAuthConfig; secrets: StoredAuthSecrets } => {
    if (customHeaders.headers.length > 0) {
      config.customHeaders = customHeaders.headers;
    }
    if (Object.keys(customHeaders.secrets).length > 0) {
      secrets.customHeaders = customHeaders.secrets;
    }
    return { mode, config, secrets };
  };

  if (mode === "none") {
    return attachCustomHeaders({ mode }, {});
  }

  if (mode === "bearer") {
    const config: StoredAuthConfig = { mode };
    const secrets: StoredAuthSecrets = {};
    if (input?.tokenVaultSecretId !== undefined) {
      if (input.tokenVaultSecretId.trim()) {
        config.tokenVaultSecretId = input.tokenVaultSecretId.trim();
        config.tokenMasked = "Vault secret";
      }
    } else if (input?.bearerToken !== undefined && input.bearerToken.trim()) {
      const enc = encryptSecretValue(input.bearerToken.trim());
      secrets.bearerToken = enc;
      config.tokenMasked = enc.maskedHint;
    } else if (!input?.clearBearerToken) {
      if (existingSecrets.bearerToken) secrets.bearerToken = existingSecrets.bearerToken;
      if (existingConfig.tokenVaultSecretId) {
        config.tokenVaultSecretId = existingConfig.tokenVaultSecretId;
      }
      if (existingConfig.tokenMasked) config.tokenMasked = existingConfig.tokenMasked;
    }
    return attachCustomHeaders(config, secrets);
  }

  if (mode === "api-key") {
    const apiKeyIn = input?.apiKeyIn === "query" ? "query" : existingConfig.apiKeyIn ?? "header";
    const rawName = input?.apiKeyName ?? existingConfig.apiKeyName ?? "X-API-Key";
    const apiKeyName = apiKeyIn === "header" ? validateHeaderName(rawName) : rawName.trim().slice(0, 80);
    if (!apiKeyName || /[\r\n\0]/.test(apiKeyName)) {
      throw new Error("invalid-api-key-name");
    }
    const config: StoredAuthConfig = { mode, apiKeyName, apiKeyIn };
    const secrets: StoredAuthSecrets = {};
    if (input?.apiKeyVaultSecretId !== undefined) {
      if (input.apiKeyVaultSecretId.trim()) {
        config.apiKeyVaultSecretId = input.apiKeyVaultSecretId.trim();
        config.apiKeyMasked = "Vault secret";
      }
    } else if (input?.apiKey !== undefined && input.apiKey.trim()) {
      const enc = encryptSecretValue(input.apiKey.trim());
      secrets.apiKey = enc;
      config.apiKeyMasked = enc.maskedHint;
    } else if (!input?.clearApiKey) {
      if (existingSecrets.apiKey) secrets.apiKey = existingSecrets.apiKey;
      if (existingConfig.apiKeyVaultSecretId) {
        config.apiKeyVaultSecretId = existingConfig.apiKeyVaultSecretId;
      }
      if (existingConfig.apiKeyMasked) config.apiKeyMasked = existingConfig.apiKeyMasked;
    }
    return attachCustomHeaders(config, secrets);
  }

  if (mode === "basic") {
    const basicUsername = (input?.basicUsername ?? existingConfig.basicUsername ?? "").trim().slice(0, 128);
    const config: StoredAuthConfig = { mode, ...(basicUsername ? { basicUsername } : {}) };
    const secrets: StoredAuthSecrets = {};
    if (input?.basicPasswordVaultSecretId !== undefined) {
      if (input.basicPasswordVaultSecretId.trim()) {
        config.basicPasswordVaultSecretId = input.basicPasswordVaultSecretId.trim();
        config.basicPasswordMasked = "Vault secret";
      }
    } else if (input?.basicPassword !== undefined && input.basicPassword.trim()) {
      const enc = encryptSecretValue(input.basicPassword);
      secrets.basicPassword = enc;
      config.basicPasswordMasked = enc.maskedHint;
    } else if (!input?.clearBasicPassword) {
      if (existingSecrets.basicPassword) secrets.basicPassword = existingSecrets.basicPassword;
      if (existingConfig.basicPasswordVaultSecretId) {
        config.basicPasswordVaultSecretId = existingConfig.basicPasswordVaultSecretId;
      }
      if (existingConfig.basicPasswordMasked) {
        config.basicPasswordMasked = existingConfig.basicPasswordMasked;
      }
    }
    return attachCustomHeaders(config, secrets);
  }

  // custom-headers
  return attachCustomHeaders({ mode }, {});
}

function buildEnvStorage(
  input: PluginEnvInput[] | undefined,
  existingConfig: StoredEnvConfigEntry[],
  existingSecrets: StoredEnvSecrets,
): { config: StoredEnvConfigEntry[]; secrets: StoredEnvSecrets } {
  if (input === undefined) {
    return { config: existingConfig, secrets: existingSecrets };
  }
  const existingMetaMap = new Map(existingConfig.map((entry) => [entry.key, entry]));
  const nextConfig: StoredEnvConfigEntry[] = [];
  const nextSecrets: StoredEnvSecrets = {};

  for (const item of input.slice(0, 32)) {
    const key = item.key.trim();
    if (!key) continue;
    if (!isValidEnvKey(key)) throw new Error("invalid-env-key");
    if (item.isSecret) {
      if (item.vaultSecretId && item.vaultSecretId.trim()) {
        nextConfig.push({
          key,
          isSecret: true,
          vaultSecretId: item.vaultSecretId.trim(),
          maskedHint: "Vault secret",
        });
      } else if (item.value !== undefined && item.value.length > 0) {
        const enc = encryptSecretValue(item.value);
        nextSecrets[key] = enc;
        nextConfig.push({ key, isSecret: true, maskedHint: enc.maskedHint });
      } else if (item.keepExisting) {
        const prevSec = existingSecrets[key];
        const prevMeta = existingMetaMap.get(key);
        if (prevSec) {
          nextSecrets[key] = prevSec;
          nextConfig.push({ key, isSecret: true, maskedHint: prevSec.maskedHint });
        } else if (prevMeta?.vaultSecretId) {
          nextConfig.push({
            key,
            isSecret: true,
            vaultSecretId: prevMeta.vaultSecretId,
            maskedHint: prevMeta.maskedHint ?? "Vault secret",
          });
        }
      }
    } else {
      const value = (item.value ?? "").slice(0, 4096);
      if (/[\r\n\0]/.test(value)) throw new Error("invalid-env-value");
      nextConfig.push({
        key,
        isSecret: false,
        value,
        maskedHint: maskSecretValue(value),
      });
    }
  }
  return { config: nextConfig, secrets: nextSecrets };
}

export async function listDevicePluginsForDevice(
  userUid: string,
  deviceId: string,
): Promise<DevicePluginRecord[]> {
  const rows = db
    .select()
    .from(devicePlugins)
    .where(and(eq(devicePlugins.userUid, userUid), eq(devicePlugins.deviceId, deviceId)))
    .orderBy(desc(devicePlugins.updatedAt))
    .all();

  return rows.map((row) => {
    const tools = db
      .select()
      .from(devicePluginTools)
      .where(and(eq(devicePluginTools.pluginId, row.id), eq(devicePluginTools.userUid, userUid)))
      .all()
      .map(mapToolRow);
    return mapPluginRow(row, tools);
  });
}

export function listEnabledDevicePluginToolsForUser(userUid: string): Array<{
  plugin: DevicePluginRecord;
  tool: DevicePluginToolRecord;
}> {
  const rows = db
    .select()
    .from(devicePlugins)
    .where(and(eq(devicePlugins.userUid, userUid), eq(devicePlugins.exposeViaMcp, true)))
    .all();

  const results: Array<{ plugin: DevicePluginRecord; tool: DevicePluginToolRecord }> = [];
  for (const row of rows) {
    const toolRows = db
      .select()
      .from(devicePluginTools)
      .where(
        and(
          eq(devicePluginTools.pluginId, row.id),
          eq(devicePluginTools.userUid, userUid),
          eq(devicePluginTools.enabled, true),
        ),
      )
      .all()
      .map(mapToolRow);
    if (toolRows.length === 0) continue;
    const plugin = mapPluginRow(row, toolRows);
    for (const tool of toolRows) {
      results.push({ plugin, tool });
    }
  }
  return results;
}

export function findDevicePluginToolByNamespacedName(
  userUid: string,
  namespacedName: string,
): { plugin: DevicePluginRecord; tool: DevicePluginToolRecord } | undefined {
  const toolRow = db
    .select()
    .from(devicePluginTools)
    .where(
      and(
        eq(devicePluginTools.userUid, userUid),
        eq(devicePluginTools.namespacedName, namespacedName),
      ),
    )
    .get();
  if (!toolRow) return undefined;
  const pluginRow = db
    .select()
    .from(devicePlugins)
    .where(and(eq(devicePlugins.id, toolRow.pluginId), eq(devicePlugins.userUid, userUid)))
    .get();
  if (!pluginRow) return undefined;
  const tool = mapToolRow(toolRow);
  return { plugin: mapPluginRow(pluginRow, [tool]), tool };
}

function getPluginRow(userUid: string, deviceId: string, pluginId: string) {
  return db
    .select()
    .from(devicePlugins)
    .where(
      and(
        eq(devicePlugins.id, pluginId),
        eq(devicePlugins.deviceId, deviceId),
        eq(devicePlugins.userUid, userUid),
      ),
    )
    .get();
}

export async function getDevicePlugin(
  userUid: string,
  deviceId: string,
  pluginId: string,
): Promise<DevicePluginRecord | undefined> {
  const row = getPluginRow(userUid, deviceId, pluginId);
  if (!row) return undefined;
  const tools = db
    .select()
    .from(devicePluginTools)
    .where(and(eq(devicePluginTools.pluginId, row.id), eq(devicePluginTools.userUid, userUid)))
    .all()
    .map(mapToolRow);
  return mapPluginRow(row, tools);
}

export async function createDevicePlugin(
  userUid: string,
  deviceId: string,
  rawInput: UpsertDevicePluginInput,
  deviceLabelForNamespace?: string,
): Promise<DevicePluginRecord> {
  const recipe = rawInput.recipeId ? getDevicePluginRecipe(rawInput.recipeId) : undefined;
  const name = rawInput.name?.trim().slice(0, 80);
  if (!name) throw new Error("plugin-name-required");
  const slug = normalizePluginSlug(rawInput.slug || recipe?.id || name);
  const sourceType = rawInput.sourceType || recipe?.sourceType || "local";
  if (!isValidPluginSource(sourceType)) throw new Error("invalid-plugin-source");
  const transport = rawInput.transport || recipe?.transport || "stdio-mcp";
  if (!isValidPluginTransport(transport)) throw new Error("invalid-plugin-transport");

  const sourceUrl =
    rawInput.sourceUrl?.trim()
      ? validateGitRepoUrl(rawInput.sourceUrl)
      : recipe?.repoUrl
        ? validateGitRepoUrl(recipe.repoUrl)
        : undefined;
  const sourceRef = (rawInput.sourceRef?.trim() || recipe?.defaultBranch || "main").slice(0, 80);
  const packageSpec = rawInput.packageSpec?.trim().slice(0, 200) || undefined;
  const localPath = rawInput.localPath?.trim().slice(0, 320) || undefined;

  if (sourceType === "github" && !sourceUrl) throw new Error("plugin-repo-url-required");
  if (sourceType === "package" && !packageSpec) throw new Error("plugin-package-required");
  if (sourceType === "local" && transport === "stdio-mcp" && !rawInput.command && !recipe?.command) {
    throw new Error("plugin-command-required");
  }

  const httpHost = (rawInput.httpHost ?? recipe?.httpHost ?? "127.0.0.1").trim();
  if (!isAllowedLoopbackHost(httpHost)) {
    throw new Error("plugin-http-host-must-be-loopback");
  }
  const httpPort = validateHttpPort(rawInput.httpPort ?? recipe?.httpPort);
  const healthPath = validateRelativeSubpath(rawInput.healthPath ?? recipe?.healthPath, "/health");
  const mcpEndpointPath = validateRelativeSubpath(
    rawInput.mcpEndpointPath ?? recipe?.mcpEndpointPath,
    "/mcp",
  );

  const installSteps = validateInstallSteps(rawInput.installSteps ?? recipe?.installSteps ?? []);
  const command = validateStructuredCommand(rawInput.command ?? recipe?.command);
  const args = validateStructuredArgs(rawInput.args ?? recipe?.args ?? []);
  const mcpCommand = validateStructuredCommand(rawInput.mcpCommand ?? recipe?.mcpCommand);
  const mcpArgs = validateStructuredArgs(rawInput.mcpArgs ?? recipe?.mcpArgs ?? []);
  const workingSubdir = (rawInput.workingSubdir ?? recipe?.workingSubdir ?? "").trim().slice(0, 120) || undefined;

  const defaultRisk = rawInput.defaultRisk ?? recipe?.defaultRisk ?? "write";
  if (!isValidOperationRisk(defaultRisk)) throw new Error("invalid-plugin-risk");

  const authStorage = buildAuthStorage(
    rawInput.auth ?? { mode: recipe?.defaultAuthMode ?? "none" },
    { mode: "none" },
    {},
  );
  const envStorage = buildEnvStorage(rawInput.env ?? [], [], {});

  const now = new Date().toISOString();
  const id = `plg_${crypto.randomUUID()}`;
  const description = (rawInput.description ?? recipe?.descriptionEn ?? "").trim().slice(0, 400);

  try {
    db.insert(devicePlugins)
      .values({
        id,
        userUid,
        deviceId,
        slug,
        name,
        description,
        recipeId: recipe?.id ?? null,
        sourceType,
        sourceUrl: sourceUrl ?? null,
        sourceRef,
        packageSpec: packageSpec ?? null,
        localPath: localPath ?? null,
        transport,
        installStepsJson: JSON.stringify(installSteps),
        command: command ?? null,
        argsJson: JSON.stringify(args),
        workingSubdir: workingSubdir ?? null,
        httpHost,
        httpPort: httpPort ?? null,
        healthPath,
        mcpCommand: mcpCommand ?? null,
        mcpArgsJson: JSON.stringify(mcpArgs),
        mcpEndpointPath,
        authMode: authStorage.mode,
        authConfigJson: JSON.stringify(authStorage.config),
        authSecretsJson: JSON.stringify(authStorage.secrets),
        envConfigJson: JSON.stringify(envStorage.config),
        envSecretsJson: JSON.stringify(envStorage.secrets),
        defaultRisk,
        exposeViaMcp: rawInput.exposeViaMcp !== false,
        status: sourceType === "local" ? "installed" : "not-installed",
        lastLogsJson: JSON.stringify([]),
        createdAt: now,
        updatedAt: now,
      })
      .run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new Error("plugin-slug-already-exists");
    }
    throw err;
  }

  // Auto-seed preset tool definitions from recipe with collision-safe MCP namespacing
  if (recipe?.presetTools && recipe.presetTools.length > 0) {
    const deviceSegment = deviceLabelForNamespace || deviceId;
    for (const preset of recipe.presetTools) {
      const tName = preset.toolName.trim().slice(0, 120);
      if (!tName) continue;
      const namespaced = buildPluginToolNamespace(deviceSegment, slug, tName);
      db.insert(devicePluginTools)
        .values({
          id: `ptool_${crypto.randomUUID()}`,
          pluginId: id,
          userUid,
          deviceId,
          toolName: tName,
          namespacedName: namespaced,
          description: (preset.description ?? "").slice(0, 500),
          inputSchemaJson: preset.inputSchema ? JSON.stringify(preset.inputSchema) : null,
          risk: isValidOperationRisk(preset.risk) ? preset.risk : defaultRisk,
          enabled: true,
          lastDiscoveredAt: now,
        })
        .run();
    }
  }

  const created = await getDevicePlugin(userUid, deviceId, id);
  if (!created) throw new Error("plugin-create-failed");
  return created;
}

export async function updateDevicePlugin(
  userUid: string,
  deviceId: string,
  pluginId: string,
  rawInput: Partial<UpsertDevicePluginInput>,
): Promise<DevicePluginRecord | undefined> {
  const existing = getPluginRow(userUid, deviceId, pluginId);
  if (!existing) return undefined;

  const existingAuthConfig = safeParseJson<StoredAuthConfig>(existing.authConfigJson, {
    mode: isValidPluginAuthMode(existing.authMode) ? existing.authMode : "none",
  });
  const existingAuthSecrets = safeParseJson<StoredAuthSecrets>(existing.authSecretsJson, {});
  const existingEnvConfig = safeParseJson<StoredEnvConfigEntry[]>(existing.envConfigJson, []);
  const existingEnvSecrets = safeParseJson<StoredEnvSecrets>(existing.envSecretsJson, {});

  const nextSourceType = rawInput.sourceType ?? (existing.sourceType as DevicePluginSourceType);
  if (!isValidPluginSource(nextSourceType)) throw new Error("invalid-plugin-source");
  const nextTransport = rawInput.transport ?? (existing.transport as DevicePluginTransport);
  if (!isValidPluginTransport(nextTransport)) throw new Error("invalid-plugin-transport");
  const nextHost = (rawInput.httpHost ?? existing.httpHost ?? "127.0.0.1").trim();
  if (!isAllowedLoopbackHost(nextHost)) throw new Error("plugin-http-host-must-be-loopback");

  const authStorage = rawInput.auth
    ? buildAuthStorage(rawInput.auth, existingAuthConfig, existingAuthSecrets)
    : {
        mode: isValidPluginAuthMode(existing.authMode) ? existing.authMode : "none",
        config: existingAuthConfig,
        secrets: existingAuthSecrets,
      };
  const envStorage = buildEnvStorage(rawInput.env, existingEnvConfig, existingEnvSecrets);

  const nextDefaultRisk = rawInput.defaultRisk ?? (existing.defaultRisk as OperationRisk);
  if (!isValidOperationRisk(nextDefaultRisk)) throw new Error("invalid-plugin-risk");

  const nextSourceUrl =
    rawInput.sourceUrl !== undefined
      ? rawInput.sourceUrl.trim()
        ? validateGitRepoUrl(rawInput.sourceUrl)
        : null
      : existing.sourceUrl;
  const nextCommand =
    rawInput.command !== undefined
      ? validateStructuredCommand(rawInput.command) ?? null
      : existing.command;
  const nextMcpCommand =
    rawInput.mcpCommand !== undefined
      ? validateStructuredCommand(rawInput.mcpCommand) ?? null
      : existing.mcpCommand;
  const nextPort =
    rawInput.httpPort !== undefined
      ? validateHttpPort(rawInput.httpPort) ?? null
      : existing.httpPort;

  const updatedAt = new Date().toISOString();
  db.update(devicePlugins)
    .set({
      name: rawInput.name !== undefined ? rawInput.name.trim().slice(0, 80) || existing.name : existing.name,
      description:
        rawInput.description !== undefined
          ? rawInput.description.trim().slice(0, 400)
          : existing.description,
      sourceType: nextSourceType,
      sourceUrl: nextSourceUrl,
      sourceRef: rawInput.sourceRef !== undefined ? rawInput.sourceRef.trim().slice(0, 80) : existing.sourceRef,
      packageSpec:
        rawInput.packageSpec !== undefined
          ? rawInput.packageSpec.trim().slice(0, 200) || null
          : existing.packageSpec,
      localPath:
        rawInput.localPath !== undefined
          ? rawInput.localPath.trim().slice(0, 320) || null
          : existing.localPath,
      transport: nextTransport,
      installStepsJson:
        rawInput.installSteps !== undefined
          ? JSON.stringify(validateInstallSteps(rawInput.installSteps))
          : existing.installStepsJson,
      command: nextCommand,
      argsJson:
        rawInput.args !== undefined
          ? JSON.stringify(validateStructuredArgs(rawInput.args))
          : existing.argsJson,
      workingSubdir:
        rawInput.workingSubdir !== undefined
          ? rawInput.workingSubdir.trim().slice(0, 120) || null
          : existing.workingSubdir,
      httpHost: nextHost,
      httpPort: nextPort,
      healthPath:
        rawInput.healthPath !== undefined
          ? validateRelativeSubpath(rawInput.healthPath, "/health")
          : existing.healthPath,
      mcpCommand: nextMcpCommand,
      mcpArgsJson:
        rawInput.mcpArgs !== undefined
          ? JSON.stringify(validateStructuredArgs(rawInput.mcpArgs))
          : existing.mcpArgsJson,
      mcpEndpointPath:
        rawInput.mcpEndpointPath !== undefined
          ? validateRelativeSubpath(rawInput.mcpEndpointPath, "/mcp")
          : existing.mcpEndpointPath,
      authMode: authStorage.mode,
      authConfigJson: JSON.stringify(authStorage.config),
      authSecretsJson: JSON.stringify(authStorage.secrets),
      envConfigJson: JSON.stringify(envStorage.config),
      envSecretsJson: JSON.stringify(envStorage.secrets),
      defaultRisk: nextDefaultRisk,
      exposeViaMcp: rawInput.exposeViaMcp !== undefined ? rawInput.exposeViaMcp : existing.exposeViaMcp,
      updatedAt,
    })
    .where(and(eq(devicePlugins.id, pluginId), eq(devicePlugins.userUid, userUid)))
    .run();

  return getDevicePlugin(userUid, deviceId, pluginId);
}

export function deleteDevicePlugin(userUid: string, deviceId: string, pluginId: string): boolean {
  const existing = getPluginRow(userUid, deviceId, pluginId);
  if (!existing) return false;
  db.delete(devicePlugins)
    .where(
      and(
        eq(devicePlugins.id, pluginId),
        eq(devicePlugins.deviceId, deviceId),
        eq(devicePlugins.userUid, userUid),
      ),
    )
    .run();
  return true;
}

export async function updateDevicePluginToolSettings(
  userUid: string,
  deviceId: string,
  pluginId: string,
  toolId: string,
  patch: { enabled?: boolean; risk?: OperationRisk },
): Promise<DevicePluginToolRecord | undefined> {
  const row = db
    .select()
    .from(devicePluginTools)
    .where(
      and(
        eq(devicePluginTools.id, toolId),
        eq(devicePluginTools.pluginId, pluginId),
        eq(devicePluginTools.deviceId, deviceId),
        eq(devicePluginTools.userUid, userUid),
      ),
    )
    .get();
  if (!row) return undefined;
  const nextRisk = patch.risk !== undefined ? patch.risk : (row.risk as OperationRisk);
  if (!isValidOperationRisk(nextRisk)) throw new Error("invalid-plugin-risk");
  db.update(devicePluginTools)
    .set({
      enabled: patch.enabled !== undefined ? patch.enabled : row.enabled,
      risk: nextRisk,
    })
    .where(eq(devicePluginTools.id, toolId))
    .run();
  const updated = db
    .select()
    .from(devicePluginTools)
    .where(eq(devicePluginTools.id, toolId))
    .get();
  return updated ? mapToolRow(updated) : undefined;
}

async function resolveVaultSecret(
  store: MyShellStore,
  userUid: string,
  secretId: string | undefined,
): Promise<string | undefined> {
  if (!secretId) return undefined;
  return store.getDecryptedVaultSecret(userUid, secretId);
}

async function resolvePluginCredentials(
  store: MyShellStore,
  userUid: string,
  row: typeof devicePlugins.$inferSelect,
): Promise<{
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  env: Record<string, string>;
}> {
  const authConfig = safeParseJson<StoredAuthConfig>(row.authConfigJson, {
    mode: isValidPluginAuthMode(row.authMode) ? row.authMode : "none",
  });
  const authSecrets = safeParseJson<StoredAuthSecrets>(row.authSecretsJson, {});
  const envConfig = safeParseJson<StoredEnvConfigEntry[]>(row.envConfigJson, []);
  const envSecrets = safeParseJson<StoredEnvSecrets>(row.envSecretsJson, {});

  const headers: Record<string, string> = {};
  const queryParams: Record<string, string> = {};
  const env: Record<string, string> = {};

  if (row.authMode === "bearer") {
    const token =
      (await resolveVaultSecret(store, userUid, authConfig.tokenVaultSecretId)) ??
      (authSecrets.bearerToken ? decryptSecretValue(authSecrets.bearerToken) : undefined);
    if (token) headers["Authorization"] = `Bearer ${token}`;
  } else if (row.authMode === "api-key") {
    const apiKey =
      (await resolveVaultSecret(store, userUid, authConfig.apiKeyVaultSecretId)) ??
      (authSecrets.apiKey ? decryptSecretValue(authSecrets.apiKey) : undefined);
    const keyName = authConfig.apiKeyName || "X-API-Key";
    if (apiKey) {
      if (authConfig.apiKeyIn === "query") queryParams[keyName] = apiKey;
      else headers[keyName] = apiKey;
    }
  } else if (row.authMode === "basic") {
    const password =
      (await resolveVaultSecret(store, userUid, authConfig.basicPasswordVaultSecretId)) ??
      (authSecrets.basicPassword ? decryptSecretValue(authSecrets.basicPassword) : "");
    const username = authConfig.basicUsername ?? "";
    if (username || password) {
      headers["Authorization"] = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
    }
  }

  // Always inject configured custom headers alongside any auth mode (e.g. Bearer + X-Tenant-Id).
  const reservedLowerHeaders = new Set(Object.keys(headers).map((k) => k.toLowerCase()));
  for (const h of authConfig.customHeaders ?? []) {
    const safeName = validateHeaderName(h.name);
    if (reservedLowerHeaders.has(safeName.toLowerCase())) continue;
    const value =
      (await resolveVaultSecret(store, userUid, h.vaultSecretId)) ??
      (authSecrets.customHeaders?.[h.name]
        ? decryptSecretValue(authSecrets.customHeaders[h.name]!)
        : undefined);
    if (value !== undefined && !/[\r\n\0]/.test(value)) {
      headers[safeName] = value;
      reservedLowerHeaders.add(safeName.toLowerCase());
    }
  }

  for (const entry of envConfig) {
    if (entry.isSecret) {
      const value =
        (await resolveVaultSecret(store, userUid, entry.vaultSecretId)) ??
        (envSecrets[entry.key] ? decryptSecretValue(envSecrets[entry.key]!) : undefined);
      if (value !== undefined) env[entry.key] = value;
    } else if (entry.value !== undefined) {
      env[entry.key] = entry.value;
    }
  }

  return { headers, queryParams, env };
}

function riskForLifecycleAction(
  action: DevicePluginLifecycleAction,
  defaultRisk: OperationRisk,
): OperationRisk {
  switch (action) {
    case "health":
    case "check-prereqs":
    case "logs":
      return "read";
    case "discover":
      return "read";
    case "install":
    case "uninstall":
      return defaultRisk === "privileged" ? "privileged" : "write";
    case "start":
    case "stop":
    case "restart":
      return defaultRisk === "privileged" ? "privileged" : "write";
  }
}

export interface PluginActionResult {
  allowed: boolean;
  reason: string;
  approvalRequired?: boolean;
  approvalRequestId?: string;
  plugin?: DevicePluginRecord;
  output?: string;
  logs?: string[];
  prerequisites?: DevicePluginPrerequisiteReport;
  toolsDiscovered?: number;
  redactedCount: number;
}

export async function runDevicePluginAction(
  store: MyShellStore,
  userUid: string,
  deviceId: string,
  pluginId: string,
  action: DevicePluginLifecycleAction,
  options?: {
    actor?: string;
    approvalGranted?: boolean;
    approvalRequestId?: string;
    toolName?: string;
    toolArguments?: Record<string, unknown>;
    source?: "mcp" | "console" | "internal";
  },
): Promise<PluginActionResult> {
  const row = getPluginRow(userUid, deviceId, pluginId);
  if (!row) {
    return { allowed: false, reason: "plugin-not-found", redactedCount: 0 };
  }
  const device = await store.getDevice(userUid, deviceId);
  if (!device) {
    return { allowed: false, reason: "device-not-found", redactedCount: 0 };
  }

  const actor = options?.actor ?? "workspace-owner";
  const defaultRisk: OperationRisk = isValidOperationRisk(row.defaultRisk) ? row.defaultRisk : "write";
  const risk = riskForLifecycleAction(action, defaultRisk);
  const policyDecision = evaluateDevicePolicy(device.policy, {
    risk,
    ...(options?.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
  });

  if (!policyDecision.allowed && !options?.approvalGranted) {
    if (policyDecision.reason === "approval-required" || policyDecision.reason === "read-only") {
      const approval = await store.createPluginApprovalRequest(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolName: `plugin.${action}`,
        risk,
        requestedBy: actor,
        reason: `Device policy requires approval for plugin.${action} on "${row.name}" (${policyDecision.reason}).`,
        payload: {
          source: options?.source ?? "console",
          pluginId: row.id,
          pluginAction: action,
        },
      });
      if (action === "install") {
        db.update(devicePlugins)
          .set({ status: "pending-approval", updatedAt: new Date().toISOString() })
          .where(eq(devicePlugins.id, row.id))
          .run();
      }
      const plugin = await getDevicePlugin(userUid, deviceId, pluginId);
      return {
        allowed: false,
        reason: "approval-required",
        approvalRequired: true,
        approvalRequestId: approval.id,
        ...(plugin ? { plugin } : {}),
        redactedCount: 0,
      };
    }
    return { allowed: false, reason: policyDecision.reason, redactedCount: 0 };
  }

  if (device.status !== "online" || !store.hasLiveAgent(device.id)) {
    const reason =
      device.status === "revoked"
        ? "device-revoked"
        : device.status !== "online"
          ? "device-offline"
          : "live-tunnel-required";
    const now = new Date().toISOString();
    db.update(devicePlugins)
      .set({ lastError: reason, updatedAt: now })
      .where(eq(devicePlugins.id, row.id))
      .run();
    const plugin = await getDevicePlugin(userUid, deviceId, pluginId);
    return {
      allowed: false,
      reason,
      ...(plugin ? { plugin } : {}),
      redactedCount: 0,
    };
  }

  let credentials: {
    headers: Record<string, string>;
    queryParams: Record<string, string>;
    env: Record<string, string>;
  };
  try {
    credentials = await resolvePluginCredentials(store, userUid, row);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "credential-resolution-failed";
    return { allowed: false, reason: msg, redactedCount: 0 };
  }

  const linkedRecipe = row.recipeId ? getDevicePluginRecipe(row.recipeId) : undefined;
  const pluginPayload: DevicePluginRuntimePayload = {
    pluginId: row.id,
    slug: row.slug,
    sourceType: isValidPluginSource(row.sourceType) ? row.sourceType : "local",
    ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
    ...(row.sourceRef ? { sourceRef: row.sourceRef } : {}),
    ...(row.packageSpec ? { packageSpec: row.packageSpec } : {}),
    ...(row.localPath ? { localPath: row.localPath } : {}),
    transport: isValidPluginTransport(row.transport) ? row.transport : "stdio-mcp",
    ...(linkedRecipe?.prerequisites && linkedRecipe.prerequisites.length > 0
      ? { prerequisites: linkedRecipe.prerequisites }
      : {}),
    installSteps: safeParseJson<DevicePluginInstallStep[]>(row.installStepsJson, []),
    ...(row.command ? { command: row.command } : {}),
    args: safeParseJson<string[]>(row.argsJson, []),
    ...(row.workingSubdir ? { workingSubdir: row.workingSubdir } : {}),
    httpHost: row.httpHost || "127.0.0.1",
    ...(row.httpPort ? { httpPort: row.httpPort } : {}),
    healthPath: row.healthPath || "/health",
    ...(row.mcpCommand ? { mcpCommand: row.mcpCommand } : {}),
    mcpArgs: safeParseJson<string[]>(row.mcpArgsJson, []),
    mcpEndpointPath: row.mcpEndpointPath || "/mcp",
    authMode: isValidPluginAuthMode(row.authMode) ? row.authMode : "none",
    resolvedHeaders: credentials.headers,
    resolvedQueryParams: credentials.queryParams,
    resolvedEnv: credentials.env,
    ...(options?.toolName ? { toolName: options.toolName } : {}),
    ...(options?.toolArguments ? { toolArguments: options.toolArguments } : {}),
  };

  const dispatchRes = await store.dispatchPluginCommand(userUid, {
    deviceId: device.id,
    toolName: `plugin.${action}`,
    risk,
    actor,
    pluginPayload,
    ...(options?.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
    ...(options?.approvalRequestId !== undefined
      ? { approvalRequestId: options.approvalRequestId }
      : {}),
    source: options?.source ?? "console",
  });

  const now = new Date().toISOString();
  const redacted = dispatchRes.output ? redactSensitiveOutput(dispatchRes.output) : undefined;
  const outputText = redacted?.text;
  let toolsDiscovered: number | undefined;
  let logs: string[] | undefined;
  let prerequisites: DevicePluginPrerequisiteReport | undefined;

  if (dispatchRes.allowed) {
    if (action === "install") {
      db.update(devicePlugins)
        .set({ status: "installed", lastError: null, updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "start" || action === "restart") {
      db.update(devicePlugins)
        .set({ status: "running", lastError: null, lastHealthAt: now, lastHealthMessage: outputText ?? "running", updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "stop") {
      db.update(devicePlugins)
        .set({ status: "stopped", lastError: null, updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "uninstall") {
      db.update(devicePlugins)
        .set({ status: "not-installed", lastError: null, updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "health") {
      db.update(devicePlugins)
        .set({ lastHealthAt: now, lastHealthMessage: outputText ?? "ok", lastError: null, updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "check-prereqs" && outputText) {
      const parsed = safeParseJson<DevicePluginPrerequisiteReport | null>(outputText, null);
      if (parsed && Array.isArray(parsed.items)) {
        prerequisites = parsed;
      }
    } else if (action === "logs" && outputText) {
      const parsed = safeParseJson<{ lines?: string[] }>(outputText, {});
      logs = Array.isArray(parsed.lines) ? parsed.lines.slice(-200) : outputText.split("\n").slice(-200);
      db.update(devicePlugins)
        .set({ lastLogsJson: JSON.stringify(logs), updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    } else if (action === "discover" && outputText) {
      const parsed = safeParseJson<{
        tools?: Array<{
          name?: string;
          description?: string;
          inputSchema?: Record<string, unknown>;
          risk?: string;
        }>;
      }>(outputText, {});
      const list = Array.isArray(parsed.tools) ? parsed.tools : [];
      toolsDiscovered = list.length;
      for (const item of list) {
        if (!item?.name || typeof item.name !== "string") continue;
        const tName = item.name.trim().slice(0, 120);
        if (!tName) continue;
        const namespaced = buildPluginToolNamespace(device.name || device.id, row.slug, tName);
        const existingTool = db
          .select()
          .from(devicePluginTools)
          .where(
            and(
              eq(devicePluginTools.pluginId, row.id),
              eq(devicePluginTools.toolName, tName),
            ),
          )
          .get();
        const inferredRisk: OperationRisk =
          item.risk && isValidOperationRisk(item.risk) ? item.risk : defaultRisk;
        if (existingTool) {
          db.update(devicePluginTools)
            .set({
              namespacedName: namespaced,
              description: (item.description ?? existingTool.description).slice(0, 500),
              inputSchemaJson: item.inputSchema
                ? JSON.stringify(item.inputSchema)
                : existingTool.inputSchemaJson,
              lastDiscoveredAt: now,
            })
            .where(eq(devicePluginTools.id, existingTool.id))
            .run();
        } else {
          db.insert(devicePluginTools)
            .values({
              id: `ptool_${crypto.randomUUID()}`,
              pluginId: row.id,
              userUid,
              deviceId: device.id,
              toolName: tName,
              namespacedName: namespaced,
              description: (item.description ?? "").slice(0, 500),
              inputSchemaJson: item.inputSchema ? JSON.stringify(item.inputSchema) : null,
              risk: inferredRisk,
              enabled: true,
              lastDiscoveredAt: now,
            })
            .run();
        }
      }
      db.update(devicePlugins)
        .set({ lastError: null, lastHealthAt: now, updatedAt: now })
        .where(eq(devicePlugins.id, row.id))
        .run();
    }
  } else {
    db.update(devicePlugins)
      .set({
        ...(action === "install" || action === "start" ? { status: "error" } : {}),
        lastError: dispatchRes.reason,
        updatedAt: now,
      })
      .where(eq(devicePlugins.id, row.id))
      .run();
  }

  const plugin = await getDevicePlugin(userUid, deviceId, pluginId);
  return {
    allowed: dispatchRes.allowed,
    reason: dispatchRes.reason,
    ...(plugin ? { plugin } : {}),
    ...(outputText !== undefined ? { output: outputText } : {}),
    ...(logs !== undefined ? { logs } : {}),
    ...(prerequisites !== undefined ? { prerequisites } : {}),
    ...(toolsDiscovered !== undefined ? { toolsDiscovered } : {}),
    redactedCount: dispatchRes.redactedCount + (redacted?.redactedCount ?? 0),
  };
}

export async function invokeDevicePluginTool(
  store: MyShellStore,
  userUid: string,
  deviceId: string,
  pluginId: string,
  toolName: string,
  toolArguments: Record<string, unknown>,
  options?: {
    actor?: string;
    approvalGranted?: boolean;
    approvalRequestId?: string;
    source?: "mcp" | "console" | "internal";
  },
): Promise<PluginActionResult> {
  const row = getPluginRow(userUid, deviceId, pluginId);
  if (!row) return { allowed: false, reason: "plugin-not-found", redactedCount: 0 };
  const toolRow = db
    .select()
    .from(devicePluginTools)
    .where(
      and(
        eq(devicePluginTools.pluginId, pluginId),
        eq(devicePluginTools.toolName, toolName),
        eq(devicePluginTools.userUid, userUid),
      ),
    )
    .get();
  if (!toolRow) {
    return { allowed: false, reason: "plugin-tool-not-found", redactedCount: 0 };
  }
  if (!toolRow.enabled) {
    return { allowed: false, reason: "plugin-tool-disabled", redactedCount: 0 };
  }
  const device = await store.getDevice(userUid, deviceId);
  if (!device) return { allowed: false, reason: "device-not-found", redactedCount: 0 };

  const actor = options?.actor ?? "mcp-client";
  const risk: OperationRisk =
    toolRow && isValidOperationRisk(toolRow.risk)
      ? toolRow.risk
      : isValidOperationRisk(row.defaultRisk)
        ? row.defaultRisk
        : "write";

  const policyDecision = evaluateDevicePolicy(device.policy, {
    risk,
    ...(options?.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
  });

  if (!policyDecision.allowed && !options?.approvalGranted) {
    if (policyDecision.reason === "approval-required" || policyDecision.reason === "read-only") {
      const approval = await store.createPluginApprovalRequest(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolName: toolRow?.namespacedName ?? `plugin.${row.slug}.${toolName}`,
        risk,
        requestedBy: actor,
        reason: `Device policy requires approval to invoke "${toolName}" on plugin "${row.name}".`,
        payload: {
          source: options?.source ?? "mcp",
          pluginId: row.id,
          pluginAction: "invoke",
          pluginToolName: toolName,
          pluginArguments: toolArguments,
        },
      });
      return {
        allowed: false,
        reason: "approval-required",
        approvalRequired: true,
        approvalRequestId: approval.id,
        redactedCount: 0,
      };
    }
    return { allowed: false, reason: policyDecision.reason, redactedCount: 0 };
  }

  if (device.status !== "online" || !store.hasLiveAgent(device.id)) {
    return {
      allowed: false,
      reason:
        device.status === "revoked"
          ? "device-revoked"
          : device.status !== "online"
            ? "device-offline"
            : "live-tunnel-required",
      redactedCount: 0,
    };
  }

  const credentials = await resolvePluginCredentials(store, userUid, row);
  const pluginPayload: DevicePluginRuntimePayload = {
    pluginId: row.id,
    slug: row.slug,
    sourceType: isValidPluginSource(row.sourceType) ? row.sourceType : "local",
    ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
    ...(row.sourceRef ? { sourceRef: row.sourceRef } : {}),
    ...(row.packageSpec ? { packageSpec: row.packageSpec } : {}),
    ...(row.localPath ? { localPath: row.localPath } : {}),
    transport: isValidPluginTransport(row.transport) ? row.transport : "stdio-mcp",
    ...(row.command ? { command: row.command } : {}),
    args: safeParseJson<string[]>(row.argsJson, []),
    ...(row.workingSubdir ? { workingSubdir: row.workingSubdir } : {}),
    httpHost: row.httpHost || "127.0.0.1",
    ...(row.httpPort ? { httpPort: row.httpPort } : {}),
    healthPath: row.healthPath || "/health",
    ...(row.mcpCommand ? { mcpCommand: row.mcpCommand } : {}),
    mcpArgs: safeParseJson<string[]>(row.mcpArgsJson, []),
    mcpEndpointPath: row.mcpEndpointPath || "/mcp",
    authMode: isValidPluginAuthMode(row.authMode) ? row.authMode : "none",
    resolvedHeaders: credentials.headers,
    resolvedQueryParams: credentials.queryParams,
    resolvedEnv: credentials.env,
    toolName,
    toolArguments,
  };

  const dispatchRes = await store.dispatchPluginCommand(userUid, {
    deviceId: device.id,
    toolName: "plugin.invoke",
    risk,
    actor,
    pluginPayload,
    ...(options?.approvalGranted !== undefined ? { approvalGranted: options.approvalGranted } : {}),
    ...(options?.approvalRequestId !== undefined
      ? { approvalRequestId: options.approvalRequestId }
      : {}),
    source: options?.source ?? "mcp",
  });

  const redacted = dispatchRes.output ? redactSensitiveOutput(dispatchRes.output) : undefined;
  return {
    allowed: dispatchRes.allowed,
    reason: dispatchRes.reason,
    ...(redacted?.text !== undefined ? { output: redacted.text } : {}),
    redactedCount: dispatchRes.redactedCount + (redacted?.redactedCount ?? 0),
  };
}

export async function discoverLocalDeviceServices(
  store: MyShellStore,
  userUid: string,
  deviceId: string,
  options?: { mcpConfigJson?: string },
): Promise<{
  allowed: boolean;
  reason: string;
  report?: DeviceLocalDiscoveryReport;
}> {
  const device = await store.getDevice(userUid, deviceId);
  if (!device) {
    return { allowed: false, reason: "device-not-found" };
  }

  const annotateExisting = async (report: DeviceLocalDiscoveryReport): Promise<DeviceLocalDiscoveryReport> => {
    const existing = await listDevicePluginsForDevice(userUid, deviceId);
    const annotated = report.discovered.map((item) => {
      const matched = existing.some((p) => {
        if (p.slug === item.slug) return true;
        if (item.matchedRecipeId && p.recipeId === item.matchedRecipeId) return true;
        if (item.localPath && p.localPath && p.localPath === item.localPath) return true;
        if (item.httpPort && p.httpPort === item.httpPort) return true;
        if (item.command && p.command === item.command && p.args.join(" ") === item.args.join(" ")) {
          return true;
        }
        return false;
      });
      return {
        ...item,
        alreadyConfigured: matched,
      };
    });
    return {
      ...report,
      discovered: annotated,
    };
  };

  const rawJson = typeof options?.mcpConfigJson === "string" ? options.mcpConfigJson.trim() : "";
  if (rawJson.length > 0) {
    if (rawJson.length > 512 * 1024) {
      return { allowed: false, reason: "mcp-config-too-large" };
    }
    const parsedConfig = parseMcpConfigJson(rawJson, "Imported JSON", "pasted-mcp-config.json");
    const warnings: string[] = [];
    if (parsedConfig.warning) {
      warnings.push(parsedConfig.warning);
    } else if (parsedConfig.servers.length === 0) {
      warnings.push("No valid loopback or stdio MCP servers found in the provided JSON.");
    }
    const baseReport: DeviceLocalDiscoveryReport = {
      scannedAt: new Date().toISOString(),
      discovered: parsedConfig.servers,
      runtimes: [],
      configSourcesChecked: [
        {
          label: "Imported JSON",
          path: "pasted-mcp-config.json",
          exists: true,
          serverCount: parsedConfig.servers.length,
        },
      ],
      warnings,
    };
    return {
      allowed: true,
      reason: "imported",
      report: await annotateExisting(baseReport),
    };
  }

  if (device.status !== "online" || !store.hasLiveAgent(device.id)) {
    return {
      allowed: false,
      reason:
        device.status === "revoked"
          ? "device-revoked"
          : device.status !== "online"
            ? "device-offline"
            : "live-tunnel-required",
    };
  }

  const dispatchRes = await store.dispatchPluginCommand(userUid, {
    deviceId: device.id,
    toolName: "plugin.discover-local",
    risk: "read",
    actor: "workspace-owner",
    source: "console",
    pluginPayload: {
      pluginId: "__discover__",
      slug: "local-discovery",
      sourceType: "local",
      transport: "stdio-mcp",
      authMode: "none",
    },
  });

  if (!dispatchRes.allowed) {
    return { allowed: false, reason: dispatchRes.reason };
  }

  const parsed = dispatchRes.output
    ? safeParseJson<DeviceLocalDiscoveryReport | null>(dispatchRes.output, null)
    : null;
  if (!parsed || !Array.isArray(parsed.discovered)) {
    return { allowed: false, reason: "invalid-discovery-report" };
  }

  return {
    allowed: true,
    reason: "discovered",
    report: await annotateExisting(parsed),
  };
}
