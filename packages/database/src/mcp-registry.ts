import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { db } from "./connection.js";
import {
  appAccounts,
  mcpDiscoveredTools,
  mcpHealthChecks,
  mcpServers,
  mcpToolExecutions,
  mcpToolVersions,
  monitoringAlerts,
  vaultSecrets,
} from "./schema.js";
import { decryptSecretValue, encryptSecretValue, maskSecretValue } from "./vault-crypto.js";

export type McpTransport = "streamable-http" | "sse" | "stdio";
export type McpServerStatus = "registered" | "connecting" | "ready" | "degraded" | "disconnected" | "disabled";
export type McpAuthMode = "none" | "vault-bearer" | "oauth-account" | "custom-headers" | "mixed";
export type McpHealthStatus = "ok" | "degraded" | "timeout" | "error";

export interface EncryptedMcpHeaderEntry {
  name: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  masked: string;
}

export interface McpHeaderInput {
  name: string;
  value?: string;
  /** Keep existing encrypted value when editing if true and value omitted. */
  keepExisting?: boolean;
}

export interface McpHeaderView {
  name: string;
  masked: string;
  configured: boolean;
}

export interface RegisterMcpServerInput {
  userUid: string;
  name: string;
  transport: McpTransport;
  endpoint: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioCwd?: string;
  connectorId?: string;
  deviceId?: string;
  credentialRef?: string;
  authMode?: McpAuthMode;
  oauthAccountId?: string;
  headers?: Array<{ name: string; value: string }>;
  pingIntervalMinutes?: number;
  alertThresholdMs?: number;
}

export interface UpdateMcpServerInput {
  userUid: string;
  serverId: string;
  name?: string;
  transport?: McpTransport;
  endpoint?: string;
  stdioCommand?: string | null;
  stdioArgs?: string[] | null;
  stdioCwd?: string | null;
  connectorId?: string | null;
  deviceId?: string | null;
  credentialRef?: string | null;
  authMode?: McpAuthMode;
  oauthAccountId?: string | null;
  headers?: McpHeaderInput[];
  replaceHeaders?: boolean;
  pingIntervalMinutes?: number;
  alertThresholdMs?: number;
  enabled?: boolean;
}

export interface DiscoveredMcpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  permissions?: string[];
  executionTimeoutMs?: number;
}

const FORBIDDEN_HEADER_NAMES = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "cookie",
  "mcp-protocol-version",
  "mcp-session-id",
  "content-type",
  "accept",
]);

const VALID_AUTH_MODES = new Set<McpAuthMode>(["none", "vault-bearer", "oauth-account", "custom-headers", "mixed"]);
const MAX_CUSTOM_HEADERS = 20;
const MAX_HEADER_VALUE_LEN = 4096;
const MAX_HEALTH_ROWS_PER_SERVER = 200;

function requiredText(value: string, field: string, max: number): string {
  const result = value.trim();
  if (!result || result.length > max) throw new Error("invalid-" + field);
  return result;
}

function validateEndpoint(raw: string): string {
  const value = requiredText(raw, "mcp-endpoint", 2048);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("invalid-mcp-endpoint"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("invalid-mcp-endpoint");
  }
  return url.toString();
}

function normalizeSchema(schema: Record<string, unknown>, label: string): string {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("invalid-" + label);
  if (schema.type !== "object") throw new Error("invalid-" + label + "-type");
  const json = JSON.stringify(schema);
  if (Buffer.byteLength(json, "utf8") > 128 * 1024) throw new Error(label + "-too-large");
  return json;
}

export function validateMcpHeaderName(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 100 || !/^[A-Za-z0-9-]+$/.test(name)) {
    throw new Error("invalid-mcp-header-name");
  }
  if (FORBIDDEN_HEADER_NAMES.has(name.toLowerCase())) {
    throw new Error("forbidden-mcp-header-name:" + name.toLowerCase());
  }
  return name;
}

function parseEncryptedHeadersJson(raw: string | null | undefined): EncryptedMcpHeaderEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is EncryptedMcpHeaderEntry =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof (item as EncryptedMcpHeaderEntry).name === "string" &&
            typeof (item as EncryptedMcpHeaderEntry).ciphertext === "string" &&
            typeof (item as EncryptedMcpHeaderEntry).iv === "string" &&
            typeof (item as EncryptedMcpHeaderEntry).authTag === "string",
        ),
    );
  } catch {
    return [];
  }
}

export function encryptMcpHeaderEntries(
  headers: Array<{ name: string; value: string }>,
): EncryptedMcpHeaderEntry[] {
  if (headers.length > MAX_CUSTOM_HEADERS) throw new Error("too-many-mcp-headers");
  const seen = new Set<string>();
  const out: EncryptedMcpHeaderEntry[] = [];
  for (const item of headers) {
    const name = validateMcpHeaderName(item.name);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error("duplicate-mcp-header-name:" + key);
    seen.add(key);
    const value = item.value.replace(/[\r\n]/g, "").trim();
    if (!value || value.length > MAX_HEADER_VALUE_LEN) throw new Error("invalid-mcp-header-value");
    const enc = encryptSecretValue(value);
    out.push({
      name,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      authTag: enc.authTag,
      masked: maskSecretValue(value),
    });
  }
  return out;
}

