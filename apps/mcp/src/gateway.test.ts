import { describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import type {
  McpClientTokenRecord,
  McpGatewayLogRecord,
  McpGatewayRecord,
} from "@myshell/contracts";
import { createMcpHttpHandler, type McpGatewayBackend } from "./index.js";

function invokeHandler(
  handler: (req: Request, res: Response) => Promise<void>,
  input: {
    method: "GET" | "POST";
    slug?: string;
    authorization?: string;
    origin?: string;
    host?: string;
    body?: unknown;
  },
) {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let jsonBody: unknown = undefined;

  const req = {
    method: input.method,
    protocol: "https",
    params: input.slug ? { slug: input.slug } : {},
    headers: {
      host: input.host ?? "myshell.local",
      "user-agent": "vitest-mcp-client",
      ...(input.authorization ? { authorization: input.authorization } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
    },
    body: input.body ?? {},
  } as unknown as Request;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      jsonBody = payload;
      return this;
    },
  } as unknown as Response;

  return handler(req, res).then(() => ({ statusCode, headers, jsonBody }));
}

function createHarness() {
  const logs: McpGatewayLogRecord[] = [];
  const approvals: Array<{ toolName: string; risk: string }> = [];
  const invocations: Array<{ serviceId: string; mcpToolName: string }> = [];

  const token: McpClientTokenRecord = {
    id: "tok-1",
    name: "Claude Desktop",
    prefix: "msh_tok_test",
    scopes: ["devices:read", "services:read", "services:invoke"],
    createdAt: "2026-12-18T00:00:00.000Z",
    status: "active",
  };

  let gateway: McpGatewayRecord = {
    id: "gw-1",
    slug: "ops",
    name: "Engineering Ops",
    description: "Scoped gateway",
    enabled: true,
    authMode: "oauth-or-bearer",
    defaultDecision: "allow",
    maxRisk: "write",
    requireApprovalFor: ["destructive", "privileged"],
    rateLimitPerMin: 60,
    allowedTokenIds: [],
    includeBuiltInGroups: ["devices"],
    includeAppIds: [],
    servers: [
      {
        id: "srv-bind-1",
        gatewayId: "gw-1",
        serviceId: "svc-gh",
        serviceName: "GitHub Upstream MCP",
        serviceKind: "mcp",
        serviceTransport: "direct-http",
        serviceEndpointUrl: "https://mcp.example.com/mcp",
        serviceStatus: "healthy",
        aiEnabled: true,
        toolPrefix: "github",
        enabled: true,
        discoveredTools: [
          { name: "list_issues", description: "List repository issues", risk: "read" },
          { name: "create_issue", description: "Create repository issue", risk: "write" },
          { name: "delete_repo", description: "Delete repository", risk: "destructive" },
          { name: "secret_scan", description: "Blocked scan", risk: "read" },
        ],
        allowedTools: [],
        blockedTools: ["secret_scan"],
        requireApprovalTools: ["create_issue"],
        maxRisk: "write",
        createdAt: "2026-12-18T00:00:00.000Z",
        updatedAt: "2026-12-18T00:00:00.000Z",
      },
    ],
    totalCalls: 0,
    deniedCalls: 0,
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
  };

  const backend: McpGatewayBackend = {
    async verifyMcpToken(rawToken) {
      if (rawToken === "valid-secret-token") {
        return { token, userUid: "user-1" };
      }
      return undefined;
    },
    async getMcpGatewayBySlug(_userUid, slug) {
      return slug === gateway.slug ? gateway : undefined;
    },
    async countRecentGatewayCalls() {
      return logs.length;
    },
    async appendMcpGatewayLog(_userUid, entry) {
      const full: McpGatewayLogRecord = {
        ...entry,
        id: `gwl-${logs.length + 1}`,
        createdAt: new Date().toISOString(),
      };
      logs.push(full);
      return full;
    },
    async invokeGatewayUpstreamMcpTool(_userUid, serviceId, mcpToolName) {
      invocations.push({ serviceId, mcpToolName });
      return {
        allowed: true,
        reason: "permitted",
        httpStatus: 200,
        output: `Upstream result for ${mcpToolName} with secret=ghp_1234567890abcdef1234`,
        isError: false,
        redactedCount: 0,
      };
    },
    async queueGatewayApprovalRequest(_userUid, input) {
      approvals.push({ toolName: input.toolName, risk: input.risk });
      return {
        id: "apr-1",
        createdAt: new Date().toISOString(),
        deviceId: input.deviceId,
        deviceName: input.deviceName,
        toolName: input.toolName,
        risk: input.risk,
        requestedBy: input.requestedBy,
        status: "pending",
        reason: input.reason,
      };
    },
    async listDevices() {
      return [
        {
          id: "dev-1",
          name: "prod-node-01",
          hostname: "prod-node-01.internal",
          platform: "linux",
          status: "online",
          agentVersion: "0.4.0",
          region: "us-east",
          lastHeartbeatAt: new Date().toISOString(),
          enrolledAt: new Date().toISOString(),
          activeSessionsCount: 1,
          policy: {
            mode: "read-only",
            shellEnabled: false,
            allowedPaths: ["/var/log"],
            blockedCommands: ["rm"],
            requireApprovalFor: ["destructive", "privileged"],
          },
          policyMode: "read-only",
          shellEnabled: false,
        },
      ];
    },
    async listJobs() {
      return [];
    },
    async getJob() {
      return undefined;
    },
    async listMcpToolGroups() {
      return [
        {
          id: "devices",
          name: "devices",
          status: "enabled",
          risk: "read",
          toolsCount: 1,
          requiresApproval: false,
        },
        {
          id: "files",
          name: "files",
          status: "enabled",
          risk: "read",
          toolsCount: 5,
          requiresApproval: false,
        },
      ];
    },
    async listServiceConnections() {
      return [];
    },
    async invokeServiceConnection() {
      return { allowed: false, reason: "not-implemented", redactedCount: 0 };
    },
    async listAppAccounts() {
      return [];
    },
    listAppActions() {
      return [];
    },
    async runAppAction() {
      return { ok: false, allowed: false, reason: "not-implemented", redactedCount: 0 };
    },
    async listAiReadableEnvVariables() {
      return [];
    },
    async evaluateOperation() {
      return { decision: { allowed: true, reason: "permitted" } };
    },
    async dispatchMcpToolCall() {
      return {
        allowed: true,
        reason: "permitted",
        redactedCount: 0,
        lifecycleState: "completed",
      };
    },
  };

  return {
    handler: createMcpHttpHandler(backend),
    logs,
    approvals,
    invocations,
    setGatewayEnabled(enabled: boolean) {
      gateway = { ...gateway, enabled };
    },
  };
}

