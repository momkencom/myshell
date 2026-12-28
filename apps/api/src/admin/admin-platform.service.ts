import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { DeviceMode, OperationRisk } from "@myshell/contracts";
import {
  adminAuditEvents,
  appExecutionLogs,
  appInstallations,
  approvalRequests,
  auditEvents,
  authSessions,
  db,
  devices,
  envVariables,
  getSqliteFilePath,
  getVaultKeySource,
  jobs,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  mcpTokens,
  pairingSessions,
  platformOAuthConfigs,
  serviceConnections,
  sqliteDatabase,
  users,
  vaultSecrets,
  subscriptions,
} from "@myshell/database";
import { listOAuthProviderStatuses } from "../services/app-oauth.js";
import {
  computeDeviceResourceAlerts,
  computeOperationalStatus,
  type AdminStreamSnapshot,
} from "./admin-stream.js";

function resolveSqliteFileSizeBytes(): { dbPath: string; dbSizeBytes: number } {
  const candidates = [
    process.env["DATABASE_URL"]?.replace(/^file:/, ""),
    path.resolve(process.cwd(), "data/myshell.sqlite"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      const stat = fs.statSync(candidate);
      let walSize = 0;
      try {
        walSize = fs.statSync(`${candidate}-wal`).size;
      } catch {
        walSize = 0;
      }
      return { dbPath: path.basename(candidate), dbSizeBytes: stat.size + walSize };
    } catch {
      // try next
    }
  }
  return { dbPath: "myshell.sqlite", dbSizeBytes: 0 };
}

export async function getAdminPlatformOverview(liveDeviceIds: Set<string>) {
  const nowIso = new Date().toISOString();
  const [
    allUsers,
    allDevices,
    allSessions,
    allServices,
    allExecLogs,
    allApprovals,
    allMcpTokens,
    allAudit,
    allAdminAudit,
    allVaultSecrets,
    allEnvVars,
    allJobs,
    allPairing,
    allOAuthConfigs,
    allMarketplaceItems,
    allMarketplaceTools,
    allInstallations,
  ] = await Promise.all([
    db.select({ uid: users.uid, role: users.role }).from(users),
    db.select({ id: devices.id, status: devices.status }).from(devices),
    db.select({ id: authSessions.id, expiresAt: authSessions.expiresAt }).from(authSessions),
    db.select({ id: serviceConnections.id, status: serviceConnections.status }).from(serviceConnections),
    db.select({ id: appExecutionLogs.id, status: appExecutionLogs.status }).from(appExecutionLogs),
    db.select({ id: approvalRequests.id, status: approvalRequests.status }).from(approvalRequests),
    db.select({ id: mcpTokens.id, status: mcpTokens.status }).from(mcpTokens),
    db.select({ id: auditEvents.id, decision: auditEvents.decision }).from(auditEvents),
    db.select({ id: adminAuditEvents.id }).from(adminAuditEvents),
    db.select({ id: vaultSecrets.id }).from(vaultSecrets),
    db.select({ id: envVariables.id, isSecret: envVariables.isSecret }).from(envVariables),
    db.select({ id: jobs.id, status: jobs.status }).from(jobs),
    db.select({ id: pairingSessions.id, status: pairingSessions.status }).from(pairingSessions),
    db.select({ appId: platformOAuthConfigs.appId }).from(platformOAuthConfigs),
    db.select({ id: marketplaceAppCatalog.id, isPublished: marketplaceAppCatalog.isPublished, featured: marketplaceAppCatalog.featured }).from(marketplaceAppCatalog),
    db.select({ id: marketplaceAppToolDefinitions.id }).from(marketplaceAppToolDefinitions),
    db.select({ id: appInstallations.id, enabled: appInstallations.enabled }).from(appInstallations),
  ]);

  const activeSessions = allSessions.filter((s) => s.expiresAt > nowIso).length;
  const oauthStatuses = listOAuthProviderStatuses();
  const { dbPath, dbSizeBytes } = resolveSqliteFileSizeBytes();

  return {
    generatedAt: nowIso,
    users: {
      total: allUsers.length,
      admins: allUsers.filter((u) => u.role === "admin").length,
      members: allUsers.filter((u) => u.role !== "admin").length,
      activeSessions,
    },
    devices: {
      total: allDevices.length,
      online: allDevices.filter((d) => d.status === "online").length,
      offline: allDevices.filter((d) => d.status === "offline").length,
      revoked: allDevices.filter((d) => d.status === "revoked").length,
      liveTunnels: allDevices.filter((d) => liveDeviceIds.has(d.id)).length,
    },
    services: {
      total: allServices.length,
      healthy: allServices.filter((s) => s.status === "healthy").length,
      unreachable: allServices.filter((s) => s.status === "unreachable" || s.status === "error").length,
    },
    executions: {
      total: allExecLogs.length,
      success: allExecLogs.filter((l) => l.status === "success").length,
      error: allExecLogs.filter((l) => l.status === "error").length,
      denied: allExecLogs.filter((l) => l.status === "denied").length,
      approvalRequired: allExecLogs.filter((l) => l.status === "approval-required").length,
    },
    security: {
      pendingApprovals: allApprovals.filter((a) => a.status === "pending").length,
      totalApprovals: allApprovals.length,
      activeMcpTokens: allMcpTokens.filter((t) => t.status === "active").length,
      revokedMcpTokens: allMcpTokens.filter((t) => t.status === "revoked").length,
      auditEvents: allAudit.length + allAdminAudit.length,
      deniedOps: allAudit.filter((a) => a.decision === "denied").length,
      vaultSecrets: allVaultSecrets.length,
      envVars: allEnvVars.length,
      secretEnvVars: allEnvVars.filter((e) => e.isSecret).length,
    },
    jobs: {
      total: allJobs.length,
      running: allJobs.filter((j) => j.status === "running").length,
      queued: allJobs.filter((j) => j.status === "queued").length,
      activePairingCodes: allPairing.filter((p) => p.status === "pending").length,
    },
    system: {
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      dbPath,
      dbSizeBytes,
      vaultKeyConfigured: Boolean(process.env["MYSHELL_VAULT_KEY"]?.trim()),
      vaultKeySource: getVaultKeySource(),
      oauthConfiguredCount: oauthStatuses.filter((p) => p.configured).length,
      oauthTotalCount: oauthStatuses.length,
      oauthProviders: oauthStatuses,
      marketplace: {
        catalogTotal: allMarketplaceItems.length,
        catalogPublished: allMarketplaceItems.filter((item) => item.isPublished).length,
        catalogFeatured: allMarketplaceItems.filter((item) => item.featured).length,
        installationsTotal: allInstallations.length,
        installationsActive: allInstallations.filter((inst) => inst.enabled).length,
      },
      tableCounts: {
        users: allUsers.length,
        auth_sessions: allSessions.length,
        devices: allDevices.length,
        service_connections: allServices.length,
        approval_requests: allApprovals.length,
        mcp_tokens: allMcpTokens.length,
        audit_events: allAudit.length,
        admin_audit_events: allAdminAudit.length,
        vault_secrets: allVaultSecrets.length,
        env_variables: allEnvVars.length,
        jobs: allJobs.length,
        platform_oauth_configs: allOAuthConfigs.length,
        marketplace_app_catalog: allMarketplaceItems.length,
        marketplace_app_tool_definitions: allMarketplaceTools.length,
        app_installations: allInstallations.length,
      },
    },
  };
}