export function decryptMcpHeaderEntries(raw: string | null | undefined): Record<string, string> {
  const entries = parseEncryptedHeadersJson(raw);
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const value = decryptSecretValue({
      ciphertext: entry.ciphertext,
      iv: entry.iv,
      authTag: entry.authTag,
    });
    result[entry.name] = value;
  }
  return result;
}

function mergeEncryptedHeaders(
  existingRaw: string | null | undefined,
  inputs: McpHeaderInput[],
  replaceAll: boolean,
): EncryptedMcpHeaderEntry[] {
  if (inputs.length > MAX_CUSTOM_HEADERS) throw new Error("too-many-mcp-headers");
  const existingMap = new Map<string, EncryptedMcpHeaderEntry>();
  if (!replaceAll) {
    for (const e of parseEncryptedHeadersJson(existingRaw)) {
      existingMap.set(e.name.toLowerCase(), e);
    }
  } else {
    for (const e of parseEncryptedHeadersJson(existingRaw)) {
      existingMap.set(e.name.toLowerCase(), e);
    }
  }
  const seen = new Set<string>();
  const result: EncryptedMcpHeaderEntry[] = [];
  for (const input of inputs) {
    const name = validateMcpHeaderName(input.name);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error("duplicate-mcp-header-name:" + key);
    seen.add(key);
    if (typeof input.value === "string" && input.value.trim().length > 0) {
      const value = input.value.replace(/[\r\n]/g, "").trim();
      if (value.length > MAX_HEADER_VALUE_LEN) throw new Error("invalid-mcp-header-value");
      const enc = encryptSecretValue(value);
      result.push({
        name,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
        masked: maskSecretValue(value),
      });
    } else if (input.keepExisting && existingMap.has(key)) {
      const prev = existingMap.get(key)!;
      result.push({ ...prev, name });
    }
  }
  if (!replaceAll) {
    for (const [key, prev] of existingMap.entries()) {
      if (!seen.has(key)) result.push(prev);
    }
  }
  if (result.length > MAX_CUSTOM_HEADERS) throw new Error("too-many-mcp-headers");
  return result;
}

function inferAuthMode(params: {
  explicit?: McpAuthMode | undefined;
  credentialRef: string | null;
  oauthAccountId: string | null;
  headerCount: number;
}): McpAuthMode {
  if (params.explicit && VALID_AUTH_MODES.has(params.explicit)) {
    return params.explicit;
  }
  const flags = [
    Boolean(params.credentialRef),
    Boolean(params.oauthAccountId),
    params.headerCount > 0,
  ].filter(Boolean).length;
  if (flags > 1) return "mixed";
  if (params.oauthAccountId) return "oauth-account";
  if (params.credentialRef) return "vault-bearer";
  if (params.headerCount > 0) return "custom-headers";
  return "none";
}

function clampPingInterval(value?: number): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0) return 0;
  return Math.max(1, Math.min(1440, rounded));
}

function clampAlertThreshold(value?: number): number {
  if (value === undefined || !Number.isFinite(value)) return 1000;
  return Math.max(50, Math.min(60_000, Math.round(value)));
}

