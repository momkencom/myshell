import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type {
  DeviceTaskRunRecord,
  DiscoveredAssetKind,
  DiscoveredAssetRecord,
  DiscoveredAssetStatus,
} from "@myshell/contracts";
import { db } from "./connection.js";
import { deviceTaskRuns, discoveredAssets } from "./schema.js";

function mapAssetRow(row: typeof discoveredAssets.$inferSelect): DiscoveredAssetRecord {
  return {
    id: row.id,
    deviceId: row.deviceId,
    assetKey: row.assetKey,
    kind: row.kind as DiscoveredAssetKind,
    name: row.name,
    sourcePath: row.sourcePath,
    sourceLabel: row.sourceLabel,
    transport: (row.transport as DiscoveredAssetRecord["transport"]) ?? null,
    endpointHost: row.endpointHost ?? null,
    endpointUrl: row.endpointUrl ?? null,
    command: row.command ?? null,
    args: Array.isArray(row.args) ? row.args : [],
    envKeyNames: Array.isArray(row.envKeyNames) ? row.envKeyNames : [],
    headerNames: Array.isArray(row.headerNames) ? row.headerNames : [],
    version: row.version ?? null,
    summary: row.summary ?? null,
    status: row.status as DiscoveredAssetStatus,
    linkedServerId: row.linkedServerId ?? null,
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: row.reviewedAt ?? null,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTaskRunRow(row: typeof deviceTaskRuns.$inferSelect): DeviceTaskRunRecord {
  return {
    id: row.id,
    deviceId: row.deviceId,
    scheduleId: row.scheduleId,
    scheduleName: row.scheduleName,
    kind: row.kind,
    status: row.status as DeviceTaskRunRecord["status"],
    summary: row.summary,
    durationMs: row.durationMs,
    findings: Array.isArray(row.findings) ? row.findings : [],
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export interface UpsertDiscoveredAssetInput {
  assetKey: string;
  kind: DiscoveredAssetKind;
  name: string;
  sourcePath: string;
  sourceLabel: string;
  transport?: "streamable-http" | "sse" | "stdio";
  endpointHost?: string;
  endpointUrl?: string;
  command?: string;
  args?: string[];
  envKeyNames?: string[];
  headerNames?: string[];
  version?: string;
  summary?: string;
}

export function upsertDiscoveredAssets(
  userUid: string,
  deviceId: string,
  items: UpsertDiscoveredAssetInput[],
  scannedAt: string,
): { created: number; updated: number; assets: DiscoveredAssetRecord[] } {
  const now = new Date().toISOString();
  const seenAt = scannedAt && Number.isFinite(Date.parse(scannedAt)) ? scannedAt : now;
  let created = 0;
  let updated = 0;

  for (const item of items.slice(0, 500)) {
    const key = item.assetKey.trim().slice(0, 256);
    if (!key) continue;
    const existing = db
      .select()
      .from(discoveredAssets)
      .where(
        and(
          eq(discoveredAssets.userUid, userUid),
          eq(discoveredAssets.deviceId, deviceId),
          eq(discoveredAssets.assetKey, key),
        ),
      )
      .get();

    const safeArgs = (item.args ?? []).slice(0, 24).map((a) => String(a).slice(0, 256));
    const safeEnvKeys = (item.envKeyNames ?? []).slice(0, 64).map((k) => String(k).slice(0, 128));
    const safeHeaderNames = (item.headerNames ?? []).slice(0, 64).map((k) => String(k).slice(0, 128));

    if (existing) {
      // Preserve owner review decision (approved / rejected / disabled) across re-scans.
      db.update(discoveredAssets)
        .set({
          name: item.name.trim().slice(0, 160),
          sourcePath: item.sourcePath.trim().slice(0, 512),
          sourceLabel: item.sourceLabel.trim().slice(0, 120),
          transport: item.transport ?? null,
          endpointHost: item.endpointHost?.slice(0, 256) ?? null,
          endpointUrl: item.endpointUrl?.slice(0, 512) ?? null,
          command: item.command?.slice(0, 256) ?? null,
          args: safeArgs,
          envKeyNames: safeEnvKeys,
          headerNames: safeHeaderNames,
          version: item.version?.slice(0, 80) ?? null,
          summary: item.summary?.slice(0, 400) ?? null,
          lastSeenAt: seenAt,
          updatedAt: now,
        })
        .where(eq(discoveredAssets.id, existing.id))
        .run();
      updated += 1;
    } else {
      db.insert(discoveredAssets)
        .values({
          id: `disc_${crypto.randomBytes(8).toString("hex")}`,
          userUid,
          deviceId,
          assetKey: key,
          kind: item.kind,
          name: item.name.trim().slice(0, 160),
          sourcePath: item.sourcePath.trim().slice(0, 512),
          sourceLabel: item.sourceLabel.trim().slice(0, 120),
          transport: item.transport ?? null,
          endpointHost: item.endpointHost?.slice(0, 256) ?? null,
          endpointUrl: item.endpointUrl?.slice(0, 512) ?? null,
          command: item.command?.slice(0, 256) ?? null,
          args: safeArgs,
          envKeyNames: safeEnvKeys,
          headerNames: safeHeaderNames,
          version: item.version?.slice(0, 80) ?? null,
          summary: item.summary?.slice(0, 400) ?? null,
          status: "pending",
          linkedServerId: null,
          reviewedBy: null,
          reviewedAt: null,
          lastSeenAt: seenAt,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      created += 1;
    }
  }

  return {
    created,
    updated,
    assets: listDiscoveredAssets(userUid, { deviceId }),
  };
}

export function listDiscoveredAssets(
  userUid: string,
  filters?: {
    deviceId?: string;
    kind?: DiscoveredAssetKind;
    status?: DiscoveredAssetStatus;
  },
): DiscoveredAssetRecord[] {
  const conditions = [eq(discoveredAssets.userUid, userUid)];
  if (filters?.deviceId) conditions.push(eq(discoveredAssets.deviceId, filters.deviceId));
  if (filters?.kind) conditions.push(eq(discoveredAssets.kind, filters.kind));
  if (filters?.status) conditions.push(eq(discoveredAssets.status, filters.status));

  const rows = db
    .select()
    .from(discoveredAssets)
    .where(and(...conditions))
    .orderBy(desc(discoveredAssets.lastSeenAt))
    .limit(500)
    .all();

  return rows.map(mapAssetRow);
}

export function getDiscoveredAsset(
  userUid: string,
  assetId: string,
): DiscoveredAssetRecord | undefined {
  const row = db
    .select()
    .from(discoveredAssets)
    .where(and(eq(discoveredAssets.userUid, userUid), eq(discoveredAssets.id, assetId)))
    .get();
  return row ? mapAssetRow(row) : undefined;
}

export function reviewDiscoveredAsset(params: {
  userUid: string;
  assetId: string;
  status: DiscoveredAssetStatus;
  reviewedBy: string;
  linkedServerId?: string | null;
}): DiscoveredAssetRecord | undefined {
  const now = new Date().toISOString();
  const rows = db
    .update(discoveredAssets)
    .set({
      status: params.status,
      reviewedBy: params.reviewedBy,
      reviewedAt: now,
      ...(params.linkedServerId !== undefined ? { linkedServerId: params.linkedServerId } : {}),
      updatedAt: now,
    })
    .where(and(eq(discoveredAssets.userUid, params.userUid), eq(discoveredAssets.id, params.assetId)))
    .returning()
    .all();
  return rows[0] ? mapAssetRow(rows[0]) : undefined;
}

export function recordDeviceTaskRuns(
  userUid: string,
  deviceId: string,
  runs: Array<{
    id: string;
    scheduleId: string;
    scheduleName: string;
    kind: string;
    status: "ok" | "warn" | "fail";
    summary: string;
    durationMs: number;
    findings?: Array<{ label: string; status: "ok" | "warn" | "fail"; detail?: string }>;
    startedAt: string;
    finishedAt: string;
  }>,
): number {
  let inserted = 0;
  for (const run of runs.slice(0, 100)) {
    const id = (run.id || `run_${crypto.randomBytes(6).toString("hex")}`).slice(0, 128);
    const status = run.status === "fail" || run.status === "warn" ? run.status : "ok";
    const findings = (run.findings ?? []).slice(0, 50).map((f) => ({
      label: String(f.label).slice(0, 120),
      status: (f.status === "fail" || f.status === "warn" ? f.status : "ok") as "ok" | "warn" | "fail",
      ...(f.detail ? { detail: String(f.detail).slice(0, 300) } : {}),
    }));
    db.insert(deviceTaskRuns)
      .values({
        id: `${deviceId}:${id}`.slice(0, 200),
        userUid,
        deviceId,
        scheduleId: String(run.scheduleId).slice(0, 128),
        scheduleName: String(run.scheduleName).slice(0, 160),
        kind: String(run.kind).slice(0, 64),
        status,
        summary: String(run.summary).slice(0, 400),
        durationMs: Math.max(0, Math.floor(Number(run.durationMs) || 0)),
        findings,
        startedAt: run.startedAt || new Date().toISOString(),
        finishedAt: run.finishedAt || new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run();
    inserted += 1;
  }
  return inserted;
}

export function listDeviceTaskRuns(
  userUid: string,
  deviceId?: string,
  limit = 50,
): DeviceTaskRunRecord[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const conditions = [eq(deviceTaskRuns.userUid, userUid)];
  if (deviceId) conditions.push(eq(deviceTaskRuns.deviceId, deviceId));
  const rows = db
    .select()
    .from(deviceTaskRuns)
    .where(and(...conditions))
    .orderBy(desc(deviceTaskRuns.finishedAt))
    .limit(safeLimit)
    .all();
  return rows.map(mapTaskRunRow);
}