describe("MCP Gateway HTTP runtime handler", () => {
  it("rejects cross-origin requests that could enable DNS rebinding", async () => {
    const { handler } = createHarness();
    const res = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      host: "myshell.local",
      origin: "https://attacker.example",
      authorization: "Bearer valid-secret-token",
      body: { jsonrpc: "2.0", id: 1, method: "ping", params: {} },
    });
    expect(res.statusCode).toBe(403);
    expect(res.jsonBody).toMatchObject({ error: { message: "Forbidden: untrusted MCP Origin" } });
  });

  it("accepts same-origin MCP requests", async () => {
    const { handler } = createHarness();
    const res = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      host: "myshell.local",
      origin: "https://myshell.local",
      authorization: "Bearer valid-secret-token",
      body: { jsonrpc: "2.0", id: 1, method: "ping", params: {} },
    });
    expect(res.statusCode).toBe(200);
    expect(res.jsonBody).toMatchObject({ result: {} });
  });

  it("rejects standalone GET streams for the stateless Streamable HTTP endpoint", async () => {
    const { handler } = createHarness();
    const res = await invokeHandler(handler, {
      method: "GET",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe("POST");
  });

  it("returns 401 with slug-scoped OAuth metadata challenge when unauthenticated", async () => {
    const { handler } = createHarness();
    const res = await invokeHandler(handler, { method: "POST", slug: "ops" });
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toContain(
      "/.well-known/oauth-protected-resource/mcp/gw/ops",
    );
  });

  it("returns 404 for unknown virtual gateway slug", async () => {
    const { handler } = createHarness();
    const res = await invokeHandler(handler, {
      method: "POST",
      slug: "missing-gw",
      authorization: "Bearer valid-secret-token",
      body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    expect(res.statusCode).toBe(404);
  });

  it("filters tools/list to gateway scope and federated upstream allowed tools, then logs", async () => {
    const { handler, logs } = createHarness();
    const res = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    });
    expect(res.statusCode).toBe(200);
    const tools = (res.jsonBody as { result: { tools: Array<{ name: string }> } }).result.tools.map(
      (t) => t.name,
    );

    // Built-in scoped to "devices" group (files & processes excluded)
    expect(tools).toContain("devices_list");
    expect(tools).not.toContain("files_read");
    expect(tools).not.toContain("process_start");
    const advertised = (res.jsonBody as { result: { tools: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> } }).result.tools;
    for (const tool of advertised) {
      expect(tool.inputSchema?.properties ?? {}).not.toHaveProperty("approvalGranted");
    }

    // Federated upstream tools allowed: list_issues & create_issue; blocked/exceeds-risk excluded
    expect(tools).toContain("github__list_issues");
    expect(tools).toContain("github__create_issue");
    expect(tools).not.toContain("github__secret_scan");
    expect(tools).not.toContain("github__delete_repo");

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      gatewaySlug: "ops",
      rpcMethod: "tools/list",
      decision: "permitted",
      status: "success",
    });
  });

  it("routes permitted federated tool call, redacts upstream secrets, and writes audit log", async () => {
    const { handler, logs, invocations } = createHarness();
    const res = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "github__list_issues", arguments: { repo: "myshell" } },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(invocations).toEqual([{ serviceId: "svc-gh", mcpToolName: "list_issues" }]);

    const text = (res.jsonBody as { result: { content: Array<{ text: string }> } }).result.content[0]!
      .text;
    expect(text).toContain("Upstream result for list_issues");
    expect(text).not.toContain("ghp_1234567890abcdef1234");
    expect(logs[0]).toMatchObject({
      toolName: "github__list_issues",
      originalToolName: "list_issues",
      upstreamType: "mcp-server",
      decision: "permitted",
      status: "success",
    });
  });

  it("blocks policy-denied and queues approval-required federated tool calls in unified audit trail", async () => {
    const { handler, logs, approvals, invocations, setGatewayEnabled } = createHarness();

    // Blocked tool -> JSON-RPC isError + meta.decision = denied
    const blockedRes = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "github__secret_scan", arguments: {} },
      },
    });
    expect(blockedRes.statusCode).toBe(200);
    expect(
      (blockedRes.jsonBody as { result: { isError: boolean; meta: { decision: string; reason: string } } })
        .result,
    ).toMatchObject({
      isError: true,
      meta: { decision: "denied", reason: "tool-explicitly-blocked" },
    });
    expect(invocations).toHaveLength(0);

    // Per-tool approval gate -> approval-required + queued approval
    const approvalRes = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "github__create_issue", arguments: { title: "hello", approvalGranted: true } },
      },
    });
    expect(approvalRes.statusCode).toBe(200);
    expect(
      (approvalRes.jsonBody as { result: { isError: boolean; meta: { decision: string; approvalId: string } } })
        .result,
    ).toMatchObject({
      isError: true,
      meta: { decision: "approval-required", approvalId: "apr-1" },
    });
    expect(approvals).toEqual([{ toolName: "github__create_issue", risk: "write" }]);
    expect(invocations).toHaveLength(0);

    // Gateway kill-switch -> gateway-disabled
    setGatewayEnabled(false);
    const killRes = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "devices_list", arguments: {} },
      },
    });
    expect(killRes.statusCode).toBe(200);
    expect(
      (killRes.jsonBody as { result: { isError: boolean; meta: { decision: string; reason: string } } })
        .result,
    ).toMatchObject({
      isError: true,
      meta: { decision: "denied", reason: "gateway-disabled" },
    });

    expect(logs.map((l) => [l.toolName, l.decision, l.policyReason])).toEqual([
      ["github__secret_scan", "denied", "tool-explicitly-blocked"],
      ["github__create_issue", "approval-required", "approval-required"],
      ["devices_list", "denied", "gateway-disabled"],
    ]);
  });

  it("exposes and executes @myshell/mcp-toolkit tools on default /mcp and enforces gateway group filter", async () => {
    const defaultHandler = createMcpHttpHandler({
      async verifyMcpToken(rawToken) {
        if (rawToken !== "valid-secret-token") return undefined;
        return {
          userUid: "user-1",
          token: {
            id: "tok-tk",
            name: "Toolkit Client",
            prefix: "msh_tok_tk",
            scopes: ["toolkit:read"],
            createdAt: "2026-12-18T00:00:00.000Z",
            status: "active",
          },
        };
      },
      async listDevices() { return []; },
      async listJobs() { return []; },
      async getJob() { return undefined; },
      async listMcpToolGroups() { return []; },
      async listServiceConnections() { return []; },
      async invokeServiceConnection() {
        return { allowed: false, reason: "unused", redactedCount: 0 };
      },
      async listAppAccounts() { return []; },
      listAppActions() { return []; },
      async runAppAction() {
        return { ok: false, allowed: false, reason: "unused", redactedCount: 0 };
      },
      async listAiReadableEnvVariables() { return []; },
      async evaluateOperation() { return undefined; },
      async dispatchMcpToolCall() {
        return { allowed: false, reason: "unused", redactedCount: 0, lifecycleState: "denied" };
      },
    });

    const listRes = await invokeHandler(defaultHandler, {
      method: "POST",
      authorization: "Bearer valid-secret-token",
      body: { jsonrpc: "2.0", id: 10, method: "tools/list", params: {} },
    });
    expect(listRes.statusCode).toBe(200);
    const toolNames = (
      (listRes.jsonBody as { result: { tools: Array<{ name: string }> } }).result.tools
    ).map((t) => t.name);
    expect(toolNames).toContain("util_hash_digest");
    expect(toolNames).toContain("ops_cron_explain");
    expect(toolNames).toContain("net_tls_inspect");

    const callRes = await invokeHandler(defaultHandler, {
      method: "POST",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "util_hash_digest", arguments: { text: "myshell" } },
      },
    });
    expect(callRes.statusCode).toBe(200);
    const payload = callRes.jsonBody as {
      result: { isError: boolean; content: Array<{ text: string }>; meta: { source: string } };
    };
    expect(payload.result.isError).toBe(false);
    expect(payload.result.meta.source).toBe("myshell-mcp-toolkit");
    expect(JSON.parse(payload.result.content[0]!.text).algorithm).toBe("sha256");

    // On scoped gateway 'ops' (includeBuiltInGroups: ['devices']), toolkit group is denied
    const { handler } = createHarness();
    const deniedRes = await invokeHandler(handler, {
      method: "POST",
      slug: "ops",
      authorization: "Bearer valid-secret-token",
      body: {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "util_hash_digest", arguments: { text: "myshell" } },
      },
    });
    expect(deniedRes.statusCode).toBe(200);
    expect(
      (deniedRes.jsonBody as { result: { isError: boolean; meta: { decision: string } } }).result,
    ).toMatchObject({
      isError: true,
      meta: { decision: "denied" },
    });
  });
});


