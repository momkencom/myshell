import { randomUUID } from "node:crypto";
import { and, desc, eq, gte } from "drizzle-orm";
import type {
  AppWebhookTriggerRecord,
  FirewallAction,
  FirewallDirection,
  FirewallMatchCategory,
  FirewallStage,
  GatewayAnalyticsResponse,
  GatewayAuthMode,
  GatewayDefaultDecision,
  GatewayInjectionMode,
  GatewayRoutingMode,
  McpFirewallEventRecord,
  McpFirewallRuleRecord,
  McpGatewayLogRecord,
  McpGatewayRecord,
  McpGatewayServerBindingRecord,
  OperationRisk,
  TriggerDeliveryRecord,
  TriggerDeliveryStatus,
  TriggerTargetType,
  WorkspaceMemberRecord,
  WorkspaceMemberRole,
  WorkspaceMemberStatus,
} from "@myshell/contracts";
import { db } from "./connection.js";
import {
  appWebhookTriggers,
  mcpFirewallEvents,
  mcpFirewallRules,
  mcpGatewayLogs,
  mcpGatewayServers,
  mcpGateways,
  mcpTriggerDeliveries,
  serviceConnections,
  users,
  workspaceMembers,
  type DbRisk,
} from "./schema.js";
import {
  decryptSecretValue,
  encryptSecretValue,
  maskSecretValue,
} from "./vault-crypto.js";

function mapGatewayServerBinding(
  row: typeof mcpGatewayServers.$inferSelect,
  serviceName?: string,
): McpGatewayServerBindingRecord {
  return {
    id: row.id,
    gatewayId: row.gatewayId,
    serviceId: row.serviceId,
    ...(serviceName ? { serviceName } : {}),
    toolPrefix: row.toolPrefix,
    enabled: Boolean(row.enabled),
    discoveredTools: Array.isArray(row.discoveredToolsJson) ? row.discoveredToolsJson : [],
    allowedTools: Array.isArray(row.allowedToolsJson) ? row.allowedToolsJson : [],
    blockedTools: Array.isArray(row.blockedToolsJson) ? row.blockedToolsJson : [],
    requireApprovalTools: Array.isArray(row.requireApprovalToolsJson) ? row.requireApprovalToolsJson : [],
    maxRisk: (row.maxRisk as OperationRisk) || "write",
    ...(row.lastSyncedAt ? { lastSyncedAt: row.lastSyncedAt } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapGatewayRow(
  row: typeof mcpGateways.$inferSelect,
  servers?: McpGatewayServerBindingRecord[],
): McpGatewayRecord {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    enabled: Boolean(row.enabled),
    authMode: (row.authMode as GatewayAuthMode) || "oauth-or-bearer",
    defaultDecision: (row.defaultDecision as GatewayDefaultDecision) || "allow",
    maxRisk: (row.maxRisk as OperationRisk) || "write",
    requireApprovalFor: Array.isArray(row.requireApprovalForJson)
      ? (row.requireApprovalForJson as OperationRisk[])
      : ["destructive", "privileged"],
    rateLimitPerMin: Number(row.rateLimitPerMin) || 120,
    allowedTokenIds: Array.isArray(row.allowedTokenIdsJson) ? row.allowedTokenIdsJson : [],
    includeBuiltInGroups: Array.isArray(row.includeBuiltInGroupsJson) ? row.includeBuiltInGroupsJson : [],
    includeAppIds: Array.isArray(row.includeAppIdsJson) ? row.includeAppIdsJson : [],
    routingMode: (row.routingMode as GatewayRoutingMode) === "meta-tools" ? "meta-tools" : "full",
    aiFirewallEnabled: Boolean(row.aiFirewallEnabled),
    injectionMode:
      row.injectionMode === "block" || row.injectionMode === "warn" ? row.injectionMode : "sanitize",
    toolRouterConfig:
      row.toolRouterConfigJson && typeof row.toolRouterConfigJson === "object"
        ? row.toolRouterConfigJson
        : {},
    ...(servers ? { servers } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listMcpGateways(userUid: string): McpGatewayRecord[] {
  const rows = db
    .select()
    .from(mcpGateways)
    .where(eq(mcpGateways.userUid, userUid))
    .orderBy(desc(mcpGateways.updatedAt))
    .all();

  const bindings = db
    .select({
      binding: mcpGatewayServers,
      serviceName: serviceConnections.name,
    })
    .from(mcpGatewayServers)
    .leftJoin(serviceConnections, eq(mcpGatewayServers.serviceId, serviceConnections.id))
    .where(eq(mcpGatewayServers.userUid, userUid))
    .all();

  const byGateway = new Map<string, McpGatewayServerBindingRecord[]>();
  for (const item of bindings) {
    const arr = byGateway.get(item.binding.gatewayId) ?? [];
    arr.push(mapGatewayServerBinding(item.binding, item.serviceName ?? undefined));
    byGateway.set(item.binding.gatewayId, arr);
  }

  return rows.map((row) => mapGatewayRow(row, byGateway.get(row.id) ?? []));
}

export function getMcpGatewayById(userUid: string, gatewayId: string): McpGatewayRecord | null {
  const row = db
    .select()
    .from(mcpGateways)
    .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, gatewayId)))
    .limit(1)
    .get();
  if (!row) return null;

  const bindings = db
    .select({
      binding: mcpGatewayServers,
      serviceName: serviceConnections.name,
    })
    .from(mcpGatewayServers)
    .leftJoin(serviceConnections, eq(mcpGatewayServers.serviceId, serviceConnections.id))
    .where(and(eq(mcpGatewayServers.userUid, userUid), eq(mcpGatewayServers.gatewayId, row.id)))
    .all();

  return mapGatewayRow(
    row,
    bindings.map((item) => mapGatewayServerBinding(item.binding, item.serviceName ?? undefined)),
  );
}

export function getMcpGatewayBySlug(userUid: string, slug: string): McpGatewayRecord | null {
  const row = db
    .select()
    .from(mcpGateways)
    .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.slug, slug)))
    .limit(1)
    .get();
  if (!row) return null;
  return getMcpGatewayById(userUid, row.id);
}

