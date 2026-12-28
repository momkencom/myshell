import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  appAccounts,
  db,
  decryptMcpHeaderEntries,
  decryptSecretValue,
  mcpServers,
  devices,
  monitoringAlerts,
  approvalGrants,
  refreshDiscoveredMcpTools,
  recordMcpHealthCheck,
  setMcpServerStatus,
  getDiscoveredMcpToolForExecution,
  recordMcpToolExecution,
  validateMcpHeaderName,
  type DiscoveredMcpTool,
  type McpHealthStatus,
  type McpServerView,
  type McpTransport,
} from "@myshell/database";
import { fetchDirectService } from "../proxy-transport.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import {
  parseSseJsonRpcPayloads,
  redactSensitiveOutput,
  validateStdioServerConfig,
} from "@myshell/security";
import { runStdioMcpSession } from "./mcp-stdio-client.js";
import type { ApprovalRequestRecord, OperationRisk } from "@myshell/contracts";

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
const MAX_TOOLS = 1000;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 20_000;
const PING_CONCURRENCY = 4;

export class McpRateLimitError extends Error {
  readonly code = "RATE_LIMITED" as const;
  readonly retryAfterSeconds: number;
  readonly resetAt: string;

  constructor(retryAfterSeconds: number, message?: string) {
    const safeSeconds = Math.max(1, Math.min(3600, Math.ceil(retryAfterSeconds || 15)));
    super(message ?? `RATE_LIMITED: Upstream MCP server rate limit exceeded. Retry in ${safeSeconds}s.`);
    this.name = "McpRateLimitError";
    this.retryAfterSeconds = safeSeconds;
    this.resetAt = new Date(Date.now() + safeSeconds * 1000).toISOString();
  }
}

export function parseRetryAfterSeconds(headerValue: string | null | undefined, fallbackSeconds = 15): number {
  if (!headerValue || !headerValue.trim()) return fallbackSeconds;
  const trimmed = headerValue.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.max(1, Math.min(3600, Math.ceil(numeric)));
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    return Math.max(1, Math.min(3600, diffSec));
  }
  return fallbackSeconds;
}

interface JsonRpcEnvelope {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

async function requestMcp(
  endpoint: string,
  id: number | null,
  method: string,
  params?: Record<string, unknown>,
  protocolVersion?: string,
  sessionId?: string,
  bearerToken?: string,
  customHeaders?: Record<string, string>,
): Promise<{ result?: Record<string, unknown>; sessionId?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("mcp-request-timeout")), REQUEST_TIMEOUT_MS);
  try {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      ...(id === null ? {} : { id }),
      method,
      ...(params ? { params } : {}),
    });
    const headers: Record<string, string> = {};
    if (customHeaders) {
      for (const [k, v] of Object.entries(customHeaders)) {
        if (!v) continue;
        headers[k] = v;
      }
    }
    headers["accept"] = "application/json, text/event-stream";
    headers["content-type"] = "application/json";
    if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
    if (sessionId) headers["MCP-Session-Id"] = sessionId;
    const hasExplicitAuth = Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
    if (bearerToken && !hasExplicitAuth) headers["authorization"] = `Bearer ${bearerToken}`;
    const { response, truncated } = await fetchDirectService(endpoint, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
      maxResponseBytes: 1024 * 1024,
    });
    if (truncated) throw new Error("mcp-response-too-large");
    if (response.status === 202 && id === null) {
      const nextSessionId = response.headers.get("mcp-session-id") ?? sessionId;
      return nextSessionId ? { sessionId: nextSessionId } : {};
    }
    if (response.status === 429) {
      const retryAfter = parseRetryAfterSeconds(response.headers.get("retry-after"), 15);
      throw new McpRateLimitError(retryAfter);
    }
    if (!response.ok) throw new Error("mcp-http-" + response.status);
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const raw = await response.text();
    let envelope: JsonRpcEnvelope;
    if (contentType.includes("text/event-stream")) {
      const payloads = parseSseJsonRpcPayloads(raw) as JsonRpcEnvelope[];
      const matched =
        (id !== null ? payloads.find((item) => item.id === id) : undefined) ??
        payloads.at(-1);
      if (!matched) throw new Error("mcp-invalid-sse-response");
      envelope = matched;
    } else if (contentType.includes("application/json")) {
      try { envelope = JSON.parse(raw) as JsonRpcEnvelope; } catch { throw new Error("mcp-invalid-json-response"); }
    } else {
      throw new Error("mcp-json-response-required");
    }
    if (envelope.jsonrpc !== "2.0") throw new Error("mcp-invalid-jsonrpc-envelope");
    if (envelope.error) throw new Error("mcp-provider-error-" + String(envelope.error.code ?? "unknown") + ":" + String(envelope.error.message ?? "unknown"));
    if (id !== null && (!envelope.result || typeof envelope.result !== "object")) throw new Error("mcp-missing-result");
    const nextSessionId = response.headers.get("mcp-session-id") ?? sessionId;
    return {
      ...(envelope.result ? { result: envelope.result } : {}),
      ...(nextSessionId ? { sessionId: nextSessionId } : {}),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export type McpCredentialResolver = (userUid: string, credentialRef: string) => Promise<string | undefined>;

async function resolveServerBearerToken(
  userUid: string,
  credentialRef: string | null,
  oauthAccountId: string | null | undefined,
  resolver?: McpCredentialResolver,
): Promise<string | undefined> {
  if (oauthAccountId) {
    const account = db
      .select({
        accessTokenCiphertext: appAccounts.accessTokenCiphertext,
        accessTokenIv: appAccounts.accessTokenIv,
        accessTokenAuthTag: appAccounts.accessTokenAuthTag,
        expiresAt: appAccounts.expiresAt,
      })
      .from(appAccounts)
      .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, oauthAccountId)))
      .get();
    if (!account || !account.accessTokenCiphertext || !account.accessTokenIv || !account.accessTokenAuthTag) {
      throw new Error("mcp-oauth-account-token-unavailable");
    }
    if (account.expiresAt) {
      const expiresMs = Date.parse(account.expiresAt);
      if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
        throw new Error("mcp-oauth-token-expired");
      }
    }
    const token = decryptSecretValue({
      ciphertext: account.accessTokenCiphertext,
      iv: account.accessTokenIv,
      authTag: account.accessTokenAuthTag,
    });
    if (token.trim()) return token.trim();
  }
  if (!credentialRef) return undefined;
  if (!resolver) throw new Error("mcp-credential-resolver-unavailable");
  const value = await resolver(userUid, credentialRef);
  if (!value || !value.trim() || value.length > 16_384) throw new Error("mcp-credential-not-found");
  return value.trim();
}

