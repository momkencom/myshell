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
  ApprovalDuration,
  ApprovalExecutionPayload,
  ApprovalGrantRecord,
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
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  PairingStatus,
  Platform,
  ScheduleKind,
  ScheduleOutcome,
  ScheduleRecord,
  ScheduleStatus,
  SecretRequestRecord,
  SecretRequestStatus,
  SecretScope,
  SecretVaultRecord,
  TriggerTargetType,
  SecretVaultVersionRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceConnectionStatus,
  ServiceTransport,
  SshAuthType,
  SshConnectionRecord,
  SshConnectionStatus,
  TrustLevel,
} from "@myshell/contracts";
import { db } from "./connection.js";
import {
  appAccounts,
  appExecutionLogs,
  appInstallations,
  appWebhookTriggers,
  approvalGrants,
  approvalRequests,
  auditEvents,
  deviceCredentials,
  devices,
  envVariables,
  jobs,
  mcpTokens,
  mcpToolGroups,
  oauthClients,
  oauthCodes,
  pairingSessions,
  schedules,
  serviceConnections,
  sshConnections,
  vaultSecretRequests,
  vaultSecrets,
  vaultSecretVersions,
  workspaceSettings,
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
    trustLevel:
      row.trustLevel === 1 ||
      row.trustLevel === 2 ||
      row.trustLevel === 3 ||
      row.trustLevel === 4 ||
      row.trustLevel === 5
        ? (row.trustLevel as TrustLevel)
        : null,
    publicKeyFingerprint: row.publicKeyFingerprint ?? null,
    verificationMethod: (row.verificationMethod as DeviceRecord["verificationMethod"]) ?? null,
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
    ...(row.repairDeviceId ? { repairDeviceId: row.repairDeviceId } : {}),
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
  if (row.duration !== null) rec.duration = row.duration as ApprovalDuration;
  if (row.expiresAt !== null) rec.expiresAt = row.expiresAt;
  return rec;
}

function fallbackVaultPath(name: string, pathVal?: string | null): string {
  const raw = (pathVal && pathVal.trim() && pathVal.trim() !== "/" ? pathVal : name)
    .trim()
    .replace(/^vault:/i, "")
    .replace(/\\/g, "/");
  const segments = raw
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s === "." || s === ".." ? "" : s.replace(/[^a-zA-Z0-9._-]+/g, "-")))
    .filter(Boolean);
  return segments.length > 0 ? `/${segments.join("/")}` : `/${name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "secret"}`;
}

function envPrefixOf(cleanPath: string): string {
  const parts = cleanPath.split("/").filter(Boolean);
  return parts.length <= 1 ? "/" : `/${parts[0]}`;
}

function mapVaultSecretRow(row: typeof vaultSecrets.$inferSelect): SecretVaultRecord {
  const path = fallbackVaultPath(row.name, row.path);
  const envPrefix =
    row.environmentPrefix && row.environmentPrefix !== "/"
      ? row.environmentPrefix
      : envPrefixOf(path);
  const rec: SecretVaultRecord = {
    id: row.id,
    name: row.name,
    path,
    environmentPrefix: envPrefix,
    description: row.description,
    scope: row.scope as SecretScope,
    allowedDeviceIds: Array.isArray(row.allowedDeviceIdsJson) ? row.allowedDeviceIdsJson : [],
    isOneTime: Boolean(row.isOneTime),
    version: row.version,
    maskedHint: row.maskedHint,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.deviceId !== null) rec.deviceId = row.deviceId;
  if (row.serviceId !== null) rec.serviceId = row.serviceId;
  if (row.expiresAt !== null) rec.expiresAt = row.expiresAt;
  if (row.consumedAt !== null) rec.consumedAt = row.consumedAt;
  if (row.createdByActor !== null) rec.createdByActor = row.createdByActor;
  return rec;
}

