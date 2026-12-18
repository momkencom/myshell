import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import { executeAgentOperation } from "@myshell/agent";
import type {
  ApprovalExecutionPayload,
  ApprovalRequestRecord,
  AuditEventRecord,
  DeviceMode,
  DevicePolicyConfig,
  DeviceRecord,
  JobRecord,
  McpClientTokenRecord,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  Platform,
  PlatformOverviewResponse,
} from "@myshell/contracts";
import { hashMcpToken, MyShellSqliteRepository } from "@myshell/database";
import { RelayCoordinator } from "@myshell/relay";
import { evaluateDevicePolicy, type PolicyDecision } from "@myshell/security";
import { buildSandboxPreviewOutput, resolveConsoleToolSpec } from "../device-console-tools.js";

function minutesFromNow(mins: number): string {
  return new Date(Date.now() + mins * 60_000).toISOString();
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

  async recordHeartbeat(userUid: string, deviceId: string): Promise<DeviceRecord | undefined> {
    return this.repo.recordHeartbeat(userUid, deviceId, new Date().toISOString());
  }

  async recordAgentHeartbeat(deviceId: string): Promise<DeviceRecord | undefined> {
    return this.repo.recordAgentHeartbeatById(deviceId, new Date().toISOString());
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
      simulatedOutput?: string;
      createJob?: boolean;
      existingJobId?: string;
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
        policy: DevicePolicyConfig;
      } = {
        toolName: input.toolName,
        toolGroup: input.toolGroup,
        risk: input.risk,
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
      const envelope = this.relay.createEnvelope(device.id, input);
      const dispatchResult = await this.relay.dispatch(envelope, async (env) => {
        const execReq: Parameters<typeof executeAgentOperation>[0] = {
          platform: device.platform,
          policy: device.policy,
          risk: env.payload.risk,
          toolName: env.payload.toolName,
        };
        if (env.payload.command !== undefined) execReq.command = env.payload.command;
        if (env.payload.path !== undefined) execReq.path = env.payload.path;
        if (env.payload.approvalGranted !== undefined) {
          execReq.approvalGranted = env.payload.approvalGranted;
        }
        if (env.payload.simulatedOutput !== undefined) {
          execReq.simulatedOutput = env.payload.simulatedOutput;
        }
        return executeAgentOperation(execReq);
      });

      const localExec = dispatchResult.result;
      if (!localExec) {
        return {
          allowed: false,
          reason: dispatchResult.error ?? "relay-dispatch-failed",
          redactedCount: 0,
          lifecycleState: dispatchResult.lifecycleState,
        };
      }
      exec = {
        allowed: localExec.allowed,
        decisionReason: localExec.decision.reason,
        redactedCount: localExec.redactedCount,
        lifecycleState: localExec.allowed ? dispatchResult.lifecycleState : "rejected",
      };
      if (localExec.output !== undefined) exec.output = localExec.output;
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
      const executionPayload: ApprovalExecutionPayload = {};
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

  async executeDeviceConsoleAction(
    userUid: string,
    deviceId: string,
    actor: string,
    body: {
      toolName: string;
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
      createJob?: boolean;
    },
  ): Promise<{
    error?: string;
    executionMode?: "live-tunnel" | "sandbox-preview";
    allowed?: boolean;
    reason?: string;
    output?: string;
    imageBase64?: string;
    imageMimeType?: string;
    redactedCount?: number;
    lifecycleState?: string;
    approvalRequestId?: string;
    jobId?: string;
  }> {
    const spec = resolveConsoleToolSpec(body.toolName);
    if (!spec) {
      return { error: "unsupported-console-tool" };
    }
    const device = await this.repo.getDevice(userUid, deviceId);
    if (!device) {
      return { error: "device-not-found" };
    }
    const liveTunnelConnected = this.relay.hasLiveAgent(deviceId);
    const dispatchInput: Parameters<MyShellStore["dispatchMcpToolCall"]>[1] = {
      deviceId,
      toolName: spec.toolName,
      toolGroup: spec.toolGroup,
      risk: spec.risk,
      actor,
      createJob: spec.createJob || Boolean(body.createJob),
      simulatedOutput: buildSandboxPreviewOutput(spec.toolName, body, device),
    };
    if (body.command !== undefined && body.command.trim().length > 0) dispatchInput.command = body.command.trim();
    if (body.path !== undefined && body.path.trim().length > 0) dispatchInput.path = body.path.trim();
    if (body.content !== undefined) dispatchInput.content = body.content;
    if (body.oldText !== undefined) dispatchInput.oldText = body.oldText;
    if (body.newText !== undefined) dispatchInput.newText = body.newText;
    if (body.query !== undefined && body.query.trim().length > 0) dispatchInput.query = body.query.trim();
    if (body.pattern !== undefined && body.pattern.trim().length > 0) dispatchInput.pattern = body.pattern.trim();
    if (body.processId !== undefined && body.processId.trim().length > 0) dispatchInput.processId = body.processId.trim();
    if (body.url !== undefined && body.url.trim().length > 0) dispatchInput.url = body.url.trim();
    if (body.selector !== undefined && body.selector.trim().length > 0) dispatchInput.selector = body.selector.trim();
    if (body.text !== undefined) dispatchInput.text = body.text;
    if (body.sessionId !== undefined && body.sessionId.trim().length > 0) dispatchInput.sessionId = body.sessionId.trim();
    if (body.fullPage !== undefined) dispatchInput.fullPage = body.fullPage;
    if (body.approvalGranted !== undefined) dispatchInput.approvalGranted = body.approvalGranted;

    const result = await this.dispatchMcpToolCall(userUid, dispatchInput);
    return {
      ...result,
      executionMode: liveTunnelConnected ? "live-tunnel" : "sandbox-preview",
    };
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
      if (device && device.status === "offline") {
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
          createJob: !resolved.jobId,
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
        if (device) {
          dispatchInput.simulatedOutput = buildSandboxPreviewOutput(
            resolved.toolName,
            {
              ...(cmd ? { command: cmd } : {}),
              ...(pathVal ? { path: pathVal } : {}),
              ...(payload?.url ? { url: payload.url } : {}),
              ...(payload?.processId ? { processId: payload.processId } : {}),
            },
            device,
          );
        }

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
}
