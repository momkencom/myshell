import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ForbiddenException, Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { DevicePolicyConfig, DeviceRecord, Platform } from "@myshell/contracts";
import {
  auditEvents,
  db,
  devices,
  getSqliteFilePath,
  hashMcpToken,
  computeEd25519Fingerprint,
  MyShellSqliteRepository,
} from "@myshell/database";
import { mergeDevicePolicies } from "@myshell/security";
import { MyShellStore } from "../store/myshell.store.js";

export const HOST_DEVICE_REGION = "local-host";
export const HOST_AGENT_VERSION = "1.1.0-go";

export interface HostMachineInfo {
  hostname: string;
  platform: Platform;
  arch: string;
  cpus: number;
  totalMemMb: number;
  nodeVersion: string;
  agentVersion: string;
}

export interface HostDeviceStatusResponse {
  allowed: boolean;
  machine: HostMachineInfo;
  enrolled: boolean;
  device?: DeviceRecord;
  liveTunnelConnected: boolean;
}

interface SavedHostAgentCreds {
  userUid: string;
  deviceId: string;
  agentToken: string;
  enrolledAt: string;
}

export function detectHostPlatform(nodePlatform: NodeJS.Platform = process.platform): Platform {
  if (nodePlatform === "win32") return "windows";
  if (nodePlatform === "darwin") return "darwin";
  return "linux";
}