export async function listAllAdminDevices(
  liveDeviceIds: Set<string>,
  latencyByDevice?: Map<string, { lastLatencyMs?: number; samples: number[] }>,
) {
  const [deviceRows, userRows] = await Promise.all([
    db.select().from(devices).orderBy(desc(devices.lastHeartbeatAt)),
    db.select({ uid: users.uid, email: users.email, displayName: users.displayName }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u]));
  return deviceRows.map((row) => {
    const owner = ownerMap.get(row.userUid);
    const live = liveDeviceIds.has(row.id);
    const latency = live ? latencyByDevice?.get(row.id) : undefined;
    return {
      id: row.id,
      userUid: row.userUid,
      ownerEmail: owner?.email ?? row.userUid,
      ownerName: owner?.displayName ?? null,
      name: row.name,
      hostname: row.hostname,
      platform: row.platform,
      status: row.status,
      agentVersion: row.agentVersion,
      region: row.region,
      lastHeartbeatAt: row.lastHeartbeatAt,
      enrolledAt: row.enrolledAt,
      policyMode: row.policyMode as DeviceMode,
      shellEnabled: Boolean(row.shellEnabled),
      liveTunnelConnected: live,
      ...(latency?.lastLatencyMs !== undefined ? { tunnelLatencyMs: latency.lastLatencyMs } : {}),
      ...(latency && latency.samples.length > 0 ? { tunnelLatencyHistory: latency.samples } : {}),
      metrics: row.metricsJson ?? null,
    };
  });
}

