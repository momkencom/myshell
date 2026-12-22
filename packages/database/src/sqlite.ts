import crypto from "node:crypto";
import { and, count, desc, eq, gt, gte, like, lt, ne, or, sql } from "drizzle-orm";
import type {
  AppAccountAuthMethod,
  AppAccountRecord,
  AppAccountStatus,
  AppExecutionLogRecord,
  AppExecutionSource,
  AppExecutionStatus,
  AppInstallationRecord,
  AppWebhookTriggerRecord,
  ApprovalExecutionPayload,
  ApprovalRequestRecord,
  ApprovalStatus,
  AuditDecision,
  AuditEventRecord,
  DeviceMetricsRecord,
  DeviceMode,
  DevicePolicyConfig,
  DeviceRecord,
  DeviceStatus,
  EnvScope,
  EnvSyncDirection,
  EnvSyncStatus,
  EnvVariableRecord,
  JobRecord,
  JobStatus,
  LifecycleState,
  McpClientTokenRecord,
  McpGatewayAuthMode,
  McpGatewayDefaultDecision,
  McpGatewayDiscoveredTool,
  McpGatewayLogRecord,
  McpGatewayLogStatus,
  McpGatewayPolicyDecision,
  McpGatewayRecord,
  McpGatewayServerBindingRecord,
  McpGatewayUpstreamType,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  PairingStatus,
  Platform,
  SecretScope,
  SecretVaultRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceConnectionStatus,
  ServiceTransport,
  SshActionType,
  SshAuthType,
  SshConnectionRecord,
  SshConnectionStatus,
} from "@myshell/contracts";
import { db } from "./connection.js";
import {
  appAccounts,
  appExecutionLogs,
  appInstallations,
  appWebhookTriggers,
  approvalRequests,
  auditEvents,
  deviceCredentials,
  devices,
  envVariables,
  jobs,
  mcpGatewayLogs,
  mcpGateways,
  mcpGatewayServers,
  mcpTokens,
  mcpToolGroups,
  oauthClients,
  oauthCodes,
  pairingSessions,
  serviceConnections,
  sshConnections,
  vaultSecrets,
} from "./schema.js";
import { decryptSecretValue, encryptSecretValue } from "./vault-crypto.js";
import { getOrCreateUser } from "./users.js";

function mapDeviceRow(row: typeof devices.$inferSelect): DeviceRecord {
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    platform: row.platform as Platform,
    status: row.status as DeviceStatus,
    agentVersion: row.agentVersion,
    region: row.region,
    lastHeartbeatAt: row.lastHeartbeatAt,
    enrolledAt: row.enrolledAt,
    activeSessionsCount: row.activeSessionsCount,
    ...(row.metricsJson ? { metrics: row.metricsJson } : {}),
    policy: {
      mode: row.policyMode as DeviceMode,
      shellEnabled: row.shellEnabled,
      allowedPaths: row.allowedPaths,
      blockedCommands: row.blockedCommands,
      requireApprovalFor: row.requireApprovalFor,
    },
  };
}

function mapPairingRow(row: typeof pairingSessions.$inferSelect): PairingSessionRecord {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    targetPlatform: row.targetPlatform as Platform,
    defaultMode: "read-only",
    shellEnabled: false,
    status: row.status as PairingStatus,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

function mapAuditRow(row: typeof auditEvents.$inferSelect): AuditEventRecord {
  const event: AuditEventRecord = {
    id: row.id,
    timestamp: row.timestamp,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolGroup: row.toolGroup,
    action: row.action,
    risk: row.risk as OperationRisk,
    decision: row.decision as AuditDecision,
    reason: row.reason,
    actor: row.actor,
    lifecycleState: row.lifecycleState as LifecycleState,
  };
  if (row.command !== null) event.command = row.command;
  if (row.path !== null) event.path = row.path;
  return event;
}

function mapApprovalRow(row: typeof approvalRequests.$inferSelect): ApprovalRequestRecord {
  const rec: ApprovalRequestRecord = {
    id: row.id,
    createdAt: row.createdAt,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    requestedBy: row.requestedBy,
    status: row.status as ApprovalStatus,
    reason: row.reason,
  };
  if (row.resolvedAt !== null) rec.resolvedAt = row.resolvedAt;
  if (row.command !== null) rec.command = row.command;
  if (row.path !== null) rec.path = row.path;
  if (row.jobId !== null) rec.jobId = row.jobId;
  if (row.payloadJson !== null) rec.payload = row.payloadJson as ApprovalExecutionPayload;
  return rec;
}

function mapTokenRow(row: typeof mcpTokens.$inferSelect): McpClientTokenRecord {
  const rec: McpClientTokenRecord = {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    createdAt: row.createdAt,
    status: row.status as "active" | "revoked",
  };
  if (row.lastUsedAt !== null) rec.lastUsedAt = row.lastUsedAt;
  if (row.revokedAt !== null) rec.revokedAt = row.revokedAt;
  return rec;
}

function mapJobRow(row: typeof jobs.$inferSelect): JobRecord {
  const rec: JobRecord = {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    status: row.status as JobStatus,
    actor: row.actor,
    summary: row.summary,
  };
  if (row.output !== null) rec.output = row.output;
  return rec;
}

function mapToolGroupRow(row: typeof mcpToolGroups.$inferSelect): McpToolGroupRecord {
  return {
    id: row.groupId,
    name: row.name,
    status: row.status as McpGroupStatus,
    risk: row.risk as OperationRisk,
    toolsCount: row.toolsCount,
    requiresApproval: row.requiresApproval,
  };
}

export function hashMcpToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function throwDbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error("Database query failed. Please try again later.", { cause: error });
}

export class MyShellSqliteRepository {
  async ensureUserWorkspace(uid: string, email: string, displayName?: string | null): Promise<void> {
    await getOrCreateUser(uid, email, displayName);
  }

  async listDevices(
    userUid: string,
    filters?: { platform?: string; mode?: string; status?: string; q?: string },
  ): Promise<DeviceRecord[]> {
    try {
      const conditions = [eq(devices.userUid, userUid)];
      if (filters?.platform && filters.platform !== "all") {
        conditions.push(eq(devices.platform, filters.platform));
      }
      if (filters?.mode && filters.mode !== "all") {
        conditions.push(eq(devices.policyMode, filters.mode));
      }
      if (filters?.status && filters.status !== "all") {
        conditions.push(eq(devices.status, filters.status));
      }
      if (filters?.q && filters.q.trim().length > 0) {
        const pattern = `%${filters.q.trim()}%`;
        const searchCond = or(
          like(devices.name, pattern),
          like(devices.hostname, pattern),
          like(devices.id, pattern),
          like(devices.region, pattern),
        );
        if (searchCond) conditions.push(searchCond);
      }

      const rows = await db
        .select()
        .from(devices)
        .where(and(...conditions))
        .orderBy(desc(devices.enrolledAt));
      return rows.map(mapDeviceRow);
    } catch (error) {
      throwDbError("listDevices failed", error);
    }
  }