function toSafeServerView(
  row: typeof mcpServers.$inferSelect,
  extras?: {
    oauthAccountLabel?: string | null;
    latencyHistory?: number[];
    discoveredToolsCount?: number;
    enabledToolsCount?: number;
  },
) {
  const headerEntries = parseEncryptedHeadersJson(row.headersEncryptedJson);
  const headers: McpHeaderView[] = headerEntries.map((entry) => ({
    name: entry.name,
    masked: entry.masked || "••••",
    configured: true,
  }));
  const credentialRefPath = row.credentialRef && row.credentialRef.startsWith("vault:/")
    ? row.credentialRef
    : null;
  return {
    id: row.id,
    name: row.name,
    transport: row.transport,
    endpoint: row.endpoint,
    stdioCommand: row.stdioCommand,
    stdioArgs: row.stdioArgs,
    stdioCwd: row.stdioCwd,
    connectorId: row.connectorId,
    deviceId: row.deviceId,
    protocolVersion: row.protocolVersion,
    authMode: row.authMode as McpAuthMode,
    hasCredentialRef: Boolean(row.credentialRef),
    credentialRefPath,
    oauthAccountId: row.oauthAccountId,
    oauthAccountLabel: extras?.oauthAccountLabel ?? null,
    headerNames: headers.map((h) => h.name),
    headers,
    pingIntervalMinutes: row.pingIntervalMinutes,
    alertThresholdMs: row.alertThresholdMs,
    lastLatencyMs: row.lastLatencyMs,
    consecutiveFailures: row.consecutiveFailures,
    latencyHistory: extras?.latencyHistory ?? [],
    discoveredToolsCount: extras?.discoveredToolsCount ?? 0,
    enabledToolsCount: extras?.enabledToolsCount ?? 0,
    status: row.status,
    enabled: row.enabled,
    lastHealthAt: row.lastHealthAt,
    lastDiscoveredAt: row.lastDiscoveredAt,
    disabledAt: row.disabledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type McpServerView = ReturnType<typeof toSafeServerView>;

function enrichServerViews(userUid: string, rows: Array<typeof mcpServers.$inferSelect>): McpServerView[] {
  if (rows.length === 0) return [];
  const serverIds = rows.map((r) => r.id);
  const oauthIds = [...new Set(rows.map((r) => r.oauthAccountId).filter((v): v is string => Boolean(v)))];

  const oauthLabelMap = new Map<string, string>();
  if (oauthIds.length > 0) {
    const accounts = db
      .select({ id: appAccounts.id, accountLabel: appAccounts.accountLabel, appId: appAccounts.appId })
      .from(appAccounts)
      .where(and(eq(appAccounts.userUid, userUid), inArray(appAccounts.id, oauthIds)))
      .all();
    for (const acc of accounts) {
      oauthLabelMap.set(acc.id, `${acc.accountLabel} (${acc.appId})`);
    }
  }

  const tools = db
    .select({
      serverId: mcpDiscoveredTools.serverId,
      status: mcpDiscoveredTools.status,
      enabled: mcpDiscoveredTools.enabled,
    })
    .from(mcpDiscoveredTools)
    .where(and(eq(mcpDiscoveredTools.userUid, userUid), inArray(mcpDiscoveredTools.serverId, serverIds)))
    .all();

  const discoveredCountMap = new Map<string, number>();
  const enabledCountMap = new Map<string, number>();
  for (const tool of tools) {
    if (tool.status === "available") {
      discoveredCountMap.set(tool.serverId, (discoveredCountMap.get(tool.serverId) ?? 0) + 1);
      if (tool.enabled) {
        enabledCountMap.set(tool.serverId, (enabledCountMap.get(tool.serverId) ?? 0) + 1);
      }
    }
  }

  const healthRows = db
    .select({
      serverId: mcpHealthChecks.serverId,
      latencyMs: mcpHealthChecks.latencyMs,
      checkedAt: mcpHealthChecks.checkedAt,
    })
    .from(mcpHealthChecks)
    .where(and(eq(mcpHealthChecks.userUid, userUid), inArray(mcpHealthChecks.serverId, serverIds)))
    .orderBy(desc(mcpHealthChecks.checkedAt))
    .limit(Math.max(40, serverIds.length * 20))
    .all();

  const historyMap = new Map<string, number[]>();
  for (const check of healthRows) {
    if (typeof check.latencyMs !== "number" || !Number.isFinite(check.latencyMs)) continue;
    const arr = historyMap.get(check.serverId) ?? [];
    if (arr.length < 20) {
      arr.push(check.latencyMs);
      historyMap.set(check.serverId, arr);
    }
  }
  for (const [id, arr] of historyMap.entries()) {
    historyMap.set(id, arr.reverse());
  }

  return rows.map((row) =>
    toSafeServerView(row, {
      oauthAccountLabel: row.oauthAccountId ? oauthLabelMap.get(row.oauthAccountId) ?? null : null,
      latencyHistory: historyMap.get(row.id) ?? [],
      discoveredToolsCount: discoveredCountMap.get(row.id) ?? 0,
      enabledToolsCount: enabledCountMap.get(row.id) ?? 0,
    }),
  );
}

export function registerMcpServer(input: RegisterMcpServerInput) {
  const userUid = requiredText(input.userUid, "workspace", 128);
  const name = requiredText(input.name, "mcp-server-name", 120);
  if (!["streamable-http", "sse", "stdio"].includes(input.transport)) throw new Error("unsupported-mcp-transport");
  let endpoint: string;
  let stdioCommand: string | null = null;
  let stdioArgs: string[] | null = null;
  let stdioCwd: string | null = null;
  if (input.transport === "stdio") {
    stdioCommand = requiredText(input.stdioCommand ?? "", "stdio-command", 256);
    stdioArgs = Array.isArray(input.stdioArgs) ? input.stdioArgs : [];
    stdioCwd = input.stdioCwd?.trim() || null;
    endpoint = input.endpoint?.trim() || `stdio://${stdioCommand}`;
  } else {
    endpoint = validateEndpoint(input.endpoint);
  }
  const credentialRef = input.credentialRef?.trim() || null;
  const oauthAccountId = input.oauthAccountId?.trim() || null;
  const encryptedHeaders = input.headers && input.headers.length > 0
    ? encryptMcpHeaderEntries(input.headers)
    : [];
  const authMode = inferAuthMode({
    explicit: input.authMode,
    credentialRef,
    oauthAccountId,
    headerCount: encryptedHeaders.length,
  });
  const now = new Date().toISOString();
  const record = {
    id: randomUUID(),
    userUid,
    name,
    transport: input.transport,
    endpoint,
    stdioCommand,
    stdioArgs,
    stdioCwd,
    connectorId: input.connectorId?.trim() || null,
    deviceId: input.deviceId?.trim() || null,
    credentialRef,
    authMode,
    oauthAccountId,
    headersEncryptedJson: encryptedHeaders.length > 0 ? JSON.stringify(encryptedHeaders) : null,
    pingIntervalMinutes: clampPingInterval(input.pingIntervalMinutes),
    alertThresholdMs: clampAlertThreshold(input.alertThresholdMs),
    lastLatencyMs: null,
    consecutiveFailures: 0,
    status: "registered" as const,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  db.insert(mcpServers).values(record).run();
  const inserted = db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, record.id)))
    .get();
  return inserted ? enrichServerViews(userUid, [inserted])[0] : undefined;
}

