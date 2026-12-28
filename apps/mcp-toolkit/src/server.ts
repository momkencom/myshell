import { randomUUID, timingSafeEqual } from "node:crypto";
import http from "node:http";
import readline from "node:readline";
import {
  isMcpReadOnlyMode,
  negotiateMcpProtocolVersion,
  setMcpReadOnlyMode,
} from "@myshell/security";
import {
  executeToolkitTool,
  listToolkitTools,
  TOOLKIT_SERVER_NAME,
  TOOLKIT_SERVER_VERSION,
} from "./index.js";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_SESSIONS = 250;
const SESSION_TTL_MS = 30 * 60 * 1000;
const SSE_HEARTBEAT_MS = 20_000;
const PORT = Number(process.env["MCP_TOOLKIT_PORT"] ?? process.env["PORT"] ?? 3090);
const REQUIRED_TOKEN = (process.env["MCP_TOOLKIT_TOKEN"] ?? "").trim();
const HOST = process.env["MCP_TOOLKIT_HOST"] ?? (REQUIRED_TOKEN ? "0.0.0.0" : "127.0.0.1");

/** Refuse an unauthenticated HTTP listener on any non-loopback interface. */
export function assertSafeToolkitHttpBinding(host: string, token: string): void {
  const normalized = host.trim().toLowerCase().replace(/^\\[|\\]$/g, "");
  const octet = "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)";
  const isIpv4Loopback = new RegExp("^127\\." + octet + "\\." + octet + "\\." + octet + "$").test(normalized);
  const isLoopback =
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    isIpv4Loopback;
  if (!token.trim() && !isLoopback) {
    throw new Error("mcp-toolkit-auth-required-for-non-loopback-bind");
  }
}

export type ToolkitTransportMode = "http" | "stdio";

export function parseToolkitTransportArg(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
): ToolkitTransportMode {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--stdio") return "stdio";
    if (arg === "--http") return "http";
    if (arg.startsWith("--transport=")) {
      const value = arg.slice("--transport=".length).trim().toLowerCase();
      if (value === "stdio") return "stdio";
      if (value === "http" || value === "streamable-http") return "http";
    }
    if (arg === "--transport" && i + 1 < argv.length) {
      const next = argv[i + 1]!.trim().toLowerCase();
      if (next === "stdio") return "stdio";
      if (next === "http" || next === "streamable-http") return "http";
    }
  }
  const envTransport = (env["MCP_TOOLKIT_TRANSPORT"] ?? "").trim().toLowerCase();
  if (envTransport === "stdio") return "stdio";
  return "http";
}

export interface ToolkitRpcDispatchResult {
  status: number;
  response: Record<string, unknown> | null;
  protocolVersion?: string;
  isInitialize?: boolean;
}

/**
 * Shared transport-agnostic JSON-RPC dispatcher used by both Streamable HTTP
 * and stdio MCP transports so tool lists, versions, and --readonly rules match.
 */
export async function handleToolkitRpcMessage(body: unknown): Promise<ToolkitRpcDispatchResult> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      status: 400,
      response: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
    };
  }
  const rpc = body as Record<string, unknown>;
  const hasId = "id" in rpc && rpc["id"] !== undefined;
  const id = (rpc["id"] as string | number | null | undefined) ?? null;
  const method = typeof rpc["method"] === "string" ? rpc["method"] : "";

  if (!method) {
    return {
      status: 400,
      response: { jsonrpc: "2.0", id, error: { code: -32600, message: "Missing JSON-RPC method" } },
    };
  }

  if (method === "notifications/initialized" || (!hasId && method.startsWith("notifications/"))) {
    return { status: 202, response: null };
  }

  if (method === "initialize") {
    const params =
      typeof rpc["params"] === "object" && rpc["params"] !== null && !Array.isArray(rpc["params"])
        ? (rpc["params"] as Record<string, unknown>)
        : {};
    const protocolVersion = negotiateMcpProtocolVersion(params["protocolVersion"]);
    return {
      status: 200,
      protocolVersion,
      isInitialize: true,
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: TOOLKIT_SERVER_NAME,
            version: TOOLKIT_SERVER_VERSION,
          },
        },
      },
    };
  }

  if (method === "ping") {
    return { status: 200, response: { jsonrpc: "2.0", id, result: {} } };
  }

  if (method === "tools/list") {
    return {
      status: 200,
      response: {
        jsonrpc: "2.0",
        id,
        result: { tools: listToolkitTools() },
      },
    };
  }

  if (method === "tools/call") {
    const params =
      typeof rpc["params"] === "object" && rpc["params"] !== null && !Array.isArray(rpc["params"])
        ? (rpc["params"] as Record<string, unknown>)
        : {};
    const toolName = typeof params["name"] === "string" ? params["name"] : "";
    const args =
      typeof params["arguments"] === "object" &&
      params["arguments"] !== null &&
      !Array.isArray(params["arguments"])
        ? (params["arguments"] as Record<string, unknown>)
        : {};

    const result = await executeToolkitTool(toolName, args);
    if (!result) {
      return {
        status: 400,
        response: {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool '${toolName}'` },
        },
      };
    }

    return {
      status: 200,
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: result.text }],
          isError: Boolean(result.isError || !result.ok),
          meta: {
            source: TOOLKIT_SERVER_NAME,
            redactedCount: result.redactedCount ?? 0,
          },
        },
      },
    };
  }

  if (!hasId) {
    return { status: 202, response: null };
  }

  return {
    status: 400,
    response: {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported MCP method '${method}'` },
    },
  };
}

