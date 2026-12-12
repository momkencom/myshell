import { afterEach, describe, expect, it } from "vitest";
import { createMyShellMcpHandler, getMyShellStatus } from "./server.js";

const handlers: Array<ReturnType<typeof createMyShellMcpHandler>> = [];
function createHandler() {
  const handler = createMyShellMcpHandler();
  handlers.push(handler);
  return handler;
}
afterEach(async () => {
  await Promise.all(handlers.splice(0).map((handler) => handler.close()));
});

describe("MyShell MCP foundation", () => {
  it("reports supported platforms without enabling execution", () => {
    const status = getMyShellStatus();
    expect(status.supportedPlatforms).toEqual(["linux", "windows", "darwin"]);
    expect(status.executionEnabled).toBe(false);
    expect(status.defaultDeviceMode).toBe("read-only");
  });

  it("serves an MCP initialize response over the HTTP handler", async () => {
    const handler = createHandler();
    const response = await handler.fetch(new Request("https://myshell.invalid/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2026-07-28",
          capabilities: {},
          clientInfo: { name: "myshell-test", version: "1.0.0" }
        }
      })
    }));
    expect(response.status).toBe(200);
    const raw = await response.text();
    const dataLine = raw.split("\n").find((line) => line.startsWith("data:"));
    const json = dataLine ? dataLine.slice("data:".length).trim() : raw;
    const body = JSON.parse(json) as { result?: { serverInfo?: { name?: string }; capabilities?: { tools?: unknown } } };
    expect(body.result?.serverInfo?.name).toBe("myshell");
    expect(body.result?.capabilities?.tools).toBeDefined();
  });

  it("rejects malformed JSON-RPC without executing a tool", async () => {
    const handler = createHandler();
    const response = await handler.fetch(new Request("https://myshell.invalid/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: "{not-json"
    }));
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it("publishes only the two read-only foundation tools", async () => {
    const handler = createHandler();
    const response = await handler.fetch(new Request("https://myshell.invalid/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
    }));
    expect(response.status).toBe(200);
    const raw = await response.text();
    const dataLine = raw.split("\n").find((line) => line.startsWith("data:"));
    const body = JSON.parse(dataLine ? dataLine.slice(5).trim() : raw) as { result?: { tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> } };
    const tools = body.result?.tools ?? [];
    expect(tools.map((tool) => tool.name).sort()).toEqual(["myshell_status", "security_policy_preview"]);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
  });
});
