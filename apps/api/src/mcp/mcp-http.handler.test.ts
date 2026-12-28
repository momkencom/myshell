import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { db, users, registerMcpServer, refreshDiscoveredMcpTools, setMcpServerStatus, setDiscoveredMcpToolPolicy } from "@myshell/database";
import type { MyShellStore } from "../store/myshell.store.js";
import { createMcpHttpHandler, MCP_SUPPORTED_SCOPES } from "./mcp-http.handler.js";
import { setMcpReadOnlyMode } from "@myshell/security";

type TestDevice = NonNullable<Awaited<ReturnType<MyShellStore["getDevice"]>>>;

const device: TestDevice = {
  id: "dev-owned",
  name: "Development device",
  platform: "linux",
  status: "online",
  hostname: "dev.local",
  agentVersion: "1.0.0",
  lastHeartbeatAt: "2026-12-23T00:00:00.000Z",
  enrolledAt: "2026-12-01T00:00:00.000Z",
  liveTunnelConnected: true,
  policy: {
    mode: "restricted",
    shellEnabled: true,
    allowedPaths: ["/srv/work"],
    blockedCommands: [],
    requireApprovalFor: ["write", "destructive", "privileged"],
  },
} as unknown as TestDevice;

async function createServer(scopes = ["devices:read"]) {
  await db
    .insert(users)
    .values({ uid: "user-a", email: "user-a@example.com" })
    .onConflictDoNothing();
  const store = {
    verifyMcpToken: async (token: string) => token === "valid-token"
      ? { token: { scopes }, userUid: "user-a" }
      : undefined,
    listDevices: async (uid: string) => uid === "user-a" ? [device] : [],
    getDevice: async (uid: string, id: string) => uid === "user-a" && id === device.id ? device : undefined,
  } as unknown as MyShellStore;
  const app = express();
  app.use("/mcp", createMcpHttpHandler(store));
  const server = http.createServer(app);
  return new Promise<{ server: http.Server; endpoint: string }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test server address");
      resolve({ server, endpoint: `http://127.0.0.1:${address.port}/mcp` });
    });
  });
}

let activeServer: http.Server | undefined;