function resolveServerCustomHeaders(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    return decryptMcpHeaderEntries(raw);
  } catch {
    throw new Error("mcp-header-decryption-failed");
  }
}

async function openOrUpdateMcpAlert(params: {
  userUid: string;
  serverId: string;
  serverName: string;
  severity: "warning" | "critical";
  title: string;
  message: string;
}) {
  const existing = db
    .select({ id: monitoringAlerts.id })
    .from(monitoringAlerts)
    .where(
      and(
        eq(monitoringAlerts.userUid, params.userUid),
        eq(monitoringAlerts.source, "mcp-health"),
        eq(monitoringAlerts.deviceId, params.serverId),
        eq(monitoringAlerts.title, params.title),
        eq(monitoringAlerts.status, "open"),
      ),
    )
    .get();
  if (existing) return false;
  db.insert(monitoringAlerts).values({
    id: `alt-${crypto.randomBytes(6).toString("hex")}`,
    userUid: params.userUid,
    deviceId: params.serverId,
    deviceName: params.serverName,
    source: "mcp-health",
    severity: params.severity,
    title: params.title,
    message: params.message,
    status: "open",
    createdAt: new Date().toISOString(),
    clearedAt: null,
  }).run();
  return true;
}

function clearMcpAlerts(userUid: string, serverId: string, titlePrefix?: string) {
  const rows = db
    .select({ id: monitoringAlerts.id, title: monitoringAlerts.title })
    .from(monitoringAlerts)
    .where(
      and(
        eq(monitoringAlerts.userUid, userUid),
        eq(monitoringAlerts.source, "mcp-health"),
        eq(monitoringAlerts.deviceId, serverId),
        eq(monitoringAlerts.status, "open"),
      ),
    )
    .all();
  const now = new Date().toISOString();
  for (const row of rows) {
    if (!titlePrefix || row.title.startsWith(titlePrefix)) {
      db.update(monitoringAlerts)
        .set({ status: "cleared", clearedAt: now })
        .where(eq(monitoringAlerts.id, row.id))
        .run();
    }
  }
}