export function getMcpServer(userUid: string, serverId: string): McpServerView | null {
  const row = db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId)))
    .get();
  if (!row) return null;
  return enrichServerViews(userUid, [row])[0] ?? null;
}

/** Server-only internal loader including encrypted fields for outbound MCP auth. */
export function getMcpServerWithSecrets(userUid: string, serverId: string) {
  return db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId)))
    .get() ?? null;
}

export function listMcpServers(
  userUid: string,
  filters?: { search?: string | undefined; transport?: string | undefined; status?: string | undefined },
): McpServerView[] {
  const conditions = [eq(mcpServers.userUid, userUid)];
  if (filters?.transport && ["streamable-http", "sse", "stdio"].includes(filters.transport)) {
    conditions.push(eq(mcpServers.transport, filters.transport));
  }
  if (filters?.status && ["registered", "connecting", "ready", "degraded", "disconnected", "disabled"].includes(filters.status)) {
    conditions.push(eq(mcpServers.status, filters.status));
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().slice(0, 120)}%`;
    conditions.push(or(like(mcpServers.name, q), like(mcpServers.endpoint, q))!);
  }
  const rows = db
    .select()
    .from(mcpServers)
    .where(and(...conditions))
    .orderBy(desc(mcpServers.updatedAt))
    .all();
  return enrichServerViews(userUid, rows);
}

export function updateMcpServer(input: UpdateMcpServerInput): McpServerView | null {
  const existing = db
    .select()
    .from(mcpServers)
    .where(and(eq(mcpServers.userUid, input.userUid), eq(mcpServers.id, input.serverId)))
    .get();
  if (!existing) return null;

  const nextTransport = input.transport ?? (existing.transport as McpTransport);
  if (!["streamable-http", "sse", "stdio"].includes(nextTransport)) {
    throw new Error("unsupported-mcp-transport");
  }

  const nextName = input.name !== undefined ? requiredText(input.name, "mcp-server-name", 120) : existing.name;
  let nextEndpoint = existing.endpoint;
  let nextStdioCommand = existing.stdioCommand;
  let nextStdioArgs = existing.stdioArgs;
  let nextStdioCwd = existing.stdioCwd;

  if (nextTransport === "stdio") {
    nextStdioCommand = input.stdioCommand !== undefined
      ? (input.stdioCommand ? requiredText(input.stdioCommand, "stdio-command", 256) : null)
      : existing.stdioCommand;
    if (!nextStdioCommand) throw new Error("invalid-stdio-command");
    nextStdioArgs = input.stdioArgs !== undefined ? input.stdioArgs : (existing.stdioArgs ?? []);
    nextStdioCwd = input.stdioCwd !== undefined ? (input.stdioCwd?.trim() || null) : existing.stdioCwd;
    nextEndpoint = input.endpoint?.trim() || `stdio://${nextStdioCommand}`;
  } else {
    nextEndpoint = input.endpoint !== undefined ? validateEndpoint(input.endpoint) : validateEndpoint(existing.endpoint);
    nextStdioCommand = null;
    nextStdioArgs = null;
    nextStdioCwd = null;
  }

  const nextCredentialRef = input.credentialRef !== undefined
    ? (input.credentialRef?.trim() || null)
    : existing.credentialRef;
  const nextOauthAccountId = input.oauthAccountId !== undefined
    ? (input.oauthAccountId?.trim() || null)
    : existing.oauthAccountId;

  let nextHeadersEntries = parseEncryptedHeadersJson(existing.headersEncryptedJson);
  if (input.headers !== undefined) {
    nextHeadersEntries = mergeEncryptedHeaders(
      existing.headersEncryptedJson,
      input.headers,
      Boolean(input.replaceHeaders),
    );
  }

  const nextAuthMode = inferAuthMode({
    explicit: input.authMode,
    credentialRef: nextCredentialRef,
    oauthAccountId: nextOauthAccountId,
    headerCount: nextHeadersEntries.length,
  });

  const now = new Date().toISOString();
  const nextEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;
  const nextStatus =
    input.enabled === false
      ? "disabled"
      : input.enabled === true && existing.status === "disabled"
        ? "registered"
        : existing.status;

  db.update(mcpServers)
    .set({
      name: nextName,
      transport: nextTransport,
      endpoint: nextEndpoint,
      stdioCommand: nextStdioCommand,
      stdioArgs: nextStdioArgs,
      stdioCwd: nextStdioCwd,
      connectorId: input.connectorId !== undefined ? (input.connectorId?.trim() || null) : existing.connectorId,
      deviceId: input.deviceId !== undefined ? (input.deviceId?.trim() || null) : existing.deviceId,
      credentialRef: nextCredentialRef,
      authMode: nextAuthMode,
      oauthAccountId: nextOauthAccountId,
      headersEncryptedJson: nextHeadersEntries.length > 0 ? JSON.stringify(nextHeadersEntries) : null,
      pingIntervalMinutes: input.pingIntervalMinutes !== undefined
        ? clampPingInterval(input.pingIntervalMinutes)
        : existing.pingIntervalMinutes,
      alertThresholdMs: input.alertThresholdMs !== undefined
        ? clampAlertThreshold(input.alertThresholdMs)
        : existing.alertThresholdMs,
      enabled: nextEnabled,
      status: nextStatus,
      disabledAt: nextEnabled ? null : (existing.disabledAt ?? now),
      updatedAt: now,
    })
    .where(and(eq(mcpServers.userUid, input.userUid), eq(mcpServers.id, input.serverId)))
    .run();

  return getMcpServer(input.userUid, input.serverId);
}

