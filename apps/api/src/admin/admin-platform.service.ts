import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { DeviceMode, OperationRisk } from "@myshell/contracts";
import {
  adminAuditEvents,
  appAccounts,
  appExecutionLogs,
  appInstallations,
  appWebhookTriggers,
  approvalRequests,
  auditEvents,
  authSessions,
  db,
  devices,
  envVariables,
  jobs,
  mcpTokens,
  pairingSessions,
  serviceConnections,
  users,
  vaultSecrets,
} from "@myshell/database";
import { listOAuthProviderStatuses } from "../services/app-oauth.js";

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
    allAppAccounts,
    allTriggers,
    allExecLogs,
    allApprovals,
    allMcpTokens,
    allAudit,
    allAdminAudit,
    allVaultSecrets,
    allEnvVars,
    allJobs,
    allPairing,
    allInstallations,
  ] = await Promise.all([
    db.select({ uid: users.uid, role: users.role }).from(users),
    db.select({ id: devices.id, status: devices.status }).from(devices),
    db.select({ id: authSessions.id, expiresAt: authSessions.expiresAt }).from(authSessions),
    db.select({ id: serviceConnections.id, status: serviceConnections.status }).from(serviceConnections),
    db
      .select({
        id: appAccounts.id,
        status: appAccounts.status,
        authMethod: appAccounts.authMethod,
        expiresAt: appAccounts.expiresAt,
        refreshTokenCiphertext: appAccounts.refreshTokenCiphertext,
      })
      .from(appAccounts),
    db
      .select({
        id: appWebhookTriggers.id,
        enabled: appWebhookTriggers.enabled,
        triggerCount: appWebhookTriggers.triggerCount,
      })
      .from(appWebhookTriggers),
    db.select({ id: appExecutionLogs.id, status: appExecutionLogs.status }).from(appExecutionLogs),
    db.select({ id: approvalRequests.id, status: approvalRequests.status }).from(approvalRequests),
    db.select({ id: mcpTokens.id, status: mcpTokens.status }).from(mcpTokens),
    db.select({ id: auditEvents.id, decision: auditEvents.decision }).from(auditEvents),
    db.select({ id: adminAuditEvents.id }).from(adminAuditEvents),
    db.select({ id: vaultSecrets.id }).from(vaultSecrets),
    db.select({ id: envVariables.id, isSecret: envVariables.isSecret }).from(envVariables),
    db.select({ id: jobs.id, status: jobs.status }).from(jobs),
    db.select({ id: pairingSessions.id, status: pairingSessions.status }).from(pairingSessions),
    db.select({ id: appInstallations.id }).from(appInstallations),
  ]);

  const activeSessions = allSessions.filter((s) => s.expiresAt > nowIso).length;
  const needsReconnect = allAppAccounts.filter((acc) => {
    const expiredByTime = acc.expiresAt !== null && acc.expiresAt <= nowIso;
    return (
      acc.status === "expired" ||
      acc.status === "error" ||
      (expiredByTime && !acc.refreshTokenCiphertext)
    );
  }).length;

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
    apps: {
      installations: allInstallations.length,
      accountsTotal: allAppAccounts.length,
      accountsHealthy: allAppAccounts.filter((a) => a.status === "healthy").length,
      accountsNeedsReconnect: needsReconnect,
      accountsOAuth: allAppAccounts.filter((a) => a.authMethod === "oauth2").length,
      accountsToken: allAppAccounts.filter((a) => a.authMethod !== "oauth2").length,
      triggersTotal: allTriggers.length,
      triggersEnabled: allTriggers.filter((t) => t.enabled).length,
      triggerEventsTotal: allTriggers.reduce((sum, t) => sum + t.triggerCount, 0),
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
      oauthConfiguredCount: oauthStatuses.filter((p) => p.configured).length,
      oauthTotalCount: oauthStatuses.length,
      oauthProviders: oauthStatuses,
      tableCounts: {
        users: allUsers.length,
        auth_sessions: allSessions.length,
        devices: allDevices.length,
        service_connections: allServices.length,
        app_accounts: allAppAccounts.length,
        app_webhook_triggers: allTriggers.length,
        app_execution_logs: allExecLogs.length,
        approval_requests: allApprovals.length,
        mcp_tokens: allMcpTokens.length,
        audit_events: allAudit.length,
        admin_audit_events: allAdminAudit.length,
        vault_secrets: allVaultSecrets.length,
        env_variables: allEnvVars.length,
        jobs: allJobs.length,
      },
    },
  };
}

