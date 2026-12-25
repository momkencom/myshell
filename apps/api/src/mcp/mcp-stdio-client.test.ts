import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runStdioMcpSession } from "./mcp-stdio-client.js";

const MOCK_MCP_SERVER_SCRIPT = [
  'const rl = require("node:readline").createInterface({ input: process.stdin });',
  'rl.on("line", (line) => {',
  '  if (!line.trim()) return;',
  '  const msg = JSON.parse(line);',
  '  if (msg.method === "initialize") {',
  '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "mock-stdio", version: "1.0.0" } } }) + "\\n");',
  '  } else if (msg.method === "tools/list") {',
  '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo_ping", description: "Ping", inputSchema: { type: "object", properties: { value: { type: "string" } } } }] } }) + "\\n");',
  '  } else if (msg.method === "tools/call") {',
  '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong:" + (msg.params?.arguments?.value ?? "") }] } }) + "\\n");',
  '  }',
  '});',
].join("\n");

describe("runStdioMcpSession", () => {
  let tmpDir = "";
  let serverScript = "";

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-stdio-test-"));
    serverScript = path.join(tmpDir, "mock-mcp.cjs");
    fs.writeFileSync(serverScript, MOCK_MCP_SERVER_SCRIPT, "utf8");
  });

  afterAll(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("completes initialize, tools/list, and tools/call over stdio child process", async () => {
    const result = await runStdioMcpSession(
      {
        command: "node",
        args: [serverScript],
      },
      [
        { method: "tools/list" },
        { method: "tools/call", params: { name: "echo_ping", arguments: { value: "ok" } } },
      ],
      { timeoutMs: 10_000 },
    );

    expect(result.protocolVersion).toBe("2025-11-25");
    expect(result.responses).toHaveLength(2);
    expect(result.responses[0]?.result).toEqual({
      tools: [{ name: "echo_ping", description: "Ping", inputSchema: { type: "object", properties: { value: { type: "string" } } } }],
    });
    expect(result.responses[1]?.result).toEqual({
      content: [{ type: "text", text: "pong:ok" }],
    });
  });

  it("rejects non-allowlisted executables before spawning", async () => {
    await expect(
      runStdioMcpSession({ command: "sh", args: ["-c", "echo bad"] }, [{ method: "tools/list" }]),
    ).rejects.toThrow();
  });

  it("enforces timeout and terminates unresponsive stdio child process", async () => {
    await expect(
      runStdioMcpSession(
        { command: "node", args: ["-e", "setInterval(() => {}, 1000)"] },
        [{ method: "tools/list" }],
        { timeoutMs: 1000 },
      ),
    ).rejects.toThrow(/timeout/i);
  });
});
