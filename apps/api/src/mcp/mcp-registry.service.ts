import { and, eq, inArray } from "drizzle-orm";
import { StringDecoder } from "node:string_decoder";
import {
  db,
  mcpServers,
  mcpToolExecutions,
  approvalGrants,
  refreshDiscoveredMcpTools,
  setMcpServerStatus,
  getDiscoveredMcpToolForExecution,
  recordMcpToolExecution,
  startMcpToolExecution,
  transitionMcpToolExecution,
  type DiscoveredMcpTool,
} from "@myshell/database";
import { fetchDirectService, openDirectServiceStream } from "../proxy-transport.js";
import { parseSseJsonRpcPayloads, redactSensitiveOutput } from "@myshell/security";
import { runStdioMcpSession } from "./mcp-stdio-client.js";
import type { ApprovalRequestRecord, OperationRisk } from "@myshell/contracts";

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
const MAX_TOOLS = 1000;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 20_000;
const activeRemoteExecutions = new Map<string, AbortController>();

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
  abortSignal?: AbortSignal,
): Promise<{ result?: Record<string, unknown>; sessionId?: string }> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(abortSignal?.reason ?? new Error("mcp-execution-cancelled"));
  if (abortSignal?.aborted) onAbort();
  else abortSignal?.addEventListener("abort", onAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error("mcp-request-timeout")), REQUEST_TIMEOUT_MS);
  try {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      ...(id === null ? {} : { id }),
      method,
      ...(params ? { params } : {}),
    });
    const headers: Record<string, string> = {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    };
    if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
    if (sessionId) headers["MCP-Session-Id"] = sessionId;
    if (bearerToken) headers.authorization = `Bearer ${bearerToken}`;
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
    abortSignal?.removeEventListener("abort", onAbort);
  }
}

export type McpCredentialResolver = (userUid: string, credentialRef: string) => Promise<string | undefined>;

async function resolveServerBearerToken(userUid: string, credentialRef: string | null, resolver?: McpCredentialResolver) {
  if (!credentialRef) return undefined;
  if (!resolver) throw new Error("mcp-credential-resolver-unavailable");
  const value = await resolver(userUid, credentialRef);
  if (!value || !value.trim() || value.length > 16_384) throw new Error("mcp-credential-not-found");
  return value.trim();
}

interface SseEvent { event: string; data: string }

class SseEventQueue {
  private readonly decoder = new StringDecoder("utf8");
  private buffer = "";
  private eventName = "message";
  private dataLines: string[] = [];
  private pendingEventBytes = 0;
  private readonly events: SseEvent[] = [];
  private readonly waiters: Array<(event: SseEvent) => void> = [];
  private failure: Error | undefined;
  private closed = false;

  push(chunk: Buffer) {
    if (this.closed) return;
    this.buffer += this.decoder.write(chunk);
    if (Buffer.byteLength(this.buffer, "utf8") + this.pendingEventBytes > 128 * 1024) {
      this.fail(new Error("mcp-sse-event-buffer-too-large"));
      return;
    }
    let boundary: number;
    while ((boundary = this.buffer.indexOf("\n")) >= 0) {
      let line = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (!line) {
        if (this.dataLines.length) this.emit({ event: this.eventName, data: this.dataLines.join("\n") });
        this.eventName = "message";
        this.dataLines = [];
        this.pendingEventBytes = 0;
      } else if (!line.startsWith(":")) {
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        this.pendingEventBytes += Buffer.byteLength(line, "utf8") + 1;
        if (this.pendingEventBytes + Buffer.byteLength(this.buffer, "utf8") > 128 * 1024) {
          this.fail(new Error("mcp-sse-event-buffer-too-large"));
          return;
        }
        if (field === "event") this.eventName = value.slice(0, 128);
        else if (field === "data") this.dataLines.push(value);
      }
    }
  }

  private emit(event: SseEvent) {
    if (this.events.length >= 100) {
      this.fail(new Error("mcp-sse-event-queue-overflow"));
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter) waiter(event); else this.events.push(event);
  }

