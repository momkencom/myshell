import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPairingSession, consumePairingSession, type PairingStore } from "./pairing-lifecycle.js";

const pepper = "pairing-pepper-with-at-least-thirty-two-bytes";
const credentialPepper = "credential-pepper-with-at-least-thirty-two-bytes";

function makeStore(): PairingStore {
  return {
    createSession: vi.fn(async (input) => ({ id: "session-1", expiresAt: input.expiresAt })),
    consumeAndEnroll: vi.fn(async () => ({ status: "consumed" as const, deviceId: "device-1" })),
  };
}

describe("pairing lifecycle", () => {
  let store: PairingStore;
  beforeEach(() => { store = makeStore(); });

  it("creates a short-lived session and persists only the HMAC digest", async () => {
    const result = await createPairingSession(store, {
      organizationId: "org-1", userId: "user-1", pepper, now: new Date("2026-12-12T12:00:00Z"),
    });
    expect(result.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/);
    expect(result.expiresAt.toISOString()).toBe("2026-12-12T12:05:00.000Z");
    const saved = vi.mocked(store.createSession).mock.calls[0]![0];
    expect(saved.codeHash).not.toBe(result.code);
    expect(saved.codeHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects a pairing session lifetime longer than five minutes", async () => {
    await expect(createPairingSession(store, {
      organizationId: "org-1", userId: "user-1", pepper, ttlMs: 300001,
    })).rejects.toThrow("Pairing session lifetime must be between 1 and 300000 ms.");
  });

  it("atomically consumes a valid code and returns a one-time device credential", async () => {
    const created = await createPairingSession(store, {
      organizationId: "org-1", userId: "user-1", pepper,
      now: new Date("2026-12-12T12:00:00Z"),
    });
    const result = await consumePairingSession(store, {
      sessionId: created.sessionId, code: created.code, pepper, credentialPepper, organizationId: "org-1",
      deviceName: "Build host", platform: "linux",
      now: new Date("2026-12-12T12:01:00Z"),
    });
    expect(result.status).toBe("consumed");
    if (result.status === "consumed") {
      expect(result.deviceId).toBe("device-1");
      expect(result.credential).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(store.consumeAndEnroll).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-1", deviceName: "Build host", platform: "linux",
      maxAttempts: 5, sessionId: "session-1", codeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      credentialHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
  });

  it("does not issue credentials when the store rejects or expires the code", async () => {
    vi.mocked(store.consumeAndEnroll).mockResolvedValue({ status: "invalid" });
    const result = await consumePairingSession(store, {
      sessionId: "session-1", code: "23456789ABCD", pepper, credentialPepper, organizationId: "org-1",
      deviceName: "Host", platform: "windows",
    });
    expect(result).toEqual({ status: "invalid" });
  });

  it("rejects malformed codes before touching persistence", async () => {
    const result = await consumePairingSession(store, {
      sessionId: "session-1", code: "bad", pepper, credentialPepper, organizationId: "org-1",
      deviceName: "Host", platform: "darwin",
    });
    expect(result).toEqual({ status: "invalid" });
    expect(store.consumeAndEnroll).not.toHaveBeenCalled();
  });
});
