import { generateKeyPairSync, sign } from "node:crypto";
import type { Request } from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { db, deviceVerifications, users } from "@myshell/database";
import { eq } from "drizzle-orm";
import { MyShellStore } from "../store/myshell.store.js";
import { DeviceVerificationController } from "./device-verification.controller.js";

function makeReq(ip = "203.0.113.10", host = "shell.momken.com"): Request {
  return {
    ip,
    secure: true,
    protocol: "https",
    socket: { remoteAddress: ip },
    get(name: string) {
      const k = name.toLowerCase();
      if (k === "host") return host;
      if (k === "x-forwarded-host") return host;
      if (k === "x-forwarded-proto") return "https";
      return undefined;
    },
  } as unknown as Request;
}

function makeEd25519RawPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const rawPub = spki.subarray(spki.length - 32);
  return {
    publicKeyBase64: rawPub.toString("base64"),
    signNonce(nonceBase64: string): string {
      return sign(null, Buffer.from(nonceBase64, "base64"), privateKey).toString("base64");
    },
  };
}

let store: MyShellStore;
let controller: DeviceVerificationController;
const testUid = "device-verify-test-user";

beforeEach(() => {
  process.env["MYSHELL_VAULT_KEY"] ||= "test-only-vault-key-32-bytes-minimum-123456";
  db.insert(users)
    .values({ uid: testUid, email: `${testUid}@example.test` })
    .onConflictDoNothing()
    .run();
  store = new MyShellStore();
  controller = new DeviceVerificationController(store);
});