  fail(error: Error) {
    if (this.failure || this.closed) return;
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) {
      (waiter as ((event: SseEvent) => void) & { reject?: (e: Error) => void }).reject?.(error);
    }
  }

  next(timeoutMs: number, signal: AbortSignal): Promise<SseEvent> {
    const existing = this.events.shift();
    if (existing) return Promise.resolve(existing);
    if (this.failure) return Promise.reject(this.failure);
    if (this.closed || signal.aborted) return Promise.reject(new Error("mcp-sse-session-closed"));
    return new Promise((resolve, reject) => {
      const onAbort = () => { cleanup(); reject(new Error("mcp-execution-cancelled")); };
      let waiter: ((event: SseEvent) => void) & { reject?: (error: Error) => void };
      const timer = setTimeout(() => { cleanup(); reject(new Error("mcp-sse-response-timeout")); }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      waiter = (event) => { cleanup(); resolve(event); };
      waiter.reject = (error) => { cleanup(); reject(error); };
      signal.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.events.length = 0;
    const error = new Error("mcp-sse-session-closed");
    for (const waiter of this.waiters.splice(0)) {
      (waiter as ((event: SseEvent) => void) & { reject?: (e: Error) => void }).reject?.(error);
    }
  }
}

async function openSseMcpSession(endpoint: string, bearerToken: string | undefined, signal: AbortSignal) {
  const queue = new SseEventQueue();
  const headers: Record<string, string> = { accept: "text/event-stream" };
  if (bearerToken) headers.authorization = `Bearer ${bearerToken}`;
  const stream = await openDirectServiceStream(endpoint, {
    method: "GET", headers, signal, onChunk: (chunk) => queue.push(chunk),
    onError: (error) => queue.fail(error),
  });
  if (stream.status !== 200 || !(stream.headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream")) {
    stream.close(); queue.close(); throw new Error("mcp-sse-event-stream-required");
  }
  try {
    let messageEndpoint: URL | undefined;
    while (!messageEndpoint) {
      const event = await queue.next(REQUEST_TIMEOUT_MS, signal);
      if (event.event !== "endpoint") continue;
      try { messageEndpoint = new URL(event.data, endpoint); } catch { throw new Error("mcp-sse-message-endpoint-invalid"); }
      const base = new URL(endpoint);
      if (messageEndpoint.origin !== base.origin || !["http:", "https:"].includes(messageEndpoint.protocol) ||
          messageEndpoint.username || messageEndpoint.password || messageEndpoint.hash) {
        throw new Error("mcp-sse-message-endpoint-origin-invalid");
      }
    }
    const request = async (id: number | null, method: string, params?: Record<string, unknown>) => {
      const body = JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });
      const postHeaders: Record<string, string> = { accept: "application/json, text/event-stream", "content-type": "application/json" };
      if (bearerToken) postHeaders.authorization = `Bearer ${bearerToken}`;
      const posted = await fetchDirectService(messageEndpoint!.toString(), {
        method: "POST", headers: postHeaders, body, signal, maxResponseBytes: 1024 * 1024,
      });
      if (posted.truncated) throw new Error("mcp-response-too-large");
      if (posted.response.status !== 202 && !posted.response.ok) throw new Error("mcp-http-" + posted.response.status);
      if (id === null) return {};
      if (posted.response.status === 200 && (posted.response.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
        const envelope = await posted.response.json() as JsonRpcEnvelope;
        if (envelope.jsonrpc !== "2.0" || envelope.id !== id) throw new Error("mcp-invalid-jsonrpc-envelope");
        if (envelope.error) throw new Error("mcp-provider-error-" + String(envelope.error.code ?? "unknown"));
        if (!envelope.result || typeof envelope.result !== "object") throw new Error("mcp-missing-result");
        return { result: envelope.result };
      }
      const deadline = Date.now() + REQUEST_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const event = await queue.next(Math.max(1, deadline - Date.now()), signal);
        if (event.event !== "message") continue;
        let envelope: JsonRpcEnvelope;
        try { envelope = JSON.parse(event.data) as JsonRpcEnvelope; } catch { throw new Error("mcp-invalid-json-response"); }
        if (envelope.jsonrpc !== "2.0") throw new Error("mcp-invalid-jsonrpc-envelope");
        if (envelope.id !== id) continue;
        if (envelope.error) throw new Error("mcp-provider-error-" + String(envelope.error.code ?? "unknown"));
        if (!envelope.result || typeof envelope.result !== "object") throw new Error("mcp-missing-result");
        return { result: envelope.result };
      }
      throw new Error("mcp-sse-response-timeout");
    };
    return { request, close: () => { queue.close(); stream.close(); } };
  } catch (error) {
    queue.close(); stream.close(); throw error;
  }
}

async function refreshSseRemoteMcpServer(userUid: string, serverId: string, endpoint: string, bearerToken?: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("mcp-request-timeout")), REQUEST_TIMEOUT_MS * 3);
  let session: Awaited<ReturnType<typeof openSseMcpSession>> | undefined;
  try {
    session = await openSseMcpSession(endpoint, bearerToken, controller.signal);
    const init = await session.request(1, "initialize", {
      protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "MyShell", version: "0.1.0" },
    });
    const protocolVersion = String(init.result?.protocolVersion ?? "");
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    await session.request(null, "notifications/initialized");
    const discovered: DiscoveredMcpTool[] = [];
    let cursor: string | undefined;
    let page = 0;
    do {
      const response = await session.request(2 + page, "tools/list", cursor ? { cursor } : {});
      const tools = response.result?.tools;
      if (!Array.isArray(tools)) throw new Error("mcp-tools-list-invalid");
      for (const raw of tools) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("mcp-tool-definition-invalid");
        const tool = raw as Record<string, unknown>;
        if (typeof tool.name !== "string" || !tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
          throw new Error("mcp-tool-definition-invalid");
        }
        discovered.push({
          name: tool.name, description: typeof tool.description === "string" ? tool.description : "",
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.outputSchema && typeof tool.outputSchema === "object" && !Array.isArray(tool.outputSchema)
            ? { outputSchema: tool.outputSchema as Record<string, unknown> } : {}),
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
  } finally {
    clearTimeout(timeout);
    session?.close();
  }
}

