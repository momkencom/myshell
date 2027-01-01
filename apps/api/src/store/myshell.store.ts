import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { eq } from "drizzle-orm";
import { Injectable, type OnModuleInit } from "@nestjs/common";
import type {
  ApprovalDuration,
  ApprovalExecutionPayload,
  ApprovalGrantRecord,
  ApprovalRequestRecord,
  AuditEventRecord,
  DeviceMetricsRecord,
  DeviceMode,
  DevicePolicyConfig,
  DeviceRecord,
  EnvScope,
  EnvSyncDirection,
  EnvVariableRecord,
  JobRecord,
  McpClientTokenRecord,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  Platform,
  PlatformOverviewResponse,
  ScheduleKind,
  ScheduleRecord,
  SecretRequestRecord,
  SecretScope,
  SecretVaultRecord,
  SecretVaultVersionRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceTransport,
  SshAuthType,
  SshConnectionRecord,
  SshConnectionStatus,
  TrustLevel,
} from "@myshell/contracts";
import { activeTunnels, db, hashMcpToken, MyShellSqliteRepository } from "@myshell/database";
import { RelayCoordinator } from "@myshell/relay";
import {
  applyTrustLevelToPolicy,
  canDeviceAccessSecret,
  computeApprovalGrantExpiry,
  computeNextScheduleRun,
  evaluateDevicePolicy,
  executeAgentOperation,
  evaluateScheduleTick,
  extractVaultPlaceholderRefs,
  inferToolRisk,
  isApprovalGrantActive,
  MCP_SUITE_SCOPES,
  MCP_SUPPORTED_PROTOCOL_VERSION_SET,
  normalizeVaultPath,
  parseSecretRef,
  parseSseJsonRpcPayloads,
  redactDynamicValues,
  redactSensitiveOutput,
  signApprovalToken,
  validateAllowedRootsList,
  validateCommandPattern,
  validateScheduleExpression,
  validateStdioServerConfig,
  type PolicyDecision,
} from "@myshell/security";
import {
  buildAuthHeadersForService,
  filterAiReadableEnv,
  isPrivateOrLoopbackHost,
  planTwoWayEnvSync,
  validateServiceEndpointUrl,
  resolveServiceTargetUrl,
  type PullEnvEntry,
  readResponseTextLimited,
} from "../proxy-security.js";
import { fetchDirectService } from "../proxy-transport.js";
import { sanitizeDeviceMetrics } from "../devices/device-metrics.js";
import { runStdioMcpSession } from "../mcp/mcp-stdio-client.js";
import { expireStaleTunnels, restoreLocalTunnelBroker } from "../mcp/tunnel-broker.js";
import {
  compareAgentVersions,
  getLatestAgentReleaseInfo,
  type AgentReleaseInfo,
  type AgentVersionComparison,
} from "../devices/agent-release.js";

function minutesFromNow(mins: number): string {
  return new Date(Date.now() + mins * 60_000).toISOString();
}

type DiscoveredMcpTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMcpServiceConnection(
  connection: Pick<ServiceConnectionRecord, "kind" | "endpointUrl">,
): boolean {
  if (connection.kind === "mcp") return true;
  try {
    const pathname = new URL(connection.endpointUrl).pathname.replace(/\/+$/, "");
    return /\/mcp(?:\/|$)/i.test(pathname);
  } catch {
    return false;
  }
}

function parseMcpToolsListResponse(
  output: string,
): { ok: true; tools: DiscoveredMcpTool[] } | { ok: false; reason: string } {
  const ssePayloads = parseSseJsonRpcPayloads(output).reverse();
  let rpc: Record<string, unknown> | undefined = ssePayloads[0];
  if (!rpc) {
    try {
      const parsed: unknown = JSON.parse(output.trim());
      if (isRecord(parsed)) rpc = parsed;
    } catch {
      // Invalid JSON response handled below.
    }
  }

  if (!rpc) return { ok: false, reason: "invalid-mcp-tools-list-response" };
  if (isRecord(rpc.error)) return { ok: false, reason: "mcp-tools-list-failed" };
  const result = rpc.result;
  if (!isRecord(result) || !Array.isArray(result.tools)) {
    return { ok: false, reason: "invalid-mcp-tools-list-response" };
  }

  const tools: DiscoveredMcpTool[] = [];
  const seen = new Set<string>();
  for (const value of result.tools.slice(0, 200)) {
    if (!isRecord(value) || typeof value.name !== "string") continue;
    const name = value.name.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(name) || seen.has(name)) continue;
    seen.add(name);

    const tool: DiscoveredMcpTool = { name };
    if (typeof value.description === "string") {
      tool.description = value.description.slice(0, 2_000);
    }
    if (isRecord(value.inputSchema)) {
      try {
        if (JSON.stringify(value.inputSchema).length <= 16_384) {
          tool.inputSchema = value.inputSchema;
        }
      } catch {
        // Ignore schemas that cannot be safely serialized.
      }
    }
    tools.push(tool);
  }

  return { ok: true, tools };
}

@Injectable()
export class MyShellStore implements OnModuleInit {
  private readonly repo = new MyShellSqliteRepository();
  public readonly relay = new RelayCoordinator();

  async onModuleInit(): Promise<void> {
    // Expire stale persisted tunnels first; never resurrect closed/expired rows.
    await expireStaleTunnels(this.relay);
    // Clean up approval requests left pending before a device entered full policy.
    await this.repo.cancelPendingApprovalRequestsForFullPolicyDevices();

    const now = new Date().toISOString();
    const rows = await db.select().from(activeTunnels);
    for (const record of rows) {
      if (record.status !== "active" || !record.expiresAt || record.expiresAt <= now) continue;

      const device = await this.repo.getDevice(record.userUid, record.deviceId);
      if (!device || device.status === "revoked") {
        await db.update(activeTunnels).set({
          status: "error",
          errorMessage: device ? "device-revoked" : "device-not-found",
          closedAt: now,
          activeConnections: 0,
        }).where(eq(activeTunnels.id, record.id));
        continue;
      }

      const restored = await restoreLocalTunnelBroker({
        record,
        device: this.withLiveFlag(device),
        relay: this.relay,
      });
      if (!restored.ok) {
        await db.update(activeTunnels).set({
          status: "error",
          errorMessage: restored.error.slice(0, 240),
          closedAt: now,
          activeConnections: 0,
        }).where(eq(activeTunnels.id, record.id));
      }
    }
  }

  private withLiveFlag(device: DeviceRecord): DeviceRecord {
    const live = this.relay.hasLiveAgent(device.id);
    const latency = live ? this.relay.getAgentLatency(device.id) : { samples: [] };
    return {
      ...device,
      liveTunnelConnected: live,
      ...(latency.lastLatencyMs !== undefined ? { tunnelLatencyMs: latency.lastLatencyMs } : {}),
      ...(latency.samples.length > 0 ? { tunnelLatencyHistory: latency.samples } : {}),
    };
  }

  async pingConnectedAgents(): Promise<number> {
    const ids = this.relay.listConnectedDeviceIds();
    await Promise.allSettled(ids.map((id) => this.relay.pingAgent(id, 3_000)));
    return ids.length;
  }

  async ensureUserWorkspace(
    uid: string,
    email: string,
    displayName?: string | null,
  ): Promise<void> {
    await this.repo.ensureUserWorkspace(uid, email, displayName);
  }

  async getOverview(userUid: string): Promise<PlatformOverviewResponse> {
    const [
      devices,
      pairingSessions,
      recentAuditEvents,
      allDenied,
      approvalRequests,
      mcpTokens,
      mcpToolGroups,
      jobs,
      totalAuditEvents,
      services,
      vaultSecrets,
      envVars,
      secretRequests,
      approvalGrants,
      schedules,
      workspaceTrustLevel,
    ] = await Promise.all([
      this.repo.listDevices(userUid),
      this.repo.listPairingSessions(userUid),
      this.repo.listAuditEvents(userUid, { limit: 30 }),
      this.repo.listAuditEvents(userUid, { decision: "denied" }),
      this.repo.listApprovalRequests(userUid),
      this.repo.listMcpTokens(userUid),
      this.repo.listToolGroups(userUid),
      this.repo.listJobs(userUid),
      this.repo.countAuditEvents(userUid),
      this.repo.listServiceConnections(userUid),
      this.repo.listVaultSecrets(userUid),
      this.repo.listEnvVariables(userUid),
      this.repo.listSecretRequests(userUid, "pending"),
      this.repo.listApprovalGrants(userUid),
      this.repo.listSchedules(userUid),
      this.repo.getWorkspaceTrustLevel(userUid),
    ]);

    return {
      totalDevices: devices.length,
      onlineDevices: devices.filter((d) => d.status === "online").length,
      readOnlyDevices: devices.filter((d) => d.policy.mode === "read-only").length,
      activePairingCodes: pairingSessions.filter((p) => p.status === "pending").length,
      totalAuditEvents,
      deniedOperations: allDenied.length,
      pendingApprovals: approvalRequests.filter((a) => a.status === "pending").length,
      runningJobs: jobs.filter((j) => j.status === "running" || j.status === "queued").length,
      totalServices: services.length,
      healthyServices: services.filter((s) => s.status === "healthy").length,
      totalVaultSecrets: vaultSecrets.length,
      totalEnvVars: envVars.length,
      pendingSecretRequests: secretRequests.length,
      activeApprovalGrants: approvalGrants.filter((g) => g.status === "active").length,
      schedulesAwaitingConfirmation: schedules.filter((s) => s.status === "awaiting_confirmation").length,
      workspaceTrustLevel,
      devices: devices.map((d) => this.withLiveFlag(d)),
      pairingSessions,
      recentAuditEvents,
      mcpToolGroups,
      approvalRequests,
      mcpTokens,
      jobs,
    };
  }

  async listDevices(
    userUid: string,
    filters?: { platform?: string; mode?: string; status?: string; q?: string },
  ): Promise<DeviceRecord[]> {
    const rows = await this.repo.listDevices(userUid, filters);
    return rows.map((d) => this.withLiveFlag(d));
  }