export async function listAllAdminDevices(liveDeviceIds: Set<string>) {
  const [deviceRows, userRows] = await Promise.all([
    db.select().from(devices).orderBy(desc(devices.lastHeartbeatAt)),
    db.select({ uid: users.uid, email: users.email, displayName: users.displayName }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u]));
  return deviceRows.map((row) => {
    const owner = ownerMap.get(row.userUid);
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
      liveTunnelConnected: liveDeviceIds.has(row.id),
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

export async function listAllAdminIntegrations() {
  const [accounts, triggers, services, userRows] = await Promise.all([
    db
      .select({
        id: appAccounts.id,
        userUid: appAccounts.userUid,
        appId: appAccounts.appId,
        authMethod: appAccounts.authMethod,
        accountLabel: appAccounts.accountLabel,
        endpointUrl: appAccounts.endpointUrl,
        tokenMasked: appAccounts.tokenMasked,
        expiresAt: appAccounts.expiresAt,
        mcpEnabled: appAccounts.mcpEnabled,
        allowedRisksJson: appAccounts.allowedRisksJson,
        requireApprovalForJson: appAccounts.requireApprovalForJson,
        status: appAccounts.status,
        lastStatusMessage: appAccounts.lastStatusMessage,
        updatedAt: appAccounts.updatedAt,
      })
      .from(appAccounts)
      .orderBy(desc(appAccounts.updatedAt))
      .limit(200),
    db
      .select({
        id: appWebhookTriggers.id,
        userUid: appWebhookTriggers.userUid,
        appId: appWebhookTriggers.appId,
        eventType: appWebhookTriggers.eventType,
        name: appWebhookTriggers.name,
        secretMasked: appWebhookTriggers.secretMasked,
        enabled: appWebhookTriggers.enabled,
        triggerCount: appWebhookTriggers.triggerCount,
        lastTriggeredAt: appWebhookTriggers.lastTriggeredAt,
      })
      .from(appWebhookTriggers)
      .orderBy(desc(appWebhookTriggers.createdAt))
      .limit(200),
    db
      .select({
        id: serviceConnections.id,
        userUid: serviceConnections.userUid,
        name: serviceConnections.name,
        kind: serviceConnections.kind,
        transport: serviceConnections.transport,
        endpointUrl: serviceConnections.endpointUrl,
        tokenMasked: serviceConnections.tokenMasked,
        aiEnabled: serviceConnections.aiEnabled,
        status: serviceConnections.status,
        lastCheckedAt: serviceConnections.lastCheckedAt,
      })
      .from(serviceConnections)
      .orderBy(desc(serviceConnections.updatedAt))
      .limit(200),
    db.select({ uid: users.uid, email: users.email }).from(users),
  ]);
  const ownerMap = new Map(userRows.map((u) => [u.uid, u.email]));

  return {
    appAccounts: accounts.map((a) => ({
      ...a,
      ownerEmail: ownerMap.get(a.userUid) ?? a.userUid,
      allowedRisks: Array.isArray(a.allowedRisksJson) ? a.allowedRisksJson : [],
      requireApprovalFor: Array.isArray(a.requireApprovalForJson) ? a.requireApprovalForJson : [],
    })),
    triggers: triggers.map((t) => ({
      ...t,
      ownerEmail: ownerMap.get(t.userUid) ?? t.userUid,
    })),
    services: services.map((s) => ({
      ...s,
      ownerEmail: ownerMap.get(s.userUid) ?? s.userUid,
    })),
  };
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
    deviceId: "mcp-gateway",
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
