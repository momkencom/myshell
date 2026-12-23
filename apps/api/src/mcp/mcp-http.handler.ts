import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { MyShellStore } from "../store/myshell.store.js";

const MAX_BODY_BYTES = 256 * 1024;
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2025-06-18", "2025-11-25"]);

type VerifiedMcpToken = Awaited<ReturnType<MyShellStore["verifyMcpToken"]>>;
type McpStore = Pick<MyShellStore, "verifyMcpToken" | "listDevices" | "getDevice">;
type JsonRpcRequest = { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestOrigin(req: Request): string {
  const protocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.protocol;
  const host = req.get("x-forwarded-host")?.split(",")[0]?.trim() || req.get("host") || "";
  return host ? `${protocol}://${host}` : "";
}

const TRUSTED_PUBLIC_ORIGINS = new Set([
  "https://shell.momken.com",
  "https://shell.dev.momken.com",
]);

function hasValidOrigin(req: Request): boolean {
  const origin = req.get("origin");
  if (!origin) return req.get("sec-fetch-site") !== "cross-site";
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== requestOrigin(req)) return false;
    if (TRUSTED_PUBLIC_ORIGINS.has(parsed.origin)) return true;
    const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    return process.env["NODE_ENV"] !== "production" && isLoopback;
  } catch {
    return false;
  }
}

function sendJson(res: Response, status: number, payload: unknown): void {
  res.status(status).set({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }).send(JSON.stringify(payload));
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function readBody(req: Request): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.byteLength;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(new Error("payload-too-large"));
        req.resume();
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (settled) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid-json"));
      }
    });
    req.on("error", (error) => {
      if (!settled) reject(error);
    });
  });
}

function safeDevice(device: Awaited<ReturnType<MyShellStore["getDevice"]>>) {
  if (!device) return undefined;
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    status: device.status,
    hostname: device.hostname,
    agentVersion: device.agentVersion,
    lastHeartbeatAt: device.lastHeartbeatAt,
    enrolledAt: device.enrolledAt,
    liveTunnelConnected: device.liveTunnelConnected,
  };
}

function toolDefinitions() {
  return [
    {
      name: "myshell.list_devices",
      description: "List devices owned by the authenticated MyShell workspace. Returns only non-secret device metadata.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "myshell.get_device",
      description: "Get non-secret status and metadata for one device owned by the authenticated MyShell workspace.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", minLength: 1, maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
    },
  ];
}

async function executeTool(
  store: McpStore,
  uid: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
  if (name === "myshell.list_devices") {
    const devices = await store.listDevices(uid);
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          devices: devices.slice(0, 100).map((device) => safeDevice(device)),
          total: devices.length,
          truncated: devices.length > 100,
        }),
      }],
    };
  }
  if (name === "myshell.get_device") {
    const id = typeof args.id === "string" ? args.id.trim() : "";
    if (!id || id.length > 128) {
      return { content: [{ type: "text", text: "Invalid device id." }], isError: true };
    }
    const device = await store.getDevice(uid, id);
    if (!device) {
      return { content: [{ type: "text", text: "Device not found." }], isError: true };
    }
    return { content: [{ type: "text", text: JSON.stringify({ device: safeDevice(device) }) }] };
  }
  return { content: [{ type: "text", text: "Unknown tool." }], isError: true };
}

async function authenticate(store: McpStore, req: Request): Promise<VerifiedMcpToken> {
  const header = req.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return undefined;
  const token = header.slice(7).trim();
  if (!token || token.length > 512) return undefined;
  return store.verifyMcpToken(token);
}