export function deleteMcpServer(userUid: string, serverId: string): boolean {
  const deleted = db
    .delete(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId)))
    .run();
  return deleted.changes === 1;
}

export function setMcpServerStatus(userUid: string, serverId: string, status: McpServerStatus, protocolVersion?: string) {
  const now = new Date().toISOString();
  const updated = db.update(mcpServers).set({
    status,
    ...(protocolVersion ? { protocolVersion } : {}),
    lastHealthAt: now,
    updatedAt: now,
    ...(status === "disabled" ? { enabled: false, disabledAt: now } : {}),
  }).where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).run();
  return updated.changes === 1;
}

export function recordMcpHealthCheck(input: {
  userUid: string;
  serverId: string;
  status: McpHealthStatus;
  latencyMs: number | null;
  protocolVersion?: string | null;
  errorCode?: string | null;
  source?: "manual" | "scheduled";
}) {
  const existing = db
    .select({ id: mcpServers.id, consecutiveFailures: mcpServers.consecutiveFailures })
    .from(mcpServers)
    .where(and(eq(mcpServers.userUid, input.userUid), eq(mcpServers.id, input.serverId)))
    .get();
  if (!existing) return null;

  const now = new Date().toISOString();
  const isHealthy = input.status === "ok";
  const nextFailures = isHealthy ? 0 : existing.consecutiveFailures + 1;
  const serverStatus: McpServerStatus = isHealthy ? "ready" : "degraded";
  const latencyMs = input.latencyMs !== null && Number.isFinite(input.latencyMs)
    ? Math.max(0, Math.round(input.latencyMs))
    : null;
  const id = randomUUID();

  db.insert(mcpHealthChecks).values({
    id,
    userUid: input.userUid,
    serverId: input.serverId,
    status: input.status,
    latencyMs,
    protocolVersion: input.protocolVersion ?? null,
    errorCode: input.errorCode ? input.errorCode.slice(0, 128) : null,
    source: input.source ?? "manual",
    checkedAt: now,
  }).run();

  db.update(mcpServers).set({
    status: serverStatus,
    ...(input.protocolVersion ? { protocolVersion: input.protocolVersion } : {}),
    lastHealthAt: now,
    lastLatencyMs: latencyMs,
    consecutiveFailures: nextFailures,
    updatedAt: now,
  }).where(and(eq(mcpServers.userUid, input.userUid), eq(mcpServers.id, input.serverId))).run();

  // Retain at most MAX_HEALTH_ROWS_PER_SERVER per server.
  const keepRows = db
    .select({ id: mcpHealthChecks.id })
    .from(mcpHealthChecks)
    .where(and(eq(mcpHealthChecks.userUid, input.userUid), eq(mcpHealthChecks.serverId, input.serverId)))
    .orderBy(desc(mcpHealthChecks.checkedAt))
    .limit(MAX_HEALTH_ROWS_PER_SERVER)
    .all();
  if (keepRows.length === MAX_HEALTH_ROWS_PER_SERVER) {
    const keepIds = keepRows.map((r) => r.id);
    db.delete(mcpHealthChecks)
      .where(
        and(
          eq(mcpHealthChecks.userUid, input.userUid),
          eq(mcpHealthChecks.serverId, input.serverId),
          sql`${mcpHealthChecks.id} NOT IN (${sql.join(keepIds.map((k) => sql`${k}`), sql`, `)})`,
        ),
      )
      .run();
  }

  return {
    id,
    serverId: input.serverId,
    status: input.status,
    serverStatus,
    latencyMs,
    consecutiveFailures: nextFailures,
    checkedAt: now,
  };
}

