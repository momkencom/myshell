import { beforeEach, describe, expect, it } from "vitest";
import { db, users } from "./index.js";
import {
  listDiscoveredMcpTools,
  listMcpServers,
  listMcpToolExecutions,
  listEnabledRemoteReadOnlyMcpTools,
  listEnabledRemoteWriteMcpTools,
  getDiscoveredMcpToolForExecution,
  setDiscoveredMcpToolPolicy,
  recordMcpToolExecution,
  startMcpToolExecution,
  transitionMcpToolExecution,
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

  it("denies discovered tools by default and enables explicitly classified risk levels", () => {
    const server = registerMcpServer({ userUid: uid, name: "remote-write-policy-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "lookup", inputSchema: { type: "object" } }]);
    expect(tool?.enabled).toBe(false);
    expect(tool?.risk).toBe("unknown");
    const writeEnabled = setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "write" });
    expect(writeEnabled?.enabled).toBe(true);
    expect(writeEnabled?.risk).toBe("write");
    const enabled = setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "read" });
    expect(enabled?.enabled).toBe(true);
    expect(enabled?.risk).toBe("read");
    expect(getDiscoveredMcpToolForExecution(uid, server.id, tool!.id)?.tool.enabled).toBe(true);
    const refreshed = refreshDiscoveredMcpTools(uid, server.id, [{ name: "lookup", inputSchema: { type: "object" } }]);
    expect(refreshed[0]?.enabled).toBe(true);
    expect(refreshed[0]?.risk).toBe("read");
  });

  it("lists only enabled read-only tools from ready servers", () => {
    const server = registerMcpServer({ userUid: uid, name: "listed-enabled-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "readable", inputSchema: { type: "object" } }]);
    expect(listEnabledRemoteReadOnlyMcpTools(uid).some((entry) => entry.tool.id === tool!.id)).toBe(false);
    setMcpServerStatus(uid, server.id, "ready", "2025-11-25");
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "read" });
    expect(listEnabledRemoteReadOnlyMcpTools(uid).some((entry) => entry.tool.id === tool!.id)).toBe(true);
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: false, risk: "read" });
    expect(listEnabledRemoteReadOnlyMcpTools(uid).some((entry) => entry.tool.id === tool!.id)).toBe(false);
  });

  it("updates the same execution record from running to completed", () => {
    const server = registerMcpServer({ userUid: uid, name: "execution-upsert-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "read", inputSchema: { type: "object" } }]);
    const executionId = recordMcpToolExecution({ userUid: uid, serverId: server.id, toolId: tool!.id, status: "running", argumentsRedacted: {} });
    recordMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id, toolId: tool!.id, status: "completed", argumentsRedacted: {}, resultRedacted: { ok: true }, durationMs: 2, completedAt: new Date().toISOString() });
    const rows = listMcpToolExecutions(uid, server.id);
    expect(rows.filter((row) => row.id === executionId)).toHaveLength(1);
    expect(rows.find((row) => row.id === executionId)?.status).toBe("completed");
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

  it("lists enabled remote write tools only after explicit write risk classification", () => {
    const server = registerMcpServer({ userUid: uid, name: "policy-server", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "lookup", inputSchema: { type: "object" } }]);
    expect(tool?.enabled).toBe(false);
    expect(tool?.risk).toBe("unknown");
    const writeEnabled = setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "write" });
    expect(writeEnabled?.enabled).toBe(true);
    expect(writeEnabled?.risk).toBe("write");
    setMcpServerStatus(uid, server.id, "ready", "2025-11-25");
    expect(listEnabledRemoteWriteMcpTools(uid).some((entry) => entry.tool.id === tool!.id)).toBe(true);
    const enabled = setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "read" });
    expect(enabled?.enabled).toBe(true);
    expect(enabled?.risk).toBe("read");
    expect(getDiscoveredMcpToolForExecution(uid, server.id, tool!.id)?.tool.enabled).toBe(true);
    const refreshed = refreshDiscoveredMcpTools(uid, server.id, [{ name: "lookup", inputSchema: { type: "object" } }]);
    expect(refreshed[0]?.enabled).toBe(true);
    expect(refreshed[0]?.risk).toBe("read");
  });

  it("prevents late callbacks from overwriting terminal execution states", () => {
    const server = registerMcpServer({ userUid: uid, name: "execution-terminal-guard-" + Date.now(), transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "read", inputSchema: { type: "object" } }]);
    const executionId = recordMcpToolExecution({ userUid: uid, serverId: server.id, toolId: tool!.id, status: "queued", argumentsRedacted: {} });
    expect(startMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id })).toBe(true);
    expect(startMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id })).toBe(false);
    expect(transitionMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id, status: "cancelled", argumentsRedacted: {}, errorCode: "mcp-execution-cancelled" })).toBe(true);
    expect(startMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id })).toBe(false);
    expect(transitionMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id, status: "completed", argumentsRedacted: {}, resultRedacted: { ok: true } })).toBe(false);
    recordMcpToolExecution({ id: executionId, userUid: uid, serverId: server.id, toolId: tool!.id, status: "completed", argumentsRedacted: {}, resultRedacted: { late: true } });
    expect(listMcpToolExecutions(uid, server.id).find((row) => row.id === executionId)).toMatchObject({ status: "cancelled", resultRedacted: null });
  });
});
