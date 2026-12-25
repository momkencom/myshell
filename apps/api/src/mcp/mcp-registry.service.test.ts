import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchDirectServiceMock } = vi.hoisted(() => ({ fetchDirectServiceMock: vi.fn() }));
vi.mock("../proxy-transport.js", () => ({ fetchDirectService: fetchDirectServiceMock }));

import { db, users, listDiscoveredMcpTools, listMcpServers, registerMcpServer, setDiscoveredMcpToolPolicy } from "@myshell/database";
import { executeRemoteReadOnlyMcpTool, refreshRemoteMcpServer } from "./mcp-registry.service.js";

const uid = "mcp-api-registry-user";
beforeEach(() => {
  fetchDirectServiceMock.mockReset();
  db.insert(users).values({ uid, email: uid + "@example.test" }).onConflictDoNothing().run();
});

describe("remote MCP discovery service", () => {
  it("initializes a Streamable HTTP server, lists tools and persists discovered schemas", async () => {
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") {
        return { response: new Response(JSON.stringify({
          jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" } },
        }), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "session-test" } }), truncated: false };
      }
      if (rpc.method === "notifications/initialized") {
        return { response: new Response(null, { status: 202 }), truncated: false };
      }
      if (rpc.method === "tools/list") {
        return { response: new Response(JSON.stringify({
          jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "lookup", description: "Look up data", inputSchema: { type: "object", properties: { q: { type: "string" } } } }] },
        }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      }
      throw new Error("unexpected-method");
    });
    const server = registerMcpServer({ userUid: uid, name: "remote-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const result = await refreshRemoteMcpServer(uid, server.id);
    expect(result.discoveredToolsCount).toBe(1);
    expect(listDiscoveredMcpTools(uid, server.id)[0]?.name).toBe("lookup");
    expect(listMcpServers(uid)[0]?.status).toBe("ready");
    expect(fetchDirectServiceMock).toHaveBeenCalledTimes(3);
  });

  it("executes an explicitly enabled read-only tool and persists its execution", async () => {
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      if (rpc.method === "tools/list") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "lookup", inputSchema: { type: "object", properties: { q: { type: "string" } } } }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "tools/call") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: "Bearer ghp_123456789012345678901234567890123456" }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      throw new Error("unexpected-method");
    });
    const server = registerMcpServer({ userUid: uid, name: "call-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    await refreshRemoteMcpServer(uid, server.id);
    const tool = listDiscoveredMcpTools(uid, server.id)[0]!;
    await expect(executeRemoteReadOnlyMcpTool(uid, server.id, tool.id, { query: "hello" })).rejects.toThrow("mcp-tool-not-enabled-for-read-only-execution");
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool.id, enabled: true, risk: "read" });
    const result = await executeRemoteReadOnlyMcpTool(uid, server.id, tool.id, { q: "hello" });
    expect(result.tool).toBe("lookup");
    expect(result.result.content).toBeTruthy();
    expect(JSON.stringify(result.result)).not.toContain("ghp_123456789012345678901234567890123456");
    expect(fetchDirectServiceMock).toHaveBeenCalledTimes(6);
  });

  it("resolves Vault credentials and sends bearer auth on every Streamable HTTP request", async () => {
    const authorizationHeaders: string[] = [];
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string; headers: Record<string, string> }) => {
      authorizationHeaders.push(input.headers.authorization ?? "");
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } }), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "vault-session" } }), truncated: false };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      if (rpc.method === "tools/list") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      throw new Error("unexpected-method");
    });
    const server = registerMcpServer({ userUid: uid, name: "vault-auth-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp", credentialRef: "vault:/mcp/auth" })!;
    const resolver = vi.fn(async (owner: string, ref: string) => owner === uid && ref === "vault:/mcp/auth" ? "test-secret-token" : undefined);
    const result = await refreshRemoteMcpServer(uid, server.id, resolver);
    expect(result.discoveredToolsCount).toBe(0);
    expect(resolver).toHaveBeenCalledWith(uid, "vault:/mcp/auth");
    expect(authorizationHeaders).toEqual(["Bearer test-secret-token", "Bearer test-secret-token", "Bearer test-secret-token"]);
  });

  it("does not send a request when the Vault credential cannot be resolved", async () => {
    const server = registerMcpServer({ userUid: uid, name: "missing-vault-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp", credentialRef: "vault:/mcp/missing" })!;
    await expect(refreshRemoteMcpServer(uid, server.id, async () => undefined)).rejects.toThrow("mcp-credential-not-found");
    expect(fetchDirectServiceMock).not.toHaveBeenCalled();
  });

  it("discovers tools from an SSE MCP server response", async () => {
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") {
        return {
          response: new Response(
            `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } } })}\n\n`,
            { status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "sse-sess-1" } },
          ),
          truncated: false,
        };
      }
      if (rpc.method === "notifications/initialized") {
        return { response: new Response(null, { status: 202 }), truncated: false };
      }
      if (rpc.method === "tools/list") {
        return {
          response: new Response(
            `data: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "sse_lookup", description: "SSE lookup", inputSchema: { type: "object" } }] } })}\n\n`,
            { status: 200, headers: { "content-type": "text/event-stream" } },
          ),
          truncated: false,
        };
      }
      throw new Error("unexpected-method");
    });
    const sse = registerMcpServer({ userUid: uid, name: "sse-test", transport: "sse", endpoint: "https://mcp.example.test/sse" })!;
    const result = await refreshRemoteMcpServer(uid, sse.id);
    expect(result.discoveredToolsCount).toBe(1);
    expect(listDiscoveredMcpTools(uid, sse.id)[0]?.name).toBe("sse_lookup");
  });

  it("fails closed when a credential reference has no resolver", async () => {
    const auth = registerMcpServer({ userUid: uid, name: "auth-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp", credentialRef: "vault:/mcp/auth" })!;
    await expect(refreshRemoteMcpServer(uid, auth.id)).rejects.toThrow("mcp-credential-resolver-unavailable");
    expect(fetchDirectServiceMock).not.toHaveBeenCalled();
  });

  it("marks a provider degraded when the real HTTP call fails", async () => {
    fetchDirectServiceMock.mockRejectedValue(new Error("upstream-dns-resolution-failed"));
    const server = registerMcpServer({ userUid: uid, name: "failed-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    await expect(refreshRemoteMcpServer(uid, server.id)).rejects.toThrow("upstream-dns-resolution-failed");
    expect(listMcpServers(uid).find((item) => item.id === server.id)?.status).toBe("degraded");
  });
});