/** Connects to a registered Streamable HTTP/SSE/stdio server and persists its actual tools/list snapshot. */
export async function refreshRemoteMcpServer(userUid: string, serverId: string, resolveCredential?: McpCredentialResolver) {
  const server = db.select().from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
  if (!server) throw new Error("mcp-server-not-found");
  if (!server.enabled || server.status === "disabled") throw new Error("mcp-server-disabled");
  if (server.transport !== "streamable-http" && server.transport !== "sse" && server.transport !== "stdio") {
    throw new Error("mcp-transport-not-implemented");
  }

  if (server.transport === "stdio") {
    setMcpServerStatus(userUid, serverId, "connecting");
    try {
      const stdioRes = await runStdioMcpSession(
        {
          command: server.stdioCommand,
          args: server.stdioArgs ?? [],
          cwd: server.stdioCwd ?? undefined,
        },
        [{ method: "tools/list", params: {} }],
      );
      const listRes = stdioRes.responses[0];
      if (listRes?.error) {
        throw new Error(`mcp-provider-error-${String(listRes.error.code ?? "unknown")}:${String(listRes.error.message ?? "unknown")}`);
      }
      const toolsRaw = listRes?.result?.tools;
      if (!Array.isArray(toolsRaw)) throw new Error("mcp-tools-list-invalid");
      const discovered: DiscoveredMcpTool[] = [];
      for (const raw of toolsRaw) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("mcp-tool-definition-invalid");
        const tool = raw as Record<string, unknown>;
        if (typeof tool.name !== "string" || !tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
          throw new Error("mcp-tool-definition-invalid");
        }
        discovered.push({
          name: tool.name,
          description: typeof tool.description === "string" ? tool.description : "",
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.outputSchema && typeof tool.outputSchema === "object" && !Array.isArray(tool.outputSchema)
            ? { outputSchema: tool.outputSchema as Record<string, unknown> }
            : {}),
        });
        if (discovered.length > MAX_TOOLS) throw new Error("mcp-tool-count-limit-exceeded");
      }
      const tools = refreshDiscoveredMcpTools(userUid, serverId, discovered);
      setMcpServerStatus(userUid, serverId, "ready", stdioRes.protocolVersion);
      return {
        serverId,
        protocolVersion: stdioRes.protocolVersion,
        discoveredToolsCount: tools.filter((tool) => tool.status === "available").length,
      };
    } catch (error) {
      setMcpServerStatus(userUid, serverId, "degraded");
      throw error;
    }
  }

  const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, server.oauthAccountId, resolveCredential);
  const customHeaders = resolveServerCustomHeaders(server.headersEncryptedJson);

  setMcpServerStatus(userUid, serverId, "connecting");
  try {
    const init = await requestMcp(server.endpoint, 1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "MyShell", version: "0.1.0" },
    }, undefined, undefined, bearerToken, customHeaders);
    const protocolVersion = String(init.result?.protocolVersion ?? "");
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    let sessionId = init.sessionId;
    const initialized = await requestMcp(
      server.endpoint, null, "notifications/initialized", undefined, protocolVersion, sessionId, bearerToken, customHeaders,
    );
    sessionId = initialized.sessionId ?? sessionId;

    const discovered: DiscoveredMcpTool[] = [];
    let cursor: string | undefined;
    let page = 0;
    do {
      const response = await requestMcp(
        server.endpoint,
        2 + page,
        "tools/list",
        cursor ? { cursor } : {},
        protocolVersion,
        sessionId,
        bearerToken,
        customHeaders,
      );
      const tools = response.result?.tools;
      if (!Array.isArray(tools)) throw new Error("mcp-tools-list-invalid");
      for (const raw of tools) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("mcp-tool-definition-invalid");
        const tool = raw as Record<string, unknown>;
        if (typeof tool.name !== "string" || !tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
          throw new Error("mcp-tool-definition-invalid");
        }
        discovered.push({
          name: tool.name,
          description: typeof tool.description === "string" ? tool.description : "",
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.outputSchema && typeof tool.outputSchema === "object" && !Array.isArray(tool.outputSchema)
            ? { outputSchema: tool.outputSchema as Record<string, unknown> }
            : {}),
        });
        if (discovered.length > MAX_TOOLS) throw new Error("mcp-tool-count-limit-exceeded");
      }
      cursor = typeof response.result?.nextCursor === "string" ? response.result.nextCursor : undefined;
      page += 1;
      if (cursor && page >= MAX_PAGES) throw new Error("mcp-tool-pagination-limit-exceeded");
    } while (cursor);

    const tools = refreshDiscoveredMcpTools(userUid, serverId, discovered);
    setMcpServerStatus(userUid, serverId, "ready", protocolVersion);
    return { serverId, protocolVersion, discoveredToolsCount: tools.filter((tool) => tool.status === "available").length };
  } catch (error) {
    setMcpServerStatus(userUid, serverId, "degraded");
    throw error;
  }
}

function redactMcpValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactMcpValue(item, depth + 1));
  if (!value || typeof value !== "object") return typeof value === "string" ? redactSensitiveOutput(value, 4000).text : value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    output[key] = /(secret|password|token|authorization|credential|api[_-]?key|private[_-]?key)/i.test(key)
      ? "[REDACTED]"
      : redactMcpValue(item, depth + 1);
  }
  return output;
}

