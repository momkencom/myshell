import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { and, count, desc, eq, isNull } from "drizzle-orm";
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
  getSqliteFilePath,
  getVaultKeySource,
  jobs,
  mcpGatewayLogs,
  mcpGateways,
  mcpGatewayServers,
  mcpTokens,
  pairingSessions,
  platformOAuthConfigs,
  serviceConnections,
  sqliteDatabase,
  users,
  vaultSecrets,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  subscriptions,
} from "@myshell/database";
import { isAppOAuthReady, listOAuthProviderStatuses } from "../services/app-oauth.js";
import { ensureOfficialMarketplaceCatalogSeeded } from "../services/marketplace-seed.js";
import { mapDbAuthTypeToMethods } from "../services/dynamic-marketplace.js";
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
    allOAuthConfigs,
    allMcpGateways,
    allMcpGatewayServers,
    allMcpGatewayLogs,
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
    db.select({ appId: platformOAuthConfigs.appId }).from(platformOAuthConfigs),
    db.select({ id: mcpGateways.id, enabled: mcpGateways.enabled }).from(mcpGateways),
    db.select({ id: mcpGatewayServers.id }).from(mcpGatewayServers),
    db.select({ id: mcpGatewayLogs.id, decision: mcpGatewayLogs.decision }).from(mcpGatewayLogs),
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
    mcpGateway: {
      gatewaysTotal: allMcpGateways.length,
      gatewaysEnabled: allMcpGateways.filter((g) => g.enabled).length,
      serversBound: allMcpGatewayServers.length,
      logsTotal: allMcpGatewayLogs.length,
      logsDenied: allMcpGatewayLogs.filter((l) => l.decision !== "permitted").length,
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
        mcp_gateways: allMcpGateways.length,
        mcp_gateway_servers: allMcpGatewayServers.length,
        mcp_gateway_logs: allMcpGatewayLogs.length,
        audit_events: allAudit.length,
        admin_audit_events: allAdminAudit.length,
        vault_secrets: allVaultSecrets.length,
        env_variables: allEnvVars.length,
        jobs: allJobs.length,
        platform_oauth_configs: allOAuthConfigs.length,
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

// --- Emergency Kill-Switches for App Accounts, Triggers, and Proxy Hub Services ---

export async function updateAdminAppAccount(input: {
  actorUid: string;
  accountId: string;
  mcpEnabled?: boolean;
  status?: "healthy" | "disabled" | "expired";
}) {
  const existing = await db
    .select()
    .from(appAccounts)
    .where(eq(appAccounts.id, input.accountId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  const now = new Date().toISOString();
  const nextMcp = input.mcpEnabled ?? row.mcpEnabled;
  const nextStatus = input.status ?? row.status;

  await db
    .update(appAccounts)
    .set({
      mcpEnabled: nextMcp,
      status: nextStatus,
      lastStatusMessage:
        nextStatus === "disabled"
          ? `Disabled by super admin (${input.actorUid})`
          : row.lastStatusMessage,
      updatedAt: now,
    })
    .where(eq(appAccounts.id, input.accountId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: "apps-marketplace",
    deviceName: `${row.appId}:${row.accountLabel}`,
    toolGroup: "admin",
    action: "app_account.admin_update",
    risk: "privileged",
    decision: "permitted",
    reason: `admin(${input.actorUid}):mcp=${nextMcp};status=${nextStatus}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, mcpEnabled: nextMcp, status: nextStatus };
}

export async function revokeAdminAppAccount(input: {
  actorUid: string;
  accountId: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(appAccounts)
    .where(eq(appAccounts.id, input.accountId))
    .limit(1);
  const row = existing[0];
  if (!row) return false;

  await db.delete(appAccounts).where(eq(appAccounts.id, input.accountId));
  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: input.actorUid,
    timestamp: new Date().toISOString(),
    deviceId: "apps-marketplace",
    deviceName: `${row.appId}:${row.accountLabel}`,
    toolGroup: "admin",
    action: "app_account.admin_revoke",
    risk: "destructive",
    decision: "permitted",
    reason: `revoked-by-super-admin(${input.actorUid});owner=${row.userUid}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });
  return true;
}

export async function toggleAdminTrigger(input: {
  actorUid: string;
  triggerId: string;
  enabled: boolean;
}) {
  const existing = await db
    .select()
    .from(appWebhookTriggers)
    .where(eq(appWebhookTriggers.id, input.triggerId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  const now = new Date().toISOString();
  await db
    .update(appWebhookTriggers)
    .set({ enabled: input.enabled, updatedAt: now })
    .where(eq(appWebhookTriggers.id, input.triggerId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: "webhook-triggers",
    deviceName: row.name,
    toolGroup: "admin",
    action: "trigger.admin_toggle",
    risk: "privileged",
    decision: "permitted",
    reason: `admin(${input.actorUid}):enabled=${input.enabled}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, enabled: input.enabled };
}

export async function deleteAdminTrigger(input: {
  actorUid: string;
  triggerId: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(appWebhookTriggers)
    .where(eq(appWebhookTriggers.id, input.triggerId))
    .limit(1);
  const row = existing[0];
  if (!row) return false;

  await db.delete(appWebhookTriggers).where(eq(appWebhookTriggers.id, input.triggerId));
  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: input.actorUid,
    timestamp: new Date().toISOString(),
    deviceId: "webhook-triggers",
    deviceName: row.name,
    toolGroup: "admin",
    action: "trigger.admin_delete",
    risk: "destructive",
    decision: "permitted",
    reason: `deleted-by-super-admin(${input.actorUid});owner=${row.userUid}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });
  return true;
}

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
  app_accounts: appAccounts,
  app_webhook_triggers: appWebhookTriggers,
  app_execution_logs: appExecutionLogs,
  approval_requests: approvalRequests,
  mcp_tokens: mcpTokens,
  mcp_gateways: mcpGateways,
  mcp_gateway_servers: mcpGatewayServers,
  mcp_gateway_logs: mcpGatewayLogs,
  audit_events: auditEvents,
  admin_audit_events: adminAuditEvents,
  vault_secrets: vaultSecrets,
  env_variables: envVariables,
  jobs,
  platform_oauth_configs: platformOAuthConfigs,
  subscriptions,
  marketplace_app_catalog: marketplaceAppCatalog,
  marketplace_app_tool_definitions: marketplaceAppToolDefinitions,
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

export async function listAllAdminMcpGateways(limit = 120) {
  const [gatewayRows, serverRows, logRows, userRows] = await Promise.all([
    db.select().from(mcpGateways).orderBy(desc(mcpGateways.updatedAt)),
    db.select().from(mcpGatewayServers),
    db
      .select()
      .from(mcpGatewayLogs)
      .orderBy(desc(mcpGatewayLogs.createdAt))
      .limit(Math.max(1, Math.min(250, limit))),
    db.select({ uid: users.uid, email: users.email }).from(users),
  ]);

  const ownerMap = new Map(userRows.map((u) => [u.uid, u.email]));
  const serversByGw = new Map<string, number>();
  for (const s of serverRows) {
    serversByGw.set(s.gatewayId, (serversByGw.get(s.gatewayId) ?? 0) + 1);
  }

  return {
    gateways: gatewayRows.map((gw) => ({
      id: gw.id,
      userUid: gw.userUid,
      ownerEmail: ownerMap.get(gw.userUid) ?? gw.userUid,
      slug: gw.slug,
      name: gw.name,
      enabled: gw.enabled,
      defaultDecision: gw.defaultDecision,
      maxRisk: gw.maxRisk,
      rateLimitPerMin: gw.rateLimitPerMin,
      serversCount: serversByGw.get(gw.id) ?? 0,
      updatedAt: gw.updatedAt,
    })),
    logs: logRows.map((log) => ({
      id: log.id,
      ownerEmail: ownerMap.get(log.userUid) ?? log.userUid,
      gatewayId: log.gatewayId,
      gatewaySlug: log.gatewaySlug,
      gatewayName: log.gatewayName,
      tokenName: log.tokenName,
      clientAgent: log.clientAgent,
      rpcMethod: log.rpcMethod,
      upstreamType: log.upstreamType,
      upstreamName: log.upstreamName,
      toolName: log.toolName,
      originalToolName: log.originalToolName,
      risk: log.risk,
      decision: log.decision,
      policyReason: log.policyReason,
      status: log.status,
      httpStatus: log.httpStatus,
      latencyMs: log.latencyMs,
      redactedCount: log.redactedCount,
      argsPreview: log.argsPreview,
      resultPreview: log.resultPreview,
      createdAt: log.createdAt,
    })),
  };
}

export async function toggleAdminMcpGateway(input: {
  actorUid: string;
  gatewayId: string;
  enabled: boolean;
}) {
  const existing = await db
    .select()
    .from(mcpGateways)
    .where(eq(mcpGateways.id, input.gatewayId))
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  const now = new Date().toISOString();
  await db
    .update(mcpGateways)
    .set({ enabled: input.enabled, updatedAt: now })
    .where(eq(mcpGateways.id, input.gatewayId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: row.userUid,
    timestamp: now,
    deviceId: "mcp-gateway",
    deviceName: row.name,
    toolGroup: "admin",
    action: "mcp_gateway.admin_toggle",
    risk: "privileged",
    decision: "permitted",
    reason: `admin(${input.actorUid}):enabled=${input.enabled}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, enabled: input.enabled, updatedAt: now };
}

function requiresOAuthBeforePublish(authType: string, authMethods: unknown): boolean {
  if (authType !== "oauth2" && authType !== "github_app") return false;
  if (Array.isArray(authMethods)) {
    const hasFallback = authMethods.some(
      (m) => typeof m === "string" && m !== "oauth2",
    );
    if (hasFallback) return false;
  }
  return true;
}

export async function listAdminMarketplaceCatalog() {
  ensureOfficialMarketplaceCatalogSeeded(false);
  const [apps, tools] = await Promise.all([
    db
      .select()
      .from(marketplaceAppCatalog)
      .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
      .orderBy(desc(marketplaceAppCatalog.featured), desc(marketplaceAppCatalog.updatedAt)),
    db.select().from(marketplaceAppToolDefinitions),
  ]);

  const toolsByApp = new Map<string, typeof tools>();
  for (const t of tools) {
    const list = toolsByApp.get(t.appId) ?? [];
    list.push(t);
    toolsByApp.set(t.appId, list);
  }

  return {
    apps: apps.map((app) => ({
      ...app,
      oauthReady:
        app.authType === "oauth2" || app.authType === "github_app"
          ? isAppOAuthReady(app.slug)
          : true,
      requiresOAuthReady: requiresOAuthBeforePublish(app.authType, app.authMethodsJson),
      tools: toolsByApp.get(app.id) ?? [],
    })),
  };
}

export async function syncOfficialAdminMarketplaceCatalog(actorUid: string) {
  const result = ensureOfficialMarketplaceCatalogSeeded(true);
  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: actorUid,
    timestamp: new Date().toISOString(),
    deviceId: "apps-marketplace",
    deviceName: "Official Marketplace Catalog",
    toolGroup: "admin",
    action: "marketplace_app.sync_official",
    risk: "privileged",
    decision: "permitted",
    reason: `appsAdded=${result.appsAdded};toolsAdded=${result.toolsAdded}`,
    actor: `admin:${actorUid}`,
    lifecycleState: "completed",
  });
  return result;
}

export async function publishAdminMarketplaceApp(input: {
  actorUid: string;
  appId: string;
  isPublished: boolean;
}) {
  const existing = await db
    .select()
    .from(marketplaceAppCatalog)
    .where(
      and(
        eq(marketplaceAppCatalog.id, input.appId),
        eq(marketplaceAppCatalog.visibility, "global"),
        isNull(marketplaceAppCatalog.ownerUid),
      ),
    )
    .limit(1);
  const row = existing[0];
  if (!row) return null;

  if (
    input.isPublished &&
    requiresOAuthBeforePublish(row.authType, row.authMethodsJson) &&
    !isAppOAuthReady(row.slug)
  ) {
    throw new Error("oauth-not-configured-before-publish");
  }

  const now = new Date().toISOString();
  await db
    .update(marketplaceAppCatalog)
    .set({ isPublished: input.isPublished, updatedAt: now })
    .where(eq(marketplaceAppCatalog.id, input.appId));

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: input.actorUid,
    timestamp: now,
    deviceId: "apps-marketplace",
    deviceName: row.name,
    toolGroup: "admin",
    action: "marketplace_app.publish",
    risk: "privileged",
    decision: "permitted",
    reason: `admin(${input.actorUid}):isPublished=${input.isPublished}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: row.id, isPublished: input.isPublished, updatedAt: now };
}

export async function upsertAdminMarketplaceApp(input: {
  actorUid: string;
  id?: string;
  slug: string;
  name: string;
  publisher?: string;
  category: string;
  description: string;
  docsUrl?: string | null;
  protocols?: string[];
  authMethods?: string[];
  capabilities?: string[];
  featured?: boolean;
  recommendedTransport?: string;
  authType: string;
  authHeaderName?: string | null;
  baseUrl: string;
  isPublished?: boolean;
  iconUrl?: string;
  itemType?: string;
  installMode?: string;
  localConfig?: Record<string, unknown> | null;
  instructionsMarkdown?: string | null;
  prompts?: Array<Record<string, unknown>>;
  resources?: Array<Record<string, unknown>>;
  tools?: Array<{
    actionKey?: string;
    name: string;
    labelAr?: string;
    description: string;
    descriptionAr?: string;
    method: string;
    path: string;
    riskLevel: string;
    parametersSchemaJson?: Record<string, unknown>;
  }>;
}) {
  const cleanSlug = input.slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  if (!cleanSlug) {
    throw new Error("invalid-app-slug");
  }
  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) {
    throw new Error("app-name-required");
  }
  let parsedBase: URL;
  try {
    parsedBase = new URL(input.baseUrl.trim());
    if (parsedBase.protocol !== "https:" && parsedBase.protocol !== "http:") {
      throw new Error("invalid-base-url-protocol");
    }
    if (parsedBase.username || parsedBase.password) {
      throw new Error("base-url-credentials-not-allowed");
    }
  } catch (err) {
    if (err instanceof Error && (err.message === "invalid-base-url-protocol" || err.message === "base-url-credentials-not-allowed")) {
      throw err;
    }
    throw new Error("invalid-base-url");
  }

  const allowedAuthTypes = new Set(["bearer_token", "oauth2", "github_app", "api_key", "basic", "none"]);
  const cleanAuthType = allowedAuthTypes.has(input.authType) ? input.authType : "bearer_token";
  const allowedMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
  const allowedRisks = new Set(["read", "write", "destructive", "privileged"]);
  const cleanIconUrl =
    input.iconUrl && (/^https?:\/\//i.test(input.iconUrl.trim()) || /^[a-z0-9-]+$/i.test(input.iconUrl.trim()))
      ? input.iconUrl.trim()
      : null;

  const now = new Date().toISOString();
  const appId = input.id ?? `app-${randomUUID().slice(0, 10)}`;
  const isPublished = input.isPublished ?? false;

  const existing = input.id
    ? await db
        .select()
        .from(marketplaceAppCatalog)
        .where(
          and(
            eq(marketplaceAppCatalog.id, input.id),
            eq(marketplaceAppCatalog.visibility, "global"),
            isNull(marketplaceAppCatalog.ownerUid),
          ),
        )
        .limit(1)
    : [];

  const cleanAuthMethods =
    Array.isArray(input.authMethods) && input.authMethods.length > 0
      ? input.authMethods.filter((m): m is string => typeof m === "string" && Boolean(m.trim()))
      : existing[0]?.authMethodsJson && Array.isArray(existing[0].authMethodsJson) && existing[0].authMethodsJson.length > 0
        ? existing[0].authMethodsJson
        : mapDbAuthTypeToMethods(cleanAuthType);

  if (
    isPublished &&
    requiresOAuthBeforePublish(cleanAuthType, cleanAuthMethods) &&
    !isAppOAuthReady(cleanSlug)
  ) {
    throw new Error("oauth-not-configured-before-publish");
  }

  const slugOwner = await db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(
      and(
        eq(marketplaceAppCatalog.slug, cleanSlug),
        eq(marketplaceAppCatalog.visibility, "global"),
        isNull(marketplaceAppCatalog.ownerUid),
      ),
    )
    .limit(1);
  if (slugOwner[0] && slugOwner[0].id !== appId) {
    throw new Error("app-slug-already-exists");
  }

  const baseUrlNormalized = parsedBase.toString().replace(/\/+$/, "");
  const cleanPublisher = input.publisher?.trim().slice(0, 80) || existing[0]?.publisher || "MyShell";
  const cleanDocsUrl =
    input.docsUrl === null
      ? null
      : input.docsUrl && /^https?:\/\//i.test(input.docsUrl.trim())
        ? input.docsUrl.trim().slice(0, 300)
        : existing[0]?.docsUrl ?? null;
  const cleanProtocols =
    Array.isArray(input.protocols) && input.protocols.length > 0
      ? input.protocols.filter((p) => p === "rest" || p === "mcp")
      : existing[0]?.protocolsJson ?? ["rest", "mcp"];
  const cleanCapabilities =
    Array.isArray(input.capabilities) && input.capabilities.length > 0
      ? input.capabilities.filter((c): c is string => typeof c === "string" && Boolean(c.trim())).slice(0, 20)
      : Array.isArray(input.tools) && input.tools.length > 0
        ? input.tools.slice(0, 8).map((t) => t.name.trim()).filter(Boolean)
        : existing[0]?.capabilitiesJson ?? ["http.request"];
  const cleanTransport =
    input.recommendedTransport === "device-tunnel"
      ? "device-tunnel"
      : input.recommendedTransport === "direct-http"
        ? "direct-http"
        : existing[0]?.recommendedTransport ?? "direct-http";
  const cleanFeatured = input.featured ?? existing[0]?.featured ?? true;
  const cleanHeaderName =
    cleanAuthType === "api_key"
      ? (input.authHeaderName?.trim().replace(/[\r\n:]/g, "").slice(0, 64) || existing[0]?.authHeaderName || "X-API-Key")
      : null;

  if (existing.length > 0) {
    await db
      .update(marketplaceAppCatalog)
      .set({
        slug: cleanSlug,
        name: cleanName,
        publisher: cleanPublisher,
        category: input.category.trim().slice(0, 64) || "developer-tools",
        description: input.description.trim().slice(0, 500),
        docsUrl: cleanDocsUrl,
        protocolsJson: cleanProtocols.length > 0 ? cleanProtocols : ["rest", "mcp"],
        authMethodsJson: cleanAuthMethods,
        capabilitiesJson: cleanCapabilities.length > 0 ? cleanCapabilities : ["http.request"],
        featured: cleanFeatured,
        recommendedTransport: cleanTransport,
        authType: cleanAuthType,
        authHeaderName: cleanHeaderName,
        baseUrl: baseUrlNormalized,
        isPublished,
        iconUrl: cleanIconUrl,
        ...(input.itemType ? { itemType: input.itemType } : {}),
        ...(input.installMode ? { installMode: input.installMode } : {}),
        ...(input.localConfig !== undefined ? { localConfigJson: input.localConfig as never } : {}),
        ...(input.instructionsMarkdown !== undefined ? { instructionsMarkdown: input.instructionsMarkdown } : {}),
        ...(Array.isArray(input.prompts) ? { promptsJson: input.prompts as never } : {}),
        ...(Array.isArray(input.resources) ? { resourcesJson: input.resources as never } : {}),
        updatedAt: now,
      })
      .where(eq(marketplaceAppCatalog.id, appId));

    await db.delete(marketplaceAppToolDefinitions).where(eq(marketplaceAppToolDefinitions.appId, appId));
  } else {
    await db.insert(marketplaceAppCatalog).values({
      id: appId,
      ownerUid: null,
      visibility: "global",
      slug: cleanSlug,
      name: cleanName,
      publisher: cleanPublisher,
      category: input.category.trim().slice(0, 64) || "developer-tools",
      description: input.description.trim().slice(0, 500),
      docsUrl: cleanDocsUrl,
      protocolsJson: cleanProtocols.length > 0 ? cleanProtocols : ["rest", "mcp"],
      authMethodsJson: cleanAuthMethods,
      capabilitiesJson: cleanCapabilities.length > 0 ? cleanCapabilities : ["http.request"],
      featured: cleanFeatured,
      recommendedTransport: cleanTransport,
      authType: cleanAuthType,
      authHeaderName: cleanHeaderName,
      baseUrl: baseUrlNormalized,
      isPublished,
      iconUrl: cleanIconUrl,
      itemType: input.itemType ?? "mcp-server",
      installMode: input.installMode ?? "remote-mcp",
      localConfigJson: (input.localConfig ?? null) as never,
      instructionsMarkdown: input.instructionsMarkdown ?? null,
      promptsJson: (Array.isArray(input.prompts) ? input.prompts : null) as never,
      resourcesJson: (Array.isArray(input.resources) ? input.resources : null) as never,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (Array.isArray(input.tools) && input.tools.length > 0) {
    for (const tool of input.tools.slice(0, 50)) {
      const toolName = typeof tool.name === "string" ? tool.name.trim().slice(0, 80) : "";
      if (!toolName) continue;
      const toolMethod = typeof tool.method === "string" && allowedMethods.has(tool.method.toUpperCase())
        ? tool.method.toUpperCase()
        : "POST";
      const toolRisk = typeof tool.riskLevel === "string" && allowedRisks.has(tool.riskLevel)
        ? tool.riskLevel
        : "read";
      const rawPath = typeof tool.path === "string" && tool.path.trim() ? tool.path.trim() : "/";
      const cleanPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
      if (cleanPath.includes("..") || cleanPath.includes("://") || /[\r\n\0\\]/.test(cleanPath)) {
        throw new Error("invalid-tool-path");
      }
      await db.insert(marketplaceAppToolDefinitions).values({
        id: `tool-${randomUUID().slice(0, 10)}`,
        appId,
        actionKey: typeof tool.actionKey === "string" && tool.actionKey.trim() ? tool.actionKey.trim().slice(0, 96) : null,
        name: toolName,
        labelAr: typeof tool.labelAr === "string" && tool.labelAr.trim() ? tool.labelAr.trim().slice(0, 80) : toolName,
        description: typeof tool.description === "string" ? tool.description.trim().slice(0, 400) : toolName,
        descriptionAr:
          typeof tool.descriptionAr === "string" && tool.descriptionAr.trim()
            ? tool.descriptionAr.trim().slice(0, 400)
            : typeof tool.description === "string"
              ? tool.description.trim().slice(0, 400)
              : toolName,
        method: toolMethod,
        path: cleanPath,
        parametersSchemaJson:
          tool.parametersSchemaJson && typeof tool.parametersSchemaJson === "object" && !Array.isArray(tool.parametersSchemaJson)
            ? tool.parametersSchemaJson
            : {},
        riskLevel: toolRisk,
      });
    }
  }

  await db.insert(auditEvents).values({
    id: `aud-${randomUUID().slice(0, 12)}`,
    userUid: input.actorUid,
    timestamp: now,
    deviceId: "apps-marketplace",
    deviceName: cleanName,
    toolGroup: "admin",
    action: existing.length > 0 ? "marketplace_app.update" : "marketplace_app.create",
    risk: "privileged",
    decision: "permitted",
    reason: `slug=${cleanSlug};isPublished=${isPublished}`,
    actor: `admin:${input.actorUid}`,
    lifecycleState: "completed",
  });

  return { id: appId, slug: cleanSlug, name: cleanName, isPublished, baseUrl: baseUrlNormalized };
}

export async function deleteAdminMarketplaceApp(input: {
  actorUid: string;
  appId: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(marketplaceAppCatalog)
    .where(
      and(
        eq(marketplaceAppCatalog.id, input.appId),
        eq(marketplaceAppCatalog.visibility, "global"),
        isNull(marketplaceAppCatalog.ownerUid),
      ),
    )
    .limit(1);
  const row = existing[0];
  if (!row) return false;

  await db.delete(marketplaceAppCatalog).where(eq(marketplaceAppCatalog.id, input.appId));
  return true;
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