export async function updateAdminDevicePolicy(input: {
  actorUid: string;
  deviceId: string;
  mode: DeviceMode;
  shellEnabled?: boolean;
}) {
  const existing = await db
    .select()
    .from(devices)
    .where(eq(devices.id, input.deviceId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  const shellEnabled = input.mode === "read-only" ? false : Boolean(input.shellEnabled ?? row.shellEnabled);
  await db
    .update(devices)
    .set({
      policyMode: input.mode,
      shellEnabled,
    })
    .where(eq(devices.id, input.deviceId));

  if (input.mode === "full") {
    const now = new Date().toISOString();
    const cancelled = await db
      .update(approvalRequests)
      .set({
        status: "cancelled",
        resolvedAt: now,
        reason: "Device policy is Full; approval is no longer required.",
      })
      .where(and(
        eq(approvalRequests.userUid, row.userUid),
        eq(approvalRequests.deviceId, row.id),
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
          eq(jobs.userUid, row.userUid),
          eq(jobs.id, request.jobId),
          eq(jobs.status, "queued"),
        ));
    }
  }

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: new Date().toISOString(),
    deviceId: row.id,
    deviceName: row.name,
    toolGroup: "admin",
    action: "device.policy_override",
    risk: "privileged",
    decision: "permitted",
    reason: `super-admin(${input.actorUid}):mode=${input.mode};shell=${shellEnabled}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, policyMode: input.mode, shellEnabled };
}

export async function revokeAdminDevice(input: { actorUid: string; deviceId: string }) {
  const existing = await db
    .select()
    .from(devices)
    .where(eq(devices.id, input.deviceId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  await db
    .update(devices)
    .set({ status: "revoked", shellEnabled: false, policyMode: "read-only" })
    .where(eq(devices.id, input.deviceId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: new Date().toISOString(),
    deviceId: row.id,
    deviceName: row.name,
    toolGroup: "admin",
    action: "device.revoke",
    risk: "destructive",
    decision: "permitted",
    reason: `revoked-by-super-admin(${input.actorUid})`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, status: "revoked" };
}

export async function listAllAdminSessions() {
  const nowIso = new Date().toISOString();
  const [sessionRows, userRows] = await Promise.all([
    db
      .select({
        id: authSessions.id,
        userUid: authSessions.userUid,
        expiresAt: authSessions.expiresAt,
        createdAt: authSessions.createdAt,
      })
      .from(authSessions)
      .orderBy(desc(authSessions.createdAt))
      .limit(200),
    db.select({ uid: users.uid, email: users.email, displayName: users.displayName, role: users.role }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u]));
  return sessionRows.map((s) => {
    const owner = ownerMap.get(s.userUid);
    return {
      id: s.id,
      userUid: s.userUid,
      userEmail: owner?.email ?? s.userUid,
      userName: owner?.displayName ?? null,
      userRole: owner?.role ?? "member",
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      active: s.expiresAt > nowIso,
    };
  });
}

export async function revokeAdminSession(sessionId: string): Promise<boolean> {
  const deleted = await db
    .delete(authSessions)
    .where(eq(authSessions.id, sessionId))
    .returning({ id: authSessions.id });
  return deleted.length > 0;
}

export async function revokeAllUserSessions(targetUid: string): Promise<number> {
  const deleted = await db
    .delete(authSessions)
    .where(eq(authSessions.userUid, targetUid))
    .returning({ id: authSessions.id });
  return deleted.length;
}

export async function listAllAdminExecutionLogs(filters?: {
  source?: string;
  status?: string;
  limit?: number;
}) {
  const conditions = [];
  if (filters?.source && filters.source !== "all") {
    conditions.push(eq(appExecutionLogs.source, filters.source));
  }
  if (filters?.status && filters.status !== "all") {
    conditions.push(eq(appExecutionLogs.status, filters.status));
  }
  const safeLimit = Math.min(250, Math.max(1, filters?.limit ?? 100));
  const [rows, userRows] = await Promise.all([
    conditions.length > 0
      ? db
          .select()
          .from(appExecutionLogs)
          .where(and(...conditions))
          .orderBy(desc(appExecutionLogs.createdAt))
          .limit(safeLimit)
      : db.select().from(appExecutionLogs).orderBy(desc(appExecutionLogs.createdAt)).limit(safeLimit),
    db.select({ uid: users.uid, email: users.email }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u.email]));
  return rows.map((r) => ({
    id: r.id,
    ownerEmail: ownerMap.get(r.userUid) ?? r.userUid,
    appId: r.appId,
    accountLabel: r.accountLabel,
    actionId: r.actionId,
    source: r.source,
    risk: r.risk as OperationRisk,
    status: r.status,
    httpStatus: r.httpStatus,
    durationMs: r.durationMs,
    actor: r.actor,
    paramsSummary: r.paramsSummary,
    outputPreview: r.outputPreview,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt,
  }));
}

export async function listAllAdminPlatformAudit(limit = 120) {
  const safeLimit = Math.min(250, Math.max(1, limit));
  const [events, roleEvents, userRows] = await Promise.all([
    db.select().from(auditEvents).orderBy(desc(auditEvents.timestamp)).limit(safeLimit),
    db.select().from(adminAuditEvents).orderBy(desc(adminAuditEvents.createdAt)).limit(safeLimit),
    db.select({ uid: users.uid, email: users.email }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u.email]));
  return {
    auditEvents: events.map((e) => ({
      ...e,
      ownerEmail: ownerMap.get(e.userUid) ?? e.userUid,
    })),
    roleEvents: roleEvents.map((e) => ({
      ...e,
      actorEmail: ownerMap.get(e.actorUid) ?? e.actorUid,
      targetEmail: ownerMap.get(e.targetUid) ?? e.targetUid,
    })),
  };
}

export async function listAllAdminSecurity() {
  const [approvals, tokens, secrets, envs, userRows] = await Promise.all([
    db.select().from(approvalRequests).orderBy(desc(approvalRequests.createdAt)).limit(150),
    db
      .select({
        id: mcpTokens.id,
        userUid: mcpTokens.userUid,
        name: mcpTokens.name,
        prefix: mcpTokens.prefix,
        scopes: mcpTokens.scopes,
        createdAt: mcpTokens.createdAt,
        lastUsedAt: mcpTokens.lastUsedAt,
        revokedAt: mcpTokens.revokedAt,
        status: mcpTokens.status,
      })
      .from(mcpTokens)
      .orderBy(desc(mcpTokens.createdAt))
      .limit(150),
    db
      .select({
        id: vaultSecrets.id,
        userUid: vaultSecrets.userUid,
        name: vaultSecrets.name,
        scope: vaultSecrets.scope,
        version: vaultSecrets.version,
        maskedHint: vaultSecrets.maskedHint,
        updatedAt: vaultSecrets.updatedAt,
      })
      .from(vaultSecrets)
      .orderBy(desc(vaultSecrets.updatedAt))
      .limit(150),
    db
      .select({
        id: envVariables.id,
        userUid: envVariables.userUid,
        key: envVariables.key,
        isSecret: envVariables.isSecret,
        scope: envVariables.scope,
        syncDirection: envVariables.syncDirection,
        syncStatus: envVariables.syncStatus,
        updatedAt: envVariables.updatedAt,
      })
      .from(envVariables)
      .orderBy(desc(envVariables.updatedAt))
      .limit(150),
    db.select({ uid: users.uid, email: users.email }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u.email]));

  return {
    approvals: approvals.map((a) => ({
      id: a.id,
      ownerEmail: ownerMap.get(a.userUid) ?? a.userUid,
      createdAt: a.createdAt,
      resolvedAt: a.resolvedAt,
      deviceId: a.deviceId,
      deviceName: a.deviceName,
      toolName: a.toolName,
      risk: a.risk,
      command: a.command,
      requestedBy: a.requestedBy,
      status: a.status,
      reason: a.reason,
    })),
    mcpTokens: tokens.map((t) => ({
      ...t,
      ownerEmail: ownerMap.get(t.userUid) ?? t.userUid,
    })),
    vaultSecrets: secrets.map((s) => ({
      ...s,
      ownerEmail: ownerMap.get(s.userUid) ?? s.userUid,
    })),
    envVariables: envs.map((e) => ({
      ...e,
      ownerEmail: ownerMap.get(e.userUid) ?? e.userUid,
    })),
  };
}

export async function resolveAdminApproval(input: {
  actorUid: string;
  approvalId: string;
  resolution: "approved" | "rejected";
}) {
  const existing = await db
    .select()
    .from(approvalRequests)
    .where(eq(approvalRequests.id, input.approvalId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;
  const now = new Date().toISOString();
  await db
    .update(approvalRequests)
    .set({ status: input.resolution, resolvedAt: now })
    .where(eq(approvalRequests.id, input.approvalId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolGroup: "admin",
    action: input.resolution === "approved" ? "approval.admin_grant" : "approval.admin_reject",
    risk: row.risk,
    decision: input.resolution === "approved" ? "permitted" : "denied",
    reason: `resolved-by-super-admin(${input.actorUid})`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: input.resolution === "approved" ? "completed" : "rejected",
  });

  return { id: row.id, status: input.resolution, resolvedAt: now };
}

export async function revokeAdminMcpToken(input: {
  actorUid: string;
  tokenId: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(mcpTokens)
    .where(eq(mcpTokens.id, input.tokenId))
    .limit(1);
  const row = existing[0];
  if (!row) return false;
  const now = new Date().toISOString();
  await db
    .update(mcpTokens)
    .set({ status: "revoked", revokedAt: now })
    .where(eq(mcpTokens.id, input.tokenId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: "mcp-token",
    deviceName: row.name,
    toolGroup: "admin",
    action: "mcp_token.revoke",
    risk: "destructive",
    decision: "permitted",
    reason: `revoked-by-super-admin(${input.actorUid});prefix=${row.prefix}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });
  return true;
}