function validateRemoteToolArguments(schema: Record<string, unknown>, value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("mcp-tool-arguments-must-be-object");
  const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
    ? schema.properties as Record<string, Record<string, unknown>> : {};
  const required = Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [];
  const args = value as Record<string, unknown>;
  for (const key of required) if (!(key in args)) throw new Error("mcp-tool-required-argument-missing:" + key);
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) if (!(key in properties)) throw new Error("mcp-tool-unknown-argument:" + key);
  }
  for (const [key, item] of Object.entries(args)) {
    const rule = properties[key];
    if (!rule) continue;
    const type = rule.type;
    const valid = type === "object" ? Boolean(item && typeof item === "object" && !Array.isArray(item))
      : type === "array" ? Array.isArray(item)
      : type === "integer" ? Number.isInteger(item)
      : type === "number" ? typeof item === "number" && Number.isFinite(item)
      : type === "string" ? typeof item === "string"
      : type === "boolean" ? typeof item === "boolean"
      : type === "null" ? item === null
      : true;
    if (!valid) throw new Error("mcp-tool-argument-type-invalid:" + key);
    if (typeof item === "string") {
      if (typeof rule.minLength === "number" && item.length < rule.minLength) throw new Error("mcp-tool-argument-too-short:" + key);
      if (typeof rule.maxLength === "number" && item.length > rule.maxLength) throw new Error("mcp-tool-argument-too-long:" + key);
    }
    if (typeof item === "number") {
      if (typeof rule.minimum === "number" && item < rule.minimum) throw new Error("mcp-tool-argument-below-minimum:" + key);
      if (typeof rule.maximum === "number" && item > rule.maximum) throw new Error("mcp-tool-argument-above-maximum:" + key);
    }
    if (Array.isArray(item)) {
      if (typeof rule.minItems === "number" && item.length < rule.minItems) throw new Error("mcp-tool-array-too-short:" + key);
      if (typeof rule.maxItems === "number" && item.length > rule.maxItems) throw new Error("mcp-tool-array-too-long:" + key);
    }
    if (Array.isArray(rule.enum) && !rule.enum.some((candidate) => JSON.stringify(candidate) === JSON.stringify(item))) {
      throw new Error("mcp-tool-argument-enum-invalid:" + key);
    }
    if (type === "object") validateRemoteToolArguments(rule, item);
    if (type === "array" && rule.items && typeof rule.items === "object" && !Array.isArray(rule.items)) {
      const itemRule = rule.items as Record<string, unknown>;
      for (const entry of item as unknown[]) {
        if (itemRule.type === "string" && typeof entry !== "string") throw new Error("mcp-tool-array-item-invalid:" + key);
        if (itemRule.type === "number" && (typeof entry !== "number" || !Number.isFinite(entry))) throw new Error("mcp-tool-array-item-invalid:" + key);
        if (itemRule.type === "object") validateRemoteToolArguments(itemRule, entry);
      }
    }
  }
}

export interface RemoteMcpApprovalStore {
  createManualApprovalRequest(userUid: string, input: {
    deviceId: string;
    toolName: string;
    risk?: OperationRisk;
    reason?: string;
    requestedBy: string;
    payload?: {
      source: "remote_mcp";
      remoteMcpServerId: string;
      remoteMcpToolId: string;
      remoteMcpToolVersion: string;
      remoteMcpArguments: Record<string, unknown>;
    };
  }): Promise<ApprovalRequestRecord | undefined>;
}

interface RemoteMcpExecutionOptions {
  approvalStore?: RemoteMcpApprovalStore;
  approvalBaseUrl?: string;
  requestedBy?: string;
  approvalGranted?: boolean;
  readOnlyOnly?: boolean;
  expectedToolVersion?: string;
  expectedRisk?: OperationRisk;
}

function remoteMcpApprovalToolName(serverId: string, toolId: string, version: string): string {
  return `remote_mcp.${serverId}.${toolId}.v${version}`;
}

