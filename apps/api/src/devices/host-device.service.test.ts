import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { db, devices, users } from "@myshell/database";
import { eq } from "drizzle-orm";
import { MyShellStore } from "../store/myshell.store.js";
import {
  buildHostDeviceId,
  detectHostPlatform,
  getHostMachineInfo,
  getDefaultHostPaths,
  HostDeviceService,
  isHostDeviceAllowed,
} from "./host-device.service.js";

describe("HostDeviceService", () => {
  const createdUids: string[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const uid of createdUids.splice(0)) {
      await db.delete(devices).where(eq(devices.userUid, uid));
      await db.delete(users).where(eq(users.uid, uid));
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps default host filesystem roots scoped on every platform", () => {
    expect(getDefaultHostPaths("linux")).toEqual(["/srv/myshell-ro", "/var/log"]);
    expect(getDefaultHostPaths("darwin")).toEqual(["/Users/shared/myshell-ro"]);
    expect(getDefaultHostPaths("windows")).toEqual(["C:/Users/Public/myshell-ro"]);
    for (const platform of ["linux", "darwin", "windows"] as const) {
      const roots = getDefaultHostPaths(platform);
      expect(roots).not.toContain("/");
      expect(roots).not.toContain("C:/");
      expect(roots).not.toContain("*");
      expect(roots).not.toContain(process.cwd());
    }
  });

  it("maps platforms, produces deterministic IDs, and gates access by admin or env flag", () => {
    expect(detectHostPlatform("linux")).toBe("linux");
    expect(detectHostPlatform("darwin")).toBe("darwin");
    expect(detectHostPlatform("win32")).toBe("windows");

    const idA = buildHostDeviceId("u1", "srv-1", "linux", "x64");
    const idB = buildHostDeviceId("u1", "srv-1", "linux", "x64");
    const idC = buildHostDeviceId("u2", "srv-1", "linux", "x64");
    expect(idA).toBe(idB);
    expect(idA).not.toBe(idC);
    expect(idA).toMatch(/^dev-host-[a-f0-9]{12}$/);

    expect(isHostDeviceAllowed({ isAdmin: true }, {})).toBe(true);
    expect(isHostDeviceAllowed({ isAdmin: false }, {})).toBe(false);
    expect(isHostDeviceAllowed({ isAdmin: false }, { MYSHELL_ALLOW_HOST_DEVICE: "true" })).toBe(true);

    const machine = getHostMachineInfo();
    expect(machine.hostname.length).toBeGreaterThan(0);
    expect(machine.cpus).toBeGreaterThan(0);
    expect(machine.totalMemMb).toBeGreaterThan(0);
  });

  it("rejects non-admin enrollment when MYSHELL_ALLOW_HOST_DEVICE is not enabled", async () => {
    const store = new MyShellStore();
    const service = new HostDeviceService(store);
    await expect(
      service.enrollHostDevice({ uid: "non-admin-uid", isAdmin: false }, { connectTunnel: false }),
    ).rejects.toThrow();
  });

  it("enrolls the current host device idempotently with real metrics and private credentials", async () => {
    const uid = `usr-host-test-${crypto.randomUUID().slice(0, 8)}`;
    createdUids.push(uid);
    await db.insert(users).values({
      uid,
      email: `${uid}@local.myshell`,
      role: "admin",
      passwordHash: "test-hash",
      createdAt: new Date().toISOString(),
    });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-host-svc-"));
    tempDirs.push(tmp);
    const credFile = path.join(tmp, ".host-agent.json");
    const policyFile = path.join(tmp, ".host-agent-policy.json");

    const store = new MyShellStore();
    const service = new HostDeviceService(store);

    const first = await service.enrollHostDevice(
      { uid, isAdmin: true },
      { name: "Primary Host", connectTunnel: false, credFile, policyFile },
    );
    expect(first.reconnected).toBe(false);
    expect(first.device.name).toBe("Primary Host");
    expect(first.device.region).toBe("local-host");
    expect(first.device.policy.mode).toBe("read-only");
    expect(first.device.policy.shellEnabled).toBe(false);
    expect(fs.existsSync(credFile)).toBe(true);
    expect(fs.existsSync(policyFile)).toBe(true);

    const saved = JSON.parse(fs.readFileSync(credFile, "utf8")) as {
      deviceId: string;
      agentToken: string;
    };
    expect(saved.deviceId).toBe(first.device.id);
    expect(saved.agentToken.startsWith("msh_dev_")).toBe(true);

    const second = await service.enrollHostDevice(
      { uid, isAdmin: true },
      { connectTunnel: false, credFile, policyFile },
    );
    expect(second.reconnected).toBe(true);
    expect(second.device.id).toBe(first.device.id);

    const status = await service.getHostDeviceStatus({ uid, isAdmin: true });
    expect(status.allowed).toBe(true);
    expect(status.enrolled).toBe(true);
    expect(status.device?.id).toBe(first.device.id);

    const autoMissing = await service.startAutoConnectIfEnrolled(3000, {
      credFile: path.join(tmp, "missing.json"),
      policyFile,
    });
    expect(autoMissing.connected).toBe(false);
    expect(autoMissing.reason).toBe("not-enrolled");

    service.stopLocalClient();
  });

  it("starts the Go connector with isolated host credentials and refreshed policy", async () => {
    const uid = `usr-go-host-${crypto.randomUUID().slice(0, 8)}`;
    createdUids.push(uid);
    await db.insert(users).values({
      uid,
      email: `${uid}@local.myshell`,
      role: "admin",
      passwordHash: "test-hash",
      createdAt: new Date().toISOString(),
    });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-go-host-"));
    tempDirs.push(tmp);
    const credFile = path.join(tmp, ".host-agent.json");
    const policyFile = path.join(tmp, ".host-agent-policy.json");
    const marker = path.join(tmp, "agent-home.txt");
    const fakeAgent = path.join(tmp, "fake-agent.sh");
    fs.writeFileSync(fakeAgent, `#!/bin/sh\nprintf '%s' "$MYSHELL_AGENT_HOME" > '${marker}'\nsleep 30\n`, { mode: 0o700 });
    fs.chmodSync(fakeAgent, 0o700);
    const previousAgentBinary = process.env["MYSHELL_AGENT_BINARY"];
    process.env["MYSHELL_AGENT_BINARY"] = fakeAgent;

    const store = new MyShellStore();
    const service = new HostDeviceService(store);
    try {
      const enrolled = await service.enrollHostDevice(
        { uid, isAdmin: true },
        { name: "Go Host", connectTunnel: true, credFile, policyFile, port: 3456 },
      );
      expect(enrolled.device.agentVersion).toBe("1.1.0-go");
      expect(enrolled.liveTunnelConnected).toBe(true);

      const deadline = Date.now() + 2_000;
      let goAgentHome = "";
      while (!goAgentHome.trim() && Date.now() < deadline) {
        if (fs.existsSync(marker)) goAgentHome = fs.readFileSync(marker, "utf8");
        if (!goAgentHome.trim()) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(goAgentHome.trim()).not.toBe("");
      goAgentHome = goAgentHome.trim();
      expect(fs.existsSync(path.join(goAgentHome, "credentials.json"))).toBe(true);
      const goCreds = JSON.parse(fs.readFileSync(path.join(goAgentHome, "credentials.json"), "utf8")) as {
        serverUrl: string;
        deviceId: string;
        agentToken: string;
        publicKey: string;
        publicKeyFingerprint: string;
      };
      expect(goCreds).toMatchObject({
        serverUrl: "http://127.0.0.1:3456",
        deviceId: enrolled.device.id,
      });
      expect(goCreds.agentToken.startsWith("msh_dev_")).toBe(true);
      expect(Buffer.from(goCreds.publicKey, "base64")).toHaveLength(32);
      expect(goCreds.publicKeyFingerprint).toMatch(/^SHA256:/);
      const persistedKey = db.select({
        publicKey: devices.publicKey,
        publicKeyFingerprint: devices.publicKeyFingerprint,
      }).from(devices).where(eq(devices.id, enrolled.device.id)).get();
      expect(persistedKey).toMatchObject({
        publicKey: goCreds.publicKey,
        publicKeyFingerprint: goCreds.publicKeyFingerprint,
      });
      const goIdentity = JSON.parse(fs.readFileSync(path.join(goAgentHome, "identity.json"), "utf8")) as {
        publicKey: string;
        privateKey: string;
      };
      expect(goIdentity.publicKey).toBe(goCreds.publicKey);
      expect(Buffer.from(goIdentity.privateKey, "base64")).toHaveLength(64);
      const goPolicy = JSON.parse(fs.readFileSync(path.join(goAgentHome, "policy.json"), "utf8")) as {
        mode: string;
        shellEnabled: boolean;
      };
      expect(goPolicy).toMatchObject({ mode: "read-only", shellEnabled: false });
    } finally {
      service.stopLocalClient();
      if (previousAgentBinary === undefined) delete process.env["MYSHELL_AGENT_BINARY"];
      else process.env["MYSHELL_AGENT_BINARY"] = previousAgentBinary;
    }
  });

  it("defaults new host and pairing enrollments to the workspace default trust level", async () => {
    const uid = `usr-trust-def-${crypto.randomUUID().slice(0, 8)}`;
    createdUids.push(uid);
    await db.insert(users).values({
      uid,
      email: `${uid}@local.myshell`,
      role: "admin",
      passwordHash: "test-hash",
      createdAt: new Date().toISOString(),
    });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-host-trust-"));
    tempDirs.push(tmp);
    const credFile = path.join(tmp, ".host-agent.json");
    const policyFile = path.join(tmp, ".host-agent-policy.json");

    const store = new MyShellStore();
    expect(await store.getWorkspaceAllowedRoots(uid)).toEqual({ allowedRoots: [], mode: "paths" });
    await store.setWorkspaceTrustLevel(uid, 4);
    expect(await store.getWorkspaceAllowedRoots(uid)).toEqual({ allowedRoots: [], mode: "paths" });

    const service = new HostDeviceService(store);
    const hostResult = await service.enrollHostDevice(
      { uid, isAdmin: true },
      { name: "Workspace Trust Host", connectTunnel: false, credFile, policyFile },
    );
    expect(hostResult.device.trustLevel).toBe(4);
    expect(hostResult.device.policy.allowedPaths).toEqual(["/srv/myshell-ro", "/var/log"]);
    const persistedHost = await store.getDevice(uid, hostResult.device.id);
    expect(persistedHost?.trustLevel).toBe(4);

    const pairing = await store.createPairingSession(uid, {
      label: "Paired Node",
      targetPlatform: "linux",
    });
    const enrolledAgent = await store.enrollAgent(
      { code: pairing.code, name: "Paired Node", hostname: "paired.local", platform: "linux" },
      uid,
    );
    expect(enrolledAgent.error).toBeUndefined();
    expect(enrolledAgent.device?.trustLevel).toBe(4);
    expect(enrolledAgent.device?.policy.allowedPaths).toEqual(["/srv/myshell-ro", "/var/log"]);
    service.stopLocalClient();
  });
});
