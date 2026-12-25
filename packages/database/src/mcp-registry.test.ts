import { beforeEach, describe, expect, it } from "vitest";
import { db, users } from "./index.js";
import {
  listDiscoveredMcpTools,
  listMcpServers,
  recordMcpToolExecution,
  refreshDiscoveredMcpTools,
  registerMcpServer,
  setMcpServerStatus,
} from "./mcp-registry.js";

const uid = "mcp-registry-test-user";
beforeEach(() => {
  db.insert(users).values({ uid, email: uid + "@example.test" }).onConflictDoNothing().run();
});

describe("persistent MCP registry", () => {
  it("registers servers without exposing credential references in list results", () => {
    const server = registerMcpServer({
      userUid: uid, name: "local-tool-server", transport: "streamable-http",
      endpoint: "http://127.0.0.1:3090/mcp", credentialRef: "vault:/mcp/server-token",
    });
    expect(server?.id).toBeTruthy();
    const listed = listMcpServers(uid);
    expect(listed.some((item) => item.id === server?.id)).toBe(true);
    expect(JSON.stringify(listed)).not.toContain("vault:/mcp/server-token");
  });

  it("rejects invalid endpoints and duplicate names", () => {
    expect(() => registerMcpServer({ userUid: uid, name: "bad", transport: "streamable-http", endpoint: "file:///etc/passwd" })).toThrow("invalid-mcp-endpoint");
    registerMcpServer({ userUid: uid, name: "unique-name", transport: "sse", endpoint: "https://mcp.example.test/sse" });
    expect(() => registerMcpServer({ userUid: uid, name: "unique-name", transport: "sse", endpoint: "https://mcp.example.test/sse" })).toThrow();
  });

  it("refreshes discovered tools, preserves schema versions and marks stale tools unavailable", () => {
    const server = registerMcpServer({ userUid: uid, name: "refresh-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const schema = { type: "object", properties: { query: { type: "string" } }, required: ["query"] };
    const first = refreshDiscoveredMcpTools(uid, server.id, [{ name: "search", inputSchema: schema }]);
    expect(first).toHaveLength(1);
    const firstVersion = first[0]?.version;
    const second = refreshDiscoveredMcpTools(uid, server.id, [{ name: "search", inputSchema: { type: "object", properties: { q: { type: "string" } } } }]);
    expect(second[0]?.version).not.toBe(firstVersion);
    expect(second[0]?.status).toBe("available");
    expect(refreshDiscoveredMcpTools(uid, server.id, [])).toHaveLength(1);
    expect(listDiscoveredMcpTools(uid, server.id)[0]?.status).toBe("unavailable");
    expect(setMcpServerStatus(uid, server.id, "disabled")).toBe(true);
  });

  it("rejects duplicate tool names and records tenant-scoped execution history", () => {
    const server = registerMcpServer({ userUid: uid, name: "execution-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    expect(() => refreshDiscoveredMcpTools(uid, server.id, [
      { name: "same", inputSchema: { type: "object" } },
      { name: "same", inputSchema: { type: "object" } },
    ])).toThrow("duplicate-mcp-tool-name");
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "echo", inputSchema: { type: "object" } }]);
    const executionId = recordMcpToolExecution({
      userUid: uid, serverId: server.id, toolId: tool!.id, status: "completed",
      argumentsRedacted: { text: "[redacted]" }, resultRedacted: { ok: true }, durationMs: 10,
    });
    expect(executionId).toBeTruthy();
  });
});