export function listMcpHealthChecks(userUid: string, serverId: string, limit = 50) {
  return db
    .select()
    .from(mcpHealthChecks)
    .where(and(eq(mcpHealthChecks.userUid, userUid), eq(mcpHealthChecks.serverId, serverId)))
    .orderBy(desc(mcpHealthChecks.checkedAt))
    .limit(Math.max(1, Math.min(200, Math.floor(limit))))
    .all();
}

export function getMcpServerHealthSummary(userUid: string, serverId: string) {
  const server = getMcpServer(userUid, serverId);
  if (!server) return null;
  const checks = listMcpHealthChecks(userUid, serverId, 100);
  const okCount = checks.filter((c) => c.status === "ok").length;
  const latencies = checks
    .map((c) => c.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    .sort((a, b) => a - b);
  const avgLatencyMs = latencies.length > 0
    ? Math.round(latencies.reduce((sum, n) => sum + n, 0) / latencies.length)
    : null;
  const maxLatencyMs = latencies.length > 0 ? latencies[latencies.length - 1]! : null;
  const p95LatencyMs = latencies.length > 0
    ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))]!
    : null;
  const uptimePercent = checks.length > 0 ? Math.round((okCount / checks.length) * 1000) / 10 : null;

  const alerts = db
    .select()
    .from(monitoringAlerts)
    .where(
      and(
        eq(monitoringAlerts.userUid, userUid),
        eq(monitoringAlerts.source, "mcp-health"),
        eq(monitoringAlerts.deviceId, serverId),
      ),
    )
    .orderBy(desc(monitoringAlerts.createdAt))
    .limit(20)
    .all();

  return {
    serverId,
    pingIntervalMinutes: server.pingIntervalMinutes,
    alertThresholdMs: server.alertThresholdMs,
    lastLatencyMs: server.lastLatencyMs,
    consecutiveFailures: server.consecutiveFailures,
    uptimePercent,
    totalChecks: checks.length,
    avgLatencyMs,
    p95LatencyMs,
    maxLatencyMs,
    checks,
    alerts,
  };
}

export function hasOAuthAccount(userUid: string, accountId: string): boolean {
  const row = db
    .select({ id: appAccounts.id })
    .from(appAccounts)
    .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, accountId)))
    .get();
  return Boolean(row);
}

export function listMcpAuthOptions(userUid: string) {
  const secrets = db
    .select({
      id: vaultSecrets.id,
      name: vaultSecrets.name,
      path: vaultSecrets.path,
      maskedHint: vaultSecrets.maskedHint,
      expiresAt: vaultSecrets.expiresAt,
    })
    .from(vaultSecrets)
    .where(eq(vaultSecrets.userUid, userUid))
    .orderBy(desc(vaultSecrets.updatedAt))
    .all()
    .map((s) => {
      const normalizedPath = s.path.startsWith("/") ? s.path : `/${s.path}`;
      const fullPath = normalizedPath.endsWith("/") ? `${normalizedPath}${s.name}` : `${normalizedPath}/${s.name}`;
      return {
        id: s.id,
        name: s.name,
        vaultRef: `vault:${fullPath}`,
        maskedHint: s.maskedHint,
        expiresAt: s.expiresAt,
      };
    });

  const oauthAccounts = db
    .select({
      id: appAccounts.id,
      appId: appAccounts.appId,
      accountLabel: appAccounts.accountLabel,
      status: appAccounts.status,
      expiresAt: appAccounts.expiresAt,
      tokenMasked: appAccounts.tokenMasked,
    })
    .from(appAccounts)
    .where(eq(appAccounts.userUid, userUid))
    .orderBy(desc(appAccounts.updatedAt))
    .all();

  return { vaultSecrets: secrets, oauthAccounts };
}

export function listScheduledMcpServers() {
  return db
    .select({
      id: mcpServers.id,
      userUid: mcpServers.userUid,
      name: mcpServers.name,
      transport: mcpServers.transport,
      endpoint: mcpServers.endpoint,
      pingIntervalMinutes: mcpServers.pingIntervalMinutes,
      alertThresholdMs: mcpServers.alertThresholdMs,
      lastHealthAt: mcpServers.lastHealthAt,
      enabled: mcpServers.enabled,
      status: mcpServers.status,
    })
    .from(mcpServers)
    .where(and(eq(mcpServers.enabled, true), sql`${mcpServers.pingIntervalMinutes} > 0`))
    .all();
}