export interface UpsertMcpGatewayInput {
  slug: string;
  name: string;
  description?: string;
  enabled?: boolean;
  authMode?: GatewayAuthMode;
  defaultDecision?: GatewayDefaultDecision;
  maxRisk?: OperationRisk;
  requireApprovalFor?: OperationRisk[];
  rateLimitPerMin?: number;
  allowedTokenIds?: string[];
  includeBuiltInGroups?: string[];
  includeAppIds?: string[];
  routingMode?: GatewayRoutingMode;
  aiFirewallEnabled?: boolean;
  injectionMode?: GatewayInjectionMode;
  toolRouterConfig?: Record<string, unknown>;
}

export function createMcpGateway(userUid: string, input: UpsertMcpGatewayInput): McpGatewayRecord {
  const now = new Date().toISOString();
  const id = `gw_${randomUUID().slice(0, 12)}`;
  const row: typeof mcpGateways.$inferInsert = {
    id,
    userUid,
    slug: input.slug,
    name: input.name,
    description: input.description ?? "",
    enabled: input.enabled ?? true,
    authMode: input.authMode ?? "oauth-or-bearer",
    defaultDecision: input.defaultDecision ?? "allow",
    maxRisk: input.maxRisk ?? "write",
    requireApprovalForJson: (input.requireApprovalFor ?? ["destructive", "privileged"]) as DbRisk[],
    rateLimitPerMin: Math.max(5, Math.min(3000, Math.floor(input.rateLimitPerMin ?? 120))),
    allowedTokenIdsJson: input.allowedTokenIds ?? [],
    includeBuiltInGroupsJson: input.includeBuiltInGroups ?? [],
    includeAppIdsJson: input.includeAppIds ?? [],
    routingMode: input.routingMode ?? "full",
    aiFirewallEnabled: input.aiFirewallEnabled ?? false,
    injectionMode: input.injectionMode ?? "sanitize",
    toolRouterConfigJson: input.toolRouterConfig ?? {},
    createdAt: now,
    updatedAt: now,
  };
  db.insert(mcpGateways).values(row).run();
  return getMcpGatewayById(userUid, id)!;
}

export function updateMcpGateway(
  userUid: string,
  gatewayId: string,
  patch: Partial<UpsertMcpGatewayInput>,
): McpGatewayRecord | null {
  const existing = getMcpGatewayById(userUid, gatewayId);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.update(mcpGateways)
    .set({
      ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.authMode !== undefined ? { authMode: patch.authMode } : {}),
      ...(patch.defaultDecision !== undefined ? { defaultDecision: patch.defaultDecision } : {}),
      ...(patch.maxRisk !== undefined ? { maxRisk: patch.maxRisk } : {}),
      ...(patch.requireApprovalFor !== undefined
        ? { requireApprovalForJson: patch.requireApprovalFor as DbRisk[] }
        : {}),
      ...(patch.rateLimitPerMin !== undefined
        ? { rateLimitPerMin: Math.max(5, Math.min(3000, Math.floor(patch.rateLimitPerMin))) }
        : {}),
      ...(patch.allowedTokenIds !== undefined ? { allowedTokenIdsJson: patch.allowedTokenIds } : {}),
      ...(patch.includeBuiltInGroups !== undefined
        ? { includeBuiltInGroupsJson: patch.includeBuiltInGroups }
        : {}),
      ...(patch.includeAppIds !== undefined ? { includeAppIdsJson: patch.includeAppIds } : {}),
      ...(patch.routingMode !== undefined ? { routingMode: patch.routingMode } : {}),
      ...(patch.aiFirewallEnabled !== undefined ? { aiFirewallEnabled: patch.aiFirewallEnabled } : {}),
      ...(patch.injectionMode !== undefined ? { injectionMode: patch.injectionMode } : {}),
      ...(patch.toolRouterConfig !== undefined ? { toolRouterConfigJson: patch.toolRouterConfig } : {}),
      updatedAt: now,
    })
    .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, gatewayId)))
    .run();

  return getMcpGatewayById(userUid, gatewayId);
}

export function deleteMcpGateway(userUid: string, gatewayId: string): boolean {
  const deleted = db
    .delete(mcpGateways)
    .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, gatewayId)))
    .returning({ id: mcpGateways.id })
    .all();
  return deleted.length > 0;
}

