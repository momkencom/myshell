import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import http from "node:http";
import type { MyShellStore } from "../store/myshell.store.js";
import { createMcpHttpHandler } from "./mcp-http.handler.js";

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
} as unknown as TestDevice;

function createServer(scopes = ["devices:read"]) {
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

  it("initializes a stateless MCP session without minting a session id", async () => {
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
    expect(response.headers.get("mcp-session-id")).toBeNull();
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

  it("rejects GET and DELETE because this endpoint is stateless POST-only", async () => {
    const endpoint = await start();
    const getResponse = await fetch(endpoint, { headers: headers() });
    const deleteResponse = await fetch(endpoint, { method: "DELETE", headers: headers() });
    expect(getResponse.status).toBe(405);
    expect(deleteResponse.status).toBe(405);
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
});
