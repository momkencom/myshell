import { and, eq } from "drizzle-orm";
import {
  db,
  mcpServers,
  refreshDiscoveredMcpTools,
  setMcpServerStatus,
  type DiscoveredMcpTool,
} from "@myshell/database";
import { fetchDirectService } from "../proxy-transport.js";

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
const MAX_TOOLS = 1000;
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 20_000;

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
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
    };
    if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
    if (sessionId) headers["MCP-Session-Id"] = sessionId;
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
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) throw new Error("mcp-json-response-required");
    const raw = await response.text();
    let envelope: JsonRpcEnvelope;
    try { envelope = JSON.parse(raw) as JsonRpcEnvelope; } catch { throw new Error("mcp-invalid-json-response"); }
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

/** Connects to a registered public Streamable HTTP server and persists its actual tools/list snapshot. */
export async function refreshRemoteMcpServer(userUid: string, serverId: string) {
  const server = db.select().from(mcpServers)
    .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
  if (!server) throw new Error("mcp-server-not-found");
  if (!server.enabled || server.status === "disabled") throw new Error("mcp-server-disabled");
  if (server.transport !== "streamable-http") throw new Error("mcp-transport-not-implemented");
  if (server.credentialRef) throw new Error("mcp-credential-resolver-unavailable");

  setMcpServerStatus(userUid, serverId, "connecting");
  try {
    const init = await requestMcp(server.endpoint, 1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "MyShell", version: "0.1.0" },
    });
    const protocolVersion = String(init.result?.protocolVersion ?? "");
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) throw new Error("mcp-protocol-version-unsupported");
    let sessionId = init.sessionId;
    const initialized = await requestMcp(server.endpoint, null, "notifications/initialized", undefined, protocolVersion, sessionId);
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
