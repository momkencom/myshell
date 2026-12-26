import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchDirectServiceMock, openDirectServiceStreamMock } = vi.hoisted(() => ({
  fetchDirectServiceMock: vi.fn(), openDirectServiceStreamMock: vi.fn(),
}));
vi.mock("../proxy-transport.js", () => ({
  fetchDirectService: fetchDirectServiceMock, openDirectServiceStream: openDirectServiceStreamMock,
}));

import { db, users, devices, approvalGrants, listDiscoveredMcpTools, listMcpServers, listMcpToolExecutions, recordMcpToolExecution, refreshDiscoveredMcpTools, registerMcpServer, setDiscoveredMcpToolPolicy, setMcpServerStatus } from "@myshell/database";
import { cancelRemoteMcpExecution, executeRemoteMcpTool, executeApprovedRemoteMcpTool, executeRemoteReadOnlyMcpTool, recoverInterruptedRemoteMcpExecutions, refreshRemoteMcpServer } from "./mcp-registry.service.js";

const uid = "mcp-api-registry-user";
beforeEach(() => {
  fetchDirectServiceMock.mockReset();
  openDirectServiceStreamMock.mockReset();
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
    expect(result.result?.content).toBeTruthy();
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
    const sse = registerMcpServer({ userUid: uid, name: "sse-response-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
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

  it("holds remote write calls for owner approval and executes only the approved payload", async () => {
    const deviceId = "remote-mcp-approval-device";
    db.insert(devices).values({
      id: deviceId, userUid: uid, name: "Approval Device", hostname: "approval.example.test",
      platform: "linux", status: "online", agentVersion: "1.0.0", region: "test",
      lastHeartbeatAt: new Date().toISOString(), enrolledAt: new Date().toISOString(),
      policyMode: "restricted", shellEnabled: false, allowedPaths: ["/app"],
      blockedCommands: [], requireApprovalFor: ["write", "destructive"],
    }).onConflictDoNothing().run();

    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      if (rpc.method === "tools/list") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "update_record", inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"] } }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "tools/call") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: "updated" }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      throw new Error("unexpected-method");
    });

    const server = registerMcpServer({ userUid: uid, name: "write-approval-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp", deviceId })!;
    await refreshRemoteMcpServer(uid, server.id);
    const tool = listDiscoveredMcpTools(uid, server.id)[0]!;
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool.id, enabled: true, risk: "write" });

    const createApproval = vi.fn(async (_owner: string, input: { deviceId: string; toolName: string; risk?: string; requestedBy: string; reason?: string; payload?: { source: "remote_mcp"; remoteMcpServerId: string; remoteMcpToolId: string; remoteMcpToolVersion: string; remoteMcpArguments: Record<string, unknown> } }) => ({
      id: "apr-remote-mcp-1", createdAt: new Date().toISOString(), deviceId: input.deviceId,
      deviceName: "Approval Device", toolName: input.toolName, risk: "write" as const,
      requestedBy: input.requestedBy, status: "pending" as const, reason: input.reason ?? "approval-required",
      payload: input.payload!,
    }));
    const approvalResult = await executeRemoteMcpTool(uid, server.id, tool.id, { value: "safe update" }, undefined, {
      approvalStore: { createManualApprovalRequest: createApproval },
      approvalBaseUrl: "https://shell.example.test",
      requestedBy: "test-client",
    });
    expect(approvalResult.requiresApproval).toBe(true);
    expect(approvalResult.approvalId).toBe("apr-remote-mcp-1");
    expect(approvalResult.approvalUrl).toContain("/audit?approval=apr-remote-mcp-1");
    expect(createApproval).toHaveBeenCalledOnce();
    expect(fetchDirectServiceMock.mock.calls.filter((call) => JSON.parse((call[1] as { body: string }).body).method === "tools/call")).toHaveLength(0);

    await expect(executeApprovedRemoteMcpTool(uid, server.id, tool.id, "stale-version", "write", { value: "safe update" }))
      .rejects.toThrow("mcp-tool-version-changed-after-approval");
    await expect(executeApprovedRemoteMcpTool(uid, server.id, tool.id, tool.version, "destructive", { value: "safe update" }))
      .rejects.toThrow("mcp-tool-risk-changed-after-approval");
    expect(fetchDirectServiceMock.mock.calls.filter((call) => JSON.parse((call[1] as { body: string }).body).method === "tools/call")).toHaveLength(0);
    const executed = await executeApprovedRemoteMcpTool(uid, server.id, tool.id, tool.version, "write", { value: "safe update" });
    expect(executed.tool).toBe("update_record");
    expect(fetchDirectServiceMock.mock.calls.filter((call) => JSON.parse((call[1] as { body: string }).body).method === "tools/call")).toHaveLength(1);

    const now = new Date();
    db.insert(approvalGrants).values({
      id: "agr-remote-mcp-exact", userUid: uid, deviceId, deviceName: "Approval Device",
      toolName: `remote_mcp.${server.id}.${tool.id}.v${tool.version}`, risk: "write",
      duration: "for_1h", grantedBy: "workspace-owner", createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(), revokedAt: null, status: "active",
    }).run();
    const grantedExecution = await executeRemoteMcpTool(uid, server.id, tool.id, { value: "second safe update" });
    expect(grantedExecution.executionId).toBeTruthy();
    expect(fetchDirectServiceMock.mock.calls.filter((call) => JSON.parse((call[1] as { body: string }).body).method === "tools/call")).toHaveLength(2);
  });

  it("discovers and executes tools over the legacy SSE transport", async () => {
    openDirectServiceStreamMock.mockImplementation(async (_url: string, input: { onChunk: (chunk: Buffer) => void }) => {
      input.onChunk(Buffer.from("event: endpoint\ndata: /messages\n\n"));
      return { status: 200, headers: new Headers({ "content-type": "text/event-stream" }), close: vi.fn() };
    });
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      const result = rpc.method === "initialize"
        ? { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "sse-test", version: "1" } }
        : rpc.method === "tools/list"
          ? { tools: [{ name: "lookup_sse", description: "SSE lookup", inputSchema: { type: "object", properties: { q: { type: "string" } } } }] }
          : { content: [{ type: "text", text: "sse-result" }] };
      const response = new Response(null, { status: 202 });
      const streamInput = openDirectServiceStreamMock.mock.calls.at(-1)?.[1] as { onChunk: (chunk: Buffer) => void };
      streamInput.onChunk(Buffer.from(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result })}\n\n`));
      return { response, truncated: false };
    });
    const server = registerMcpServer({ userUid: uid, name: "sse-execution-test-" + Date.now(), transport: "sse", endpoint: "https://mcp.example.test/sse" })!;
    const discovered = await refreshRemoteMcpServer(uid, server.id);
    expect(discovered.discoveredToolsCount).toBe(1);
    const tool = listDiscoveredMcpTools(uid, server.id)[0]!;
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool.id, enabled: true, risk: "read" });
    const executed = await executeRemoteMcpTool(uid, server.id, tool.id, { q: "hello" });
    expect(executed.result?.content).toMatchObject([{ text: "sse-result" }]);
    expect(openDirectServiceStreamMock).toHaveBeenCalledTimes(2);
  });

  it("rejects an SSE endpoint that does not return an event stream", async () => {
    const close = vi.fn();
    openDirectServiceStreamMock.mockResolvedValue({
      status: 200, headers: new Headers({ "content-type": "text/plain" }), close,
    });
    const server = registerMcpServer({ userUid: uid, name: "sse-invalid-mime-" + Date.now(), transport: "sse", endpoint: "https://mcp.example.test/sse" })!;
    await expect(refreshRemoteMcpServer(uid, server.id)).rejects.toThrow("mcp-sse-event-stream-required");
    expect(close).toHaveBeenCalledOnce();
  });

  it("rejects an SSE message endpoint on a different origin", async () => {
    const close = vi.fn();
    openDirectServiceStreamMock.mockImplementation(async (_url: string, input: { onChunk: (chunk: Buffer) => void }) => {
      input.onChunk(Buffer.from("event: endpoint\ndata: https://attacker.example/messages\n\n"));
      return { status: 200, headers: new Headers({ "content-type": "text/event-stream" }), close };
    });
    const server = registerMcpServer({ userUid: uid, name: "sse-cross-origin-" + Date.now(), transport: "sse", endpoint: "https://mcp.example.test/sse" })!;
    await expect(refreshRemoteMcpServer(uid, server.id)).rejects.toThrow("mcp-sse-message-endpoint-origin-invalid");
    expect(close).toHaveBeenCalledOnce();
    expect(fetchDirectServiceMock).not.toHaveBeenCalled();
  });

  it("fails closed when a queued write no longer has its approval grant", async () => {
    const deviceId = "revoked-grant-device";
    db.insert(devices).values({
      id: deviceId, userUid: uid, name: "Revocation Device", hostname: "revocation.example.test",
      platform: "linux", status: "online", agentVersion: "1.0.0", region: "test",
      lastHeartbeatAt: new Date().toISOString(), enrolledAt: new Date().toISOString(),
      policyMode: "restricted", shellEnabled: false, allowedPaths: ["/app"],
      blockedCommands: [], requireApprovalFor: ["write", "destructive"],
    }).onConflictDoNothing().run();
    const server = registerMcpServer({ userUid: uid, name: "revoked-grant-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp", deviceId })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "update", inputSchema: { type: "object" } }]);
    setMcpServerStatus(uid, server.id, "ready", "2025-11-25");
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool!.id, enabled: true, risk: "write" });
    await expect(executeRemoteMcpTool(uid, server.id, tool!.id, {}, undefined, { requireExistingApprovalGrant: true }))
      .rejects.toThrow("mcp-tool-approval-grant-revoked");
    expect(fetchDirectServiceMock).not.toHaveBeenCalled();
  });

  it("queues asynchronous executions and persists their terminal status", async () => {
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      if (rpc.method === "tools/list") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "lookup", inputSchema: { type: "object", properties: { q: { type: "string" } } } }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "tools/call") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: "async-result" }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      throw new Error("unexpected-method");
    });
    const server = registerMcpServer({ userUid: uid, name: "async-call-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    await refreshRemoteMcpServer(uid, server.id);
    const tool = listDiscoveredMcpTools(uid, server.id)[0]!;
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool.id, enabled: true, risk: "read" });
    const queued = await executeRemoteMcpTool(uid, server.id, tool.id, { q: "hello" }, undefined, { asynchronous: true });
    expect(queued).toMatchObject({ status: "queued", tool: "lookup" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const execution = listMcpToolExecutions(uid, server.id).find((item) => item.id === queued.executionId);
    expect(execution?.status).toBe("completed");
    expect(execution?.resultRedacted).toMatchObject({ content: [{ text: "async-result" }] });
  });

  it("marks queued and running executions failed after process restart without replay", () => {
    const server = registerMcpServer({ userUid: uid, name: "async-recovery-test-" + Date.now(), transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools(uid, server.id, [{ name: "lookup", inputSchema: { type: "object" } }]);
    const queuedId = recordMcpToolExecution({ userUid: uid, serverId: server.id, toolId: tool!.id, status: "queued", argumentsRedacted: { query: "[redacted]" } });
    const runningId = recordMcpToolExecution({ userUid: uid, serverId: server.id, toolId: tool!.id, status: "running", argumentsRedacted: { query: "[redacted]" } });
    expect(recoverInterruptedRemoteMcpExecutions()).toBeGreaterThanOrEqual(2);
    const executions = listMcpToolExecutions(uid, server.id);
    expect(executions.find((item) => item.id === queuedId)).toMatchObject({ status: "failed", errorCode: "mcp-worker-restarted" });
    expect(executions.find((item) => item.id === runningId)).toMatchObject({ status: "failed", errorCode: "mcp-worker-restarted" });
    expect(fetchDirectServiceMock).not.toHaveBeenCalled();
  });

  it("cancels an asynchronous execution and persists cancellation", async () => {
    fetchDirectServiceMock.mockImplementation(async (_url: string, input: { body: string; signal: AbortSignal }) => {
      const rpc = JSON.parse(input.body) as { method: string; id?: number };
      if (rpc.method === "initialize") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "notifications/initialized") return { response: new Response(null, { status: 202 }), truncated: false };
      if (rpc.method === "tools/list") return { response: new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [{ name: "lookup", inputSchema: { type: "object", properties: { q: { type: "string" } } } }] } }), { status: 200, headers: { "content-type": "application/json" } }), truncated: false };
      if (rpc.method === "tools/call") return await new Promise((resolve, reject) => {
        if (input.signal.aborted) return reject(new Error("upstream-request-aborted"));
        input.signal.addEventListener("abort", () => reject(new Error("upstream-request-aborted")), { once: true });
      });
      throw new Error("unexpected-method");
    });
    const server = registerMcpServer({ userUid: uid, name: "async-cancel-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    await refreshRemoteMcpServer(uid, server.id);
    const tool = listDiscoveredMcpTools(uid, server.id)[0]!;
    setDiscoveredMcpToolPolicy({ userUid: uid, serverId: server.id, toolId: tool.id, enabled: true, risk: "read" });
    const queued = await executeRemoteMcpTool(uid, server.id, tool.id, { q: "hello" }, undefined, { asynchronous: true });
    if (!queued.executionId) throw new Error("async-execution-id-missing");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const cancelled = cancelRemoteMcpExecution(uid, server.id, queued.executionId);
    expect(cancelled).toMatchObject({ cancelled: true, status: "cancelled" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(listMcpToolExecutions(uid, server.id).find((item) => item.id === queued.executionId)?.status).toBe("cancelled");
  });

});
