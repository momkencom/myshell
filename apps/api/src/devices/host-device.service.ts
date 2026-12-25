import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ForbiddenException, Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { AgentWebSocketClient, collectHostMetrics } from "@myshell/agent";
import type { DevicePolicyConfig, DeviceRecord, Platform } from "@myshell/contracts";
import {
  auditEvents,
  db,
  getSqliteFilePath,
  hashMcpToken,
  MyShellSqliteRepository,
} from "@myshell/database";
import { mergeDevicePolicies } from "@myshell/security";
import { MyShellStore } from "../store/myshell.store.js";

export const HOST_DEVICE_REGION = "local-host";
export const HOST_AGENT_VERSION = "0.5.1";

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

export function getDefaultHostPaths(platform: Platform): string[] {
  const cwd = process.cwd();
  if (platform === "windows") return ["C:/Users/Public/myshell-ro", cwd, "C:/"];
  if (platform === "darwin") return ["/Users/shared/myshell-ro", cwd, "/"];
  return ["/srv/myshell-ro", "/var/log", cwd, "/app/applet", "/"];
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
  private localClient: AgentWebSocketClient | undefined;
  private activeDeviceId: string | undefined;
  private serverPort = 3000;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  onModuleDestroy(): void {
    this.stopLocalClient();
  }

  stopLocalClient(): void {
    if (this.localClient) {
      this.localClient.stop();
      this.localClient = undefined;
      this.activeDeviceId = undefined;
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

  private startLocalAgentClient(
    userUid: string,
    deviceId: string,
    agentToken: string,
    port: number,
    policyFile: string,
    platform: Platform,
  ): void {
    this.stopLocalClient();
    const wsUrl = `ws://127.0.0.1:${port}/ws/agent`;
    const client = new AgentWebSocketClient({
      url: wsUrl,
      deviceId,
      getToken: async () => agentToken,
      heartbeatIntervalMs: 20_000,
      getPolicy: async () => {
        const localCeiling = ensureHostPolicyFile(policyFile, platform);
        const current = await this.repo.getDevice(userUid, deviceId);
        return current ? mergeDevicePolicies(localCeiling, current.policy) : localCeiling;
      },
    });
    this.localClient = client;
    this.activeDeviceId = deviceId;
    client.start();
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
    const metrics = await collectHostMetrics().catch(() => undefined);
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
      this.startLocalAgentClient(
        user.uid,
        device.id,
        agentToken,
        targetPort,
        policyFile,
        machine.platform,
      );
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
    this.startLocalAgentClient(
      creds.userUid,
      creds.deviceId,
      creds.agentToken,
      port,
      policyFile,
      machine.platform,
    );
    return { connected: true, deviceId: creds.deviceId };
  }
}
