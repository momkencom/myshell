import { describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { RelayCoordinator } from "./index.js";

function mockSocket() {
  const socket = {
    readyState: 1,
    send: vi.fn((_data: string, callback?: (error?: Error) => void) => callback?.()),
    close: vi.fn(function (this: { readyState: number }) { this.readyState = 3; }),
    terminate: vi.fn(),
  };
  return socket as unknown as WebSocket & {
    close: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  };
}

describe("RelayCoordinator device lifecycle", () => {
  it("disconnects and unregisters a revoked device", () => {
    const relay = new RelayCoordinator();
    const socket = mockSocket();
    relay.registerAgentSocket("device-a", "user-a", socket);

    expect(relay.hasLiveAgent("device-a")).toBe(true);
    expect(relay.disconnectAgent("device-a")).toBe(true);
    expect(relay.hasLiveAgent("device-a")).toBe(false);
    expect(socket.close).toHaveBeenCalledWith(4003, "device-revoked");
    expect(relay.disconnectAgent("device-a")).toBe(false);
  });

  it("settles pending dispatches immediately when the agent WebSocket closes", async () => {
    const relay = new RelayCoordinator();
    const socket = mockSocket();
    relay.registerAgentSocket("device-a", "user-a", socket);

    const dispatch = relay.dispatchToLiveAgent(
      relay.createEnvelope("device-a", {
        toolName: "files.list",
        toolGroup: "files",
        risk: "read",
        policy: { mode: "read-only", shellEnabled: false, allowedPaths: [], blockedCommands: [], requireApprovalFor: [] },
      }),
      10_000,
    );

    relay.unregisterAgentSocket("device-a", socket);
    const result = await dispatch;

    expect(result.lifecycleState).toBe("unknown");
    expect(result.error).toBe("agent-websocket-disconnected");
  });

  it("cancels only pending work for the disconnected device", async () => {
    const relay = new RelayCoordinator();
    const socketA = mockSocket();
    const socketB = mockSocket();
    relay.registerAgentSocket("device-a", "user-a", socketA);
    relay.registerAgentSocket("device-b", "user-b", socketB);

    const dispatchA = relay.dispatchToLiveAgent(
      relay.createEnvelope("device-a", {
        toolName: "files.list",
        toolGroup: "files",
        risk: "read",
        policy: { mode: "read-only", shellEnabled: false, allowedPaths: [], blockedCommands: [], requireApprovalFor: [] },
      }),
    );
    const dispatchB = relay.dispatchToLiveAgent(
      relay.createEnvelope("device-b", {
        toolName: "files.list",
        toolGroup: "files",
        risk: "read",
        policy: { mode: "read-only", shellEnabled: false, allowedPaths: [], blockedCommands: [], requireApprovalFor: [] },
      }),
    );
    const sent = JSON.parse(socketB.send.mock.calls[0]?.[0] as string) as {
      envelope: { requestId: string };
    };
    const response = {
      requestId: sent.envelope.requestId,
      allowed: true,
      reason: "read-only",
      redactedCount: 0,
    };
    relay.handleAgentResponse("device-a", { ...response, allowed: false, reason: "wrong-device" });
    relay.handleAgentResponse("device-b", response);

    relay.disconnectAgent("device-a");
    const [resultA, resultB] = await Promise.all([dispatchA, dispatchB]);

    expect(resultA.error).toBe("device-revoked");
    expect(resultA.lifecycleState).toBe("unknown");
    expect(resultB.error).toBeUndefined();
    expect(resultB.lifecycleState).toBe("completed");
  });
});

describe("RelayCoordinator device reconnect lifecycle", () => {
  it("notifies reconnect listeners only after registering the live socket", () => {
    const relay = new RelayCoordinator();
    const socket = mockSocket();
    const connected: string[] = [];
    const off = relay.onDeviceConnect((deviceId) => {
      connected.push(deviceId);
      expect(relay.hasLiveAgent(deviceId)).toBe(true);
    });

    relay.registerAgentSocket("device-reconnected", "user-a", socket);
    expect(connected).toEqual(["device-reconnected"]);

    off();
    relay.unregisterAgentSocket("device-reconnected", socket);
    relay.registerAgentSocket("device-reconnected", "user-a", mockSocket());
    expect(connected).toEqual(["device-reconnected"]);
  });
});

describe("RelayCoordinator pingAgent", () => {
  function pingableSocket(behavior: "pong" | "timeout" | "error") {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const socket = {
      readyState: 1,
      send: vi.fn((_data: string, cb?: (error?: Error) => void) => cb?.()),
      close: vi.fn(function (this: { readyState: number }) { this.readyState = 3; }),
      terminate: vi.fn(),
      on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      }),
      once: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      }),
      off: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        listeners.set(event, list.filter((item) => item !== fn));
      }),
      ping: vi.fn((data: Buffer, _mask?: boolean, cb?: (err?: Error) => void) => {
        if (behavior === "error") {
          cb?.(new Error("socket-write-failed"));
          return;
        }
        cb?.();
        if (behavior === "pong") {
          setTimeout(() => {
            for (const fn of [...(listeners.get("pong") ?? [])]) {
              fn(data);
            }
          }, 5);
        }
      }),
    };
    return socket as unknown as WebSocket;
  }

  it("reports disconnected when no live socket is registered", async () => {
    const relay = new RelayCoordinator();
    const res = await relay.pingAgent("missing-device");
    expect(res.ok).toBe(false);
    expect(res.liveTunnelConnected).toBe(false);
    expect(res.error).toBe("agent-websocket-not-connected");
  });

  it("measures round-trip latency on matching pong payload and records history", async () => {
    const relay = new RelayCoordinator();
    relay.registerAgentSocket("device-ping", "user-a", pingableSocket("pong"));
    const res = await relay.pingAgent("device-ping", 500);
    expect(res.ok).toBe(true);
    expect(res.liveTunnelConnected).toBe(true);
    expect(typeof res.latencyMs).toBe("number");
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    expect(res.connectedAt).toBeTruthy();

    const res2 = await relay.pingAgent("device-ping", 500);
    expect(res2.ok).toBe(true);
    expect(res2.latencyHistory?.length).toBe(2);
    expect(relay.getAgentLatency("device-ping").samples.length).toBe(2);
    expect(relay.getAgentLatency("device-ping").lastLatencyMs).toBe(res2.latencyMs);
  });

  it("times out when pong is not received within window", async () => {
    const relay = new RelayCoordinator();
    relay.registerAgentSocket("device-slow", "user-a", pingableSocket("timeout"));
    const res = await relay.pingAgent("device-slow", 25);
    expect(res.ok).toBe(false);
    expect(res.liveTunnelConnected).toBe(true);
    expect(res.error).toBe("ping-timeout");
  });

  it("reports ping-failed when socket.ping returns an error", async () => {
    const relay = new RelayCoordinator();
    relay.registerAgentSocket("device-err", "user-a", pingableSocket("error"));
    const res = await relay.pingAgent("device-err", 500);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("ping-failed");
  });
});