/** Executes explicitly enabled remote tools; writes/destructive calls require owner approval. */
export async function executeRemoteMcpTool(
  userUid: string,
  serverId: string,
  toolId: string,
  args: Record<string, unknown>,
  resolveCredential?: McpCredentialResolver,
  options: RemoteMcpExecutionOptions = {},
) {
  const record = getDiscoveredMcpToolForExecution(userUid, serverId, toolId);
  if (!record) throw new Error("mcp-tool-not-found");
  const { tool, server } = record;
  if (!server.enabled || server.status !== "ready") throw new Error("mcp-server-not-ready");
  if (options.expectedToolVersion && tool.version !== options.expectedToolVersion) throw new Error("mcp-tool-version-changed-after-approval");
  if (options.expectedRisk && tool.risk !== options.expectedRisk) throw new Error("mcp-tool-risk-changed-after-approval");
  if (options.readOnlyOnly && (tool.status !== "available" || !tool.enabled || tool.risk !== "read")) {
    throw new Error("mcp-tool-not-enabled-for-read-only-execution");
  }
  if (tool.status !== "available" || !tool.enabled || !["read", "write", "destructive"].includes(tool.risk)) {
    throw new Error("mcp-tool-not-enabled-for-execution");
  }
  validateRemoteToolArguments(tool.inputSchema, args);

  const safeArgs = redactMcpValue(args) as Record<string, unknown>;
  const serializedArgs = JSON.stringify(args);
  if (Buffer.byteLength(serializedArgs, "utf8") > 32 * 1024) throw new Error("mcp-tool-approval-arguments-too-large");
  if (tool.risk !== "read" && JSON.stringify(safeArgs) !== serializedArgs && !options.approvalGranted) {
    throw new Error("mcp-tool-approval-arguments-contain-sensitive-values");
  }

  if ((tool.risk === "write" || tool.risk === "destructive") && !options.approvalGranted) {
    const deviceId = tool.deviceId ?? server.deviceId;
    if (!deviceId) throw new Error("mcp-tool-approval-device-required");
    const deviceRows = await db
      .select({ policyMode: devices.policyMode })
      .from(devices)
      .where(and(eq(devices.userUid, userUid), eq(devices.id, deviceId)))
      .limit(1);
    const fullPolicy = deviceRows[0]?.policyMode === "full";
    if (fullPolicy) {
      // A Full device policy explicitly opts out of owner approval prompts.
      // Upstream argument validation, enabled-tool checks, and SSRF protections remain active.
    } else {
    const approvalToolName = remoteMcpApprovalToolName(serverId, toolId, tool.version);
    const grants = db.select().from(approvalGrants).where(and(
      eq(approvalGrants.userUid, userUid),
      eq(approvalGrants.deviceId, deviceId),
      eq(approvalGrants.status, "active"),
      eq(approvalGrants.toolName, approvalToolName),
    )).all();
    const hasGrant = grants.some((grant) => {
      if (grant.risk !== tool.risk) return false;
      if (!grant.expiresAt) return true;
      const expiresAt = Date.parse(grant.expiresAt);
      return Number.isFinite(expiresAt) && expiresAt > Date.now();
    });
    if (!hasGrant) {
      if (!options.approvalStore) throw new Error("mcp-tool-owner-approval-required");
      const approval = await options.approvalStore.createManualApprovalRequest(userUid, {
        deviceId,
        toolName: approvalToolName,
        risk: tool.risk as OperationRisk,
        reason: `Remote MCP server ${server.name}: approval required for ${tool.name}.`,
        requestedBy: options.requestedBy?.trim() || "remote-mcp-client",
        payload: {
          source: "remote_mcp",
          remoteMcpServerId: serverId,
          remoteMcpToolId: toolId,
          remoteMcpToolVersion: tool.version,
          remoteMcpArguments: safeArgs,
        },
      });
      if (!approval) throw new Error("mcp-tool-approval-device-not-found");
      const approvalUrl = `${options.approvalBaseUrl ?? ""}/audit?approval=${encodeURIComponent(approval.id)}`;
      return {
        requiresApproval: true as const,
        approvalId: approval.id,
        approvalUrl,
        status: approval.status,
        tool: tool.name,
        server: server.name,
        risk: tool.risk,
        message: "Owner approval is required. The remote tool will run only after the owner approves this exact request.",
      };
    }
    }
  }

  const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, server.oauthAccountId, resolveCredential);
  const customHeaders = resolveServerCustomHeaders(server.headersEncryptedJson);
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const executionId = recordMcpToolExecution({
    userUid, serverId, toolId, ...(tool.deviceId ?? server.deviceId ? { deviceId: tool.deviceId ?? server.deviceId! } : {}),
    status: "running", argumentsRedacted: safeArgs, startedAt,
  });
  try {
    let result: Record<string, unknown>;
    if (server.transport === "stdio") {
      const stdioRes = await runStdioMcpSession(
        { command: server.stdioCommand, args: server.stdioArgs ?? [], cwd: server.stdioCwd ?? undefined },
        [{ method: "tools/call", params: { name: tool.name, arguments: args } }],
        { timeoutMs: tool.executionTimeoutMs },
      );
      const callRes = stdioRes.responses[0];
      if (callRes?.error) throw new Error(`mcp-provider-error-${String(callRes.error.code ?? "unknown")}:${String(callRes.error.message ?? "unknown")}`);
      result = callRes?.result ?? {};
    } else {
      const init = await requestMcp(server.endpoint, 1, "initialize", {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "MyShell", version: "0.1.0" },
      }, undefined, undefined, bearerToken, customHeaders);
      const protocolVersion = String(init.result?.protocolVersion ?? "");
      if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
      await requestMcp(server.endpoint, null, "notifications/initialized", undefined, protocolVersion, init.sessionId, bearerToken, customHeaders);
      const response = await requestMcp(server.endpoint, 2, "tools/call", { name: tool.name, arguments: args }, protocolVersion, init.sessionId, bearerToken, customHeaders);
      result = response.result ?? {};
    }
    if (result.isError === true) throw new Error("mcp-provider-tool-error");
    const safeResult = redactMcpValue(result) as Record<string, unknown>;
    recordMcpToolExecution({
      id: executionId, userUid, serverId, toolId, ...(tool.deviceId ?? server.deviceId ? { deviceId: tool.deviceId ?? server.deviceId! } : {}),
      status: "completed", argumentsRedacted: safeArgs, resultRedacted: safeResult,
      durationMs: Date.now() - started, startedAt, completedAt: new Date().toISOString(),
    });
    return { executionId, tool: tool.name, result: safeResult, durationMs: Date.now() - started };
  } catch (error) {
    if (error instanceof McpRateLimitError) {
      recordMcpToolExecution({
        id: executionId, userUid, serverId, toolId, ...(tool.deviceId ?? server.deviceId ? { deviceId: tool.deviceId ?? server.deviceId! } : {}),
        status: "failed", argumentsRedacted: safeArgs, errorCode: "RATE_LIMITED",
        durationMs: Date.now() - started, startedAt, completedAt: new Date().toISOString(),
      });
      throw error;
    }
    const code = error instanceof Error && /^[a-z0-9:-]{1,128}$/i.test(error.message)
      ? error.message : "mcp-tool-execution-failed";
    recordMcpToolExecution({
      id: executionId, userUid, serverId, toolId, ...(tool.deviceId ?? server.deviceId ? { deviceId: tool.deviceId ?? server.deviceId! } : {}),
      status: "failed", argumentsRedacted: safeArgs, errorCode: code,
      durationMs: Date.now() - started, startedAt, completedAt: new Date().toISOString(),
    });
    throw new Error(code);
  }
}