// --- Admin controls for saved service connections ---

export async function updateAdminService(input: {
  actorUid: string;
  serviceId: string;
  aiEnabled?: boolean;
  status?: "unknown" | "disabled";
}) {
  const existing = await db
    .select()
    .from(serviceConnections)
    .where(eq(serviceConnections.id, input.serviceId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  const now = new Date().toISOString();
  const nextAi = input.aiEnabled ?? row.aiEnabled;
  const nextStatus = input.status ?? row.status;

  await db
    .update(serviceConnections)
    .set({
      aiEnabled: nextAi,
      status: nextStatus,
      lastStatusMessage:
        nextStatus === "disabled"
          ? `Disabled by super admin (${input.actorUid})`
          : row.lastStatusMessage,
      updatedAt: now,
    })
    .where(eq(serviceConnections.id, input.serviceId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: "proxy-hub",
    deviceName: row.name,
    toolGroup: "admin",
    action: "service.admin_update",
    risk: "privileged",
    decision: "permitted",
    reason: `admin(${input.actorUid}):ai=${nextAi};status=${nextStatus}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, aiEnabled: nextAi, status: nextStatus };
}

export async function deleteAdminService(input: {
  actorUid: string;
  serviceId: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(serviceConnections)
    .where(eq(serviceConnections.id, input.serviceId))
    .limit(1);
  const row = existing[0];
  if (!row) return false;

  await db.delete(serviceConnections).where(eq(serviceConnections.id, input.serviceId));
  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: input.actorUid,
    timestamp: new Date().toISOString(),
    deviceId: "proxy-hub",
    deviceName: row.name,
    toolGroup: "admin",
    action: "service.admin_delete",
    risk: "destructive",
    decision: "permitted",
    reason: `deleted-by-super-admin(${input.actorUid});owner=${row.userUid}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });
  return true;
}

// --- SQLite Backups (strictly confined inside backups directory) ---

const BACKUP_FILENAME_RE = /^myshell-backup-[a-zA-Z0-9_-]+\.sqlite$/;

function resolveBackupsDir(): string {
  const sqliteFile = getSqliteFilePath();
  const baseDir = sqliteFile ? path.dirname(sqliteFile) : path.resolve(process.cwd(), "data");
  return path.resolve(baseDir, "backups");
}

function resolveConfinedBackupPath(filename: string): string | null {
  if (!BACKUP_FILENAME_RE.test(filename)) return null;
  const backupsDir = resolveBackupsDir();
  const resolved = path.resolve(backupsDir, filename);
  if (!resolved.startsWith(backupsDir + path.sep)) return null;
  return resolved;
}

export interface AdminSqliteBackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export function listAdminSqliteBackups(): AdminSqliteBackupInfo[] {
  const backupsDir = resolveBackupsDir();
  if (!fs.existsSync(backupsDir)) return [];
  const entries = fs.readdirSync(backupsDir, { withFileTypes: true });
  const results: AdminSqliteBackupInfo[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !BACKUP_FILENAME_RE.test(entry.name)) continue;
    const resolved = resolveConfinedBackupPath(entry.name);
    if (!resolved) continue;
    const stat = fs.statSync(resolved);
    results.push({
      filename: entry.name,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    });
  }
  results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return results;
}

export async function createAdminSqliteBackup(
  actorUid: string,
): Promise<AdminSqliteBackupInfo & { integrityOk: boolean }> {
  const backupsDir = resolveBackupsDir();
  fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const suffix = randomUUID().slice(0, 6);
  const filename = `myshell-backup-${stamp}-${suffix}.sqlite`;
  const destinationPath = resolveConfinedBackupPath(filename);
  if (!destinationPath) {
    throw new Error("invalid-backup-destination");
  }

  await sqliteDatabase.backup(destinationPath);
  fs.chmodSync(destinationPath, 0o600);

  const verify = new Database(destinationPath, { readonly: true, fileMustExist: true });
  let integrityOk = false;
  try {
    const check = verify.pragma("integrity_check") as Array<{ integrity_check: string }>;
    integrityOk = check.length === 1 && check[0]?.integrity_check === "ok";
  } finally {
    verify.close();
  }
  if (!integrityOk) {
    try {
      fs.unlinkSync(destinationPath);
    } catch {
      // ignore cleanup error
    }
    throw new Error("sqlite-backup-integrity-check-failed");
  }

  const stat = fs.statSync(destinationPath);
  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: actorUid,
    timestamp: new Date().toISOString(),
    deviceId: "system-db",
    deviceName: filename,
    toolGroup: "admin",
    action: "system.sqlite_backup",
    risk: "privileged",
    decision: "permitted",
    reason: `sizeBytes=${stat.size}`,
    actor: `admin:${actorUid}`,
    lifecycleState: "completed",
  });

  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
    integrityOk: true,
  };
}