/** Atomically replace one server's discovered tool snapshot and preserve schema versions. */
export function refreshDiscoveredMcpTools(userUid: string, serverId: string, tools: DiscoveredMcpTool[]) {
  if (!Array.isArray(tools) || tools.length > 1000) throw new Error("invalid-mcp-tool-list");
  const now = new Date().toISOString();
  const normalized = tools.map((tool) => {
    const name = requiredText(tool.name, "mcp-tool-name", 128);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) throw new Error("invalid-mcp-tool-name");
    const inputSchemaJson = normalizeSchema(tool.inputSchema, "mcp-input-schema");
    const outputSchemaJson = tool.outputSchema ? normalizeSchema(tool.outputSchema, "mcp-output-schema") : null;
    const version = createHash("sha256").update(inputSchemaJson + "\n" + (outputSchemaJson ?? "")).digest("hex").slice(0, 16);
    return {
      name,
      description: (tool.description ?? "").slice(0, 4000),
      inputSchema: JSON.parse(inputSchemaJson) as Record<string, unknown>,
      outputSchema: outputSchemaJson ? JSON.parse(outputSchemaJson) as Record<string, unknown> : null,
      permissions: Array.isArray(tool.permissions) ? [...new Set(tool.permissions.filter((v) => typeof v === "string").slice(0, 32))] : [],
      executionTimeoutMs: Math.max(100, Math.min(300000, Math.floor(tool.executionTimeoutMs ?? 30000))),
      version,
    };
  });
  if (new Set(normalized.map((tool) => tool.name)).size !== normalized.length) throw new Error("duplicate-mcp-tool-name");

  return db.transaction((tx) => {
    const server = tx.select({ id: mcpServers.id, connectorId: mcpServers.connectorId, deviceId: mcpServers.deviceId })
      .from(mcpServers).where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
    if (!server) throw new Error("mcp-server-not-found");
    tx.update(mcpDiscoveredTools).set({ status: "unavailable", updatedAt: now })
      .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))).run();

    for (const tool of normalized) {
      const existing = tx.select().from(mcpDiscoveredTools)
        .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId), eq(mcpDiscoveredTools.name, tool.name))).get();
      const toolId = existing?.id ?? randomUUID();
      const values = {
        id: toolId,
        userUid,
        serverId,
        connectorId: server.connectorId,
        deviceId: server.deviceId,
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        version: tool.version,
        status: "available",
        enabled: existing?.enabled ?? false,
        risk: existing?.risk ?? "unknown",
        permissions: existing?.permissions && existing.permissions.length > 0 ? existing.permissions : tool.permissions,
        executionTimeoutMs: existing?.executionTimeoutMs ?? tool.executionTimeoutMs,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastDiscoveredAt: now,
      };
      if (existing) tx.update(mcpDiscoveredTools).set(values).where(eq(mcpDiscoveredTools.id, toolId)).run();
      else tx.insert(mcpDiscoveredTools).values(values).run();
      tx.insert(mcpToolVersions).values({
        id: randomUUID(),
        userUid,
        toolId,
        version: tool.version,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        createdAt: now,
      }).onConflictDoNothing().run();
    }
    tx.update(mcpServers).set({ status: "ready", lastDiscoveredAt: now, lastHealthAt: now, updatedAt: now })
      .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).run();
    return tx.select().from(mcpDiscoveredTools)
      .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))).all();
  });
}

export function listDiscoveredMcpTools(userUid: string, serverId?: string) {
  const where = serverId
    ? and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))
    : eq(mcpDiscoveredTools.userUid, userUid);
  return db.select().from(mcpDiscoveredTools).where(where).orderBy(desc(mcpDiscoveredTools.lastDiscoveredAt)).all();
}

export function recordMcpToolExecution(input: {
  id?: string;
  userUid: string;
  serverId: string;
  toolId: string;
  deviceId?: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "timed_out";
  argumentsRedacted: Record<string, unknown>;
  resultRedacted?: Record<string, unknown>;
  errorCode?: string;
  durationMs?: number;
  startedAt?: string;
  completedAt?: string;
}) {
  const args = JSON.stringify(input.argumentsRedacted);
  const result = input.resultRedacted === undefined ? null : JSON.stringify(input.resultRedacted);
  if (Buffer.byteLength(args, "utf8") > 128 * 1024 || (result && Buffer.byteLength(result, "utf8") > 512 * 1024)) {
    throw new Error("mcp-execution-record-too-large");
  }
  const id = input.id ?? randomUUID();
  db.insert(mcpToolExecutions).values({
    id,
    userUid: input.userUid,
    serverId: input.serverId,
    toolId: input.toolId,
    deviceId: input.deviceId ?? null,
    status: input.status,
    argumentsRedacted: input.argumentsRedacted,
    resultRedacted: input.resultRedacted ?? null,
    errorCode: input.errorCode?.slice(0, 128) ?? null,
    durationMs: input.durationMs === undefined ? null : Math.max(0, Math.floor(input.durationMs)),
    startedAt: input.startedAt ?? new Date().toISOString(),
    completedAt: input.completedAt ?? null,
  }).onConflictDoUpdate({
    target: mcpToolExecutions.id,
    set: {
      status: input.status,
      argumentsRedacted: input.argumentsRedacted,
      resultRedacted: input.resultRedacted ?? null,
      errorCode: input.errorCode?.slice(0, 128) ?? null,
      durationMs: input.durationMs === undefined ? null : Math.max(0, Math.floor(input.durationMs)),
      completedAt: input.completedAt ?? null,
    },
  }).run();
  return id;
}

