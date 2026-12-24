import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import { isMcpReadOnlyMode, setMcpReadOnlyMode } from "@myshell/security";
import {
  executeToolkitTool,
  listToolkitTools,
  TOOLKIT_SERVER_NAME,
  TOOLKIT_SERVER_VERSION,
} from "./index.js";

const MAX_BODY_BYTES = 256 * 1024;
const PORT = Number(process.env["MCP_TOOLKIT_PORT"] ?? process.env["PORT"] ?? 3090);
const REQUIRED_TOKEN = (process.env["MCP_TOOLKIT_TOKEN"] ?? "").trim();
const HOST = process.env["MCP_TOOLKIT_HOST"] ?? (REQUIRED_TOKEN ? "0.0.0.0" : "127.0.0.1");

if (process.argv.includes("--readonly") || process.argv.includes("--read-only")) {
  process.env["MYSHELL_READONLY"] = "true";
  setMcpReadOnlyMode(true);
}

function isAuthorized(authHeader: string | undefined): boolean {
  if (!REQUIRED_TOKEN) return true;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const presented = Buffer.from(authHeader.slice(7).trim(), "utf8");
  const expected = Buffer.from(REQUIRED_TOKEN, "utf8");
  if (presented.length !== expected.length) return false;
  return timingSafeEqual(presented, expected);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Cache-Control": "no-store",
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

export function createToolkitServer(): http.Server {
  return http.createServer(async (req, res) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        server: TOOLKIT_SERVER_NAME,
        version: TOOLKIT_SERVER_VERSION,
        toolsCount: listToolkitTools().length,
        readOnlyMode: isMcpReadOnlyMode(),
        authRequired: Boolean(REQUIRED_TOKEN),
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

    if (req.method !== "POST") {
      sendJson(res, 405, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Use HTTP POST for MCP JSON-RPC requests" },
      });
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

    const rpc = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const id = (rpc["id"] as string | number | null | undefined) ?? null;
    const method = typeof rpc["method"] === "string" ? rpc["method"] : "";

    if (method === "initialize") {
      sendJson(res, 200, {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: TOOLKIT_SERVER_NAME,
            version: TOOLKIT_SERVER_VERSION,
          },
        },
      });
      return;
    }

    if (method === "ping") {
      sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendJson(res, 200, {
        jsonrpc: "2.0",
        id,
        result: { tools: listToolkitTools() },
      });
      return;
    }

    if (method === "tools/call") {
      const params =
        typeof rpc["params"] === "object" && rpc["params"] !== null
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
        sendJson(res, 400, {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool '${toolName}'` },
        });
        return;
      }

      sendJson(res, 200, {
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
      });
      return;
    }

    sendJson(res, 400, {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported MCP method '${method}'` },
    });
  });
}

// Start server only when executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createToolkitServer();
  server.listen(PORT, HOST, () => {
    console.log(
      `${TOOLKIT_SERVER_NAME} v${TOOLKIT_SERVER_VERSION} listening on http://${HOST}:${PORT}/mcp (${listToolkitTools().length} tools${isMcpReadOnlyMode() ? ", readonly" : ""})`,
    );
  });
}