export function getAdminBackupDownloadPath(filename: string): string | null {
  const resolved = resolveConfinedBackupPath(filename);
  if (!resolved || !fs.existsSync(resolved)) return null;
  return resolved;
}

export function deleteAdminSqliteBackup(filename: string): boolean {
  const resolved = resolveConfinedBackupPath(filename);
  if (!resolved || !fs.existsSync(resolved)) return false;
  fs.unlinkSync(resolved);
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${resolved}${suffix}`;
    if (fs.existsSync(sidecar)) {
      try {
        fs.unlinkSync(sidecar);
      } catch {
        // ignore sidecar cleanup error
      }
    }
  }
  return true;
}

// --- Safe Redacted Table Record Inspector ---

const ALLOWED_INSPECT_TABLES = {
  users,
  auth_sessions: authSessions,
  devices,
  service_connections: serviceConnections,
  app_execution_logs: appExecutionLogs,
  approval_requests: approvalRequests,
  mcp_tokens: mcpTokens,
  audit_events: auditEvents,
  admin_audit_events: adminAuditEvents,
  vault_secrets: vaultSecrets,
  env_variables: envVariables,
  jobs,
  platform_oauth_configs: platformOAuthConfigs,
  marketplace_app_catalog: marketplaceAppCatalog,
  marketplace_app_tool_definitions: marketplaceAppToolDefinitions,
  app_installations: appInstallations,
  subscriptions,
} as const;

export type AllowedInspectTable = keyof typeof ALLOWED_INSPECT_TABLES;

const REDACTED_COLUMN_KEYS = new Set([
  "passwordHash",
  "tokenHash",
  "ciphertext",
  "iv",
  "authTag",
  "accessTokenCiphertext",
  "accessTokenIv",
  "accessTokenAuthTag",
  "refreshTokenCiphertext",
  "refreshTokenIv",
  "refreshTokenAuthTag",
  "signingSecretCiphertext",
  "signingSecretIv",
  "signingSecretAuthTag",
  "tokenCiphertext",
  "tokenIv",
  "tokenAuthTag",
  "clientSecretCiphertext",
  "clientSecretIv",
  "clientSecretAuthTag",
  "privateKeyCiphertext",
  "privateKeyIv",
  "privateKeyAuthTag",
  "webhookSecretCiphertext",
  "webhookSecretIv",
  "webhookSecretAuthTag",
  "authConfigJson",
  "authSecretsJson",
  "envConfigJson",
  "envSecretsJson",
  "payloadJson",
]);

function sanitizeInspectedRow(table: AllowedInspectTable, rawRow: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  const isSecretEnv = table === "env_variables" && Boolean(rawRow["isSecret"]);
  for (const [key, value] of Object.entries(rawRow)) {
    if (REDACTED_COLUMN_KEYS.has(key)) continue;
    if (isSecretEnv && key === "value") {
      sanitized[key] = "••••••••";
      continue;
    }
    if (Array.isArray(value) || (typeof value === "object" && value !== null)) {
      const jsonStr = JSON.stringify(value);
      sanitized[key] = jsonStr.length > 140 ? `${jsonStr.slice(0, 140)}…` : jsonStr;
      continue;
    }
    if (typeof value === "string" && value.length > 160) {
      sanitized[key] = `${value.slice(0, 160)}…`;
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

export async function inspectAdminTableRecords(input: {
  table: string;
  limit?: number;
  offset?: number;
}) {
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_INSPECT_TABLES, input.table)) {
    return null;
  }
  const tableKey = input.table as AllowedInspectTable;
  const tableObj = ALLOWED_INSPECT_TABLES[tableKey];
  const limit = Math.min(50, Math.max(1, input.limit ?? 25));
  const offset = Math.max(0, input.offset ?? 0);

  const [countRows, rawRows] = await Promise.all([
    db.select({ value: count() }).from(tableObj),
    db.select().from(tableObj).limit(limit).offset(offset),
  ]);

  const total = Number(countRows[0]?.value ?? 0);
  const rows = rawRows.map((r) => sanitizeInspectedRow(tableKey, r as Record<string, unknown>));
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];

  return {
    table: tableKey,
    total,
    limit,
    offset,
    columns,
    rows,
  };
}

export async function listAdminStreamSnapshot(
  liveDeviceIds: Set<string>,
): Promise<AdminStreamSnapshot> {
  const nowIso = new Date().toISOString();
  const [overview, deviceList, jobRows, auditData] = await Promise.all([
    getAdminPlatformOverview(liveDeviceIds),
    listAllAdminDevices(liveDeviceIds),
    db.select().from(jobs).orderBy(desc(jobs.updatedAt)).limit(40),
    listAllAdminPlatformAudit(25),
  ]);

  const alerts = computeDeviceResourceAlerts(
    deviceList.map((d) => ({
      id: d.id,
      name: d.name,
      ownerEmail: d.ownerEmail,
      status: d.status,
      lastHeartbeatAt: d.lastHeartbeatAt,
      liveTunnelConnected: d.liveTunnelConnected,
      metrics: d.metrics
        ? {
            ...(typeof (d.metrics as { cpuPercent?: unknown }).cpuPercent === "number"
              ? { cpuPercent: (d.metrics as { cpuPercent: number }).cpuPercent }
              : {}),
            ...(typeof (d.metrics as { memoryPercent?: unknown }).memoryPercent === "number"
              ? { memoryPercent: (d.metrics as { memoryPercent: number }).memoryPercent }
              : {}),
            ...(typeof (d.metrics as { diskPercent?: unknown }).diskPercent === "number"
              ? { diskPercent: (d.metrics as { diskPercent: number }).diskPercent }
              : {}),
          }
        : null,
    })),
  );

  const status = computeOperationalStatus({
    devices: {
      total: overview.devices.total,
      online: overview.devices.online,
      offline: overview.devices.offline,
      liveTunnels: overview.devices.liveTunnels,
    },
    pendingApprovals: overview.security.pendingApprovals,
    runningJobs: overview.jobs.running,
    queuedJobs: overview.jobs.queued,
    alerts,
    uptimeSeconds: overview.system.uptimeSeconds,
    dbSizeBytes: overview.system.dbSizeBytes,
    vaultKeyConfigured: overview.system.vaultKeyConfigured,
    checkedAt: nowIso,
  });

  return {
    jobs: jobRows.map((j) => ({
      id: j.id,
      deviceId: j.deviceId,
      deviceName: j.deviceName,
      toolName: j.toolName,
      risk: j.risk,
      status: j.status,
      actor: j.actor,
      summary: j.summary,
      createdAt: j.createdAt,
      updatedAt: j.updatedAt,
    })),
    alerts,
    status,
    auditEvents: auditData.auditEvents,
    timestamp: nowIso,
  };
}

export type ConfigVariableGroup =
  | "core"
  | "security"
  | "browser"
  | "agent"
  | "mcp-toolkit"
  | "oauth"
  | "marketplace";

export interface ConfigVariableStatus {
  key: string;
  group: ConfigVariableGroup;
  configured: boolean;
  sensitive: boolean;
  displayValue?: string;
}

function inspectGoAgentBinary(): {
  found: boolean;
  executable: boolean;
  source: "env" | "repo" | "system" | "missing";
} {
  const check = (candidate: string, source: "env" | "repo" | "system") => {
    try {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return null;
      let executable = false;
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        executable = true;
      } catch {
        executable = false;
      }
      return { found: true, executable, source };
    } catch {
      return null;
    }
  };

  const envBin = process.env["MYSHELL_AGENT_BINARY"]?.trim();
  if (envBin) {
    return check(envBin, "env") ?? { found: false, executable: false, source: "missing" };
  }

  const repoRoots = [
    ...new Set([
      process.cwd(),
      path.resolve(process.cwd(), "../.."),
      path.resolve(process.cwd(), "../../.."),
    ]),
  ];
  for (const root of repoRoots) {
    for (const rel of [
      ["apps", "agent-go", "myshell-agent"],
      ["apps", "agent-go", "bin", "myshell-agent"],
    ]) {
      const hit = check(path.join(root, ...rel), "repo");
      if (hit) return hit;
    }
  }
  const sysHit = check("/usr/local/bin/myshell-agent", "system");
  if (sysHit) return sysHit;
  return { found: false, executable: false, source: "missing" };
}

function varEntry(
  key: string,
  group: ConfigVariableGroup,
  sensitive: boolean,
  fallback?: string,
): ConfigVariableStatus {
  const raw = process.env[key]?.trim();
  const configured = Boolean(raw);
  if (sensitive) {
    return { key, group, configured, sensitive: true };
  }
  const value = raw || fallback;
  return {
    key,
    group,
    configured,
    sensitive: false,
    ...(value ? { displayValue: value } : {}),
  };
}

export function getAdminConfigStatus() {
  const { dbPath, dbSizeBytes } = resolveSqliteFileSizeBytes();
  const oauthProviders = listOAuthProviderStatuses();
  const agentBinary = inspectGoAgentBinary();
  const nodeEnv = process.env["NODE_ENV"]?.trim() || "development";
  const port = process.env["PORT"]?.trim() || "3000";
  const appUrl = process.env["APP_URL"]?.trim() || "http://localhost:3000";
  const sessionCookieName = process.env["SESSION_COOKIE_NAME"]?.trim() || "myshell_session";
  const readonlyMode = process.env["MYSHELL_READONLY"]?.trim().toLowerCase() === "true";

  const variables: ConfigVariableStatus[] = [
    varEntry("NODE_ENV", "core", false, nodeEnv),
    varEntry("PORT", "core", false, port),
    varEntry("APP_URL", "core", false, appUrl),
    varEntry("SESSION_COOKIE_NAME", "core", false, sessionCookieName),
    {
      key: "SQLITE_PATH",
      group: "core",
      configured: Boolean(process.env["SQLITE_PATH"]?.trim()),
      sensitive: false,
      displayValue: dbPath,
    },
    varEntry("DATABASE_URL", "core", true),

    varEntry("MYSHELL_VAULT_KEY", "security", true),
    varEntry("MYSHELL_BACKUP_KEY", "security", true),
    varEntry("MYSHELL_READONLY", "security", false, "false"),
    varEntry("MYSHELL_AGENT_WS_POP_REQUIRED", "security", false, "false"),

    varEntry("MYSHELL_ALLOW_LOCAL_BROWSER", "browser", false),
    varEntry("PLAYWRIGHT_EXECUTABLE_PATH", "browser", false),

    varEntry("MYSHELL_ALLOW_HOST_DEVICE", "agent", false, "false"),
    varEntry("MYSHELL_DISABLE_HOST_AUTO_CONNECT", "agent", false, "false"),
    varEntry("MYSHELL_AGENT_BINARY", "agent", false),
    varEntry("MYSHELL_LATEST_AGENT_VERSION", "agent", false),
    varEntry("MYSHELL_AGENT_NPM_PACKAGE", "agent", false),
    varEntry("MYSHELL_AGENT_GITHUB_REPO", "agent", false),
    varEntry("MYSHELL_AGENT_RELEASE_TAG", "agent", false),

    varEntry("MCP_TOOLKIT_HOST", "mcp-toolkit", false, "127.0.0.1"),
    varEntry("MCP_TOOLKIT_PORT", "mcp-toolkit", false, "3090"),
    varEntry("MCP_TOOLKIT_TOKEN", "mcp-toolkit", true),
    varEntry("MYSHELL_API_URL", "mcp-toolkit", false, "http://127.0.0.1:3000"),
    varEntry("MYSHELL_API_TOKEN", "mcp-toolkit", true),
    varEntry("MYSHELL_MCP_TOKEN", "mcp-toolkit", true),
    varEntry("MYSHELL_SKILLS_DIR", "mcp-toolkit", false),

    varEntry("GITHUB_CLIENT_ID", "oauth", false),
    varEntry("GITHUB_CLIENT_SECRET", "oauth", true),
    varEntry("GITHUB_APP_ID", "oauth", false),
    varEntry("GITHUB_APP_SLUG", "oauth", false),
    varEntry("GITHUB_APP_PRIVATE_KEY", "oauth", true),
    varEntry("GITHUB_APP_WEBHOOK_SECRET", "oauth", true),
    varEntry("GITLAB_CLIENT_ID", "oauth", false),
    varEntry("GITLAB_CLIENT_SECRET", "oauth", true),
    varEntry("SLACK_CLIENT_ID", "oauth", false),
    varEntry("SLACK_CLIENT_SECRET", "oauth", true),
    varEntry("LINEAR_CLIENT_ID", "oauth", false),
    varEntry("LINEAR_CLIENT_SECRET", "oauth", true),
    varEntry("NOTION_CLIENT_ID", "oauth", false),
    varEntry("NOTION_CLIENT_SECRET", "oauth", true),
    varEntry("DISCORD_CLIENT_ID", "oauth", false),
    varEntry("DISCORD_CLIENT_SECRET", "oauth", true),
    varEntry("GOOGLE_CLIENT_ID", "oauth", false),
    varEntry("GOOGLE_CLIENT_SECRET", "oauth", true),

    varEntry("SKILLS_SH_API_TOKEN", "marketplace", true),
    varEntry("VERCEL_OIDC_TOKEN", "marketplace", true),
  ];

  return {
    checkedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      nodeEnv,
      port,
      readonlyMode,
      appUrl,
      sessionCookieName,
      databaseFilename: dbPath,
      databaseSizeBytes: dbSizeBytes,
      vaultKeySource: getVaultKeySource(),
      vaultKeyConfigured: Boolean(process.env["MYSHELL_VAULT_KEY"]?.trim()),
      agentBinaryFound: agentBinary.found,
      agentBinaryExecutable: agentBinary.executable,
      agentBinarySource: agentBinary.source,
    },
    oauthProviders: oauthProviders.map((p) => ({
      appId: p.appId,
      name: p.name ?? p.appId,
      configured: p.configured,
      source: p.source ?? "missing",
    })),
    variables,
  };
}