interface HttpSessionRecord {
  protocolVersion: string;
  createdAt: number;
  lastSeenAt: number;
  sseClients: Set<http.ServerResponse>;
}

function isAuthorized(authHeader: string | undefined): boolean {
  if (!REQUIRED_TOKEN) return true;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const presented = Buffer.from(authHeader.slice(7).trim(), "utf8");
  const expected = Buffer.from(REQUIRED_TOKEN, "utf8");
  if (presented.length !== expected.length) return false;
  return timingSafeEqual(presented, expected);
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function sendSseSingleResponse(
  res: http.ServerResponse,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("payload-too-large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("invalid-json"));
      }
    });
    req.on("error", reject);
  });
}

function getHeaderString(req: http.IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value) && value[0]?.trim()) return value[0].trim();
  return undefined;
}

export function createToolkitServer(): http.Server {
  assertSafeToolkitHttpBinding(HOST, REQUIRED_TOKEN);
  const sessions = new Map<string, HttpSessionRecord>();

  const pruneSessions = () => {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [sid, session] of sessions.entries()) {
      if (session.lastSeenAt < cutoff) {
        for (const client of session.sseClients) {
          client.end();
        }
        sessions.delete(sid);
      }
    }
    while (sessions.size > MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldest = sessions.get(oldestKey);
      if (oldest) {
        for (const client of oldest.sseClients) client.end();
      }
      sessions.delete(oldestKey);
    }
  };

  const server = http.createServer(async (req, res) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && pathname === "/health") {
      pruneSessions();
      sendJson(res, 200, {
        ok: true,
        server: TOOLKIT_SERVER_NAME,
        version: TOOLKIT_SERVER_VERSION,
        toolsCount: listToolkitTools().length,
        readOnlyMode: isMcpReadOnlyMode(),
        authRequired: Boolean(REQUIRED_TOKEN),
        transports: ["streamable-http", "stdio"],
        activeSessions: sessions.size,
      });
      return;
    }

    if (pathname !== "/mcp") {
      sendJson(res, 404, { error: "not-found" });
      return;
    }

    if (!isAuthorized(req.headers.authorization)) {
      sendJson(res, 401, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Unauthorized: valid Bearer token required" },
      });
      return;
    }

    pruneSessions();

    if (req.method === "DELETE") {
      const sessionId = getHeaderString(req, "mcp-session-id");
      if (!sessionId || !sessions.has(sessionId)) {
        sendJson(res, 404, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Session not found" },
        });
        return;
      }
      const existing = sessions.get(sessionId)!;
      for (const client of existing.sseClients) client.end();
      sessions.delete(sessionId);
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }

    if (req.method === "GET") {
      const accept = (getHeaderString(req, "accept") ?? "").toLowerCase();
      if (!accept.includes("text/event-stream")) {
        sendJson(res, 406, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Accept header must include text/event-stream" },
        });
        return;
      }
      const sessionId = getHeaderString(req, "mcp-session-id");
      if (!sessionId || !sessions.has(sessionId)) {
        sendJson(res, 404, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Valid MCP-Session-Id header required for SSE stream" },
        });
        return;
      }
      const session = sessions.get(sessionId)!;
      session.lastSeenAt = Date.now();
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "MCP-Session-Id": sessionId,
        "MCP-Protocol-Version": session.protocolVersion,
      });
      res.write(": connected\n\n");
      session.sseClients.add(res);
      const heartbeat = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        res.write(": keepalive\n\n");
      }, SSE_HEARTBEAT_MS);
      req.on("close", () => {
        clearInterval(heartbeat);
        session.sseClients.delete(res);
      });
      return;
    }

    if (req.method !== "POST") {
      sendJson(
        res,
        405,
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Use GET, POST, or DELETE for Streamable HTTP MCP requests" },
        },
        { Allow: "GET, POST, DELETE" },
      );
      return;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === "payload-too-large";
      sendJson(res, tooLarge ? 413 : 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: tooLarge ? "Request body too large" : "Invalid JSON" },
      });
      return;
    }

    const incomingSessionId = getHeaderString(req, "mcp-session-id");
    const dispatched = await handleToolkitRpcMessage(body);

    let responseHeaders: Record<string, string> | undefined;
    if (dispatched.isInitialize && dispatched.protocolVersion) {
      const sessionId = randomUUID();
      sessions.set(sessionId, {
        protocolVersion: dispatched.protocolVersion,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
        sseClients: new Set(),
      });
      responseHeaders = {
        "MCP-Session-Id": sessionId,
        "MCP-Protocol-Version": dispatched.protocolVersion,
      };
    } else if (incomingSessionId) {
      const session = sessions.get(incomingSessionId);
      if (!session) {
        sendJson(res, 404, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Session expired or not found" },
        });
        return;
      }
      session.lastSeenAt = Date.now();
      responseHeaders = {
        "MCP-Session-Id": incomingSessionId,
        "MCP-Protocol-Version": session.protocolVersion,
      };
    }

    if (dispatched.response === null) {
      res.writeHead(dispatched.status, { "Cache-Control": "no-store", ...responseHeaders });
      res.end();
      return;
    }

    const accept = (getHeaderString(req, "accept") ?? "").toLowerCase();
    const wantsSseOnly = accept.includes("text/event-stream") && !accept.includes("application/json");
    if (wantsSseOnly && dispatched.status === 200) {
      sendSseSingleResponse(res, dispatched.response, responseHeaders);
      return;
    }

    sendJson(res, dispatched.status, dispatched.response, responseHeaders);
  });

  server.on("close", () => {
    for (const session of sessions.values()) {
      for (const client of session.sseClients) client.end();
    }
    sessions.clear();
  });

  return server;
}