/** Connects to a registered Streamable HTTP server and persists its actual tools/list snapshot. */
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

  const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, resolveCredential);

  if (server.transport === "sse") {
    setMcpServerStatus(userUid, serverId, "connecting");
    try {
      return await refreshSseRemoteMcpServer(userUid, serverId, server.endpoint, bearerToken);
    } catch (error) {
      setMcpServerStatus(userUid, serverId, "degraded");
      throw error;
    }
  }

  setMcpServerStatus(userUid, serverId, "connecting");
  try {
    const init = await requestMcp(server.endpoint, 1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "MyShell", version: "0.1.0" },
    }, undefined, undefined, bearerToken);
    const protocolVersion = String(init.result?.protocolVersion ?? "");
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    let sessionId = init.sessionId;
    const initialized = await requestMcp(server.endpoint, null, "notifications/initialized", undefined, protocolVersion, sessionId, bearerToken);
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

/** Executes only workspace-enabled remote tools explicitly classified as read-only. */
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
  requireExistingApprovalGrant?: boolean;
  readOnlyOnly?: boolean;
  expectedToolVersion?: string;
  expectedRisk?: OperationRisk;
  asynchronous?: boolean;
  executionId?: string;
  abortSignal?: AbortSignal;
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
  if (options.asynchronous && server.transport === "stdio") throw new Error("mcp-async-stdio-not-supported");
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
      if (options.requireExistingApprovalGrant) throw new Error("mcp-tool-approval-grant-revoked");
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

  const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, resolveCredential);
  const deviceId = tool.deviceId ?? server.deviceId ?? undefined;
  if (options.asynchronous && !options.executionId) {
    if (activeRemoteExecutions.size >= 100) throw new Error("mcp-execution-queue-full");
    const executionId = recordMcpToolExecution({
      userUid, serverId, toolId, ...(deviceId ? { deviceId } : {}),
      status: "queued", argumentsRedacted: safeArgs,
    });
    const controller = new AbortController();
    activeRemoteExecutions.set(executionId, controller);
    queueMicrotask(() => {
      void executeRemoteMcpTool(userUid, serverId, toolId, args, resolveCredential, {
        ...options,
        asynchronous: false,
        executionId,
        approvalGranted: false,
        requireExistingApprovalGrant: tool.risk !== "read",
        expectedToolVersion: tool.version,
        expectedRisk: tool.risk as OperationRisk,
        abortSignal: controller.signal,
      }).catch((error: unknown) => {
        const message = error instanceof Error && /^[a-z0-9:-]{1,128}$/i.test(error.message)
          ? error.message : "mcp-tool-execution-failed";
        transitionMcpToolExecution({
          id: executionId, userUid, serverId, status: controller.signal.aborted ? "cancelled" : "failed",
          argumentsRedacted: safeArgs, errorCode: message, completedAt: new Date().toISOString(),
        });
      }).finally(() => activeRemoteExecutions.delete(executionId));
    });
    return { executionId, status: "queued" as const, tool: tool.name, server: server.name };
  }

  const startedAt = new Date().toISOString();
  const started = Date.now();
  const executionId = options.executionId ?? recordMcpToolExecution({
    userUid, serverId, toolId, ...(deviceId ? { deviceId } : {}),
    status: "running", argumentsRedacted: safeArgs, startedAt,
  });
  if (options.executionId && !startMcpToolExecution({ id: executionId, userUid, serverId, startedAt })) {
    throw new Error("mcp-execution-not-active");
  }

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
    } else if (server.transport === "sse") {
      const controller = new AbortController();
      const onAbort = () => controller.abort(options.abortSignal?.reason ?? new Error("mcp-execution-cancelled"));
      if (options.abortSignal?.aborted) onAbort();
      else options.abortSignal?.addEventListener("abort", onAbort, { once: true });
      const timeout = setTimeout(() => controller.abort(new Error("mcp-request-timeout")), REQUEST_TIMEOUT_MS * 3);
      let session: Awaited<ReturnType<typeof openSseMcpSession>> | undefined;
      try {
        session = await openSseMcpSession(server.endpoint, bearerToken, controller.signal);
        const init = await session.request(1, "initialize", {
          protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "MyShell", version: "0.1.0" },
        });
        const protocolVersion = String(init.result?.protocolVersion ?? "");
        if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
        await session.request(null, "notifications/initialized");
        const response = await session.request(2, "tools/call", { name: tool.name, arguments: args });
        result = response.result ?? {};
      } finally {
        clearTimeout(timeout);
        options.abortSignal?.removeEventListener("abort", onAbort);
        session?.close();
      }
    } else {
      const init = await requestMcp(server.endpoint, 1, "initialize", {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "MyShell", version: "0.1.0" },
      }, undefined, undefined, bearerToken, options.abortSignal);
      const protocolVersion = String(init.result?.protocolVersion ?? "");
      if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
      await requestMcp(server.endpoint, null, "notifications/initialized", undefined, protocolVersion, init.sessionId, bearerToken, options.abortSignal);
      const response = await requestMcp(server.endpoint, 2, "tools/call", { name: tool.name, arguments: args }, protocolVersion, init.sessionId, bearerToken, options.abortSignal);
      result = response.result ?? {};
    }
    if (result.isError === true) throw new Error("mcp-provider-tool-error");
    if (options.abortSignal?.aborted) throw new Error("mcp-execution-cancelled");
    const safeResult = redactMcpValue(result) as Record<string, unknown>;
    transitionMcpToolExecution({
      id: executionId, userUid, serverId, status: "completed",
      argumentsRedacted: safeArgs, resultRedacted: safeResult,
      durationMs: Date.now() - started, completedAt: new Date().toISOString(),
    });
    return { executionId, tool: tool.name, result: safeResult, durationMs: Date.now() - started };
  } catch (error) {
    const cancelled = options.abortSignal?.aborted === true;
    const code = cancelled ? "mcp-execution-cancelled" : error instanceof Error && /^[a-z0-9:-]{1,128}$/i.test(error.message)
      ? error.message : "mcp-tool-execution-failed";
    transitionMcpToolExecution({
      id: executionId, userUid, serverId,
      status: cancelled ? "cancelled" : "failed",
      argumentsRedacted: safeArgs, errorCode: code,
      durationMs: Date.now() - started, completedAt: new Date().toISOString(),
    });
    throw new Error(code);
  }
}

