import { describe, expect, it } from "vitest";
import {
  buildSanitizedStdioEnv,
  negotiateMcpProtocolVersion,
  parseSseJsonRpcPayloads,
  validateStdioServerConfig,
} from "./mcp-transport.js";

describe("mcp-transport security helpers", () => {
  it("accepts allowlisted commands with clean args and optional cwd", () => {
    const result = validateStdioServerConfig({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
      cwd: "/workspace",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.command).toBe("npx");
      expect(result.config.args).toEqual(["-y", "@modelcontextprotocol/server-filesystem", "/workspace"]);
      expect(result.config.cwd).toBe("/workspace");
    }
  });

  it("rejects non-allowlisted commands, shell metacharacters, traversal cwd, and control chars", () => {
    expect(validateStdioServerConfig({ command: "sh", args: ["-c", "id"] }).ok).toBe(false);
    expect(validateStdioServerConfig({ command: "bash" }).ok).toBe(false);
    expect(validateStdioServerConfig({ command: "node;rm" }).ok).toBe(false);
    expect(validateStdioServerConfig({ command: "npx", args: ["ok", "bad\u0000arg"] }).ok).toBe(false);
    expect(validateStdioServerConfig({ command: "npx", cwd: "../escape" }).ok).toBe(false);
    expect(validateStdioServerConfig({ command: "/usr/bin/node", args: ["server.js"] }).ok).toBe(false);
  });

  it("enforces max argument count", () => {
    const tooManyArgs = Array.from({ length: 40 }, (_, idx) => `arg-${idx}`);
    expect(validateStdioServerConfig({ command: "node", args: tooManyArgs }).ok).toBe(false);
  });

  it("strips secret environment variables from stdio child env", () => {
    const env = buildSanitizedStdioEnv({
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/home/app",
      GEMINI_API_KEY: "secret-gemini",
      DATABASE_URL: "postgres://user:pass@host/db",
      GITHUB_TOKEN: "ghp_secret",
      NODE_ENV: "production",
    });
    expect(env["PATH"]).toBe("/usr/local/bin:/usr/bin");
    expect(env["HOME"]).toBe("/home/app");
    expect(env["NODE_ENV"]).toBe("production");
    expect(env["GEMINI_API_KEY"]).toBeUndefined();
    expect(env["DATABASE_URL"]).toBeUndefined();
    expect(env["GITHUB_TOKEN"]).toBeUndefined();
  });

  it("parses single-line and multi-line SSE JSON-RPC payloads while ignoring comments and DONE", () => {
    const sse = [
      ": connected",
      "",
      'event: message',
      'data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}',
      "",
      "data: {",
      'data:   "jsonrpc": "2.0",',
      'data:   "id": 2,',
      'data:   "result": {"tools": []}',
      "data: }",
      "",
      "data: [DONE]",
      "",
    ].join("\n");

    const parsed = parseSseJsonRpcPayloads(sse);
    expect(parsed).toEqual([
      { jsonrpc: "2.0", id: 1, result: { ok: true } },
      { jsonrpc: "2.0", id: 2, result: { tools: [] } },
    ]);
  });

  it("negotiates supported MCP protocol versions and falls back to latest", () => {
    expect(negotiateMcpProtocolVersion("2024-11-05")).toBe("2024-11-05");
    expect(negotiateMcpProtocolVersion("2025-06-18")).toBe("2025-06-18");
    expect(negotiateMcpProtocolVersion("2099-01-01")).toBe("2025-11-25");
    expect(negotiateMcpProtocolVersion(undefined)).toBe("2025-11-25");
  });
});