export function executeApprovedRemoteMcpTool(
  userUid: string,
  serverId: string,
  toolId: string,
  toolVersion: string,
  expectedRisk: OperationRisk,
  args: Record<string, unknown>,
  resolveCredential?: McpCredentialResolver,
) {
  return executeRemoteMcpTool(userUid, serverId, toolId, args, resolveCredential, {
    approvalGranted: true,
    expectedToolVersion: toolVersion,
    expectedRisk,
  });
}

export function executeRemoteReadOnlyMcpTool(
  userUid: string,
  serverId: string,
  toolId: string,
  args: Record<string, unknown>,
  resolveCredential?: McpCredentialResolver,
) {
  return executeRemoteMcpTool(userUid, serverId, toolId, args, resolveCredential, { readOnlyOnly: true });
}

export async function pingRemoteMcpServer(
  userUid: string,
  serverId: string,
  resolveCredential?: McpCredentialResolver,
  source: "manual" | "scheduled" = "manual",
) {
  const server = db.select().from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
  if (!server) throw new Error("mcp-server-not-found");

  const start = performance.now();
  try {
    let protocolVersion: string;
    if (server.transport === "stdio") {
      const stdioRes = await runStdioMcpSession(
        { command: server.stdioCommand, args: server.stdioArgs ?? [], cwd: server.stdioCwd ?? undefined },
        [{ method: "tools/list", params: {} }],
      );
      protocolVersion = stdioRes.protocolVersion;
    } else {
      const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, server.oauthAccountId, resolveCredential);
      const customHeaders = resolveServerCustomHeaders(server.headersEncryptedJson);
      const init = await requestMcp(server.endpoint, 1, "initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "MyShell", version: "0.1.0" },
      }, undefined, undefined, bearerToken, customHeaders);
      protocolVersion = String(init.result?.protocolVersion ?? "");
      if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    }

    const latencyMs = Math.round(performance.now() - start);
    recordMcpHealthCheck({
      userUid,
      serverId,
      status: "ok",
      latencyMs,
      protocolVersion,
      source,
    });
    // Auto-clear unreachable alerts when server recovers.
    clearMcpAlerts(userUid, serverId, "MCP server unreachable:");
    if (latencyMs > server.alertThresholdMs) {
      await openOrUpdateMcpAlert({
        userUid,
        serverId,
        serverName: server.name,
        severity: "warning",
        title: `MCP high latency: ${server.name}`,
        message: `Latency ${latencyMs}ms exceeded configured threshold (${server.alertThresholdMs}ms).`,
      });
    } else {
      clearMcpAlerts(userUid, serverId, "MCP high latency:");
    }
    return {
      ok: true,
      latencyMs,
      status: "ready",
      protocolVersion,
      thresholdExceeded: latencyMs > server.alertThresholdMs,
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - start);
    if (error instanceof McpRateLimitError) {
      recordMcpHealthCheck({
        userUid,
        serverId,
        status: "degraded",
        latencyMs,
        errorCode: "RATE_LIMITED",
        source,
      });
      return {
        ok: false,
        latencyMs,
        status: "degraded",
        error: "RATE_LIMITED",
        retryAfterSeconds: error.retryAfterSeconds,
        resetAt: error.resetAt,
        message: error.message,
      };
    }
    const rawMsg = error instanceof Error ? error.message : "ping-failed";
    const healthStatus: McpHealthStatus = /timeout/i.test(rawMsg) ? "timeout" : "error";
    const safeCode = /^[a-z0-9:_-]{1,128}$/i.test(rawMsg) ? rawMsg : "ping-failed";
    const recorded = recordMcpHealthCheck({
      userUid,
      serverId,
      status: healthStatus,
      latencyMs,
      errorCode: safeCode,
      source,
    });
    await openOrUpdateMcpAlert({
      userUid,
      serverId,
      serverName: server.name,
      severity: (recorded?.consecutiveFailures ?? 1) >= 3 ? "critical" : "warning",
      title: `MCP server unreachable: ${server.name}`,
      message: `Health check failed (${safeCode}) after ${latencyMs}ms.`,
    });
    return {
      ok: false,
      latencyMs,
      status: "degraded",
      error: safeCode,
    };
  }
}

