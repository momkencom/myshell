import { PassThrough } from "node:stream";
import { setMcpReadOnlyMode } from "@myshell/security";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSafeToolkitHttpBinding,
  createToolkitServer,
  parseToolkitTransportArg,
  startToolkitStdioServer,
} from "./server.js";

describe("mcp-toolkit HTTP and stdio transports", () => {
  let closeHttp: (() => Promise<void>) | undefined;

  afterEach(async () => {
    setMcpReadOnlyMode(null);
    if (closeHttp) {
      await closeHttp();
      closeHttp = undefined;
    }
  });

  it("requires a bearer token for non-loopback HTTP listeners", () => {
    expect(() => assertSafeToolkitHttpBinding("127.0.0.1", "")).not.toThrow();
    expect(() => assertSafeToolkitHttpBinding("localhost", "")).not.toThrow();
    expect(() => assertSafeToolkitHttpBinding("::1", "")).not.toThrow();
    expect(() => assertSafeToolkitHttpBinding("0.0.0.0", "")).toThrow(
      "mcp-toolkit-auth-required-for-non-loopback-bind",
    );
    expect(() => assertSafeToolkitHttpBinding("::", "")).toThrow(
      "mcp-toolkit-auth-required-for-non-loopback-bind",
    );
    expect(() => assertSafeToolkitHttpBinding("0.0.0.0", "configured-token")).not.toThrow();
  });

  it("parses transport CLI arguments and environment defaults", () => {
    expect(parseToolkitTransportArg(["--transport=stdio"])).toBe("stdio");
    expect(parseToolkitTransportArg(["--stdio"])).toBe("stdio");
    expect(parseToolkitTransportArg(["--transport=http"])).toBe("http");
    expect(parseToolkitTransportArg(["--http"])).toBe("http");
    expect(parseToolkitTransportArg([], { MCP_TOOLKIT_TRANSPORT: "stdio" })).toBe("stdio");
    expect(parseToolkitTransportArg([], {})).toBe("http");
  });

  it("supports Streamable HTTP session lifecycle, SSE GET stream, and DELETE teardown", async () => {
    const server = createToolkitServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closeHttp = () => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing-address");
    const base = `http://127.0.0.1:${address.port}`;

    // Health endpoint advertises both transports
    const healthRes = await fetch(`${base}/health`);
    const healthJson = await healthRes.json() as { ok: boolean; transports: string[] };
    expect(healthRes.status).toBe(200);
    expect(healthJson.ok).toBe(true);
    expect(healthJson.transports).toEqual(["streamable-http", "stdio"]);

    // Initialize mints MCP-Session-Id & MCP-Protocol-Version
    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0.0" },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get("mcp-session-id");
    expect(sessionId).toBeTruthy();
    expect(initRes.headers.get("mcp-protocol-version")).toBe("2024-11-05");

    // GET /mcp opens SSE stream and emits comment heartbeat header
    const abort = new AbortController();
    const sseRes = await fetch(`${base}/mcp`, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        "MCP-Session-Id": sessionId!,
      },
      signal: abort.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const chunk = await reader.read();
    const firstText = new TextDecoder().decode(chunk.value);
    expect(firstText).toContain(": connected");
    abort.abort();

    // DELETE terminates session, then GET returns 404
    const delRes = await fetch(`${base}/mcp`, {
      method: "DELETE",
      headers: { "MCP-Session-Id": sessionId! },
    });
    expect(delRes.status).toBe(204);

    const afterDel = await fetch(`${base}/mcp`, {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        "MCP-Session-Id": sessionId!,
      },
    });
    expect(afterDel.status).toBe(404);
  });

  it("handles newline-delimited JSON-RPC over stdio and enforces readonly mode", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const received: Array<{ id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } }> = [];
    let buffer = "";
    output.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) received.push(JSON.parse(line));
      }
    });

    setMcpReadOnlyMode(true);
    const handle = startToolkitStdioServer({ input, output });
    try {
      input.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25" },
      }) + "\n");
      input.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      input.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
      input.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nonexistent_tool", arguments: {} } }) + "\n");
      input.write("{bad json\n");

      await new Promise<void>((resolve) => setTimeout(resolve, 150));

      const init = received.find((msg) => msg.id === 1);
      expect(init?.result?.protocolVersion).toBe("2025-11-25");

      const list = received.find((msg) => msg.id === 2);
      expect(Array.isArray(list?.result?.tools)).toBe(true);

      const blocked = received.find((msg) => msg.id === 3);
      expect(blocked?.error?.code).toBe(-32601);

      const parseErr = received.find((msg) => msg.error?.code === -32700);
      expect(parseErr).toBeTruthy();
    } finally {
      handle.close();
      input.end();
    }
  });
});