export function setDiscoveredMcpToolPolicy(input: {
  userUid: string;
  serverId: string;
  toolId: string;
  enabled: boolean;
  risk: "unknown" | "read" | "write" | "destructive";
  permissions?: string[];
  executionTimeoutMs?: number;
}) {
  const patch: Record<string, unknown> = {
    enabled: input.enabled,
    risk: input.risk,
    updatedAt: new Date().toISOString(),
  };
  if (Array.isArray(input.permissions)) {
    patch.permissions = [...new Set(input.permissions.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim().slice(0, 64)).slice(0, 32))];
  }
  if (typeof input.executionTimeoutMs === "number" && Number.isFinite(input.executionTimeoutMs)) {
    patch.executionTimeoutMs = Math.max(100, Math.min(300_000, Math.round(input.executionTimeoutMs)));
  }
  const updated = db.update(mcpDiscoveredTools).set(patch).where(and(
    eq(mcpDiscoveredTools.userUid, input.userUid),
    eq(mcpDiscoveredTools.serverId, input.serverId),
    eq(mcpDiscoveredTools.id, input.toolId),
  )).run();
  if (updated.changes !== 1) return null;
  return db.select().from(mcpDiscoveredTools).where(and(
    eq(mcpDiscoveredTools.userUid, input.userUid),
    eq(mcpDiscoveredTools.serverId, input.serverId),
    eq(mcpDiscoveredTools.id, input.toolId),
  )).get() ?? null;
}

export function getDiscoveredMcpToolForExecution(userUid: string, serverId: string, toolId: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpDiscoveredTools.serverId, serverId),
      eq(mcpDiscoveredTools.id, toolId),
      eq(mcpServers.userUid, userUid),
    )).get();
}

export function listMcpToolExecutions(userUid: string, serverId: string, limit = 50) {
  return db.select().from(mcpToolExecutions)
    .where(and(eq(mcpToolExecutions.userUid, userUid), eq(mcpToolExecutions.serverId, serverId)))
    .orderBy(desc(mcpToolExecutions.startedAt)).limit(Math.max(1, Math.min(100, Math.floor(limit)))).all();
}

export function listAllMcpToolExecutions(
  userUid: string,
  filters?: { serverId?: string; toolId?: string; status?: string; search?: string; limit?: number; offset?: number },
) {
  const conditions = [eq(mcpToolExecutions.userUid, userUid)];
  if (filters?.serverId) conditions.push(eq(mcpToolExecutions.serverId, filters.serverId));
  if (filters?.toolId) conditions.push(eq(mcpToolExecutions.toolId, filters.toolId));
  if (filters?.status && ["queued", "running", "completed", "failed", "cancelled", "timed_out"].includes(filters.status)) {
    conditions.push(eq(mcpToolExecutions.status, filters.status));
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().slice(0, 100)}%`;
    conditions.push(
      or(
        like(mcpServers.name, q),
        like(mcpDiscoveredTools.name, q),
        like(mcpToolExecutions.errorCode, q),
      )!,
    );
  }
  const limit = Math.max(1, Math.min(200, Math.floor(filters?.limit ?? 50)));
  const offset = Math.max(0, Math.floor(filters?.offset ?? 0));
  return db
    .select({
      id: mcpToolExecutions.id,
      serverId: mcpToolExecutions.serverId,
      serverName: mcpServers.name,
      toolId: mcpToolExecutions.toolId,
      toolName: mcpDiscoveredTools.name,
      toolRisk: mcpDiscoveredTools.risk,
      deviceId: mcpToolExecutions.deviceId,
      status: mcpToolExecutions.status,
      argumentsRedacted: mcpToolExecutions.argumentsRedacted,
      resultRedacted: mcpToolExecutions.resultRedacted,
      errorCode: mcpToolExecutions.errorCode,
      durationMs: mcpToolExecutions.durationMs,
      startedAt: mcpToolExecutions.startedAt,
      completedAt: mcpToolExecutions.completedAt,
    })
    .from(mcpToolExecutions)
    .innerJoin(mcpServers, eq(mcpToolExecutions.serverId, mcpServers.id))
    .innerJoin(mcpDiscoveredTools, eq(mcpToolExecutions.toolId, mcpDiscoveredTools.id))
    .where(and(...conditions))
    .orderBy(desc(mcpToolExecutions.startedAt))
    .limit(limit)
    .offset(offset)
    .all();
}

export function listEnabledRemoteReadOnlyMcpTools(userUid: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpServers.userUid, userUid),
      eq(mcpDiscoveredTools.enabled, true),
      eq(mcpDiscoveredTools.risk, "read"),
      eq(mcpDiscoveredTools.status, "available"),
      eq(mcpServers.enabled, true),
      eq(mcpServers.status, "ready"),
    )).all();
}

export function listEnabledRemoteWriteMcpTools(userUid: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpServers.userUid, userUid),
      eq(mcpDiscoveredTools.enabled, true),
      inArray(mcpDiscoveredTools.risk, ["write", "destructive"]),
      eq(mcpDiscoveredTools.status, "available"),
      eq(mcpServers.enabled, true),
      eq(mcpServers.status, "ready"),
    )).all();
}