export function createMcpHttpHandler(store: McpStore): RequestHandler {
  return (req: Request, res: Response, _next: NextFunction) => {
    void (async () => {
      if (!hasValidOrigin(req)) {
        sendJson(res, 403, rpcError(null, -32000, "Forbidden origin."));
        return;
      }
      const pathname = (req.originalUrl || req.url).split("?")[0]?.replace(/\\/$/, "") || "/";
      if (pathname !== "/mcp") {
        sendJson(res, 404, { error: "not-found" });
        return;
      }

      // Every method, including notifications and transport probes, requires a valid token.
      const verified = await authenticate(store, req);
      if (!verified) {
        const origin = requestOrigin(req);
        res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
        sendJson(res, 401, rpcError(null, -32001, "Unauthorized. A valid MyShell MCP Bearer token is required."));
        return;
      }

      if (req.method === "GET" || req.method === "DELETE" || req.method !== "POST") {
        res.setHeader("Allow", "POST");
        sendJson(res, 405, rpcError(null, -32600, "This stateless MCP endpoint supports POST only."));
        return;
      }

      const accept = (req.get("accept") || "").toLowerCase();
      if (!accept.includes("application/json") || !accept.includes("text/event-stream")) {
        sendJson(res, 406, rpcError(null, -32600, "Accept must include application/json and text/event-stream."));
        return;
      }
      if (!req.is("application/json")) {
        sendJson(res, 415, rpcError(null, -32700, "Content-Type must be application/json."));
        return;
      }

      let body: unknown;
      try {
        body = await readBody(req);
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === "payload-too-large";
        sendJson(res, tooLarge ? 413 : 400, rpcError(null, -32700, tooLarge ? "Request body too large." : "Invalid JSON."));
        return;
      }
      if (!isRecord(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
        sendJson(res, 400, rpcError(null, -32600, "Invalid JSON-RPC request."));
        return;
      }

      const rpc = body as JsonRpcRequest;
      if (
        rpc.id === null ||
        (rpc.id !== undefined && typeof rpc.id !== "string" && typeof rpc.id !== "number")
      ) {
        sendJson(res, 400, rpcError(null, -32600, "Invalid JSON-RPC request id."));
        return;
      }
      const id = typeof rpc.id === "string" || typeof rpc.id === "number" ? rpc.id : null;
      const method = rpc.method as string;
      if (method !== "initialize") {
        const protocolVersion = req.get("mcp-protocol-version");
        if (!protocolVersion || !SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) {
          sendJson(res, 400, rpcError(id, -32600, "Missing or unsupported MCP-Protocol-Version header."));
          return;
        }
      }
      if (method === "notifications/initialized" && rpc.id === undefined) {
        res.status(202).end();
        return;
      }

      if (method === "initialize") {
        const params = isRecord(rpc.params) ? rpc.params : null;
        const clientInfo = params && isRecord(params.clientInfo) ? params.clientInfo : null;
        if (
          !params ||
          typeof params.protocolVersion !== "string" ||
          !isRecord(params.capabilities) ||
          !clientInfo ||
          typeof clientInfo.name !== "string" ||
          typeof clientInfo.version !== "string" ||
          rpc.id === undefined
        ) {
          sendJson(res, 400, rpcError(id, -32602, "Invalid initialize parameters."));
          return;
        }
        const requestedVersion = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : "2025-11-25";
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "myshell", version: "0.1.0" },
            instructions: "Read-only workspace device discovery. All results are scoped to the authenticated token owner.",
          },
        });
        return;
      }

      // JSON-RPC notifications do not receive a response body.
      if (rpc.id === undefined) {
        res.status(202).end();
        return;
      }

      if (method === "ping") {
        sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
        return;
      }
      if (method === "tools/list") {
        if (!verified.token.scopes.includes("devices:read")) {
          sendJson(res, 403, rpcError(id, -32003, "Insufficient scope. Required: devices:read."));
          return;
        }
        sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools: toolDefinitions() } });
        return;
      }
      if (method === "tools/call") {
        const params = isRecord(rpc.params) ? rpc.params : {};
        const name = typeof params.name === "string" ? params.name : "";
        const args = isRecord(params.arguments) ? params.arguments : {};
        if (name !== "myshell.list_devices" && name !== "myshell.get_device") {
          sendJson(res, 200, rpcError(id, -32601, "Unknown tool."));
          return;
        }
        if (!verified.token.scopes.includes("devices:read")) {
          sendJson(res, 403, rpcError(id, -32003, "Insufficient scope. Required: devices:read."));
          return;
        }
        const result = await executeTool(store, verified.userUid, name, args);
        sendJson(res, 200, { jsonrpc: "2.0", id, result });
        return;
      }
      sendJson(res, 200, rpcError(id, -32601, `Method not found: ${method}`));
    })().catch(() => {
      if (!res.headersSent) sendJson(res, 500, rpcError(null, -32603, "Internal MCP server error."));
      else res.end();
    });
  };
}