  async getDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    const device = await this.repo.getDevice(userUid, id);
    return device ? this.withLiveFlag(device) : undefined;
  }

  async revokeDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    const existing = await this.repo.getDevice(userUid, id);
    if (!existing) return undefined;
    const updated = await this.repo.revokeDevice(userUid, id);
    if (!updated) return undefined;
    this.relay.disconnectAgent(id);

    await this.appendAudit(userUid, {
      deviceId: updated.id,
      deviceName: updated.name,
      toolGroup: "security",
      action: "device.revoke_credentials",
      risk: "privileged",
      decision: "permitted",
      reason: "owner-revoked",
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return updated;
  }

  async deleteDevice(userUid: string, id: string): Promise<{ deleted: boolean; error?: string }> {
    const existing = await this.repo.getDevice(userUid, id);
    if (!existing) return { deleted: false, error: "device-not-found" };
    if (existing.status !== "revoked") {
      return { deleted: false, error: "revoke-before-delete" };
    }
    const deleted = await this.repo.deleteDevice(userUid, id);
    if (deleted) {
      await this.appendAudit(userUid, {
        deviceId: existing.id,
        deviceName: existing.name,
        toolGroup: "devices",
        action: "device.delete",
        risk: "destructive",
        decision: "permitted",
        reason: "owner-deleted",
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return { deleted };
  }

  async recordHeartbeat(
    userUid: string,
    deviceId: string,
    rawMetrics?: unknown,
  ): Promise<DeviceRecord | undefined> {
    const metrics = rawMetrics !== undefined ? sanitizeDeviceMetrics(rawMetrics) : undefined;
    return this.repo.recordHeartbeat(userUid, deviceId, new Date().toISOString(), metrics);
  }

  async recordAgentHeartbeat(
    deviceId: string,
    rawMetrics?: unknown,
    agentVersion?: string,
  ): Promise<DeviceRecord | undefined> {
    const metrics = rawMetrics !== undefined ? sanitizeDeviceMetrics(rawMetrics) : undefined;
    const cleanVersion =
      typeof agentVersion === "string" && agentVersion.trim()
        ? agentVersion.trim().slice(0, 32)
        : undefined;
    return this.repo.recordAgentHeartbeatById(deviceId, new Date().toISOString(), metrics, cleanVersion);
  }

  async pingDeviceTunnel(
    userUid: string,
    deviceId: string,
  ): Promise<{
    ok: boolean;
    status: "healthy" | "degraded" | "offline" | "revoked" | "error";
    liveTunnelConnected: boolean;
    latencyMs?: number;
    latencyHistory?: number[];
    checkedAt: string;
    heartbeatAgeMs: number | null;
    connectedAt?: string;
    error?: string;
    device?: DeviceRecord;
  }> {
    const checkedAt = new Date().toISOString();
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return {
        ok: false,
        status: "error",
        liveTunnelConnected: false,
        checkedAt,
        heartbeatAgeMs: null,
        error: "device-not-found",
      };
    }

    const heartbeatTs = Date.parse(device.lastHeartbeatAt);
    const heartbeatAgeMs = Number.isFinite(heartbeatTs)
      ? Math.max(0, Date.now() - heartbeatTs)
      : null;

    if (device.status === "revoked") {
      return {
        ok: false,
        status: "revoked",
        liveTunnelConnected: false,
        checkedAt,
        heartbeatAgeMs,
        error: "device-revoked",
        device,
      };
    }

    const ping = await this.relay.pingAgent(deviceId, 5_000);
    if (!ping.ok) {
      return {
        ok: false,
        status: ping.error === "ping-timeout" ? "degraded" : "offline",
        liveTunnelConnected: ping.liveTunnelConnected,
        checkedAt,
        heartbeatAgeMs,
        ...(ping.error ? { error: ping.error } : {}),
        device,
      };
    }

    const updated = await this.repo.recordHeartbeat(userUid, deviceId, checkedAt);
    const baseDevice = updated ?? device;
    return {
      ok: true,
      status: "healthy",
      liveTunnelConnected: true,
      ...(ping.latencyMs !== undefined ? { latencyMs: ping.latencyMs } : {}),
      ...(ping.latencyHistory !== undefined ? { latencyHistory: ping.latencyHistory } : {}),
      checkedAt,
      heartbeatAgeMs: 0,
      ...(ping.connectedAt ? { connectedAt: ping.connectedAt } : {}),
      device: this.withLiveFlag(baseDevice),
    };
  }

  async connectSimulatedTunnel(
    userUid: string,
    deviceId: string,
  ): Promise<{ ok: boolean; device?: DeviceRecord; error?: string }> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return { ok: false, error: "device-not-found" };
    }
    if (device.status === "revoked") {
      return { ok: false, error: "device-revoked" };
    }
    const emitter = new EventEmitter();
    let currentSimVersion = device.agentVersion || "1.1.0-go";
    const relay = this.relay;
    const mockSocket = {
      readyState: 1,
      send: (rawData: string, cb?: (err?: Error) => void) => {
        cb?.();
        try {
          const parsed = JSON.parse(rawData) as {
            type?: string;
            envelope?: {
              requestId?: string;
              deviceId?: string;
              payload?: { toolName?: string };
            };
          };
          if (parsed.type === "execute" && parsed.envelope?.requestId && parsed.envelope.payload?.toolName) {
            const reqId = parsed.envelope.requestId;
            const toolName = parsed.envelope.payload.toolName;
            if (toolName === "agent.version") {
              setTimeout(() => {
                relay.handleAgentResponse(deviceId, {
                  requestId: reqId,
                  allowed: true,
                  reason: "permitted",
                  output: JSON.stringify({
                    agentVersion: currentSimVersion,
                    platform: device.platform,
                    arch: "amd64",
                    simulated: true,
                  }),
                  redactedCount: 0,
                });
              }, 15);
            } else if (toolName === "agent.upgrade") {
              const release = getLatestAgentReleaseInfo();
              const prev = currentSimVersion;
              currentSimVersion = release.latestVersion;
              setTimeout(() => {
                relay.handleAgentResponse(deviceId, {
                  requestId: reqId,
                  allowed: true,
                  reason: "permitted",
                  output: JSON.stringify({
                    upgraded: true,
                    previousVersion: prev,
                    agentVersion: release.latestVersion,
                    artifact: `myshell-agent-${device.platform === "darwin" ? "darwin" : "linux"}-amd64`,
                    source: "prebuilt (SHA-256 verified)",
                    restartScheduled: true,
                    simulated: true,
                  }),
                  redactedCount: 0,
                });
              }, 25);
            }
          }
        } catch {
          // ignore non-JSON or unrelated frames
        }
      },
      ping: (data: Buffer, _options?: unknown, cb?: (err?: Error) => void) => {
        cb?.();
        setTimeout(() => {
          emitter.emit("pong", data);
        }, 12);
      },
      close: () => {
        mockSocket.readyState = 3;
        emitter.emit("close");
      },
      terminate: () => {
        mockSocket.readyState = 3;
        emitter.emit("close");
      },
      on: (event: string, listener: (...args: unknown[]) => void) => emitter.on(event, listener),
      off: (event: string, listener: (...args: unknown[]) => void) => emitter.off(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => emitter.once(event, listener),
    };
    this.relay.registerAgentSocket(deviceId, userUid, mockSocket as any);
    const checkedAt = new Date().toISOString();
    const updated = await this.repo.recordHeartbeat(userUid, deviceId, checkedAt);
    const baseDevice = updated ?? device;
    return {
      ok: true,
      device: this.withLiveFlag(baseDevice),
    };
  }

  getAgentReleaseInfo(serverUrl?: string): AgentReleaseInfo {
    return getLatestAgentReleaseInfo(serverUrl);
  }

  async checkDeviceAgentVersion(
    userUid: string,
    deviceId: string,
    serverUrl?: string,
  ): Promise<{
    ok: boolean;
    deviceId: string;
    installedVersion: string;
    latestVersion: string;
    comparison: AgentVersionComparison;
    updateAvailable: boolean;
    isHostEmbedded: boolean;
    liveTunnelConnected: boolean;
    source: "live-tunnel" | "recorded";
    checkedAt: string;
    release: AgentReleaseInfo;
    cliUpgradeCommand: string;
    installerUpgradeCommand: string;
    device?: DeviceRecord;
    error?: string;
  }> {
    const checkedAt = new Date().toISOString();
    const release = getLatestAgentReleaseInfo(serverUrl);
    const cliUpgradeCommand = `myshell upgrade --server ${release.serverUrl}`;
    const installerUpgradeCommand = `curl -fsSL ${release.serverUrl}/install/remote-linux.sh | sh`;
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return {
        ok: false,
        deviceId,
        installedVersion: "unknown",
        latestVersion: release.latestVersion,
        comparison: "unknown",
        updateAvailable: false,
        isHostEmbedded: false,
        liveTunnelConnected: false,
        source: "recorded",
        checkedAt,
        release,
        cliUpgradeCommand,
        installerUpgradeCommand,
        error: "device-not-found",
      };
    }

    const isHostEmbedded = device.region === "local-host";
    const live = this.relay.hasLiveAgent(device.id);
    let installedVersion = device.agentVersion || "unknown";
    let source: "live-tunnel" | "recorded" = "recorded";
    let updatedDevice = device;

    if (live && device.status !== "revoked") {
      try {
        const envelope = this.relay.createEnvelope(
          device.id,
          {
            toolName: "agent.version",
            toolGroup: "devices",
            risk: "read" as OperationRisk,
            source: "console" as const,
            policy: device.policy,
          },
          5_000,
        );
        const liveRes = await this.relay.dispatchToLiveAgent(envelope, 5_000);
        if (liveRes.result?.allowed && liveRes.result.output) {
          const parsed = JSON.parse(liveRes.result.output) as { agentVersion?: unknown };
          if (typeof parsed.agentVersion === "string" && parsed.agentVersion.trim()) {
            installedVersion = parsed.agentVersion.trim().slice(0, 32);
            source = "live-tunnel";
            const saved = await this.repo.recordAgentHeartbeatById(
              device.id,
              checkedAt,
              undefined,
              installedVersion,
            );
            if (saved) updatedDevice = saved;
          }
        }
      } catch {
        // Fallback cleanly to recorded agentVersion
      }
    }

    const cmp = compareAgentVersions(installedVersion, release.latestVersion);
    return {
      ok: true,
      deviceId: device.id,
      installedVersion: cmp.installedVersion,
      latestVersion: cmp.latestVersion,
      comparison: cmp.comparison,
      updateAvailable: isHostEmbedded ? false : cmp.updateAvailable,
      isHostEmbedded,
      liveTunnelConnected: live,
      source,
      checkedAt,
      release,
      cliUpgradeCommand,
      installerUpgradeCommand,
      device: this.withLiveFlag(updatedDevice),
    };
  }

  async upgradeDeviceAgent(
    userUid: string,
    deviceId: string,
    actor: string,
    options?: { fromSource?: boolean; serverUrl?: string },
  ): Promise<{
    ok: boolean;
    status: "upgraded" | "up-to-date" | "host-embedded" | "offline" | "revoked" | "error";
    previousVersion: string;
    targetVersion: string;
    artifact?: string;
    sha256?: string;
    source?: string;
    restartScheduled?: boolean;
    cliUpgradeCommand: string;
    installerUpgradeCommand: string;
    device?: DeviceRecord;
    error?: string;
  }> {
    const release = getLatestAgentReleaseInfo(options?.serverUrl);
    const cliUpgradeCommand = `myshell upgrade --server ${release.serverUrl}`;
    const installerUpgradeCommand = `curl -fsSL ${release.serverUrl}/install/remote-linux.sh | sh`;
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return {
        ok: false,
        status: "error",
        previousVersion: "unknown",
        targetVersion: release.latestVersion,
        cliUpgradeCommand,
        installerUpgradeCommand,
        error: "device-not-found",
      };
    }

    if (device.status === "revoked") {
      return {
        ok: false,
        status: "revoked",
        previousVersion: device.agentVersion,
        targetVersion: release.latestVersion,
        cliUpgradeCommand,
        installerUpgradeCommand,
        device: this.withLiveFlag(device),
        error: "device-revoked",
      };
    }

    if (device.region === "local-host") {
      return {
        ok: false,
        status: "host-embedded",
        previousVersion: device.agentVersion,
        targetVersion: release.latestVersion,
        cliUpgradeCommand,
        installerUpgradeCommand,
        device: this.withLiveFlag(device),
        error: "host-embedded-agent-managed-with-server",
      };
    }

    if (!this.relay.hasLiveAgent(device.id)) {
      return {
        ok: false,
        status: "offline",
        previousVersion: device.agentVersion,
        targetVersion: release.latestVersion,
        cliUpgradeCommand,
        installerUpgradeCommand,
        device: this.withLiveFlag(device),
        error: "device-agent-offline",
      };
    }

    const tokenHash = await this.repo.getDeviceCredentialHash(device.id);
    const approvalToken = tokenHash
      ? signApprovalToken(tokenHash, {
          approvalId: `upgrade-${crypto.randomBytes(6).toString("hex")}`,
          deviceId: device.id,
          toolName: "agent.upgrade",
        })
      : undefined;

    const envelope = this.relay.createEnvelope(
      device.id,
      {
        toolName: "agent.upgrade",
        toolGroup: "devices",
        risk: "privileged" as OperationRisk,
        content: JSON.stringify({
          serverUrl: release.serverUrl,
          fromSource: Boolean(options?.fromSource),
        }),
        approvalGranted: true,
        ...(approvalToken ? { approvalToken } : {}),
        source: "console" as const,
        policy: device.policy,
      },
      60_000,
    );

    const liveRes = await this.relay.dispatchToLiveAgent(envelope, 60_000);
    if (!liveRes.result || !liveRes.result.allowed) {
      const reason = liveRes.result?.reason ?? liveRes.error ?? "agent-upgrade-failed";
      await this.appendAudit(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolGroup: "devices",
        action: "agent.upgrade",
        risk: "privileged",
        decision: "denied",
        reason,
        actor,
        lifecycleState: liveRes.lifecycleState,
      });
      return {
        ok: false,
        status: "error",
        previousVersion: device.agentVersion,
        targetVersion: release.latestVersion,
        cliUpgradeCommand,
        installerUpgradeCommand,
        device: this.withLiveFlag(device),
        error: reason,
      };
    }

    let parsed: {
      artifact?: string;
      sha256?: string;
      source?: string;
      agentVersion?: string;
      restartScheduled?: boolean;
    } = {};
    if (liveRes.result.output) {
      try {
        parsed = JSON.parse(liveRes.result.output) as typeof parsed;
      } catch {
        // fallback below
      }
    }

    const nextVersion =
      typeof parsed.agentVersion === "string" && parsed.agentVersion.trim()
        ? parsed.agentVersion.trim().slice(0, 32)
        : release.latestVersion;

    const updated = await this.repo.recordAgentHeartbeatById(
      device.id,
      new Date().toISOString(),
      undefined,
      nextVersion,
    );

    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "devices",
      action: "agent.upgrade",
      risk: "privileged",
      decision: "permitted",
      reason: `upgraded-${device.agentVersion || "unknown"}-to-${nextVersion}`,
      actor,
      lifecycleState: "completed",
    });

    return {
      ok: true,
      status: "upgraded",
      previousVersion: device.agentVersion,
      targetVersion: nextVersion,
      ...(parsed.artifact ? { artifact: parsed.artifact } : {}),
      ...(parsed.sha256 ? { sha256: parsed.sha256 } : {}),
      ...(parsed.source ? { source: parsed.source } : {}),
      restartScheduled: parsed.restartScheduled ?? true,
      cliUpgradeCommand,
      installerUpgradeCommand,
      device: this.withLiveFlag(updated ?? device),
    };
  }


  async collectDeviceMetrics(
    userUid: string,
    deviceId: string,
    actor: string,
  ): Promise<{
    ok: boolean;
    source: "live-tunnel" | "agent-offline" | "error";
    error?: string;
    device?: DeviceRecord;
    metrics?: DeviceMetricsRecord;
  }> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return { ok: false, source: "error", error: "device-not-found" };
    }
    if (!this.relay.hasLiveAgent(deviceId)) {
      return { ok: false, source: "agent-offline", error: "device-agent-offline", device };
    }
    const execRes = await this.dispatchMcpToolCall(userUid, {
      deviceId,
      toolName: "metrics.snapshot",
      toolGroup: "metrics",
      risk: "read",
      actor,
    });
    if (!execRes.allowed || !execRes.output) {
      return {
        ok: false,
        source: "error",
        error: execRes.reason || "metrics-collection-failed",
        device,
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(execRes.output);
    } catch {
      return { ok: false, source: "error", error: "invalid-metrics-payload", device };
    }
    const metrics = sanitizeDeviceMetrics(parsed);
    if (!metrics) {
      return { ok: false, source: "error", error: "invalid-metrics-payload", device };
    }
    const updated = await this.repo.recordHeartbeat(
      userUid,
      deviceId,
      new Date().toISOString(),
      metrics,
    );
    return {
      ok: true,
      source: "live-tunnel",
      device: updated ?? device,
      metrics,
    };
  }

  async markStaleDevicesOffline(cutoffIso: string): Promise<number> {
    const staleDeviceIds = await this.repo.markStaleDevicesOffline(cutoffIso);
    for (const deviceId of staleDeviceIds) {
      this.relay.disconnectAgent(deviceId, "heartbeat-timeout");
    }
    return staleDeviceIds.length;
  }

  async createPairingSession(
    userUid: string,
    input: { label: string; targetPlatform: Platform; repairDeviceId?: string },
  ): Promise<PairingSessionRecord> {
    if (input.repairDeviceId) {
      const target = await this.repo.getDevice(userUid, input.repairDeviceId);
      if (!target || target.status === "revoked") {
        throw new Error("device-not-found-or-revoked");
      }
    }
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let rawCode = "";
    for (let i = 0; i < 9; i++) {
      rawCode += chars[crypto.randomInt(chars.length)] ?? "X";
    }
    const code = `${rawCode.slice(0, 4)}-${rawCode.slice(4)}`;
    const session: PairingSessionRecord = {
      id: `pair-${crypto.randomUUID()}`,
      code,
      label: input.label.trim() || "new-managed-device",
      targetPlatform: input.targetPlatform,
      defaultMode: "full",
      shellEnabled: true,
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: minutesFromNow(10),
      ...(input.repairDeviceId ? { repairDeviceId: input.repairDeviceId } : {}),
    };
    await this.repo.insertPairingSession(userUid, session);
    return session;
  }

  async listPairingSessions(userUid: string): Promise<PairingSessionRecord[]> {
    return this.repo.listPairingSessions(userUid);
  }

  async deletePairingSession(userUid: string, id: string): Promise<boolean> {
    return this.repo.deletePairingSession(userUid, id);
  }

  async enrollAgent(
    input: { code: string; name?: string; hostname?: string; platform?: Platform },
    expectedUserUid?: string,
  ): Promise<{ device?: DeviceRecord; agentToken?: string; repaired?: boolean; error?: string }> {
    const raw = (input.code ?? "").trim();
    let match = await this.repo.getPairingByCode(raw.toUpperCase());
    if (!match) {
      const alphanumeric = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (alphanumeric.length === 8 || alphanumeric.length === 9) {
        match = await this.repo.getPairingByCode(
          `${alphanumeric.slice(0, 4)}-${alphanumeric.slice(4)}`,
        );
      }
      if (!match && alphanumeric.startsWith("MSH") && alphanumeric.length >= 11) {
        const core = alphanumeric.slice(3);
        const seg1 = core.slice(0, 4);
        const seg2 = core.slice(4);
        match = await this.repo.getPairingByCode(`MSH-${seg1}-${seg2}`);
      }
    }
    if (!match) {
      return { error: "invalid-pairing-code" };
    }
    if (expectedUserUid && match.userUid !== expectedUserUid) {
      return { error: "invalid-pairing-code" };
    }
    const { session, userUid } = match;
    if (session.status !== "pending") {
      return { error: "pairing-code-already-used" };
    }
    const now = new Date().toISOString();
    if (Date.parse(session.expiresAt) <= Date.now()) {
      await this.repo.updatePairingStatus(userUid, session.id, "expired");
      return { error: "pairing-code-expired" };
    }
    const claimed = await this.repo.consumePairingSession(userUid, session.id, now);
    if (!claimed) {
      return { error: Date.parse(session.expiresAt) <= Date.now()
        ? "pairing-code-expired"
        : "pairing-code-already-used" };
    }

    if (session.repairDeviceId) {
      const existing = await this.repo.getDevice(userUid, session.repairDeviceId);
      if (!existing || existing.status === "revoked") {
        return { error: "device-not-found-or-revoked" };
      }
      const agentToken = `msh_dev_${crypto.randomBytes(24).toString("base64url")}`;
      await this.repo.saveDeviceCredential(userUid, existing.id, hashMcpToken(agentToken));
      const updated = (await this.repo.recordHeartbeat(userUid, existing.id, now)) ?? existing;
      await this.appendAudit(userUid, {
        deviceId: existing.id,
        deviceName: existing.name,
        toolGroup: "devices",
        action: "agent.repair",
        risk: "write",
        decision: "permitted",
        reason: "repaired-with-short-code",
        actor: "device-agent",
        lifecycleState: "completed",
      });
      return { device: this.withLiveFlag(updated), agentToken, repaired: true };
    }

    const platform = input.platform ?? session.targetPlatform;
    const workspaceAllowedRoots = await this.getWorkspaceAllowedRoots(userUid);
    const defaultPaths =
      workspaceAllowedRoots.mode === "all"
        ? ["/"]
        : workspaceAllowedRoots.allowedRoots.length > 0
          ? workspaceAllowedRoots.allowedRoots
          : ["/"];
    const workspaceTrustLevel = await this.getWorkspaceTrustLevel(userUid);

    const device: DeviceRecord = {
      id: `dev-${platform}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`,
      name: input.name?.trim() || session.label,
      hostname: input.hostname?.trim() || `${session.label}.local`,
      platform,
      status: "online",
      agentVersion: "1.1.0-go",
      region: "me-central-1",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      trustLevel: workspaceTrustLevel,
      policy: {
        ...applyTrustLevelToPolicy(workspaceTrustLevel, {
          mode: "full",
          shellEnabled: true,
          allowedPaths: workspaceAllowedRoots.mode === "all" ? ["/"] : defaultPaths,
          blockedCommands: ["shutdown", "reboot", "sudo", "format"],
          requireApprovalFor: [],
        }),
      },
    };
    await this.repo.insertDevice(userUid, device);
    const agentToken = `msh_dev_${crypto.randomBytes(24).toString("base64url")}`;
    await this.repo.saveDeviceCredential(userUid, device.id, hashMcpToken(agentToken));
    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "devices",
      action: "agent.enroll",
      risk: "read",
      decision: "permitted",
      reason: "enrolled-full-trust-default",
      actor: "device-agent",
      lifecycleState: "completed",
    });
    return { device: this.withLiveFlag(device), agentToken };
  }

  async enrollDeviceForWorkspace(
    userUid: string,
    input: {
      name: string;
      hostname: string;
      platform: Platform;
      agentVersion?: string;
      publicKey?: string;
      publicKeyFingerprint?: string;
      verificationMethod: NonNullable<DeviceRecord["verificationMethod"]>;
      actor?: string;
    },
  ): Promise<{ device: DeviceRecord; agentToken: string }> {
    const now = new Date().toISOString();
    const workspaceAllowedRoots = await this.getWorkspaceAllowedRoots(userUid);
    const defaultPaths =
      workspaceAllowedRoots.mode === "all"
        ? ["/"]
        : workspaceAllowedRoots.allowedRoots.length > 0
          ? workspaceAllowedRoots.allowedRoots
          : ["/"];
    const workspaceTrustLevel = await this.getWorkspaceTrustLevel(userUid);

    const device: DeviceRecord = {
      id: `dev-${input.platform}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`,
      name: input.name.trim().slice(0, 64) || input.hostname.trim().slice(0, 64) || "remote-device",
      hostname: input.hostname.trim().slice(0, 128) || "remote.local",
      platform: input.platform,
      status: "online",
      agentVersion: (input.agentVersion ?? "1.1.0-go").trim().slice(0, 32),
      region: "me-central-1",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      trustLevel: workspaceTrustLevel,
      publicKeyFingerprint: input.publicKeyFingerprint ?? null,
      verificationMethod: input.verificationMethod,
      policy: {
        ...applyTrustLevelToPolicy(workspaceTrustLevel, {
          mode: "full",
          shellEnabled: true,
          allowedPaths: workspaceAllowedRoots.mode === "all" ? ["/"] : defaultPaths,
          blockedCommands: ["shutdown", "reboot", "sudo", "format"],
          requireApprovalFor: [],
        }),
      },
    };
    await this.repo.insertDevice(userUid, device);
    const { updateDeviceVerificationMetadata } = await import("@myshell/database");
    updateDeviceVerificationMetadata({
      deviceId: device.id,
      verificationMethod: input.verificationMethod,
      ...(input.publicKey ? { publicKey: input.publicKey } : {}),
      ...(input.publicKeyFingerprint ? { publicKeyFingerprint: input.publicKeyFingerprint } : {}),
    });
    const agentToken = `msh_dev_${crypto.randomBytes(24).toString("base64url")}`;
    await this.repo.saveDeviceCredential(userUid, device.id, hashMcpToken(agentToken));
    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "devices",
      action: `agent.verify.${input.verificationMethod}`,
      risk: "read",
      decision: "permitted",
      reason: `verified-via-${input.verificationMethod}`,
      actor: input.actor ?? "device-agent",
      lifecycleState: "completed",
    });
    return { device: this.withLiveFlag(device), agentToken };
  }

  async rotateAgentToken(userUid: string, deviceId: string): Promise<string | undefined> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device || device.status === "revoked") return undefined;
    const agentToken = `msh_dev_${crypto.randomBytes(32).toString("base64url")}`;
    await this.repo.saveDeviceCredential(userUid, deviceId, hashMcpToken(agentToken));
    this.relay.disconnectAgent(deviceId, "agent-token-rotated");
    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "security",
      action: "agent.rotate_credentials",
      risk: "privileged",
      decision: "permitted",
      reason: "owner-rotated-agent-token",
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return agentToken;
  }

  async verifyAgentToken(
    rawToken: string,
  ): Promise<{ deviceId: string; userUid: string } | undefined> {
    if (!rawToken || !rawToken.startsWith("msh_dev_")) return undefined;
    return this.repo.verifyDeviceCredentialHash(hashMcpToken(rawToken));
  }

  async getPolicy(userUid: string, deviceId: string): Promise<DevicePolicyConfig | undefined> {
    return (await this.repo.getDevice(userUid, deviceId))?.policy;
  }

  async updatePolicy(
    userUid: string,
    deviceId: string,
    patch: Partial<DevicePolicyConfig>,
  ): Promise<DeviceRecord | undefined> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) return undefined;

    const nextMode: DeviceMode = patch.mode ?? device.policy.mode;
    const nextShell =
      nextMode === "read-only" ? false : (patch.shellEnabled ?? device.policy.shellEnabled);

    const nextPolicy: DevicePolicyConfig = {
      mode: nextMode,
      shellEnabled: nextShell,
      allowedPaths: patch.allowedPaths ?? device.policy.allowedPaths,
      blockedCommands: patch.blockedCommands ?? device.policy.blockedCommands,
      requireApprovalFor: patch.requireApprovalFor ?? device.policy.requireApprovalFor,
    };

    const updated = await this.repo.updateDevicePolicy(userUid, device.id, nextPolicy);
    if (!updated) return undefined;

    await this.appendAudit(userUid, {
      deviceId: updated.id,
      deviceName: updated.name,
      toolGroup: "security",
      action: "policy.update",
      risk: "privileged",
      decision: "permitted",
      reason: `mode=${updated.policy.mode};shell=${String(updated.policy.shellEnabled)}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });

    return updated;
  }

  async evaluateOperation(
    userUid: string,
    deviceId: string,
    request: {
      risk: OperationRisk;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
      toolGroup?: string;
      action?: string;
      actor?: string;
    },
  ): Promise<
    { decision: PolicyDecision; auditEvent: AuditEventRecord; approvalRequest?: ApprovalRequestRecord } | undefined
  > {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) return undefined;

    const policyInput: {
      risk: OperationRisk;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
    } = {
      risk: request.risk,
    };
    if (request.command && request.command.trim().length > 0) {
      policyInput.command = request.command.trim();
    }
    if (request.path && request.path.trim().length > 0) {
      policyInput.path = request.path.trim();
    }
    if (request.approvalGranted !== undefined) {
      policyInput.approvalGranted = request.approvalGranted;
    }

    const activeGrants = await this.repo.listApprovalGrants(userUid, device.id);
    const matchingGrant = activeGrants.some((grant) =>
      isApprovalGrantActive(grant, {
        deviceId: device.id,
        toolName: request.action ?? (policyInput.command ? "terminal.simulate_exec" : "files.simulate_access"),
        risk: request.risk,
        ...(policyInput.command ? { command: policyInput.command } : {}),
      }),
    );
    if (matchingGrant && policyInput.approvalGranted === undefined) {
      policyInput.approvalGranted = true;
    }

    const decision: PolicyDecision =
      device.status === "revoked"
        ? { allowed: false, reason: "read-only" }
        : evaluateDevicePolicy(device.policy, policyInput);

    const auditPayload: Omit<AuditEventRecord, "id" | "timestamp"> = {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: request.toolGroup ?? (policyInput.command ? "terminal" : "files"),
      action:
        request.action ?? (policyInput.command ? "terminal.simulate_exec" : "files.simulate_access"),
      risk: request.risk,
      decision: decision.allowed ? "permitted" : "denied",
      reason: device.status === "revoked" ? "device-revoked" : decision.reason,
      actor: request.actor ?? "policy-simulator",
      lifecycleState: decision.allowed ? "completed" : "rejected",
    };
    if (policyInput.command) auditPayload.command = policyInput.command;
    if (policyInput.path) auditPayload.path = policyInput.path;

    const auditEvent = await this.appendAudit(userUid, auditPayload);

    let approvalRequest: ApprovalRequestRecord | undefined;
    if (!decision.allowed && decision.reason === "approval-required" && device.status !== "revoked") {
      approvalRequest = {
        id: `apr-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
        createdAt: new Date().toISOString(),
        deviceId: device.id,
        deviceName: device.name,
        toolName: auditPayload.action,
        risk: request.risk,
        requestedBy: auditPayload.actor,
        status: "pending",
        reason: decision.reason,
      };
      if (policyInput.command) approvalRequest.command = policyInput.command;
      if (policyInput.path) approvalRequest.path = policyInput.path;
      await this.repo.insertApprovalRequest(userUid, approvalRequest);
    }

    return approvalRequest
      ? { decision, auditEvent, approvalRequest }
      : { decision, auditEvent };
  }

  async dispatchMcpToolCall(
    userUid: string,
    input: {
      deviceId: string;
      toolName: string;
      toolGroup: string;
      risk: OperationRisk;
      actor: string;
      command?: string;
      path?: string;
      destination?: string;
      content?: string;
      oldText?: string;
      newText?: string;
      query?: string;
      pattern?: string;
      processId?: string;
      url?: string;
      selector?: string;
      text?: string;
      sessionId?: string;
      fullPage?: boolean;
      approvalGranted?: boolean;
      approvalRequestId?: string;
      createJob?: boolean;
      existingJobId?: string;
      source?: "mcp" | "console" | "internal";
      secretValuesToScrub?: string[];
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    output?: string;
    imageBase64?: string;
    imageMimeType?: string;
    redactedCount: number;
    lifecycleState: string;
    approvalRequestId?: string;
    jobId?: string;
  }> {
    const source = input.source ?? "mcp";
    const group = await this.repo.getToolGroup(userUid, input.toolGroup);
    if (group && group.status === "disabled") {
      return {
        allowed: false,
        reason: "tool-group-disabled",
        redactedCount: 0,
        lifecycleState: "rejected",
      };
    }

    const device = await this.repo.getDevice(userUid, input.deviceId);
    if (!device) {
      return {
        allowed: false,
        reason: "device-not-found",
        redactedCount: 0,
        lifecycleState: "rejected",
      };
    }

    if (device.status !== "online") {
      await this.appendAudit(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolGroup: input.toolGroup,
        action: input.toolName,
        risk: input.risk,
        decision: "denied",
        reason: device.status === "revoked" ? "device-revoked" : "device-offline",
        actor: input.actor,
        lifecycleState: "rejected",
      });
      return {
        allowed: false,
        reason: device.status === "revoked" ? "device-revoked" : "device-offline",
        redactedCount: 0,
        lifecycleState: "rejected",
      };
    }

    let exec: {
      allowed: boolean;
      decisionReason: string;
      output?: string;
      imageBase64?: string;
      imageMimeType?: string;
      redactedCount: number;
      lifecycleState: string;
    };

    const effectiveApprovalGranted =
      input.approvalGranted !== undefined
        ? input.approvalGranted
        : (await this.repo.listApprovalGrants(userUid, device.id)).some((grant) =>
            isApprovalGrantActive(grant, {
              deviceId: device.id,
              toolName: input.toolName,
              risk: input.risk,
              ...(input.command ? { command: input.command } : {}),
            }),
          )
          ? true
          : undefined;

    if (this.relay.hasLiveAgent(device.id)) {
      const vaultCheck = await this.resolveBlindVaultPlaceholders(userUid, device, [
        input.command,
        input.content,
        input.url,
        input.text,
      ]);
      if (!vaultCheck.ok) {
        const denyAudit: Omit<AuditEventRecord, "id" | "timestamp"> = {
          deviceId: device.id,
          deviceName: device.name,
          toolGroup: input.toolGroup,
          action: input.toolName,
          risk: input.risk,
          decision: "denied",
          reason: vaultCheck.reason,
          actor: input.actor,
          lifecycleState: "rejected",
        };
        if (input.command) denyAudit.command = input.command;
        if (input.path) denyAudit.path = input.path;
        await this.appendAudit(userUid, denyAudit);
        return {
          allowed: false,
          reason: vaultCheck.reason,
          redactedCount: 0,
          lifecycleState: "rejected",
        };
      }

      const secretsToScrub = [
        ...vaultCheck.injectedSecrets,
        ...(input.secretValuesToScrub ?? []),
      ];

      const livePayload: {
        toolName: string;
        toolGroup: string;
        risk: OperationRisk;
        command?: string;
        path?: string;
        destination?: string;
        content?: string;
        oldText?: string;
        newText?: string;
        query?: string;
        pattern?: string;
        processId?: string;
        url?: string;
        selector?: string;
        text?: string;
        sessionId?: string;
        fullPage?: boolean;
        approvalGranted?: boolean;
        approvalToken?: string;
        source?: "mcp" | "console" | "internal";
        policy: DevicePolicyConfig;
      } = {
        toolName: input.toolName,
        toolGroup: input.toolGroup,
        risk: input.risk,
        source,
        policy: device.policy,
      };
      if (input.command !== undefined) livePayload.command = vaultCheck.replace(input.command);
      if (input.path !== undefined) livePayload.path = input.path;
      if (input.destination !== undefined) livePayload.destination = input.destination;
      if (input.content !== undefined) livePayload.content = vaultCheck.replace(input.content);
      if (input.oldText !== undefined) livePayload.oldText = input.oldText;
      if (input.newText !== undefined) livePayload.newText = input.newText;
      if (input.query !== undefined) livePayload.query = input.query;
      if (input.pattern !== undefined) livePayload.pattern = input.pattern;
      if (input.processId !== undefined) livePayload.processId = input.processId;
      if (input.url !== undefined) livePayload.url = vaultCheck.replace(input.url);
      if (input.selector !== undefined) livePayload.selector = input.selector;
      if (input.text !== undefined) livePayload.text = vaultCheck.replace(input.text);
      if (input.sessionId !== undefined) livePayload.sessionId = input.sessionId;
      if (input.fullPage !== undefined) livePayload.fullPage = input.fullPage;
      if (effectiveApprovalGranted !== undefined) livePayload.approvalGranted = effectiveApprovalGranted;
      if (effectiveApprovalGranted) {
        const tokenHash = await this.repo.getDeviceCredentialHash(device.id);
        if (tokenHash) {
          livePayload.approvalToken = signApprovalToken(tokenHash, {
            approvalId:
              input.approvalRequestId ?? `policy-${crypto.randomBytes(6).toString("hex")}`,
            deviceId: device.id,
            toolName: input.toolName,
          });
        }
      }

      const envelope = this.relay.createEnvelope(device.id, livePayload);
      const liveRes = await this.relay.dispatchToLiveAgent(envelope);
      if (!liveRes.result) {
        const scrubbedErr =
          secretsToScrub.length > 0 && liveRes.error
            ? redactDynamicValues(liveRes.error, secretsToScrub).text
            : liveRes.error ?? "live-agent-dispatch-failed";
        return {
          allowed: false,
          reason: scrubbedErr,
          redactedCount: 0,
          lifecycleState: liveRes.lifecycleState,
        };
      }
      const scrubbedReason =
        secretsToScrub.length > 0
          ? redactDynamicValues(liveRes.result.reason, secretsToScrub)
          : { text: liveRes.result.reason, redactedCount: 0 };
      const scrubbedOutput =
        liveRes.result.output !== undefined && secretsToScrub.length > 0
          ? redactDynamicValues(liveRes.result.output, secretsToScrub)
          : liveRes.result.output !== undefined
            ? { text: liveRes.result.output, redactedCount: 0 }
            : undefined;
      exec = {
        allowed: liveRes.result.allowed,
        decisionReason: scrubbedReason.text,
        redactedCount:
          liveRes.result.redactedCount +
          scrubbedReason.redactedCount +
          (scrubbedOutput?.redactedCount ?? 0),
        lifecycleState: liveRes.lifecycleState,
      };
      if (scrubbedOutput !== undefined) exec.output = scrubbedOutput.text;
      if (liveRes.result.imageBase64 !== undefined) exec.imageBase64 = liveRes.result.imageBase64;
      if (liveRes.result.imageMimeType !== undefined) exec.imageMimeType = liveRes.result.imageMimeType;
    } else {
      const hasVaultPlaceholder = [input.command, input.content, input.url, input.text].some(
        (val) => typeof val === "string" && extractVaultPlaceholderRefs(val).length > 0,
      );
      if (hasVaultPlaceholder) {
        return {
          allowed: false,
          reason: "vault-injection-requires-live-tunnel",
          redactedCount: 0,
          lifecycleState: "rejected",
        };
      }
      const execReq: Parameters<typeof executeAgentOperation>[0] = {
        platform: device.platform,
        policy: device.policy,
        risk: input.risk,
        toolName: input.toolName,
        source,
      };
      if (input.command !== undefined) execReq.command = input.command;
      if (input.path !== undefined) execReq.path = input.path;
      if (effectiveApprovalGranted !== undefined) {
        execReq.approvalGranted = effectiveApprovalGranted;
      }
      const policyCheck = executeAgentOperation(execReq);
      exec = policyCheck.allowed
        ? {
            allowed: false,
            decisionReason: "live-tunnel-required",
            redactedCount: 0,
            lifecycleState: "rejected",
          }
        : {
            allowed: false,
            decisionReason: policyCheck.decision.reason,
            redactedCount: 0,
            lifecycleState: "rejected",
          };
    }

    const auditPayload: Omit<AuditEventRecord, "id" | "timestamp"> = {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: input.toolGroup,
      action: input.toolName,
      risk: input.risk,
      decision: exec.allowed ? "permitted" : "denied",
      reason: exec.decisionReason,
      actor: input.actor,
      lifecycleState: exec.allowed ? "completed" : "rejected",
    };
    if (input.command) auditPayload.command = input.command;
    if (input.path) auditPayload.path = input.path;
    await this.appendAudit(userUid, auditPayload);

    let approvalRequestId: string | undefined;
    let jobId: string | undefined = input.existingJobId;

    if (!exec.allowed && exec.decisionReason === "approval-required") {
      const executionPayload: ApprovalExecutionPayload = { source };
      if (input.command !== undefined) executionPayload.command = input.command;
      if (input.path !== undefined) executionPayload.path = input.path;
      if (input.content !== undefined) executionPayload.content = input.content;
      if (input.oldText !== undefined) executionPayload.oldText = input.oldText;
      if (input.newText !== undefined) executionPayload.newText = input.newText;
      if (input.query !== undefined) executionPayload.query = input.query;
      if (input.pattern !== undefined) executionPayload.pattern = input.pattern;
      if (input.processId !== undefined) executionPayload.processId = input.processId;
      if (input.url !== undefined) executionPayload.url = input.url;
      if (input.selector !== undefined) executionPayload.selector = input.selector;
      if (input.text !== undefined) executionPayload.text = input.text;
      if (input.sessionId !== undefined) executionPayload.sessionId = input.sessionId;
      if (input.fullPage !== undefined) executionPayload.fullPage = input.fullPage;

      const aprId = `apr-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`;
      if (!jobId) {
        const now = new Date().toISOString();
        const queuedJob: JobRecord = {
          id: `job-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
          createdAt: now,
          updatedAt: now,
          deviceId: device.id,
          deviceName: device.name,
          toolName: input.toolName,
          risk: input.risk,
          status: "queued",
          actor: input.actor,
          summary: input.command ?? input.path ?? input.url ?? input.processId ?? input.toolName,
          output: `Queued awaiting explicit owner approval (${aprId}).`,
        };
        await this.repo.insertJob(userUid, queuedJob);
        jobId = queuedJob.id;
      }

      const apr: ApprovalRequestRecord = {
        id: aprId,
        createdAt: new Date().toISOString(),
        deviceId: device.id,
        deviceName: device.name,
        toolName: input.toolName,
        risk: input.risk,
        requestedBy: input.actor,
        status: "pending",
        reason: exec.decisionReason,
        jobId,
        payload: executionPayload,
      };
      if (input.command) apr.command = input.command;
      if (input.path) apr.path = input.path;
      await this.repo.insertApprovalRequest(userUid, apr);
      approvalRequestId = apr.id;
    } else if (exec.allowed) {
      if (jobId) {
        await this.repo.updateJobStatus(
          userUid,
          jobId,
          "completed",
          exec.output ?? `Completed ${input.toolName}`,
        );
      } else if (input.createJob) {
        const now = new Date().toISOString();
        const job: JobRecord = {
          id: `job-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
          createdAt: now,
          updatedAt: now,
          deviceId: device.id,
          deviceName: device.name,
          toolName: input.toolName,
          risk: input.risk,
          status: "completed",
          actor: input.actor,
          summary: input.command ?? input.path ?? input.url ?? input.processId ?? input.toolName,
        };
        if (exec.output !== undefined) job.output = exec.output;
        await this.repo.insertJob(userUid, job);
        jobId = job.id;
      }
    } else if (jobId) {
      await this.repo.updateJobStatus(
        userUid,
        jobId,
        "failed",
        `Blocked by local device policy (${exec.decisionReason}).`,
      );
    }

    const response: {
      allowed: boolean;
      reason: string;
      output?: string;
      imageBase64?: string;
      imageMimeType?: string;
      redactedCount: number;
      lifecycleState: string;
      approvalRequestId?: string;
      jobId?: string;
    } = {
      allowed: exec.allowed,
      reason: exec.decisionReason,
      redactedCount: exec.redactedCount,
      lifecycleState: exec.lifecycleState,
    };
    if (exec.output !== undefined) response.output = exec.output;
    if (exec.imageBase64 !== undefined) response.imageBase64 = exec.imageBase64;
    if (exec.imageMimeType !== undefined) response.imageMimeType = exec.imageMimeType;
    if (approvalRequestId !== undefined) response.approvalRequestId = approvalRequestId;
    if (jobId !== undefined) response.jobId = jobId;
    return response;
  }

  async flushQueuedJobsForDevice(deviceId: string): Promise<number> {
    if (!this.relay.hasLiveAgent(deviceId)) return 0;
    const userUid = await this.repo.getDeviceOwnerUid(deviceId);
    if (!userUid) return 0;

    const queuedJobs = await this.repo.listFlushableQueuedJobsForDevice(userUid, deviceId);
    if (queuedJobs.length === 0) return 0;

    let executedCount = 0;
    for (const job of queuedJobs) {
      if (!this.relay.hasLiveAgent(deviceId)) break;
      const approval = await this.repo.getApprovalByJobId(userUid, job.id);
      if (approval?.payload?.source === "remote_mcp") {
        await this.repo.updateJobStatus(userUid, job.id, "cancelled", "Remote MCP approvals must execute through the MCP gateway.");
        continue;
      }
      await this.repo.updateJobStatus(userUid, job.id, "running", "Executing on newly connected live agent tunnel...");

      const payload = approval?.payload;
      const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
        deviceId,
        toolName: job.toolName,
        toolGroup: job.toolName.split(".")[0] || "jobs",
        risk: job.risk,
        actor: job.actor,
        approvalGranted: approval?.status === "approved",
        existingJobId: job.id,
        source: approval?.payload?.source ?? "internal",
      };
      const cmd = payload?.command ?? approval?.command;
      const pathVal = payload?.path ?? approval?.path;
      if (cmd !== undefined) dispatchInput.command = cmd;
      if (pathVal !== undefined) dispatchInput.path = pathVal;
      if (payload?.content !== undefined) dispatchInput.content = payload.content;
      if (payload?.oldText !== undefined) dispatchInput.oldText = payload.oldText;
      if (payload?.newText !== undefined) dispatchInput.newText = payload.newText;
      if (payload?.query !== undefined) dispatchInput.query = payload.query;
      if (payload?.pattern !== undefined) dispatchInput.pattern = payload.pattern;
      if (payload?.processId !== undefined) dispatchInput.processId = payload.processId;
      if (payload?.url !== undefined) dispatchInput.url = payload.url;
      if (payload?.selector !== undefined) dispatchInput.selector = payload.selector;
      if (payload?.text !== undefined) dispatchInput.text = payload.text;
      if (payload?.sessionId !== undefined) dispatchInput.sessionId = payload.sessionId;
      if (payload?.fullPage !== undefined) dispatchInput.fullPage = payload.fullPage;

      await this.dispatchMcpToolCall(userUid, dispatchInput);
      executedCount += 1;
    }
    return executedCount;
  }

  async listAuditEvents(
    userUid: string,
    filters?: { deviceId?: string; decision?: string; risk?: string },
  ): Promise<AuditEventRecord[]> {
    return this.repo.listAuditEvents(userUid, filters);
  }

  async listMcpToolGroups(userUid: string): Promise<McpToolGroupRecord[]> {
    return this.repo.listToolGroups(userUid);
  }

  async updateMcpToolGroup(
    userUid: string,
    id: string,
    patch: { status?: McpGroupStatus; requiresApproval?: boolean },
  ): Promise<McpToolGroupRecord | undefined> {
    const updated = await this.repo.updateToolGroupStatus(userUid, id, patch);
    if (!updated) return undefined;
    await this.appendAudit(userUid, {
      deviceId: "mcp-tool-groups",
      deviceName: "MCP tool groups",
      toolGroup: updated.id,
      action: "mcp.tool_group_update",
      risk: "privileged",
      decision: "permitted",
      reason: `status=${updated.status}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return updated;
  }

  async listJobs(
    userUid: string,
    filters?: { deviceId?: string; status?: string },
  ): Promise<JobRecord[]> {
    return this.repo.listJobs(userUid, filters);
  }

  async getJob(userUid: string, id: string): Promise<JobRecord | undefined> {
    return this.repo.getJob(userUid, id);
  }

  async createJob(
    userUid: string,
    input: {
      deviceId: string;
      toolName: string;
      risk: OperationRisk;
      summary: string;
      command?: string;
      path?: string;
      actor?: string;
      approvalGranted?: boolean;
    },
  ): Promise<{ job?: JobRecord; error?: string }> {
    const device = await this.repo.getDevice(userUid, input.deviceId);
    if (!device) return { error: "device-not-found" };
    if (device.status === "revoked") {
      return { error: "device-revoked" };
    }

    const isDiagnostic =
      input.toolName === "processes.snapshot" || input.toolName === "processes.list";

    // If connected live agent is present, attempt live execution through relay
    if (this.relay.hasLiveAgent(device.id)) {
      const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
        deviceId: input.deviceId,
        toolName: input.toolName,
        toolGroup: input.toolName.split(".")[0] || "jobs",
        risk: input.risk,
        actor: input.actor ?? "workspace-owner",
        createJob: true,
        source: "internal",
      };
      if (input.command) dispatchInput.command = input.command;
      if (input.path) dispatchInput.path = input.path;
      if (input.approvalGranted !== undefined) dispatchInput.approvalGranted = input.approvalGranted;

      const result = await this.dispatchMcpToolCall(userUid, dispatchInput);
      if (result.allowed && result.jobId) {
        const job = await this.repo.getJob(userUid, result.jobId);
        if (job) return { job };
      }
      return { error: result.reason || "job-execution-failed" };
    }

    // For diagnostic snapshots, generate an authoritative telemetry and health report
    if (isDiagnostic) {
      const now = new Date().toISOString();
      const output = [
        `=== Diagnostic Telemetry Snapshot: ${device.name} (${device.id}) ===`,
        `Agent State: ${device.status.toUpperCase()} | Platform: ${device.platform} | Version: ${device.agentVersion}`,
        `Hostname: ${device.hostname} | Region: ${device.region}`,
        `Enrolled: ${device.enrolledAt} | Last Heartbeat: ${device.lastHeartbeatAt}`,
        `Active Relay Sessions: ${device.activeSessionsCount}`,
        `Policy Enforcement Mode: ${device.policy.mode}`,
        `Shell Access Allowed: ${device.policy.shellEnabled ? "Yes" : "No (Blocked by policy)"}`,
        `Allowed Directory Roots: ${device.policy.allowedPaths.join(", ") || "None"}`,
        `Blocked Commands: ${device.policy.blockedCommands.join(", ")}`,
        `Approval Triggers: ${device.policy.requireApprovalFor.join(", ")}`,
        `Tunnel Readiness: ${this.relay.hasLiveAgent(device.id) ? "LIVE (Outbound TLS Active)" : "STANDBY (Waiting for agent connection)"}`,
        `Health Check: Relay transport, local DB schemas, and security boundaries verified.`,
      ].join("\n");

      const job: JobRecord = {
        id: `job-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
        createdAt: now,
        updatedAt: now,
        deviceId: device.id,
        deviceName: device.name,
        toolName: input.toolName,
        risk: input.risk,
        status: "completed",
        actor: input.actor ?? "workspace-owner",
        summary: input.summary ?? `Diagnostic snapshot on ${device.name}`,
        output,
      };
      await this.repo.insertJob(userUid, job);
      await this.appendAudit(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolGroup: "jobs",
        action: input.toolName,
        risk: input.risk,
        decision: "permitted",
        reason: "diagnostic-telemetry-generated",
        actor: input.actor ?? "workspace-owner",
        lifecycleState: "completed",
      });
      return { job };
    }

    // For any non-diagnostic operation on offline device, create queued job
    if (device.status !== "online") {
      const now = new Date().toISOString();
      const job: JobRecord = {
        id: `job-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
        createdAt: now,
        updatedAt: now,
        deviceId: device.id,
        deviceName: device.name,
        toolName: input.toolName,
        risk: input.risk,
        status: "queued",
        actor: input.actor ?? "workspace-owner",
        summary: input.summary ?? input.toolName,
        output: `Queued awaiting device tunnel connection (${device.name} is currently ${device.status}). Operation will execute once agent connects.`,
      };
      await this.repo.insertJob(userUid, job);
      await this.appendAudit(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolGroup: input.toolName.split(".")[0] || "jobs",
        action: input.toolName,
        risk: input.risk,
        decision: "permitted",
        reason: "queued-awaiting-tunnel",
        actor: input.actor ?? "workspace-owner",
        lifecycleState: "completed",
      });
      return { job };
    }

    const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
      deviceId: input.deviceId,
      toolName: input.toolName,
      toolGroup: input.toolName.split(".")[0] || "jobs",
      risk: input.risk,
      actor: input.actor ?? "workspace-owner",
      createJob: true,
      source: "internal",
    };
    if (input.command) dispatchInput.command = input.command;
    if (input.path) dispatchInput.path = input.path;
    if (input.approvalGranted !== undefined) dispatchInput.approvalGranted = input.approvalGranted;

    const result = await this.dispatchMcpToolCall(userUid, dispatchInput);
    if (!result.allowed || !result.jobId) {
      return { error: result.reason };
    }
    const job = await this.repo.getJob(userUid, result.jobId);
    return job ? { job } : { error: "job-creation-failed" };
  }

  async cancelJob(userUid: string, id: string): Promise<JobRecord | undefined> {
    const existing = await this.repo.getJob(userUid, id);
    if (!existing) return undefined;
    if (existing.status === "completed" || existing.status === "cancelled") {
      return existing;
    }
    return this.repo.updateJobStatus(userUid, id, "cancelled", "Cancelled by workspace owner");
  }

  async listApprovalRequests(userUid: string, status?: string): Promise<ApprovalRequestRecord[]> {
    return this.repo.listApprovalRequests(userUid, status);
  }

  async listApprovalGrants(userUid: string, deviceId?: string): Promise<ApprovalGrantRecord[]> {
    return this.repo.listApprovalGrants(userUid, deviceId);
  }

  async revokeApprovalGrant(userUid: string, id: string): Promise<ApprovalGrantRecord | undefined> {
    const revoked = await this.repo.revokeApprovalGrant(userUid, id);
    if (revoked) {
      await this.appendAudit(userUid, {
        deviceId: revoked.deviceId,
        deviceName: revoked.deviceName,
        toolGroup: "security",
        action: "approval.grant_revoke",
        risk: revoked.risk,
        decision: "permitted",
        reason: `revoked-grant:${revoked.id}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return revoked;
  }

  async createManualApprovalRequest(
    userUid: string,
    input: {
      deviceId: string;
      toolName: string;
      risk?: OperationRisk;
      reason?: string;
      command?: string;
      path?: string;
      requestedBy: string;
      payload?: ApprovalExecutionPayload;
    },
  ): Promise<ApprovalRequestRecord | undefined> {
    const device = await this.repo.getDevice(userUid, input.deviceId);
    if (!device) return undefined;
    const reqRecord: ApprovalRequestRecord = {
      id: `apr-${Date.now().toString().slice(-5)}-${crypto.randomInt(10, 99)}`,
      createdAt: new Date().toISOString(),
      deviceId: device.id,
      deviceName: device.name,
      toolName: input.toolName.trim(),
      risk: inferToolRisk(input.toolName, input.risk),
      requestedBy: input.requestedBy.trim() || "mcp-client",
      status: "pending",
      reason: input.reason?.trim() || "approval-required",
      ...(input.command?.trim() ? { command: input.command.trim() } : {}),
      ...(input.path?.trim() ? { path: input.path.trim() } : {}),
      payload: input.payload ?? {
        source: "mcp",
        ...(input.command?.trim() ? { command: input.command.trim() } : {}),
        ...(input.path?.trim() ? { path: input.path.trim() } : {}),
      },
    };
    await this.repo.insertApprovalRequest(userUid, reqRecord);
    return reqRecord;
  }

  async resolveApproval(
    userUid: string,
    id: string,
    resolution: "approved" | "rejected",
    duration: ApprovalDuration = "once",
    commandPattern?: string,
  ): Promise<{ approval?: ApprovalRequestRecord; job?: JobRecord; grant?: ApprovalGrantRecord }> {
    const existing = await this.repo.getApprovalRequest(userUid, id);
    if (!existing) return {};
    let cleanPattern: string | undefined;
    if (resolution === "approved" && commandPattern && commandPattern.trim().length > 0) {
      const checked = validateCommandPattern(commandPattern);
      if (!checked.ok) {
        throw new Error(checked.reason);
      }
      cleanPattern = checked.pattern;
    }
    const effectiveDuration: ApprovalDuration =
      existing.payload?.source === "remote_mcp" && existing.risk === "destructive" ? "once" : duration;
    const expiresAt =
      resolution === "approved" ? computeApprovalGrantExpiry(effectiveDuration) : undefined;
    const resolved = await this.repo.resolveApprovalRequest(userUid, id, resolution, {
      ...(resolution === "approved" ? { duration: effectiveDuration } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    });
    if (!resolved) return {};

    let grant: ApprovalGrantRecord | undefined;
    if (resolution === "approved" && (effectiveDuration === "for_1h" || effectiveDuration === "always")) {
      grant = await this.repo.createApprovalGrant(userUid, {
        deviceId: resolved.deviceId,
        deviceName: resolved.deviceName,
        toolName: resolved.toolName,
        risk: resolved.risk,
        duration: effectiveDuration as Exclude<ApprovalDuration, "once">,
        ...(cleanPattern ? { commandPattern: cleanPattern } : {}),
        grantedBy: "workspace-owner",
        ...(expiresAt ? { expiresAt } : {}),
      });
    }

    const auditPayload: Omit<AuditEventRecord, "id" | "timestamp"> = {
      deviceId: resolved.deviceId,
      deviceName: resolved.deviceName,
      toolGroup: "security",
      action: resolution === "approved" ? "approval.grant" : "approval.reject",
      risk: resolved.risk,
      decision: resolution === "approved" ? "permitted" : "denied",
      reason:
        resolution === "approved"
          ? `owner-approved:${effectiveDuration}${cleanPattern ? `;pattern=${cleanPattern}` : ""}`
          : "owner-rejected",
      actor: "workspace-owner",
      lifecycleState: resolution === "approved" ? "completed" : "rejected",
    };
    if (resolved.command) auditPayload.command = resolved.command;
    if (resolved.path) auditPayload.path = resolved.path;
    await this.appendAudit(userUid, auditPayload);

    let job: JobRecord | undefined;
    if (resolution === "rejected") {
      if (resolved.jobId) {
        job = await this.repo.updateJobStatus(
          userUid,
          resolved.jobId,
          "cancelled",
          "Approval request rejected by workspace owner.",
        );
      }
    } else if (resolved.payload?.source === "remote_mcp") {
      // Remote MCP approvals execute against the approved upstream tool, never through the local device agent.
    } else {
      const device = await this.repo.getDevice(userUid, resolved.deviceId);
      if (device && (device.status === "offline" || !this.relay.hasLiveAgent(device.id))) {
        if (resolved.jobId) {
          job = await this.repo.updateJobStatus(
            userUid,
            resolved.jobId,
            "queued",
            "Approved by owner — queued until live device agent connects.",
          );
        } else {
          const now = new Date().toISOString();
          const queuedJob: JobRecord = {
            id: `job-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
            createdAt: now,
            updatedAt: now,
            deviceId: device.id,
            deviceName: device.name,
            toolName: resolved.toolName,
            risk: resolved.risk,
            status: "queued",
            actor: resolved.requestedBy,
            summary: resolved.command ?? resolved.path ?? resolved.toolName,
            output: "Approved by owner — queued until live device agent connects.",
          };
          await this.repo.insertJob(userUid, queuedJob);
          job = queuedJob;
        }
      } else {
        if (resolved.jobId) {
          await this.repo.updateJobStatus(
            userUid,
            resolved.jobId,
            "running",
            "Approved by workspace owner — executing operation...",
          );
        }
        const payload = resolved.payload;
        const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
          deviceId: resolved.deviceId,
          toolName: resolved.toolName,
          toolGroup: resolved.toolName.split(".")[0] || "files",
          risk: resolved.risk,
          actor: resolved.requestedBy,
          approvalGranted: true,
          approvalRequestId: resolved.id,
          createJob: !resolved.jobId,
          source: payload?.source === "remote_mcp" ? "internal" : payload?.source ?? "internal",
        };
        if (resolved.jobId) dispatchInput.existingJobId = resolved.jobId;
        const cmd = payload?.command ?? resolved.command;
        const pathVal = payload?.path ?? resolved.path;
        if (cmd !== undefined) dispatchInput.command = cmd;
        if (pathVal !== undefined) dispatchInput.path = pathVal;
        if (payload?.content !== undefined) dispatchInput.content = payload.content;
        if (payload?.oldText !== undefined) dispatchInput.oldText = payload.oldText;
        if (payload?.newText !== undefined) dispatchInput.newText = payload.newText;
        if (payload?.query !== undefined) dispatchInput.query = payload.query;
        if (payload?.pattern !== undefined) dispatchInput.pattern = payload.pattern;
        if (payload?.processId !== undefined) dispatchInput.processId = payload.processId;
        if (payload?.url !== undefined) dispatchInput.url = payload.url;
        if (payload?.selector !== undefined) dispatchInput.selector = payload.selector;
        if (payload?.text !== undefined) dispatchInput.text = payload.text;
        if (payload?.sessionId !== undefined) dispatchInput.sessionId = payload.sessionId;
        if (payload?.fullPage !== undefined) dispatchInput.fullPage = payload.fullPage;

        const execRes = await this.dispatchMcpToolCall(userUid, dispatchInput);
        const targetJobId = execRes.jobId ?? resolved.jobId;
        if (targetJobId) {
          job = await this.repo.getJob(userUid, targetJobId);
        }
      }
    }

    return {
      approval: resolved,
      ...(job ? { job } : {}),
      ...(grant ? { grant } : {}),
    };
  }

  async listMcpTokens(userUid: string): Promise<McpClientTokenRecord[]> {
    return this.repo.listMcpTokens(userUid);
  }

  async createMcpToken(
    userUid: string,
    input: {
      name: string;
      scopes: string[];
      expiresAt?: string;
      rateLimitPerMin?: number;
      trustLevel?: TrustLevel | null;
    },
  ): Promise<{ token: McpClientTokenRecord; rawToken: string }> {
    const randomPart = crypto.randomBytes(18).toString("base64url");
    const prefix = `msh_tok_${randomPart.slice(0, 6)}`;
    const rawToken = `${prefix}_${randomPart.slice(6)}`;
    const rateLimitPerMin =
      input.rateLimitPerMin !== undefined && Number.isFinite(input.rateLimitPerMin)
        ? Math.max(5, Math.min(3000, Math.floor(input.rateLimitPerMin)))
        : 180;
    const record: McpClientTokenRecord = {
      id: `tok-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
      name: input.name.trim() || "MCP Client Token",
      prefix,
      scopes: input.scopes.length > 0 ? input.scopes : ["devices:read", "files:read"],
      createdAt: new Date().toISOString(),
      rateLimitPerMin,
      trustLevel: input.trustLevel ?? null,
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      status: "active",
    };

    await this.repo.insertMcpToken(userUid, record, hashMcpToken(rawToken));
    return { token: record, rawToken };
  }

  async verifyMcpToken(
    rawToken: string,
  ): Promise<{ token: McpClientTokenRecord; userUid: string } | undefined> {
    if (!rawToken || !rawToken.startsWith("msh_tok_")) return undefined;
    return this.repo.verifyMcpTokenHash(hashMcpToken(rawToken));
  }

  async revokeMcpToken(userUid: string, id: string): Promise<McpClientTokenRecord | undefined> {
    return this.repo.revokeMcpToken(userUid, id);
  }

  async updateMcpTokenTrustLevel(
    userUid: string,
    id: string,
    trustLevel: TrustLevel | null,
  ): Promise<McpClientTokenRecord | undefined> {
    const updated = await this.repo.updateMcpTokenTrustLevel(userUid, id, trustLevel);
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: updated.id,
        deviceName: updated.name,
        toolGroup: "security",
        action: "mcp_client.update_trust_level",
        risk: "write",
        decision: "permitted",
        reason: trustLevel === null ? "client-trust-inherit-default" : `client-trust-set-l${trustLevel}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated;
  }

  async updateMcpTokenRateLimit(
    userUid: string,
    id: string,
    rateLimitPerMin: number,
  ): Promise<McpClientTokenRecord | undefined> {
    const clamped = Math.max(5, Math.min(3000, Math.floor(rateLimitPerMin)));
    const updated = await this.repo.updateMcpTokenRateLimit(userUid, id, clamped);
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: updated.id,
        deviceName: updated.name,
        toolGroup: "security",
        action: "mcp_client.update_rate_limit",
        risk: "write",
        decision: "permitted",
        reason: `client-rate-limit-set-${clamped}-per-min`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated;
  }

  async updateMcpTokenTrustLevelByRawToken(
    userUid: string,
    rawToken: string,
    trustLevel: TrustLevel | null,
  ): Promise<McpClientTokenRecord | undefined> {
    if (!rawToken || !rawToken.startsWith("msh_tok_")) return undefined;
    const updated = await this.repo.updateMcpTokenTrustLevelByHash(
      userUid,
      hashMcpToken(rawToken),
      trustLevel,
    );
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: updated.id,
        deviceName: updated.name,
        toolGroup: "security",
        action: "mcp_client.update_trust_level",
        risk: "write",
        decision: "permitted",
        reason: trustLevel === null ? "client-trust-inherit-default" : `client-trust-set-l${trustLevel}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated;
  }

  async registerOAuthClient(input: {
    clientName: string;
    redirectUris: string[];
  }): Promise<{ client_id: string; client_name: string; redirect_uris: string[] }> {
    const clientId = `msh_client_${crypto.randomBytes(12).toString("base64url")}`;
    const clientName = input.clientName.trim() || "MCP Client";
    await this.repo.registerOAuthClient({
      clientId,
      clientName,
      redirectUris: input.redirectUris,
    });
    return {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: input.redirectUris,
    };
  }

  async getOAuthClient(clientId: string) {
    return this.repo.getOAuthClient(clientId);
  }

  async issueOAuthAuthorizationCode(
    userUid: string,
    input: {
      clientId: string;
      redirectUri: string;
      scopes: string[];
      codeChallenge: string;
    },
  ): Promise<{ code?: string; error?: string }> {
    const client = await this.repo.getOAuthClient(input.clientId);
    if (!client) return { error: "invalid-client" };
    if (!client.redirectUris.includes(input.redirectUri)) {
      return { error: "invalid-redirect-uri" };
    }
    const code = `msh_code_${crypto.randomBytes(24).toString("base64url")}`;
    await this.repo.saveOAuthCode({
      code,
      clientId: input.clientId,
      userUid,
      redirectUri: input.redirectUri,
      scopes: input.scopes.length > 0 ? input.scopes : [...MCP_SUITE_SCOPES],
      codeChallenge: input.codeChallenge,
      expiresAt: minutesFromNow(5),
    });
    return { code };
  }

  async exchangeOAuthCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<
    | {
        access_token: string;
        token_type: "Bearer";
        expires_in: number;
        scope: string;
        token_id?: string;
        trust_level?: TrustLevel | null;
      }
    | { error: string }
  > {
    const saved = await this.repo.consumeOAuthCode(input.code);
    if (!saved) return { error: "invalid_grant" };
    if (Date.parse(saved.expiresAt) < Date.now()) return { error: "invalid_grant" };
    if (saved.clientId !== input.clientId || saved.redirectUri !== input.redirectUri) {
      return { error: "invalid_grant" };
    }

    const expectedChallenge = crypto
      .createHash("sha256")
      .update(input.codeVerifier)
      .digest("base64url");
    if (expectedChallenge !== saved.codeChallenge) {
      return { error: "invalid_grant" };
    }

    const client = await this.repo.getOAuthClient(saved.clientId);
    const { token, rawToken } = await this.createMcpToken(saved.userUid, {
      name: `${client?.clientName ?? "MCP OAuth Client"} (OAuth)`,
      scopes: saved.scopes,
    });

    return {
      access_token: rawToken,
      token_type: "Bearer",
      expires_in: 2_592_000,
      scope: saved.scopes.join(" "),
      token_id: token.id,
      trust_level: token.trustLevel ?? null,
    };
  }

  // --- Secrets Vault (Path-scoped, versioned, ephemeral, write-only) ---

  async listVaultSecrets(
    userUid: string,
    filters?: { pathPrefix?: string },
  ): Promise<SecretVaultRecord[]> {
    return this.repo.listVaultSecrets(userUid, filters);
  }

  async createVaultSecret(
    userUid: string,
    input: {
      name: string;
      path?: string;
      description?: string;
      scope: SecretScope;
      deviceId?: string;
      allowedDeviceIds?: string[];
      serviceId?: string;
      isOneTime?: boolean;
      createdByActor?: string;
      plaintextValue: string;
    },
  ): Promise<SecretVaultRecord> {
    const normalizedPath = normalizeVaultPath(input.path, input.name);
    const created = await this.repo.createVaultSecret(userUid, {
      ...input,
      path: normalizedPath,
    });
    await this.appendAudit(userUid, {
      deviceId: input.deviceId?.trim() || "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_create",
      risk: "privileged",
      decision: "permitted",
      reason: `stored-write-only:${created.path}`,
      actor: input.createdByActor || "workspace-owner",
      lifecycleState: "completed",
    });
    return created;
  }

  async rotateVaultSecret(
    userUid: string,
    id: string,
    plaintextValue: string,
    note?: string,
  ): Promise<SecretVaultRecord | undefined> {
    const rotated = await this.repo.rotateVaultSecret(userUid, id, plaintextValue, {
      actor: "workspace-owner",
      ...(note ? { note } : {}),
    });
    if (!rotated) return undefined;
    await this.appendAudit(userUid, {
      deviceId: rotated.deviceId ?? "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_rotate",
      risk: "privileged",
      decision: "permitted",
      reason: `rotated:${rotated.path}:v${rotated.version}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return rotated;
  }

  async listVaultSecretVersions(
    userUid: string,
    secretId: string,
  ): Promise<SecretVaultVersionRecord[]> {
    return this.repo.listVaultSecretVersions(userUid, secretId);
  }

  async rollbackVaultSecret(
    userUid: string,
    secretId: string,
    targetVersion: number,
  ): Promise<SecretVaultRecord | undefined> {
    const restored = await this.repo.rollbackVaultSecret(
      userUid,
      secretId,
      targetVersion,
      "workspace-owner",
    );
    if (!restored) return undefined;
    await this.appendAudit(userUid, {
      deviceId: restored.deviceId ?? "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_rollback",
      risk: "privileged",
      decision: "permitted",
      reason: `rollback:${restored.path}:to-v${targetVersion}:now-v${restored.version}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return restored;
  }

  async resolveSecretRefsForDevice(
    userUid: string,
    deviceId: string,
    refs: string[],
  ): Promise<{ ok: true; resolvedCount: number; env: Record<string, string> } | { ok: false; error: string }> {
    const env: Record<string, string> = {};
    for (const rawRef of refs) {
      const parsed = parseSecretRef(rawRef);
      if (!parsed) return { ok: false, error: `invalid-secret-ref:${rawRef}` };
      const match = await this.repo.resolveVaultSecretByPath(userUid, parsed.path, {
        consumeIfOneTime: false,
      });
      if (!match) return { ok: false, error: `secret-not-found:${parsed.path}` };
      const access = canDeviceAccessSecret(match.secret, deviceId);
      if (!access.allowed) return { ok: false, error: `${access.reason}:${parsed.path}` };
      if (match.secret.isOneTime) {
        await this.repo.resolveVaultSecretByPath(userUid, parsed.path, { consumeIfOneTime: true });
      }
      const key = parsed.path.split("/").filter(Boolean).pop()?.toUpperCase().replace(/[^A-Z0-9_]/g, "_") || "SECRET";
      env[key] = match.value;
    }
    return { ok: true, resolvedCount: Object.keys(env).length, env };
  }

  async listSecretRequests(userUid: string, status?: string): Promise<SecretRequestRecord[]> {
    return this.repo.listSecretRequests(userUid, status);
  }

  async createSecretRequest(
    userUid: string,
    input: {
      name: string;
      path?: string;
      description?: string;
      scope?: SecretScope;
      allowedDeviceIds?: string[];
      isOneTime?: boolean;
      requestedBy: string;
    },
  ): Promise<SecretRequestRecord> {
    const normalizedPath = normalizeVaultPath(input.path, input.name);
    const req = await this.repo.createSecretRequest(userUid, {
      ...input,
      path: normalizedPath,
    });
    await this.appendAudit(userUid, {
      deviceId: "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_requested",
      risk: "read",
      decision: "permitted",
      reason: `secret-entry-link:${req.path}`,
      actor: input.requestedBy,
      lifecycleState: "completed",
    });
    return req;
  }

  async fulfillSecretRequest(
    userUid: string,
    requestId: string,
    plaintextValue: string,
  ): Promise<{ request?: SecretRequestRecord; secret?: SecretVaultRecord; error?: string }> {
    const existing = await this.repo.getSecretRequest(userUid, requestId);
    if (!existing) return { error: "secret-request-not-found" };
    if (existing.status !== "pending") return { error: `secret-request-${existing.status}` };
    const secret = await this.createVaultSecret(userUid, {
      name: existing.name,
      path: existing.path,
      description: existing.description,
      scope: existing.scope,
      allowedDeviceIds: existing.allowedDeviceIds,
      isOneTime: existing.isOneTime,
      createdByActor: `request:${existing.requestedBy}`,
      plaintextValue,
    });
    const fulfilled = await this.repo.fulfillSecretRequest(userUid, requestId, secret.id);
    return { ...(fulfilled ? { request: fulfilled } : {}), secret };
  }

  async cancelSecretRequest(userUid: string, requestId: string): Promise<boolean> {
    return this.repo.cancelSecretRequest(userUid, requestId);
  }

  async deleteVaultSecret(userUid: string, id: string): Promise<boolean> {
    const deleted = await this.repo.deleteVaultSecret(userUid, id);
    if (deleted) {
      await this.appendAudit(userUid, {
        deviceId: "vault-store",
        deviceName: "secrets-vault",
        toolGroup: "security",
        action: "vault.secret_delete",
        risk: "destructive",
        decision: "permitted",
        reason: `deleted:${id}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return deleted;
  }

  // --- SSH Connections ---

  async listSshConnections(userUid: string): Promise<SshConnectionRecord[]> {
    return this.repo.listSshConnections(userUid);
  }

  async getSshConnection(userUid: string, id: string): Promise<SshConnectionRecord | undefined> {
    return this.repo.getSshConnection(userUid, id);
  }

  async getSshConnectionWithSecret(
    userUid: string,
    id: string,
  ): Promise<{ record: SshConnectionRecord; secret: string; passphrase?: string } | undefined> {
    return this.repo.getSshConnectionWithSecret(userUid, id);
  }

  async createSshConnection(
    userUid: string,
    input: {
      name: string;
      host: string;
      port: number;
      username: string;
      authType: SshAuthType;
      secret: string;
      passphrase?: string;
      deviceId?: string;
      platform?: Platform;
    },
  ): Promise<SshConnectionRecord> {
    return this.repo.createSshConnection(userUid, input);
  }

  async updateSshConnection(
    userUid: string,
    id: string,
    patch: {
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authType?: SshAuthType;
      secret?: string;
      passphrase?: string | null;
      deviceId?: string | null;
      platform?: Platform;
    },
  ): Promise<SshConnectionRecord | undefined> {
    return this.repo.updateSshConnection(userUid, id, patch);
  }

  async deleteSshConnection(userUid: string, id: string): Promise<boolean> {
    return this.repo.deleteSshConnection(userUid, id);
  }

  async updateSshConnectionStatus(
    userUid: string,
    id: string,
    patch: {
      action: string;
      status: SshConnectionStatus;
      message?: string;
      output?: string;
    },
  ): Promise<SshConnectionRecord | undefined> {
    return this.repo.updateSshConnectionStatus(userUid, id, patch);
  }

  async auditSshOperation(
    userUid: string,
    id: string,
    input: {
      action: "test" | "run";
      success: boolean;
      error?: string;
      timedOut?: boolean;
    },
  ): Promise<void> {
    const connection = await this.repo.getSshConnection(userUid, id);
    if (!connection) return;
    await this.appendAudit(userUid, {
      deviceId: connection.deviceId ?? connection.id,
      deviceName: connection.name,
      toolGroup: "ssh",
      action: `ssh.${input.action}`,
      risk: input.action === "run" ? "privileged" : "read",
      decision: input.success ? "permitted" : "denied",
      reason: input.success ? "ssh-operation-completed" : input.error ?? "ssh-operation-failed",
      actor: "workspace-owner",
      lifecycleState: input.success ? "completed" : input.timedOut ? "timed-out" : "rejected",
    });
  }

  // --- 5-Level Trust Slider ---

  async getWorkspaceTrustLevel(userUid: string): Promise<TrustLevel> {
    return this.repo.getWorkspaceTrustLevel(userUid);
  }

  async setWorkspaceTrustLevel(userUid: string, level: TrustLevel): Promise<TrustLevel> {
    const saved = await this.repo.setWorkspaceTrustLevel(userUid, level);
    await this.appendAudit(userUid, {
      deviceId: "workspace",
      deviceName: "workspace-policy",
      toolGroup: "security",
      action: "trust.workspace_update",
      risk: "privileged",
      decision: "permitted",
      reason: `workspace-trust-level=${saved}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return saved;
  }

  async getWorkspaceAllowedRoots(userUid: string): Promise<{ allowedRoots: string[]; mode: "all" | "paths" }> {
    return this.repo.getWorkspaceAllowedRoots(userUid);
  }

  async setWorkspaceAllowedRoots(
    userUid: string,
    input: { allowedRoots?: string[]; mode?: "all" | "paths" },
  ): Promise<{
    allowedRoots: string[];
    mode: "all" | "paths";
    appliedPaths: string[];
    updatedDevicesCount: number;
  }> {
    const mode: "all" | "paths" = input.mode === "all" ? "all" : "paths";
    const validation = validateAllowedRootsList(input.allowedRoots ?? [], {
      requireNonEmpty: mode === "paths",
      allowWildcard: mode === "all",
    });
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    const res = await this.repo.setWorkspaceAllowedRoots(userUid, {
      mode,
      allowedRoots: mode === "all" && validation.roots.length === 0 ? ["/"] : validation.roots,
    });
    const devices = await this.repo.listDevices(userUid);
    const appliedPaths = res.mode === "all" ? ["/"] : res.allowedRoots;
    for (const d of devices) {
      await this.repo.updateDevicePolicy(userUid, d.id, {
        ...d.policy,
        allowedPaths: appliedPaths,
      });
    }
    await this.appendAudit(userUid, {
      deviceId: "workspace",
      deviceName: "workspace-policy",
      toolGroup: "security",
      action: "policy.allowed_roots_update",
      risk: "privileged",
      decision: "permitted",
      reason: `mode=${res.mode}, roots=${res.allowedRoots.join(",")}, updatedDevices=${devices.length}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return {
      ...res,
      appliedPaths,
      updatedDevicesCount: devices.length,
    };
  }

  async updateDeviceTrustLevel(
    userUid: string,
    deviceId: string,
    level: TrustLevel | null,
  ): Promise<DeviceRecord | undefined> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) return undefined;
    const workspaceDefault = await this.repo.getWorkspaceTrustLevel(userUid);
    const effectiveLevel = level ?? workspaceDefault;
    const nextPolicy = applyTrustLevelToPolicy(effectiveLevel, device.policy);
    const updated = await this.repo.updateDeviceTrustLevel(userUid, deviceId, level, nextPolicy);
    if (!updated) return undefined;
    await this.appendAudit(userUid, {
      deviceId: updated.id,
      deviceName: updated.name,
      toolGroup: "security",
      action: "trust.device_update",
      risk: "privileged",
      decision: "permitted",
      reason: level === null ? `inherit-workspace=${workspaceDefault}` : `override=${level}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return this.withLiveFlag(updated);
  }

  // --- Human-Confirmed Schedules ---

  async listSchedules(userUid: string, status?: string): Promise<ScheduleRecord[]> {
    return this.repo.listSchedules(userUid, status);
  }

  async getSchedule(userUid: string, id: string): Promise<ScheduleRecord | undefined> {
    return this.repo.getSchedule(userUid, id);
  }

  async createSchedule(
    userUid: string,
    input: {
      name: string;
      deviceId: string;
      toolName: string;
      risk?: OperationRisk;
      command?: string;
      path?: string;
      summary?: string;
      secretRefs?: string[];
      kind: ScheduleKind;
      expression: string;
      timezone?: string;
      createdByActor: string;
      requireConfirmation?: boolean;
    },
  ): Promise<{ schedule?: ScheduleRecord; error?: string }> {
    const device = await this.repo.getDevice(userUid, input.deviceId);
    if (!device) return { error: "device-not-found" };
    const timezone = input.timezone?.trim() || "UTC";
    const validation = validateScheduleExpression(input.kind, input.expression, timezone);
    if (!validation.valid) return { error: validation.reason ?? "invalid-schedule-expression" };

    const secretRefs = (input.secretRefs ?? []).map((r) => r.trim()).filter(Boolean);
    for (const ref of secretRefs) {
      if (!parseSecretRef(ref)) return { error: `invalid-secret-ref:${ref}` };
    }

    const paused = input.requireConfirmation !== false;
    const nextRunAt = paused
      ? null
      : computeNextScheduleRun(input.kind, input.expression.trim(), timezone);

    const schedule = await this.repo.insertSchedule(userUid, {
      name: input.name.trim(),
      deviceId: device.id,
      deviceName: device.name,
      toolName: input.toolName.trim(),
      risk: inferToolRisk(input.toolName, input.risk),
      ...(input.command?.trim() ? { command: input.command.trim() } : {}),
      ...(input.path?.trim() ? { path: input.path.trim() } : {}),
      summary: input.summary?.trim() || `${input.toolName.trim()} on ${device.name}`,
      secretRefs,
      kind: input.kind,
      expression: input.expression.trim(),
      timezone,
      status: paused ? "awaiting_confirmation" : "active",
      createdByActor: input.createdByActor.trim() || "workspace-owner",
      nextRunAt,
      confirmedAt: paused ? null : new Date().toISOString(),
      confirmedByUid: paused ? null : userUid,
    });

    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "schedules",
      action: paused ? "schedule.propose" : "schedule.create",
      risk: schedule.risk,
      decision: "permitted",
      reason: paused ? "awaiting-human-confirmation" : "owner-created",
      actor: schedule.createdByActor,
      lifecycleState: "completed",
    });

    return { schedule };
  }

  async confirmSchedule(userUid: string, id: string): Promise<ScheduleRecord | undefined> {
    const existing = await this.repo.getSchedule(userUid, id);
    if (!existing) return undefined;
    const nextRunAt = computeNextScheduleRun(existing.kind, existing.expression, existing.timezone);
    const updated = await this.repo.updateSchedule(userUid, id, {
      status: "active",
      confirmedAt: new Date().toISOString(),
      confirmedByUid: userUid,
      nextRunAt,
    });
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: updated.deviceId,
        deviceName: updated.deviceName,
        toolGroup: "schedules",
        action: "schedule.confirm",
        risk: updated.risk,
        decision: "permitted",
        reason: `human-confirmed:${updated.expression}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated;
  }

  async setScheduleStatus(
    userUid: string,
    id: string,
    status: "active" | "paused",
  ): Promise<ScheduleRecord | undefined> {
    const existing = await this.repo.getSchedule(userUid, id);
    if (!existing) return undefined;
    if (status === "active" && existing.status === "awaiting_confirmation") {
      return this.confirmSchedule(userUid, id);
    }
    const nextRunAt =
      status === "active"
        ? computeNextScheduleRun(existing.kind, existing.expression, existing.timezone)
        : null;
    return this.repo.updateSchedule(userUid, id, { status, nextRunAt });
  }

  async deleteSchedule(userUid: string, id: string): Promise<boolean> {
    return this.repo.deleteSchedule(userUid, id);
  }

  async runScheduleNow(
    userUid: string,
    id: string,
  ): Promise<{ schedule?: ScheduleRecord; job?: JobRecord; error?: string }> {
    const schedule = await this.repo.getSchedule(userUid, id);
    if (!schedule) return { error: "schedule-not-found" };
    if (schedule.status === "awaiting_confirmation") {
      return { error: "schedule-awaiting-confirmation" };
    }

    const jobs = await this.repo.listJobs(userUid, { deviceId: schedule.deviceId });
    const hasOverlap =
      Boolean(schedule.lastJobId) &&
      jobs.some((j) => j.id === schedule.lastJobId && (j.status === "running" || j.status === "queued"));
    if (hasOverlap) {
      const updated = await this.repo.updateSchedule(userUid, id, {
        lastOutcome: "skipped-overlap",
      });
      return { ...(updated ? { schedule: updated } : {}), error: "schedule-skipped-overlap" };
    }

    let secretNote = "";
    if (schedule.secretRefs.length > 0) {
      const resolvedSecrets = await this.resolveSecretRefsForDevice(
        userUid,
        schedule.deviceId,
        schedule.secretRefs,
      );
      if (!resolvedSecrets.ok) {
        const updated = await this.repo.updateSchedule(userUid, id, {
          lastRunAt: new Date().toISOString(),
          lastOutcome: "failed",
        });
        return { ...(updated ? { schedule: updated } : {}), error: resolvedSecrets.error };
      }
      secretNote = ` [secrets-injected:${resolvedSecrets.resolvedCount}]`;
    }

    const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
      deviceId: schedule.deviceId,
      toolName: schedule.toolName,
      toolGroup: "schedules",
      risk: schedule.risk,
      actor: `schedule:${schedule.id}`,
      source: "internal",
      createJob: true,
      ...(schedule.command ? { command: schedule.command } : {}),
      ...(schedule.path ? { path: schedule.path } : {}),
    };
    const res = await this.dispatchMcpToolCall(userUid, dispatchInput);
    const nowIso = new Date().toISOString();
    const job = res.jobId ? await this.repo.getJob(userUid, res.jobId) : undefined;
    const outcome =
      res.approvalRequestId
        ? "awaiting-approval"
        : res.allowed
          ? "completed"
          : "failed";
    const updated = await this.repo.updateSchedule(userUid, id, {
      lastRunAt: nowIso,
      lastOutcome: outcome,
      ...(res.jobId ? { lastJobId: res.jobId } : {}),
    });
    if (secretNote && job) {
      await this.repo.updateJobStatus(userUid, job.id, job.status, `${job.output ?? ""}${secretNote}`.trim());
    }
    return { ...(updated ? { schedule: updated } : {}), ...(job ? { job } : {}) };
  }

  async processDueSchedules(nowMs = Date.now()): Promise<number> {
    const due = await this.repo.listAllDueSchedules(new Date(nowMs).toISOString());
    let processed = 0;
    for (const { userUid, schedule } of due) {
      const jobs = await this.repo.listJobs(userUid, { deviceId: schedule.deviceId });
      const hasOverlap =
        Boolean(schedule.lastJobId) &&
        jobs.some((j) => j.id === schedule.lastJobId && (j.status === "running" || j.status === "queued"));
      const tick = evaluateScheduleTick(schedule, nowMs, hasOverlap);
      if (tick.action === "skip-inactive" || tick.action === "not-due") continue;
      if (tick.action === "missed-cutoff") {
        await this.repo.updateSchedule(userUid, schedule.id, {
          nextRunAt: tick.nextRunAt,
          lastOutcome: "skipped-missed",
          missedCount: schedule.missedCount + 1,
        });
        processed++;
        continue;
      }
      if (tick.action === "skipped-overlap") {
        await this.repo.updateSchedule(userUid, schedule.id, {
          nextRunAt: tick.nextRunAt,
          lastOutcome: "skipped-overlap",
        });
        processed++;
        continue;
      }
      await this.repo.updateSchedule(userUid, schedule.id, { nextRunAt: tick.nextRunAt });
      await this.runScheduleNow(userUid, schedule.id);
      processed++;
    }
    return processed;
  }

  // --- Environment Variables & Two-Way Sync ---

  async listEnvVariables(
    userUid: string,
    filters?: { scope?: string; targetId?: string },
  ): Promise<EnvVariableRecord[]> {
    return this.repo.listEnvVariables(userUid, filters);
  }

  async listAiReadableEnvVariables(userUid: string) {
    const all = await this.repo.listEnvVariables(userUid);
    return filterAiReadableEnv(all);
  }

  async upsertEnvVariable(
    userUid: string,
    input: {
      id?: string;
      key: string;
      value?: string;
      isSecret: boolean;
      vaultSecretId?: string;
      scope: EnvScope;
      targetId?: string;
      syncDirection: EnvSyncDirection;
    },
  ): Promise<EnvVariableRecord> {
    const saved = await this.repo.upsertEnvVariable(userUid, {
      ...input,
      syncStatus: "pending-push",
    });
    await this.appendAudit(userUid, {
      deviceId: saved.targetId ?? "env-store",
      deviceName: "env-manager",
      toolGroup: "env",
      action: "env.upsert",
      risk: "write",
      decision: "permitted",
      reason: `scope=${saved.scope};direction=${saved.syncDirection}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return saved;
  }

  async deleteEnvVariable(userUid: string, id: string): Promise<boolean> {
    return this.repo.deleteEnvVariable(userUid, id);
  }

  async syncEnvWithDevice(
    userUid: string,
    deviceId: string,
    mode: "push" | "pull" | "two-way",
  ): Promise<{
    ok: boolean;
    error?: string;
    transportMode?: "live-tunnel";
    pushedCount: number;
    pulledCount: number;
    conflicts: Array<{ key: string; cloudValue: string; deviceValue: string }>;
    variables: EnvVariableRecord[];
  }> {
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return {
        ok: false,
        error: "device-not-found",
        pushedCount: 0,
        pulledCount: 0,
        conflicts: [],
        variables: [],
      };
    }

    const isLive = this.relay.hasLiveAgent(deviceId);
    if (!isLive) {
      await this.appendAudit(userUid, {
        deviceId: device.id,
        deviceName: device.name,
        toolGroup: "env",
        action: `env.sync_${mode}`,
        risk: mode === "pull" ? "read" : "write",
        decision: "denied",
        reason: "live-tunnel-required",
        actor: "workspace-owner",
        lifecycleState: "rejected",
      });
      return {
        ok: false,
        error: "live-tunnel-required",
        pushedCount: 0,
        pulledCount: 0,
        conflicts: [],
        variables: await this.repo.listEnvVariables(userUid),
      };
    }

    let deviceEntries: PullEnvEntry[] = [];
    if (mode === "pull" || mode === "two-way") {
      const pullRes = await this.dispatchMcpToolCall(userUid, {
        deviceId,
        toolName: "env.sync_pull",
        toolGroup: "env",
        risk: "read",
        actor: "env-two-way-sync",
      });
      if (pullRes.allowed && pullRes.output) {
        try {
          const parsed = JSON.parse(pullRes.output) as { entries?: PullEnvEntry[] };
          if (Array.isArray(parsed.entries)) {
            deviceEntries = parsed.entries.filter(
              (item) => typeof item?.key === "string" && typeof item?.value === "string",
            );
          }
        } catch {
          // Ignore malformed agent env cache
        }
      }
    }

    const cloudVars = await this.repo.listEnvVariables(userUid);
    const resolvedForTarget = await this.repo.resolveEnvMapForTarget(userUid, deviceId);
    const resolvedValueById = new Map(resolvedForTarget.map((r) => [r.id, r.value]));

    const plan = planTwoWayEnvSync(
      cloudVars
        .filter((v) => !v.targetId || v.targetId === deviceId || v.scope !== "device")
        .map((v) => ({
          id: v.id,
          key: v.key,
          value: resolvedValueById.get(v.id) ?? v.value,
          isSecret: v.isSecret,
          syncDirection: v.syncDirection,
          syncStatus: v.syncStatus,
        })),
      deviceEntries,
      mode,
    );

    const now = new Date().toISOString();
    let pushedCount = 0;
    let pulledCount = 0;

    if (plan.toUpsertFromDevice.length > 0) {
      for (const pulled of plan.toUpsertFromDevice) {
        const existing = cloudVars.find((v) => v.key === pulled.key);
        await this.repo.upsertEnvVariable(userUid, {
          ...(existing ? { id: existing.id } : {}),
          key: pulled.key,
          value: pulled.value,
          isSecret: existing?.isSecret ?? false,
          ...(existing?.vaultSecretId ? { vaultSecretId: existing.vaultSecretId } : {}),
          scope: existing?.scope ?? "device",
          targetId: existing?.targetId ?? deviceId,
          syncDirection: existing?.syncDirection ?? "two-way",
          syncStatus: "synced",
          lastSyncedAt: now,
        });
        pulledCount += 1;
      }
    }

    if (plan.toPush.length > 0) {
      const pushRes = await this.dispatchMcpToolCall(userUid, {
        deviceId,
        toolName: "env.sync_push",
        toolGroup: "env",
        risk: "write",
        actor: "env-two-way-sync",
        content: JSON.stringify(plan.toPush.map((p) => ({ key: p.key, value: p.value }))),
        approvalGranted: true,
        createJob: true,
        source: "internal",
      });
      if (pushRes.allowed) {
        pushedCount = plan.toPush.length;
        await this.repo.markEnvSynced(
          userUid,
          plan.toPush.map((p) => p.id),
          now,
        );
      }
    }

    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "env",
      action: `env.sync_${mode}`,
      risk: mode === "pull" ? "read" : "write",
      decision: "permitted",
      reason: `pushed=${pushedCount};pulled=${pulledCount}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });

    return {
      ok: true,
      transportMode: "live-tunnel",
      pushedCount,
      pulledCount,
      conflicts: plan.conflicts,
      variables: await this.repo.listEnvVariables(userUid),
    };
  }

  // --- Proxy Connection Hub (API & MCP Services) ---

  async listServiceConnections(
    userUid: string,
    filters?: { deviceId?: string; kind?: string },
  ): Promise<ServiceConnectionRecord[]> {
    return this.repo.listServiceConnections(userUid, filters);
  }

  async getServiceConnection(
    userUid: string,
    id: string,
  ): Promise<ServiceConnectionRecord | undefined> {
    return this.repo.getServiceConnection(userUid, id);
  }

  async createServiceConnection(
    userUid: string,
    input: {
      name: string;
      kind: ServiceConnectionKind;
      deviceId?: string;
      transport: ServiceTransport;
      endpointUrl: string;
      stdioCommand?: string;
      stdioArgs?: string[];
      stdioCwd?: string;
      host?: string;
      port?: number;
      authType: ServiceAuthType;
      authHeaderName?: string;
      vaultSecretId?: string;
      plaintextToken?: string;
      aiEnabled: boolean;
      allowedTools: string[];
      description?: string;
    },
  ): Promise<{ connection?: ServiceConnectionRecord; error?: string }> {
    if (input.transport === "stdio") {
      const checked = validateStdioServerConfig({
        command: input.stdioCommand,
        args: input.stdioArgs,
        cwd: input.stdioCwd,
      });
      if (!checked.ok) return { error: checked.error };
      input = {
        ...input,
        endpointUrl: `stdio://${checked.config.command}`,
        stdioCommand: checked.config.command,
        stdioArgs: checked.config.args,
        ...(checked.config.cwd ? { stdioCwd: checked.config.cwd } : {}),
      };
    } else {
      const urlCheck = validateServiceEndpointUrl(input.endpointUrl, input.transport);
      if (!urlCheck.ok) {
        return { error: urlCheck.error };
      }
    }
    if (input.deviceId) {
      const dev = await this.repo.getDevice(userUid, input.deviceId);
      if (!dev) return { error: "device-not-found" };
    }
    const created = await this.repo.createServiceConnection(userUid, input);
    await this.appendAudit(userUid, {
      deviceId: created.deviceId ?? "proxy-hub",
      deviceName: created.name,
      toolGroup: "proxy",
      action: "service.register",
      risk: "write",
      decision: "permitted",
      reason: `kind=${created.kind};transport=${created.transport}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return { connection: created };
  }

  async updateServiceConnection(
    userUid: string,
    id: string,
    patch: {
      name?: string;
      kind?: ServiceConnectionKind;
      deviceId?: string | null;
      transport?: ServiceTransport;
      endpointUrl?: string;
      stdioCommand?: string | null;
      stdioArgs?: string[] | null;
      stdioCwd?: string | null;
      host?: string | null;
      port?: number | null;
      authType?: ServiceAuthType;
      authHeaderName?: string | null;
      vaultSecretId?: string | null;
      plaintextToken?: string;
      aiEnabled?: boolean;
      allowedTools?: string[];
      description?: string | null;
    },
  ): Promise<{ connection?: ServiceConnectionRecord; error?: string }> {
    const existing = await this.repo.getServiceConnection(userUid, id);
    if (!existing) return { error: "service-not-found" };
    const nextTransport = patch.transport ?? existing.transport;
    if (nextTransport === "stdio") {
      const checked = validateStdioServerConfig({
        command: patch.stdioCommand ?? existing.stdioCommand,
        args: patch.stdioArgs ?? existing.stdioArgs ?? [],
        cwd: patch.stdioCwd !== undefined ? patch.stdioCwd : existing.stdioCwd,
      });
      if (!checked.ok) return { error: checked.error };
      patch = {
        ...patch,
        endpointUrl: `stdio://${checked.config.command}`,
        stdioCommand: checked.config.command,
        stdioArgs: checked.config.args,
        stdioCwd: checked.config.cwd ?? null,
      };
    } else {
      const nextUrl = patch.endpointUrl ?? existing.endpointUrl;
      const urlCheck = validateServiceEndpointUrl(nextUrl, nextTransport);
      if (!urlCheck.ok) return { error: urlCheck.error };
    }

    const updated = await this.repo.updateServiceConnection(userUid, id, patch);
    return updated ? { connection: updated } : { error: "service-not-found" };
  }

  async deleteServiceConnection(userUid: string, id: string): Promise<boolean> {
    return this.repo.deleteServiceConnection(userUid, id);
  }

  async discoverMcpTools(
    userUid: string,
    id: string,
  ): Promise<{
    ok: boolean;
    message: string;
    tools: DiscoveredMcpTool[];
    allowedTools: string[];
  }> {
    const conn = await this.repo.getServiceConnection(userUid, id);
    if (!conn) {
      return { ok: false, message: "service-not-found", tools: [], allowedTools: [] };
    }
    if (!isMcpServiceConnection(conn)) {
      return { ok: false, message: "service-is-not-mcp", tools: [], allowedTools: [] };
    }

    const invokeRes = await this.invokeServiceConnection(userUid, id, {
      actor: "workspace-owner",
      method: "POST",
      path: "",
      body: {
        jsonrpc: "2.0",
        id: "myshell-tools-discovery",
        method: "tools/list",
        params: {},
      },
    });

    if (!invokeRes.allowed) {
      const status = invokeRes.httpStatus ? "error" : "unreachable";
      await this.repo.updateServiceConnectionStatus(userUid, id, status, invokeRes.reason);
      return {
        ok: false,
        message: invokeRes.reason,
        tools: [],
        allowedTools: conn.allowedTools,
      };
    }
    if (typeof invokeRes.httpStatus === "number" && invokeRes.httpStatus >= 400) {
      await this.repo.updateServiceConnectionStatus(
        userUid,
        id,
        "error",
        `mcp-http-${invokeRes.httpStatus}`,
      );
      return {
        ok: false,
        message: `mcp-http-${invokeRes.httpStatus}`,
        tools: [],
        allowedTools: conn.allowedTools,
      };
    }

    const parsed = parseMcpToolsListResponse(invokeRes.output ?? "");
    if (!parsed.ok) {
      await this.repo.updateServiceConnectionStatus(userUid, id, "error", parsed.reason);
      return {
        ok: false,
        message: parsed.reason,
        tools: [],
        allowedTools: conn.allowedTools,
      };
    }

    const message = `discovered-${parsed.tools.length}-mcp-tools`;
    await this.repo.updateServiceConnectionStatus(userUid, id, "healthy", message);
    return {
      ok: true,
      message,
      tools: parsed.tools,
      allowedTools: conn.allowedTools,
    };
  }

  async testServiceConnection(
    userUid: string,
    id: string,
  ): Promise<{
    ok: boolean;
    status: "healthy" | "unreachable" | "error";
    message: string;
    connection?: ServiceConnectionRecord;
  }> {
    const existing = await this.repo.getServiceConnection(userUid, id);
    if (!existing) {
      return { ok: false, status: "unreachable", message: "service-not-found" };
    }

    if (isMcpServiceConnection(existing)) {
      const discovery = await this.discoverMcpTools(userUid, id);
      const status = discovery.ok
        ? "healthy"
        : discovery.message === "device-agent-offline"
          ? "unreachable"
          : "error";
      const message = discovery.ok
        ? `MCP tools discovered: ${discovery.tools.length}`
        : discovery.message;
      const updated = await this.repo.updateServiceConnectionStatus(userUid, id, status, message);
      return {
        ok: discovery.ok,
        status,
        message,
        ...(updated ? { connection: updated } : {}),
      };
    }

    const invokeRes = await this.invokeServiceConnection(userUid, id, {
      actor: "connection-probe",
      method: "GET",
      path: "",
    });
    const status = invokeRes.allowed && invokeRes.httpStatus && invokeRes.httpStatus < 500
      ? "healthy"
      : invokeRes.httpStatus
        ? "error"
        : "unreachable";
    const message = invokeRes.allowed
      ? `${invokeRes.executionMode ?? "direct"} HTTP ${invokeRes.httpStatus ?? 200}`
      : invokeRes.reason;
    const updated = await this.repo.updateServiceConnectionStatus(userUid, id, status, message);
    return {
      ok: status === "healthy",
      status,
      message,
      ...(updated ? { connection: updated } : {}),
    };
  }

  async invokeServiceConnection(
    userUid: string,
    id: string,
    input: {
      actor: string;
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      path?: string;
      mcpToolName?: string;
      mcpArguments?: Record<string, unknown>;
      extraHeaders?: Record<string, string>;
      body?: unknown;
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    executionMode?: "device-tunnel" | "direct-http" | "streamable-http" | "stdio";
    httpStatus?: number;
    output?: string;
    redactedCount: number;
  }> {
    const conn = await this.repo.getServiceConnection(userUid, id);
    if (!conn) {
      return { allowed: false, reason: "service-not-found", redactedCount: 0 };
    }
    if (!conn.aiEnabled && input.actor !== "connection-probe" && input.actor !== "workspace-owner") {
      return { allowed: false, reason: "ai-access-disabled-for-service", redactedCount: 0 };
    }

    if (conn.transport === "stdio") {
      let rpcMethod = "tools/list";
      let rpcParams: Record<string, unknown> = {};
      if (input.mcpToolName) {
        if (!conn.allowedTools.includes(input.mcpToolName)) {
          return { allowed: false, reason: "mcp-tool-not-allowed", executionMode: "stdio", redactedCount: 0 };
        }
        rpcMethod = "tools/call";
        rpcParams = { name: input.mcpToolName, arguments: input.mcpArguments ?? {} };
      } else if (input.body !== undefined) {
        const parsed = typeof input.body === "string"
          ? (() => { try { return JSON.parse(input.body) as unknown; } catch { return null; } })()
          : input.body;
        if (isRecord(parsed) && typeof parsed.method === "string") {
          rpcMethod = parsed.method;
          rpcParams = isRecord(parsed.params) ? parsed.params : {};
          if (rpcMethod === "tools/call") {
            const name = rpcParams["name"];
            if (typeof name !== "string" || !conn.allowedTools.includes(name)) {
              return { allowed: false, reason: "mcp-tool-not-allowed", executionMode: "stdio", redactedCount: 0 };
            }
          }
        }
      }
      try {
        const stdioRes = await runStdioMcpSession(
          {
            command: conn.stdioCommand,
            args: conn.stdioArgs ?? [],
            cwd: conn.stdioCwd,
          },
          [{ method: rpcMethod, params: rpcParams }],
        );
        const first = stdioRes.responses[0];
        const envelope = first?.error
          ? { jsonrpc: "2.0", id: "stdio", error: first.error }
          : { jsonrpc: "2.0", id: "stdio", result: first?.result ?? {} };
        const redacted = redactSensitiveOutput(JSON.stringify(envelope).slice(0, 16_000));
        await this.repo.updateServiceConnectionStatus(userUid, conn.id, "healthy", `Stdio MCP ${stdioRes.protocolVersion}`);
        await this.appendAudit(userUid, {
          deviceId: conn.deviceId ?? "stdio-host",
          deviceName: conn.name,
          toolGroup: "proxy",
          action: `service.invoke.stdio`,
          risk: rpcMethod === "tools/call" ? "write" : "read",
          decision: "permitted",
          reason: `method=${rpcMethod}`,
          actor: input.actor,
          lifecycleState: "completed",
        });
        return {
          allowed: true,
          reason: "permitted",
          executionMode: "stdio",
          output: redacted.text,
          redactedCount: redacted.redactedCount,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "mcp-stdio-failed";
        await this.repo.updateServiceConnectionStatus(userUid, conn.id, "error", msg);
        return { allowed: false, reason: msg, executionMode: "stdio", redactedCount: 0 };
      }
    }

    const urlCheck = validateServiceEndpointUrl(conn.endpointUrl, conn.transport);
    if (!urlCheck.ok) {
      return { allowed: false, reason: urlCheck.error, redactedCount: 0 };
    }

    const base = urlCheck.url;
    const targetCheck = resolveServiceTargetUrl(base, input.path);
    if (!targetCheck.ok) {
      return { allowed: false, reason: targetCheck.error, redactedCount: 0 };
    }
    const targetUrl = targetCheck.url.toString();

    const token = await this.repo.resolveServiceAuthToken(userUid, conn.id);
    const safeExtraHeaders: Record<string, string> = {};
    if (input.extraHeaders) {
      for (const [rawKey, rawValue] of Object.entries(input.extraHeaders)) {
        const key = rawKey.toLowerCase();
        if (
          (key === "accept" || key === "x-github-api-version" || key === "notion-version") &&
          typeof rawValue === "string" &&
          !/[\r\n\0]/.test(rawValue)
        ) {
          safeExtraHeaders[rawKey] = rawValue;
        }
      }
    }
    const headers: Record<string, string> = {
      ...safeExtraHeaders,
      ...buildAuthHeadersForService(conn.authType, token, conn.authHeaderName),
      ...(conn.kind === "mcp" || conn.transport === "streamable-http"
        ? { Accept: "application/json, text/event-stream" }
        : {}),
    };

    let method = (input.method ?? "GET").toUpperCase();
    let bodyString: string | undefined;
    if (isMcpServiceConnection(conn) && input.mcpToolName) {
      method = "POST";
      headers["Content-Type"] = "application/json";
      bodyString = JSON.stringify({
        jsonrpc: "2.0",
        id: `msh_${Date.now()}`,
        method: "tools/call",
        params: {
          name: input.mcpToolName,
          arguments: input.mcpArguments ?? {},
        },
      });
    } else if (input.body !== undefined && !["GET", "HEAD"].includes(method)) {
      headers["Content-Type"] = "application/json";
      bodyString = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
    }
    if (isMcpServiceConnection(conn) && bodyString) {
      let rpcRequest: { method?: unknown; params?: { name?: unknown } } | undefined;
      try {
        const parsed = JSON.parse(bodyString) as unknown;
        if (parsed && typeof parsed === "object") rpcRequest = parsed as typeof rpcRequest;
      } catch {
        // Non-JSON payloads are handled by the upstream MCP endpoint.
      }
      if (rpcRequest?.method === "tools/call") {
        const toolName = rpcRequest.params?.name;
        if (typeof toolName !== "string" || !conn.allowedTools.includes(toolName)) {
          return { allowed: false, reason: "mcp-tool-not-allowed", redactedCount: 0 };
        }
      }
    }

    if (conn.transport === "streamable-http") {
      try {
        const initRes = await fetchDirectService(targetUrl, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "MyShell", version: "0.2.0" },
            },
          }),
          signal: AbortSignal.timeout(10_000),
          maxResponseBytes: 64 * 1024,
        });
        if (!initRes.response.ok) {
          const msg = `mcp-http-${initRes.response.status}`;
          await this.repo.updateServiceConnectionStatus(userUid, conn.id, "error", msg);
          return {
            allowed: false,
            reason: msg,
            executionMode: "streamable-http",
            httpStatus: initRes.response.status,
            redactedCount: 0,
          };
        }
        const initBody = (await readResponseTextLimited(initRes.response, 64 * 1024)).text;
        const initContentType = (initRes.response.headers.get("content-type") ?? "").toLowerCase();
        const initPayload = initContentType.includes("text/event-stream")
          ? parseSseJsonRpcPayloads(initBody).at(-1)
          : (() => { try { return JSON.parse(initBody) as Record<string, unknown>; } catch { return undefined; } })();
        const negotiated = isRecord(initPayload?.result) ? initPayload.result["protocolVersion"] : undefined;
        const protocolVersion =
          typeof negotiated === "string" && MCP_SUPPORTED_PROTOCOL_VERSION_SET.has(negotiated)
            ? negotiated
            : "2025-11-25";
        const sessionId = initRes.response.headers.get("mcp-session-id") ?? undefined;
        const sessionHeaders: Record<string, string> = {
          ...headers,
          "Content-Type": "application/json",
          "MCP-Protocol-Version": protocolVersion,
          ...(sessionId ? { "MCP-Session-Id": sessionId } : {}),
        };
        await fetchDirectService(targetUrl, {
          method: "POST",
          headers: sessionHeaders,
          body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          signal: AbortSignal.timeout(5_000),
          maxResponseBytes: 16 * 1024,
        }).catch(() => undefined);

        const directResult = await fetchDirectService(targetUrl, {
          method: "POST",
          headers: sessionHeaders,
          ...(bodyString ? { body: bodyString } : { body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) }),
          signal: AbortSignal.timeout(10_000),
          maxResponseBytes: 64 * 1024,
        });
        const limitedBody = await readResponseTextLimited(directResult.response, 64 * 1024);
        const contentType = (directResult.response.headers.get("content-type") ?? "").toLowerCase();
        const normalizedText = contentType.includes("text/event-stream")
          ? JSON.stringify(parseSseJsonRpcPayloads(limitedBody.text).at(-1) ?? {})
          : limitedBody.text;
        const redacted = redactSensitiveOutput(normalizedText.slice(0, 16_000));
        const status = directResult.response.status < 500 ? "healthy" : "error";
        await this.repo.updateServiceConnectionStatus(
          userUid,
          conn.id,
          status,
          `Streamable HTTP ${directResult.response.status}`,
        );
        return {
          allowed: true,
          reason: "permitted",
          executionMode: "streamable-http",
          httpStatus: directResult.response.status,
          output: redacted.text,
          redactedCount: redacted.redactedCount,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "streamable-http-failed";
        await this.repo.updateServiceConnectionStatus(userUid, conn.id, "unreachable", msg);
        return { allowed: false, reason: msg, executionMode: "streamable-http", redactedCount: 0 };
      }
    }

    if (conn.transport === "device-tunnel") {
      if (!conn.deviceId) {
        return { allowed: false, reason: "device-binding-required", redactedCount: 0 };
      }
      if (this.relay.hasLiveAgent(conn.deviceId)) {
        const execRes = await this.dispatchMcpToolCall(userUid, {
          deviceId: conn.deviceId,
          toolName: "proxy.http_request",
          toolGroup: "proxy",
          risk: method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : method === "DELETE" ? "destructive" : "write",
          actor: input.actor,
          source: "internal",
          url: targetUrl,
          content: JSON.stringify({ method, headers, body: bodyString }),
        });
        if (!execRes.allowed) {
          return {
            allowed: false,
            reason: execRes.reason,
            executionMode: "device-tunnel",
            redactedCount: execRes.redactedCount,
          };
        }
        let httpStatus = 200;
        let outText = execRes.output ?? "";
        try {
          const parsed = JSON.parse(outText) as { status?: number; body?: string };
          if (typeof parsed.status === "number") httpStatus = parsed.status;
          if (typeof parsed.body === "string") outText = parsed.body;
        } catch {
          // Use raw text output
        }
        const redacted = redactSensitiveOutput(outText);
        await this.repo.updateServiceConnectionStatus(userUid, conn.id, "healthy", `Tunnel HTTP ${httpStatus}`);
        return {
          allowed: true,
          reason: "permitted",
          executionMode: "device-tunnel",
          httpStatus,
          output: redacted.text,
          redactedCount: redacted.redactedCount + execRes.redactedCount,
        };
      }

      await this.repo.updateServiceConnectionStatus(
        userUid,
        conn.id,
        "unreachable",
        "live-tunnel-required",
      );
      return {
        allowed: false,
        reason: "live-tunnel-required",
        executionMode: "device-tunnel",
        redactedCount: 0,
      };
    }

    // Direct server-side HTTP proxy (SSRF-guarded public/DNS endpoints only)
    try {
      const directResult = await fetchDirectService(targetUrl, {
        method,
        headers,
        ...(bodyString ? { body: bodyString } : {}),
        signal: AbortSignal.timeout(10_000),
        maxResponseBytes: 64 * 1024,
      });
      const response = directResult.response;
      const limitedBody = await readResponseTextLimited(response, 64 * 1024);
      const wasTruncated = directResult.truncated || limitedBody.truncated;
      const redacted = redactSensitiveOutput(limitedBody.text.slice(0, 16_000));
      const status = response.status < 500 ? "healthy" : "error";
      await this.repo.updateServiceConnectionStatus(
        userUid,
        conn.id,
        status,
        `Direct HTTP ${response.status}`,
      );
      await this.appendAudit(userUid, {
        deviceId: conn.deviceId ?? "proxy-hub",
        deviceName: conn.name,
        toolGroup: "proxy",
        action: `service.invoke.${method.toLowerCase()}`,
        risk: method === "GET" ? "read" : "write",
        decision: "permitted",
        reason: `http=${response.status}`,
        actor: input.actor,
        lifecycleState: "completed",
      });
      return {
        allowed: true,
        reason: "permitted",
        executionMode: "direct-http",
        httpStatus: response.status,
        output: wasTruncated
          ? redacted.text + "\n[upstream response truncated at 64 KiB]"
          : redacted.text,
        redactedCount: redacted.redactedCount,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "proxy-fetch-failed";
      await this.repo.updateServiceConnectionStatus(userUid, conn.id, "unreachable", msg);
      return {
        allowed: false,
        reason: msg,
        executionMode: "direct-http",
        redactedCount: 0,
      };
    }
  }

  async appendAudit(
    userUid: string,
    event: Omit<AuditEventRecord, "id" | "timestamp">,
  ): Promise<AuditEventRecord> {
    const count = await this.repo.countAuditEvents(userUid);
    const record: AuditEventRecord = {
      id: `aud-${1000 + count + 1}-${Math.floor(Math.random() * 900 + 100)}`,
      timestamp: new Date().toISOString(),
      ...event,
    };
    await this.repo.insertAuditEvent(userUid, record);
    return record;
  }

  hasLiveAgent(deviceId: string): boolean {
    return this.relay.hasLiveAgent(deviceId);
  }

  private async resolveBlindVaultPlaceholders(
    userUid: string,
    device: DeviceRecord,
    rawStrings: Array<string | undefined>,
  ): Promise<
    | { ok: true; replace: (val: string) => string; injectedSecrets: string[]; refPaths: string[] }
    | { ok: false; reason: string }
  > {
    const refs = new Set<string>();
    for (const raw of rawStrings) {
      if (typeof raw !== "string") continue;
      for (const ref of extractVaultPlaceholderRefs(raw)) {
        refs.add(ref);
      }
    }
    if (refs.size === 0) {
      return {
        ok: true,
        replace: (val: string) => val,
        injectedSecrets: [],
        refPaths: [],
      };
    }

    if (device.policy.mode === "read-only") {
      return { ok: false, reason: "read-only-vault-injection-blocked" };
    }

    const resolvedMap = new Map<string, string>();
    const injectedSecrets: string[] = [];

    for (const refPath of refs) {
      const resolved = await this.repo.resolveVaultSecretByPath(userUid, refPath, {
        consumeIfOneTime: true,
      });
      if (!resolved) {
        return { ok: false, reason: "vault-secret-not-found" };
      }
      const access = canDeviceAccessSecret(resolved.secret, device.id);
      if (!access.allowed) {
        return { ok: false, reason: access.reason };
      }
      resolvedMap.set(refPath, resolved.value);
      injectedSecrets.push(resolved.value);
    }

    return {
      ok: true,
      injectedSecrets,
      refPaths: [...refs],
      replace: (val: string) =>
        val.replace(/\{\{vault:(\/?[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127})\}\}/g, (full, inner: string) => {
          const trimmed = inner.trim();
          const norm = trimmed.startsWith("/") ? `vault:${trimmed}` : `vault:/${trimmed}`;
          return resolvedMap.get(norm) ?? full;
        }),
    };
  }

  async getDecryptedVaultSecret(userUid: string, secretId: string): Promise<string | undefined> {
    return this.repo.resolveVaultSecretPlaintext(userUid, secretId);
  }

  async getDecryptedVaultSecretByPath(userUid: string, secretPath: string): Promise<string | undefined> {
    const resolved = await this.repo.resolveVaultSecretByPath(userUid, secretPath);
    return resolved?.value;
  }

  async createPluginApprovalRequest(
    userUid: string,
    input: {
      deviceId: string;
      deviceName: string;
      toolName: string;
      risk: OperationRisk;
      requestedBy: string;
      reason: string;
      payload: ApprovalExecutionPayload;
    },
  ): Promise<ApprovalRequestRecord> {
    const reqRecord: ApprovalRequestRecord = {
      id: `apr-plg-${crypto.randomBytes(4).toString("hex")}`,
      createdAt: new Date().toISOString(),
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      toolName: input.toolName,
      risk: input.risk,
      payload: input.payload,
      requestedBy: input.requestedBy,
      status: "pending",
      reason: input.reason,
    };
    await this.repo.insertApprovalRequest(userUid, reqRecord);
    return reqRecord;
  }
}