export function upsertMcpGatewayServerBinding(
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
  },
): McpGatewayServerBindingRecord | null {
  const gw = db
    .select({ id: mcpGateways.id })
    .from(mcpGateways)
    .where(and(eq(mcpGateways.userUid, userUid), eq(mcpGateways.id, gatewayId)))
    .limit(1)
    .get();
  if (!gw) return null;

  const svc = db
    .select({ id: serviceConnections.id, name: serviceConnections.name })
    .from(serviceConnections)
    .where(and(eq(serviceConnections.userUid, userUid), eq(serviceConnections.id, input.serviceId)))
    .limit(1)
    .get();
  if (!svc) return null;

  const now = new Date().toISOString();
  const existing = db
    .select()
    .from(mcpGatewayServers)
    .where(
      and(
        eq(mcpGatewayServers.userUid, userUid),
        eq(mcpGatewayServers.gatewayId, gatewayId),
        eq(mcpGatewayServers.serviceId, input.serviceId),
      ),
    )
    .limit(1)
    .get();

  if (existing) {
    db.update(mcpGatewayServers)
      .set({
        toolPrefix: input.toolPrefix,
        enabled: input.enabled ?? existing.enabled,
        allowedToolsJson: input.allowedTools ?? existing.allowedToolsJson,
        blockedToolsJson: input.blockedTools ?? existing.blockedToolsJson,
        requireApprovalToolsJson: input.requireApprovalTools ?? existing.requireApprovalToolsJson,
        maxRisk: input.maxRisk ?? existing.maxRisk,
        updatedAt: now,
      })
      .where(eq(mcpGatewayServers.id, existing.id))
      .run();
    const updated = db.select().from(mcpGatewayServers).where(eq(mcpGatewayServers.id, existing.id)).get()!;
    return mapGatewayServerBinding(updated, svc.name);
  }

  const id = `gws_${randomUUID().slice(0, 12)}`;
  db.insert(mcpGatewayServers)
    .values({
      id,
      gatewayId,
      userUid,
      serviceId: input.serviceId,
      toolPrefix: input.toolPrefix,
      enabled: input.enabled ?? true,
      discoveredToolsJson: [],
      allowedToolsJson: input.allowedTools ?? [],
      blockedToolsJson: input.blockedTools ?? [],
      requireApprovalToolsJson: input.requireApprovalTools ?? [],
      maxRisk: input.maxRisk ?? "write",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const inserted = db.select().from(mcpGatewayServers).where(eq(mcpGatewayServers.id, id)).get()!;
  return mapGatewayServerBinding(inserted, svc.name);
}

export function removeMcpGatewayServerBinding(
  userUid: string,
  gatewayId: string,
  serviceId: string,
): boolean {
  const deleted = db
    .delete(mcpGatewayServers)
    .where(
      and(
        eq(mcpGatewayServers.userUid, userUid),
        eq(mcpGatewayServers.gatewayId, gatewayId),
        eq(mcpGatewayServers.serviceId, serviceId),
      ),
    )
    .returning({ id: mcpGatewayServers.id })
    .all();
  return deleted.length > 0;
}

export function recordMcpGatewayLog(
  userUid: string,
  entry: Omit<McpGatewayLogRecord, "id" | "createdAt">,
): McpGatewayLogRecord {
  const id = `gwl_${randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();
  db.insert(mcpGatewayLogs)
    .values({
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
      argsPreview: entry.argsPreview.slice(0, 1000),
      resultPreview: entry.resultPreview.slice(0, 1000),
      createdAt,
    })
    .run();
  return { id, createdAt, ...entry };
}

export function listMcpGatewayLogs(
  userUid: string,
  filters?: { gatewayId?: string; status?: string; search?: string; limit?: number },
): McpGatewayLogRecord[] {
  const limit = Math.max(1, Math.min(500, Math.floor(filters?.limit ?? 100)));
  const rows = db
    .select()
    .from(mcpGatewayLogs)
    .where(eq(mcpGatewayLogs.userUid, userUid))
    .orderBy(desc(mcpGatewayLogs.createdAt))
    .limit(limit * 2)
    .all();

  const searchLower = filters?.search?.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (filters?.gatewayId && row.gatewayId !== filters.gatewayId) return false;
    if (filters?.status && row.status !== filters.status) return false;
    if (searchLower) {
      const hay = `${row.toolName} ${row.gatewaySlug} ${row.tokenName} ${row.policyReason}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  return filtered.slice(0, limit).map((row) => ({
    id: row.id,
    gatewayId: row.gatewayId,
    gatewaySlug: row.gatewaySlug,
    gatewayName: row.gatewayName,
    ...(row.tokenId ? { tokenId: row.tokenId } : {}),
    tokenName: row.tokenName,
    ...(row.tokenPrefix ? { tokenPrefix: row.tokenPrefix } : {}),
    clientAgent: row.clientAgent,
    rpcMethod: row.rpcMethod,
    upstreamType: row.upstreamType,
    ...(row.upstreamId ? { upstreamId: row.upstreamId } : {}),
    upstreamName: row.upstreamName,
    toolName: row.toolName,
    originalToolName: row.originalToolName,
    risk: (row.risk as OperationRisk) || "read",
    decision: row.decision,
    policyReason: row.policyReason,
    status: row.status,
    httpStatus: row.httpStatus,
    latencyMs: row.latencyMs,
    redactedCount: row.redactedCount,
    argsPreview: row.argsPreview,
    resultPreview: row.resultPreview,
    createdAt: row.createdAt,
  }));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

export function computeGatewayAnalytics(
  userUid: string,
  windowHours = 24,
  gatewayId?: string,
): GatewayAnalyticsResponse {
  const safeHours = Math.max(1, Math.min(24 * 30, Math.floor(windowHours)));
  const cutoffIso = new Date(Date.now() - safeHours * 3_600_000).toISOString();

  const conditions = [eq(mcpGatewayLogs.userUid, userUid), gte(mcpGatewayLogs.createdAt, cutoffIso)];
  if (gatewayId) conditions.push(eq(mcpGatewayLogs.gatewayId, gatewayId));

  const rows = db
    .select()
    .from(mcpGatewayLogs)
    .where(and(...conditions))
    .orderBy(desc(mcpGatewayLogs.createdAt))
    .limit(5000)
    .all();

  const latencies = rows.map((r) => Number(r.latencyMs) || 0).sort((a, b) => a - b);
  const errorCalls = rows.filter((r) => r.status === "error" || r.httpStatus >= 400).length;
  const blockedCalls = rows.filter((r) => r.decision === "block" || r.status === "blocked").length;
  const redactionsTotal = rows.reduce((sum, r) => sum + (Number(r.redactedCount) || 0), 0);

  const gwMap = new Map<
    string,
    { gatewayId: string; gatewaySlug: string; gatewayName: string; calls: number; errors: number; blocked: number; latencies: number[] }
  >();
  const toolMap = new Map<string, { toolName: string; calls: number; errors: number; totalMs: number }>();
  const bucketMap = new Map<string, { bucket: string; calls: number; errors: number; blocked: number }>();

  for (const r of rows) {
    const gwEntry = gwMap.get(r.gatewayId) ?? {
      gatewayId: r.gatewayId,
      gatewaySlug: r.gatewaySlug,
      gatewayName: r.gatewayName,
      calls: 0,
      errors: 0,
      blocked: 0,
      latencies: [],
    };
    gwEntry.calls += 1;
    if (r.status === "error" || r.httpStatus >= 400) gwEntry.errors += 1;
    if (r.decision === "block" || r.status === "blocked") gwEntry.blocked += 1;
    gwEntry.latencies.push(Number(r.latencyMs) || 0);
    gwMap.set(r.gatewayId, gwEntry);

    const toolEntry = toolMap.get(r.toolName) ?? { toolName: r.toolName, calls: 0, errors: 0, totalMs: 0 };
    toolEntry.calls += 1;
    if (r.status === "error" || r.httpStatus >= 400) toolEntry.errors += 1;
    toolEntry.totalMs += Number(r.latencyMs) || 0;
    toolMap.set(r.toolName, toolEntry);

    const bucketKey = r.createdAt.slice(0, 13) + ":00";
    const bEntry = bucketMap.get(bucketKey) ?? { bucket: bucketKey, calls: 0, errors: 0, blocked: 0 };
    bEntry.calls += 1;
    if (r.status === "error" || r.httpStatus >= 400) bEntry.errors += 1;
    if (r.decision === "block" || r.status === "blocked") bEntry.blocked += 1;
    bucketMap.set(bucketKey, bEntry);
  }

  return {
    windowHours: safeHours,
    totalCalls: rows.length,
    errorCalls,
    errorRatePercent: rows.length > 0 ? Math.round((errorCalls / rows.length) * 1000) / 10 : 0,
    blockedCalls,
    redactionsTotal,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    byGateway: [...gwMap.values()]
      .map((g) => {
        const sorted = [...g.latencies].sort((a, b) => a - b);
        return {
          gatewayId: g.gatewayId,
          gatewaySlug: g.gatewaySlug,
          gatewayName: g.gatewayName,
          calls: g.calls,
          errors: g.errors,
          blocked: g.blocked,
          p95LatencyMs: percentile(sorted, 95),
        };
      })
      .sort((a, b) => b.calls - a.calls),
    byTool: [...toolMap.values()]
      .map((t) => ({
        toolName: t.toolName,
        calls: t.calls,
        errors: t.errors,
        avgLatencyMs: t.calls > 0 ? Math.round(t.totalMs / t.calls) : 0,
      }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 20),
    timeline: [...bucketMap.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)),
  };
}

function mapFirewallRuleRow(row: typeof mcpFirewallRules.$inferSelect): McpFirewallRuleRecord {
  return {
    id: row.id,
    ...(row.gatewayId ? { gatewayId: row.gatewayId } : {}),
    name: row.name,
    priority: Number(row.priority) || 100,
    enabled: Boolean(row.enabled),
    stage: (row.stage as FirewallStage) === "ai" ? "ai" : "deterministic",
    direction:
      row.direction === "inbound" || row.direction === "outbound" ? row.direction : "both",
    action: (row.action as FirewallAction) || "block",
    toolPattern: row.toolPattern,
    argRules: row.argRulesJson && typeof row.argRulesJson === "object" ? row.argRulesJson : {},
    ...(row.regexPattern ? { regexPattern: row.regexPattern } : {}),
    ...(row.naturalLanguagePolicy ? { naturalLanguagePolicy: row.naturalLanguagePolicy } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listFirewallRules(userUid: string, gatewayId?: string): McpFirewallRuleRecord[] {
  const rows = db
    .select()
    .from(mcpFirewallRules)
    .where(eq(mcpFirewallRules.userUid, userUid))
    .all()
    .sort((a, b) => a.priority - b.priority);

  return rows
    .filter((r) => !gatewayId || !r.gatewayId || r.gatewayId === gatewayId)
    .map(mapFirewallRuleRow);
}

export function createFirewallRule(
  userUid: string,
  input: {
    gatewayId?: string;
    name: string;
    priority?: number;
    enabled?: boolean;
    stage?: FirewallStage;
    direction?: FirewallDirection;
    action?: FirewallAction;
    toolPattern?: string;
    argRules?: Record<string, unknown>;
    regexPattern?: string;
    naturalLanguagePolicy?: string;
  },
): McpFirewallRuleRecord {
  const id = `fwr_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.insert(mcpFirewallRules)
    .values({
      id,
      userUid,
      gatewayId: input.gatewayId ?? null,
      name: input.name,
      priority: Math.max(1, Math.min(1000, Math.floor(input.priority ?? 100))),
      enabled: input.enabled ?? true,
      stage: input.stage ?? "deterministic",
      direction: input.direction ?? "both",
      action: input.action ?? "block",
      toolPattern: input.toolPattern ?? "*",
      argRulesJson: input.argRules ?? {},
      regexPattern: input.regexPattern ?? null,
      naturalLanguagePolicy: input.naturalLanguagePolicy ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const inserted = db.select().from(mcpFirewallRules).where(eq(mcpFirewallRules.id, id)).get()!;
  return mapFirewallRuleRow(inserted);
}

export function updateFirewallRule(
  userUid: string,
  ruleId: string,
  patch: Partial<{
    gatewayId: string | null;
    name: string;
    priority: number;
    enabled: boolean;
    stage: FirewallStage;
    direction: FirewallDirection;
    action: FirewallAction;
    toolPattern: string;
    argRules: Record<string, unknown>;
    regexPattern: string | null;
    naturalLanguagePolicy: string | null;
  }>,
): McpFirewallRuleRecord | null {
  const existing = db
    .select()
    .from(mcpFirewallRules)
    .where(and(eq(mcpFirewallRules.userUid, userUid), eq(mcpFirewallRules.id, ruleId)))
    .limit(1)
    .get();
  if (!existing) return null;
  const now = new Date().toISOString();
  db.update(mcpFirewallRules)
    .set({
      ...(patch.gatewayId !== undefined ? { gatewayId: patch.gatewayId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.priority !== undefined ? { priority: Math.max(1, Math.min(1000, Math.floor(patch.priority))) } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
      ...(patch.direction !== undefined ? { direction: patch.direction } : {}),
      ...(patch.action !== undefined ? { action: patch.action } : {}),
      ...(patch.toolPattern !== undefined ? { toolPattern: patch.toolPattern } : {}),
      ...(patch.argRules !== undefined ? { argRulesJson: patch.argRules } : {}),
      ...(patch.regexPattern !== undefined ? { regexPattern: patch.regexPattern } : {}),
      ...(patch.naturalLanguagePolicy !== undefined
        ? { naturalLanguagePolicy: patch.naturalLanguagePolicy }
        : {}),
      updatedAt: now,
    })
    .where(eq(mcpFirewallRules.id, ruleId))
    .run();
  const updated = db.select().from(mcpFirewallRules).where(eq(mcpFirewallRules.id, ruleId)).get()!;
  return mapFirewallRuleRow(updated);
}

export function deleteFirewallRule(userUid: string, ruleId: string): boolean {
  const deleted = db
    .delete(mcpFirewallRules)
    .where(and(eq(mcpFirewallRules.userUid, userUid), eq(mcpFirewallRules.id, ruleId)))
    .returning({ id: mcpFirewallRules.id })
    .all();
  return deleted.length > 0;
}

export function recordFirewallEvent(
  userUid: string,
  entry: Omit<McpFirewallEventRecord, "id" | "createdAt">,
): McpFirewallEventRecord {
  const id = `fwe_${randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();
  db.insert(mcpFirewallEvents)
    .values({
      id,
      userUid,
      gatewayId: entry.gatewayId ?? null,
      ruleId: entry.ruleId ?? null,
      ruleName: entry.ruleName,
      toolName: entry.toolName,
      direction: entry.direction,
      decision: entry.decision,
      matchedCategory: entry.matchedCategory,
      redactedCount: entry.redactedCount,
      details: entry.details.slice(0, 1000),
      createdAt,
    })
    .run();
  return { id, createdAt, ...entry };
}

export function listFirewallEvents(
  userUid: string,
  options?: { gatewayId?: string; limit?: number },
): McpFirewallEventRecord[] {
  const limit = Math.max(1, Math.min(300, Math.floor(options?.limit ?? 100)));
  const rows = db
    .select()
    .from(mcpFirewallEvents)
    .where(eq(mcpFirewallEvents.userUid, userUid))
    .orderBy(desc(mcpFirewallEvents.createdAt))
    .limit(limit * 2)
    .all();
  return rows
    .filter((r) => !options?.gatewayId || r.gatewayId === options.gatewayId)
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      ...(r.gatewayId ? { gatewayId: r.gatewayId } : {}),
      ...(r.ruleId ? { ruleId: r.ruleId } : {}),
      ruleName: r.ruleName,
      toolName: r.toolName,
      direction: (r.direction as FirewallDirection) || "inbound",
      decision: (r.decision as FirewallAction) || "allow",
      matchedCategory: (r.matchedCategory as FirewallMatchCategory) || "none",
      redactedCount: Number(r.redactedCount) || 0,
      details: r.details,
      createdAt: r.createdAt,
    }));
}

function mapTriggerRow(row: typeof appWebhookTriggers.$inferSelect): AppWebhookTriggerRecord {
  return {
    id: row.id,
    appId: row.appId,
    ...(row.accountId ? { accountId: row.accountId } : {}),
    eventType: row.eventType,
    name: row.name,
    secretMasked: row.secretMasked,
    enabled: Boolean(row.enabled),
    ...(row.targetActionId ? { targetActionId: row.targetActionId } : {}),
    targetType: (row.targetType as TriggerTargetType) || "none",
    ...(row.targetUrl ? { targetUrl: row.targetUrl } : {}),
    ...(row.targetDeviceId ? { targetDeviceId: row.targetDeviceId } : {}),
    eventFilter:
      row.eventFilterJson && typeof row.eventFilterJson === "object" ? row.eventFilterJson : {},
    retryMax: Number(row.retryMax) || 3,
    triggerCount: Number(row.triggerCount) || 0,
    ...(row.lastTriggeredAt ? { lastTriggeredAt: row.lastTriggeredAt } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listWebhookTriggers(userUid: string): AppWebhookTriggerRecord[] {
  return db
    .select()
    .from(appWebhookTriggers)
    .where(eq(appWebhookTriggers.userUid, userUid))
    .orderBy(desc(appWebhookTriggers.updatedAt))
    .all()
    .map(mapTriggerRow);
}

export function getWebhookTriggerWithSecret(
  triggerId: string,
  userUid?: string,
): { trigger: AppWebhookTriggerRecord; userUid: string; signingSecret: string } | null {
  const row = userUid
    ? db
        .select()
        .from(appWebhookTriggers)
        .where(and(eq(appWebhookTriggers.id, triggerId), eq(appWebhookTriggers.userUid, userUid)))
        .limit(1)
        .get()
    : db
        .select()
        .from(appWebhookTriggers)
        .where(eq(appWebhookTriggers.id, triggerId))
        .limit(1)
        .get();
  if (!row) return null;
  const signingSecret = decryptSecretValue({
    ciphertext: row.signingSecretCiphertext,
    iv: row.signingSecretIv,
    authTag: row.signingSecretAuthTag,
  });
  return {
    trigger: mapTriggerRow(row),
    userUid: row.userUid,
    signingSecret,
  };
}

export function createWebhookTrigger(
  userUid: string,
  input: {
    appId?: string;
    accountId?: string;
    eventType: string;
    name: string;
    signingSecret?: string;
    enabled?: boolean;
    targetActionId?: string;
    targetType?: TriggerTargetType;
    targetUrl?: string;
    targetDeviceId?: string;
    eventFilter?: Record<string, unknown>;
    retryMax?: number;
  },
): { trigger: AppWebhookTriggerRecord; signingSecretPlaintext: string } {
  const id = `trg_${randomUUID().slice(0, 12)}`;
  const rawSecret = input.signingSecret?.trim() || `whsec_${randomUUID().replace(/-/g, "")}`;
  const enc = encryptSecretValue(rawSecret);
  const now = new Date().toISOString();

  db.insert(appWebhookTriggers)
    .values({
      id,
      userUid,
      appId: input.appId ?? "gateway",
      accountId: input.accountId ?? null,
      eventType: input.eventType,
      name: input.name,
      signingSecretCiphertext: enc.ciphertext,
      signingSecretIv: enc.iv,
      signingSecretAuthTag: enc.authTag,
      secretMasked: maskSecretValue(rawSecret),
      enabled: input.enabled ?? true,
      targetActionId: input.targetActionId ?? null,
      targetType: input.targetType ?? "none",
      targetUrl: input.targetUrl ?? null,
      targetDeviceId: input.targetDeviceId ?? null,
      eventFilterJson: input.eventFilter ?? {},
      retryMax: Math.max(0, Math.min(10, Math.floor(input.retryMax ?? 3))),
      triggerCount: 0,
      lastTriggeredAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const row = db.select().from(appWebhookTriggers).where(eq(appWebhookTriggers.id, id)).get()!;
  return { trigger: mapTriggerRow(row), signingSecretPlaintext: rawSecret };
}

export function updateWebhookTrigger(
  userUid: string,
  triggerId: string,
  patch: Partial<{
    name: string;
    eventType: string;
    enabled: boolean;
    targetType: TriggerTargetType;
    targetUrl: string | null;
    targetDeviceId: string | null;
    targetActionId: string | null;
    eventFilter: Record<string, unknown>;
    retryMax: number;
  }>,
): AppWebhookTriggerRecord | null {
  const existing = db
    .select()
    .from(appWebhookTriggers)
    .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)))
    .limit(1)
    .get();
  if (!existing) return null;
  const now = new Date().toISOString();
  db.update(appWebhookTriggers)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.eventType !== undefined ? { eventType: patch.eventType } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.targetType !== undefined ? { targetType: patch.targetType } : {}),
      ...(patch.targetUrl !== undefined ? { targetUrl: patch.targetUrl } : {}),
      ...(patch.targetDeviceId !== undefined ? { targetDeviceId: patch.targetDeviceId } : {}),
      ...(patch.targetActionId !== undefined ? { targetActionId: patch.targetActionId } : {}),
      ...(patch.eventFilter !== undefined ? { eventFilterJson: patch.eventFilter } : {}),
      ...(patch.retryMax !== undefined
        ? { retryMax: Math.max(0, Math.min(10, Math.floor(patch.retryMax))) }
        : {}),
      updatedAt: now,
    })
    .where(eq(appWebhookTriggers.id, triggerId))
    .run();
  const updated = db.select().from(appWebhookTriggers).where(eq(appWebhookTriggers.id, triggerId)).get()!;
  return mapTriggerRow(updated);
}

export function deleteWebhookTrigger(userUid: string, triggerId: string): boolean {
  const deleted = db
    .delete(appWebhookTriggers)
    .where(and(eq(appWebhookTriggers.userUid, userUid), eq(appWebhookTriggers.id, triggerId)))
    .returning({ id: appWebhookTriggers.id })
    .all();
  return deleted.length > 0;
}

export function incrementWebhookTriggerHit(triggerId: string): void {
  const row = db
    .select({ triggerCount: appWebhookTriggers.triggerCount })
    .from(appWebhookTriggers)
    .where(eq(appWebhookTriggers.id, triggerId))
    .limit(1)
    .get();
  if (!row) return;
  const now = new Date().toISOString();
  db.update(appWebhookTriggers)
    .set({
      triggerCount: (Number(row.triggerCount) || 0) + 1,
      lastTriggeredAt: now,
      updatedAt: now,
    })
    .where(eq(appWebhookTriggers.id, triggerId))
    .run();
}

function mapDeliveryRow(row: typeof mcpTriggerDeliveries.$inferSelect): TriggerDeliveryRecord {
  return {
    id: row.id,
    triggerId: row.triggerId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: (row.status as TriggerDeliveryStatus) || "pending",
    attemptCount: Number(row.attemptCount) || 0,
    ...(row.httpStatus !== null && row.httpStatus !== undefined ? { httpStatus: row.httpStatus } : {}),
    latencyMs: Number(row.latencyMs) || 0,
    payloadPreview: row.payloadPreview,
    responsePreview: row.responsePreview,
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.nextRetryAt ? { nextRetryAt: row.nextRetryAt } : {}),
    createdAt: row.createdAt,
    ...(row.deliveredAt ? { deliveredAt: row.deliveredAt } : {}),
  };
}

export function getTriggerDeliveryByEventId(
  triggerId: string,
  eventId: string,
): TriggerDeliveryRecord | null {
  const row = db
    .select()
    .from(mcpTriggerDeliveries)
    .where(and(eq(mcpTriggerDeliveries.triggerId, triggerId), eq(mcpTriggerDeliveries.eventId, eventId)))
    .limit(1)
    .get();
  return row ? mapDeliveryRow(row) : null;
}

export function createTriggerDelivery(
  userUid: string,
  input: {
    triggerId: string;
    eventId: string;
    eventType: string;
    status: TriggerDeliveryStatus;
    attemptCount?: number;
    httpStatus?: number;
    latencyMs?: number;
    payloadPreview?: string;
    responsePreview?: string;
    errorMessage?: string;
    nextRetryAt?: string;
    deliveredAt?: string;
  },
): TriggerDeliveryRecord {
  const id = `del_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.insert(mcpTriggerDeliveries)
    .values({
      id,
      userUid,
      triggerId: input.triggerId,
      eventId: input.eventId,
      eventType: input.eventType,
      status: input.status,
      attemptCount: input.attemptCount ?? 0,
      httpStatus: input.httpStatus ?? null,
      latencyMs: input.latencyMs ?? 0,
      payloadPreview: (input.payloadPreview ?? "").slice(0, 1500),
      responsePreview: (input.responsePreview ?? "").slice(0, 1500),
      errorMessage: input.errorMessage ?? null,
      nextRetryAt: input.nextRetryAt ?? null,
      createdAt: now,
      deliveredAt: input.deliveredAt ?? null,
    })
    .run();
  return mapDeliveryRow(
    db.select().from(mcpTriggerDeliveries).where(eq(mcpTriggerDeliveries.id, id)).get()!,
  );
}

export function updateTriggerDelivery(
  deliveryId: string,
  patch: Partial<{
    status: TriggerDeliveryStatus;
    attemptCount: number;
    httpStatus: number | null;
    latencyMs: number;
    responsePreview: string;
    errorMessage: string | null;
    nextRetryAt: string | null;
    deliveredAt: string | null;
  }>,
): TriggerDeliveryRecord | null {
  db.update(mcpTriggerDeliveries)
    .set({
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.attemptCount !== undefined ? { attemptCount: patch.attemptCount } : {}),
      ...(patch.httpStatus !== undefined ? { httpStatus: patch.httpStatus } : {}),
      ...(patch.latencyMs !== undefined ? { latencyMs: patch.latencyMs } : {}),
      ...(patch.responsePreview !== undefined
        ? { responsePreview: patch.responsePreview.slice(0, 1500) }
        : {}),
      ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
      ...(patch.nextRetryAt !== undefined ? { nextRetryAt: patch.nextRetryAt } : {}),
      ...(patch.deliveredAt !== undefined ? { deliveredAt: patch.deliveredAt } : {}),
    })
    .where(eq(mcpTriggerDeliveries.id, deliveryId))
    .run();
  const row = db
    .select()
    .from(mcpTriggerDeliveries)
    .where(eq(mcpTriggerDeliveries.id, deliveryId))
    .limit(1)
    .get();
  return row ? mapDeliveryRow(row) : null;
}

export function listTriggerDeliveries(
  userUid: string,
  options?: { triggerId?: string; limit?: number },
): TriggerDeliveryRecord[] {
  const limit = Math.max(1, Math.min(300, Math.floor(options?.limit ?? 100)));
  const rows = db
    .select()
    .from(mcpTriggerDeliveries)
    .where(eq(mcpTriggerDeliveries.userUid, userUid))
    .orderBy(desc(mcpTriggerDeliveries.createdAt))
    .limit(limit * 2)
    .all();
  return rows
    .filter((r) => !options?.triggerId || r.triggerId === options.triggerId)
    .slice(0, limit)
    .map(mapDeliveryRow);
}

export function listDueRetryTriggerDeliveries(nowIso = new Date().toISOString()): Array<
  TriggerDeliveryRecord & { userUid: string }
> {
  const rows = db
    .select()
    .from(mcpTriggerDeliveries)
    .where(eq(mcpTriggerDeliveries.status, "retrying"))
    .limit(50)
    .all();
  return rows
    .filter((r) => r.nextRetryAt && r.nextRetryAt <= nowIso)
    .map((r) => ({ ...mapDeliveryRow(r), userUid: r.userUid }));
}

function mapWorkspaceMemberRow(row: typeof workspaceMembers.$inferSelect): WorkspaceMemberRecord {
  return {
    id: row.id,
    ownerUid: row.ownerUid,
    ...(row.memberUid ? { memberUid: row.memberUid } : {}),
    memberEmail: row.memberEmail,
    role: (row.role as WorkspaceMemberRole) || "viewer",
    allowedGatewayIds: Array.isArray(row.allowedGatewayIdsJson) ? row.allowedGatewayIdsJson : [],
    status: (row.status as WorkspaceMemberStatus) || "active",
    invitedBy: row.invitedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listWorkspaceMembers(ownerUid: string): WorkspaceMemberRecord[] {
  return db
    .select()
    .from(workspaceMembers)
    .where(eq(workspaceMembers.ownerUid, ownerUid))
    .orderBy(desc(workspaceMembers.updatedAt))
    .all()
    .map(mapWorkspaceMemberRow);
}

export function upsertWorkspaceMember(
  ownerUid: string,
  input: {
    memberEmail: string;
    role: WorkspaceMemberRole;
    allowedGatewayIds?: string[];
    status?: WorkspaceMemberStatus;
    invitedBy: string;
  },
): WorkspaceMemberRecord {
  const normalizedEmail = input.memberEmail.trim().toLowerCase();
  const matchedUser = db
    .select({ uid: users.uid })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1)
    .get();
  const now = new Date().toISOString();

  const existing = db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.ownerUid, ownerUid), eq(workspaceMembers.memberEmail, normalizedEmail)))
    .limit(1)
    .get();

  if (existing) {
    db.update(workspaceMembers)
      .set({
        role: input.role,
        allowedGatewayIdsJson: input.allowedGatewayIds ?? existing.allowedGatewayIdsJson,
        status: input.status ?? existing.status,
        memberUid: matchedUser?.uid ?? existing.memberUid,
        updatedAt: now,
      })
      .where(eq(workspaceMembers.id, existing.id))
      .run();
    return mapWorkspaceMemberRow(
      db.select().from(workspaceMembers).where(eq(workspaceMembers.id, existing.id)).get()!,
    );
  }

  const id = `mem_${randomUUID().slice(0, 12)}`;
  db.insert(workspaceMembers)
    .values({
      id,
      ownerUid,
      memberUid: matchedUser?.uid ?? null,
      memberEmail: normalizedEmail,
      role: input.role,
      allowedGatewayIdsJson: input.allowedGatewayIds ?? [],
      status: input.status ?? "active",
      invitedBy: input.invitedBy,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return mapWorkspaceMemberRow(
    db.select().from(workspaceMembers).where(eq(workspaceMembers.id, id)).get()!,
  );
}

export function deleteWorkspaceMember(ownerUid: string, memberId: string): boolean {
  const deleted = db
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.ownerUid, ownerUid), eq(workspaceMembers.id, memberId)))
    .returning({ id: workspaceMembers.id })
    .all();
  return deleted.length > 0;
}

export function getActiveMembershipForUser(
  memberUid: string,
  memberEmail: string,
  ownerUid: string,
): WorkspaceMemberRecord | null {
  if (memberUid === ownerUid) return null;
  const rows = db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.ownerUid, ownerUid), eq(workspaceMembers.status, "active")))
    .all();
  const normalized = memberEmail.trim().toLowerCase();
  const match = rows.find((r) => r.memberUid === memberUid || r.memberEmail === normalized);
  return match ? mapWorkspaceMemberRow(match) : null;
}

export function listMembershipsForUser(memberUid: string, memberEmail: string): WorkspaceMemberRecord[] {
  const normalized = memberEmail.trim().toLowerCase();
  const rows = db
    .select()
    .from(workspaceMembers)
    .where(eq(workspaceMembers.status, "active"))
    .all();
  return rows
    .filter((r) => r.memberUid === memberUid || r.memberEmail === normalized)
    .map(mapWorkspaceMemberRow);
}