/** Marks work interrupted by an API restart as failed; arguments are never replayed. */
export function recoverInterruptedRemoteMcpExecutions() {
  return db.update(mcpToolExecutions).set({
    status: "failed",
    errorCode: "mcp-worker-restarted",
    completedAt: new Date().toISOString(),
  }).where(inArray(mcpToolExecutions.status, ["queued", "running"])).run().changes;
}

/** Cancels an in-flight execution scoped to its owning workspace and server. */
export function cancelRemoteMcpExecution(userUid: string, serverId: string, executionId: string) {
  const server = db.select().from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
  if (!server) throw new Error("mcp-server-not-found");
  const execution = db.select().from(mcpToolExecutions).where(and(
    eq(mcpToolExecutions.userUid, userUid),
    eq(mcpToolExecutions.serverId, serverId),
    eq(mcpToolExecutions.id, executionId),
  )).get();
  if (!execution) throw new Error("mcp-execution-not-found");
  if (execution.status !== "queued" && execution.status !== "running") {
    return { cancelled: false, status: execution.status };
  }
  const cancelled = transitionMcpToolExecution({
    id: executionId, userUid, serverId, status: "cancelled",
    argumentsRedacted: execution.argumentsRedacted,
    errorCode: "mcp-execution-cancelled", completedAt: new Date().toISOString(),
  });
  if (!cancelled) {
    const latest = db.select().from(mcpToolExecutions).where(and(
      eq(mcpToolExecutions.userUid, userUid),
      eq(mcpToolExecutions.serverId, serverId),
      eq(mcpToolExecutions.id, executionId),
    )).get();
    return { cancelled: false, status: latest?.status ?? "not_found" };
  }
  activeRemoteExecutions.get(executionId)?.abort(new Error("mcp-execution-cancelled"));
  return { cancelled: true, status: "cancelled" as const };
}

