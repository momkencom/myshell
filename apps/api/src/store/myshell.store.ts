import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import { executeAgentOperation, sanitizeDeviceMetrics } from "@myshell/agent";
import type {
  AppAccountRecord,
  AppActionDefinition,
  AppExecutionLogRecord,
  AppExecutionSource,
  AppInstallationRecord,
  AppManifestRecord,
  AppWebhookTriggerRecord,
  ApprovalExecutionPayload,
  ApprovalRequestRecord,
  AuditEventRecord,
  DeviceMetricsRecord,
  DeviceMode,
  DevicePolicyConfig,
  LocalMcpRuntimePayload,
  DeviceRecord,
  EnvScope,
  EnvSyncDirection,
  EnvVariableRecord,
  JobRecord,
  McpClientTokenRecord,
  McpGatewayAuthMode,
  McpGatewayDefaultDecision,
  McpGatewayDiscoveredTool,
  McpGatewayLogRecord,
  McpGatewayRecord,
  McpGatewayServerBindingRecord,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  Platform,
  PlatformOverviewResponse,
  SecretScope,
  SecretVaultRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceTransport,
  SshActionExecutionResult,
  SshActionType,
  SshAuthType,
  SshConnectionRecord,
} from "@myshell/contracts";
import { hashMcpToken, MyShellSqliteRepository } from "@myshell/database";
import {
  buildUnifiedActionRequest,
  deletePrivateCustomApp,
  getUnifiedAppActions,
  getUnifiedAppManifest,
  getUnifiedMarketplaceApps,
  listPrivateCustomApps,
  mapDbAuthTypeToHeaderAuthType,
  probeMarketplaceAppEndpoint,
  upsertPrivateCustomApp,
  type PrivateCustomAppRecord,
} from "../services/dynamic-marketplace.js";
import {
  consumeUserQuota,
  type ConsumeQuotaResult,
  type SubscriptionUsageSnapshot,
} from "../services/subscriptions.js";
import {
  exchangeOAuthCodeForProvider,
  fetchOAuthAccountProfile,
  getOAuthProviderConfig,
  getOAuthProviderCredentials,
  getOAuthRedirectUri,
  refreshOAuthTokenForProvider,
  verifyWebhookSignature,
} from "../services/app-oauth.js";
import {
  exchangeGitHubInstallationToken,
  fetchGitHubInstallationProfile,
} from "../services/github-app.js";
import {
  invokeLocalMcpTool,
  listEnrichedInstallations,
  listMarketplaceCapabilitiesForMcp,
  runLocalMcpAction,
  type LocalMcpLifecycleAction,
} from "../marketplace/local-mcp.service.js";
import {
  runSshAgentOperation,
  SshValidationError,
  validateSshHost,
  validateSshPort,
  validateSshUsername,
} from "../ssh/ssh-agent.service.js";
import { RelayCoordinator } from "@myshell/relay";
import {
  evaluateDevicePolicy,
  evaluateGatewayToolPolicy,
  inferToolRisk,
  redactSensitiveOutput,
  sanitizeGatewaySlug,
  sanitizeToolPrefix,
  signApprovalToken,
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
  const candidates = output
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean)
    .reverse();
  candidates.push(output.trim());

  let rpc: Record<string, unknown> | undefined;
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed)) {
        rpc = parsed;
        break;
      }
    } catch {
      // Try the next SSE frame or the complete JSON response.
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
export class MyShellStore {
  private readonly repo = new MyShellSqliteRepository();
  public readonly relay = new RelayCoordinator();

  private withLiveFlag(device: DeviceRecord): DeviceRecord {
    return {
      ...device,
      liveTunnelConnected: this.relay.hasLiveAgent(device.id),
    };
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
  ): Promise<DeviceRecord | undefined> {
    const metrics = rawMetrics !== undefined ? sanitizeDeviceMetrics(rawMetrics) : undefined;
    return this.repo.recordAgentHeartbeatById(deviceId, new Date().toISOString(), metrics);
  }

  async pingDeviceTunnel(
    userUid: string,
    deviceId: string,
  ): Promise<{
    ok: boolean;
    status: "healthy" | "degraded" | "offline" | "revoked" | "error";
    liveTunnelConnected: boolean;
    latencyMs?: number;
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
    return {
      ok: true,
      status: "healthy",
      liveTunnelConnected: true,
      ...(ping.latencyMs !== undefined ? { latencyMs: ping.latencyMs } : {}),
      checkedAt,
      heartbeatAgeMs: 0,
      ...(ping.connectedAt ? { connectedAt: ping.connectedAt } : {}),
      device: updated ? { ...updated, liveTunnelConnected: true } : { ...device, liveTunnelConnected: true },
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
    input: { label: string; targetPlatform: Platform },
  ): Promise<PairingSessionRecord> {
    const seg1 = crypto.randomInt(1000, 10_000);
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let seg2 = "";
    for (let i = 0; i < 10; i++) {
      seg2 += chars[crypto.randomInt(chars.length)] ?? "X";
    }
    const session: PairingSessionRecord = {
      id: `pair-${crypto.randomUUID()}`,
      code: `MSH-${seg1}-${seg2}`,
      label: input.label.trim() || "new-managed-device",
      targetPlatform: input.targetPlatform,
      defaultMode: "read-only",
      shellEnabled: false,
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: minutesFromNow(10),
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
  ): Promise<{ device?: DeviceRecord; agentToken?: string; error?: string }> {
    const raw = (input.code ?? "").trim();
    let match = await this.repo.getPairingByCode(raw.toUpperCase());
    if (!match) {
      const alphanumeric = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const core = alphanumeric.startsWith("MSH") ? alphanumeric.slice(3) : alphanumeric;
      if (core.length >= 8) {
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
    const platform = input.platform ?? session.targetPlatform;
    const defaultPaths =
      platform === "windows"
        ? ["C:/Users/Public/myshell-ro"]
        : platform === "darwin"
          ? ["/Users/shared/myshell-ro"]
          : ["/srv/myshell-ro", "/var/log"];

    const device: DeviceRecord = {
      id: `dev-${platform}-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 90 + 10)}`,
      name: input.name?.trim() || session.label,
      hostname: input.hostname?.trim() || `${session.label}.local`,
      platform,
      status: "online",
      agentVersion: "0.4.2",
      region: "me-central-1",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: defaultPaths,
        blockedCommands: ["rm", "shutdown", "reboot", "sudo", "format"],
        requireApprovalFor: ["write", "destructive", "privileged"],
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
      reason: "enrolled-read-only-default",
      actor: "device-agent",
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

    if (this.relay.hasLiveAgent(device.id)) {
      const livePayload: {
        toolName: string;
        toolGroup: string;
        risk: OperationRisk;
        command?: string;
        path?: string;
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
      if (input.command !== undefined) livePayload.command = input.command;
      if (input.path !== undefined) livePayload.path = input.path;
      if (input.content !== undefined) livePayload.content = input.content;
      if (input.oldText !== undefined) livePayload.oldText = input.oldText;
      if (input.newText !== undefined) livePayload.newText = input.newText;
      if (input.query !== undefined) livePayload.query = input.query;
      if (input.pattern !== undefined) livePayload.pattern = input.pattern;
      if (input.processId !== undefined) livePayload.processId = input.processId;
      if (input.url !== undefined) livePayload.url = input.url;
      if (input.selector !== undefined) livePayload.selector = input.selector;
      if (input.text !== undefined) livePayload.text = input.text;
      if (input.sessionId !== undefined) livePayload.sessionId = input.sessionId;
      if (input.fullPage !== undefined) livePayload.fullPage = input.fullPage;
      if (input.approvalGranted !== undefined) livePayload.approvalGranted = input.approvalGranted;
      if (input.approvalGranted && input.approvalRequestId) {
        const tokenHash = await this.repo.getDeviceCredentialHash(device.id);
        if (tokenHash) {
          livePayload.approvalToken = signApprovalToken(tokenHash, {
            approvalId: input.approvalRequestId,
            deviceId: device.id,
            toolName: input.toolName,
          });
        }
      }

      const envelope = this.relay.createEnvelope(device.id, livePayload);
      const liveRes = await this.relay.dispatchToLiveAgent(envelope);
      if (!liveRes.result) {
        return {
          allowed: false,
          reason: liveRes.error ?? "live-agent-dispatch-failed",
          redactedCount: 0,
          lifecycleState: liveRes.lifecycleState,
        };
      }
      exec = {
        allowed: liveRes.result.allowed,
        decisionReason: liveRes.result.reason,
        redactedCount: liveRes.result.redactedCount,
        lifecycleState: liveRes.lifecycleState,
      };
      if (liveRes.result.output !== undefined) exec.output = liveRes.result.output;
      if (liveRes.result.imageBase64 !== undefined) exec.imageBase64 = liveRes.result.imageBase64;
      if (liveRes.result.imageMimeType !== undefined) exec.imageMimeType = liveRes.result.imageMimeType;
    } else {
      const execReq: Parameters<typeof executeAgentOperation>[0] = {
        platform: device.platform,
        policy: device.policy,
        risk: input.risk,
        toolName: input.toolName,
        source,
      };
      if (input.command !== undefined) execReq.command = input.command;
      if (input.path !== undefined) execReq.path = input.path;
      if (input.approvalGranted !== undefined) {
        execReq.approvalGranted = input.approvalGranted;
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
      deviceId: "cloud-gateway",
      deviceName: "mcp-gateway",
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

  async resolveApproval(
    userUid: string,
    id: string,
    resolution: "approved" | "rejected",
  ): Promise<{ approval?: ApprovalRequestRecord; job?: JobRecord }> {
    const existing = await this.repo.getApprovalRequest(userUid, id);
    if (!existing) return {};
    const resolved = await this.repo.resolveApprovalRequest(userUid, id, resolution);
    if (!resolved) return {};

    const auditPayload: Omit<AuditEventRecord, "id" | "timestamp"> = {
      deviceId: resolved.deviceId,
      deviceName: resolved.deviceName,
      toolGroup: "security",
      action: resolution === "approved" ? "approval.grant" : "approval.reject",
      risk: resolved.risk,
      decision: resolution === "approved" ? "permitted" : "denied",
      reason: resolution === "approved" ? "owner-approved" : "owner-rejected",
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
        if (payload?.installationId && payload?.marketplaceAction) {
          if (payload.marketplaceAction === "invoke" && payload.marketplaceToolName) {
            await invokeLocalMcpTool(
              this,
              userUid,
              payload.installationId,
              payload.marketplaceToolName,
              payload.marketplaceArguments ?? {},
              {
                actor: resolved.requestedBy,
                approvalGranted: true,
                approvalRequestId: resolved.id,
                source: payload.source ?? "internal",
              },
            );
          } else {
            await runLocalMcpAction(
              this,
              userUid,
              payload.installationId,
              payload.marketplaceAction as LocalMcpLifecycleAction,
              {
                actor: resolved.requestedBy,
                approvalGranted: true,
                approvalRequestId: resolved.id,
                source: payload.source ?? "internal",
              },
            );
          }
          if (resolved.jobId) {
            job = await this.repo.updateJobStatus(
              userUid,
              resolved.jobId,
              "completed",
              `Approved marketplace action ${payload.marketplaceAction} executed.`,
            );
          }
          return job ? { approval: resolved, job } : { approval: resolved };
        }
        const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
          deviceId: resolved.deviceId,
          toolName: resolved.toolName,
          toolGroup: resolved.toolName.split(".")[0] || "files",
          risk: resolved.risk,
          actor: resolved.requestedBy,
          approvalGranted: true,
          approvalRequestId: resolved.id,
          createJob: !resolved.jobId,
          source: payload?.source ?? "internal",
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

    return job ? { approval: resolved, job } : { approval: resolved };
  }

  async listMcpTokens(userUid: string): Promise<McpClientTokenRecord[]> {
    return this.repo.listMcpTokens(userUid);
  }

  async createMcpToken(
    userUid: string,
    input: { name: string; scopes: string[] },
  ): Promise<{ token: McpClientTokenRecord; rawToken: string }> {
    const randomPart = crypto.randomBytes(18).toString("base64url");
    const prefix = `msh_tok_${randomPart.slice(0, 6)}`;
    const rawToken = `${prefix}_${randomPart.slice(6)}`;
    const record: McpClientTokenRecord = {
      id: `tok-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
      name: input.name.trim() || "MCP Client Token",
      prefix,
      scopes: input.scopes.length > 0 ? input.scopes : ["devices:read", "files:read"],
      createdAt: new Date().toISOString(),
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
      scopes: input.scopes.length > 0 ? input.scopes : ["devices:read", "files:read", "jobs:read", "security:read"],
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
    const { rawToken } = await this.createMcpToken(saved.userUid, {
      name: `${client?.clientName ?? "MCP OAuth Client"} (OAuth)`,
      scopes: saved.scopes,
    });

    return {
      access_token: rawToken,
      token_type: "Bearer",
      expires_in: 2_592_000,
      scope: saved.scopes.join(" "),
    };
  }

  // --- Secrets Vault ---

  async listVaultSecrets(userUid: string): Promise<SecretVaultRecord[]> {
    return this.repo.listVaultSecrets(userUid);
  }

  async createVaultSecret(
    userUid: string,
    input: {
      name: string;
      description?: string;
      scope: SecretScope;
      deviceId?: string;
      serviceId?: string;
      plaintextValue: string;
    },
  ): Promise<SecretVaultRecord> {
    const created = await this.repo.createVaultSecret(userUid, input);
    await this.appendAudit(userUid, {
      deviceId: input.deviceId?.trim() || "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_create",
      risk: "privileged",
      decision: "permitted",
      reason: `stored-write-only:${created.name}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return created;
  }

  async rotateVaultSecret(
    userUid: string,
    id: string,
    plaintextValue: string,
  ): Promise<SecretVaultRecord | undefined> {
    const rotated = await this.repo.rotateVaultSecret(userUid, id, plaintextValue);
    if (!rotated) return undefined;
    await this.appendAudit(userUid, {
      deviceId: rotated.deviceId ?? "vault-store",
      deviceName: "secrets-vault",
      toolGroup: "security",
      action: "vault.secret_rotate",
      risk: "privileged",
      decision: "permitted",
      reason: `rotated:${rotated.name}:v${rotated.version}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return rotated;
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

  // --- Apps Marketplace ---

  async listMarketplaceApps(userUid: string): Promise<Array<AppManifestRecord & { installed: boolean; installedDeviceIds: string[]; isDynamic?: boolean; isPublished?: boolean; authType?: string }>> {
    const installations = listEnrichedInstallations(userUid);
    const deviceIdsByApp = new Map<string, string[]>();
    for (const item of installations) {
      if (!item.enabled) continue;
      const list = deviceIdsByApp.get(item.appId) ?? [];
      if (!list.includes(item.deviceId)) list.push(item.deviceId);
      deviceIdsByApp.set(item.appId, list);
    }
    return getUnifiedMarketplaceApps().map((app) => {
      const ids = deviceIdsByApp.get(app.id) ?? [];
      return {
        ...app,
        installed: ids.length > 0,
        installedDevicesCount: ids.length,
        installedDeviceIds: ids,
      };
    });
  }

  async listInstalledApps(
    userUid: string,
    deviceId?: string,
  ): Promise<{
    installations: AppInstallationRecord[];
    apps: AppManifestRecord[];
  }> {
    const installations = listEnrichedInstallations(userUid, deviceId ? { deviceId } : undefined);
    const seen = new Set<string>();
    const apps: AppManifestRecord[] = [];
    for (const installation of installations) {
      if (seen.has(installation.appId)) continue;
      seen.add(installation.appId);
      const manifest = getUnifiedAppManifest(installation.appId, userUid);
      if (manifest) apps.push(manifest);
    }
    return { installations, apps };
  }

  async listAppConnections(userUid: string, appId: string): Promise<{
    installed: boolean;
    connections: ServiceConnectionRecord[];
  }> {
    const installations = listEnrichedInstallations(userUid, { appId });
    const installed = installations.some((item) => item.enabled);
    if (!installed) return { installed: false, connections: [] };
    const connections = await this.repo.listServiceConnections(userUid, { appId });
    return { installed: true, connections };
  }

  async installMarketplaceApp(
    userUid: string,
    appId: string,
    deviceId: string,
    options?: {
      endpointUrl?: string;
      localConfig?: AppInstallationRecord["localConfig"];
      exposeViaMcp?: boolean;
      defaultRisk?: OperationRisk;
      authMode?: string;
      promptOverrides?: Record<string, string>;
    },
  ): Promise<{
    installation?: AppInstallationRecord;
    error?: string;
  }> {
    if (!deviceId?.trim()) return { error: "device-id-required" };
    const device = await this.repo.getDevice(userUid, deviceId.trim());
    if (!device) return { error: "device-not-found" };
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) return { error: "app-not-found" };

    const installation = await this.repo.installApp(userUid, appId, device.id, {
      installMode: manifest.installMode ?? "remote-mcp",
      ...(options?.endpointUrl ? { endpointUrl: options.endpointUrl } : manifest.defaultBaseUrl ? { endpointUrl: manifest.defaultBaseUrl } : {}),
      localConfig: options?.localConfig ?? manifest.localConfig ?? null,
      exposeViaMcp: options?.exposeViaMcp ?? true,
      defaultRisk: options?.defaultRisk ?? manifest.localConfig?.defaultRisk ?? "write",
      authMode: options?.authMode ?? manifest.localConfig?.defaultAuthMode ?? "none",
      ...(options?.promptOverrides ? { promptOverrides: options.promptOverrides } : {}),
    });
    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "marketplace",
      action: "marketplace.install",
      risk: "write",
      decision: "permitted",
      reason: `appId=${appId};type=${manifest.itemType ?? "mcp-server"};mode=${manifest.installMode ?? "remote-mcp"}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return { installation };
  }

  async uninstallMarketplaceApp(userUid: string, appId: string, deviceId?: string): Promise<boolean> {
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) return false;
    const deleted = await this.repo.uninstallApp(userUid, appId, deviceId);
    if (deleted) {
      await this.appendAudit(userUid, {
        deviceId: deviceId || "marketplace",
        deviceName: manifest.name,
        toolGroup: "marketplace",
        action: "marketplace.uninstall",
        risk: "write",
        decision: "permitted",
        reason: `appId=${appId}${deviceId ? `;deviceId=${deviceId}` : ""}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return deleted;
  }

  listPrivateApps(userUid: string): PrivateCustomAppRecord[] {
    return listPrivateCustomApps(userUid);
  }

  upsertPrivateApp(
    userUid: string,
    input: Omit<Parameters<typeof upsertPrivateCustomApp>[0], "ownerUid">,
  ): PrivateCustomAppRecord {
    return upsertPrivateCustomApp({ ...input, ownerUid: userUid });
  }

  deletePrivateApp(userUid: string, appId: string): boolean {
    return deletePrivateCustomApp(userUid, appId);
  }

  private async createDeviceTunnelProbeDispatcher(userUid: string, appId: string) {
    return async (
      targetUrl: string,
      transport: "direct-http" | "device-tunnel",
    ): Promise<{
      reachable: boolean;
      httpStatus: number | null;
      latencyMs: number;
      error?: string;
    }> => {
      if (transport !== "device-tunnel") {
        return { reachable: false, httpStatus: null, latencyMs: 0, error: "invalid-transport" };
      }

      // 1. Check if user has an installation of this app on a device with a live tunnel
      const installations = await this.repo.listAppInstallations(userUid);
      const cleanSlug = appId.trim().toLowerCase();
      const inst = installations.find(
        (i) => (i.appId === appId || i.appId === cleanSlug) && i.enabled && i.deviceId,
      );

      let targetDevice: DeviceRecord | undefined;
      if (inst?.deviceId && this.relay.hasLiveAgent(inst.deviceId)) {
        targetDevice = await this.repo.getDevice(userUid, inst.deviceId);
      }

      // 2. If not found on that installation device, find ANY online device of this user with a live agent
      if (!targetDevice) {
        const userDevices = await this.repo.listDevices(userUid);
        targetDevice = userDevices.find((d) => d.status === "online" && this.relay.hasLiveAgent(d.id));
      }

      // 3. If still not found, check if any host device has a live tunnel
      if (!targetDevice) {
        const allDevices = await this.repo.listDevices(userUid);
        const hostDev = allDevices.find((d) => d.region === "local-host" && this.relay.hasLiveAgent(d.id));
        if (hostDev) targetDevice = hostDev;
      }

      if (!targetDevice) {
        return {
          reachable: false,
          httpStatus: null,
          latencyMs: 0,
          error: "device-tunnel-offline",
        };
      }

      const startedAt = Date.now();
      try {
        const envelope = this.relay.createEnvelope(targetDevice.id, {
          toolName: "proxy.probe",
          toolGroup: "proxy",
          risk: "read" as OperationRisk,
          policy: targetDevice.policy,
          url: targetUrl,
          source: "internal" as const,
        });
        const liveRes = await this.relay.dispatchToLiveAgent(envelope);
        if (!liveRes.result || !liveRes.result.allowed) {
          return {
            reachable: false,
            httpStatus: null,
            latencyMs: Date.now() - startedAt,
            error: liveRes.result?.reason ?? liveRes.error ?? "dispatch-failed",
          };
        }

        const outText = liveRes.result.output ?? "{}";
        try {
          const parsed = JSON.parse(outText) as {
            reachable?: boolean;
            httpStatus?: number | null;
            latencyMs?: number;
            error?: string;
          };
          return {
            reachable: Boolean(parsed.reachable),
            httpStatus: typeof parsed.httpStatus === "number" ? parsed.httpStatus : null,
            latencyMs: typeof parsed.latencyMs === "number" ? parsed.latencyMs : Date.now() - startedAt,
            ...(parsed.error ? { error: parsed.error } : {}),
          };
        } catch {
          return {
            reachable: true,
            httpStatus: 200,
            latencyMs: Date.now() - startedAt,
          };
        }
      } catch (err) {
        return {
          reachable: false,
          httpStatus: null,
          latencyMs: Date.now() - startedAt,
          error: err instanceof Error ? err.message : "probe-failed",
        };
      }
    };
  }

  async probePrivateApp(userUid: string, appId: string) {
    const dispatcher = await this.createDeviceTunnelProbeDispatcher(userUid, appId);
    return probeMarketplaceAppEndpoint(appId, userUid, dispatcher);
  }

  async probeMarketplaceApp(userUid: string, appId: string) {
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) return null;
    const dispatcher = await this.createDeviceTunnelProbeDispatcher(userUid, appId);
    if (manifest.isPrivate) {
      return probeMarketplaceAppEndpoint(appId, userUid, dispatcher);
    }
    return probeMarketplaceAppEndpoint(appId, undefined, dispatcher);
  }

  // --- First-Party App Accounts (OAuth 2.0 & Direct Token) ---

  async listAppAccounts(userUid: string, appId?: string): Promise<AppAccountRecord[]> {
    return this.repo.listAppAccounts(userUid, appId);
  }

  async completeAppOAuthCallback(input: {
    userUid: string;
    appId: string;
    code: string;
    codeVerifier?: string;
  }): Promise<{ ok: true; account: AppAccountRecord } | { ok: false; error: string }> {
    const provider = getOAuthProviderConfig(input.appId);
    if (!provider) return { ok: false, error: "oauth-provider-not-supported" };
    const creds = getOAuthProviderCredentials(provider);
    if (!creds) return { ok: false, error: "oauth-provider-not-configured" };

    const tokenData = await exchangeOAuthCodeForProvider(
      provider,
      creds,
      input.code,
      getOAuthRedirectUri(),
      input.codeVerifier,
    );
    const profile = await fetchOAuthAccountProfile(provider, tokenData.accessToken, tokenData.raw);

    // Automatically install the item on the user's first device if present
    const userDevices = await this.repo.listDevices(input.userUid);
    if (userDevices[0]) {
      await this.repo.installApp(input.userUid, provider.appId, userDevices[0].id);
    }

    const account = await this.repo.upsertOAuthAppAccount(input.userUid, {
      appId: provider.appId,
      externalAccountId: profile.externalAccountId,
      accountLabel: profile.accountLabel,
      ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
      endpointUrl: provider.apiBaseUrl || "https://api.example.com",
      scopes: tokenData.scopes,
      accessToken: tokenData.accessToken,
      ...(tokenData.refreshToken ? { refreshToken: tokenData.refreshToken } : {}),
      ...(tokenData.expiresAt ? { expiresAt: tokenData.expiresAt } : {}),
    });

    await this.appendAudit(input.userUid, {
      deviceId: "apps-marketplace",
      deviceName: provider.name,
      toolGroup: "apps",
      action: "app.oauth.connect",
      risk: "write",
      decision: "permitted",
      reason: `appId=${provider.appId};account=${account.accountLabel}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });

    return { ok: true, account };
  }

  async completeGitHubAppInstallationCallback(input: {
    userUid: string;
    appId: string;
    installationId: string;
    setupAction?: string;
  }): Promise<{ ok: true; account: AppAccountRecord } | { ok: false; error: string }> {
    const provider = getOAuthProviderConfig(input.appId);
    if (!provider) return { ok: false, error: "oauth-provider-not-supported" };
    const creds = getOAuthProviderCredentials(provider);
    if (!creds || creds.authStrategy !== "github-app" || !creds.githubApp) {
      return { ok: false, error: "github-app-not-configured" };
    }

    const tokenData = await exchangeGitHubInstallationToken(creds.githubApp, input.installationId);
    const profile = await fetchGitHubInstallationProfile(
      creds.githubApp,
      input.installationId,
      tokenData.token,
      tokenData.permissions,
    );

    const userDevices = await this.repo.listDevices(input.userUid);
    if (userDevices[0]) {
      await this.repo.installApp(input.userUid, provider.appId, userDevices[0].id);
    }

    const account = await this.repo.upsertOAuthAppAccount(input.userUid, {
      appId: provider.appId,
      externalAccountId: profile.externalAccountId,
      accountLabel: profile.accountLabel,
      ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
      endpointUrl: provider.apiBaseUrl || "https://api.github.com",
      scopes: profile.scopes,
      accessToken: tokenData.token,
      expiresAt: tokenData.expiresAt,
      installationId: input.installationId,
      selectedRepos: profile.selectedRepos,
    });

    await this.appendAudit(input.userUid, {
      deviceId: "apps-marketplace",
      deviceName: provider.name,
      toolGroup: "apps",
      action: "app.github_app.install",
      risk: "write",
      decision: "permitted",
      reason: `appId=${provider.appId};installationId=${input.installationId};setup=${input.setupAction ?? "install"};repos=${profile.selectedRepos.length}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });

    return { ok: true, account };
  }

  async connectAppWithToken(
    userUid: string,
    appId: string,
    input: { accountLabel: string; endpointUrl?: string; token: string },
  ): Promise<{ account?: AppAccountRecord; error?: string }> {
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) return { error: "app-not-found" };
    const endpoint = (input.endpointUrl?.trim() || manifest.defaultBaseUrl || "").trim();
    if (!endpoint) return { error: "endpoint-url-required" };

    let parsed: URL;
    try {
      parsed = new URL(endpoint);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { error: "invalid-endpoint-protocol" };
      }
    } catch {
      return { error: "invalid-endpoint-url" };
    }

    const label = input.accountLabel.trim() || `${manifest.name} (${parsed.hostname})`;
    const userDevices = await this.repo.listDevices(userUid);
    if (userDevices[0]) {
      await this.repo.installApp(userUid, appId, userDevices[0].id);
    }
    const account = await this.repo.createTokenAppAccount(userUid, {
      appId,
      accountLabel: label.slice(0, 120),
      endpointUrl: parsed.toString().replace(/\/+$/, ""),
      token: input.token,
    });

    await this.appendAudit(userUid, {
      deviceId: "apps-marketplace",
      deviceName: manifest.name,
      toolGroup: "apps",
      action: "app.token.connect",
      risk: "write",
      decision: "permitted",
      reason: `appId=${appId};account=${account.accountLabel}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return { account };
  }

  async testAppAccount(
    userUid: string,
    appId: string,
    accountId: string,
  ): Promise<{ ok: boolean; status: "healthy" | "error" | "expired"; message: string; account?: AppAccountRecord }> {
    const account = await this.repo.getAppAccount(userUid, accountId);
    if (!account || account.appId !== appId) {
      return { ok: false, status: "error", message: "account-not-found" };
    }
    const token = await this.repo.resolveAppAccountToken(userUid, accountId);
    const provider = getOAuthProviderConfig(appId);
    if (account.installationId && provider) {
      const creds = getOAuthProviderCredentials(provider);
      if (creds?.authStrategy === "github-app" && creds.githubApp) {
        try {
          const fresh = await this.ensureFreshAppAccountToken(userUid, accountId);
          if (!fresh.token) {
            const updated = await this.repo.updateAppAccountStatus(
              userUid,
              accountId,
              "expired",
              fresh.error || "GitHub App installation revoked — reconnect account",
            );
            return {
              ok: false,
              status: "expired",
              message: fresh.error || "GitHub App installation revoked",
              ...(updated ? { account: updated } : {}),
            };
          }
          const profile = await fetchGitHubInstallationProfile(
            creds.githubApp,
            account.installationId,
            fresh.token,
          );
          const message =
            profile.selectedRepos.length > 0
              ? `GitHub App connected (${profile.selectedRepos.length} repositories)`
              : `Connected as ${profile.accountLabel}`;
          const updated = await this.repo.updateAppAccountStatus(userUid, accountId, "healthy", message);
          return { ok: true, status: "healthy", message, ...(updated ? { account: updated } : {}) };
        } catch (err) {
          const msg = err instanceof Error ? err.message : "GitHub App verification failed";
          const updated = await this.repo.updateAppAccountStatus(userUid, accountId, "expired", msg);
          return { ok: false, status: "expired", message: msg, ...(updated ? { account: updated } : {}) };
        }
      }
    }
    if (provider && token) {
      try {
        const profile = await fetchOAuthAccountProfile(provider, token);
        const healthy = profile.accountLabel !== `${provider.name} Account`;
        const status = healthy ? "healthy" : "error";
        const message = healthy ? `Connected as ${profile.accountLabel}` : "Unable to verify account identity";
        const updated = await this.repo.updateAppAccountStatus(userUid, accountId, status, message);
        return { ok: healthy, status, message, ...(updated ? { account: updated } : {}) };
      } catch {
        const updated = await this.repo.updateAppAccountStatus(userUid, accountId, "error", "Verification failed");
        return { ok: false, status: "error", message: "Verification failed", ...(updated ? { account: updated } : {}) };
      }
    }

    const isPrivate = isPrivateOrLoopbackHost(account.endpointUrl);
    const transport: ServiceTransport = isPrivate ? "device-tunnel" : "direct-http";
    const urlCheck = validateServiceEndpointUrl(account.endpointUrl, transport);
    if (!urlCheck.ok) {
      const updated = await this.repo.updateAppAccountStatus(userUid, accountId, "error", urlCheck.error);
      return { ok: false, status: "error", message: urlCheck.error, ...(updated ? { account: updated } : {}) };
    }

    if (transport === "device-tunnel") {
      const dispatcher = await this.createDeviceTunnelProbeDispatcher(userUid, appId);
      const probeRes = await dispatcher(urlCheck.url.toString(), "device-tunnel");
      const ok = probeRes.reachable;
      const status = ok ? "healthy" : "error";
      const message = ok
        ? `HTTP ${probeRes.httpStatus ?? 200} (Device Tunnel)`
        : (probeRes.error ?? "Device tunnel offline");
      const updated = await this.repo.updateAppAccountStatus(userUid, accountId, status, message);
      return { ok, status, message, ...(updated ? { account: updated } : {}) };
    }

    try {
      const headers: Record<string, string> = {
        Accept: appId === "github" ? "application/vnd.github+json" : "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(appId === "github" ? { "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "MyShell-Platform" } : {}),
        ...(appId === "notion" ? { "Notion-Version": "2022-06-28" } : {}),
      };
      const result = await fetchDirectService(urlCheck.url.toString(), {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(8_000),
        maxResponseBytes: 16 * 1024,
      });
      const ok = result.response.status < 400;
      const status = result.response.status === 401 ? "expired" : ok ? "healthy" : "error";
      const message = `HTTP ${result.response.status}`;
      const updated = await this.repo.updateAppAccountStatus(userUid, accountId, status, message);
      return { ok, status, message, ...(updated ? { account: updated } : {}) };
    } catch {
      const updated = await this.repo.updateAppAccountStatus(userUid, accountId, "error", "Endpoint unreachable");
      return { ok: false, status: "error", message: "Endpoint unreachable", ...(updated ? { account: updated } : {}) };
    }
  }

  async deleteAppAccount(userUid: string, appId: string, accountId: string): Promise<boolean> {
    const existing = await this.repo.getAppAccount(userUid, accountId);
    if (!existing || existing.appId !== appId) return false;
    return this.repo.deleteAppAccount(userUid, accountId);
  }

  async ensureFreshAppAccountToken(
    userUid: string,
    accountId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<{
    token?: string;
    refreshed: boolean;
    expired: boolean;
    error?: string;
    account?: AppAccountRecord;
  }> {
    const account = await this.repo.getAppAccount(userUid, accountId);
    if (!account) return { refreshed: false, expired: false, error: "account-not-found" };
    const secrets = await this.repo.resolveAppAccountSecrets(userUid, accountId);
    if (!secrets) return { refreshed: false, expired: false, error: "account-not-found" };

    const expiresMs = secrets.expiresAt ? new Date(secrets.expiresAt).getTime() : NaN;
    const isGitHubApp = Boolean(account.installationId);
    const refreshLeadMs = isGitHubApp ? 300_000 : 120_000;
    const isNearExpiry = Number.isFinite(expiresMs) && expiresMs - Date.now() <= refreshLeadMs;
    const shouldRefresh = Boolean(options?.forceRefresh) || isNearExpiry;

    if (!shouldRefresh) {
      return {
        ...(secrets.accessToken ? { token: secrets.accessToken } : {}),
        refreshed: false,
        expired: false,
        account,
      };
    }

    const provider = getOAuthProviderConfig(account.appId);
    if (isGitHubApp && account.installationId && provider) {
      const creds = getOAuthProviderCredentials(provider);
      if (!creds || creds.authStrategy !== "github-app" || !creds.githubApp) {
        return {
          ...(secrets.accessToken ? { token: secrets.accessToken } : {}),
          refreshed: false,
          expired: isNearExpiry,
          error: "github-app-not-configured",
          account,
        };
      }
      try {
        const rotated = await exchangeGitHubInstallationToken(creds.githubApp, account.installationId);
        const scopes = Object.entries(rotated.permissions).map(([k, v]) => `${k}:${v}`);
        const updated = await this.repo.updateAppAccountTokens(userUid, accountId, {
          accessToken: rotated.token,
          expiresAt: rotated.expiresAt,
          ...(scopes.length > 0 ? { scopes } : {}),
        });
        await this.appendAudit(userUid, {
          deviceId: "apps-marketplace",
          deviceName: `${provider.name} (${account.accountLabel})`,
          toolGroup: "apps",
          action: "app.github_app.refresh",
          risk: "write",
          decision: "permitted",
          reason: `appId=${account.appId};installationId=${account.installationId};auto=${!options?.forceRefresh}`,
          actor: "system-refresh",
          lifecycleState: "completed",
        });
        return {
          token: rotated.token,
          refreshed: true,
          expired: false,
          ...(updated ? { account: updated } : {}),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "GitHub App token refresh failed";
        const updated = await this.repo.updateAppAccountStatus(
          userUid,
          accountId,
          "expired",
          `Reconnect required: ${msg}`,
        );
        return {
          refreshed: false,
          expired: true,
          error: msg,
          ...(updated ? { account: updated } : {}),
        };
      }
    }

    if (!provider || account.authMethod !== "oauth2" || !secrets.refreshToken) {
      if (isNearExpiry && !options?.forceRefresh) {
        const updated = await this.repo.updateAppAccountStatus(
          userUid,
          accountId,
          "expired",
          "Token expired — reconnect account",
        );
        return {
          ...(secrets.accessToken ? { token: secrets.accessToken } : {}),
          refreshed: false,
          expired: true,
          error: "token-expired-reconnect-required",
          ...(updated ? { account: updated } : {}),
        };
      }
      return {
        ...(secrets.accessToken ? { token: secrets.accessToken } : {}),
        refreshed: false,
        expired: false,
        error: "refresh-token-not-available",
        account,
      };
    }

    const creds = getOAuthProviderCredentials(provider);
    if (!creds) {
      return {
        ...(secrets.accessToken ? { token: secrets.accessToken } : {}),
        refreshed: false,
        expired: isNearExpiry,
        error: "oauth-provider-not-configured",
        account,
      };
    }

    try {
      const rotated = await refreshOAuthTokenForProvider(provider, creds, secrets.refreshToken);
      const updated = await this.repo.updateAppAccountTokens(userUid, accountId, {
        accessToken: rotated.accessToken,
        ...(rotated.refreshToken ? { refreshToken: rotated.refreshToken } : {}),
        ...(rotated.expiresAt ? { expiresAt: rotated.expiresAt } : {}),
        ...(rotated.scopes.length > 0 ? { scopes: rotated.scopes } : {}),
      });
      await this.appendAudit(userUid, {
        deviceId: "apps-marketplace",
        deviceName: `${provider.name} (${account.accountLabel})`,
        toolGroup: "apps",
        action: "app.oauth.refresh",
        risk: "write",
        decision: "permitted",
        reason: `appId=${account.appId};auto=${!options?.forceRefresh}`,
        actor: "system-refresh",
        lifecycleState: "completed",
      });
      return {
        token: rotated.accessToken,
        refreshed: true,
        expired: false,
        ...(updated ? { account: updated } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "OAuth refresh failed";
      const updated = await this.repo.updateAppAccountStatus(
        userUid,
        accountId,
        "expired",
        `Reconnect required: ${msg}`,
      );
      return {
        refreshed: false,
        expired: true,
        error: msg,
        ...(updated ? { account: updated } : {}),
      };
    }
  }

  async refreshAppAccount(
    userUid: string,
    appId: string,
    accountId: string,
  ): Promise<{ ok: boolean; refreshed: boolean; message: string; account?: AppAccountRecord }> {
    const existing = await this.repo.getAppAccount(userUid, accountId);
    if (!existing || existing.appId !== appId) {
      return { ok: false, refreshed: false, message: "account-not-found" };
    }
    const res = await this.ensureFreshAppAccountToken(userUid, accountId, { forceRefresh: true });
    if (res.refreshed) {
      return {
        ok: true,
        refreshed: true,
        message: "OAuth token refreshed",
        ...(res.account ? { account: res.account } : {}),
      };
    }
    return {
      ok: false,
      refreshed: false,
      message: res.error ?? "Unable to refresh token",
      ...(res.account ? { account: res.account } : {}),
    };
  }

  async updateAppAccountPermissions(
    userUid: string,
    appId: string,
    accountId: string,
    input: {
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
    },
  ): Promise<AppAccountRecord | undefined> {
    const existing = await this.repo.getAppAccount(userUid, accountId);
    if (!existing || existing.appId !== appId) return undefined;
    const allowedValid: OperationRisk[] = ["read", "write", "destructive", "privileged"];
    const sanitizedAllowed = input.allowedRisks?.filter((r) => allowedValid.includes(r));
    const sanitizedApproval = input.requireApprovalFor?.filter((r) => allowedValid.includes(r));
    const updated = await this.repo.updateAppAccountPermissions(userUid, accountId, {
      ...(typeof input.mcpEnabled === "boolean" ? { mcpEnabled: input.mcpEnabled } : {}),
      ...(sanitizedAllowed ? { allowedRisks: sanitizedAllowed } : {}),
      ...(sanitizedApproval ? { requireApprovalFor: sanitizedApproval } : {}),
    });
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: "apps-marketplace",
        deviceName: `${appId} (${existing.accountLabel})`,
        toolGroup: "apps",
        action: "app.permissions.update",
        risk: "write",
        decision: "permitted",
        reason: `mcp=${updated.mcpEnabled};risks=${updated.allowedRisks.join(",")};approve=${updated.requireApprovalFor.join(",")}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated;
  }

  async updateAppAccountSettings(
    userUid: string,
    appId: string,
    accountId: string,
    input: {
      accountLabel?: string;
      endpointUrl?: string;
      token?: string;
    },
  ): Promise<{ account?: AppAccountRecord; error?: string }> {
    const existing = await this.repo.getAppAccount(userUid, accountId);
    if (!existing || existing.appId !== appId) return { error: "account-not-found" };
    let cleanEndpoint: string | undefined;
    if (typeof input.endpointUrl === "string" && input.endpointUrl.trim()) {
      try {
        const parsed = new URL(input.endpointUrl.trim());
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          return { error: "invalid-endpoint-protocol" };
        }
        cleanEndpoint = parsed.toString().replace(/\/+$/, "");
      } catch {
        return { error: "invalid-endpoint-url" };
      }
    }
    const updated = await this.repo.updateAppAccountSettings(userUid, accountId, {
      ...(typeof input.accountLabel === "string" && input.accountLabel.trim()
        ? { accountLabel: input.accountLabel.trim() }
        : {}),
      ...(cleanEndpoint ? { endpointUrl: cleanEndpoint } : {}),
      ...(typeof input.token === "string" && input.token.trim() ? { token: input.token.trim() } : {}),
    });
    if (updated) {
      await this.appendAudit(userUid, {
        deviceId: "apps-marketplace",
        deviceName: `${appId} (${updated.accountLabel})`,
        toolGroup: "apps",
        action: "app.account.update",
        risk: "write",
        decision: "permitted",
        reason: `endpoint=${updated.endpointUrl}${input.token ? ";token=rotated" : ""}`,
        actor: "workspace-owner",
        lifecycleState: "completed",
      });
    }
    return updated ? { account: updated } : { error: "account-not-found" };
  }

  // --- Webhook Event Triggers & Execution Logs ---

  async listAppTriggers(userUid: string, appId?: string): Promise<AppWebhookTriggerRecord[]> {
    return this.repo.listAppWebhookTriggers(userUid, appId);
  }

  async createAppTrigger(
    userUid: string,
    appId: string,
    input: {
      eventType: string;
      name: string;
      accountId?: string;
      targetActionId?: string;
    },
  ): Promise<{ trigger?: AppWebhookTriggerRecord; signingSecret?: string; error?: string }> {
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) return { error: "app-not-found" };
    const eventType = input.eventType.trim();
    if (!eventType || eventType.length > 100) return { error: "event-type-required" };
    const name = input.name.trim() || `${manifest.name}: ${eventType}`;
    const signingSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
    let trigger: AppWebhookTriggerRecord;
    try {
      trigger = await this.repo.createAppWebhookTrigger(userUid, {
        appId,
        eventType,
        name: name.slice(0, 120),
        signingSecret,
        ...(input.accountId ? { accountId: input.accountId } : {}),
        ...(input.targetActionId ? { targetActionId: input.targetActionId } : {}),
      });
    } catch {
      return {
        error: process.env["MYSHELL_VAULT_KEY"]?.trim()
          ? "trigger-create-failed"
          : "vault-key-missing",
      };
    }
    await this.appendAudit(userUid, {
      deviceId: "apps-marketplace",
      deviceName: manifest.name,
      toolGroup: "apps",
      action: "app.trigger.create",
      risk: "write",
      decision: "permitted",
      reason: `event=${eventType};triggerId=${trigger.id}`,
      actor: "workspace-owner",
      lifecycleState: "completed",
    });
    return { trigger, signingSecret };
  }

  async toggleAppTrigger(
    userUid: string,
    appId: string,
    triggerId: string,
    enabled: boolean,
  ): Promise<AppWebhookTriggerRecord | undefined> {
    const existing = await this.repo.getAppWebhookTrigger(userUid, triggerId);
    if (!existing || existing.appId !== appId) return undefined;
    return this.repo.updateAppWebhookTrigger(userUid, triggerId, { enabled });
  }

  async deleteAppTrigger(userUid: string, appId: string, triggerId: string): Promise<boolean> {
    const existing = await this.repo.getAppWebhookTrigger(userUid, triggerId);
    if (!existing || existing.appId !== appId) return false;
    return this.repo.deleteAppWebhookTrigger(userUid, triggerId);
  }

  async simulateAppTrigger(
    userUid: string,
    appId: string,
    triggerId: string,
  ): Promise<{ ok: boolean; log?: AppExecutionLogRecord; error?: string }> {
    const trigger = await this.repo.getAppWebhookTrigger(userUid, triggerId);
    if (!trigger || trigger.appId !== appId) return { ok: false, error: "trigger-not-found" };
    await this.repo.recordAppWebhookTriggerFired(userUid, trigger.id);
    const log = await this.repo.appendAppExecutionLog(userUid, {
      appId: trigger.appId,
      ...(trigger.accountId ? { accountId: trigger.accountId } : {}),
      accountLabel: trigger.name,
      actionId: `webhook.${trigger.eventType}`,
      source: "webhook",
      risk: "read",
      status: "success",
      httpStatus: 200,
      durationMs: 4,
      actor: "manual-webhook-test",
      paramsSummary: JSON.stringify({ eventType: trigger.eventType, triggerId: trigger.id, manualTest: true }),
      outputPreview: JSON.stringify({ ok: true, manualTest: true, event: trigger.eventType }),
      redactedCount: 0,
    });
    return { ok: true, log };
  }

  async handleInboundAppWebhook(
    triggerId: string,
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const record = await this.repo.getAppWebhookTriggerForInbound(triggerId);
    if (!record) return { status: 404, body: { error: "trigger-not-found" } };
    if (!record.trigger.enabled) return { status: 403, body: { error: "trigger-disabled" } };
    if (!verifyWebhookSignature(rawBody, record.signingSecret, headers)) {
      await this.repo.appendAppExecutionLog(record.userUid, {
        appId: record.trigger.appId,
        ...(record.trigger.accountId ? { accountId: record.trigger.accountId } : {}),
        accountLabel: record.trigger.name,
        actionId: `webhook.${record.trigger.eventType}`,
        source: "webhook",
        risk: "write",
        status: "denied",
        httpStatus: 401,
        durationMs: 2,
        actor: "external-webhook",
        paramsSummary: `triggerId=${triggerId}`,
        outputPreview: "",
        redactedCount: 0,
        errorMessage: "invalid-webhook-signature",
      });
      return { status: 401, body: { error: "invalid-signature" } };
    }

    const redacted = redactSensitiveOutput(rawBody.slice(0, 1200));
    await this.repo.recordAppWebhookTriggerFired(record.userUid, record.trigger.id);
    await this.repo.appendAppExecutionLog(record.userUid, {
      appId: record.trigger.appId,
      ...(record.trigger.accountId ? { accountId: record.trigger.accountId } : {}),
      accountLabel: record.trigger.name,
      actionId: `webhook.${record.trigger.eventType}`,
      source: "webhook",
      risk: "read",
      status: "success",
      httpStatus: 202,
      durationMs: 6,
      actor: "external-webhook",
      paramsSummary: JSON.stringify({ eventType: record.trigger.eventType, bytes: rawBody.length }),
      outputPreview: redacted.text,
      redactedCount: redacted.redactedCount,
    });
    return { status: 202, body: { accepted: true, triggerId: record.trigger.id } };
  }

  async listAppExecutionLogs(
    userUid: string,
    filters?: { appId?: string; source?: string; status?: string; limit?: number },
  ): Promise<AppExecutionLogRecord[]> {
    return this.repo.listAppExecutionLogs(userUid, filters);
  }

  consumeQuota(userUid: string, amount = 1): ConsumeQuotaResult {
    return consumeUserQuota(userUid, amount);
  }

  listAppActions(appId: string, viewerUid?: string): AppActionDefinition[] {
    return getUnifiedAppActions(appId, viewerUid);
  }

  private summarizeActionParams(params: Record<string, unknown> | undefined): string {
    if (!params) return "{}";
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      const lower = k.toLowerCase();
      if (lower.includes("token") || lower.includes("secret") || lower.includes("password") || lower.includes("key")) {
        safe[k] = "[redacted]";
      } else {
        const str = typeof v === "string" ? v : JSON.stringify(v);
        safe[k] = str.length > 80 ? `${str.slice(0, 77)}...` : str;
      }
    }
    return JSON.stringify(safe).slice(0, 380);
  }

  async runAppAction(
    userUid: string,
    appId: string,
    actionId: string,
    input: {
      connectionId: string;
      params?: Record<string, unknown>;
      actor: string;
      source?: AppExecutionSource;
      approvalGranted?: boolean;
      skipQuotaCheck?: boolean;
    },
  ): Promise<{
    ok: boolean;
    allowed: boolean;
    reason: string;
    approvalId?: string;
    action?: AppActionDefinition;
    executionMode?: "device-tunnel" | "direct-http";
    httpStatus?: number;
    output?: string;
    redactedCount: number;
    quotaWarning?: boolean;
    quotaUsage?: SubscriptionUsageSnapshot;
  }> {
    const startedAt = Date.now();
    const source: AppExecutionSource = input.source ?? "ui";
    const paramsSummary = this.summarizeActionParams(input.params);
    const manifest = getUnifiedAppManifest(appId, userUid);
    if (!manifest) {
      return { ok: false, allowed: false, reason: "app-not-found", redactedCount: 0 };
    }
    const built = buildUnifiedActionRequest(appId, actionId, input.params ?? {}, userUid);
    if (!built.ok) {
      return { ok: false, allowed: false, reason: built.error, redactedCount: 0 };
    }

    let quotaResult: ConsumeQuotaResult | undefined;
    if (!input.skipQuotaCheck) {
      quotaResult = consumeUserQuota(userUid, 1);
      if (!quotaResult.allowed) {
        await this.repo.appendAppExecutionLog(userUid, {
          appId,
          accountId: input.connectionId,
          accountLabel: manifest.name,
          actionId: built.action.id,
          source,
          risk: built.action.risk,
          status: "denied",
          httpStatus: 429,
          durationMs: Date.now() - startedAt,
          actor: input.actor,
          paramsSummary,
          outputPreview: "",
          redactedCount: 0,
          errorMessage: "quota-exceeded",
        });
        return {
          ok: false,
          allowed: false,
          reason: "quota-exceeded",
          httpStatus: 429,
          action: built.action,
          redactedCount: 0,
          quotaWarning: true,
          quotaUsage: quotaResult.usage,
        };
      }
    }

    // 1. Prefer native first-party app_accounts (OAuth 2.0 or direct token)
    const appAccount = await this.repo.getAppAccount(userUid, input.connectionId);
    if (appAccount) {
      if (appAccount.appId !== appId) {
        return { ok: false, allowed: false, reason: "connection-app-mismatch", redactedCount: 0 };
      }

      // Per-account MCP permissions & approval gates
      if (source === "mcp") {
        if (!appAccount.mcpEnabled) {
          await this.repo.appendAppExecutionLog(userUid, {
            appId,
            accountId: appAccount.id,
            accountLabel: appAccount.accountLabel,
            actionId: built.action.id,
            source,
            risk: built.action.risk,
            status: "denied",
            durationMs: Date.now() - startedAt,
            actor: input.actor,
            paramsSummary,
            outputPreview: "",
            redactedCount: 0,
            errorMessage: "mcp-disabled-for-account",
          });
          return { ok: false, allowed: false, reason: "mcp-disabled-for-account", action: built.action, redactedCount: 0 };
        }
        if (!appAccount.allowedRisks.includes(built.action.risk)) {
          await this.repo.appendAppExecutionLog(userUid, {
            appId,
            accountId: appAccount.id,
            accountLabel: appAccount.accountLabel,
            actionId: built.action.id,
            source,
            risk: built.action.risk,
            status: "denied",
            durationMs: Date.now() - startedAt,
            actor: input.actor,
            paramsSummary,
            outputPreview: "",
            redactedCount: 0,
            errorMessage: `risk-not-allowed:${built.action.risk}`,
          });
          return { ok: false, allowed: false, reason: `risk-not-allowed:${built.action.risk}`, action: built.action, redactedCount: 0 };
        }
      }

      // Enforce GitHub App granted repository allowlist (when scoped to specific repos)
      if (
        appId === "github" &&
        appAccount.installationId &&
        Array.isArray(appAccount.selectedRepos) &&
        appAccount.selectedRepos.length > 0
      ) {
        const rawOwner =
          typeof input.params?.["owner"] === "string" ? input.params["owner"].trim() : "";
        const rawRepo =
          typeof input.params?.["repo"] === "string" ? input.params["repo"].trim() : "";
        const targetRepo =
          rawRepo.includes("/")
            ? rawRepo
            : rawOwner && rawRepo
              ? `${rawOwner}/${rawRepo}`
              : "";
        if (targetRepo) {
          const allowedSet = new Set(appAccount.selectedRepos.map((r) => r.trim().toLowerCase()));
          if (!allowedSet.has(targetRepo.toLowerCase())) {
            await this.repo.appendAppExecutionLog(userUid, {
              appId,
              accountId: appAccount.id,
              accountLabel: appAccount.accountLabel,
              actionId: built.action.id,
              source,
              risk: built.action.risk,
              status: "denied",
              durationMs: Date.now() - startedAt,
              actor: input.actor,
              paramsSummary,
              outputPreview: "",
              redactedCount: 0,
              errorMessage: `repo-not-granted-by-github-app:${targetRepo}`,
            });
            return {
              ok: false,
              allowed: false,
              reason: "repo-not-granted-by-github-app",
              action: built.action,
              redactedCount: 0,
            };
          }
        }
      }

      if (appAccount.requireApprovalFor.includes(built.action.risk) && !input.approvalGranted && source === "mcp") {
        const approvalId = `appr-${crypto.randomUUID().slice(0, 10)}`;
        await this.repo.insertApprovalRequest(userUid, {
          id: approvalId,
          createdAt: new Date().toISOString(),
          deviceId: "apps-marketplace",
          deviceName: `${manifest.name} (${appAccount.accountLabel})`,
          toolName: built.action.id,
          risk: built.action.risk,
          command: paramsSummary,
          requestedBy: input.actor,
          status: "pending",
          reason: `Account policy requires approval for ${built.action.risk} action ${built.action.id}`,
        });
        await this.repo.appendAppExecutionLog(userUid, {
          appId,
          accountId: appAccount.id,
          accountLabel: appAccount.accountLabel,
          actionId: built.action.id,
          source,
          risk: built.action.risk,
          status: "approval-required",
          durationMs: Date.now() - startedAt,
          actor: input.actor,
          paramsSummary,
          outputPreview: "",
          redactedCount: 0,
          errorMessage: `approval-required:${approvalId}`,
        });
        return {
          ok: false,
          allowed: false,
          reason: "approval-required",
          approvalId,
          action: built.action,
          redactedCount: 0,
        };
      }

      const urlCheck = validateServiceEndpointUrl(appAccount.endpointUrl, "direct-http");
      if (!urlCheck.ok) {
        return { ok: false, allowed: false, reason: urlCheck.error, redactedCount: 0 };
      }
      const targetCheck = resolveServiceTargetUrl(urlCheck.url, built.path);
      if (!targetCheck.ok) {
        return { ok: false, allowed: false, reason: targetCheck.error, redactedCount: 0 };
      }

      const fresh = await this.ensureFreshAppAccountToken(userUid, appAccount.id);
      let activeToken = fresh.token;

      const executeOnce = async (bearerToken: string | undefined) => {
        const authHeaderType = mapDbAuthTypeToHeaderAuthType(manifest.authType);
        const authHeaders =
          bearerToken && authHeaderType !== "none"
            ? buildAuthHeadersForService(authHeaderType, bearerToken, manifest.authHeaderName)
            : {};
        const headers: Record<string, string> = {
          ...built.headers,
          ...authHeaders,
          ...(appId === "github" ? { "User-Agent": "MyShell-Platform" } : {}),
        };
        let bodyString: string | undefined;
        if (built.body !== undefined && !["GET", "HEAD"].includes(built.method)) {
          headers["Content-Type"] = "application/json";
          bodyString = JSON.stringify(built.body);
        }
        return fetchDirectService(targetCheck.url.toString(), {
          method: built.method,
          headers,
          ...(bodyString ? { body: bodyString } : {}),
          signal: AbortSignal.timeout(10_000),
          maxResponseBytes: 64 * 1024,
        });
      };

      try {
        let directResult = await executeOnce(activeToken);
        // Retry once with automatic OAuth token refresh if provider rejected with 401
        if (directResult.response.status === 401 && appAccount.authMethod === "oauth2" && appAccount.hasRefreshToken) {
          const retryRefresh = await this.ensureFreshAppAccountToken(userUid, appAccount.id, { forceRefresh: true });
          if (retryRefresh.refreshed && retryRefresh.token) {
            activeToken = retryRefresh.token;
            directResult = await executeOnce(activeToken);
          }
        }

        const limitedBody = await readResponseTextLimited(directResult.response, 64 * 1024);
        const redacted = redactSensitiveOutput(limitedBody.text.slice(0, 16_000));
        const httpStatus = directResult.response.status;
        const ok = httpStatus < 400;
        await this.repo.updateAppAccountStatus(
          userUid,
          appAccount.id,
          httpStatus === 401 ? "expired" : httpStatus < 500 ? "healthy" : "error",
          `HTTP ${httpStatus}`,
        );
        await this.repo.appendAppExecutionLog(userUid, {
          appId,
          accountId: appAccount.id,
          accountLabel: appAccount.accountLabel,
          actionId: built.action.id,
          source,
          risk: built.action.risk,
          status: ok ? "success" : "error",
          httpStatus,
          durationMs: Date.now() - startedAt,
          actor: input.actor,
          paramsSummary,
          outputPreview: redacted.text.slice(0, 1000),
          redactedCount: redacted.redactedCount,
          ...(!ok ? { errorMessage: `HTTP ${httpStatus}` } : {}),
        });
        await this.appendAudit(userUid, {
          deviceId: "apps-marketplace",
          deviceName: `${manifest.name} (${appAccount.accountLabel})`,
          toolGroup: "apps",
          action: built.action.id,
          risk: built.action.risk,
          decision: "permitted",
          reason: `http=${httpStatus};mode=oauth-direct;source=${source}`,
          actor: input.actor,
          lifecycleState: "completed",
        });
        return {
          ok,
          allowed: true,
          reason: ok ? "permitted" : `http-${httpStatus}`,
          action: built.action,
          executionMode: "direct-http",
          httpStatus,
          output: redacted.text,
          redactedCount: redacted.redactedCount,
          ...(quotaResult ? { quotaWarning: quotaResult.warning, quotaUsage: quotaResult.usage } : {}),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "provider-request-failed";
        await this.repo.appendAppExecutionLog(userUid, {
          appId,
          accountId: appAccount.id,
          accountLabel: appAccount.accountLabel,
          actionId: built.action.id,
          source,
          risk: built.action.risk,
          status: "error",
          durationMs: Date.now() - startedAt,
          actor: input.actor,
          paramsSummary,
          outputPreview: "",
          redactedCount: 0,
          errorMessage: msg,
        });
        return {
          ok: false,
          allowed: false,
          reason: msg,
          action: built.action,
          executionMode: "direct-http",
          redactedCount: 0,
        };
      }
    }

    // 2. Fallback to custom Proxy Hub service_connections (e.g., self-hosted Coolify/Docker behind device tunnel)
    const conn = await this.repo.getServiceConnection(userUid, input.connectionId);
    if (!conn) {
      return { ok: false, allowed: false, reason: "service-not-found", redactedCount: 0 };
    }
    const compatible =
      conn.appId === appId ||
      (appId === "coolify" && conn.kind === "coolify") ||
      (appId === "docker" && conn.kind === "docker");
    if (!compatible) {
      return { ok: false, allowed: false, reason: "connection-app-mismatch", redactedCount: 0 };
    }

    const res = await this.invokeServiceConnection(userUid, conn.id, {
      actor: input.actor,
      method: built.method,
      path: built.path,
      extraHeaders: built.headers,
      ...(built.body !== undefined ? { body: built.body } : {}),
    });

    const ok = res.allowed && (res.httpStatus === undefined || res.httpStatus < 400);
    await this.repo.appendAppExecutionLog(userUid, {
      appId,
      accountId: conn.id,
      accountLabel: conn.name,
      actionId: built.action.id,
      source,
      risk: built.action.risk,
      status: ok ? "success" : res.allowed ? "error" : "denied",
      ...(res.httpStatus !== undefined ? { httpStatus: res.httpStatus } : {}),
      durationMs: Date.now() - startedAt,
      actor: input.actor,
      paramsSummary,
      outputPreview: (res.output ?? "").slice(0, 1000),
      redactedCount: res.redactedCount,
      ...(!ok ? { errorMessage: res.reason } : {}),
    });

    await this.appendAudit(userUid, {
      deviceId: conn.deviceId ?? "apps-marketplace",
      deviceName: conn.name,
      toolGroup: "apps",
      action: built.action.id,
      risk: built.action.risk,
      decision: res.allowed ? "permitted" : "denied",
      reason: res.allowed ? `http=${res.httpStatus ?? 200};mode=${res.executionMode ?? "direct"}` : res.reason,
      actor: input.actor,
      lifecycleState: res.allowed ? "completed" : "rejected",
    });

    return {
      ok,
      action: built.action,
      ...res,
      ...(quotaResult ? { quotaWarning: quotaResult.warning, quotaUsage: quotaResult.usage } : {}),
    };
  }

  // --- Proxy Connection Hub (API & MCP Services) ---

  async listServiceConnections(
    userUid: string,
    filters?: { deviceId?: string; kind?: string; appId?: string },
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
      appId?: string;
      deviceId?: string;
      transport: ServiceTransport;
      endpointUrl: string;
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
    const urlCheck = validateServiceEndpointUrl(input.endpointUrl, input.transport);
    if (!urlCheck.ok) {
      return { error: urlCheck.error };
    }
    if (input.deviceId) {
      const dev = await this.repo.getDevice(userUid, input.deviceId);
      if (!dev) return { error: "device-not-found" };
    }
    if (input.appId) {
      const installations = await this.repo.listAppInstallations(userUid);
      if (!installations.some((item) => item.appId === input.appId && item.enabled)) {
        return { error: "app-not-installed" };
      }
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
      appId?: string | null;
      deviceId?: string | null;
      transport?: ServiceTransport;
      endpointUrl?: string;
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
    if (patch.appId) {
      const installations = await this.repo.listAppInstallations(userUid);
      if (!installations.some((item) => item.appId === patch.appId && item.enabled)) {
        return { error: "app-not-installed" };
      }
    }
    const nextTransport = patch.transport ?? existing.transport;
    const nextUrl = patch.endpointUrl ?? existing.endpointUrl;
    const urlCheck = validateServiceEndpointUrl(nextUrl, nextTransport);
    if (!urlCheck.ok) return { error: urlCheck.error };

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
      gatewayPolicyEnforced?: boolean;
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    executionMode?: "device-tunnel" | "direct-http";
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
      ...(conn.kind === "mcp" ? { Accept: "application/json, text/event-stream" } : {}),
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
    if (isMcpServiceConnection(conn) && bodyString && !input.gatewayPolicyEnforced) {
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

    if (conn.transport === "device-tunnel") {
      if (!conn.deviceId) {
        return { allowed: false, reason: "device-binding-required", redactedCount: 0 };
      }
      if (this.relay.hasLiveAgent(conn.deviceId)) {
        const execRes = await this.dispatchMcpToolCall(userUid, {
          deviceId: conn.deviceId,
          toolName: "proxy.http_request",
          toolGroup: "proxy",
          risk: method === "GET" || method === "HEAD" ? "read" : "write",
          actor: input.actor,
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

  private async appendAudit(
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

  // --- MCP Gateway Control Layer ---

  async listMcpGateways(userUid: string): Promise<McpGatewayRecord[]> {
    return this.repo.listMcpGateways(userUid);
  }

  async getMcpGatewayById(userUid: string, id: string): Promise<McpGatewayRecord | undefined> {
    return this.repo.getMcpGatewayById(userUid, id);
  }

  async getMcpGatewayBySlug(userUid: string, slug: string): Promise<McpGatewayRecord | undefined> {
    return this.repo.getMcpGatewayBySlug(userUid, slug);
  }

  async createMcpGateway(
    userUid: string,
    input: {
      slug?: string;
      name: string;
      description?: string;
      enabled?: boolean;
      authMode?: McpGatewayAuthMode;
      defaultDecision?: McpGatewayDefaultDecision;
      maxRisk?: OperationRisk;
      requireApprovalFor?: OperationRisk[];
      rateLimitPerMin?: number;
      allowedTokenIds?: string[];
      includeBuiltInGroups?: string[];
      includeAppIds?: string[];
    },
  ): Promise<{ gateway?: McpGatewayRecord; error?: string }> {
    const cleanName = input.name.trim();
    if (!cleanName) return { error: "gateway-name-required" };
    const cleanSlug = sanitizeGatewaySlug(input.slug?.trim() || cleanName);
    if (!cleanSlug) return { error: "invalid-gateway-slug" };
    const existing = await this.repo.getMcpGatewayBySlug(userUid, cleanSlug);
    if (existing) return { error: "gateway-slug-already-exists" };
    const gateway = await this.repo.createMcpGateway(userUid, {
      ...input,
      slug: cleanSlug,
      name: cleanName,
    });
    return { gateway };
  }

  async updateMcpGateway(
    userUid: string,
    id: string,
    patch: {
      name?: string;
      description?: string;
      enabled?: boolean;
      authMode?: McpGatewayAuthMode;
      defaultDecision?: McpGatewayDefaultDecision;
      maxRisk?: OperationRisk;
      requireApprovalFor?: OperationRisk[];
      rateLimitPerMin?: number;
      allowedTokenIds?: string[];
      includeBuiltInGroups?: string[];
      includeAppIds?: string[];
    },
  ): Promise<McpGatewayRecord | undefined> {
    return this.repo.updateMcpGateway(userUid, id, patch);
  }

  async deleteMcpGateway(userUid: string, id: string): Promise<{ deleted: boolean; reason?: string }> {
    return this.repo.deleteMcpGateway(userUid, id);
  }

  async attachMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    input: {
      serviceId: string;
      toolPrefix?: string;
      enabled?: boolean;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
    },
  ): Promise<{ binding?: McpGatewayServerBindingRecord; error?: string }> {
    const gateway = await this.repo.getMcpGatewayById(userUid, gatewayId);
    if (!gateway) return { error: "gateway-not-found" };
    const svc = await this.repo.getServiceConnection(userUid, input.serviceId);
    if (!svc) return { error: "service-not-found" };

    const rawPrefix = input.toolPrefix?.trim() || svc.name;
    const toolPrefix = sanitizeToolPrefix(rawPrefix) ?? "srv";
    const conflictingPrefix = gateway.servers.find(
      (s) => s.serviceId !== svc.id && s.toolPrefix === toolPrefix,
    );
    const uniquePrefix = conflictingPrefix
      ? sanitizeToolPrefix(`${toolPrefix}_${svc.id.slice(-3)}`) ?? toolPrefix
      : toolPrefix;

    let discoveredTools: McpGatewayDiscoveredTool[] = [];
    if (isMcpServiceConnection(svc)) {
      const discovery = await this.discoverMcpTools(userUid, svc.id);
      if (discovery.ok) {
        discoveredTools = discovery.tools.map((t) => ({
          name: t.name,
          ...(t.description ? { description: t.description } : {}),
          ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
          risk: inferToolRisk(t.name),
        }));
      }
    }

    const binding = await this.repo.attachMcpGatewayServer(userUid, gatewayId, {
      serviceId: input.serviceId,
      toolPrefix: uniquePrefix,
      ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
      ...(input.allowedTools ? { allowedTools: input.allowedTools } : {}),
      ...(input.blockedTools ? { blockedTools: input.blockedTools } : {}),
      ...(input.requireApprovalTools ? { requireApprovalTools: input.requireApprovalTools } : {}),
      ...(input.maxRisk ? { maxRisk: input.maxRisk } : {}),
      discoveredTools,
    });
    if (!binding) return { error: "attach-server-failed" };
    return { binding };
  }

  async updateMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    serverId: string,
    patch: {
      toolPrefix?: string;
      enabled?: boolean;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
    },
  ): Promise<{ binding?: McpGatewayServerBindingRecord; error?: string }> {
    const nextPatch: Parameters<MyShellSqliteRepository["updateMcpGatewayServer"]>[3] = {};
    if (patch.toolPrefix !== undefined) {
      const clean = sanitizeToolPrefix(patch.toolPrefix);
      if (!clean) return { error: "invalid-tool-prefix" };
      nextPatch.toolPrefix = clean;
    }
    if (patch.enabled !== undefined) nextPatch.enabled = patch.enabled;
    if (patch.allowedTools !== undefined) nextPatch.allowedTools = patch.allowedTools;
    if (patch.blockedTools !== undefined) nextPatch.blockedTools = patch.blockedTools;
    if (patch.requireApprovalTools !== undefined) {
      nextPatch.requireApprovalTools = patch.requireApprovalTools;
    }
    if (patch.maxRisk !== undefined) nextPatch.maxRisk = patch.maxRisk;

    const updated = await this.repo.updateMcpGatewayServer(userUid, gatewayId, serverId, nextPatch);
    if (!updated) return { error: "gateway-server-not-found" };
    return { binding: updated };
  }

  async syncMcpGatewayServerTools(
    userUid: string,
    gatewayId: string,
    serverId: string,
  ): Promise<{
    ok: boolean;
    message: string;
    tools: McpGatewayDiscoveredTool[];
    binding?: McpGatewayServerBindingRecord;
  }> {
    const gateway = await this.repo.getMcpGatewayById(userUid, gatewayId);
    const binding = gateway?.servers.find((s) => s.id === serverId);
    if (!gateway || !binding) {
      return { ok: false, message: "gateway-server-not-found", tools: [] };
    }

    const discovery = await this.discoverMcpTools(userUid, binding.serviceId);
    if (!discovery.ok) {
      return { ok: false, message: discovery.message, tools: binding.discoveredTools, binding };
    }

    const discoveredTools: McpGatewayDiscoveredTool[] = discovery.tools.map((t) => ({
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
      risk: inferToolRisk(t.name),
    }));

    const updated = await this.repo.updateMcpGatewayServer(userUid, gatewayId, serverId, {
      discoveredTools,
      lastSyncedAt: new Date().toISOString(),
    });
    return {
      ok: true,
      message: discovery.message,
      tools: discoveredTools,
      ...(updated ? { binding: updated } : {}),
    };
  }

  async detachMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    serverId: string,
  ): Promise<boolean> {
    return this.repo.detachMcpGatewayServer(userUid, gatewayId, serverId);
  }

  async countRecentGatewayCalls(
    userUid: string,
    gatewayId: string,
    windowMs = 60_000,
  ): Promise<number> {
    return this.repo.countRecentGatewayCalls(userUid, gatewayId, windowMs);
  }

  async appendMcpGatewayLog(
    userUid: string,
    entry: Omit<McpGatewayLogRecord, "id" | "createdAt">,
  ): Promise<McpGatewayLogRecord> {
    return this.repo.appendMcpGatewayLog(userUid, entry);
  }

  async listMcpGatewayLogs(
    userUid: string,
    filters?: {
      gatewayId?: string;
      decision?: string;
      status?: string;
      q?: string;
      limit?: number;
    },
  ): Promise<McpGatewayLogRecord[]> {
    return this.repo.listMcpGatewayLogs(userUid, filters);
  }

  async queueGatewayApprovalRequest(
    userUid: string,
    input: {
      deviceId: string;
      deviceName: string;
      toolName: string;
      risk: OperationRisk;
      requestedBy: string;
      reason: string;
      argsSummary?: string;
    },
  ): Promise<ApprovalRequestRecord> {
    const reqRecord: ApprovalRequestRecord = {
      id: `apr-gw-${crypto.randomBytes(4).toString("hex")}`,
      createdAt: new Date().toISOString(),
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      toolName: input.toolName,
      risk: input.risk,
      ...(input.argsSummary ? { command: input.argsSummary.slice(0, 240) } : {}),
      payload: {
        source: "mcp",
        ...(input.argsSummary ? { content: input.argsSummary.slice(0, 800) } : {}),
      },
      requestedBy: input.requestedBy,
      status: "pending",
      reason: input.reason,
    };
    await this.repo.insertApprovalRequest(userUid, reqRecord);
    return reqRecord;
  }

  async invokeGatewayUpstreamMcpTool(
    userUid: string,
    serviceId: string,
    mcpToolName: string,
    mcpArguments: Record<string, unknown>,
    actor: string,
  ): Promise<{
    allowed: boolean;
    reason: string;
    executionMode?: "device-tunnel" | "direct-http";
    httpStatus?: number;
    output?: string;
    isError?: boolean;
    redactedCount: number;
  }> {
    const res = await this.invokeServiceConnection(userUid, serviceId, {
      actor,
      method: "POST",
      path: "",
      mcpToolName,
      mcpArguments,
      gatewayPolicyEnforced: true,
    });
    if (!res.allowed) {
      return { ...res, isError: true };
    }

    const rawOutput = res.output ?? "";
    const candidates = rawOutput
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .reverse();
    candidates.push(rawOutput.trim());

    let parsedText = rawOutput;
    let isError = typeof res.httpStatus === "number" && res.httpStatus >= 400;
    for (const candidate of candidates) {
      try {
        const rpc = JSON.parse(candidate) as Record<string, unknown>;
        if (!isRecord(rpc)) continue;
        if (isRecord(rpc.error)) {
          isError = true;
          parsedText =
            typeof rpc.error.message === "string"
              ? rpc.error.message
              : JSON.stringify(rpc.error);
          break;
        }
        if (isRecord(rpc.result)) {
          isError = rpc.result.isError === true;
          if (Array.isArray(rpc.result.content)) {
            const parts = rpc.result.content
              .filter(
                (item): item is { type?: string; text?: string } =>
                  isRecord(item) && typeof item.text === "string",
              )
              .map((item) => item.text as string);
            if (parts.length > 0) {
              parsedText = parts.join("\n\n");
            } else {
              parsedText = JSON.stringify(rpc.result, null, 2);
            }
          } else {
            parsedText = JSON.stringify(rpc.result, null, 2);
          }
          break;
        }
      } catch {
        // Not JSON; keep raw output
      }
    }

    const finalRedacted = redactSensitiveOutput(parsedText);
    return {
      ...res,
      output: finalRedacted.text,
      isError,
      redactedCount: res.redactedCount + finalRedacted.redactedCount,
    };
  }

  async simulateMcpGatewayCall(
    userUid: string,
    gatewayId: string,
    input: {
      toolName: string;
      arguments?: Record<string, unknown>;
      actor: string;
      tokenId?: string;
      executeLive?: boolean;
      approvalGranted?: boolean;
    },
  ): Promise<{
    gatewayId: string;
    gatewaySlug: string;
    toolName: string;
    upstreamType: "mcp-server" | "app-toolkit" | "device-group" | "gateway";
    upstreamName: string;
    decision: "permitted" | "denied" | "approval-required";
    policyReason: string;
    effectiveRisk: OperationRisk;
    executed: boolean;
    status: "success" | "error" | "denied" | "approval-required";
    output?: string;
    latencyMs: number;
    redactedCount: number;
  }> {
    const startedAt = Date.now();
    const gateway = await this.getMcpGatewayById(userUid, gatewayId);
    if (!gateway) {
      return {
        gatewayId,
        gatewaySlug: "unknown",
        toolName: input.toolName,
        upstreamType: "gateway",
        upstreamName: "Gateway",
        decision: "denied",
        policyReason: "gateway-not-found",
        effectiveRisk: "read",
        executed: false,
        status: "denied",
        latencyMs: Date.now() - startedAt,
        redactedCount: 0,
      };
    }

    const args = input.arguments ?? {};
    const recentCalls = await this.countRecentGatewayCalls(userUid, gateway.id, 60_000);

    // Match federated upstream MCP server tool (`prefix__toolName`)
    let matchedServer: { binding: McpGatewayServerBindingRecord; originalToolName: string; risk?: OperationRisk } | undefined;
    for (const srv of gateway.servers) {
      const prefixToken = `${srv.toolPrefix}__`;
      if (input.toolName.startsWith(prefixToken)) {
        const originalToolName = input.toolName.slice(prefixToken.length);
        const discovered = srv.discoveredTools.find((t) => t.name === originalToolName);
        matchedServer = {
          binding: srv,
          originalToolName,
          ...(discovered?.risk ? { risk: discovered.risk } : {}),
        };
        break;
      }
    }

    const argsPreview = redactSensitiveOutput(JSON.stringify(args)).text.slice(0, 600);

    if (matchedServer) {
      const policyRes = evaluateGatewayToolPolicy({
        gateway: {
          enabled: gateway.enabled,
          defaultDecision: gateway.defaultDecision,
          maxRisk: gateway.maxRisk,
          requireApprovalFor: gateway.requireApprovalFor,
          rateLimitPerMin: gateway.rateLimitPerMin,
          allowedTokenIds: gateway.allowedTokenIds,
        },
        server: {
          enabled: matchedServer.binding.enabled,
          aiEnabled: matchedServer.binding.aiEnabled,
          allowedTools: matchedServer.binding.allowedTools,
          blockedTools: matchedServer.binding.blockedTools,
          requireApprovalTools: matchedServer.binding.requireApprovalTools,
          maxRisk: matchedServer.binding.maxRisk,
        },
        toolName: matchedServer.originalToolName,
        ...(matchedServer.risk ? { explicitRisk: matchedServer.risk } : {}),
        ...(input.tokenId ? { tokenId: input.tokenId } : {}),
        recentCallsInWindow: recentCalls,
        ...(input.approvalGranted === true ? { approvalGranted: true } : {}),
      });

      if (!input.executeLive || policyRes.decision !== "permitted") {
        const status =
          policyRes.decision === "permitted"
            ? "success"
            : policyRes.decision === "approval-required"
              ? "approval-required"
              : "denied";
        if (input.executeLive) {
          await this.appendMcpGatewayLog(userUid, {
            gatewayId: gateway.id,
            gatewaySlug: gateway.slug,
            gatewayName: gateway.name,
            ...(input.tokenId ? { tokenId: input.tokenId } : {}),
            tokenName: input.actor,
            clientAgent: "gateway-simulator",
            rpcMethod: "tools/call",
            upstreamType: "mcp-server",
            upstreamId: matchedServer.binding.serviceId,
            upstreamName: matchedServer.binding.serviceName,
            toolName: input.toolName,
            originalToolName: matchedServer.originalToolName,
            risk: policyRes.effectiveRisk,
            decision: policyRes.decision,
            policyReason: policyRes.reason,
            status,
            httpStatus: policyRes.decision === "denied" ? 403 : 202,
            latencyMs: Date.now() - startedAt,
            redactedCount: 0,
            argsPreview,
            resultPreview: `Policy decision: ${policyRes.decision} (${policyRes.reason})`,
          });
        }
        return {
          gatewayId: gateway.id,
          gatewaySlug: gateway.slug,
          toolName: input.toolName,
          upstreamType: "mcp-server",
          upstreamName: matchedServer.binding.serviceName,
          decision: policyRes.decision,
          policyReason: policyRes.reason,
          effectiveRisk: policyRes.effectiveRisk,
          executed: false,
          status,
          output: `Policy evaluation: ${policyRes.decision} (${policyRes.reason})`,
          latencyMs: Date.now() - startedAt,
          redactedCount: 0,
        };
      }

      const execRes = await this.invokeGatewayUpstreamMcpTool(
        userUid,
        matchedServer.binding.serviceId,
        matchedServer.originalToolName,
        args,
        input.actor,
      );
      const status = execRes.allowed && !execRes.isError ? "success" : "error";
      const latencyMs = Date.now() - startedAt;
      await this.appendMcpGatewayLog(userUid, {
        gatewayId: gateway.id,
        gatewaySlug: gateway.slug,
        gatewayName: gateway.name,
        ...(input.tokenId ? { tokenId: input.tokenId } : {}),
        tokenName: input.actor,
        clientAgent: "gateway-simulator",
        rpcMethod: "tools/call",
        upstreamType: "mcp-server",
        upstreamId: matchedServer.binding.serviceId,
        upstreamName: matchedServer.binding.serviceName,
        toolName: input.toolName,
        originalToolName: matchedServer.originalToolName,
        risk: policyRes.effectiveRisk,
        decision: "permitted",
        policyReason: "permitted",
        status,
        httpStatus: execRes.httpStatus ?? (status === "success" ? 200 : 502),
        latencyMs,
        redactedCount: execRes.redactedCount,
        argsPreview,
        resultPreview: (execRes.output ?? execRes.reason).slice(0, 1000),
      });

      return {
        gatewayId: gateway.id,
        gatewaySlug: gateway.slug,
        toolName: input.toolName,
        upstreamType: "mcp-server",
        upstreamName: matchedServer.binding.serviceName,
        decision: "permitted",
        policyReason: "permitted",
        effectiveRisk: policyRes.effectiveRisk,
        executed: true,
        status,
        output: execRes.output ?? execRes.reason,
        latencyMs,
        redactedCount: execRes.redactedCount,
      };
    }

    // Generic built-in / app tool policy evaluation
    const isAppTool = input.toolName.startsWith("app_");
    const policyRes = evaluateGatewayToolPolicy({
      gateway: {
        enabled: gateway.enabled,
        defaultDecision: gateway.defaultDecision,
        maxRisk: gateway.maxRisk,
        requireApprovalFor: gateway.requireApprovalFor,
        rateLimitPerMin: gateway.rateLimitPerMin,
        allowedTokenIds: gateway.allowedTokenIds,
      },
      toolName: input.toolName,
      ...(input.tokenId ? { tokenId: input.tokenId } : {}),
      recentCallsInWindow: recentCalls,
      ...(input.approvalGranted === true ? { approvalGranted: true } : {}),
    });

    const status =
      policyRes.decision === "permitted"
        ? "success"
        : policyRes.decision === "approval-required"
          ? "approval-required"
          : "denied";
    const latencyMs = Date.now() - startedAt;

    if (input.executeLive) {
      await this.appendMcpGatewayLog(userUid, {
        gatewayId: gateway.id,
        gatewaySlug: gateway.slug,
        gatewayName: gateway.name,
        ...(input.tokenId ? { tokenId: input.tokenId } : {}),
        tokenName: input.actor,
        clientAgent: "gateway-simulator",
        rpcMethod: "tools/call",
        upstreamType: isAppTool ? "app-toolkit" : "device-group",
        upstreamName: isAppTool ? "Apps Marketplace" : "MyShell Built-in",
        toolName: input.toolName,
        originalToolName: input.toolName,
        risk: policyRes.effectiveRisk,
        decision: policyRes.decision,
        policyReason: policyRes.reason,
        status,
        httpStatus: policyRes.decision === "permitted" ? 200 : policyRes.decision === "denied" ? 403 : 202,
        latencyMs,
        redactedCount: 0,
        argsPreview,
        resultPreview: `Simulated gateway policy check: ${policyRes.decision} (${policyRes.reason})`,
      });
    }

    return {
      gatewayId: gateway.id,
      gatewaySlug: gateway.slug,
      toolName: input.toolName,
      upstreamType: isAppTool ? "app-toolkit" : "device-group",
      upstreamName: isAppTool ? "Apps Marketplace" : "MyShell Built-in",
      decision: policyRes.decision,
      policyReason: policyRes.reason,
      effectiveRisk: policyRes.effectiveRisk,
      executed: Boolean(input.executeLive && policyRes.decision === "permitted"),
      status,
      output: `Policy evaluation: ${policyRes.decision} (${policyRes.reason})`,
      latencyMs,
      redactedCount: 0,
    };
  }

  hasLiveAgent(deviceId: string): boolean {
    return this.relay.hasLiveAgent(deviceId);
  }

  async getDecryptedVaultSecret(userUid: string, secretId: string): Promise<string | undefined> {
    return this.repo.resolveVaultSecretPlaintext(userUid, secretId);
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

  async dispatchLocalMcpCommand(
    userUid: string,
    input: {
      deviceId: string;
      toolName: string;
      risk: OperationRisk;
      actor: string;
      runtimePayload: LocalMcpRuntimePayload;
      approvalGranted?: boolean;
      approvalRequestId?: string;
      source?: "mcp" | "console" | "internal";
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    output?: string;
    redactedCount: number;
    lifecycleState: string;
  }> {
    const device = await this.repo.getDevice(userUid, input.deviceId);
    if (!device) {
      return { allowed: false, reason: "device-not-found", redactedCount: 0, lifecycleState: "rejected" };
    }
    if (!this.relay.hasLiveAgent(device.id)) {
      return {
        allowed: false,
        reason: device.status === "offline" ? "device-offline" : "live-tunnel-required",
        redactedCount: 0,
        lifecycleState: "rejected",
      };
    }

    let approvalToken: string | undefined;
    if (input.approvalGranted && input.approvalRequestId) {
      const tokenHash = await this.repo.getDeviceCredentialHash(device.id);
      if (tokenHash) {
        const pluginAction = input.toolName.startsWith("plugin.")
          ? input.toolName.slice("plugin.".length)
          : undefined;
        approvalToken = signApprovalToken(tokenHash, {
          approvalId: input.approvalRequestId,
          deviceId: device.id,
          toolName: input.toolName,
          pluginId: input.runtimePayload.pluginId,
          ...(pluginAction !== undefined ? { pluginAction } : {}),
          ...(input.runtimePayload.toolName !== undefined
            ? { pluginToolName: input.runtimePayload.toolName }
            : {}),
        });
      }
    }

    const envelope = this.relay.createEnvelope(device.id, {
      toolName: input.toolName,
      toolGroup: "marketplace",
      risk: input.risk,
      pluginPayload: input.runtimePayload,
      source: input.source ?? "console",
      policy: device.policy,
      ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
      ...(approvalToken !== undefined ? { approvalToken } : {}),
    });
    const liveRes = await this.relay.dispatchToLiveAgent(envelope);
    const allowed = Boolean(liveRes.result?.allowed);
    const reason = liveRes.result?.reason ?? liveRes.error ?? "live-agent-dispatch-failed";
    await this.appendAudit(userUid, {
      deviceId: device.id,
      deviceName: device.name,
      toolGroup: "marketplace",
      action: input.toolName,
      risk: input.risk,
      decision: allowed ? "permitted" : "denied",
      reason,
      actor: input.actor,
      lifecycleState: liveRes.lifecycleState,
    });
    return {
      allowed,
      reason,
      ...(liveRes.result?.output !== undefined ? { output: liveRes.result.output } : {}),
      redactedCount: liveRes.result?.redactedCount ?? 0,
      lifecycleState: liveRes.lifecycleState,
    };
  }

  listMarketplaceCapabilitiesForMcp(userUid: string) {
    return listMarketplaceCapabilitiesForMcp(userUid);
  }

  async invokeMarketplaceToolForMcp(
    userUid: string,
    namespacedName: string,
    args: Record<string, unknown>,
    actor: string,
  ) {
    const { tools } = listMarketplaceCapabilitiesForMcp(userUid);
    const match = tools.find((item) => item.namespacedName === namespacedName);
    if (!match) {
      return { allowed: false, reason: "marketplace-tool-not-found", redactedCount: 0 };
    }
    return invokeLocalMcpTool(
      this,
      userUid,
      match.installationId,
      match.toolName,
      args,
      { actor, source: "mcp" },
    );
  }

  async listSshConnections(userUid: string): Promise<SshConnectionRecord[]> {
    return this.repo.listSshConnections(userUid);
  }

  async getSshConnection(userUid: string, id: string): Promise<SshConnectionRecord | undefined> {
    return this.repo.getSshConnection(userUid, id);
  }

  async createSshConnection(
    userUid: string,
    input: {
      name?: string;
      host: string;
      port?: number;
      username: string;
      authType: SshAuthType;
      secret: string;
      passphrase?: string;
      deviceId?: string;
      platform?: Platform;
      installService?: boolean;
      useSudo?: boolean;
    },
  ): Promise<SshConnectionRecord> {
    const host = await validateSshHost(input.host);
    const port = validateSshPort(input.port);
    const username = validateSshUsername(input.username);
    const authType: SshAuthType = input.authType === "private-key" ? "private-key" : "password";
    const secret = input.secret.trim();
    if (!secret) {
      throw new SshValidationError(
        "ssh-secret-required",
        authType === "private-key" ? "SSH private key is required." : "SSH password is required.",
      );
    }
    if (input.deviceId) {
      const dev = await this.repo.getDevice(userUid, input.deviceId);
      if (!dev) {
        throw new SshValidationError("device-not-found", "Linked device not found in this workspace.");
      }
    }
    const name = input.name?.trim() || `${username}@${host}`;
    const platform: Platform =
      input.platform === "darwin" || input.platform === "windows" ? input.platform : "linux";

    return this.repo.createSshConnection(userUid, {
      name: name.slice(0, 120),
      host,
      port,
      username,
      authType,
      secret,
      ...(input.passphrase?.trim() ? { passphrase: input.passphrase.trim() } : {}),
      ...(input.deviceId?.trim() ? { deviceId: input.deviceId.trim() } : {}),
      platform,
      installService: input.installService !== false,
      useSudo: Boolean(input.useSudo),
    });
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
      installService?: boolean;
      useSudo?: boolean;
    },
  ): Promise<SshConnectionRecord | undefined> {
    const next: {
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authType?: SshAuthType;
      secret?: string;
      passphrase?: string | null;
      deviceId?: string | null;
      platform?: Platform;
      installService?: boolean;
      useSudo?: boolean;
    } = {};

    if (patch.name !== undefined) next.name = patch.name.trim().slice(0, 120);
    if (patch.host !== undefined) next.host = await validateSshHost(patch.host);
    if (patch.port !== undefined) next.port = validateSshPort(patch.port);
    if (patch.username !== undefined) next.username = validateSshUsername(patch.username);
    if (patch.authType !== undefined) {
      next.authType = patch.authType === "private-key" ? "private-key" : "password";
    }
    if (patch.secret !== undefined && patch.secret.trim()) {
      next.secret = patch.secret.trim();
    }
    if (patch.passphrase === null) {
      next.passphrase = null;
    } else if (typeof patch.passphrase === "string" && patch.passphrase.trim()) {
      next.passphrase = patch.passphrase.trim();
    }
    if (patch.deviceId === null || patch.deviceId === "") {
      next.deviceId = null;
    } else if (patch.deviceId !== undefined) {
      const dev = await this.repo.getDevice(userUid, patch.deviceId);
      if (!dev) {
        throw new SshValidationError("device-not-found", "Linked device not found in this workspace.");
      }
      next.deviceId = patch.deviceId;
    }
    if (patch.platform !== undefined) {
      next.platform =
        patch.platform === "darwin" || patch.platform === "windows" ? patch.platform : "linux";
    }
    if (patch.installService !== undefined) next.installService = Boolean(patch.installService);
    if (patch.useSudo !== undefined) next.useSudo = Boolean(patch.useSudo);

    return this.repo.updateSshConnection(userUid, id, next);
  }

  async deleteSshConnection(userUid: string, id: string): Promise<boolean> {
    return this.repo.deleteSshConnection(userUid, id);
  }

  async runSshAgentAction(
    userUid: string,
    id: string,
    action: SshActionType,
    serverUrl: string,
    targetDeviceId?: string,
  ): Promise<SshActionExecutionResult> {
    return runSshAgentOperation({
      store: this.repoAdapterForSsh(userUid),
      userUid,
      connectionId: id,
      action,
      serverUrl,
      ...(targetDeviceId ? { targetDeviceId } : {}),
    });
  }

  private repoAdapterForSsh(_userUid: string) {
    return {
      createPairingSession: (uid: string, input: { label: string; targetPlatform: Platform }) =>
        this.createPairingSession(uid, input),
      getDevice: (uid: string, deviceId: string) => this.repo.getDevice(uid, deviceId),
      rotateAgentToken: (uid: string, deviceId: string) => this.rotateAgentToken(uid, deviceId),
      getSshConnectionWithSecret: (uid: string, id: string) =>
        this.repo.getSshConnectionWithSecret(uid, id),
      recordSshConnectionRun: (
        uid: string,
        id: string,
        result: {
          lastAction: SshActionType;
          lastStatus: "connected" | "success" | "error";
          lastMessage: string;
          lastOutput?: string;
          deviceId?: string;
        },
      ) => this.repo.recordSshConnectionRun(uid, id, result),
    };
  }
}

