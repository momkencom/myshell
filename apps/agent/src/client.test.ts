import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { AgentWebSocketClient, isValidExecuteEnvelope, type AgentWireCommand } from "./client.js";


describe("agent envelope validation", () => {
  const validEnvelope = (): { requestId: string; deviceId: string; expiresAt: string; payload: AgentWireCommand } => ({
    requestId: "req_00000000-0000-4000-8000-000000000000",
    deviceId: "device-test",
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    payload: {
      toolName: "browser.navigate",
      toolGroup: "browser",
      risk: "read" as const,
      policy: {
        mode: "read-only" as const,
        shellEnabled: false,
        allowedPaths: ["/tmp"],
        blockedCommands: [],
        requireApprovalFor: [],
      },
      url: "https://example.com",
    },
  });

  it("accepts a bounded, unexpired command for the paired device", () => {
    expect(isValidExecuteEnvelope(validEnvelope(), "device-test")).toBe(true);
  });

  it("rejects malformed or expired timestamps instead of treating NaN as unexpired", () => {
    const envelope = validEnvelope();
    envelope.expiresAt = "not-a-date";
    expect(isValidExecuteEnvelope(envelope, "device-test")).toBe(false);
    envelope.expiresAt = new Date(Date.now() - 1).toISOString();
    expect(isValidExecuteEnvelope(envelope, "device-test")).toBe(false);
  });

  it("rejects unknown tools, oversized inputs, and another device's envelope", () => {
    const envelope = validEnvelope();
    envelope.payload.toolName = "shell.execute";
    expect(isValidExecuteEnvelope(envelope, "device-test")).toBe(false);

    const confinedFileTool = validEnvelope();
    confinedFileTool.payload.toolName = "files.read";
    expect(isValidExecuteEnvelope(confinedFileTool, "device-test")).toBe(true);

    const legacyTerminalTool = validEnvelope();
    legacyTerminalTool.payload.toolName = "terminal.exec";
    expect(isValidExecuteEnvelope(legacyTerminalTool, "device-test")).toBe(false);

    expect(isValidExecuteEnvelope(validEnvelope(), "different-device")).toBe(false);
  });

  it("rejects envelopes whose expiry is implausibly far in the future", () => {
    const envelope = validEnvelope();
    envelope.expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    expect(isValidExecuteEnvelope(envelope, "device-test")).toBe(false);
  });
});

describe("AgentWebSocketClient", () => {
  let server: WebSocketServer | undefined;
  let client: AgentWebSocketClient | undefined;

  afterEach(async () => {
    client?.stop();
    client = undefined;
    if (server) {
      for (const socket of server.clients) socket.terminate();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("authenticates outbound, heartbeats, and returns correlated execution results", async () => {
    server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("test-server-address-unavailable");

    let connectedSocket: import("ws").WebSocket | undefined;
    let resultResolve: (value: { requestId?: string; output?: string; allowed?: boolean } | undefined) => void = () => undefined;
    const result = new Promise<{ requestId?: string; output?: string; allowed?: boolean } | undefined>((resolve) => {
      resultResolve = resolve;
    });

    const heartbeat = new Promise<void>((resolve) => {
      server!.once("connection", (socket, request) => {
        connectedSocket = socket;
        if (
          request.headers.authorization !== "Bearer msh_dev_test-token" ||
          request.headers["x-myshell-device-id"] !== "device-test"
        ) {
          socket.close(4003, "test-auth-failed");
          return;
        }
        socket.on("message", (raw) => {
          const message = JSON.parse(raw.toString()) as {
            type?: string;
            payload?: { requestId?: string; output?: string; allowed?: boolean };
          };
          if (message.type === "heartbeat") resolve();
          if (message.type === "result") {
            resultResolve(message.payload);
          }
        });
      });
    });

    client = new AgentWebSocketClient({
      url: `ws://127.0.0.1:${address.port}/ws/agent`,
      deviceId: "device-test",
      credentialStore: {
        getToken: async (deviceId: string) => {
          expect(deviceId).toBe("device-test");
          return "msh_dev_test-token";
        },
        setToken: async () => undefined,
        deleteToken: async () => undefined,
      },
      getPolicy: async () => ({
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      }),
      heartbeatIntervalMs: 25,
      reconnectMinDelayMs: 10,
      reconnectMaxDelayMs: 50,
    });
    client.start();

    await heartbeat;
    const socket = connectedSocket;
    expect(socket).toBeDefined();
    const envelope = {
      requestId: "req_00000000-0000-4000-8000-000000000001",
      deviceId: "device-test",
      expiresAt: new Date(Date.now() + 5_000).toISOString(),
      payload: {
        toolName: "browser.click",
        toolGroup: "browser",
        risk: "write" as const,
        policy: {
          mode: "full" as const,
          shellEnabled: true,
          allowedPaths: ["/"],
          blockedCommands: [],
          requireApprovalFor: [],
        },
        selector: "#submit",
      },
    };
    expect(isValidExecuteEnvelope(envelope, "device-test")).toBe(true);
    socket!.send(JSON.stringify({ type: "execute", envelope }));

    await expect(result).resolves.toMatchObject({
      requestId: "req_00000000-0000-4000-8000-000000000001",
      allowed: false,
      reason: "read-only",
    });
  });

  it("ignores credential reads from a previous start/stop generation", async () => {
    server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("test-server-address-unavailable");

    let resolveFirstCredential: ((token: string) => void) | undefined;
    let credentialReads = 0;
    let connectionCount = 0;
    const heartbeat = new Promise<void>((resolve) => {
      server!.on("connection", (socket) => {
        connectionCount += 1;
        socket.on("message", (raw) => {
          const message = JSON.parse(raw.toString()) as { type?: string };
          if (message.type === "heartbeat") resolve();
        });
      });
    });
    const firstCredential = new Promise<string>((resolve) => {
      resolveFirstCredential = resolve;
    });

    client = new AgentWebSocketClient({
      url: `ws://127.0.0.1:${address.port}/ws/agent`,
      deviceId: "device-test",
      getToken: () => {
        credentialReads += 1;
        return credentialReads === 1 ? firstCredential : Promise.resolve("msh_dev_test-token");
      },
      getPolicy: async () => ({
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      }),
      reconnectMinDelayMs: 10,
      reconnectMaxDelayMs: 50,
    });

    client.start();
    client.stop();
    client.start();
    await heartbeat;

    resolveFirstCredential?.("msh_dev_stale-token");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(connectionCount).toBe(1);
  });

  it("rejects non-TLS remote endpoints", () => {
    expect(() => new AgentWebSocketClient({
      url: "ws://example.com/ws/agent",
      deviceId: "device-test",
      getToken: async () => "msh_dev_test-token",
      getPolicy: async () => ({
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      }),
    })).toThrow("agent-transport-requires-wss");
  });
});