function mapSecretRequestRow(row: typeof vaultSecretRequests.$inferSelect): SecretRequestRecord {
  const now = Date.now();
  const isExpired =
    row.status === "pending" && Number.isFinite(Date.parse(row.expiresAt)) && Date.parse(row.expiresAt) <= now;
  const rec: SecretRequestRecord = {
    id: row.id,
    name: row.name,
    path: row.path,
    description: row.description,
    scope: row.scope as SecretScope,
    allowedDeviceIds: Array.isArray(row.allowedDeviceIdsJson) ? row.allowedDeviceIdsJson : [],
    isOneTime: Boolean(row.isOneTime),
    status: (isExpired ? "expired" : row.status) as SecretRequestStatus,
    requestedBy: row.requestedBy,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
  if (row.secretId !== null) rec.secretId = row.secretId;
  if (row.fulfilledAt !== null) rec.fulfilledAt = row.fulfilledAt;
  return rec;
}

function mapApprovalGrantRow(row: typeof approvalGrants.$inferSelect): ApprovalGrantRecord {
  const now = Date.now();
  const isExpired =
    row.status === "active" &&
    row.expiresAt !== null &&
    Number.isFinite(Date.parse(row.expiresAt)) &&
    Date.parse(row.expiresAt) <= now;
  const rec: ApprovalGrantRecord = {
    id: row.id,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    duration: row.duration as Exclude<ApprovalDuration, "once">,
    grantedBy: row.grantedBy,
    createdAt: row.createdAt,
    status: row.revokedAt ? "revoked" : isExpired ? "expired" : (row.status as "active" | "expired" | "revoked"),
  };
  if (row.commandPattern !== null && row.commandPattern !== undefined) {
    rec.commandPattern = row.commandPattern;
  }
  if (row.expiresAt !== null) rec.expiresAt = row.expiresAt;
  if (row.revokedAt !== null) rec.revokedAt = row.revokedAt;
  return rec;
}

function mapScheduleRow(row: typeof schedules.$inferSelect): ScheduleRecord {
  const rec: ScheduleRecord = {
    id: row.id,
    name: row.name,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    summary: row.summary,
    secretRefs: Array.isArray(row.secretRefsJson) ? row.secretRefsJson : [],
    kind: row.kind as ScheduleKind,
    expression: row.expression,
    timezone: row.timezone,
    status: row.status as ScheduleStatus,
    createdByActor: row.createdByActor,
    missedCount: row.missedCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.command !== null) rec.command = row.command;
  if (row.path !== null) rec.path = row.path;
  if (row.confirmedAt !== null) rec.confirmedAt = row.confirmedAt;
  if (row.confirmedByUid !== null) rec.confirmedByUid = row.confirmedByUid;
  if (row.lastRunAt !== null) rec.lastRunAt = row.lastRunAt;
  if (row.nextRunAt !== null) rec.nextRunAt = row.nextRunAt;
  if (row.lastOutcome !== null) rec.lastOutcome = row.lastOutcome as ScheduleOutcome;
  if (row.lastJobId !== null) rec.lastJobId = row.lastJobId;
  return rec;
}

function mapTokenRow(row: typeof mcpTokens.$inferSelect): McpClientTokenRecord {
  const rec: McpClientTokenRecord = {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    createdAt: row.createdAt,
    rateLimitPerMin: row.rateLimitPerMin ?? 60,
    trustLevel:
      row.trustLevel === 1 ||
      row.trustLevel === 2 ||
      row.trustLevel === 3 ||
      row.trustLevel === 4 ||
      row.trustLevel === 5
        ? (row.trustLevel as TrustLevel)
        : null,
    status: row.status as "active" | "revoked",
  };
  if (row.lastUsedAt !== null) rec.lastUsedAt = row.lastUsedAt;
  if (row.revokedAt !== null) rec.revokedAt = row.revokedAt;
  if (row.expiresAt !== null) rec.expiresAt = row.expiresAt;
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
        trustLevel: device.trustLevel ?? null,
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
      if (rows[0] && policy.mode === "full") {
        await this.cancelPendingApprovalRequestsForDevice(userUid, id);
      }
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateDevicePolicy failed", error);
    }
  }

  async cancelPendingApprovalRequestsForDevice(userUid: string, deviceId: string): Promise<number> {
    try {
      const now = new Date().toISOString();
      const cancelled = await db
        .update(approvalRequests)
        .set({
          status: "cancelled",
          resolvedAt: now,
          reason: "cancelled-by-full-policy",
        })
        .where(and(
          eq(approvalRequests.userUid, userUid),
          eq(approvalRequests.deviceId, deviceId),
          eq(approvalRequests.status, "pending"),
        ))
        .returning({ jobId: approvalRequests.jobId });

      for (const request of cancelled) {
        if (!request.jobId) continue;
        await db
          .update(jobs)
          .set({
            status: "cancelled",
            updatedAt: now,
            output: "Approval request cancelled because the device policy is full.",
          })
          .where(and(
            eq(jobs.userUid, userUid),
            eq(jobs.id, request.jobId),
            eq(jobs.status, "queued"),
          ));
      }
      return cancelled.length;
    } catch (error) {
      throwDbError("cancelPendingApprovalRequestsForDevice failed", error);
    }
  }

  async cancelPendingApprovalRequestsForFullPolicyDevices(): Promise<number> {
    try {
      const fullDevices = await db
        .select({ userUid: devices.userUid, id: devices.id })
        .from(devices)
        .where(eq(devices.policyMode, "full"));
      let total = 0;
      for (const device of fullDevices) {
        total += await this.cancelPendingApprovalRequestsForDevice(device.userUid, device.id);
      }
      return total;
    } catch (error) {
      throwDbError("cancelPendingApprovalRequestsForFullPolicyDevices failed", error);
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
    agentVersion?: string,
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
      const cleanVersion = typeof agentVersion === "string" ? agentVersion.trim().slice(0, 32) : "";
      if (cleanVersion) {
        patch.agentVersion = cleanVersion;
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
        repairDeviceId: session.repairDeviceId ?? null,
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

  async cancelPendingApprovalRequestsForDevice(userUid: string, deviceId: string): Promise<number> {
    try {
      const now = new Date().toISOString();
      const cancelled = await db
        .update(approvalRequests)
        .set({
          status: "cancelled",
          resolvedAt: now,
          reason: "cancelled-by-full-policy",
        })
        .where(and(
          eq(approvalRequests.userUid, userUid),
          eq(approvalRequests.deviceId, deviceId),
          eq(approvalRequests.status, "pending"),
        ))
        .returning({ jobId: approvalRequests.jobId });

      for (const request of cancelled) {
        if (!request.jobId) continue;
        await db
          .update(jobs)
          .set({
            status: "cancelled",
            updatedAt: now,
            output: "Approval request cancelled because the device policy is full.",
          })
          .where(and(
            eq(jobs.userUid, userUid),
            eq(jobs.id, request.jobId),
            eq(jobs.status, "queued"),
          ));
      }
      return cancelled.length;
    } catch (error) {
      throwDbError("cancelPendingApprovalRequestsForDevice failed", error);
    }
  }

  async cancelPendingApprovalRequestsForFullPolicyDevices(): Promise<number> {
    try {
      const fullDevices = await db
        .select({ userUid: devices.userUid, id: devices.id })
        .from(devices)
        .where(eq(devices.policyMode, "full"));
      let total = 0;
      for (const device of fullDevices) {
        total += await this.cancelPendingApprovalRequestsForDevice(device.userUid, device.id);
      }
      return total;
    } catch (error) {
      throwDbError("cancelPendingApprovalRequestsForFullPolicyDevices failed", error);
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
    meta?: { duration?: ApprovalDuration; expiresAt?: string },
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(approvalRequests)
        .set({
          status,
          resolvedAt: now,
          ...(meta?.duration ? { duration: meta.duration } : {}),
          ...(meta?.expiresAt ? { expiresAt: meta.expiresAt } : {}),
        })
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
        expiresAt: token.expiresAt ?? null,
        rateLimitPerMin: token.rateLimitPerMin ?? 60,
        trustLevel: token.trustLevel ?? null,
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

      if (row.expiresAt !== null && Number.isFinite(Date.parse(row.expiresAt)) && Date.parse(row.expiresAt) <= Date.now()) {
        return undefined;
      }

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

  async updateMcpTokenTrustLevel(
    userUid: string,
    id: string,
    trustLevel: TrustLevel | null,
  ): Promise<McpClientTokenRecord | undefined> {
    try {
      const rows = await db
        .update(mcpTokens)
        .set({ trustLevel })
        .where(and(eq(mcpTokens.userUid, userUid), eq(mcpTokens.id, id)))
        .returning();
      return rows[0] ? mapTokenRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateMcpTokenTrustLevel failed", error);
    }
  }

  async updateMcpTokenRateLimit(
    userUid: string,
    id: string,
    rateLimitPerMin: number,
  ): Promise<McpClientTokenRecord | undefined> {
    try {
      const clamped = Math.max(5, Math.min(3000, Math.floor(rateLimitPerMin)));
      const rows = await db
        .update(mcpTokens)
        .set({ rateLimitPerMin: clamped })
        .where(and(eq(mcpTokens.userUid, userUid), eq(mcpTokens.id, id)))
        .returning();
      return rows[0] ? mapTokenRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateMcpTokenRateLimit failed", error);
    }
  }

  async updateMcpTokenTrustLevelByHash(
    userUid: string,
    tokenHash: string,
    trustLevel: TrustLevel | null,
  ): Promise<McpClientTokenRecord | undefined> {
    try {
      const rows = await db
        .update(mcpTokens)
        .set({ trustLevel })
        .where(
          and(
            eq(mcpTokens.userUid, userUid),
            eq(mcpTokens.tokenHash, tokenHash),
            eq(mcpTokens.status, "active"),
          ),
        )
        .returning();
      return rows[0] ? mapTokenRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateMcpTokenTrustLevelByHash failed", error);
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

  async listVaultSecrets(
    userUid: string,
    filters?: { pathPrefix?: string },
  ): Promise<SecretVaultRecord[]> {
    try {
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(eq(vaultSecrets.userUid, userUid))
        .orderBy(desc(vaultSecrets.updatedAt));
      const mapped = rows.map(mapVaultSecretRow);
      if (filters?.pathPrefix && filters.pathPrefix.trim() && filters.pathPrefix.trim() !== "/") {
        const prefix = fallbackVaultPath("prefix", filters.pathPrefix);
        return mapped.filter((s) => s.path === prefix || s.path.startsWith(`${prefix}/`));
      }
      return mapped;
    } catch (error) {
      throwDbError("listVaultSecrets failed", error);
    }
  }

  async getVaultSecret(userUid: string, id: string): Promise<SecretVaultRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .limit(1);
      return rows[0] ? mapVaultSecretRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getVaultSecret failed", error);
    }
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
      expiresAt?: string;
      createdByActor?: string;
      plaintextValue: string;
    },
  ): Promise<SecretVaultRecord> {
    try {
      const now = new Date().toISOString();
      const id = `sec-${crypto.randomUUID().slice(0, 8)}`;
      const encrypted = encryptSecretValue(input.plaintextValue);
      const cleanName = input.name.trim();
      const path = fallbackVaultPath(cleanName, input.path);
      const environmentPrefix = envPrefixOf(path);
      const allowedDeviceIds = [
        ...new Set(
          (input.allowedDeviceIds ?? (input.deviceId?.trim() ? [input.deviceId.trim()] : []))
            .map((d) => d.trim())
            .filter(Boolean),
        ),
      ];
      const isOneTime = Boolean(input.isOneTime);
      const expiresAt =
        input.expiresAt ??
        (isOneTime ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null);
      const createdBy = input.createdByActor?.trim() || "workspace-owner";

      const inserted = await db
        .insert(vaultSecrets)
        .values({
          id,
          userUid,
          name: cleanName,
          path,
          environmentPrefix,
          description: (input.description ?? "").trim(),
          scope: input.scope,
          deviceId: input.deviceId?.trim() || null,
          allowedDeviceIdsJson: allowedDeviceIds,
          serviceId: input.serviceId?.trim() || null,
          isOneTime,
          expiresAt,
          consumedAt: null,
          createdByActor: createdBy,
          version: 1,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedHint: encrypted.maskedHint,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await db.insert(vaultSecretVersions).values({
        id: `sv-${crypto.randomUUID().slice(0, 10)}`,
        secretId: id,
        userUid,
        version: 1,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        maskedHint: encrypted.maskedHint,
        createdBy,
        note: "Initial version",
        createdAt: now,
      });

      return mapVaultSecretRow(inserted[0]!);
    } catch (error) {
      throwDbError("createVaultSecret failed", error);
    }
  }

  async rotateVaultSecret(
    userUid: string,
    id: string,
    plaintextValue: string,
    meta?: { actor?: string; note?: string },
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
      const nextVersion = existing.version + 1;
      const encrypted = encryptSecretValue(plaintextValue);
      const actor = meta?.actor?.trim() || "workspace-owner";

      const updatedRows = await db
        .update(vaultSecrets)
        .set({
          version: nextVersion,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedHint: encrypted.maskedHint,
          consumedAt: null,
          updatedAt: now,
        })
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, id)))
        .returning();
      const row = updatedRows[0];
      if (!row) return undefined;

      await db.insert(vaultSecretVersions).values({
        id: `sv-${crypto.randomUUID().slice(0, 10)}`,
        secretId: row.id,
        userUid,
        version: nextVersion,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        maskedHint: encrypted.maskedHint,
        createdBy: actor,
        note: meta?.note?.trim() || `Rotated to v${nextVersion}`,
        createdAt: now,
      });

      return mapVaultSecretRow(row);
    } catch (error) {
      throwDbError("rotateVaultSecret failed", error);
    }
  }

  async listVaultSecretVersions(
    userUid: string,
    secretId: string,
  ): Promise<SecretVaultVersionRecord[]> {
    try {
      const rows = await db
        .select({
          id: vaultSecretVersions.id,
          secretId: vaultSecretVersions.secretId,
          version: vaultSecretVersions.version,
          maskedHint: vaultSecretVersions.maskedHint,
          createdBy: vaultSecretVersions.createdBy,
          note: vaultSecretVersions.note,
          createdAt: vaultSecretVersions.createdAt,
        })
        .from(vaultSecretVersions)
        .where(and(eq(vaultSecretVersions.userUid, userUid), eq(vaultSecretVersions.secretId, secretId)))
        .orderBy(desc(vaultSecretVersions.version));
      return rows.map((row) => ({
        id: row.id,
        secretId: row.secretId,
        version: row.version,
        maskedHint: row.maskedHint,
        createdBy: row.createdBy,
        ...(row.note ? { note: row.note } : {}),
        createdAt: row.createdAt,
      }));
    } catch (error) {
      throwDbError("listVaultSecretVersions failed", error);
    }
  }

  async rollbackVaultSecret(
    userUid: string,
    secretId: string,
    targetVersion: number,
    actor = "workspace-owner",
  ): Promise<SecretVaultRecord | undefined> {
    try {
      const [current] = await db
        .select()
        .from(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, secretId)))
        .limit(1);
      if (!current) return undefined;

      const [hist] = await db
        .select()
        .from(vaultSecretVersions)
        .where(
          and(
            eq(vaultSecretVersions.userUid, userUid),
            eq(vaultSecretVersions.secretId, secretId),
            eq(vaultSecretVersions.version, targetVersion),
          ),
        )
        .limit(1);
      if (!hist) return undefined;

      const now = new Date().toISOString();
      const nextVersion = current.version + 1;
      const updatedRows = await db
        .update(vaultSecrets)
        .set({
          version: nextVersion,
          ciphertext: hist.ciphertext,
          iv: hist.iv,
          authTag: hist.authTag,
          maskedHint: hist.maskedHint,
          consumedAt: null,
          updatedAt: now,
        })
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, secretId)))
        .returning();
      const updated = updatedRows[0];
      if (!updated) return undefined;

      await db.insert(vaultSecretVersions).values({
        id: `sv-${crypto.randomUUID().slice(0, 10)}`,
        secretId,
        userUid,
        version: nextVersion,
        ciphertext: hist.ciphertext,
        iv: hist.iv,
        authTag: hist.authTag,
        maskedHint: hist.maskedHint,
        createdBy: actor,
        note: `Rollback to v${targetVersion}`,
        createdAt: now,
      });

      return mapVaultSecretRow(updated);
    } catch (error) {
      throwDbError("rollbackVaultSecret failed", error);
    }
  }

  async resolveVaultSecretByPath(
    userUid: string,
    path: string,
    options?: { consumeIfOneTime?: boolean },
  ): Promise<{ secret: SecretVaultRecord; value: string } | undefined> {
    let row: typeof vaultSecrets.$inferSelect | undefined;
    try {
      const normalized = fallbackVaultPath("secret", path);
      const rows = await db
        .select()
        .from(vaultSecrets)
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.path, normalized)))
        .orderBy(desc(vaultSecrets.updatedAt))
        .limit(1);
      row = rows[0];
    } catch (error) {
      throwDbError("resolveVaultSecretByPath failed", error);
    }
    if (!row) return undefined;
    const record = mapVaultSecretRow(row);
    const value = decryptSecretValue({
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
    });
    if (options?.consumeIfOneTime && row.isOneTime) {
      const now = new Date().toISOString();
      await db
        .update(vaultSecrets)
        .set({ consumedAt: now, updatedAt: now })
        .where(and(eq(vaultSecrets.userUid, userUid), eq(vaultSecrets.id, row.id)));
      record.consumedAt = now;
    }
    return { secret: record, value };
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

  // --- Vault Secret Requests (keep keys out of chat) ---

  async listSecretRequests(
    userUid: string,
    status?: string,
  ): Promise<SecretRequestRecord[]> {
    try {
      const rows = await db
        .select()
        .from(vaultSecretRequests)
        .where(eq(vaultSecretRequests.userUid, userUid))
        .orderBy(desc(vaultSecretRequests.createdAt));
      const mapped = rows.map(mapSecretRequestRow);
      if (status && status !== "all") {
        return mapped.filter((r) => r.status === status);
      }
      return mapped;
    } catch (error) {
      throwDbError("listSecretRequests failed", error);
    }
  }

  async getSecretRequest(
    userUid: string,
    id: string,
  ): Promise<SecretRequestRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(vaultSecretRequests)
        .where(and(eq(vaultSecretRequests.userUid, userUid), eq(vaultSecretRequests.id, id)))
        .limit(1);
      return rows[0] ? mapSecretRequestRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getSecretRequest failed", error);
    }
  }

  async createSecretRequest(
    userUid: string,
    input: {
      name: string;
      path: string;
      description?: string;
      scope?: SecretScope;
      allowedDeviceIds?: string[];
      isOneTime?: boolean;
      requestedBy: string;
      ttlHours?: number;
    },
  ): Promise<SecretRequestRecord> {
    try {
      const now = Date.now();
      const id = `sreq-${crypto.randomUUID().slice(0, 10)}`;
      const expiresAt = new Date(now + (input.ttlHours ?? 24) * 60 * 60 * 1000).toISOString();
      const inserted = await db
        .insert(vaultSecretRequests)
        .values({
          id,
          userUid,
          name: input.name.trim(),
          path: fallbackVaultPath(input.name, input.path),
          description: (input.description ?? "").trim(),
          scope: input.scope ?? "workspace",
          allowedDeviceIdsJson: input.allowedDeviceIds ?? [],
          isOneTime: Boolean(input.isOneTime),
          status: "pending",
          requestedBy: input.requestedBy.trim() || "mcp-client",
          secretId: null,
          expiresAt,
          createdAt: new Date(now).toISOString(),
          fulfilledAt: null,
        })
        .returning();
      return mapSecretRequestRow(inserted[0]!);
    } catch (error) {
      throwDbError("createSecretRequest failed", error);
    }
  }

  async fulfillSecretRequest(
    userUid: string,
    id: string,
    secretId: string,
  ): Promise<SecretRequestRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(vaultSecretRequests)
        .set({ status: "fulfilled", secretId, fulfilledAt: now })
        .where(
          and(
            eq(vaultSecretRequests.userUid, userUid),
            eq(vaultSecretRequests.id, id),
            eq(vaultSecretRequests.status, "pending"),
          ),
        )
        .returning();
      return rows[0] ? mapSecretRequestRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("fulfillSecretRequest failed", error);
    }
  }

  async cancelSecretRequest(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .update(vaultSecretRequests)
        .set({ status: "cancelled" })
        .where(and(eq(vaultSecretRequests.userUid, userUid), eq(vaultSecretRequests.id, id)))
        .returning({ id: vaultSecretRequests.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("cancelSecretRequest failed", error);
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
      targetType: (row.targetType as TriggerTargetType) || "none",
      eventFilter:
        row.eventFilterJson && typeof row.eventFilterJson === "object" ? row.eventFilterJson : {},
      retryMax: Number(row.retryMax) || 3,
      triggerCount: row.triggerCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.accountId !== null) rec.accountId = row.accountId;
    if (row.targetActionId !== null) rec.targetActionId = row.targetActionId;
    if (row.targetUrl !== null) rec.targetUrl = row.targetUrl;
    if (row.targetDeviceId !== null) rec.targetDeviceId = row.targetDeviceId;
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
    if (row.stdioCommand !== null) rec.stdioCommand = row.stdioCommand;
    if (Array.isArray(row.stdioArgs)) rec.stdioArgs = row.stdioArgs;
    if (row.stdioCwd !== null) rec.stdioCwd = row.stdioCwd;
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
    filters?: { deviceId?: string; kind?: string },
  ): Promise<ServiceConnectionRecord[]> {
    try {
      const conditions = [eq(serviceConnections.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(serviceConnections.deviceId, filters.deviceId));
      }
      if (filters?.kind && filters.kind !== "all") {
        conditions.push(eq(serviceConnections.kind, filters.kind));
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
          deviceId: input.deviceId?.trim() || null,
          transport: input.transport,
          endpointUrl: input.endpointUrl.trim(),
          stdioCommand: input.stdioCommand?.trim() || null,
          stdioArgs: Array.isArray(input.stdioArgs) ? input.stdioArgs : null,
          stdioCwd: input.stdioCwd?.trim() || null,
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
      if (patch.deviceId !== undefined) setData.deviceId = patch.deviceId?.trim() || null;
      if (patch.transport !== undefined) setData.transport = patch.transport;
      if (patch.endpointUrl !== undefined) setData.endpointUrl = patch.endpointUrl.trim();
      if (patch.stdioCommand !== undefined) setData.stdioCommand = patch.stdioCommand?.trim() || null;
      if (patch.stdioArgs !== undefined) setData.stdioArgs = Array.isArray(patch.stdioArgs) ? patch.stdioArgs : null;
      if (patch.stdioCwd !== undefined) setData.stdioCwd = patch.stdioCwd?.trim() || null;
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
      lastStatus: (row.lastStatus as SshConnectionStatus) || "unknown",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.deviceId) rec.deviceId = row.deviceId;
    if (row.lastMessage) rec.lastMessage = row.lastMessage;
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

  // --- Workspace & Device 5-Level Trust Settings ---

  async getWorkspaceTrustLevel(userUid: string): Promise<TrustLevel> {
    try {
      const rows = await db
        .select({ trustLevel: workspaceSettings.trustLevel })
        .from(workspaceSettings)
        .where(eq(workspaceSettings.userUid, userUid))
        .limit(1);
      const val = rows[0]?.trustLevel;
      if (val === 1 || val === 2 || val === 3 || val === 4 || val === 5) return val;
      return 3;
    } catch (error) {
      throwDbError("getWorkspaceTrustLevel failed", error);
    }
  }

  async setWorkspaceTrustLevel(userUid: string, level: TrustLevel): Promise<TrustLevel> {
    try {
      const now = new Date().toISOString();
      await db
        .insert(workspaceSettings)
        .values({
          userUid,
          trustLevel: level,
          allowedRoots: [],
          allowedRootsMode: "paths",
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: workspaceSettings.userUid,
          set: { trustLevel: level, updatedAt: now },
        });
      return level;
    } catch (error) {
      throwDbError("setWorkspaceTrustLevel failed", error);
    }
  }

  async getWorkspaceAllowedRoots(userUid: string): Promise<{ allowedRoots: string[]; mode: "all" | "paths" }> {
    try {
      const rows = await db
        .select({ allowedRoots: workspaceSettings.allowedRoots, mode: workspaceSettings.allowedRootsMode })
        .from(workspaceSettings)
        .where(eq(workspaceSettings.userUid, userUid))
        .limit(1);
      const row = rows[0];
      if (!row) {
        // No persisted workspace policy means no implicit filesystem-wide grant.
        // Enrollment applies the platform's scoped read-only defaults instead.
        return { allowedRoots: [], mode: "paths" };
      }
      const mode: "all" | "paths" = row.mode === "all" ? "all" : "paths";
      const roots = Array.isArray(row.allowedRoots)
        ? row.allowedRoots.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
        : [];
      return { allowedRoots: roots, mode };
    } catch (error) {
      throwDbError("getWorkspaceAllowedRoots failed", error);
    }
  }

  async setWorkspaceAllowedRoots(
    userUid: string,
    input: { allowedRoots?: string[]; mode?: "all" | "paths" },
  ): Promise<{ allowedRoots: string[]; mode: "all" | "paths" }> {
    const mode: "all" | "paths" = input.mode === "all" ? "all" : "paths";
    const allowedRoots = Array.isArray(input.allowedRoots)
      ? [...new Set(input.allowedRoots.map((s) => s.trim()).filter(Boolean))]
      : [];
    if (mode === "paths" && allowedRoots.length === 0) {
      throw new Error("allowed-roots-empty");
    }
    const persistedRoots = mode === "all" && allowedRoots.length === 0 ? ["/"] : allowedRoots;
    try {
      const now = new Date().toISOString();
      await db
        .insert(workspaceSettings)
        .values({ userUid, allowedRoots: persistedRoots, allowedRootsMode: mode, updatedAt: now })
        .onConflictDoUpdate({
          target: workspaceSettings.userUid,
          set: { allowedRoots: persistedRoots, allowedRootsMode: mode, updatedAt: now },
        });
      return { allowedRoots: persistedRoots, mode };
    } catch (error) {
      throwDbError("setWorkspaceAllowedRoots failed", error);
    }
  }

  async updateDeviceTrustLevel(
    userUid: string,
    deviceId: string,
    trustLevel: TrustLevel | null,
    policy?: DevicePolicyConfig,
  ): Promise<DeviceRecord | undefined> {
    try {
      const patch: Partial<typeof devices.$inferInsert> = {
        trustLevel,
      };
      if (policy) {
        patch.policyMode = policy.mode;
        patch.shellEnabled = policy.shellEnabled;
        patch.allowedPaths = policy.allowedPaths;
        patch.blockedCommands = policy.blockedCommands;
        patch.requireApprovalFor = policy.requireApprovalFor;
      }
      const rows = await db
        .update(devices)
        .set(patch)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, deviceId)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateDeviceTrustLevel failed", error);
    }
  }

  // --- Approval Grants (1h / always per device) ---

  async listApprovalGrants(
    userUid: string,
    deviceId?: string,
  ): Promise<ApprovalGrantRecord[]> {
    try {
      const conditions = [eq(approvalGrants.userUid, userUid)];
      if (deviceId) conditions.push(eq(approvalGrants.deviceId, deviceId));
      const rows = await db
        .select()
        .from(approvalGrants)
        .where(and(...conditions))
        .orderBy(desc(approvalGrants.createdAt));
      return rows.map(mapApprovalGrantRow);
    } catch (error) {
      throwDbError("listApprovalGrants failed", error);
    }
  }

  async createApprovalGrant(
    userUid: string,
    input: {
      deviceId: string;
      deviceName: string;
      toolName: string;
      risk: OperationRisk;
      duration: Exclude<ApprovalDuration, "once">;
      commandPattern?: string;
      grantedBy: string;
      expiresAt?: string;
    },
  ): Promise<ApprovalGrantRecord> {
    try {
      const id = `agr-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const inserted = await db
        .insert(approvalGrants)
        .values({
          id,
          userUid,
          deviceId: input.deviceId,
          deviceName: input.deviceName,
          toolName: input.toolName,
          risk: input.risk,
          duration: input.duration,
          commandPattern: input.commandPattern ?? null,
          grantedBy: input.grantedBy,
          createdAt: now,
          expiresAt: input.expiresAt ?? null,
          revokedAt: null,
          status: "active",
        })
        .returning();
      return mapApprovalGrantRow(inserted[0]!);
    } catch (error) {
      throwDbError("createApprovalGrant failed", error);
    }
  }

  async revokeApprovalGrant(userUid: string, id: string): Promise<ApprovalGrantRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(approvalGrants)
        .set({ status: "revoked", revokedAt: now })
        .where(and(eq(approvalGrants.userUid, userUid), eq(approvalGrants.id, id)))
        .returning();
      return rows[0] ? mapApprovalGrantRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("revokeApprovalGrant failed", error);
    }
  }

  // --- Human-Confirmed Schedules ---

  async listSchedules(userUid: string, status?: string): Promise<ScheduleRecord[]> {
    try {
      const conditions = [eq(schedules.userUid, userUid)];
      if (status && status !== "all") {
        conditions.push(eq(schedules.status, status));
      }
      const rows = await db
        .select()
        .from(schedules)
        .where(and(...conditions))
        .orderBy(desc(schedules.createdAt));
      return rows.map(mapScheduleRow);
    } catch (error) {
      throwDbError("listSchedules failed", error);
    }
  }

  async getSchedule(userUid: string, id: string): Promise<ScheduleRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(schedules)
        .where(and(eq(schedules.userUid, userUid), eq(schedules.id, id)))
        .limit(1);
      return rows[0] ? mapScheduleRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getSchedule failed", error);
    }
  }

  async insertSchedule(
    userUid: string,
    input: {
      name: string;
      deviceId: string;
      deviceName: string;
      toolName: string;
      risk: OperationRisk;
      command?: string;
      path?: string;
      summary: string;
      secretRefs: string[];
      kind: ScheduleKind;
      expression: string;
      timezone: string;
      status: ScheduleStatus;
      createdByActor: string;
      nextRunAt?: string | null;
      confirmedAt?: string | null;
      confirmedByUid?: string | null;
    },
  ): Promise<ScheduleRecord> {
    try {
      const id = `sch-${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const inserted = await db
        .insert(schedules)
        .values({
          id,
          userUid,
          name: input.name.trim(),
          deviceId: input.deviceId,
          deviceName: input.deviceName,
          toolName: input.toolName,
          risk: input.risk,
          command: input.command ?? null,
          path: input.path ?? null,
          summary: input.summary,
          secretRefsJson: input.secretRefs,
          kind: input.kind,
          expression: input.expression,
          timezone: input.timezone,
          status: input.status,
          createdByActor: input.createdByActor,
          confirmedAt: input.confirmedAt ?? null,
          confirmedByUid: input.confirmedByUid ?? null,
          lastRunAt: null,
          nextRunAt: input.nextRunAt ?? null,
          lastOutcome: null,
          missedCount: 0,
          lastJobId: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return mapScheduleRow(inserted[0]!);
    } catch (error) {
      throwDbError("insertSchedule failed", error);
    }
  }

  async updateSchedule(
    userUid: string,
    id: string,
    patch: {
      status?: ScheduleStatus;
      confirmedAt?: string | null;
      confirmedByUid?: string | null;
      lastRunAt?: string | null;
      nextRunAt?: string | null;
      lastOutcome?: ScheduleOutcome | null;
      missedCount?: number;
      lastJobId?: string | null;
      name?: string;
      expression?: string;
      timezone?: string;
      kind?: ScheduleKind;
      secretRefs?: string[];
    },
  ): Promise<ScheduleRecord | undefined> {
    try {
      const updateSet: Partial<typeof schedules.$inferInsert> = {
        updatedAt: new Date().toISOString(),
      };
      if (patch.status !== undefined) updateSet.status = patch.status;
      if (patch.confirmedAt !== undefined) updateSet.confirmedAt = patch.confirmedAt;
      if (patch.confirmedByUid !== undefined) updateSet.confirmedByUid = patch.confirmedByUid;
      if (patch.lastRunAt !== undefined) updateSet.lastRunAt = patch.lastRunAt;
      if (patch.nextRunAt !== undefined) updateSet.nextRunAt = patch.nextRunAt;
      if (patch.lastOutcome !== undefined) updateSet.lastOutcome = patch.lastOutcome;
      if (patch.missedCount !== undefined) updateSet.missedCount = patch.missedCount;
      if (patch.lastJobId !== undefined) updateSet.lastJobId = patch.lastJobId;
      if (patch.name !== undefined) updateSet.name = patch.name;
      if (patch.expression !== undefined) updateSet.expression = patch.expression;
      if (patch.timezone !== undefined) updateSet.timezone = patch.timezone;
      if (patch.kind !== undefined) updateSet.kind = patch.kind;
      if (patch.secretRefs !== undefined) updateSet.secretRefsJson = patch.secretRefs;

      const rows = await db
        .update(schedules)
        .set(updateSet)
        .where(and(eq(schedules.userUid, userUid), eq(schedules.id, id)))
        .returning();
      return rows[0] ? mapScheduleRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateSchedule failed", error);
    }
  }

  async deleteSchedule(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(schedules)
        .where(and(eq(schedules.userUid, userUid), eq(schedules.id, id)))
        .returning({ id: schedules.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteSchedule failed", error);
    }
  }

  async listAllDueSchedules(nowIso: string): Promise<Array<{ userUid: string; schedule: ScheduleRecord }>> {
    try {
      const rows = await db
        .select()
        .from(schedules)
        .where(and(eq(schedules.status, "active"), lt(schedules.nextRunAt, nowIso)));
      return rows.map((row) => ({ userUid: row.userUid, schedule: mapScheduleRow(row) }));
    } catch (error) {
      throwDbError("listAllDueSchedules failed", error);
    }
  }
}
