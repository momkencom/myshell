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
    relay.handleAgentResponse({
      requestId: sent.envelope.requestId,
      allowed: true,
      reason: "read-only",
      redactedCount: 0,
    });

    relay.disconnectAgent("device-a");
    const [resultA, resultB] = await Promise.all([dispatchA, dispatchB]);

    expect(resultA.error).toBe("device-revoked");
    expect(resultA.lifecycleState).toBe("unknown");
    expect(resultB.error).toBeUndefined();
    expect(resultB.lifecycleState).toBe("completed");
  });
});