afterEach(async () => {
  if (!activeServer) return;
  const server = activeServer;
  activeServer = undefined;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function start(scopes?: string[]) {
  const result = await createServer(scopes);
  activeServer = result.server;
  return result.endpoint;
}

function headers(extra: Record<string, string> = {}) {
  return {
    Authorization: "Bearer valid-token",
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    ...extra,
  };
}

describe("authenticated MyShell MCP Streamable HTTP endpoint", () => {
  it("rejects requests without a valid bearer token", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } } }),
    });
    expect(response.status).toBe(401);
  });

  it("rejects an untrusted Origin", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ Origin: "https://attacker.example" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } } }),
    });
    expect(response.status).toBe(403);
  });

  it("rejects a matching but untrusted Host and Origin pair", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({
        Origin: "https://attacker.example",
        "X-Forwarded-Host": "attacker.example",
        "X-Forwarded-Proto": "https",
      }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" },
      } }),
    });
    expect(response.status).toBe(403);
  });

  it("accepts a trusted same-origin loopback request outside production", async () => {
    if (process.env["NODE_ENV"] === "production") return;
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ Origin: new URL(endpoint).origin }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" },
      } }),
    });
    expect(response.status).toBe(200);
  });

  it("rejects cross-site fetches when Origin is omitted", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "Sec-Fetch-Site": "cross-site" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
        protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" },
      } }),
    });
    expect(response.status).toBe(403);
  });

  it("initializes a Streamable HTTP MCP session and mints MCP-Session-Id", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } } }),
    });
    const body = await response.json() as { result?: { protocolVersion?: string; capabilities?: unknown } };
    expect(response.status).toBe(200);
    expect(body.result?.protocolVersion).toBe("2025-11-25");
    expect(body.result?.capabilities).toBeTruthy();
    expect(response.headers.get("mcp-session-id")).toBeTruthy();
    expect(response.headers.get("mcp-protocol-version")).toBe("2025-11-25");
  });

  it("includes explicitly enabled remote read-only tools for tokens with connections:read", async () => {
    const endpoint = await start(["connections:read"]);
    const server = registerMcpServer({ userUid: "user-a", name: "mcp-list-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools("user-a", server.id, [{ name: "lookup", description: "Read lookup", inputSchema: { type: "object", properties: { q: { type: "string" } } } }]);
    setMcpServerStatus("user-a", server.id, "ready", "2025-11-25");
    setDiscoveredMcpToolPolicy({ userUid: "user-a", serverId: server.id, toolId: tool!.id, enabled: true, risk: "read" });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 77, method: "tools/list" }),
    });
    const body = await response.json() as { result?: { tools?: Array<{ name: string; description: string }> } };
    expect(response.status).toBe(200);
    expect(body.result?.tools?.some((entry) => entry.name === `myshell.remote_mcp.${server.id}.${tool!.id}`)).toBe(true);
    setMcpServerStatus("user-a", server.id, "disabled");
  });

  it("returns 202 for authenticated initialized notifications", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });

  it("lists only the safe read-only device tools when the token has devices:read", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const body = await response.json() as { result?: { tools?: Array<{ name: string }> } };
    expect(response.status).toBe(200);
    expect(body.result?.tools?.map((tool) => tool.name)).toEqual([
      "myshell.list_devices",
      "myshell.get_device",
      "list_devices",
    ]);
  });

  it("enforces token scopes before listing tools", async () => {
    const endpoint = await start(["services:read"]);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });
    expect(response.status).toBe(403);
  });

  it("returns only non-secret fields for devices", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "myshell.list_devices", arguments: {} },
      }),
    });
    const body = await response.json() as { result?: { content?: Array<{ text: string }> } };
    const output = JSON.parse(body.result?.content?.[0]?.text ?? "{}") as {
      devices?: Array<Record<string, unknown>>;
    };
    expect(response.status).toBe(200);
    expect(output.devices?.[0]).toMatchObject({ id: "dev-owned", name: "Development device" });
    expect(output.devices?.[0]).not.toHaveProperty("policy");
    expect(output.devices?.[0]).not.toHaveProperty("agentToken");
  });

  it("does not disclose devices owned by another workspace", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "myshell.get_device", arguments: { id: "dev-other" } },
      }),
    });
    const body = await response.json() as { result?: { isError?: boolean } };
    expect(response.status).toBe(200);
    expect(body.result?.isError).toBe(true);
  });

  it("supports GET SSE streams and DELETE session teardown for owner-bound Streamable HTTP sessions", async () => {
    const endpoint = await start();
    const initRes = await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } } }),
    });
    const sessionId = initRes.headers.get("mcp-session-id");
    expect(sessionId).toBeTruthy();

    const abort = new AbortController();
    const getResponse = await fetch(endpoint, {
      headers: headers({ Accept: "text/event-stream", "MCP-Session-Id": sessionId! }),
      signal: abort.signal,
    });
    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get("content-type")).toContain("text/event-stream");
    const reader = getResponse.body!.getReader();
    const chunk = await reader.read();
    expect(new TextDecoder().decode(chunk.value)).toContain(": connected");
    abort.abort();

    const deleteResponse = await fetch(endpoint, {
      method: "DELETE",
      headers: headers({ "MCP-Session-Id": sessionId! }),
    });
    expect(deleteResponse.status).toBe(204);

    const afterDelete = await fetch(endpoint, {
      headers: headers({ Accept: "text/event-stream", "MCP-Session-Id": sessionId! }),
    });
    expect(afterDelete.status).toBe(404);
  });

  it("rejects missing protocol version on non-initialize requests", async () => {
    const endpoint = await start();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "ping" }),
    });
    expect(response.status).toBe(400);
  });

  it("returns clickable secret-entry and approval links without exposing secret values", async () => {
    const store = {
      verifyMcpToken: async (token: string) => token === "valid-token"
        ? { token: { name: "Claude Desktop", scopes: ["vault:metadata", "secrets:request", "approvals:request", "schedules:propose"] }, userUid: "user-a" }
        : undefined,
      listDevices: async () => [device],
      getDevice: async (_u: string, id: string) => id === device.id ? device : undefined,
      listVaultSecrets: async () => [
        {
          id: "sec-1",
          name: "DB_PASS",
          path: "/prod/db-pass",
          environmentPrefix: "/prod",
          scope: "workspace",
          allowedDeviceIds: ["dev-owned"],
          isOneTime: false,
          version: 2,
          maskedHint: "••••abcd",
          value: "MUST_NEVER_LEAK",
          updatedAt: "2026-12-23T00:00:00.000Z",
        },
      ],
      createSecretRequest: async () => ({
        id: "sreq-123",
        path: "/prod/openai-key",
        status: "pending",
        expiresAt: "2026-12-24T00:00:00.000Z",
      }),
      createManualApprovalRequest: async () => ({
        id: "apr-456",
        status: "pending",
        deviceId: device.id,
        toolName: "terminal.exec",
        risk: "privileged",
      }),
      createSchedule: async () => ({
        schedule: {
          id: "sch-789",
          status: "awaiting_confirmation",
          kind: "interval",
          expression: "1h",
        },
      }),
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing address");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;

    const vaultRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "myshell.list_vault_refs", arguments: { prefix: "/prod" } },
      }),
    });
    const vaultBody = await vaultRes.text();
    expect(vaultRes.status).toBe(200);
    expect(vaultBody).toContain("/prod/db-pass");
    expect(vaultBody).not.toContain("MUST_NEVER_LEAK");

    const reqRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: { name: "myshell.request_secret", arguments: { name: "OPENAI_KEY", path: "/prod/openai-key" } },
      }),
    });
    const reqJson = await reqRes.json() as { result?: { content?: Array<{ text: string }> } };
    expect(reqJson.result?.content?.[0]?.text).toContain("/vault?request=sreq-123");

    const aprRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "myshell.request_approval", arguments: { deviceId: "dev-owned", toolName: "terminal.exec", command: "systemctl restart nginx" } },
      }),
    });
    const aprJson = await aprRes.json() as {
      result?: {
        content?: Array<{ text: string }>;
        structuredContent?: Record<string, unknown>;
      };
    };
    const expectedApprovalUrl = `${new URL(endpoint).origin}/audit?approval=apr-456`;
    const aprText = aprJson.result?.content?.[0]?.text ?? "";
    expect(aprText).toContain(`[Review & approve in MyShell](${expectedApprovalUrl})`);
    expect(aprText).toContain(`\n${expectedApprovalUrl}\n`);
    expect(aprText).toContain("Command: `systemctl restart nginx`");
    expect(aprText).toContain("allow once, for 1 hour, or always for this device, or reject");
    expect(aprJson.result?.structuredContent).toMatchObject({
      approvalId: "apr-456",
      status: "pending",
      deviceId: "dev-owned",
      toolName: "terminal.exec",
      risk: "privileged",
      approvalUrl: expectedApprovalUrl,
    });

    const schRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "myshell.propose_schedule", arguments: { name: "Disk check", deviceId: "dev-owned", toolName: "processes.snapshot", kind: "interval", expression: "1h" } },
      }),
    });
    const schJson = await schRes.json() as { result?: { content?: Array<{ text: string }> } };
    expect(schJson.result?.content?.[0]?.text).toContain("awaiting_confirmation");
    expect(schJson.result?.content?.[0]?.text).toContain("/schedules?confirm=sch-789");
  });

  it("does not create an approval request for a Full policy device", async () => {
    const fullDevice = {
      ...device,
      policy: {
        mode: "full",
        shellEnabled: true,
        allowedPaths: ["/srv/work"],
        blockedCommands: ["rm -rf /"],
        requireApprovalFor: ["write", "destructive", "privileged"],
      },
    } as TestDevice;
    const createApproval = vi.fn();
    const store = {
      verifyMcpToken: async (token: string) => token === "valid-token"
        ? { token: { name: "Full Policy Client", scopes: ["approvals:request"] }, userUid: "user-a" }
        : undefined,
      listDevices: async () => [fullDevice],
      getDevice: async (_u: string, id: string) => id === fullDevice.id ? fullDevice : undefined,
      createManualApprovalRequest: createApproval,
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing address");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "myshell.request_approval",
          arguments: { deviceId: fullDevice.id, toolName: "terminal.exec", risk: "privileged" },
        },
      }),
    });
    const body = await response.json() as {
      result?: { structuredContent?: Record<string, unknown> };
    };
    expect(response.status).toBe(200);
    expect(body.result?.structuredContent).toMatchObject({
      requiresApproval: false,
      status: "not_required",
      reason: "full-policy",
    });
    expect(createApproval).not.toHaveBeenCalled();
  });

  it("uses forwarded host and proto for clickable approval links in chat output", async () => {
    const store = {
      verifyMcpToken: async (token: string) => token === "valid-token"
        ? { token: { name: "Chat Client", scopes: ["approvals:request"] }, userUid: "user-a" }
        : undefined,
      listDevices: async () => [device],
      getDevice: async (_u: string, id: string) => id === device.id ? device : undefined,
      createManualApprovalRequest: async () => ({
        id: "apr-(999)",
        status: "pending",
        deviceId: device.id,
        deviceName: "Production Node",
        toolName: "terminal.exec",
        risk: "destructive",
      }),
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing address");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: headers({
        "MCP-Protocol-Version": "2025-11-25",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "shell.momken.com",
      }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "myshell.request_approval", arguments: { deviceId: "dev-owned", toolName: "terminal.exec" } },
      }),
    });
    const json = await res.json() as {
      result?: {
        content?: Array<{ text: string }>;
        structuredContent?: Record<string, unknown>;
      };
    };
    const expectedRawUrl = `https://shell.momken.com/audit?approval=${encodeURIComponent("apr-(999)")}`;
    const expectedMdUrl = expectedRawUrl.replace(/\(/g, "%28").replace(/\)/g, "%29");
    const text = json.result?.content?.[0]?.text ?? "";
    expect(res.status).toBe(200);
    expect(text).toContain("Production Node (`dev-owned`)");
    expect(text).toContain(`[Review & approve in MyShell](${expectedMdUrl})`);
    expect(json.result?.structuredContent?.approvalUrl).toBe(expectedRawUrl);
  });

  it("exposes all 71 Termalin parity tools when all suite scopes are granted and enforces safety guards", async () => {
    const { MCP_SUITE_SCOPES, TERMALIN_MCP_PARITY_CATALOG } = await import("@myshell/security");
    const store = {
      verifyMcpToken: async (token: string) =>
        token === "valid-token"
          ? { token: { name: "Suite Tester", scopes: [...MCP_SUITE_SCOPES] }, userUid: "user-a" }
          : undefined,
      listDevices: async () => [device],
      getDevice: async (_u: string, id: string) => (id === device.id ? device : undefined),
      getWorkspaceTrustLevel: async () => 3,
      createManualApprovalRequest: async (_u: string, input: { deviceId: string; toolName: string; risk?: string }) => ({
        id: "apr-exec-1",
        status: "pending",
        deviceId: input.deviceId,
        deviceName: device.name,
        toolName: input.toolName,
        risk: input.risk ?? "write",
      }),
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing address");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;

    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      });
      return res.json() as Promise<{
        result?: {
          isError?: boolean;
          content?: Array<{ text: string }>;
          structuredContent?: Record<string, unknown>;
        };
      }>;
    };

    // 1. Catalog completeness
    const listRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 100, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result?: {
        tools?: Array<{
          name: string;
          description?: string;
          inputSchema?: { properties?: Record<string, Record<string, unknown>> };
        }>;
      };
    };
    const tools = listJson.result?.tools ?? [];
    const names = new Set(tools.map((t) => t.name));
    expect(tools.length).toBe(140);
    expect(names.size).toBe(140);
    expect(names.has("myshell.sandbox_run")).toBe(true);
    expect(names.has("myshell.desktop_type_secret")).toBe(true);
    for (const spec of TERMALIN_MCP_PARITY_CATALOG) {
      expect(names.has(spec.myshellName)).toBe(true);
    }
    expect(names.has("command_exec")).toBe(true);
    expect(names.has("myshell.command_exec")).toBe(true);
    expect(names.has("command_exec_many")).toBe(true);
    expect(names.has("myshell.command_exec_many")).toBe(true);
    expect(names.has("myshell.cli_exec")).toBe(true);
    expect(names.has("skills_list")).toBe(true);
    expect(names.has("myshell.skills_list")).toBe(true);
    expect(names.has("skills_load")).toBe(true);
    expect(names.has("myshell.skills_load")).toBe(true);
    expect(names.has("skills_install")).toBe(true);
    expect(names.has("myshell.skills_install")).toBe(true);
    expect(names.has("skills_uninstall")).toBe(true);
    expect(names.has("myshell.skills_uninstall")).toBe(true);
    expect(names.has("skills_check_updates")).toBe(true);
    expect(names.has("myshell.skills_check_updates")).toBe(true);
    expect(names.has("skills_update")).toBe(true);
    expect(names.has("myshell.skills_update")).toBe(true);
    expect(names.has("skills_search")).toBe(true);
    expect(names.has("myshell.skills_search")).toBe(true);
    expect(names.has("util_hash_digest")).toBe(true);
    expect(names.has("ops_cron_explain")).toBe(true);
    expect(names.has("net_dns_lookup")).toBe(true);
    // 22 Paired-computer tools
    expect(names.has("run_command")).toBe(true);
    expect(names.has("start_process")).toBe(true);
    expect(names.has("interact_with_process")).toBe(true);
    expect(names.has("read_process_output")).toBe(true);
    expect(names.has("list_sessions")).toBe(true);
    expect(names.has("force_terminate")).toBe(true);
    expect(names.has("list_processes")).toBe(true);
    expect(names.has("read_file")).toBe(true);
    expect(names.has("read_multiple_files")).toBe(true);
    expect(names.has("write_file")).toBe(true);
    expect(names.has("edit_block")).toBe(true);
    expect(names.has("move_file")).toBe(true);
    expect(names.has("create_directory")).toBe(true);
    expect(names.has("list_directory")).toBe(true);
    expect(names.has("get_file_info")).toBe(true);
    expect(names.has("download_file")).toBe(true);
    expect(names.has("open_file")).toBe(true);
    expect(names.has("search_files")).toBe(true);
    expect(names.has("start_search")).toBe(true);
    expect(names.has("get_more_search_results")).toBe(true);
    expect(names.has("stop_search")).toBe(true);
    expect(names.has("list_devices")).toBe(true);

    const hashJson = await callTool(1001, "util_hash_digest", { text: "myshell", algorithm: "sha256" });
    expect(hashJson.result?.isError).toBeUndefined();
    expect(hashJson.result?.content?.[0]?.text).toContain("sha256");

    const tunnelOpen = tools.find((t) => t.name === "myshell.tunnel_open");
    expect(tunnelOpen?.inputSchema?.properties?.remotePort?.minimum).toBe(1024);
    expect(tunnelOpen?.inputSchema?.properties?.localPort?.anyOf).toEqual([
      { type: "number", const: 0 },
      { type: "number", minimum: 1024, maximum: 65535 },
    ]);

    const desktopWait = tools.find((t) => t.name === "myshell.desktop_wait");
    expect(desktopWait?.description).toContain("5s");
    expect(desktopWait?.description).not.toContain("10s");
    expect(desktopWait?.inputSchema?.properties?.timeoutMs?.maximum).toBe(5000);

    const { MCP_TOKEN_PRESETS } = await import("../tokens/tokens.controller.js");
    const validScopeSet = new Set<string>(MCP_SUITE_SCOPES);
    for (const preset of MCP_TOKEN_PRESETS) {
      expect(preset.scopes.length).toBeGreaterThan(0);
      for (const scope of preset.scopes) {
        expect(validScopeSet.has(scope)).toBe(true);
      }
    }
    const opsPreset = MCP_TOKEN_PRESETS.find((p) => p.id === "ops-and-files");
    expect(opsPreset?.scopes).toContain("commands:exec");
    expect(opsPreset?.scopes).toContain("jobs:control");
    expect(opsPreset?.scopes).toContain("toolkit:read");
    const fullPreset = MCP_TOKEN_PRESETS.find((p) => p.id === "full-suite");
    expect(fullPreset?.scopes.length).toBe(MCP_SUITE_SCOPES.length);

    // 2. CSPRNG password generator
    const pwJson = await callTool(101, "myshell.generate_password", { length: 28, includeSymbols: true });
    const pwPayload = JSON.parse(pwJson.result?.content?.[0]?.text ?? "{}") as { password?: string };
    expect(pwPayload.password?.length).toBe(28);

    // 3. Trust-gated command returns clickable approval link
    const execJson = await callTool(102, "myshell.device_exec", { deviceId: "dev-owned", command: "uptime" });
    expect(execJson.result?.content?.[0]?.text).toContain("[Review & approve in MyShell]");
    expect(execJson.result?.structuredContent?.requiresApproval).toBe(true);

    // 4. Read-only SQL guard blocks writes
    const sqlJson = await callTool(103, "myshell.data_query", { sql: "DELETE FROM monitoring_alerts" });
    expect(sqlJson.result?.isError).toBe(true);
    expect(sqlJson.result?.content?.[0]?.text).toContain("read-only-statement-required");

    // 5. Internal web link rejects javascript:
    const linkJson = await callTool(104, "myshell.web_link_create", {
      name: "Bad",
      url: "javascript:alert(1)",
    });
    expect(linkJson.result?.isError).toBe(true);
    expect(linkJson.result?.content?.[0]?.text).toContain("unsupported-url-scheme");

    // 6. Database list, tables, schema & restricted-table guards
    const dbListJson = await callTool(105, "myshell.data_list", {});
    const dbListPayload = JSON.parse(dbListJson.result?.content?.[0]?.text ?? "{}") as {
      connections?: Array<{ id: string }>;
    };
    expect(dbListPayload.connections?.some((c) => c.id === "workspace-sqlite-ro")).toBe(true);

    const dbTablesJson = await callTool(106, "myshell.data_tables", {
      connectionId: "workspace-sqlite-ro",
    });
    const dbTablesPayload = JSON.parse(dbTablesJson.result?.content?.[0]?.text ?? "{}") as {
      tables?: Array<{ name: string }>;
    };
    expect(dbTablesPayload.tables?.some((t) => t.name === "devices")).toBe(true);
    expect(dbTablesPayload.tables?.some((t) => t.name === "auth_sessions")).toBe(false);

    const dbSchemaBlocked = await callTool(107, "myshell.data_schema", {
      connectionId: "workspace-sqlite-ro",
      table: "auth_sessions",
    });
    expect(dbSchemaBlocked.result?.isError).toBe(true);
    expect(dbSchemaBlocked.result?.content?.[0]?.text).toContain("restricted-table-blocked");

    const dbSchemaJson = await callTool(108, "myshell.data_schema", {
      connectionId: "workspace-sqlite-ro",
      table: "devices",
    });
    expect(dbSchemaJson.result?.isError).toBeFalsy();
    const dbSchemaPayload = JSON.parse(dbSchemaJson.result?.content?.[0]?.text ?? "{}") as {
      columns?: Array<{ name: string; primaryKey?: boolean }>;
      indexes?: unknown[];
      foreignKeys?: Array<{ referencedTable: string }>;
    };
    expect(dbSchemaPayload.columns?.some((c) => c.name === "id" && c.primaryKey)).toBe(true);
    expect(Array.isArray(dbSchemaPayload.indexes)).toBe(true);
    expect(dbSchemaPayload.foreignKeys?.some((fk) => fk.referencedTable === "users")).toBe(true);

    const dbSelectJson = await callTool(109, "myshell.data_query", {
      connectionId: "workspace-sqlite-ro",
      sql: "SELECT 1 AS ok",
    });
    expect(dbSelectJson.result?.isError).toBeFalsy();
    const dbSelectPayload = JSON.parse(dbSelectJson.result?.content?.[0]?.text ?? "{}") as {
      rows?: Array<{ ok: number }>;
      columns?: string[];
      durationMs?: number;
    };
    expect(dbSelectPayload.rows?.[0]?.ok).toBe(1);
    expect(dbSelectPayload.columns).toEqual(["ok"]);
    expect(typeof dbSelectPayload.durationMs).toBe("number");

    const dbExplainJson = await callTool(110, "myshell.data_query", {
      connectionId: "workspace-sqlite-ro",
      sql: "SELECT id FROM devices LIMIT 1",
      explain: true,
    });
    expect(dbExplainJson.result?.isError).toBeFalsy();
    const dbExplainPayload = JSON.parse(dbExplainJson.result?.content?.[0]?.text ?? "{}") as {
      rows?: unknown[];
    };
    expect((dbExplainPayload.rows?.length ?? 0) > 0).toBe(true);
  });

  it("exposes scoped backup and tunnel MCP tools, drafts paused backup jobs, and blocks unsafe tunnel ports", async () => {
    const endpoint = await start([
      "backups:read",
      "backups:control",
      "tunnels:control",
    ]);

    const listRes = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 200, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as { result?: { tools?: Array<{ name: string }> } };
    const names = new Set((listJson.result?.tools ?? []).map((t) => t.name));
    expect(names.has("myshell.backup_list")).toBe(true);
    expect(names.has("myshell.backup_verify")).toBe(true);
    expect(names.has("myshell.backup_job_create")).toBe(true);
    expect(names.has("myshell.backup_job_run")).toBe(true);
    expect(names.has("myshell.tunnel_open")).toBe(true);
    expect(names.has("myshell.tunnel_status")).toBe(true);
    expect(names.has("myshell.tunnel_close")).toBe(true);

    // Reject privileged tunnel port 22 fail-closed
    const badTunnel = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 201,
        method: "tools/call",
        params: {
          name: "myshell.tunnel_open",
          arguments: { deviceId: "dev-owned", localPort: 0, remotePort: 22 },
        },
      }),
    });
    const badTunnelJson = (await badTunnel.json()) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    expect(badTunnelJson.result?.isError).toBe(true);
    expect(badTunnelJson.result?.content?.[0]?.text).toContain("invalid-tunnel-port");

    // Draft backup job against workspace-sqlite-ro stays paused awaiting_confirmation
    const draftJob = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 202,
        method: "tools/call",
        params: {
          name: "myshell.backup_job_create",
          arguments: {
            deviceId: "dev-owned",
            name: "MCP Test SQLite Job",
            engine: "sqlite",
            connectionId: "workspace-sqlite-ro",
            scheduleExpression: "@hourly",
            retentionCount: 3,
          },
        },
      }),
    });
    const draftJson = (await draftJob.json()) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    expect(draftJson.result?.isError).toBeFalsy();
    const draftPayload = JSON.parse(draftJson.result?.content?.[0]?.text ?? "{}") as {
      backupJob?: { id: string; status: string; engine: string; connectionId: string };
    };
    expect(draftPayload.backupJob?.status).toBe("awaiting_confirmation");
    expect(draftPayload.backupJob?.engine).toBe("sqlite");
    expect(draftPayload.backupJob?.connectionId).toBe("workspace-sqlite-ro");
  });

  it("validates every tool schema and handler, trusts APP_URL origin, and surfaces tool errors honestly", async () => {
    await db.insert(users).values({ uid: "user-a", email: "user-a@example.com" }).onConflictDoNothing();
    const { MCP_SUITE_SCOPES } = await import("@myshell/security");
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-mcp-test-"));
    const outsideFile = path.join(os.tmpdir(), `myshell-outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideFile, "secret_outside_marker", "utf8");
    const insideDir = path.join(tmpRoot, "docs");
    fs.mkdirSync(insideDir, { recursive: true });
    const insideFile = path.join(insideDir, "notes.txt");
    fs.writeFileSync(insideFile, "hello needle_content world", "utf8");
    try {
      fs.symlinkSync(outsideFile, path.join(insideDir, "escape.txt"));
    } catch {
      // Skip symlink creation if OS restricts it.
    }

    const fsDevice: TestDevice = {
      ...device,
      trustLevel: 4,
      policy: { allowedPaths: [tmpRoot] },
    } as unknown as TestDevice;

    const prevAppUrl = process.env["APP_URL"];
    process.env["APP_URL"] = "https://hosted-preview.example.run.app";

    const fsLocalDevice: TestDevice = {
      ...fsDevice,
      id: "dev-fs-local",
      liveTunnelConnected: false,
    } as unknown as TestDevice;

    const store = {
      verifyMcpToken: async (token: string) =>
        token === "valid-token"
          ? { token: { id: "tok-audit-sweep", prefix: "msh_tok_aud", name: "Audit Tester", scopes: [...MCP_SUITE_SCOPES], rateLimitPerMin: 500 }, userUid: "user-a" }
          : undefined,
      listDevices: async () => [fsDevice, fsLocalDevice],
      getDevice: async (_u: string, id: string) =>
        id === fsDevice.id ? fsDevice : id === fsLocalDevice.id ? fsLocalDevice : undefined,
      getWorkspaceTrustLevel: async () => 4,
      createJob: async () => ({ error: "unsupported-agent-tool" }),
      dispatchMcpToolCall: async (_u: string, input: { toolName: string }) => {
        if (input.toolName === "metrics.snapshot") {
          return {
            allowed: true,
            reason: "permitted",
            output: JSON.stringify({ cpuPercent: 12.5, memoryPercent: 40 }),
            redactedCount: 0,
            lifecycleState: "completed",
          };
        }
        return {
          allowed: false,
          reason: "unsupported-agent-tool",
          redactedCount: 0,
          lifecycleState: "rejected",
        };
      },
      listJobs: async () => [
        {
          id: "job-alias-1",
          deviceId: fsDevice.id,
          deviceName: fsDevice.name,
          toolName: "processes.snapshot",
          risk: "read",
          status: "completed",
          actor: "tester",
          summary: "ok",
          createdAt: "2026-12-23T00:00:00.000Z",
          updatedAt: "2026-12-23T00:00:00.000Z",
        },
      ],
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing address");
    const endpoint = `http://127.0.0.1:${address.port}/mcp`;

    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      });
      return res.json() as Promise<{
        result?: { isError?: boolean; content?: Array<{ text: string }> };
      }>;
    };

    try {
      // 1. APP_URL origin is accepted when matching forwarded host/proto
      const originRes = await fetch(endpoint, {
        method: "POST",
        headers: headers({
          Origin: "https://hosted-preview.example.run.app",
          "X-Forwarded-Host": "hosted-preview.example.run.app",
          "X-Forwarded-Proto": "https",
        }),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 300,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "test-client", version: "1.0.0" },
          },
        }),
      });
      expect(originRes.status).toBe(200);

      // 2. Every exposed tool has a valid JSON Schema and no handler-missing error
      const listRes = await fetch(endpoint, {
        method: "POST",
        headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
        body: JSON.stringify({ jsonrpc: "2.0", id: 301, method: "tools/list" }),
      });
      const listJson = (await listRes.json()) as {
        result?: {
          tools?: Array<{
            name: string;
            inputSchema: {
              type?: string;
              properties?: Record<string, unknown>;
              required?: string[];
              additionalProperties?: boolean;
            };
          }>;
        };
      };
      const tools = listJson.result?.tools ?? [];
      expect(tools.length).toBeGreaterThanOrEqual(71);
      for (const tool of tools) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.inputSchema.additionalProperties).toBe(false);
        const props = tool.inputSchema.properties ?? {};
        for (const req of tool.inputSchema.required ?? []) {
          expect(Object.prototype.hasOwnProperty.call(props, req)).toBe(true);
        }
        const probe = await callTool(400, tool.name, {});
        const text = probe.result?.content?.[0]?.text ?? "";
        expect(text).not.toContain("Unknown tool.");
        expect(text).not.toContain("Tool handler not found");
      }

      // 3. Live metrics snapshot & get_job jobId alias
      const metricsRes = await callTool(302, "myshell.get_device_metrics", { deviceId: fsDevice.id });
      const metricsPayload = JSON.parse(metricsRes.result?.content?.[0]?.text ?? "{}") as {
        source?: string;
        metrics?: { cpuPercent?: number };
      };
      expect(metricsPayload.source).toBe("live");
      expect(metricsPayload.metrics?.cpuPercent).toBe(12.5);

      const jobAliasRes = await callTool(303, "myshell.get_job", { jobId: "job-alias-1" });
      expect(jobAliasRes.result?.isError).toBeFalsy();
      expect(jobAliasRes.result?.content?.[0]?.text).toContain("job-alias-1");

      // 4. job_start & device_exec_many propagate errors with isError: true
      const jobStartRes = await callTool(304, "myshell.job_start", { deviceId: fsDevice.id, command: "echo hi" });
      expect(jobStartRes.result?.isError).toBe(true);
      expect(jobStartRes.result?.content?.[0]?.text).toContain("unsupported-agent-tool");

      const execManyRes = await callTool(305, "myshell.device_exec_many", {
        deviceIds: ["missing-dev"],
        command: "uptime",
      });
      expect(execManyRes.result?.isError).toBe(true);

      // 5. session_exec surfaces agent refusal instead of silently faking success
      const sesOpen = await callTool(306, "myshell.session_open", { deviceId: fsDevice.id, label: "Test" });
      const sesId = (JSON.parse(sesOpen.result?.content?.[0]?.text ?? "{}") as { session?: { id: string } }).session?.id;
      expect(sesId).toBeTruthy();
      const sesExec = await callTool(307, "myshell.session_exec", { sessionId: sesId!, command: "ls" });
      expect(sesExec.result?.isError).toBe(true);
      expect(sesExec.result?.content?.[0]?.text).toContain("unsupported-agent-tool");

      // 6. file_search matches content and ignores symlink escapes on confined local FS
      const searchRes = await callTool(308, "myshell.file_search", {
        deviceId: fsLocalDevice.id,
        path: tmpRoot,
        query: "needle_content",
      });
      const searchPayload = JSON.parse(searchRes.result?.content?.[0]?.text ?? "{}") as {
        matches?: string[];
        matchDetails?: Array<{ matchType: string; line?: number }>;
      };
      expect(searchPayload.matches?.length).toBe(1);
      expect(searchPayload.matchDetails?.[0]?.matchType).toBe("content");
      expect(searchPayload.matchDetails?.[0]?.line).toBe(1);

      const escapeRes = await callTool(309, "myshell.file_search", {
        deviceId: fsLocalDevice.id,
        path: tmpRoot,
        query: "secret_outside_marker",
      });
      const escapePayload = JSON.parse(escapeRes.result?.content?.[0]?.text ?? "{}") as { matches?: string[] };
      expect(escapePayload.matches?.length).toBe(0);

      // 7. web_link_update supports deviceId updates & clearing
      const lnkCreate = await callTool(310, "myshell.web_link_create", {
        name: "Docs",
        url: "https://internal.example/docs",
      });
      const lnkId = (JSON.parse(lnkCreate.result?.content?.[0]?.text ?? "{}") as { link?: { id: string } }).link?.id;
      const lnkUpdate = await callTool(311, "myshell.web_link_update", { id: lnkId!, deviceId: fsDevice.id });
      expect((JSON.parse(lnkUpdate.result?.content?.[0]?.text ?? "{}") as { link?: { deviceId: string | null } }).link?.deviceId).toBe(fsDevice.id);
      const lnkClear = await callTool(312, "myshell.web_link_update", { id: lnkId!, deviceId: null });
      expect((JSON.parse(lnkClear.result?.content?.[0]?.text ?? "{}") as { link?: { deviceId: string | null } }).link?.deviceId).toBeNull();

      // 8. desktop_click / desktop_move report honest errors instead of fake queued_via_agent
      const { db: testDb, desktopSessions } = await import("@myshell/database");
      const now = new Date().toISOString();
      await testDb.insert(desktopSessions).values({
        id: "dsk-test-audit",
        userUid: "user-a",
        deviceId: fsDevice.id,
        deviceName: fsDevice.name,
        label: "Audit Desktop",
        url: "https://internal.example/ui",
        status: "ready",
        width: 1280,
        height: 720,
        lastScreenshotBase64: null,
        lastScreenshotAt: null,
        lastAction: "open",
        createdByActor: "tester",
        createdAt: now,
        updatedAt: now,
      });
      const clickNoSel = await callTool(313, "myshell.desktop_click", {
        sessionId: "dsk-test-audit",
        x: 10,
        y: 20,
      });
      expect(clickNoSel.result?.isError).toBe(true);
      expect(clickNoSel.result?.content?.[0]?.text).toContain("browser-selector-required");

      const moveRes = await callTool(314, "myshell.desktop_move", {
        sessionId: "dsk-test-audit",
        x: 50,
        y: 60,
      });
      expect(moveRes.result?.isError).toBe(true);
      expect(moveRes.result?.content?.[0]?.text).toContain("unsupported-desktop-input-action");

      await testDb.delete(desktopSessions);
    } finally {
      if (prevAppUrl === undefined) delete process.env["APP_URL"];
      else process.env["APP_URL"] = prevAppUrl;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(outsideFile, { force: true });
    }
  }, 25000);

  it("enforces per-token sliding-window rate limits with HTTP 429 and Retry-After", async () => {
    const app = express();
    const limitedStore = {
      verifyMcpToken: async (token: string) =>
        token === "limited-tok"
          ? { token: { id: "tok-rl-test", prefix: "msh_tok_rl", scopes: ["devices:read"], rateLimitPerMin: 5 }, userUid: "user-a" }
          : undefined,
      listDevices: async () => [device],
    } as unknown as MyShellStore;
    app.use("/mcp", createMcpHttpHandler(limitedStore));
    const server = http.createServer(app);
    const endpoint = await new Promise<string>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") throw new Error("Missing address");
        resolve(`http://127.0.0.1:${addr.port}/mcp`);
      });
    });
    activeServer = server;

    const reqHeaders = {
      Authorization: "Bearer limited-tok",
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });

    for (let i = 0; i < 5; i += 1) {
      const ok = await fetch(endpoint, { method: "POST", headers: reqHeaders, body });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("x-ratelimit-limit")).toBe("5");
    }

    const blocked = await fetch(endpoint, { method: "POST", headers: reqHeaders, body });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(blocked.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(blocked.headers.get("x-ratelimit-reset")).toBeTruthy();
    const blockedJson = (await blocked.json()) as {
      error?: { code?: number; message?: string; data?: { code?: string; retryAfterSeconds?: number; limit?: number } };
    };
    expect(blockedJson.error?.code).toBe(-32005);
    expect(blockedJson.error?.message).toContain("RATE_LIMITED");
    expect(blockedJson.error?.data?.code).toBe("RATE_LIMITED");
    expect(blockedJson.error?.data?.limit).toBe(5);
    expect(blockedJson.error?.data?.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("exposes MCP annotations on tools/list, parses command stdout/stderr, and dispatches remote tunnel files without local fs checks", async () => {
    const app = express();
    const remoteDevice = {
      ...device,
      id: "dev-remote-exec",
      name: "Remote Tunnel Box",
      liveTunnelConnected: true,
      trustLevel: 5 as const,
      policy: {
        ...device.policy,
        mode: "allowlisted" as const,
        shellEnabled: true,
        allowedPaths: ["/remote/only/workspace"],
        requireApprovalFor: [],
      },
    };
    const dispatchMcpToolCall = vi.fn(async (_uid: string, input: { toolName: string; command?: string; path?: string }) => {
      if (input.toolName === "command.exec") {
        return {
          allowed: true,
          reason: "permitted",
          redactedCount: 0,
          lifecycleState: "completed" as const,
          output: JSON.stringify({ exitCode: 0, stdout: "up 4 days\n", stderr: "" }),
        };
      }
      return {
        allowed: true,
        reason: "permitted",
        redactedCount: 0,
        lifecycleState: "completed" as const,
        output: JSON.stringify({
          path: input.path,
          entries: [{ name: "remote-config.yml", type: "file" }],
        }),
      };
    });
    const remoteStore = {
      verifyMcpToken: async (token: string) =>
        token === "remote-all"
          ? {
              token: {
                id: "tok-remote",
                prefix: "msh_tok_rem",
                scopes: [...MCP_SUPPORTED_SCOPES],
              },
              userUid: "user-a",
            }
          : undefined,
      listDevices: async () => [remoteDevice],
      getDevice: async (_uid: string, id: string) => (id === remoteDevice.id ? remoteDevice : undefined),
      dispatchMcpToolCall,
    } as unknown as MyShellStore;

    app.use("/mcp", createMcpHttpHandler(remoteStore));
    const server = http.createServer(app);
    const endpoint = await new Promise<string>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") throw new Error("Missing address");
        resolve(`http://127.0.0.1:${addr.port}/mcp`);
      });
    });
    activeServer = server;

    const reqHeaders = {
      Authorization: "Bearer remote-all",
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    };

    const listRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result?: {
        tools?: Array<{
          name: string;
          annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
        }>;
      };
    };
    const tools = listJson.result?.tools ?? [];
    expect(tools.length).toBe(140);
    const sandboxTool = tools.find((t) => t.name === "myshell.sandbox_run");
    expect(sandboxTool).toBeDefined();
    const listDevicesTool = tools.find((t) => t.name === "myshell.list_devices");
    const execTool = tools.find((t) => t.name === "myshell.device_exec");
    const execManyTool = tools.find((t) => t.name === "myshell.device_exec_many");
    const cmdExecTool = tools.find((t) => t.name === "command_exec");
    const cmdExecManyTool = tools.find((t) => t.name === "command_exec_many");
    const cliExecTool = tools.find((t) => t.name === "myshell.cli_exec");
    expect(listDevicesTool?.annotations?.readOnlyHint).toBe(true);
    expect(execTool?.annotations?.readOnlyHint).toBe(false);
    expect(execTool?.annotations?.destructiveHint).toBe(false);
    expect(execManyTool?.annotations?.readOnlyHint).toBe(false);
    expect(execManyTool?.annotations?.destructiveHint).toBe(true);
    expect(cmdExecTool?.annotations?.readOnlyHint).toBe(false);
    expect(cmdExecTool?.annotations?.destructiveHint).toBe(false);
    expect(cmdExecManyTool?.annotations?.destructiveHint).toBe(true);
    expect(cliExecTool?.annotations?.destructiveHint).toBe(false);

    const execRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "myshell.device_exec",
          arguments: { deviceId: remoteDevice.id, command: "uptime" },
        },
      }),
    });
    const execJson = (await execRes.json()) as { result?: { content?: Array<{ text: string }> } };
    const execPayload = JSON.parse(execJson.result?.content?.[0]?.text ?? "{}") as {
      exitCode?: number;
      stdout?: string;
    };
    expect(execPayload.exitCode).toBe(0);
    expect(execPayload.stdout).toBe("up 4 days\n");

    const fileRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "myshell.files_list",
          arguments: { deviceId: remoteDevice.id, path: "/remote/only/workspace" },
        },
      }),
    });
    const fileJson = (await fileRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    expect(fileJson.result?.isError).toBeFalsy();
    expect(fileJson.result?.content?.[0]?.text).toContain("remote-config.yml");
    expect(fileJson.result?.content?.[0]?.text).toContain('"viaAgent":true');

    const escapeRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "myshell.files_list",
          arguments: { deviceId: remoteDevice.id, path: "/etc/passwd" },
        },
      }),
    });
    const escapeJson = (await escapeRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    expect(escapeJson.result?.isError).toBe(true);
    expect(escapeJson.result?.content?.[0]?.text).toContain("path-outside-allowed-roots");

    const cmdExecRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "command_exec",
          arguments: {
            deviceId: remoteDevice.id,
            command: "uptime",
            cwd: "/remote/only/workspace",
          },
        },
      }),
    });
    const cmdExecJson = (await cmdExecRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    // Privileged command execution on a high-trust device requires owner approval.
    expect(cmdExecJson.result?.isError).toBe(true);
    expect(cmdExecJson.result?.content?.[0]?.text).toContain("privileged-requires-owner-approval");
    // The earlier myshell.device_exec call is expected to dispatch command.exec
    // with its own approval flow. This direct command_exec call must not dispatch
    // an unapproved command to the remote agent.
    expect(dispatchMcpToolCall).not.toHaveBeenCalledWith(
      "user-a",
      expect.objectContaining({
        deviceId: remoteDevice.id,
        toolName: "command.exec",
        command: "uptime",
        approvalGranted: false,
      }),
    );

    const badCwdRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "command_exec",
          arguments: {
            deviceId: remoteDevice.id,
            command: "uptime",
            cwd: "/etc",
          },
        },
      }),
    });
    const badCwdJson = (await badCwdRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    expect(badCwdJson.result?.isError).toBe(true);
    expect(badCwdJson.result?.content?.[0]?.text).toContain("path-outside-allowed-roots");
  });

  it("exposes skills tools and honors updated trustLevel on an already-authenticated MCP client", async () => {
    let dynamicClientTrust: 1 | 2 | 3 | 4 | 5 = 2;
    const controlledDevice: TestDevice = {
      ...device,
      id: "dev-skills-trust",
      name: "Skills & Trust Node",
      trustLevel: 2,
      policy: {
        mode: "restricted",
        shellEnabled: true,
        allowedPaths: ["/srv/app"],
        blockedCommands: [],
        requireApprovalFor: ["write", "destructive", "privileged"],
      },
    } as unknown as TestDevice;

    const dispatchMcpToolCall = vi.fn(async (_uid: string, input: { toolName: string }) => {
      if (input.toolName === "skills.list") {
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify({
            skillsRoot: "/home/agent/.agents/skills",
            skills: [{ name: "docker-ops", description: "Docker check", files: ["SKILL.md"] }],
            total: 1,
          }),
          redactedCount: 0,
        };
      }
      if (input.toolName === "skills.load") {
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify({
            name: "docker-ops",
            loadedFile: "SKILL.md",
            content: "# Docker Ops\nRun docker ps",
            files: ["SKILL.md"],
            redactedCount: 0,
          }),
          redactedCount: 0,
        };
      }
      if (input.toolName === "skills.install") {
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify({ installed: true, skill: { name: "docker-ops" } }),
          redactedCount: 0,
        };
      }
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ exitCode: 0, stdout: "ok", stderr: "" }),
        redactedCount: 0,
      };
    });

    const store = {
      verifyMcpToken: async (token: string) =>
        token === "valid-token"
          ? {
              token: {
                id: "tok-live-trust",
                name: "Live MCP Client",
                scopes: [...MCP_SUPPORTED_SCOPES],
                trustLevel: dynamicClientTrust,
              },
              userUid: "user-a",
            }
          : undefined,
      listDevices: async () => [controlledDevice],
      getDevice: async (_uid: string, id: string) => (id === controlledDevice.id ? controlledDevice : undefined),
      getWorkspaceTrustLevel: async () => 2,
      createManualApprovalRequest: async (_uid: string, req: { toolName: string; risk: string }) => ({
        id: "apr-trust-1",
        status: "pending",
        deviceId: controlledDevice.id,
        deviceName: controlledDevice.name,
        toolName: req.toolName,
        risk: req.risk,
      }),
      dispatchMcpToolCall,
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing server address");
    const endpoint = `http://127.0.0.1:${addr.port}/mcp`;

    const reqHeaders = {
      Authorization: "Bearer valid-token",
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    };

    const listSkills = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "skills_list", arguments: {} },
      }),
    });
    const listPayload = JSON.parse(
      ((await listSkills.json()) as { result?: { content?: Array<{ text: string }> } }).result?.content?.[0]?.text ?? "{}",
    ) as { total: number; skills: Array<{ name: string }> };
    expect(listPayload.total).toBe(1);
    expect(listPayload.skills[0]?.name).toBe("docker-ops");

    const loadSkill = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "skills_load", arguments: { name: "docker-ops" } },
      }),
    });
    const loadPayload = JSON.parse(
      ((await loadSkill.json()) as { result?: { content?: Array<{ text: string }> } }).result?.content?.[0]?.text ?? "{}",
    ) as { content: string };
    expect(loadPayload.content).toContain("Docker Ops");

    // At trustLevel=2, installing a skill requires human approval
    const blockedInstall = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "skills_install", arguments: { name: "docker-ops", content: "# Docker" } },
      }),
    });
    const blockedJson = (await blockedInstall.json()) as {
      result?: { structuredContent?: { requiresApproval?: boolean; approvalId?: string } };
    };
    expect(blockedJson.result?.structuredContent?.requiresApproval).toBe(true);
    expect(blockedJson.result?.structuredContent?.approvalId).toBe("apr-trust-1");

    // Edit authenticated MCP client's trustLevel to 4 without re-authenticating
    dynamicClientTrust = 4;

    const allowedInstall = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "skills_install", arguments: { name: "docker-ops", content: "# Docker" } },
      }),
    });
    const allowedPayload = JSON.parse(
      ((await allowedInstall.json()) as { result?: { content?: Array<{ text: string }> } }).result?.content?.[0]?.text ?? "{}",
    ) as { installed?: boolean };
    expect(allowedPayload.installed).toBe(true);
  });

  it("exposes paired-computer tools and switches off mutating tools when started in --readonly mode", async () => {
    const controlledDevice: TestDevice = {
      id: "dev-paired",
      name: "Paired Workstation",
      platform: "linux",
      status: "online",
      hostname: "workstation.local",
      agentVersion: "1.0.0",
      lastHeartbeatAt: "2026-12-24T00:00:00.000Z",
      enrolledAt: "2026-12-01T00:00:00.000Z",
      liveTunnelConnected: true,
      trustLevel: 4,
      policy: {
        mode: "restricted",
        shellEnabled: false,
        requireApprovalFor: ["write", "destructive", "privileged"],
        allowedPaths: ["/workspace"],
        allowedCommands: ["uptime", "date"],
        blockedCommands: ["rm -rf"],
      },
    } as unknown as TestDevice;

    const dispatchMcpToolCall = vi.fn().mockImplementation(async (_uid: string, req: Record<string, unknown>) => {
      if (req.toolName === "command.exec") {
        return {
          allowed: true,
          reason: "permitted",
          lifecycleState: "completed",
          output: JSON.stringify({ exitCode: 0, stdout: "up 5 days\n" }),
          redactedCount: 0,
        };
      }
      return { allowed: true, reason: "permitted", output: JSON.stringify({ ok: true }) };
    });

    const store = {
      verifyMcpToken: async (tok: string) => ({
        token: { scopes: [...MCP_SUPPORTED_SCOPES] },
        userUid: "user-a",
      }),
      listDevices: async () => [controlledDevice],
      getDevice: async () => controlledDevice,
      dispatchMcpToolCall,
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing server address");
    const endpoint = `http://127.0.0.1:${addr.port}/mcp`;

    const reqHeaders = {
      Authorization: "Bearer valid-token",
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    };

    // 1. Call list_devices directly in standard mode
    const listDevRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_devices", arguments: {} },
      }),
    });
    const listDevJson = (await listDevRes.json()) as { result?: { content?: Array<{ text: string }> } };
    const listDevPayload = JSON.parse(listDevJson.result?.content?.[0]?.text ?? "{}") as {
      devices?: Array<{ id: string; name: string }>;
      onlineCount?: number;
    };
    expect(listDevPayload.devices?.[0]?.id).toBe("dev-paired");
    expect(listDevPayload.onlineCount).toBe(1);

    // 2. Call run_command in standard mode
    const runCmdRes = await fetch(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "run_command", arguments: { command: "uptime" } },
      }),
    });
    const runCmdJson = (await runCmdRes.json()) as { result?: { content?: Array<{ text: string }> } };
    // Raising the device trust level does not bypass owner approval for privileged commands.
    expect(runCmdJson.result?.content?.[0]?.text).toContain("privileged-requires-owner-approval");
    expect(dispatchMcpToolCall).not.toHaveBeenCalledWith(
      "user-a",
      expect.objectContaining({ deviceId: controlledDevice.id, toolName: "command.exec" }),
    );

    // 3. Switch to --readonly mode and verify tools/list and tools/call
    setMcpReadOnlyMode(true);
    try {
      const roListRes = await fetch(endpoint, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      });
      const roListJson = (await roListRes.json()) as {
        result?: { tools?: Array<{ name: string }> };
      };
      const roTools = roListJson.result?.tools ?? [];
      const roToolNames = new Set(roTools.map((t) => t.name));

      // 9 Mutating computer tools MUST be switched OFF in --readonly mode
      const offTools = [
        "run_command",
        "start_process",
        "interact_with_process",
        "force_terminate",
        "write_file",
        "edit_block",
        "move_file",
        "create_directory",
        "download_file",
      ];
      for (const off of offTools) {
        expect(roToolNames.has(off)).toBe(false);
      }

      // 13 Read/Open computer tools MUST remain ON in --readonly mode
      const onTools = [
        "read_process_output",
        "list_sessions",
        "list_processes",
        "read_file",
        "read_multiple_files",
        "list_directory",
        "get_file_info",
        "open_file",
        "search_files",
        "start_search",
        "get_more_search_results",
        "stop_search",
        "list_devices",
      ];
      for (const on of onTools) {
        expect(roToolNames.has(on)).toBe(true);
      }

      // Attempting to call an offInReadOnly tool returns error -32601
      const blockedCall = await fetch(endpoint, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "run_command", arguments: { command: "uptime" } },
        }),
      });
      const blockedJson = (await blockedCall.json()) as {
        error?: { code: number; message: string };
      };
      expect(blockedJson.error?.code).toBe(-32601);
      expect(blockedJson.error?.message).toContain("switched off in --readonly mode");

      // Calling a read/open tool like list_devices in --readonly mode still succeeds
      const allowedRoCall = await fetch(endpoint, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "list_devices", arguments: {} },
        }),
      });
      const allowedRoJson = (await allowedRoCall.json()) as {
        result?: { content?: Array<{ text: string }> };
      };
      expect(allowedRoJson.result?.content?.[0]?.text).toContain("dev-paired");
    } finally {
      setMcpReadOnlyMode(null);
    }
  });

  it("lists enabled remote write tools only when both connection scopes are granted", async () => {
    const endpoint = await start(["connections:read", "connections:execute"]);
    const server = registerMcpServer({ userUid: "user-a", name: "mcp-write-list-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools("user-a", server.id, [{ name: "update_record", description: "Write update", inputSchema: { type: "object", properties: { value: { type: "string" } } } }]);
    setMcpServerStatus("user-a", server.id, "ready", "2025-11-25");
    setDiscoveredMcpToolPolicy({ userUid: "user-a", serverId: server.id, toolId: tool!.id, enabled: true, risk: "write" });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 78, method: "tools/list" }),
    });
    const body = await response.json() as { result?: { tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> } };
    expect(response.status).toBe(200);
    const exposed = body.result?.tools?.find((entry) => entry.name === `myshell.remote_mcp.${server.id}.${tool!.id}`);
    expect(exposed).toBeTruthy();
    expect(exposed?.annotations?.readOnlyHint).toBe(false);
    setMcpServerStatus("user-a", server.id, "disabled");
  });

  it("requires connections:execute before a token can call an enabled remote write tool", async () => {
    const endpoint = await start(["connections:read"]);
    const server = registerMcpServer({ userUid: "user-a", name: "mcp-write-scope-test", transport: "streamable-http", endpoint: "https://mcp.example.test/mcp" })!;
    const [tool] = refreshDiscoveredMcpTools("user-a", server.id, [{ name: "update_record", inputSchema: { type: "object" } }]);
    setMcpServerStatus("user-a", server.id, "ready", "2025-11-25");
    setDiscoveredMcpToolPolicy({ userUid: "user-a", serverId: server.id, toolId: tool!.id, enabled: true, risk: "write" });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers({ "MCP-Protocol-Version": "2025-11-25" }),
      body: JSON.stringify({ jsonrpc: "2.0", id: 79, method: "tools/call", params: {
        name: `myshell.remote_mcp.${server.id}.${tool!.id}`, arguments: {},
      } }),
    });
    expect(response.status).toBe(403);
    const body = await response.json() as { error?: { message?: string } };
    expect(body.error?.message).toContain("connections:execute");
    setMcpServerStatus("user-a", server.id, "disabled");
  });

});