export function buildHostDeviceId(
  userUid: string,
  hostname: string,
  platform: Platform,
  arch: string,
): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${userUid}:${hostname}:${platform}:${arch}`)
    .digest("hex")
    .slice(0, 12);
  return `dev-host-${digest}`;
}

export function getHostMachineInfo(): HostMachineInfo {
  return {
    hostname: os.hostname(),
    platform: detectHostPlatform(),
    arch: os.arch(),
    cpus: Math.max(1, os.cpus().length),
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    nodeVersion: process.version,
    agentVersion: HOST_AGENT_VERSION,
  };
}

export function isHostDeviceAllowed(
  user: { isAdmin?: boolean },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(user.isAdmin || env["MYSHELL_ALLOW_HOST_DEVICE"] === "true");
}

/** Platform-scoped read-only defaults; broad filesystem access must be an explicit workspace grant. */
export function getDefaultHostPaths(platform: Platform): string[] {
  if (platform === "windows") return ["C:/Users/Public/myshell-ro"];
  if (platform === "darwin") return ["/Users/shared/myshell-ro"];
  return ["/srv/myshell-ro", "/var/log"];
}

export function buildDefaultHostPolicy(platform: Platform): DevicePolicyConfig {
  return {
    mode: "read-only",
    shellEnabled: false,
    allowedPaths: getDefaultHostPaths(platform),
    blockedCommands: ["rm", "shutdown", "reboot", "sudo", "format", "dd", "mkfs"],
    requireApprovalFor: ["write", "destructive", "privileged"],
  };
}

export function getDefaultHostAgentCredFile(sqlitePath?: string): string {
  const resolvedSqlite =
    sqlitePath ?? getSqliteFilePath() ?? process.env["SQLITE_PATH"] ?? path.join(process.cwd(), "data", "myshell.sqlite");
  return path.join(path.dirname(resolvedSqlite), ".host-agent.json");
}

export function getDefaultHostPolicyFile(sqlitePath?: string): string {
  const resolvedSqlite =
    sqlitePath ?? getSqliteFilePath() ?? process.env["SQLITE_PATH"] ?? path.join(process.cwd(), "data", "myshell.sqlite");
  return path.join(path.dirname(resolvedSqlite), ".host-agent-policy.json");
}

function writePrivateJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows / restricted FS may ignore chmod
  }
}

function readHostAgentCreds(filePath: string): SavedHostAgentCreds | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SavedHostAgentCreds>;
    if (
      typeof parsed.userUid === "string" &&
      parsed.userUid.length > 0 &&
      typeof parsed.deviceId === "string" &&
      parsed.deviceId.length > 0 &&
      typeof parsed.agentToken === "string" &&
      parsed.agentToken.startsWith("msh_dev_")
    ) {
      return {
        userUid: parsed.userUid,
        deviceId: parsed.deviceId,
        agentToken: parsed.agentToken,
        enrolledAt: typeof parsed.enrolledAt === "string" ? parsed.enrolledAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function ensureHostPolicyFile(policyFile: string, platform: Platform): DevicePolicyConfig {
  try {
    const raw = fs.readFileSync(policyFile, "utf8");
    return JSON.parse(raw) as DevicePolicyConfig;
  } catch {
    const fallback = buildDefaultHostPolicy(platform);
    try {
      writePrivateJsonAtomic(policyFile, fallback);
    } catch {
      // Ignore write error in read-only environments
    }
    return fallback;
  }
}

@Injectable()
export class HostDeviceService implements OnModuleDestroy {
  private readonly repo = new MyShellSqliteRepository();
  private localProcess: ChildProcess | undefined;
  private policyRefreshTimer: NodeJS.Timeout | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private policyRefreshInFlight = false;
  private activeDeviceId: string | undefined;
  private serverPort = 3000;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  onModuleDestroy(): void {
    this.stopLocalClient();
  }

  stopLocalClient(): void {
    if (this.policyRefreshTimer) clearInterval(this.policyRefreshTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.policyRefreshTimer = undefined;
    this.restartTimer = undefined;
    const child = this.localProcess;
    this.localProcess = undefined;
    this.activeDeviceId = undefined;
    if (child && child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      const forceKill = setTimeout(() => {
        if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
      }, 3_000);
      forceKill.unref();
    }
  }

  private async findActiveHostDevice(userUid: string, machine: HostMachineInfo): Promise<DeviceRecord | undefined> {
    const baseId = buildHostDeviceId(userUid, machine.hostname, machine.platform, machine.arch);
    const list = await this.store.listDevices(userUid);
    return (
      list.find((d) => d.id === baseId && d.status !== "revoked") ??
      list.find(
        (d) =>
          d.region === HOST_DEVICE_REGION &&
          d.hostname === machine.hostname &&
          d.status !== "revoked",
      )
    );
  }

  async getHostDeviceStatus(user: {
    uid: string;
    isAdmin?: boolean;
  }): Promise<HostDeviceStatusResponse> {
    const machine = getHostMachineInfo();
    const allowed = isHostDeviceAllowed(user);
    const device = await this.findActiveHostDevice(user.uid, machine);
    return {
      allowed,
      machine,
      enrolled: Boolean(device),
      ...(device ? { device } : {}),
      liveTunnelConnected: device ? this.store.hasLiveAgent(device.id) : false,
    };
  }

  private resolveGoAgentLaunch(): { command: string; args: string[]; cwd?: string } {
    const configured = process.env["MYSHELL_AGENT_BINARY"]?.trim();
    if (configured) return { command: configured, args: ["run"] };
    const repoRoots = [...new Set([
      process.cwd(),
      path.resolve(process.cwd(), "../.."),
      path.resolve(process.cwd(), "../../.."),
    ])];
    for (const repoRoot of repoRoots) {
      const candidates = [
        path.join(repoRoot, "apps", "agent-go", "myshell-agent"),
        path.join(repoRoot, "apps", "agent-go", "bin", "myshell-agent"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          try {
            fs.accessSync(candidate, fs.constants.X_OK);
            return { command: candidate, args: ["run"] };
          } catch {
            // Skip non-executable candidate binaries so fallback launch paths can be tried.
          }
        }
      }
      const goModule = path.join(repoRoot, "apps", "agent-go", "go.mod");
      if (process.env["NODE_ENV"] !== "production" && fs.existsSync(goModule)) {
        return { command: "go", args: ["run", "./cmd/myshell-agent", "run"], cwd: path.dirname(goModule) };
      }
    }
    if (fs.existsSync("/usr/local/bin/myshell-agent")) {
      return { command: "/usr/local/bin/myshell-agent", args: ["run"] };
    }
    throw new Error("go-agent-binary-not-found");
  }

  private ensureGoAgentIdentity(goAgentHome: string, deviceId: string): {
    publicKeyBase64: string;
    privateKeyBase64: string;
    publicKeyFingerprint: string;
  } {
    const identityPath = path.join(goAgentHome, "identity.json");
    const existingDevice = db.select({
      publicKey: devices.publicKey,
      publicKeyFingerprint: devices.publicKeyFingerprint,
    }).from(devices).where(eq(devices.id, deviceId)).get();

    let identity: { publicKeyBase64: string; privateKeyBase64: string };
    if (fs.existsSync(identityPath)) {
      if (fs.lstatSync(identityPath).isSymbolicLink()) throw new Error("host-agent-identity-symlink-blocked");
      const saved = JSON.parse(fs.readFileSync(identityPath, "utf8")) as {
        publicKey?: unknown;
        privateKey?: unknown;
      };
      if (typeof saved.publicKey !== "string" || typeof saved.privateKey !== "string") {
        throw new Error("host-agent-identity-file-invalid");
      }
      const publicBytes = Buffer.from(saved.publicKey, "base64");
      const privateBytes = Buffer.from(saved.privateKey, "base64");
      if (publicBytes.length !== 32 || privateBytes.length !== 64 || !privateBytes.subarray(32).equals(publicBytes)) {
        throw new Error("host-agent-identity-file-invalid");
      }
      try {
        const privateKey = crypto.createPrivateKey({
          key: {
            kty: "OKP",
            crv: "Ed25519",
            d: privateBytes.subarray(0, 32).toString("base64url"),
            x: publicBytes.toString("base64url"),
          },
          format: "jwk",
        });
        const derived = crypto.createPublicKey(privateKey).export({ format: "jwk" }) as { x?: string };
        if (derived.x !== publicBytes.toString("base64url")) throw new Error("key-pair-mismatch");
      } catch {
        throw new Error("host-agent-identity-file-invalid");
      }
      identity = { publicKeyBase64: saved.publicKey, privateKeyBase64: saved.privateKey };
    } else {
      if (existingDevice?.publicKey) {
        throw new Error("host-agent-identity-unavailable-repair-required");
      }
      const pair = crypto.generateKeyPairSync("ed25519");
      const publicJwk = pair.publicKey.export({ format: "jwk" }) as { x?: string };
      const privateJwk = pair.privateKey.export({ format: "jwk" }) as { d?: string };
      if (!publicJwk.x || !privateJwk.d) throw new Error("host-agent-identity-generation-failed");
      const publicBytes = Buffer.from(publicJwk.x, "base64url");
      const seed = Buffer.from(privateJwk.d, "base64url");
      if (publicBytes.length !== 32 || seed.length !== 32) throw new Error("host-agent-identity-generation-failed");
      identity = {
        publicKeyBase64: publicBytes.toString("base64"),
        privateKeyBase64: Buffer.concat([seed, publicBytes]).toString("base64"),
      };
      writePrivateJsonAtomic(identityPath, {
        publicKey: identity.publicKeyBase64,
        privateKey: identity.privateKeyBase64,
      });
    }

    const fingerprint = computeEd25519Fingerprint(identity.publicKeyBase64);
    if (existingDevice?.publicKey && existingDevice.publicKey !== identity.publicKeyBase64) {
      throw new Error("host-agent-identity-mismatch-repair-required");
    }
    if (!existingDevice?.publicKey) {
      db.update(devices).set({
        publicKey: identity.publicKeyBase64,
        publicKeyFingerprint: fingerprint,
      }).where(eq(devices.id, deviceId)).run();
    } else if (existingDevice.publicKeyFingerprint !== fingerprint) {
      throw new Error("host-agent-public-key-fingerprint-mismatch");
    }
    return {
      ...identity,
      publicKeyFingerprint: fingerprint,
    };
  }

  private async refreshGoAgentPolicy(
    userUid: string,
    deviceId: string,
    policyFile: string,
    platform: Platform,
    goAgentHome: string,
  ): Promise<void> {
    if (this.policyRefreshInFlight || this.activeDeviceId !== deviceId) return;
    this.policyRefreshInFlight = true;
    try {
      const current = await this.repo.getDevice(userUid, deviceId);
      if (!current || current.status === "revoked") {
        this.stopLocalClient();
        return;
      }
      const localCeiling = ensureHostPolicyFile(policyFile, platform);
      const effective = mergeDevicePolicies(localCeiling, current.policy);
      writePrivateJsonAtomic(path.join(goAgentHome, "policy.json"), effective);
    } finally {
      this.policyRefreshInFlight = false;
    }
  }

  private async startLocalAgentProcess(
    userUid: string,
    deviceId: string,
    agentToken: string,
    port: number,
    policyFile: string,
    platform: Platform,
    credFile: string,
  ): Promise<void> {
    this.stopLocalClient();
    const goAgentHome = path.join(path.dirname(credFile), ".host-agent-go");
    fs.mkdirSync(goAgentHome, { recursive: true, mode: 0o700 });
    fs.chmodSync(goAgentHome, 0o700);
    const identity = this.ensureGoAgentIdentity(goAgentHome, deviceId);
    writePrivateJsonAtomic(path.join(goAgentHome, "credentials.json"), {
      serverUrl: `http://127.0.0.1:${port}`,
      deviceId,
      agentToken,
      publicKey: identity.publicKeyBase64,
      publicKeyFingerprint: identity.publicKeyFingerprint,
    });
    this.activeDeviceId = deviceId;
    try {
      await this.refreshGoAgentPolicy(userUid, deviceId, policyFile, platform, goAgentHome);
      if (this.activeDeviceId !== deviceId) throw new Error("host-device-missing-or-revoked");
    } catch (error) {
      this.activeDeviceId = undefined;
      throw error;
    }
    let launch: { command: string; args: string[]; cwd?: string };
    try {
      launch = this.resolveGoAgentLaunch();
    } catch (error) {
      this.activeDeviceId = undefined;
      throw error;
    }
    const child = spawn(launch.command, launch.args, {
      ...(launch.cwd ? { cwd: launch.cwd } : {}),
      env: { ...process.env, MYSHELL_AGENT_HOME: goAgentHome },
      stdio: "ignore",
      windowsHide: true,
    });
    this.localProcess = child;
    this.activeDeviceId = deviceId;
    child.once("error", (error) => {
      if (this.localProcess === child) {
        this.localProcess = undefined;
        this.activeDeviceId = undefined;
        if (this.policyRefreshTimer) clearInterval(this.policyRefreshTimer);
        this.policyRefreshTimer = undefined;
      }
      console.error("Unable to start Go host connector agent:", error.message);
    });
    child.once("exit", (code, signal) => {
      if (this.localProcess !== child) return;
      this.localProcess = undefined;
      this.activeDeviceId = undefined;
      if (process.env["MYSHELL_DISABLE_HOST_AUTO_CONNECT"] !== "true") {
        this.restartTimer = setTimeout(() => {
          void this.startLocalAgentProcess(userUid, deviceId, agentToken, port, policyFile, platform, credFile)
            .catch((error: unknown) => console.error("Go host connector restart failed:", error));
        }, 3_000);
        this.restartTimer.unref();
      }
      console.warn(`Go host connector exited (code=${code ?? "null"}, signal=${signal ?? "null"}).`);
    });
    this.policyRefreshTimer = setInterval(() => {
      void this.refreshGoAgentPolicy(userUid, deviceId, policyFile, platform, goAgentHome)
        .catch((error: unknown) => console.error("Go host policy refresh failed:", error));
    }, 5_000);
    this.policyRefreshTimer.unref();
  }

  async enrollHostDevice(
    user: { uid: string; isAdmin?: boolean },
    options?: {
      name?: string;
      connectTunnel?: boolean;
      port?: number;
      credFile?: string;
      policyFile?: string;
    },
  ): Promise<{
    device: DeviceRecord;
    reconnected: boolean;
    liveTunnelConnected: boolean;
  }> {
    if (!isHostDeviceAllowed(user)) {
      throw new ForbiddenException({ error: "host-device-admin-required" });
    }

    const machine = getHostMachineInfo();
    const now = new Date().toISOString();
    const metrics = undefined;
    const credFile = options?.credFile ?? getDefaultHostAgentCredFile();
    const policyFile = options?.policyFile ?? getDefaultHostPolicyFile();
    const targetPort = options?.port ?? this.serverPort;

    const existing = await this.findActiveHostDevice(user.uid, machine);
    const requestedName = options?.name?.trim();
    let device: DeviceRecord;
    let reconnected = false;

    if (existing) {
      device =
        (await this.repo.recordHeartbeat(user.uid, existing.id, now, metrics)) ?? existing;
      reconnected = true;
    } else {
      const baseId = buildHostDeviceId(user.uid, machine.hostname, machine.platform, machine.arch);
      const collision = await this.repo.getDevice(user.uid, baseId);
      const deviceId = collision
        ? `${baseId}-${crypto.randomBytes(3).toString("hex")}`
        : baseId;
      const workspaceTrustLevel = await this.store.getWorkspaceTrustLevel(user.uid);

      device = {
        id: deviceId,
        name: requestedName || `${machine.hostname} (Host)`,
        hostname: machine.hostname,
        platform: machine.platform,
        status: "online",
        agentVersion: HOST_AGENT_VERSION,
        region: HOST_DEVICE_REGION,
        lastHeartbeatAt: now,
        enrolledAt: now,
        activeSessionsCount: 0,
        trustLevel: workspaceTrustLevel,
        policy: buildDefaultHostPolicy(machine.platform),
        ...(metrics ? { metrics } : {}),
      };
      await this.repo.insertDevice(user.uid, device);
      if (metrics) {
        device = (await this.repo.recordHeartbeat(user.uid, device.id, now, metrics)) ?? device;
      }
    }

    const savedCreds = readHostAgentCreds(credFile);
    let agentToken: string;
    if (
      reconnected &&
      savedCreds &&
      savedCreds.userUid === user.uid &&
      savedCreds.deviceId === device.id
    ) {
      const valid = await this.store.verifyAgentToken(savedCreds.agentToken);
      if (valid && valid.deviceId === device.id) {
        agentToken = savedCreds.agentToken;
      } else {
        agentToken = `msh_dev_${crypto.randomBytes(32).toString("base64url")}`;
        await this.repo.saveDeviceCredential(user.uid, device.id, hashMcpToken(agentToken));
        writePrivateJsonAtomic(credFile, {
          userUid: user.uid,
          deviceId: device.id,
          agentToken,
          enrolledAt: now,
        } satisfies SavedHostAgentCreds);
      }
    } else {
      agentToken = `msh_dev_${crypto.randomBytes(32).toString("base64url")}`;
      await this.repo.saveDeviceCredential(user.uid, device.id, hashMcpToken(agentToken));
      writePrivateJsonAtomic(credFile, {
        userUid: user.uid,
        deviceId: device.id,
        agentToken,
        enrolledAt: now,
      } satisfies SavedHostAgentCreds);
    }

    ensureHostPolicyFile(policyFile, machine.platform);

    if (options?.connectTunnel !== false) {
      try {
        await this.startLocalAgentProcess(user.uid, device.id, agentToken, targetPort, policyFile, machine.platform, credFile);
      } catch (error) {
        console.error("Unable to start Go host connector agent:", error);
      }
    }

    db.insert(auditEvents).values({
      id: `aud-${crypto.randomUUID()}`,
      userUid: user.uid,
      timestamp: now,
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "devices",
      action: reconnected ? "host.reconnect" : "host.enroll",
      risk: "read",
      decision: "permitted",
      reason: "local-host-enrolled-read-only-default",
      actor: "workspace-owner",
      lifecycleState: "completed",
    }).run();

    const refreshed = (await this.store.getDevice(user.uid, device.id)) ?? device;
    return {
      device: refreshed,
      reconnected,
      liveTunnelConnected: this.store.hasLiveAgent(device.id) || this.activeDeviceId === device.id,
    };
  }

  async startAutoConnectIfEnrolled(
    port = 3000,
    options?: { credFile?: string; policyFile?: string },
  ): Promise<{ connected: boolean; deviceId?: string; reason?: string }> {
    this.serverPort = port;
    if (process.env["MYSHELL_DISABLE_HOST_AUTO_CONNECT"] === "true") {
      return { connected: false, reason: "disabled" };
    }
    const credFile = options?.credFile ?? getDefaultHostAgentCredFile();
    const policyFile = options?.policyFile ?? getDefaultHostPolicyFile();
    const creds = readHostAgentCreds(credFile);
    if (!creds) {
      return { connected: false, reason: "not-enrolled" };
    }
    const verified = await this.store.verifyAgentToken(creds.agentToken);
    if (!verified || verified.deviceId !== creds.deviceId) {
      return { connected: false, reason: "credential-invalid" };
    }
    const device = await this.repo.getDevice(creds.userUid, creds.deviceId);
    if (!device || device.status === "revoked") {
      return { connected: false, reason: "device-missing-or-revoked" };
    }
    const machine = getHostMachineInfo();
    try {
      await this.startLocalAgentProcess(creds.userUid, creds.deviceId, creds.agentToken, port, policyFile, machine.platform, credFile);
    } catch (error) {
      return { connected: false, reason: error instanceof Error ? error.message : "go-agent-start-failed" };
    }
    return { connected: true, deviceId: creds.deviceId };
  }
}