  async getDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(devices)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .limit(1);
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getDevice failed", error);
    }
  }

  async insertDevice(userUid: string, device: DeviceRecord): Promise<void> {
    try {
      await db.insert(devices).values({
        id: device.id,
        userUid,
        name: device.name,
        hostname: device.hostname,
        platform: device.platform,
        status: device.status,
        agentVersion: device.agentVersion,
        region: device.region,
        lastHeartbeatAt: device.lastHeartbeatAt,
        enrolledAt: device.enrolledAt,
        activeSessionsCount: device.activeSessionsCount,
        policyMode: device.policy.mode,
        shellEnabled: device.policy.shellEnabled,
        allowedPaths: device.policy.allowedPaths,
        blockedCommands: device.policy.blockedCommands,
        requireApprovalFor: device.policy.requireApprovalFor,
      });
    } catch (error) {
      throwDbError("insertDevice failed", error);
    }
  }

  async updateDevicePolicy(
    userUid: string,
    id: string,
    policy: DevicePolicyConfig,
  ): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .update(devices)
        .set({
          policyMode: policy.mode,
          shellEnabled: policy.shellEnabled,
          allowedPaths: policy.allowedPaths,
          blockedCommands: policy.blockedCommands,
          requireApprovalFor: policy.requireApprovalFor,
        })
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateDevicePolicy failed", error);
    }
  }

  async revokeDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .update(devices)
        .set({
          status: "revoked",
          activeSessionsCount: 0,
          policyMode: "read-only",
          shellEnabled: false,
        })
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("revokeDevice failed", error);
    }
  }

  async recordHeartbeat(
    userUid: string,
    id: string,
    nowIso: string,
    metrics?: DeviceMetricsRecord,
  ): Promise<DeviceRecord | undefined> {
    try {
      const existing = await this.getDevice(userUid, id);
      if (!existing || existing.status === "revoked") return undefined;

      const patch: Partial<typeof devices.$inferInsert> = {
        status: "online",
        lastHeartbeatAt: nowIso,
      };
      if (metrics) {
        patch.metricsJson = metrics;
        patch.metricsUpdatedAt = metrics.collectedAt || nowIso;
      }

      const rows = await db
        .update(devices)
        .set(patch)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id), ne(devices.status, "revoked")))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("recordHeartbeat failed", error);
    }
  }

  async markStaleDevicesOffline(cutoffIso: string): Promise<string[]> {
    try {
      const rows = await db
        .update(devices)
        .set({ status: "offline" })
        .where(and(
          eq(devices.status, "online"),
          lt(devices.lastHeartbeatAt, cutoffIso),
        ))
        .returning({ id: devices.id });
      return rows.map((row) => row.id);
    } catch (error) {
      throwDbError("markStaleDevicesOffline failed", error);
    }
  }

  async recordAgentHeartbeatById(
    id: string,
    nowIso: string,
    metrics?: DeviceMetricsRecord,
  ): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(devices)
        .where(eq(devices.id, id))
        .limit(1);
      const existing = rows[0];
      if (!existing || existing.status === "revoked") return undefined;

      const patch: Partial<typeof devices.$inferInsert> = {
        status: "online",
        lastHeartbeatAt: nowIso,
      };
      if (metrics) {
        patch.metricsJson = metrics;
        patch.metricsUpdatedAt = metrics.collectedAt || nowIso;
      }

      const updated = await db
        .update(devices)
        .set(patch)
        .where(and(eq(devices.id, id), ne(devices.status, "revoked")))
        .returning();
      return updated[0] ? mapDeviceRow(updated[0]) : undefined;
    } catch (error) {
      throwDbError("recordAgentHeartbeatById failed", error);
    }
  }

  async getDeviceOwnerUid(id: string): Promise<string | undefined> {
    try {
      const rows = await db
        .select({ userUid: devices.userUid })
        .from(devices)
        .where(eq(devices.id, id))
        .limit(1);
      return rows[0]?.userUid;
    } catch (error) {
      throwDbError("getDeviceOwnerUid failed", error);
    }
  }

  async deleteDevice(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(devices)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning({ id: devices.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteDevice failed", error);
    }
  }

  async listPairingSessions(userUid: string): Promise<PairingSessionRecord[]> {
    try {
      const rows = await db
        .select()
        .from(pairingSessions)
        .where(eq(pairingSessions.userUid, userUid))
        .orderBy(desc(pairingSessions.createdAt));
      return rows.map(mapPairingRow);
    } catch (error) {
      throwDbError("listPairingSessions failed", error);
    }
  }

  async getPairingByCode(
    code: string,
  ): Promise<{ session: PairingSessionRecord; userUid: string } | undefined> {
    try {
      const rows = await db
        .select()
        .from(pairingSessions)
        .where(sql`UPPER(${pairingSessions.code}) = UPPER(${code})`)
        .limit(1);
      const row = rows[0];
      return row ? { session: mapPairingRow(row), userUid: row.userUid } : undefined;
    } catch (error) {
      throwDbError("getPairingByCode failed", error);
    }
  }

  async insertPairingSession(userUid: string, session: PairingSessionRecord): Promise<void> {
    try {
      await db.insert(pairingSessions).values({
        id: session.id,
        userUid,
        code: session.code,
        label: session.label,
        targetPlatform: session.targetPlatform,
        defaultMode: session.defaultMode,
        shellEnabled: session.shellEnabled,
        status: session.status,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
      });
    } catch (error) {
      throwDbError("insertPairingSession failed", error);
    }
  }

  async updatePairingStatus(userUid: string, id: string, status: PairingStatus): Promise<void> {
    try {
      await db
        .update(pairingSessions)
        .set({ status })
        .where(and(eq(pairingSessions.userUid, userUid), eq(pairingSessions.id, id)));
    } catch (error) {
      throwDbError("updatePairingStatus failed", error);
    }
  }

  async consumePairingSession(userUid: string, id: string, nowIso: string): Promise<boolean> {
    try {
      const rows = await db
        .update(pairingSessions)
        .set({ status: "consumed" })
        .where(and(
          eq(pairingSessions.userUid, userUid),
          eq(pairingSessions.id, id),
          eq(pairingSessions.status, "pending"),
          gt(pairingSessions.expiresAt, nowIso),
        ))
        .returning({ id: pairingSessions.id });
      return rows.length === 1;
    } catch (error) {
      throwDbError("consumePairingSession failed", error);
    }
  }

  async deletePairingSession(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(pairingSessions)
        .where(and(eq(pairingSessions.userUid, userUid), eq(pairingSessions.id, id)))
        .returning({ id: pairingSessions.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deletePairingSession failed", error);
    }
  }

  async listAuditEvents(
    userUid: string,
    filters?: { deviceId?: string; decision?: string; risk?: string; limit?: number },
  ): Promise<AuditEventRecord[]> {
    try {
      const conditions = [eq(auditEvents.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(auditEvents.deviceId, filters.deviceId));
      }
      if (filters?.decision && filters.decision !== "all") {
        conditions.push(eq(auditEvents.decision, filters.decision));
      }
      if (filters?.risk && filters.risk !== "all") {
        conditions.push(eq(auditEvents.risk, filters.risk));
      }

      const query = db
        .select()
        .from(auditEvents)
        .where(and(...conditions))
        .orderBy(desc(auditEvents.timestamp));

      const rows =
        filters?.limit !== undefined ? await query.limit(filters.limit) : await query;
      return rows.map(mapAuditRow);
    } catch (error) {
      throwDbError("listAuditEvents failed", error);
    }
  }

  async insertAuditEvent(userUid: string, event: AuditEventRecord): Promise<void> {
    try {
      await db.insert(auditEvents).values({
        id: event.id,
        userUid,
        timestamp: event.timestamp,
        deviceId: event.deviceId,
        deviceName: event.deviceName,
        toolGroup: event.toolGroup,
        action: event.action,
        risk: event.risk,
        command: event.command ?? null,
        path: event.path ?? null,
        decision: event.decision,
        reason: event.reason,
        actor: event.actor,
        lifecycleState: event.lifecycleState,
      });
    } catch (error) {
      throwDbError("insertAuditEvent failed", error);
    }
  }

  async countAuditEvents(userUid: string): Promise<number> {
    try {
      const rows = await db
        .select({ value: count() })
        .from(auditEvents)
        .where(eq(auditEvents.userUid, userUid));
      return rows[0]?.value ?? 0;
    } catch (error) {
      throwDbError("countAuditEvents failed", error);
    }
  }

  async listApprovalRequests(userUid: string, status?: string): Promise<ApprovalRequestRecord[]> {
    try {
      const conditions = [eq(approvalRequests.userUid, userUid)];
      if (status && status !== "all") {
        conditions.push(eq(approvalRequests.status, status));
      }
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(...conditions))
        .orderBy(desc(approvalRequests.createdAt));
      return rows.map(mapApprovalRow);
    } catch (error) {
      throwDbError("listApprovalRequests failed", error);
    }
  }

  async getApprovalRequest(
    userUid: string,
    id: string,
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(eq(approvalRequests.userUid, userUid), eq(approvalRequests.id, id)))
        .limit(1);
      return rows[0] ? mapApprovalRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getApprovalRequest failed", error);
    }
  }

  async insertApprovalRequest(userUid: string, req: ApprovalRequestRecord): Promise<void> {
    try {
      await db.insert(approvalRequests).values({
        id: req.id,
        userUid,
        createdAt: req.createdAt,
        resolvedAt: req.resolvedAt ?? null,
        deviceId: req.deviceId,
        deviceName: req.deviceName,
        toolName: req.toolName,
        risk: req.risk,
        command: req.command ?? null,
        path: req.path ?? null,
        jobId: req.jobId ?? null,
        payloadJson: (req.payload as Record<string, unknown> | undefined) ?? null,
        requestedBy: req.requestedBy,
        status: req.status,
        reason: req.reason,
      });
    } catch (error) {
      throwDbError("insertApprovalRequest failed", error);
    }
  }

  async getApprovalByJobId(
    userUid: string,
    jobId: string,
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(eq(approvalRequests.userUid, userUid), eq(approvalRequests.jobId, jobId)))
        .orderBy(desc(approvalRequests.createdAt))
        .limit(1);
      return rows[0] ? mapApprovalRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getApprovalByJobId failed", error);
    }
  }

  async resolveApprovalRequest(
    userUid: string,
    id: string,
    status: "approved" | "rejected",
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(approvalRequests)
        .set({ status, resolvedAt: now })
        .where(
          and(
            eq(approvalRequests.userUid, userUid),
            eq(approvalRequests.id, id),
            eq(approvalRequests.status, "pending"),
          ),
        )
        .returning();
      return rows[0] ? mapApprovalRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("resolveApprovalRequest failed", error);
    }
  }

  async listMcpTokens(userUid: string): Promise<McpClientTokenRecord[]> {
    try {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.userUid, userUid))
        .orderBy(desc(mcpTokens.createdAt));
      return rows.map(mapTokenRow);
    } catch (error) {
      throwDbError("listMcpTokens failed", error);
    }
  }

  async insertMcpToken(
    userUid: string,
    token: McpClientTokenRecord,
    tokenHash: string,
  ): Promise<void> {
    try {
      await db.insert(mcpTokens).values({
        id: token.id,
        userUid,
        name: token.name,
        prefix: token.prefix,
        tokenHash,
        scopes: token.scopes,
        createdAt: token.createdAt,
        lastUsedAt: token.lastUsedAt ?? null,
        revokedAt: token.revokedAt ?? null,
        status: token.status,
      });
    } catch (error) {
      throwDbError("insertMcpToken failed", error);
    }
  }

  async verifyMcpTokenHash(
    tokenHash: string,
  ): Promise<{ token: McpClientTokenRecord; userUid: string } | undefined> {
    try {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(and(eq(mcpTokens.tokenHash, tokenHash), eq(mcpTokens.status, "active")))
        .limit(1);
      const row = rows[0];
      if (!row) return undefined;

      const now = new Date().toISOString();
      await db
        .update(mcpTokens)
        .set({ lastUsedAt: now })
        .where(eq(mcpTokens.id, row.id));

      return {
        token: mapTokenRow({ ...row, lastUsedAt: now }),
        userUid: row.userUid,
      };
    } catch (error) {
      throwDbError("verifyMcpTokenHash failed", error);
    }
  }

  async revokeMcpToken(userUid: string, id: string): Promise<McpClientTokenRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(mcpTokens)
        .set({ status: "revoked", revokedAt: now })
        .where(and(eq(mcpTokens.userUid, userUid), eq(mcpTokens.id, id)))
        .returning();
      return rows[0] ? mapTokenRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("revokeMcpToken failed", error);
    }
  }

  async listJobs(
    userUid: string,
    filters?: { deviceId?: string; status?: string },
  ): Promise<JobRecord[]> {
    try {
      const conditions = [eq(jobs.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(jobs.deviceId, filters.deviceId));
      }
      if (filters?.status && filters.status !== "all") {
        conditions.push(eq(jobs.status, filters.status));
      }
      const rows = await db
        .select()
        .from(jobs)
        .where(and(...conditions))
        .orderBy(desc(jobs.createdAt));
      return rows.map(mapJobRow);
    } catch (error) {
      throwDbError("listJobs failed", error);
    }
  }

  async listFlushableQueuedJobsForDevice(userUid: string, deviceId: string): Promise<JobRecord[]> {
    try {
      const queuedRows = await db
        .select()
        .from(jobs)
        .where(and(eq(jobs.userUid, userUid), eq(jobs.deviceId, deviceId), eq(jobs.status, "queued")))
        .orderBy(jobs.createdAt);

      if (queuedRows.length === 0) return [];

      const pendingApprovals = await db
        .select({ jobId: approvalRequests.jobId })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.userUid, userUid),
            eq(approvalRequests.deviceId, deviceId),
            eq(approvalRequests.status, "pending"),
          ),
        );
      const blockedJobIds = new Set(
        pendingApprovals.map((row) => row.jobId).filter((id): id is string => Boolean(id)),
      );

      return queuedRows.filter((row) => !blockedJobIds.has(row.id)).map(mapJobRow);
    } catch (error) {
      throwDbError("listFlushableQueuedJobsForDevice failed", error);
    }
  }

  async getJob(userUid: string, id: string): Promise<JobRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(jobs)
        .where(and(eq(jobs.userUid, userUid), eq(jobs.id, id)))
        .limit(1);
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getJob failed", error);
    }
  }

  async insertJob(userUid: string, job: JobRecord): Promise<void> {
    try {
      await db.insert(jobs).values({
        id: job.id,
        userUid,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        deviceId: job.deviceId,
        deviceName: job.deviceName,
        toolName: job.toolName,
        risk: job.risk,
        status: job.status,
        actor: job.actor,
        summary: job.summary,
        output: job.output ?? null,
      });
    } catch (error) {
      throwDbError("insertJob failed", error);
    }
  }

  async updateJobStatus(
    userUid: string,
    id: string,
    status: JobStatus,
    output?: string,
  ): Promise<JobRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const setData: { status: string; updatedAt: string; output?: string } = {
        status,
        updatedAt: now,
      };
      if (output !== undefined) setData.output = output;

      const rows = await db
        .update(jobs)
        .set(setData)
        .where(and(eq(jobs.userUid, userUid), eq(jobs.id, id)))
        .returning();
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateJobStatus failed", error);
    }
  }

  async listToolGroups(userUid: string): Promise<McpToolGroupRecord[]> {
    try {
      const rows = await db
        .select()
        .from(mcpToolGroups)
        .where(eq(mcpToolGroups.userUid, userUid))
        .orderBy(mcpToolGroups.groupId);
      return rows.map(mapToolGroupRow);
    } catch (error) {
      throwDbError("listToolGroups failed", error);
    }
  }

  async getToolGroup(
    userUid: string,
    groupId: string,
  ): Promise<McpToolGroupRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(mcpToolGroups)
        .where(and(eq(mcpToolGroups.userUid, userUid), eq(mcpToolGroups.groupId, groupId)))
        .limit(1);
      return rows[0] ? mapToolGroupRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getToolGroup failed", error);
    }
  }

  async upsertToolGroup(userUid: string, group: McpToolGroupRecord): Promise<void> {
    try {
      const rowId = `${userUid}:${group.id}`;
      await db
        .insert(mcpToolGroups)
        .values({
          id: rowId,
          userUid,
          groupId: group.id,
          name: group.name,
          status: group.status,
          risk: group.risk,
          toolsCount: group.toolsCount,
          requiresApproval: group.requiresApproval,
        })
        .onConflictDoUpdate({
          target: mcpToolGroups.id,
          set: {
            status: group.status,
            requiresApproval: group.requiresApproval,
          },
        });
    } catch (error) {
      throwDbError("upsertToolGroup failed", error);
    }
  }

  async updateToolGroupStatus(
    userUid: string,
    groupId: string,
    patch: { status?: McpGroupStatus; requiresApproval?: boolean },
  ): Promise<McpToolGroupRecord | undefined> {
    try {
      const existing = await this.getToolGroup(userUid, groupId);
      if (!existing) return undefined;

      const rows = await db
        .update(mcpToolGroups)
        .set({
          status: patch.status ?? existing.status,
          requiresApproval: patch.requiresApproval ?? existing.requiresApproval,
        })
        .where(and(eq(mcpToolGroups.userUid, userUid), eq(mcpToolGroups.groupId, groupId)))
        .returning();
      return rows[0] ? mapToolGroupRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateToolGroupStatus failed", error);
    }
  }

  async saveDeviceCredential(
    userUid: string,
    deviceId: string,
    tokenHash: string,
  ): Promise<void> {
    try {
      const now = new Date().toISOString();
      await db
        .insert(deviceCredentials)
        .values({ deviceId, userUid, tokenHash, createdAt: now })
        .onConflictDoUpdate({
          target: deviceCredentials.deviceId,
          set: { tokenHash, createdAt: now },
        });
    } catch (error) {
      throwDbError("saveDeviceCredential failed", error);
    }
  }

  async verifyDeviceCredentialHash(
    tokenHash: string,
  ): Promise<{ deviceId: string; userUid: string } | undefined> {
    try {
      const rows = await db
        .select({
          deviceId: deviceCredentials.deviceId,
          userUid: deviceCredentials.userUid,
          status: devices.status,
        })
        .from(deviceCredentials)
        .innerJoin(devices, eq(deviceCredentials.deviceId, devices.id))
        .where(eq(deviceCredentials.tokenHash, tokenHash))
        .limit(1);
      const row = rows[0];
      if (!row || row.status === "revoked") return undefined;
      return { deviceId: row.deviceId, userUid: row.userUid };
    } catch (error) {
      throwDbError("verifyDeviceCredentialHash failed", error);
    }
  }

  async getDeviceCredentialHash(deviceId: string): Promise<string | undefined> {
    try {
      const rows = await db
        .select({
          tokenHash: deviceCredentials.tokenHash,
          status: devices.status,
        })
        .from(deviceCredentials)
        .innerJoin(devices, eq(deviceCredentials.deviceId, devices.id))
        .where(eq(deviceCredentials.deviceId, deviceId))
        .limit(1);
      const row = rows[0];
      if (!row || row.status === "revoked") return undefined;
      return row.tokenHash;
    } catch (error) {
      throwDbError("getDeviceCredentialHash failed", error);
    }
  }

  async registerOAuthClient(input: {
    clientId: string;
    clientName: string;
    redirectUris: string[];
  }): Promise<void> {
    try {
      await db.insert(oauthClients).values({
        clientId: input.clientId,
        clientName: input.clientName,
        redirectUris: input.redirectUris,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      throwDbError("registerOAuthClient failed", error);
    }
  }

  async getOAuthClient(
    clientId: string,
  ): Promise<{ clientId: string; clientName: string; redirectUris: string[] } | undefined> {
    try {
      const rows = await db
        .select()
        .from(oauthClients)
        .where(eq(oauthClients.clientId, clientId))
        .limit(1);
      const row = rows[0];
      return row
        ? { clientId: row.clientId, clientName: row.clientName, redirectUris: row.redirectUris }
        : undefined;
    } catch (error) {
      throwDbError("getOAuthClient failed", error);
    }
  }

  async saveOAuthCode(input: {
    code: string;
    clientId: string;
    userUid: string;
    redirectUri: string;
    scopes: string[];
    codeChallenge: string;
    expiresAt: string;
  }): Promise<void> {
    try {
      await db.insert(oauthCodes).values({
        ...input,
        used: false,
      });
    } catch (error) {
      throwDbError("saveOAuthCode failed", error);
    }
  }

  async consumeOAuthCode(code: string): Promise<
    | {
        code: string;
        clientId: string;
        userUid: string;
        redirectUri: string;
        scopes: string[];
        codeChallenge: string;
        expiresAt: string;
      }
    | undefined
  > {
    try {
      const rows = await db
        .update(oauthCodes)
        .set({ used: true })
        .where(and(eq(oauthCodes.code, code), eq(oauthCodes.used, false)))
        .returning();
      const row = rows[0];
      if (!row) return undefined;
      return {
        code: row.code,
        clientId: row.clientId,
        userUid: row.userUid,
        redirectUri: row.redirectUri,
        scopes: row.scopes,
        codeChallenge: row.codeChallenge,
        expiresAt: row.expiresAt,
      };
    } catch (error) {
      throwDbError("consumeOAuthCode failed", error);
    }
  }

  // --- Secrets Vault (Write-only in API responses) ---

  async listVaultSecrets(userUid: string): Promise<SecretVaultRecord[]> {
    try {
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(eq(vaultSecrets.userUid, userUid))
        .orderBy(desc(vaultSecrets.updatedAt));
      return rows.map((row) => {
        const rec: SecretVaultRecord = {
          id: row.id,
          name: row.name,
          description: row.description,
          scope: row.scope as SecretScope,
          version: row.version,
          maskedHint: row.maskedHint,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        };
        if (row.deviceId !== null) rec.deviceId = row.deviceId;
        if (row.serviceId !== null) rec.serviceId = row.serviceId;
        return rec;
      });
    } catch (error) {
      throwDbError("listVaultSecrets failed", error);
    }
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
    try {
      const now = new Date().toISOString();
      const id = `sec-${crypto.randomUUID().slice(0, 8)}`;
      const encrypted = encryptSecretValue(input.plaintextValue);
      await db.insert(vaultSecrets).values({
        id,
        userUid,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        scope: input.scope,
        deviceId: input.deviceId?.trim() || null,
        serviceId: input.serviceId?.trim() || null,
        version: 1,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        maskedHint: encrypted.maskedHint,
        createdAt: now,
        updatedAt: now,
      });
      const rec: SecretVaultRecord = {
        id,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        scope: input.scope,
        version: 1,
        maskedHint: encrypted.maskedHint,
        createdAt: now,
        updatedAt: now,
      };
      if (input.deviceId?.trim()) rec.deviceId = input.deviceId.trim();
      if (input.serviceId?.trim()) rec.serviceId = input.serviceId.trim();
      return rec;
    } catch (error) {
      throwDbError("createVaultSecret failed", error);
    }
  }

  async rotateVaultSecret(
    userUid: string,
    id: string,
    plaintextValue: string,
  ): Promise<SecretVaultRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .limit(1);
      const existing = rows[0];
      if (!existing) return undefined;

      const now = new Date().toISOString();
      const encrypted = encryptSecretValue(plaintextValue);
      const updatedRows = await db
        .update(vaultSecrets)
        .set({
          version: existing.version + 1,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedHint: encrypted.maskedHint,
          updatedAt: now,
        })
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .returning();
      const row = updatedRows[0];
      if (!row) return undefined;
      const rec: SecretVaultRecord = {
        id: row.id,
        name: row.name,
        description: row.description,
        scope: row.scope as SecretScope,
        version: row.version,
        maskedHint: row.maskedHint,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
      if (row.deviceId !== null) rec.deviceId = row.deviceId;
      if (row.serviceId !== null) rec.serviceId = row.serviceId;
      return rec;
    } catch (error) {
      throwDbError("rotateVaultSecret failed", error);
    }
  }

  async deleteVaultSecret(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .returning({ id: vaultSecrets.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteVaultSecret failed", error);
    }
  }

  async resolveVaultSecretPlaintext(userUid: string, id: string): Promise<string | undefined> {
    let row: typeof vaultSecrets.$inferSelect | undefined;
    try {
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .limit(1);
      row = rows[0];
    } catch (error) {
      throwDbError("resolveVaultSecretPlaintext failed", error);
    }
    if (!row) return undefined;
    try {
      return decryptSecretValue({
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.authTag,
      });
    } catch {
      throw new Error("vault-secret-decryption-failed");
    }
  }

  // --- Environment Variables (2-Way Sync & Scope Binding) ---

  private mapEnvRow(row: typeof envVariables.$inferSelect): EnvVariableRecord {
    const rec: EnvVariableRecord = {
      id: row.id,
      key: row.key,
      value: row.isSecret ? "••••••••" : row.value,
      isSecret: row.isSecret,
      scope: row.scope as EnvScope,
      syncDirection: row.syncDirection as EnvSyncDirection,
      syncStatus: row.syncStatus as EnvSyncStatus,
      updatedAt: row.updatedAt,
    };
    if (row.vaultSecretId !== null) rec.vaultSecretId = row.vaultSecretId;
    if (row.targetId !== null) rec.targetId = row.targetId;
    if (row.lastSyncedAt !== null) rec.lastSyncedAt = row.lastSyncedAt;
    return rec;
  }

  async listEnvVariables(
    userUid: string,
    filters?: { scope?: string; targetId?: string },
  ): Promise<EnvVariableRecord[]> {
    try {
      const conditions = [eq(envVariables.userUid, userUid)];
      if (filters?.scope && filters.scope !== "all") {
        conditions.push(eq(envVariables.scope, filters.scope));
      }
      if (filters?.targetId && filters.targetId !== "all") {
        conditions.push(eq(envVariables.targetId, filters.targetId));
      }
      const rows = await db
        .select()
        .from(envVariables)
        .where(and(...conditions))
        .orderBy(envVariables.key);
      return rows.map((row) => this.mapEnvRow(row));
    } catch (error) {
      throwDbError("listEnvVariables failed", error);
    }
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
      syncStatus?: EnvSyncStatus;
      lastSyncedAt?: string;
    },
  ): Promise<EnvVariableRecord> {
    try {
      const now = new Date().toISOString();
      const id = input.id ?? `env-${crypto.randomUUID().slice(0, 8)}`;
      const cleanKey = input.key.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
      let plaintextStorage = input.value ?? "";
      let ciphertext: string | null = null;
      let iv: string | null = null;
      let authTag: string | null = null;

      if (input.isSecret && plaintextStorage.length > 0 && plaintextStorage !== "••••••••") {
        const enc = encryptSecretValue(plaintextStorage);
        ciphertext = enc.ciphertext;
        iv = enc.iv;
        authTag = enc.authTag;
        plaintextStorage = "";
      }

      if (input.id) {
        const existingRows = await db
          .select()
          .from(envVariables)
          .where(and(eq(envVariables.userUid, userUid), eq(envVariables.id, input.id)))
          .limit(1);
        const existing = existingRows[0];
        if (existing) {
          const updateSet: Partial<typeof envVariables.$inferInsert> = {
            key: cleanKey,
            isSecret: input.isSecret,
            vaultSecretId: input.vaultSecretId?.trim() || null,
            scope: input.scope,
            targetId: input.targetId?.trim() || null,
            syncDirection: input.syncDirection,
            syncStatus: input.syncStatus ?? "pending-push",
            updatedAt: now,
          };
          if (input.lastSyncedAt !== undefined) updateSet.lastSyncedAt = input.lastSyncedAt;
          if (!input.isSecret) {
            updateSet.value = input.value ?? existing.value;
            updateSet.ciphertext = null;
            updateSet.iv = null;
            updateSet.authTag = null;
          } else if (ciphertext && iv && authTag) {
            updateSet.value = "";
            updateSet.ciphertext = ciphertext;
            updateSet.iv = iv;
            updateSet.authTag = authTag;
          }
          const updated = await db
            .update(envVariables)
            .set(updateSet)
            .where(and(eq(envVariables.userUid, userUid), eq(envVariables.id, input.id)))
            .returning();
          return this.mapEnvRow(updated[0]!);
        }
      }

      const inserted = await db
        .insert(envVariables)
        .values({
          id,
          userUid,
          key: cleanKey,
          value: plaintextStorage,
          ciphertext,
          iv,
          authTag,
          isSecret: input.isSecret,
          vaultSecretId: input.vaultSecretId?.trim() || null,
          scope: input.scope,
          targetId: input.targetId?.trim() || null,
          syncDirection: input.syncDirection,
          syncStatus: input.syncStatus ?? "pending-push",
          lastSyncedAt: input.lastSyncedAt ?? null,
          updatedAt: now,
        })
        .returning();
      return this.mapEnvRow(inserted[0]!);
    } catch (error) {
      throwDbError("upsertEnvVariable failed", error);
    }
  }

  async deleteEnvVariable(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(envVariables)
        .where(and(eq(envVariables.userUid, userUid), eq(envVariables.id, id)))
        .returning({ id: envVariables.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteEnvVariable failed", error);
    }
  }

  async resolveEnvMapForTarget(
    userUid: string,
    targetDeviceId: string,
  ): Promise<Array<{ id: string; key: string; value: string; scope: EnvScope; syncDirection: EnvSyncDirection }>> {
    try {
      const rows = await db
        .select()
        .from(envVariables)
        .where(eq(envVariables.userUid, userUid));
      const resolved: Array<{
        id: string;
        key: string;
        value: string;
        scope: EnvScope;
        syncDirection: EnvSyncDirection;
      }> = [];
      for (const row of rows) {
        if (row.targetId && row.targetId !== targetDeviceId && row.scope === "device") continue;
        if (row.syncDirection === "pull-only") continue;
        let resolvedVal = row.value;
        if (row.vaultSecretId) {
          const fromVault = await this.resolveVaultSecretPlaintext(userUid, row.vaultSecretId);
          if (fromVault === undefined) throw new Error("env-vault-secret-not-found");
          resolvedVal = fromVault;
        } else if (row.isSecret) {
          if (!row.ciphertext || !row.iv || !row.authTag) {
            throw new Error("env-secret-ciphertext-missing");
          }
          try {
            resolvedVal = decryptSecretValue({
              ciphertext: row.ciphertext,
              iv: row.iv,
              authTag: row.authTag,
            });
          } catch {
            throw new Error("env-secret-decryption-failed");
          }
        }
        resolved.push({
          id: row.id,
          key: row.key,
          value: resolvedVal,
          scope: row.scope as EnvScope,
          syncDirection: row.syncDirection as EnvSyncDirection,
        });
      }
      return resolved;
    } catch (error) {
      if (
        error instanceof Error &&
        /^(vault-secret-decryption-failed|env-vault-secret-not-found|env-secret-ciphertext-missing|env-secret-decryption-failed)$/.test(error.message)
      ) {
        throw error;
      }
      throwDbError("resolveEnvMapForTarget failed", error);
    }
  }

  async markEnvSynced(userUid: string, ids: string[], syncedAt: string): Promise<void> {
    if (ids.length === 0) return;
    try {
      for (const id of ids) {
        await db
          .update(envVariables)
          .set({ syncStatus: "synced", lastSyncedAt: syncedAt })
          .where(and(eq(envVariables.userUid, userUid), eq(envVariables.id, id)));
      }
    } catch (error) {
      throwDbError("markEnvSynced failed", error);
    }
  }

  // --- Apps Marketplace ---

  async listAppInstallations(userUid: string, deviceId?: string): Promise<AppInstallationRecord[]> {
    try {
      const cond = deviceId
        ? and(eq(appInstallations.userUid, userUid), eq(appInstallations.deviceId, deviceId))
        : eq(appInstallations.userUid, userUid);
      const rows = await db
        .select()
        .from(appInstallations)
        .where(cond)
        .orderBy(desc(appInstallations.installedAt));
      return rows.map((row) => ({
        id: row.id,
        appId: row.appId,
        deviceId: row.deviceId,
        installMode: (row.installMode as AppInstallationRecord["installMode"]) || "remote-mcp",
        enabled: row.enabled,
        status: (row.status as AppInstallationRecord["status"]) || "installed",
        exposeViaMcp: row.exposeViaMcp,
        defaultRisk: (row.defaultRisk as AppInstallationRecord["defaultRisk"]) || "write",
        ...(row.endpointUrl ? { endpointUrl: row.endpointUrl } : {}),
        localConfig: row.localConfigJson ?? null,
        authMode: row.authMode,
        ...(row.lastHealthAt ? { lastHealthAt: row.lastHealthAt } : {}),
        ...(row.lastHealthMessage ? { lastHealthMessage: row.lastHealthMessage } : {}),
        ...(row.lastError ? { lastError: row.lastError } : {}),
        installedAt: row.installedAt,
        updatedAt: row.updatedAt,
      }));
    } catch (error) {
      throwDbError("listAppInstallations failed", error);
    }
  }

  async installApp(
    userUid: string,
    appId: string,
    deviceId: string,
    options?: {
      installMode?: AppInstallationRecord["installMode"];
      endpointUrl?: string;
      localConfig?: AppInstallationRecord["localConfig"];
      exposeViaMcp?: boolean;
      defaultRisk?: AppInstallationRecord["defaultRisk"];
      authMode?: string;
      promptOverrides?: Record<string, string>;
    },
  ): Promise<AppInstallationRecord> {
    try {
      const now = new Date().toISOString();
      const id = `appinst-${crypto.randomUUID().slice(0, 12)}`;
      await db.insert(appInstallations).values({
        id,
        userUid,
        appId,
        deviceId,
        installMode: options?.installMode ?? "remote-mcp",
        enabled: true,
        status: "installed",
        exposeViaMcp: options?.exposeViaMcp ?? true,
        defaultRisk: options?.defaultRisk ?? "write",
        endpointUrl: options?.endpointUrl ?? null,
        localConfigJson: options?.localConfig ?? null,
        authMode: options?.authMode ?? "none",
        promptOverridesJson: options?.promptOverrides ? JSON.stringify(options.promptOverrides) : null,
        installedAt: now,
        updatedAt: now,
      }).onConflictDoNothing({
        target: [appInstallations.userUid, appInstallations.appId, appInstallations.deviceId],
      });
      const rows = await db
        .select()
        .from(appInstallations)
        .where(
          and(
            eq(appInstallations.userUid, userUid),
            eq(appInstallations.appId, appId),
            eq(appInstallations.deviceId, deviceId),
          ),
        )
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error("app-installation-not-created");
      return {
        id: row.id,
        appId: row.appId,
        deviceId: row.deviceId,
        installMode: (row.installMode as AppInstallationRecord["installMode"]) || "remote-mcp",
        enabled: row.enabled,
        status: (row.status as AppInstallationRecord["status"]) || "installed",
        exposeViaMcp: row.exposeViaMcp,
        defaultRisk: (row.defaultRisk as AppInstallationRecord["defaultRisk"]) || "write",
        ...(row.endpointUrl ? { endpointUrl: row.endpointUrl } : {}),
        localConfig: row.localConfigJson ?? null,
        authMode: row.authMode,
        installedAt: row.installedAt,
        updatedAt: row.updatedAt,
      };
    } catch (error) {
      throwDbError("installApp failed", error);
    }
  }

  async uninstallApp(userUid: string, appId: string, deviceId?: string): Promise<boolean> {
    try {
      const cond = deviceId
        ? and(
            eq(appInstallations.userUid, userUid),
            eq(appInstallations.appId, appId),
            eq(appInstallations.deviceId, deviceId),
          )
        : and(eq(appInstallations.userUid, userUid), eq(appInstallations.appId, appId));
      const rows = await db
        .delete(appInstallations)
        .where(cond)
        .returning({ id: appInstallations.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("uninstallApp failed", error);
    }
  }

  // --- First-Party App Connected Accounts (OAuth 2.0 & Direct Token) ---

  private mapAppAccountRow(row: typeof appAccounts.$inferSelect): AppAccountRecord {
    const allowedRisks: OperationRisk[] = Array.isArray(row.allowedRisksJson)
      ? (row.allowedRisksJson as OperationRisk[])
      : ["read", "write"];
    const requireApprovalFor: OperationRisk[] = Array.isArray(row.requireApprovalForJson)
      ? (row.requireApprovalForJson as OperationRisk[])
      : ["destructive", "privileged"];
    const hasRefreshToken = Boolean(row.refreshTokenCiphertext);
    const isExpiredByTime =
      row.expiresAt !== null && new Date(row.expiresAt).getTime() <= Date.now();
    const needsReconnect =
      row.status === "expired" ||
      row.status === "error" ||
      (isExpiredByTime && !hasRefreshToken);

    const rec: AppAccountRecord = {
      id: row.id,
      appId: row.appId,
      authMethod: row.authMethod as AppAccountAuthMethod,
      accountLabel: row.accountLabel,
      endpointUrl: row.endpointUrl,
      scopes: Array.isArray(row.scopesJson) ? row.scopesJson : [],
      hasToken: Boolean(row.accessTokenCiphertext),
      hasRefreshToken,
      mcpEnabled: Boolean(row.mcpEnabled),
      allowedRisks,
      requireApprovalFor,
      needsReconnect,
      status: row.status as AppAccountStatus,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.externalAccountId !== null) rec.externalAccountId = row.externalAccountId;
    if (row.installationId !== null) rec.installationId = row.installationId;
    if (Array.isArray(row.selectedReposJson) && row.selectedReposJson.length > 0) {
      rec.selectedRepos = row.selectedReposJson;
    }
    if (row.avatarUrl !== null) rec.avatarUrl = row.avatarUrl;
    if (row.tokenMasked !== null) rec.tokenMasked = row.tokenMasked;
    if (row.expiresAt !== null) rec.expiresAt = row.expiresAt;
    if (row.lastRefreshedAt !== null) rec.lastRefreshedAt = row.lastRefreshedAt;
    if (row.lastCheckedAt !== null) rec.lastCheckedAt = row.lastCheckedAt;
    if (row.lastStatusMessage !== null) rec.lastStatusMessage = row.lastStatusMessage;
    return rec;
  }

  async listAppAccounts(userUid: string, appId?: string): Promise<AppAccountRecord[]> {
    try {
      const conditions = [eq(appAccounts.userUid, userUid)];
      if (appId) conditions.push(eq(appAccounts.appId, appId));
      const rows = await db
        .select()
        .from(appAccounts)
        .where(and(...conditions))
        .orderBy(desc(appAccounts.updatedAt));
      return rows.map((row) => this.mapAppAccountRow(row));
    } catch (error) {
      throwDbError("listAppAccounts failed", error);
    }
  }

  async getAppAccount(userUid: string, id: string): Promise<AppAccountRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(appAccounts)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)))
        .limit(1);
      return rows[0] ? this.mapAppAccountRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getAppAccount failed", error);
    }
  }

  async upsertOAuthAppAccount(
    userUid: string,
    input: {
      appId: string;
      externalAccountId: string;
      installationId?: string;
      selectedRepos?: string[];
      accountLabel: string;
      avatarUrl?: string;
      endpointUrl: string;
      scopes: string[];
      accessToken: string;
      refreshToken?: string;
      expiresAt?: string;
    },
  ): Promise<AppAccountRecord> {
    try {
      const now = new Date().toISOString();
      const accessEnc = encryptSecretValue(input.accessToken);
      const refreshEnc = input.refreshToken ? encryptSecretValue(input.refreshToken) : undefined;

      const existingRows = await db
        .select()
        .from(appAccounts)
        .where(
          and(
            eq(appAccounts.userUid, userUid),
            eq(appAccounts.appId, input.appId),
            eq(appAccounts.externalAccountId, input.externalAccountId),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (existing) {
        await db
          .update(appAccounts)
          .set({
            accountLabel: input.accountLabel,
            avatarUrl: input.avatarUrl ?? existing.avatarUrl,
            installationId: input.installationId ?? existing.installationId,
            selectedReposJson: input.selectedRepos ?? existing.selectedReposJson,
            endpointUrl: input.endpointUrl,
            scopesJson: input.scopes,
            accessTokenCiphertext: accessEnc.ciphertext,
            accessTokenIv: accessEnc.iv,
            accessTokenAuthTag: accessEnc.authTag,
            ...(refreshEnc
              ? {
                  refreshTokenCiphertext: refreshEnc.ciphertext,
                  refreshTokenIv: refreshEnc.iv,
                  refreshTokenAuthTag: refreshEnc.authTag,
                }
              : {}),
            tokenMasked: accessEnc.maskedHint,
            expiresAt: input.expiresAt ?? null,
            lastRefreshedAt: now,
            status: "healthy",
            lastCheckedAt: now,
            lastStatusMessage: input.installationId
              ? "Authorized via GitHub App Installation"
              : "Authorized via OAuth 2.0",
            updatedAt: now,
          })
          .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, existing.id)));
        const updated = await this.getAppAccount(userUid, existing.id);
        if (!updated) throw new Error("app-account-update-failed");
        return updated;
      }

      const id = `appacc-${crypto.randomUUID().slice(0, 12)}`;
      await db.insert(appAccounts).values({
        id,
        userUid,
        appId: input.appId,
        authMethod: "oauth2",
        externalAccountId: input.externalAccountId,
        installationId: input.installationId ?? null,
        selectedReposJson: input.selectedRepos ?? null,
        accountLabel: input.accountLabel,
        avatarUrl: input.avatarUrl ?? null,
        endpointUrl: input.endpointUrl,
        scopesJson: input.scopes,
        accessTokenCiphertext: accessEnc.ciphertext,
        accessTokenIv: accessEnc.iv,
        accessTokenAuthTag: accessEnc.authTag,
        refreshTokenCiphertext: refreshEnc?.ciphertext ?? null,
        refreshTokenIv: refreshEnc?.iv ?? null,
        refreshTokenAuthTag: refreshEnc?.authTag ?? null,
        tokenMasked: accessEnc.maskedHint,
        expiresAt: input.expiresAt ?? null,
        lastRefreshedAt: now,
        mcpEnabled: true,
        allowedRisksJson: ["read"],
        requireApprovalForJson: ["write", "destructive", "privileged"],
        status: "healthy",
        lastCheckedAt: now,
        lastStatusMessage: input.installationId
          ? "Authorized via GitHub App Installation"
          : "Authorized via OAuth 2.0",
        createdAt: now,
        updatedAt: now,
      });
      const created = await this.getAppAccount(userUid, id);
      if (!created) throw new Error("app-account-create-failed");
      return created;
    } catch (error) {
      throwDbError("upsertOAuthAppAccount failed", error);
    }
  }

  async createTokenAppAccount(
    userUid: string,
    input: {
      appId: string;
      accountLabel: string;
      endpointUrl: string;
      token: string;
    },
  ): Promise<AppAccountRecord> {
    try {
      const now = new Date().toISOString();
      const id = `appacc-${crypto.randomUUID().slice(0, 12)}`;
      const trimmed = input.token.trim();
      const enc = trimmed ? encryptSecretValue(trimmed) : undefined;
      await db.insert(appAccounts).values({
        id,
        userUid,
        appId: input.appId,
        authMethod: "token",
        externalAccountId: null,
        accountLabel: input.accountLabel.trim(),
        avatarUrl: null,
        endpointUrl: input.endpointUrl.trim(),
        scopesJson: [],
        accessTokenCiphertext: enc?.ciphertext ?? null,
        accessTokenIv: enc?.iv ?? null,
        accessTokenAuthTag: enc?.authTag ?? null,
        refreshTokenCiphertext: null,
        refreshTokenIv: null,
        refreshTokenAuthTag: null,
        tokenMasked: enc?.maskedHint ?? null,
        expiresAt: null,
        lastRefreshedAt: null,
        mcpEnabled: true,
        allowedRisksJson: ["read", "write"],
        requireApprovalForJson: ["destructive", "privileged"],
        status: "unknown",
        lastCheckedAt: null,
        lastStatusMessage: "Connected with token",
        createdAt: now,
        updatedAt: now,
      });
      const created = await this.getAppAccount(userUid, id);
      if (!created) throw new Error("app-account-create-failed");
      return created;
    } catch (error) {
      throwDbError("createTokenAppAccount failed", error);
    }
  }

  async resolveAppAccountToken(userUid: string, id: string): Promise<string | undefined> {
    try {
      const rows = await db
        .select()
        .from(appAccounts)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)))
        .limit(1);
      const row = rows[0];
      if (!row?.accessTokenCiphertext || !row.accessTokenIv || !row.accessTokenAuthTag) {
        return undefined;
      }
      return decryptSecretValue({
        ciphertext: row.accessTokenCiphertext,
        iv: row.accessTokenIv,
        authTag: row.accessTokenAuthTag,
      });
    } catch (error) {
      throwDbError("resolveAppAccountToken failed", error);
    }
  }

  async updateAppAccountStatus(
    userUid: string,
    id: string,
    status: AppAccountStatus,
    message: string,
  ): Promise<AppAccountRecord | undefined> {
    try {
      const now = new Date().toISOString();
      await db
        .update(appAccounts)
        .set({
          status,
          lastCheckedAt: now,
          lastStatusMessage: message.slice(0, 240),
          updatedAt: now,
        })
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)));
      return this.getAppAccount(userUid, id);
    } catch (error) {
      throwDbError("updateAppAccountStatus failed", error);
    }
  }

  async deleteAppAccount(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(appAccounts)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)))
        .returning({ id: appAccounts.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteAppAccount failed", error);
    }
  }

  async resolveAppAccountSecrets(
    userUid: string,
    id: string,
  ): Promise<{ accessToken?: string; refreshToken?: string; expiresAt?: string } | undefined> {
    try {
      const rows = await db
        .select()
        .from(appAccounts)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)))
        .limit(1);
      const row = rows[0];
      if (!row) return undefined;
      const result: { accessToken?: string; refreshToken?: string; expiresAt?: string } = {};
      if (row.accessTokenCiphertext && row.accessTokenIv && row.accessTokenAuthTag) {
        result.accessToken = decryptSecretValue({
          ciphertext: row.accessTokenCiphertext,
          iv: row.accessTokenIv,
          authTag: row.accessTokenAuthTag,
        });
      }
      if (row.refreshTokenCiphertext && row.refreshTokenIv && row.refreshTokenAuthTag) {
        result.refreshToken = decryptSecretValue({
          ciphertext: row.refreshTokenCiphertext,
          iv: row.refreshTokenIv,
          authTag: row.refreshTokenAuthTag,
        });
      }
      if (row.expiresAt !== null) result.expiresAt = row.expiresAt;
      return result;
    } catch (error) {
      throwDbError("resolveAppAccountSecrets failed", error);
    }
  }

  async updateAppAccountTokens(
    userUid: string,
    id: string,
    input: {
      accessToken: string;
      refreshToken?: string;
      expiresAt?: string;
      scopes?: string[];
    },
  ): Promise<AppAccountRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const accessEnc = encryptSecretValue(input.accessToken);
      const refreshEnc = input.refreshToken ? encryptSecretValue(input.refreshToken) : undefined;
      await db
        .update(appAccounts)
        .set({
          accessTokenCiphertext: accessEnc.ciphertext,
          accessTokenIv: accessEnc.iv,
          accessTokenAuthTag: accessEnc.authTag,
          ...(refreshEnc
            ? {
                refreshTokenCiphertext: refreshEnc.ciphertext,
                refreshTokenIv: refreshEnc.iv,
                refreshTokenAuthTag: refreshEnc.authTag,
              }
            : {}),
          tokenMasked: accessEnc.maskedHint,
          expiresAt: input.expiresAt ?? null,
          ...(input.scopes ? { scopesJson: input.scopes } : {}),
          lastRefreshedAt: now,
          status: "healthy",
          lastCheckedAt: now,
          lastStatusMessage: "OAuth token refreshed automatically",
          updatedAt: now,
        })
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)));
      return this.getAppAccount(userUid, id);
    } catch (error) {
      throwDbError("updateAppAccountTokens failed", error);
    }
  }

  async updateAppAccountPermissions(
    userUid: string,
    id: string,
    input: {
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
    },
  ): Promise<AppAccountRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const patch: Partial<typeof appAccounts.$inferInsert> = { updatedAt: now };
      if (typeof input.mcpEnabled === "boolean") patch.mcpEnabled = input.mcpEnabled;
      if (input.allowedRisks) patch.allowedRisksJson = input.allowedRisks;
      if (input.requireApprovalFor) patch.requireApprovalForJson = input.requireApprovalFor;
      await db
        .update(appAccounts)
        .set(patch)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)));
      return this.getAppAccount(userUid, id);
    } catch (error) {
      throwDbError("updateAppAccountPermissions failed", error);
    }
  }

  async updateAppAccountSettings(
    userUid: string,
    id: string,
    input: {
      accountLabel?: string;
      endpointUrl?: string;
      token?: string;
    },
  ): Promise<AppAccountRecord | undefined> {
    try {
      const existing = await this.getAppAccount(userUid, id);
      if (!existing) return undefined;
      const now = new Date().toISOString();
      const patch: Partial<typeof appAccounts.$inferInsert> = { updatedAt: now };
      if (typeof input.accountLabel === "string" && input.accountLabel.trim()) {
        patch.accountLabel = input.accountLabel.trim().slice(0, 120);
      }
      if (typeof input.endpointUrl === "string" && input.endpointUrl.trim()) {
        patch.endpointUrl = input.endpointUrl.trim().replace(/\/+$/, "");
      }
      if (typeof input.token === "string" && input.token.trim()) {
        const enc = encryptSecretValue(input.token.trim());
        patch.accessTokenCiphertext = enc.ciphertext;
        patch.accessTokenIv = enc.iv;
        patch.accessTokenAuthTag = enc.authTag;
        patch.tokenMasked = enc.maskedHint;
      }
      await db
        .update(appAccounts)
        .set(patch)
        .where(and(eq(appAccounts.userUid, userUid), eq(appAccounts.id, id)));
      return this.getAppAccount(userUid, id);
    } catch (error) {
      throwDbError("updateAppAccountSettings failed", error);
    }
  }

  // --- App Webhook Triggers ---

  private mapAppTriggerRow(row: typeof appWebhookTriggers.$inferSelect): AppWebhookTriggerRecord {
    const rec: AppWebhookTriggerRecord = {
      id: row.id,
      appId: row.appId,
      eventType: row.eventType,
      name: row.name,
      secretMasked: row.secretMasked,
      enabled: Boolean(row.enabled),
      triggerCount: row.triggerCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.accountId !== null) rec.accountId = row.accountId;
    if (row.targetActionId !== null) rec.targetActionId = row.targetActionId;
    if (row.lastTriggeredAt !== null) rec.lastTriggeredAt = row.lastTriggeredAt;
    return rec;
  }

  async listAppWebhookTriggers(
    userUid: string,
    appId?: string,
  ): Promise<AppWebhookTriggerRecord[]> {
    try {
      const conditions = [eq(appWebhookTriggers.userUid, userUid)];
      if (appId) conditions.push(eq(appWebhookTriggers.appId, appId));
      const rows = await db
        .select()
        .from(appWebhookTriggers)
        .where(and(...conditions))
        .orderBy(desc(appWebhookTriggers.createdAt));
      return rows.map((row) => this.mapAppTriggerRow(row));
    } catch (error) {
      throwDbError("listAppWebhookTriggers failed", error);
    }
  }

  async getAppWebhookTrigger(
    userUid: string,
    triggerId: string,
  ): Promise<AppWebhookTriggerRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(appWebhookTriggers)
        .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)))
        .limit(1);
      return rows[0] ? this.mapAppTriggerRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getAppWebhookTrigger failed", error);
    }
  }

  async getAppWebhookTriggerForInbound(triggerId: string): Promise<{
    trigger: AppWebhookTriggerRecord;
    userUid: string;
    signingSecret: string;
  } | undefined> {
    try {
      const rows = await db
        .select()
        .from(appWebhookTriggers)
        .where(eq(appWebhookTriggers.id, triggerId))
        .limit(1);
      const row = rows[0];
      if (!row) return undefined;
      const signingSecret = decryptSecretValue({
        ciphertext: row.signingSecretCiphertext,
        iv: row.signingSecretIv,
        authTag: row.signingSecretAuthTag,
      });
      return {
        trigger: this.mapAppTriggerRow(row),
        userUid: row.userUid,
        signingSecret,
      };
    } catch (error) {
      throwDbError("getAppWebhookTriggerForInbound failed", error);
    }
  }

  async createAppWebhookTrigger(
    userUid: string,
    input: {
      appId: string;
      accountId?: string;
      eventType: string;
      name: string;
      signingSecret: string;
      targetActionId?: string;
    },
  ): Promise<AppWebhookTriggerRecord> {
    try {
      const now = new Date().toISOString();
      const id = `trig-${crypto.randomUUID().slice(0, 12)}`;
      const enc = encryptSecretValue(input.signingSecret);
      await db.insert(appWebhookTriggers).values({
        id,
        userUid,
        appId: input.appId,
        accountId: input.accountId ?? null,
        eventType: input.eventType.trim(),
        name: input.name.trim(),
        signingSecretCiphertext: enc.ciphertext,
        signingSecretIv: enc.iv,
        signingSecretAuthTag: enc.authTag,
        secretMasked: enc.maskedHint,
        enabled: true,
        targetActionId: input.targetActionId ?? null,
        triggerCount: 0,
        lastTriggeredAt: null,
        createdAt: now,
        updatedAt: now,
      });
      const created = await this.getAppWebhookTrigger(userUid, id);
      if (!created) throw new Error("app-trigger-create-failed");
      return created;
    } catch (error) {
      throwDbError("createAppWebhookTrigger failed", error);
    }
  }

  async updateAppWebhookTrigger(
    userUid: string,
    triggerId: string,
    input: { enabled?: boolean; name?: string },
  ): Promise<AppWebhookTriggerRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const patch: Partial<typeof appWebhookTriggers.$inferInsert> = { updatedAt: now };
      if (typeof input.enabled === "boolean") patch.enabled = input.enabled;
      if (typeof input.name === "string" && input.name.trim()) patch.name = input.name.trim();
      await db
        .update(appWebhookTriggers)
        .set(patch)
        .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)));
      return this.getAppWebhookTrigger(userUid, triggerId);
    } catch (error) {
      throwDbError("updateAppWebhookTrigger failed", error);
    }
  }

  async recordAppWebhookTriggerFired(userUid: string, triggerId: string): Promise<void> {
    try {
      const now = new Date().toISOString();
      await db
        .update(appWebhookTriggers)
        .set({
          triggerCount: sql`${appWebhookTriggers.triggerCount} + 1`,
          lastTriggeredAt: now,
          updatedAt: now,
        })
        .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)));
    } catch (error) {
      throwDbError("recordAppWebhookTriggerFired failed", error);
    }
  }

  async deleteAppWebhookTrigger(userUid: string, triggerId: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(appWebhookTriggers)
        .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)))
        .returning({ id: appWebhookTriggers.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteAppWebhookTrigger failed", error);
    }
  }

  // --- App Execution Logs ---

  private mapAppExecutionLogRow(row: typeof appExecutionLogs.$inferSelect): AppExecutionLogRecord {
    const rec: AppExecutionLogRecord = {
      id: row.id,
      appId: row.appId,
      actionId: row.actionId,
      source: row.source as AppExecutionSource,
      risk: row.risk as OperationRisk,
      status: row.status as AppExecutionStatus,
      durationMs: row.durationMs,
      actor: row.actor,
      paramsSummary: row.paramsSummary,
      outputPreview: row.outputPreview,
      redactedCount: row.redactedCount,
      createdAt: row.createdAt,
    };
    if (row.accountId !== null) rec.accountId = row.accountId;
    if (row.accountLabel !== null) rec.accountLabel = row.accountLabel;
    if (row.httpStatus !== null) rec.httpStatus = row.httpStatus;
    if (row.errorMessage !== null) rec.errorMessage = row.errorMessage;
    return rec;
  }

  async appendAppExecutionLog(
    userUid: string,
    input: {
      appId: string;
      accountId?: string;
      accountLabel?: string;
      actionId: string;
      source: AppExecutionSource;
      risk: OperationRisk;
      status: AppExecutionStatus;
      httpStatus?: number;
      durationMs: number;
      actor: string;
      paramsSummary: string;
      outputPreview: string;
      redactedCount: number;
      errorMessage?: string;
    },
  ): Promise<AppExecutionLogRecord> {
    try {
      const now = new Date().toISOString();
      const id = `applog-${crypto.randomUUID().slice(0, 12)}`;
      await db.insert(appExecutionLogs).values({
        id,
        userUid,
        appId: input.appId,
        accountId: input.accountId ?? null,
        accountLabel: input.accountLabel ?? null,
        actionId: input.actionId,
        source: input.source,
        risk: input.risk,
        status: input.status,
        httpStatus: input.httpStatus ?? null,
        durationMs: Math.max(0, Math.round(input.durationMs)),
        actor: input.actor.slice(0, 120),
        paramsSummary: input.paramsSummary.slice(0, 400),
        outputPreview: input.outputPreview.slice(0, 1200),
        redactedCount: input.redactedCount,
        errorMessage: input.errorMessage ? input.errorMessage.slice(0, 300) : null,
        createdAt: now,
      });
      const rows = await db
        .select()
        .from(appExecutionLogs)
        .where(and(eq(appExecutionLogs.userUid, userUid), eq(appExecutionLogs.id, id)))
        .limit(1);
      if (!rows[0]) throw new Error("app-log-create-failed");
      return this.mapAppExecutionLogRow(rows[0]);
    } catch (error) {
      throwDbError("appendAppExecutionLog failed", error);
    }
  }

  async listAppExecutionLogs(
    userUid: string,
    filters?: { appId?: string; source?: string; status?: string; limit?: number },
  ): Promise<AppExecutionLogRecord[]> {
    try {
      const conditions = [eq(appExecutionLogs.userUid, userUid)];
      if (filters?.appId) conditions.push(eq(appExecutionLogs.appId, filters.appId));
      if (filters?.source) conditions.push(eq(appExecutionLogs.source, filters.source));
      if (filters?.status) conditions.push(eq(appExecutionLogs.status, filters.status));
      const limit = Math.min(200, Math.max(1, filters?.limit ?? 80));
      const rows = await db
        .select()
        .from(appExecutionLogs)
        .where(and(...conditions))
        .orderBy(desc(appExecutionLogs.createdAt))
        .limit(limit);
      return rows.map((row) => this.mapAppExecutionLogRow(row));
    } catch (error) {
      throwDbError("listAppExecutionLogs failed", error);
    }
  }

  // --- Proxy Connection Hub (API & MCP Services) ---

  private mapServiceConnectionRow(
    row: typeof serviceConnections.$inferSelect,
  ): ServiceConnectionRecord {
    const rec: ServiceConnectionRecord = {
      id: row.id,
      name: row.name,
      kind: row.kind as ServiceConnectionKind,
      transport: row.transport as ServiceTransport,
      endpointUrl: row.endpointUrl,
      authType: row.authType as ServiceAuthType,
      hasToken: Boolean(row.tokenCiphertext || row.vaultSecretId),
      aiEnabled: row.aiEnabled,
      allowedTools: row.allowedTools,
      status: row.status as ServiceConnectionStatus,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.deviceId !== null) rec.deviceId = row.deviceId;
    if (row.host !== null) rec.host = row.host;
    if (row.port !== null) rec.port = row.port;
    if (row.authHeaderName !== null) rec.authHeaderName = row.authHeaderName;
    if (row.vaultSecretId !== null) rec.vaultSecretId = row.vaultSecretId;
    if (row.tokenMasked !== null) rec.tokenMasked = row.tokenMasked;
    if (row.description !== null) rec.description = row.description;
    if (row.lastCheckedAt !== null) rec.lastCheckedAt = row.lastCheckedAt;
    if (row.lastStatusMessage !== null) rec.lastStatusMessage = row.lastStatusMessage;
    return rec;
  }

  async listServiceConnections(
    userUid: string,
    filters?: { deviceId?: string; kind?: string; appId?: string },
  ): Promise<ServiceConnectionRecord[]> {
    try {
      const conditions = [eq(serviceConnections.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(serviceConnections.deviceId, filters.deviceId));
      }
      if (filters?.kind && filters.kind !== "all") {
        conditions.push(eq(serviceConnections.kind, filters.kind));
      }
      if (filters?.appId && filters.appId !== "all") {
        conditions.push(eq(serviceConnections.appId, filters.appId));
      }
      const rows = await db
        .select()
        .from(serviceConnections)
        .where(and(...conditions))
        .orderBy(desc(serviceConnections.updatedAt));
      return rows.map((row) => this.mapServiceConnectionRow(row));
    } catch (error) {
      throwDbError("listServiceConnections failed", error);
    }
  }

  async getServiceConnection(
    userUid: string,
    id: string,
  ): Promise<ServiceConnectionRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(serviceConnections)
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .limit(1);
      return rows[0] ? this.mapServiceConnectionRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getServiceConnection failed", error);
    }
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
  ): Promise<ServiceConnectionRecord> {
    try {
      const now = new Date().toISOString();
      const id = `svc-${crypto.randomUUID().slice(0, 8)}`;
      const enc =
        input.plaintextToken && input.plaintextToken.trim().length > 0
          ? encryptSecretValue(input.plaintextToken.trim())
          : null;

      const inserted = await db
        .insert(serviceConnections)
        .values({
          id,
          userUid,
          name: input.name.trim(),
          kind: input.kind,
          appId: input.appId?.trim() || null,
          deviceId: input.deviceId?.trim() || null,
          transport: input.transport,
          endpointUrl: input.endpointUrl.trim(),
          host: input.host?.trim() || null,
          port: input.port ?? null,
          authType: input.authType,
          authHeaderName: input.authHeaderName?.trim() || null,
          vaultSecretId: input.vaultSecretId?.trim() || null,
          tokenCiphertext: enc?.ciphertext ?? null,
          tokenIv: enc?.iv ?? null,
          tokenAuthTag: enc?.authTag ?? null,
          tokenMasked: enc?.maskedHint ?? (input.vaultSecretId ? "vault-linked" : null),
          aiEnabled: input.aiEnabled,
          allowedTools: input.allowedTools,
          description: input.description?.trim() || null,
          status: "unknown",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return this.mapServiceConnectionRow(inserted[0]!);
    } catch (error) {
      throwDbError("createServiceConnection failed", error);
    }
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
  ): Promise<ServiceConnectionRecord | undefined> {
    try {
      const existingRows = await db
        .select()
        .from(serviceConnections)
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) return undefined;

      const setData: Partial<typeof serviceConnections.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.name !== undefined) setData.name = patch.name.trim();
      if (patch.kind !== undefined) setData.kind = patch.kind;
      if (patch.appId !== undefined) setData.appId = patch.appId?.trim() || null;
      if (patch.deviceId !== undefined) setData.deviceId = patch.deviceId?.trim() || null;
      if (patch.transport !== undefined) setData.transport = patch.transport;
      if (patch.endpointUrl !== undefined) setData.endpointUrl = patch.endpointUrl.trim();
      if (patch.host !== undefined) setData.host = patch.host?.trim() || null;
      if (patch.port !== undefined) setData.port = patch.port;
      if (patch.authType !== undefined) setData.authType = patch.authType;
      if (patch.authHeaderName !== undefined) setData.authHeaderName = patch.authHeaderName?.trim() || null;
      if (patch.vaultSecretId !== undefined) setData.vaultSecretId = patch.vaultSecretId?.trim() || null;
      if (patch.aiEnabled !== undefined) setData.aiEnabled = patch.aiEnabled;
      if (patch.allowedTools !== undefined) setData.allowedTools = patch.allowedTools;
      if (patch.description !== undefined) setData.description = patch.description?.trim() || null;
      if (patch.plaintextToken !== undefined && patch.plaintextToken.trim().length > 0) {
        const enc = encryptSecretValue(patch.plaintextToken.trim());
        setData.tokenCiphertext = enc.ciphertext;
        setData.tokenIv = enc.iv;
        setData.tokenAuthTag = enc.authTag;
        setData.tokenMasked = enc.maskedHint;
      }

      const updated = await db
        .update(serviceConnections)
        .set(setData)
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .returning();
      return updated[0] ? this.mapServiceConnectionRow(updated[0]) : undefined;
    } catch (error) {
      throwDbError("updateServiceConnection failed", error);
    }
  }

  async updateServiceConnectionStatus(
    userUid: string,
    id: string,
    status: ServiceConnectionStatus,
    message: string,
  ): Promise<ServiceConnectionRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const updated = await db
        .update(serviceConnections)
        .set({
          status,
          lastCheckedAt: now,
          lastStatusMessage: message.slice(0, 300),
          updatedAt: now,
        })
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .returning();
      return updated[0] ? this.mapServiceConnectionRow(updated[0]) : undefined;
    } catch (error) {
      throwDbError("updateServiceConnectionStatus failed", error);
    }
  }

  async deleteServiceConnection(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(serviceConnections)
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .returning({ id: serviceConnections.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteServiceConnection failed", error);
    }
  }

  async resolveServiceAuthToken(userUid: string, id: string): Promise<string | undefined> {
    try {
      const rows = await db
        .select()
        .from(serviceConnections)
        .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, id)))
        .limit(1);
      const row = rows[0];
      if (!row) return undefined;
      if (row.vaultSecretId) {
        const fromVault = await this.resolveVaultSecretPlaintext(userUid, row.vaultSecretId);
        if (fromVault === undefined) throw new Error("vault-secret-not-found");
        return fromVault;
      }
      if (row.tokenCiphertext || row.tokenIv || row.tokenAuthTag) {
        if (!row.tokenCiphertext || !row.tokenIv || !row.tokenAuthTag) {
          throw new Error("service-token-ciphertext-missing");
        }
        return decryptSecretValue({
          ciphertext: row.tokenCiphertext,
          iv: row.tokenIv,
          authTag: row.tokenAuthTag,
        });
      }
      return undefined;
    } catch {
      throw new Error("service-auth-secret-unavailable");
    }
  }

  // --- MCP Gateway Control Plane ---

  private mapGatewayLogRow(row: typeof mcpGatewayLogs.$inferSelect): McpGatewayLogRecord {
    const rec: McpGatewayLogRecord = {
      id: row.id,
      gatewayId: row.gatewayId,
      gatewaySlug: row.gatewaySlug,
      gatewayName: row.gatewayName,
      tokenName: row.tokenName,
      clientAgent: row.clientAgent,
      rpcMethod: row.rpcMethod,
      upstreamType: row.upstreamType as McpGatewayUpstreamType,
      upstreamName: row.upstreamName,
      toolName: row.toolName,
      originalToolName: row.originalToolName,
      risk: row.risk as OperationRisk,
      decision: row.decision as McpGatewayPolicyDecision,
      policyReason: row.policyReason,
      status: row.status as McpGatewayLogStatus,
      httpStatus: row.httpStatus,
      latencyMs: row.latencyMs,
      redactedCount: row.redactedCount,
      argsPreview: row.argsPreview,
      resultPreview: row.resultPreview,
      createdAt: row.createdAt,
    };
    if (row.tokenId !== null) rec.tokenId = row.tokenId;
    if (row.tokenPrefix !== null) rec.tokenPrefix = row.tokenPrefix;
    if (row.upstreamId !== null) rec.upstreamId = row.upstreamId;
    return rec;
  }

  async ensureDefaultMcpGateway(userUid: string): Promise<void> {
    try {
      await this.ensureUserWorkspace(userUid, `${userUid}@local.myshell`);
      const existing = await db
        .select({ id: mcpGateways.id })
        .from(mcpGateways)
        .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.slug, "default")))
        .limit(1);
      if (existing.length > 0) return;

      const now = new Date().toISOString();
      await db
        .insert(mcpGateways)
        .values({
          id: `gw-${crypto.randomBytes(6).toString("hex")}`,
          userUid,
          slug: "default",
          name: "Default Unified MCP Gateway",
          description:
            "Single Streamable HTTP control layer routing connected tools, device runtimes, and upstream MCP servers under centralized policy.",
          enabled: true,
          authMode: "oauth-or-bearer",
          defaultDecision: "allow",
          maxRisk: "write",
          requireApprovalForJson: ["destructive", "privileged"],
          rateLimitPerMin: 120,
          allowedTokenIdsJson: [],
          includeBuiltInGroupsJson: [],
          includeAppIdsJson: [],
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    } catch (error) {
      throwDbError("ensureDefaultMcpGateway failed", error);
    }
  }

  private async hydrateMcpGateways(
    userUid: string,
    rows: Array<typeof mcpGateways.$inferSelect>,
  ): Promise<McpGatewayRecord[]> {
    if (rows.length === 0) return [];
    const [bindingRows, serviceRows, logStats] = await Promise.all([
      db
        .select()
        .from(mcpGatewayServers)
        .where(eq(mcpGatewayServers.userUid, userUid)),
      db
        .select()
        .from(serviceConnections)
        .where(eq(serviceConnections.userUid, userUid)),
      db
        .select({
          gatewayId: mcpGatewayLogs.gatewayId,
          total: count(),
        })
        .from(mcpGatewayLogs)
        .where(eq(mcpGatewayLogs.userUid, userUid))
        .groupBy(mcpGatewayLogs.gatewayId),
    ]);

    const deniedStats = await db
      .select({
        gatewayId: mcpGatewayLogs.gatewayId,
        total: count(),
      })
      .from(mcpGatewayLogs)
      .where(
        and(
          eq(mcpGatewayLogs.userUid, userUid),
          or(
            eq(mcpGatewayLogs.decision, "denied"),
            eq(mcpGatewayLogs.decision, "approval-required"),
          ),
        ),
      )
      .groupBy(mcpGatewayLogs.gatewayId);

    const serviceById = new Map(serviceRows.map((s) => [s.id, s]));
    const totalByGw = new Map(logStats.map((r) => [r.gatewayId, Number(r.total)]));
    const deniedByGw = new Map(deniedStats.map((r) => [r.gatewayId, Number(r.total)]));

    const bindingsByGw = new Map<string, McpGatewayServerBindingRecord[]>();
    for (const b of bindingRows) {
      const svc = serviceById.get(b.serviceId);
      if (!svc) continue;
      const mapped: McpGatewayServerBindingRecord = {
        id: b.id,
        gatewayId: b.gatewayId,
        serviceId: b.serviceId,
        serviceName: svc.name,
        serviceKind: svc.kind as ServiceConnectionKind,
        serviceTransport: svc.transport as ServiceTransport,
        serviceEndpointUrl: svc.endpointUrl,
        serviceStatus: svc.status as ServiceConnectionStatus,
        aiEnabled: svc.aiEnabled,
        toolPrefix: b.toolPrefix,
        enabled: b.enabled,
        discoveredTools: Array.isArray(b.discoveredToolsJson)
          ? (b.discoveredToolsJson as McpGatewayDiscoveredTool[])
          : [],
        allowedTools: Array.isArray(b.allowedToolsJson) ? b.allowedToolsJson : [],
        blockedTools: Array.isArray(b.blockedToolsJson) ? b.blockedToolsJson : [],
        requireApprovalTools: Array.isArray(b.requireApprovalToolsJson)
          ? b.requireApprovalToolsJson
          : [],
        maxRisk: b.maxRisk as OperationRisk,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
      };
      if (b.lastSyncedAt !== null) mapped.lastSyncedAt = b.lastSyncedAt;
      const list = bindingsByGw.get(b.gatewayId) ?? [];
      list.push(mapped);
      bindingsByGw.set(b.gatewayId, list);
    }

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      enabled: row.enabled,
      authMode: row.authMode as McpGatewayAuthMode,
      defaultDecision: row.defaultDecision as McpGatewayDefaultDecision,
      maxRisk: row.maxRisk as OperationRisk,
      requireApprovalFor: Array.isArray(row.requireApprovalForJson)
        ? (row.requireApprovalForJson as OperationRisk[])
        : ["destructive", "privileged"],
      rateLimitPerMin: row.rateLimitPerMin,
      allowedTokenIds: Array.isArray(row.allowedTokenIdsJson) ? row.allowedTokenIdsJson : [],
      includeBuiltInGroups: Array.isArray(row.includeBuiltInGroupsJson)
        ? row.includeBuiltInGroupsJson
        : [],
      includeAppIds: Array.isArray(row.includeAppIdsJson) ? row.includeAppIdsJson : [],
      servers: bindingsByGw.get(row.id) ?? [],
      totalCalls: totalByGw.get(row.id) ?? 0,
      deniedCalls: deniedByGw.get(row.id) ?? 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async listMcpGateways(userUid: string): Promise<McpGatewayRecord[]> {
    try {
      await this.ensureDefaultMcpGateway(userUid);
      const rows = await db
        .select()
        .from(mcpGateways)
        .where(eq(mcpGateways.userUid, userUid))
        .orderBy(mcpGateways.createdAt);
      return this.hydrateMcpGateways(userUid, rows);
    } catch (error) {
      throwDbError("listMcpGateways failed", error);
    }
  }

  async getMcpGatewayById(userUid: string, id: string): Promise<McpGatewayRecord | undefined> {
    try {
      await this.ensureDefaultMcpGateway(userUid);
      const rows = await db
        .select()
        .from(mcpGateways)
        .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, id)))
        .limit(1);
      if (!rows[0]) return undefined;
      const hydrated = await this.hydrateMcpGateways(userUid, rows);
      return hydrated[0];
    } catch (error) {
      throwDbError("getMcpGatewayById failed", error);
    }
  }

  async getMcpGatewayBySlug(userUid: string, slug: string): Promise<McpGatewayRecord | undefined> {
    try {
      await this.ensureDefaultMcpGateway(userUid);
      const cleanSlug = slug.trim().toLowerCase() || "default";
      const rows = await db
        .select()
        .from(mcpGateways)
        .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.slug, cleanSlug)))
        .limit(1);
      if (!rows[0]) return undefined;
      const hydrated = await this.hydrateMcpGateways(userUid, rows);
      return hydrated[0];
    } catch (error) {
      throwDbError("getMcpGatewayBySlug failed", error);
    }
  }

  async createMcpGateway(
    userUid: string,
    input: {
      slug: string;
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
  ): Promise<McpGatewayRecord> {
    try {
      await this.ensureDefaultMcpGateway(userUid);
      const now = new Date().toISOString();
      const id = `gw-${crypto.randomBytes(6).toString("hex")}`;
      await db.insert(mcpGateways).values({
        id,
        userUid,
        slug: input.slug.trim().toLowerCase(),
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        enabled: input.enabled ?? true,
        authMode: input.authMode ?? "oauth-or-bearer",
        defaultDecision: input.defaultDecision ?? "allow",
        maxRisk: input.maxRisk ?? "write",
        requireApprovalForJson: input.requireApprovalFor ?? ["destructive", "privileged"],
        rateLimitPerMin: Math.max(1, Math.min(5000, Math.floor(input.rateLimitPerMin ?? 120))),
        allowedTokenIdsJson: input.allowedTokenIds ?? [],
        includeBuiltInGroupsJson: input.includeBuiltInGroups ?? [],
        includeAppIdsJson: input.includeAppIds ?? [],
        createdAt: now,
        updatedAt: now,
      });
      const created = await this.getMcpGatewayById(userUid, id);
      if (!created) throw new Error("Failed to read created gateway");
      return created;
    } catch (error) {
      throwDbError("createMcpGateway failed", error);
    }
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
    try {
      const existing = await this.getMcpGatewayById(userUid, id);
      if (!existing) return undefined;

      const setData: Partial<typeof mcpGateways.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.name !== undefined) setData.name = patch.name.trim();
      if (patch.description !== undefined) setData.description = patch.description.trim();
      if (patch.enabled !== undefined) setData.enabled = patch.enabled;
      if (patch.authMode !== undefined) setData.authMode = patch.authMode;
      if (patch.defaultDecision !== undefined) setData.defaultDecision = patch.defaultDecision;
      if (patch.maxRisk !== undefined) setData.maxRisk = patch.maxRisk;
      if (patch.requireApprovalFor !== undefined) {
        setData.requireApprovalForJson = patch.requireApprovalFor;
      }
      if (patch.rateLimitPerMin !== undefined) {
        setData.rateLimitPerMin = Math.max(1, Math.min(5000, Math.floor(patch.rateLimitPerMin)));
      }
      if (patch.allowedTokenIds !== undefined) setData.allowedTokenIdsJson = patch.allowedTokenIds;
      if (patch.includeBuiltInGroups !== undefined) {
        setData.includeBuiltInGroupsJson = patch.includeBuiltInGroups;
      }
      if (patch.includeAppIds !== undefined) setData.includeAppIdsJson = patch.includeAppIds;

      await db
        .update(mcpGateways)
        .set(setData)
        .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, id)));
      return this.getMcpGatewayById(userUid, id);
    } catch (error) {
      throwDbError("updateMcpGateway failed", error);
    }
  }

  async deleteMcpGateway(userUid: string, id: string): Promise<{ deleted: boolean; reason?: string }> {
    try {
      const existing = await this.getMcpGatewayById(userUid, id);
      if (!existing) return { deleted: false, reason: "gateway-not-found" };
      if (existing.slug === "default") {
        return { deleted: false, reason: "default-gateway-cannot-be-deleted" };
      }
      const deleted = await db
        .delete(mcpGateways)
        .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, id)))
        .returning({ id: mcpGateways.id });
      return { deleted: deleted.length > 0 };
    } catch (error) {
      throwDbError("deleteMcpGateway failed", error);
    }
  }

  async attachMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    input: {
      serviceId: string;
      toolPrefix: string;
      enabled?: boolean;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
      discoveredTools?: McpGatewayDiscoveredTool[];
    },
  ): Promise<McpGatewayServerBindingRecord | undefined> {
    try {
      const gateway = await this.getMcpGatewayById(userUid, gatewayId);
      const service = await this.getServiceConnection(userUid, input.serviceId);
      if (!gateway || !service) return undefined;

      const now = new Date().toISOString();
      const id = `gws-${crypto.randomBytes(6).toString("hex")}`;
      await db
        .insert(mcpGatewayServers)
        .values({
          id,
          gatewayId,
          userUid,
          serviceId: input.serviceId,
          toolPrefix: input.toolPrefix,
          enabled: input.enabled ?? true,
          discoveredToolsJson: input.discoveredTools ?? [],
          allowedToolsJson: input.allowedTools ?? service.allowedTools ?? [],
          blockedToolsJson: input.blockedTools ?? [],
          requireApprovalToolsJson: input.requireApprovalTools ?? [],
          maxRisk: input.maxRisk ?? "write",
          lastSyncedAt: input.discoveredTools && input.discoveredTools.length > 0 ? now : null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [mcpGatewayServers.gatewayId, mcpGatewayServers.serviceId],
          set: {
            toolPrefix: input.toolPrefix,
            enabled: input.enabled ?? true,
            updatedAt: now,
          },
        });

      const refreshed = await this.getMcpGatewayById(userUid, gatewayId);
      return refreshed?.servers.find((s) => s.serviceId === input.serviceId);
    } catch (error) {
      throwDbError("attachMcpGatewayServer failed", error);
    }
  }

  async updateMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    serverId: string,
    patch: {
      toolPrefix?: string;
      enabled?: boolean;
      discoveredTools?: McpGatewayDiscoveredTool[];
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
      lastSyncedAt?: string;
    },
  ): Promise<McpGatewayServerBindingRecord | undefined> {
    try {
      const setData: Partial<typeof mcpGatewayServers.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.toolPrefix !== undefined) setData.toolPrefix = patch.toolPrefix;
      if (patch.enabled !== undefined) setData.enabled = patch.enabled;
      if (patch.discoveredTools !== undefined) {
        setData.discoveredToolsJson = patch.discoveredTools;
      }
      if (patch.allowedTools !== undefined) setData.allowedToolsJson = patch.allowedTools;
      if (patch.blockedTools !== undefined) setData.blockedToolsJson = patch.blockedTools;
      if (patch.requireApprovalTools !== undefined) {
        setData.requireApprovalToolsJson = patch.requireApprovalTools;
      }
      if (patch.maxRisk !== undefined) setData.maxRisk = patch.maxRisk;
      if (patch.lastSyncedAt !== undefined) setData.lastSyncedAt = patch.lastSyncedAt;

      const updated = await db
        .update(mcpGatewayServers)
        .set(setData)
        .where(
          and(
            eq(mcpGatewayServers.userUid, userUid),
            eq(mcpGatewayServers.gatewayId, gatewayId),
            eq(mcpGatewayServers.id, serverId),
          ),
        )
        .returning({ id: mcpGatewayServers.id });
      if (updated.length === 0) return undefined;

      const refreshed = await this.getMcpGatewayById(userUid, gatewayId);
      return refreshed?.servers.find((s) => s.id === serverId);
    } catch (error) {
      throwDbError("updateMcpGatewayServer failed", error);
    }
  }

  async detachMcpGatewayServer(
    userUid: string,
    gatewayId: string,
    serverId: string,
  ): Promise<boolean> {
    try {
      const deleted = await db
        .delete(mcpGatewayServers)
        .where(
          and(
            eq(mcpGatewayServers.userUid, userUid),
            eq(mcpGatewayServers.gatewayId, gatewayId),
            eq(mcpGatewayServers.id, serverId),
          ),
        )
        .returning({ id: mcpGatewayServers.id });
      return deleted.length > 0;
    } catch (error) {
      throwDbError("detachMcpGatewayServer failed", error);
    }
  }

  async countRecentGatewayCalls(
    userUid: string,
    gatewayId: string,
    windowMs = 60_000,
  ): Promise<number> {
    try {
      const cutoff = new Date(Date.now() - windowMs).toISOString();
      const rows = await db
        .select({ total: count() })
        .from(mcpGatewayLogs)
        .where(
          and(
            eq(mcpGatewayLogs.userUid, userUid),
            eq(mcpGatewayLogs.gatewayId, gatewayId),
            eq(mcpGatewayLogs.rpcMethod, "tools/call"),
            gte(mcpGatewayLogs.createdAt, cutoff),
          ),
        );
      return Number(rows[0]?.total ?? 0);
    } catch (error) {
      throwDbError("countRecentGatewayCalls failed", error);
    }
  }

  async appendMcpGatewayLog(
    userUid: string,
    entry: Omit<McpGatewayLogRecord, "id" | "createdAt">,
  ): Promise<McpGatewayLogRecord> {
    try {
      const id = `gwlog-${crypto.randomBytes(6).toString("hex")}`;
      const createdAt = new Date().toISOString();
      await db.insert(mcpGatewayLogs).values({
        id,
        userUid,
        gatewayId: entry.gatewayId,
        gatewaySlug: entry.gatewaySlug,
        gatewayName: entry.gatewayName,
        tokenId: entry.tokenId ?? null,
        tokenName: entry.tokenName,
        tokenPrefix: entry.tokenPrefix ?? null,
        clientAgent: entry.clientAgent,
        rpcMethod: entry.rpcMethod,
        upstreamType: entry.upstreamType,
        upstreamId: entry.upstreamId ?? null,
        upstreamName: entry.upstreamName,
        toolName: entry.toolName,
        originalToolName: entry.originalToolName,
        risk: entry.risk,
        decision: entry.decision,
        policyReason: entry.policyReason,
        status: entry.status,
        httpStatus: entry.httpStatus,
        latencyMs: entry.latencyMs,
        redactedCount: entry.redactedCount,
        argsPreview: entry.argsPreview.slice(0, 600),
        resultPreview: entry.resultPreview.slice(0, 1200),
        createdAt,
      });
      return {
        ...entry,
        id,
        createdAt,
      };
    } catch (error) {
      throwDbError("appendMcpGatewayLog failed", error);
    }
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
    try {
      const conditions = [eq(mcpGatewayLogs.userUid, userUid)];
      if (filters?.gatewayId && filters.gatewayId !== "all") {
        conditions.push(eq(mcpGatewayLogs.gatewayId, filters.gatewayId));
      }
      if (filters?.decision && filters.decision !== "all") {
        conditions.push(eq(mcpGatewayLogs.decision, filters.decision));
      }
      if (filters?.status && filters.status !== "all") {
        conditions.push(eq(mcpGatewayLogs.status, filters.status));
      }
      if (filters?.q && filters.q.trim().length > 0) {
        const pattern = `%${filters.q.trim()}%`;
        const searchCond = or(
          like(mcpGatewayLogs.toolName, pattern),
          like(mcpGatewayLogs.upstreamName, pattern),
          like(mcpGatewayLogs.tokenName, pattern),
          like(mcpGatewayLogs.policyReason, pattern),
          like(mcpGatewayLogs.gatewayName, pattern),
        );
        if (searchCond) conditions.push(searchCond);
      }

      const limit = Math.max(1, Math.min(250, filters?.limit ?? 100));
      const rows = await db
        .select()
        .from(mcpGatewayLogs)
        .where(and(...conditions))
        .orderBy(desc(mcpGatewayLogs.createdAt))
        .limit(limit);
      return rows.map((row) => this.mapGatewayLogRow(row));
    } catch (error) {
      throwDbError("listMcpGatewayLogs failed", error);
    }
  }

  private mapSshConnectionRow(row: typeof sshConnections.$inferSelect): SshConnectionRecord {
    const rec: SshConnectionRecord = {
      id: row.id,
      name: row.name,
      host: row.host,
      port: row.port,
      username: row.username,
      authType: (row.authType === "private-key" ? "private-key" : "password") as SshAuthType,
      secretMasked: row.secretMasked,
      hasPassphrase: Boolean(row.passphraseCiphertext),
      platform: (row.platform as Platform) || "linux",
      installService: Boolean(row.installService),
      useSudo: Boolean(row.useSudo),
      lastStatus: (row.lastStatus as SshConnectionStatus) || "unknown",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.deviceId) rec.deviceId = row.deviceId;
    if (row.lastAction) rec.lastAction = row.lastAction as SshActionType;
    if (row.lastMessage) rec.lastMessage = row.lastMessage;
    if (row.lastOutput) rec.lastOutput = row.lastOutput;
    if (row.lastRunAt) rec.lastRunAt = row.lastRunAt;
    return rec;
  }

  async listSshConnections(userUid: string): Promise<SshConnectionRecord[]> {
    try {
      const rows = await db
        .select()
        .from(sshConnections)
        .where(eq(sshConnections.userUid, userUid))
        .orderBy(desc(sshConnections.updatedAt));
      return rows.map((r) => this.mapSshConnectionRow(r));
    } catch (error) {
      throwDbError("listSshConnections failed", error);
    }
  }

  async getSshConnection(userUid: string, id: string): Promise<SshConnectionRecord | undefined> {
    try {
      const row = await db
        .select()
        .from(sshConnections)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)))
        .limit(1)
        .get();
      return row ? this.mapSshConnectionRow(row) : undefined;
    } catch (error) {
      throwDbError("getSshConnection failed", error);
    }
  }

  async getSshConnectionWithSecret(
    userUid: string,
    id: string,
  ): Promise<{ record: SshConnectionRecord; secret: string; passphrase?: string } | undefined> {
    try {
      const row = await db
        .select()
        .from(sshConnections)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)))
        .limit(1)
        .get();
      if (!row) return undefined;
      const secret = decryptSecretValue({
        ciphertext: row.secretCiphertext,
        iv: row.secretIv,
        authTag: row.secretAuthTag,
      });
      let passphrase: string | undefined;
      if (row.passphraseCiphertext && row.passphraseIv && row.passphraseAuthTag) {
        passphrase = decryptSecretValue({
          ciphertext: row.passphraseCiphertext,
          iv: row.passphraseIv,
          authTag: row.passphraseAuthTag,
        });
      }
      return {
        record: this.mapSshConnectionRow(row),
        secret,
        ...(passphrase !== undefined ? { passphrase } : {}),
      };
    } catch (error) {
      throwDbError("getSshConnectionWithSecret failed", error);
    }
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
      installService?: boolean;
      useSudo?: boolean;
    },
  ): Promise<SshConnectionRecord> {
    try {
      const now = new Date().toISOString();
      const id = `ssh-${crypto.randomBytes(6).toString("hex")}`;
      const encryptedSecret = encryptSecretValue(input.secret);
      const encryptedPassphrase =
        input.passphrase && input.passphrase.length > 0
          ? encryptSecretValue(input.passphrase)
          : null;

      await db.insert(sshConnections).values({
        id,
        userUid,
        name: input.name,
        host: input.host,
        port: input.port,
        username: input.username,
        authType: input.authType,
        secretCiphertext: encryptedSecret.ciphertext,
        secretIv: encryptedSecret.iv,
        secretAuthTag: encryptedSecret.authTag,
        secretMasked:
          input.authType === "private-key"
            ? "SSH Key (••••)"
            : encryptedSecret.maskedHint,
        passphraseCiphertext: encryptedPassphrase?.ciphertext ?? null,
        passphraseIv: encryptedPassphrase?.iv ?? null,
        passphraseAuthTag: encryptedPassphrase?.authTag ?? null,
        deviceId: input.deviceId ?? null,
        platform: input.platform ?? "linux",
        installService: input.installService ?? true,
        useSudo: input.useSudo ?? false,
        lastStatus: "unknown",
        createdAt: now,
        updatedAt: now,
      });

      const created = await this.getSshConnection(userUid, id);
      if (!created) throw new Error("ssh-connection-insert-missing");
      return created;
    } catch (error) {
      throwDbError("createSshConnection failed", error);
    }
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
    try {
      const existing = await db
        .select()
        .from(sshConnections)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)))
        .limit(1)
        .get();
      if (!existing) return undefined;

      const updates: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.host !== undefined) updates.host = patch.host;
      if (patch.port !== undefined) updates.port = patch.port;
      if (patch.username !== undefined) updates.username = patch.username;
      if (patch.authType !== undefined) updates.authType = patch.authType;
      if (patch.deviceId !== undefined) updates.deviceId = patch.deviceId;
      if (patch.platform !== undefined) updates.platform = patch.platform;
      if (patch.installService !== undefined) updates.installService = patch.installService;
      if (patch.useSudo !== undefined) updates.useSudo = patch.useSudo;

      if (patch.secret !== undefined && patch.secret.length > 0) {
        const enc = encryptSecretValue(patch.secret);
        updates.secretCiphertext = enc.ciphertext;
        updates.secretIv = enc.iv;
        updates.secretAuthTag = enc.authTag;
        const effectiveAuth = patch.authType ?? existing.authType;
        updates.secretMasked =
          effectiveAuth === "private-key" ? "SSH Key (••••)" : enc.maskedHint;
      }

      if (patch.passphrase === null) {
        updates.passphraseCiphertext = null;
        updates.passphraseIv = null;
        updates.passphraseAuthTag = null;
      } else if (typeof patch.passphrase === "string" && patch.passphrase.length > 0) {
        const encPass = encryptSecretValue(patch.passphrase);
        updates.passphraseCiphertext = encPass.ciphertext;
        updates.passphraseIv = encPass.iv;
        updates.passphraseAuthTag = encPass.authTag;
      }

      await db
        .update(sshConnections)
        .set(updates)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)));

      return await this.getSshConnection(userUid, id);
    } catch (error) {
      throwDbError("updateSshConnection failed", error);
    }
  }

  async recordSshConnectionRun(
    userUid: string,
    id: string,
    result: {
      lastAction: SshActionType;
      lastStatus: SshConnectionStatus;
      lastMessage: string;
      lastOutput?: string;
      deviceId?: string;
    },
  ): Promise<SshConnectionRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const updates: Record<string, unknown> = {
        lastAction: result.lastAction,
        lastStatus: result.lastStatus,
        lastMessage: result.lastMessage.slice(0, 500),
        lastRunAt: now,
        updatedAt: now,
      };
      if (result.lastOutput !== undefined) {
        updates.lastOutput = result.lastOutput.slice(0, 8000);
      }
      if (result.deviceId !== undefined) {
        updates.deviceId = result.deviceId;
      }
      await db
        .update(sshConnections)
        .set(updates)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)));
      return await this.getSshConnection(userUid, id);
    } catch (error) {
      throwDbError("recordSshConnectionRun failed", error);
    }
  }

  async deleteSshConnection(userUid: string, id: string): Promise<boolean> {
    try {
      const res = await db
        .delete(sshConnections)
        .where(and(eq(sshConnections.userUid, userUid), eq(sshConnections.id, id)));
      return res.changes > 0;
    } catch (error) {
      throwDbError("deleteSshConnection failed", error);
    }
  }
}