export async function pingAllMcpServers(
  userUid: string,
  servers: Array<{ id: string; enabled: boolean }>,
  resolveCredential?: McpCredentialResolver,
) {
  const targets = servers.filter((s) => s.enabled);
  const results: Array<{ serverId: string; ok: boolean; latencyMs: number; status: string; error?: string }> = [];
  let cursor = 0;

  const workers = Array.from({ length: Math.min(PING_CONCURRENCY, targets.length) }, async () => {
    while (cursor < targets.length) {
      const idx = cursor;
      cursor += 1;
      const target = targets[idx]!;
      try {
        const res = await pingRemoteMcpServer(userUid, target.id, resolveCredential, "manual");
        results.push({ serverId: target.id, ...res });
      } catch (err) {
        results.push({
          serverId: target.id,
          ok: false,
          latencyMs: 0,
          status: "degraded",
          error: err instanceof Error ? err.message : "ping-failed",
        });
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export interface McpJsonImportCandidate {
  name: string;
  transport: McpTransport;
  endpoint?: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioCwd?: string;
  headers?: Array<{ name: string; value: string }>;
  headerNames: string[];
  hasInlineSecrets: boolean;
  envKeyNames: string[];
  conflict: "none" | "exists";
  existingServerId?: string;
  valid: boolean;
  error?: string;
}

export function parseMcpJsonConfig(
  rawJson: unknown,
  existingServers: Array<{ id: string; name: string }>,
  isAdmin: boolean,
): McpJsonImportCandidate[] {
  let obj: Record<string, unknown>;
  if (typeof rawJson === "string") {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("mcp-json-root-must-be-object");
      }
      obj = parsed as Record<string, unknown>;
    } catch (err) {
      if (err instanceof Error && err.message === "mcp-json-root-must-be-object") throw err;
      throw new Error("mcp-json-parse-failed");
    }
  } else if (rawJson && typeof rawJson === "object" && !Array.isArray(rawJson)) {
    obj = rawJson as Record<string, unknown>;
  } else {
    throw new Error("mcp-json-root-must-be-object");
  }

  const root =
    (obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers)
      ? obj.mcpServers
      : obj.servers && typeof obj.servers === "object" && !Array.isArray(obj.servers)
        ? obj.servers
        : obj) as Record<string, unknown>;

  const existingByName = new Map(existingServers.map((s) => [s.name.toLowerCase(), s.id]));
  const entries = Object.entries(root);
  if (entries.length === 0) throw new Error("mcp-json-no-servers-found");
  if (entries.length > 50) throw new Error("mcp-json-too-many-servers");

  return entries.map(([rawName, rawCfg]) => {
    const name = rawName.trim().slice(0, 120);
    const existingServerId = existingByName.get(name.toLowerCase());
    const conflict: "none" | "exists" = existingServerId ? "exists" : "none";
    if (!rawCfg || typeof rawCfg !== "object" || Array.isArray(rawCfg)) {
      return {
        name,
        transport: "streamable-http",
        headerNames: [],
        hasInlineSecrets: false,
        envKeyNames: [],
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: false,
        error: "invalid-server-entry",
      };
    }
    const cfg = rawCfg as Record<string, unknown>;
    const envObj = cfg.env && typeof cfg.env === "object" && !Array.isArray(cfg.env)
      ? (cfg.env as Record<string, unknown>)
      : {};
    const envKeyNames = Object.keys(envObj).slice(0, 32);

    const urlCandidate =
      typeof cfg.url === "string"
        ? cfg.url.trim()
        : typeof cfg.serverUrl === "string"
          ? cfg.serverUrl.trim()
          : typeof cfg.endpoint === "string"
            ? cfg.endpoint.trim()
            : "";

    const rawHeaders = cfg.headers && typeof cfg.headers === "object" && !Array.isArray(cfg.headers)
      ? (cfg.headers as Record<string, unknown>)
      : {};
    const headers: Array<{ name: string; value: string }> = [];
    let headerError: string | undefined;
    for (const [hk, hv] of Object.entries(rawHeaders)) {
      if (typeof hv !== "string" || !hv.trim()) continue;
      try {
        const cleanName = validateMcpHeaderName(hk);
        headers.push({ name: cleanName, value: hv.trim() });
      } catch (e) {
        headerError = e instanceof Error ? e.message : "invalid-mcp-header-name";
        break;
      }
    }
    const hasInlineSecrets =
      headers.some((h) => /(authorization|api[_-]?key|token|secret)/i.test(h.name) && !h.value.startsWith("${")) ||
      envKeyNames.some((k) => /(token|secret|key|password)/i.test(k));

    if (typeof cfg.command === "string" && cfg.command.trim() && !urlCandidate) {
      if (!isAdmin) {
        return {
          name,
          transport: "stdio",
          stdioCommand: cfg.command.trim(),
          headerNames: [],
          hasInlineSecrets,
          envKeyNames,
          conflict,
          ...(existingServerId ? { existingServerId } : {}),
          valid: false,
          error: "admin-required-for-stdio-mcp",
        };
      }
      const checked = validateStdioServerConfig({
        command: cfg.command,
        args: Array.isArray(cfg.args) ? cfg.args : [],
        cwd: typeof cfg.cwd === "string" ? cfg.cwd : undefined,
      });
      if (!checked.ok) {
        return {
          name,
          transport: "stdio",
          stdioCommand: cfg.command.trim(),
          headerNames: [],
          hasInlineSecrets,
          envKeyNames,
          conflict,
          ...(existingServerId ? { existingServerId } : {}),
          valid: false,
          error: checked.error,
        };
      }
      return {
        name,
        transport: "stdio",
        endpoint: `stdio://${checked.config.command}`,
        stdioCommand: checked.config.command,
        stdioArgs: checked.config.args,
        ...(checked.config.cwd ? { stdioCwd: checked.config.cwd } : {}),
        headerNames: [],
        hasInlineSecrets,
        envKeyNames,
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: true,
      };
    }

    if (!urlCandidate) {
      return {
        name,
        transport: "streamable-http",
        headerNames: headers.map((h) => h.name),
        hasInlineSecrets,
        envKeyNames,
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: false,
        error: "missing-url-or-command",
      };
    }
    if (headerError) {
      return {
        name,
        transport: "streamable-http",
        endpoint: urlCandidate,
        headerNames: headers.map((h) => h.name),
        hasInlineSecrets,
        envKeyNames,
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: false,
        error: headerError,
      };
    }
    const validated = validateServiceEndpointUrl(urlCandidate, "direct-http");
    if (!validated.ok) {
      return {
        name,
        transport: cfg.type === "sse" ? "sse" : "streamable-http",
        endpoint: urlCandidate,
        headerNames: headers.map((h) => h.name),
        hasInlineSecrets,
        envKeyNames,
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: false,
        error: validated.error,
      };
    }
    if (validated.url.search || validated.url.hash) {
      return {
        name,
        transport: cfg.type === "sse" ? "sse" : "streamable-http",
        endpoint: validated.url.toString(),
        headerNames: headers.map((h) => h.name),
        hasInlineSecrets,
        envKeyNames,
        conflict,
        ...(existingServerId ? { existingServerId } : {}),
        valid: false,
        error: "mcp-endpoint-query-or-fragment-not-allowed",
      };
    }
    const transport: McpTransport =
      cfg.type === "sse" || /\/sse(\/|$)/i.test(validated.url.pathname) ? "sse" : "streamable-http";
    return {
      name,
      transport,
      endpoint: validated.url.toString(),
      headers,
      headerNames: headers.map((h) => h.name),
      hasInlineSecrets,
      envKeyNames,
      conflict,
      ...(existingServerId ? { existingServerId } : {}),
      valid: true,
    };
  });
}

export function buildMcpJsonExport(servers: McpServerView[]) {
  const mcpServersMap: Record<string, Record<string, unknown>> = {};
  for (const server of servers) {
    if (!server.enabled) continue;
    const key = server.name;
    if (server.transport === "stdio" && server.stdioCommand) {
      mcpServersMap[key] = {
        command: server.stdioCommand,
        args: server.stdioArgs ?? [],
        ...(server.stdioCwd ? { cwd: server.stdioCwd } : {}),
      };
    } else {
      const headers: Record<string, string> = {};
      if (server.hasCredentialRef || server.oauthAccountId) {
        headers["Authorization"] = server.credentialRefPath
          ? `\${${server.credentialRefPath}}`
          : "${MCP_BEARER_TOKEN}";
      }
      for (const hName of server.headerNames ?? []) {
        if (hName.toLowerCase() === "authorization" && headers["Authorization"]) continue;
        headers[hName] = `\${${hName.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}}`;
      }
      mcpServersMap[key] = {
        url: server.endpoint,
        type: server.transport,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      };
    }
  }
  return { mcpServers: mcpServersMap };
}