describe("RelayCoordinator tunnel stream multiplexing", () => {
  it("routes tunnel_stream frames to the registered tunnel listener and forwards outbound frames", () => {
    const relay = new RelayCoordinator();
    const socket = mockSocket();
    relay.registerAgentSocket("device-tun", "user-a", socket);

    const received: Array<{ deviceId: string; type: string; chunkBase64?: string }> = [];
    const unsubscribe = relay.registerTunnelStreamListener("tun_1", (deviceId, frame) => {
      received.push({
        deviceId,
        type: frame.type,
        ...(frame.chunkBase64 ? { chunkBase64: frame.chunkBase64 } : {}),
      });
    });

    const sentOk = relay.sendTunnelStreamFrame("device-tun", {
      type: "tunnel_stream_open",
      tunnelId: "tun_1",
      streamId: "s_1",
    });
    expect(sentOk).toBe(true);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(socket.send.mock.calls[0]?.[0] as string)).toEqual({
      type: "tunnel_stream_open",
      tunnelId: "tun_1",
      streamId: "s_1",
    });

    relay.handleTunnelStreamMessage("device-tun", {
      type: "tunnel_stream_data",
      tunnelId: "tun_1",
      streamId: "s_1",
      chunkBase64: "aGVsbG8=",
    });
    expect(received).toEqual([
      { deviceId: "device-tun", type: "tunnel_stream_data", chunkBase64: "aGVsbG8=" },
    ]);

    unsubscribe();
    relay.handleTunnelStreamMessage("device-tun", {
      type: "tunnel_stream_close",
      tunnelId: "tun_1",
      streamId: "s_1",
    });
    expect(received).toHaveLength(1);
  });

  it("notifies disconnect listeners on unregisterAgentSocket and disconnectAgent", () => {
    const relay = new RelayCoordinator();
    const s1 = mockSocket();
    const s2 = mockSocket();
    relay.registerAgentSocket("dev-1", "user-a", s1);
    relay.registerAgentSocket("dev-2", "user-a", s2);

    const disconnected: string[] = [];
    const off = relay.onDeviceDisconnect((devId) => {
      disconnected.push(devId);
    });

    relay.unregisterAgentSocket("dev-1", s1);
    relay.disconnectAgent("dev-2", "revoked");
    expect(disconnected).toEqual(["dev-1", "dev-2"]);

    off();
    relay.registerAgentSocket("dev-3", "user-a", mockSocket());
    relay.disconnectAgent("dev-3");
    expect(disconnected).toEqual(["dev-1", "dev-2"]);
  });
});