/** Executes a remote tool only after the owner approved its specific request. */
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

/** Backwards-compatible read-only entry point. */
export function executeRemoteReadOnlyMcpTool(
  userUid: string,
  serverId: string,
  toolId: string,
  args: Record<string, unknown>,
  resolveCredential?: McpCredentialResolver,
) {
  return executeRemoteMcpTool(userUid, serverId, toolId, args, resolveCredential, { readOnlyOnly: true });
}

export async function pingRemoteMcpServer(userUid: string, serverId: string, resolveCredential?: McpCredentialResolver) {
  const server = db.select().from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
  if (!server) throw new Error("mcp-server-not-found");

  const start = performance.now();
  try {
    if (server.transport === "stdio") {
      const stdioRes = await runStdioMcpSession(
        { command: server.stdioCommand, args: server.stdioArgs ?? [], cwd: server.stdioCwd ?? undefined },
        [{ method: "tools/list", params: {} }],
      );
      const latencyMs = Math.round(performance.now() - start);
      setMcpServerStatus(userUid, serverId, "ready", stdioRes.protocolVersion);
      return { ok: true, latencyMs, status: "ready", protocolVersion: stdioRes.protocolVersion };
    }

    const bearerToken = await resolveServerBearerToken(userUid, server.credentialRef, resolveCredential);
    const init = await requestMcp(server.endpoint, 1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "MyShell", version: "0.1.0" },
    }, undefined, undefined, bearerToken);
    const protocolVersion = String(init.result?.protocolVersion ?? "");
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    const latencyMs = Math.round(performance.now() - start);
    setMcpServerStatus(userUid, serverId, "ready", protocolVersion);
    return { ok: true, latencyMs, status: "ready", protocolVersion };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - start);
    setMcpServerStatus(userUid, serverId, "degraded");
    return {
      ok: false,
      latencyMs,
      status: "degraded",
      error: error instanceof Error ? error.message : "ping-failed",
    };
  }
}