/**
 * Runs the MCP toolkit server over newline-delimited JSON-RPC on stdin/stdout.
 * Diagnostic logs are written strictly to stderr so stdout stays protocol-clean.
 */
export function startToolkitStdioServer(options?: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  errorOutput?: NodeJS.WritableStream;
}): { close: () => void } {
  const input = options?.input ?? process.stdin;
  const output = options?.output ?? process.stdout;
  const errorOutput = options?.errorOutput ?? process.stderr;

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const writeFrame = (payload: Record<string, unknown>) => {
    output.write(`${JSON.stringify(payload)}\n`);
  };

  let chain = Promise.resolve();
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain
      .then(async () => {
        if (Buffer.byteLength(trimmed, "utf8") > MAX_BODY_BYTES) {
          writeFrame({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Request message too large" },
          });
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          writeFrame({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          });
          return;
        }
        const dispatched = await handleToolkitRpcMessage(parsed);
        if (dispatched.response !== null) {
          writeFrame(dispatched.response);
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Internal error";
        errorOutput.write(`[${TOOLKIT_SERVER_NAME}] stdio error: ${message}\n`);
      });
  });

  return {
    close: () => {
      rl.close();
    },
  };
}

// Start server only when executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--readonly") || process.argv.includes("--read-only")) {
    process.env["MYSHELL_READONLY"] = "true";
    setMcpReadOnlyMode(true);
  }
  const mode = parseToolkitTransportArg(process.argv, process.env);
  if (mode === "stdio") {
    process.stderr.write(
      `${TOOLKIT_SERVER_NAME} v${TOOLKIT_SERVER_VERSION} running on stdio (${listToolkitTools().length} tools${isMcpReadOnlyMode() ? ", readonly" : ""})\n`,
    );
    startToolkitStdioServer();
  } else {
    const server = createToolkitServer();
    server.listen(PORT, HOST, () => {
      process.stderr.write(
        `${TOOLKIT_SERVER_NAME} v${TOOLKIT_SERVER_VERSION} listening on http://${HOST}:${PORT}/mcp (${listToolkitTools().length} tools${isMcpReadOnlyMode() ? ", readonly" : ""})\n`,
      );
    });
  }
}