describe("DeviceVerificationController", () => {
  it("completes web URL + QR verification with Ed25519 proof-of-possession", async () => {
    const req = makeReq("198.51.100.1");
    const kp = makeEd25519RawPair();

    const started = await controller.startVerification(req, {
      name: "edge-node-01",
      hostname: "edge-01.internal",
      platform: "linux",
      arch: "amd64",
      publicKey: kp.publicKeyBase64,
      verificationMethod: "qr_code",
    });
    expect(started.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4,5}$/);
    expect(started.verificationUrl).toContain(encodeURIComponent(started.userCode));
    expect(started.publicKeyFingerprint).toMatch(/^SHA256:/);

    const pendingPoll = await controller.pollVerification(req, { deviceCode: started.deviceCode });
    expect(pendingPoll.status).toBe("pending");

    const lookedUp = controller.lookupVerification(started.userCode);
    expect(lookedUp.verification.hostname).toBe("edge-01.internal");
    expect(lookedUp.verification.verificationMethod).toBe("qr_code");

    const approved = await controller.approveVerification(testUid, {
      code: started.userCode,
      name: "Edge Node One",
    });
    expect(approved.device.name).toBe("Edge Node One");
    expect(approved.device.verificationMethod).toBe("qr_code");

    const challengePoll = await controller.pollVerification(req, { deviceCode: started.deviceCode });
    expect(challengePoll.status).toBe("challenge_required");
    expect(challengePoll.challengeNonce).toBeTruthy();

    // Bad signature rejected
    const otherKp = makeEd25519RawPair();
    await expect(
      controller.pollVerification(req, {
        deviceCode: started.deviceCode,
        signature: otherKp.signNonce(challengePoll.challengeNonce!),
      }),
    ).rejects.toThrow();

    // Valid signature returns agent token once, then consumed
    const finalPoll = await controller.pollVerification(req, {
      deviceCode: started.deviceCode,
      signature: kp.signNonce(challengePoll.challengeNonce!),
    });
    expect(finalPoll.status).toBe("approved");
    expect(finalPoll.deviceId).toBe(approved.device.id);
    expect(finalPoll.agentToken).toBeTruthy();

    const replayPoll = await controller.pollVerification(req, { deviceCode: started.deviceCode });
    expect(replayPoll.status).toBe("consumed");
  });

  it("supports denying a pending verification request", async () => {
    const req = makeReq("198.51.100.2");
    const started = await controller.startVerification(req, {
      hostname: "untrusted.local",
      platform: "linux",
    });
    const denied = controller.denyVerification(testUid, { code: started.userCode });
    expect(denied.verification.status).toBe("denied");

    const poll = await controller.pollVerification(req, { deviceCode: started.deviceCode });
    expect(poll.status).toBe("denied");
  });

  it("manages setup-key lifecycle, maxUses exhaustion, and revocation", async () => {
    const req = makeReq("198.51.100.3");
    const created = controller.createSetupKey(testUid, {
      label: "CI Runner Key",
      targetPlatform: "linux",
      maxUses: 1,
      expiresInHours: 12,
    });
    expect(created.plaintextKey).toMatch(/^msh_setup_/);

    const listed = controller.listSetupKeys(testUid);
    expect(listed.setupKeys.some((k) => k.id === created.setupKey.id)).toBe(true);

    const enrolled = await controller.enrollWithSetupKey(req, {
      setupKey: created.plaintextKey,
      name: "ci-runner-1",
      hostname: "ci-1.internal",
      platform: "linux",
      agentVersion: "1.0.0-go",
    });
    expect(enrolled.agentToken).toBeTruthy();
    expect(enrolled.device.verificationMethod).toBe("setup_key");

    // Exhausted setup key rejected
    await expect(
      controller.enrollWithSetupKey(req, {
        setupKey: created.plaintextKey,
        name: "ci-runner-2",
        hostname: "ci-2.internal",
        platform: "linux",
      }),
    ).rejects.toThrow();

    // Revocation works on a fresh key
    const created2 = controller.createSetupKey(testUid, {
      label: "Revoke Test",
      targetPlatform: "linux",
      maxUses: 5,
    });
    const rev = controller.revokeSetupKey(testUid, created2.setupKey.id);
    expect(rev.revoked).toBe(true);

    await expect(
      controller.enrollWithSetupKey(req, {
        setupKey: created2.plaintextKey,
        hostname: "blocked.local",
        platform: "linux",
      }),
    ).rejects.toThrow();
  });

  it("verifies headless agent tokens and standalone Ed25519 key challenges with replay protection", async () => {
    const req = makeReq("198.51.100.4");
    const kp = makeEd25519RawPair();

    const { device, agentToken } = await store.enrollDeviceForWorkspace(testUid, {
      name: "headless-node",
      hostname: "headless.internal",
      platform: "linux",
      agentVersion: "1.0.0-go",
      verificationMethod: "token",
      actor: testUid,
    });

    const tokenRes = await controller.verifyHeadlessToken(req, `Bearer ${agentToken}`, {
      publicKey: kp.publicKeyBase64,
    });
    expect(tokenRes.verified).toBe(true);
    expect(tokenRes.device.id).toBe(device.id);

    const replacementKey = makeEd25519RawPair();
    await expect(controller.verifyHeadlessToken(req, `Bearer ${agentToken}`, {
      publicKey: replacementKey.publicKeyBase64,
    })).rejects.toThrow();

    const ch = await controller.createKeyChallenge(req, { deviceId: device.id });
    expect(ch.challengeNonce).toBeTruthy();

    // Wrong signature rejected
    const wrongKp = makeEd25519RawPair();
    await expect(
      controller.verifyKeyChallenge(req, {
        challengeId: ch.challengeId,
        signature: wrongKp.signNonce(ch.challengeNonce!),
      }),
    ).rejects.toThrow();

    // Valid signature accepted once
    const verified = await controller.verifyKeyChallenge(req, {
      challengeId: ch.challengeId,
      signature: kp.signNonce(ch.challengeNonce!),
    });
    expect(verified.verified).toBe(true);
    expect(verified.deviceId).toBe(device.id);

    // Replayed challenge rejected
    await expect(
      controller.verifyKeyChallenge(req, {
        challengeId: ch.challengeId,
        signature: kp.signNonce(ch.challengeNonce!),
      }),
    ).rejects.toThrow();
  });

  it("rejects expired standalone PoP challenges", async () => {
    const req = makeReq("198.51.100.5");
    const kp = makeEd25519RawPair();
    const { device } = await store.enrollDeviceForWorkspace(testUid, {
      name: "expired-proof-node",
      hostname: "expired-proof.internal",
      platform: "linux",
      agentVersion: "1.0.0-go",
      verificationMethod: "token",
      publicKey: kp.publicKeyBase64,
      actor: testUid,
    });
    const challenge = await controller.createKeyChallenge(req, { deviceId: device.id });
    db.update(deviceVerifications)
      .set({ challengeExpiresAt: new Date(Date.now() - 1_000).toISOString() })
      .where(eq(deviceVerifications.id, challenge.challengeId))
      .run();

    const rejection = await controller.verifyKeyChallenge(req, {
      challengeId: challenge.challengeId,
      signature: kp.signNonce(challenge.challengeNonce),
    }).then(
      () => { throw new Error("expected expired challenge to be rejected"); },
      (error: unknown) => error,
    );
    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as { getResponse?: () => unknown }).getResponse?.()).toEqual({
      error: "challenge-expired",
    });
  });

  it("allows only one concurrent verification of a PoP challenge", async () => {
    const req = makeReq("198.51.100.6");
    const kp = makeEd25519RawPair();
    const { device } = await store.enrollDeviceForWorkspace(testUid, {
      name: "concurrent-proof-node",
      hostname: "concurrent-proof.internal",
      platform: "linux",
      agentVersion: "1.0.0-go",
      verificationMethod: "token",
      publicKey: kp.publicKeyBase64,
      actor: testUid,
    });
    const challenge = await controller.createKeyChallenge(req, { deviceId: device.id });
    const signature = kp.signNonce(challenge.challengeNonce);

    const results = await Promise.allSettled([
      controller.verifyKeyChallenge(req, { challengeId: challenge.challengeId, signature }),
      controller.verifyKeyChallenge(req, { challengeId: challenge.challengeId, signature }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });

  it("pairs and re-pairs a device using 9-character codes like 2HYD-3DJD3", async () => {
    const pairSession = await store.createPairingSession(testUid, {
      label: "code-paired-node",
      targetPlatform: "linux",
    });
    expect(pairSession.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{5}$/);

    const compact = pairSession.code.replace(/-/g, "").toLowerCase();
    const enrolled = await store.enrollAgent({
      code: compact,
      name: "code-paired-node",
      hostname: "node.internal",
      platform: "linux",
    });
    expect(enrolled.error).toBeUndefined();
    expect(enrolled.repaired).toBeFalsy();
    expect(enrolled.device?.id).toBeTruthy();
    const firstToken = enrolled.agentToken;
    const deviceId = enrolled.device!.id;

    const repairSession = await store.createPairingSession(testUid, {
      label: enrolled.device!.name,
      targetPlatform: enrolled.device!.platform,
      repairDeviceId: deviceId,
    });
    expect(repairSession.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{5}$/);
    expect(repairSession.repairDeviceId).toBe(deviceId);

    const repaired = await store.enrollAgent({
      code: repairSession.code.replace(/-/g, "").toLowerCase(),
      hostname: "node.internal",
      platform: "linux",
    });
    expect(repaired.error).toBeUndefined();
    expect(repaired.repaired).toBe(true);
    expect(repaired.device?.id).toBe(deviceId);
    expect(repaired.agentToken).toBeTruthy();
    expect(repaired.agentToken).not.toBe(firstToken);
  });
});
