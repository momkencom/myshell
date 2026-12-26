import crypto from "node:crypto";
import { and, desc, eq, lte } from "drizzle-orm";
import type { DeviceRecord } from "@myshell/contracts";
import { backupArchives, backupJobs, db } from "@myshell/database";
import type { RelayCoordinator } from "@myshell/relay";
import {
  computeNextBackupRunAt,
  validateBackupEngine,
  type SupportedBackupEngine,
} from "@myshell/security";
import {
  buildRedactedDatabaseSnapshot,
  listReadOnlyDatabaseConnections,
  WORKSPACE_SQLITE_CONNECTION_ID,
} from "./read-only-db.js";

export interface BackupRunnerStore {
  relay: RelayCoordinator;
  getDevice: (userUid: string, id: string) => Promise<DeviceRecord | undefined>;
  getDecryptedVaultSecret?: ((userUid: string, secretId: string) => Promise<string | undefined>) | undefined;
  getDecryptedVaultSecretByPath?: ((userUid: string, path: string) => Promise<string | undefined>) | undefined;
}

export async function resolveBackupEncryptionKey(
  store: BackupRunnerStore,
  uid: string,
  encryptionRef?: string | null,
): Promise<string | undefined> {
  const ref = encryptionRef?.trim() ?? "";
  if (ref.startsWith("vault:/") && store.getDecryptedVaultSecretByPath) {
    const vaultPath = ref.slice("vault:".length);
    try {
      const secretVal = await store.getDecryptedVaultSecretByPath(uid, vaultPath);
      if (secretVal && secretVal.trim()) return secretVal.trim();
    } catch {
      // Fallback cleanly to environment vault key or device-derived fallback key
    }
  }
  const envKey = process.env["MYSHELL_BACKUP_KEY"]?.trim() || process.env["MYSHELL_VAULT_KEY"]?.trim();
  return envKey || undefined;
}

async function pruneOldJobArchives(params: {
  store: BackupRunnerStore;
  uid: string;
  device: DeviceRecord;
  jobId?: string | null;
  retentionCount: number;
}): Promise<number> {
  const retention = Math.max(1, Math.min(90, Math.floor(params.retentionCount || 7)));
  const rows = params.jobId
    ? await db
        .select()
        .from(backupArchives)
        .where(
          and(
            eq(backupArchives.userUid, params.uid),
            eq(backupArchives.jobId, params.jobId),
            eq(backupArchives.status, "completed"),
          ),
        )
        .orderBy(desc(backupArchives.createdAt))
    : await db
        .select()
        .from(backupArchives)
        .where(
          and(
            eq(backupArchives.userUid, params.uid),
            eq(backupArchives.deviceId, params.device.id),
            eq(backupArchives.status, "completed"),
          ),
        )
        .orderBy(desc(backupArchives.createdAt));

  if (rows.length <= retention) return 0;
  const expired = rows.slice(retention);
  const archiveNames = expired.map((r) => r.archiveName).filter(Boolean);

  if (archiveNames.length > 0 && params.store.relay.hasLiveAgent(params.device.id)) {
    const env = params.store.relay.createEnvelope(params.device.id, {
      toolName: "backup.prune",
      toolGroup: "backups",
      risk: "destructive" as const,
      content: JSON.stringify({ archiveNames }),
      approvalGranted: true,
      source: "internal" as const,
      policy: params.device.policy,
    });
    await params.store.relay.dispatchToLiveAgent(env, 10_000).catch(() => undefined);
  }

  for (const row of expired) {
    await db
      .update(backupArchives)
      .set({ status: "pruned" })
      .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, row.id)));
  }
  return expired.length;
}

export async function executeBackupArchiveNow(params: {
  store: BackupRunnerStore;
  uid: string;
  deviceId: string;
  actor: string;
  engine?: unknown;
  connectionId?: string | null | undefined;
  targetPath?: string | undefined;
  jobId?: string | null | undefined;
  encryptionRef?: string | null | undefined;
  retentionCount?: number | undefined;
}): Promise<
  | {
      ok: true;
      archive: typeof backupArchives.$inferSelect;
      prunedCount: number;
      executedViaAgent: boolean;
    }
  | { ok: false; error: string }
> {
  const engineCheck = validateBackupEngine(params.engine ?? "filesystem");
  if (!engineCheck.ok) return { ok: false, error: engineCheck.reason };
  const engine: SupportedBackupEngine = engineCheck.engine;

  const device = await params.store.getDevice(params.uid, params.deviceId);
  if (!device) return { ok: false, error: "device-not-found" };
  if (device.status === "revoked") return { ok: false, error: "device-revoked" };

  let connectionId = params.connectionId?.trim() || null;
  let targetLabel = (params.targetPath ?? "").trim();

  if (engine !== "filesystem") {
    const connections = await listReadOnlyDatabaseConnections(params.uid);
    if (!connectionId && targetLabel === WORKSPACE_SQLITE_CONNECTION_ID) {
      connectionId = WORKSPACE_SQLITE_CONNECTION_ID;
    } else if (!connectionId && !targetLabel) {
      const matching = connections.find((c) => c.engine === engine);
      if (matching) connectionId = matching.id;
    }
    if (connectionId) {
      const conn = connections.find((c) => c.id === connectionId);
      if (!conn) return { ok: false, error: "database-connection-not-found" };
      if (!targetLabel) targetLabel = `${conn.engine}:${conn.name}`;
    } else if (engine === "postgres" || engine === "mysql") {
      return { ok: false, error: "database-connection-required" };
    } else if (!targetLabel) {
      return { ok: false, error: "backup-target-required" };
    }
  } else if (!targetLabel) {
    return { ok: false, error: "backup-target-required" };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const archiveId = `barc-${crypto.randomBytes(6).toString("hex")}`;
  const defaultArchiveName = `myshell-${engine}-${device.id}-${stamp}.tar.gz.enc`;
  const createdAt = new Date().toISOString();
  const retentionExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  if (!params.store.relay.hasLiveAgent(device.id)) {
    const queued: typeof backupArchives.$inferSelect = {
      id: archiveId,
      userUid: params.uid,
      deviceId: device.id,
      deviceName: device.name,
      jobId: params.jobId ?? null,
      engine,
      connectionId,
      targetPath: targetLabel.slice(0, 300),
      archiveName: defaultArchiveName,
      archivePath: null,
      sizeBytes: 0,
      checksumSha256: crypto
        .createHash("sha256")
        .update(`${device.id}:${engine}:${targetLabel}:${stamp}`)
        .digest("hex"),
      encrypted: 1,
      status: "queued_via_agent",
      retentionExpiresAt,
      verifiedAt: null,
      errorMessage: "device-agent-offline",
      createdByActor: params.actor,
      createdAt,
    };
    await db.insert(backupArchives).values(queued);
    return { ok: true, archive: queued, prunedCount: 0, executedViaAgent: false };
  }

  let agentPayload: Record<string, unknown>;
  if (connectionId) {
    const snapshotRes = await buildRedactedDatabaseSnapshot({
      store: params.store,
      uid: params.uid,
      connectionId,
    });
    if (!snapshotRes.ok) {
      const failedRecord: typeof backupArchives.$inferSelect = {
        id: archiveId,
        userUid: params.uid,
        deviceId: device.id,
        deviceName: device.name,
        jobId: params.jobId ?? null,
        engine,
        connectionId,
        targetPath: targetLabel.slice(0, 300),
        archiveName: defaultArchiveName,
        archivePath: null,
        sizeBytes: 0,
        checksumSha256: crypto.createHash("sha256").update(archiveId).digest("hex"),
        encrypted: 1,
        status: "failed",
        retentionExpiresAt,
        verifiedAt: null,
        errorMessage: snapshotRes.error.slice(0, 240),
        createdByActor: params.actor,
        createdAt,
      };
      await db.insert(backupArchives).values(failedRecord);
      return { ok: false, error: snapshotRes.error };
    }
    const logicalDumpBase64 = Buffer.from(JSON.stringify(snapshotRes.snapshot, null, 2), "utf8").toString(
      "base64",
    );
    agentPayload = {
      engine,
      archiveName: defaultArchiveName,
      logicalDumpBase64,
    };
  } else {
    agentPayload = {
      engine: engine === "sqlite" ? "sqlite" : "filesystem",
      archiveName: defaultArchiveName,
      targetPath: targetLabel,
    };
  }

  const encryptionKey = await resolveBackupEncryptionKey(
    params.store,
    params.uid,
    params.encryptionRef,
  );
  if (encryptionKey) {
    agentPayload["encryptionKey"] = encryptionKey;
  }

  const env = params.store.relay.createEnvelope(device.id, {
    toolName: "backup.create",
    toolGroup: "backups",
    risk: "write" as const,
    ...(connectionId ? {} : { path: targetLabel }),
    content: JSON.stringify(agentPayload),
    approvalGranted: true,
    source: "internal" as const,
    policy: device.policy,
  });

  const agentRes = await params.store.relay.dispatchToLiveAgent(env, 30_000);
  if (!agentRes.result?.allowed || !agentRes.result.output) {
    const errReason = agentRes.result?.reason ?? agentRes.error ?? "agent-backup-failed";
    const failedRecord: typeof backupArchives.$inferSelect = {
      id: archiveId,
      userUid: params.uid,
      deviceId: device.id,
      deviceName: device.name,
      jobId: params.jobId ?? null,
      engine,
      connectionId,
      targetPath: targetLabel.slice(0, 300),
      archiveName: defaultArchiveName,
      archivePath: null,
      sizeBytes: 0,
      checksumSha256: crypto.createHash("sha256").update(archiveId).digest("hex"),
      encrypted: 1,
      status: "failed",
      retentionExpiresAt,
      verifiedAt: null,
      errorMessage: errReason.slice(0, 240),
      createdByActor: params.actor,
      createdAt,
    };
    await db.insert(backupArchives).values(failedRecord);
    return { ok: false, error: errReason };
  }

  const parsed = JSON.parse(agentRes.result.output) as {
    archiveName: string;
    archivePath?: string;
    sizeBytes: number;
    checksumSha256: string;
  };
  const nowIso = new Date().toISOString();
  const completedRecord: typeof backupArchives.$inferSelect = {
    id: archiveId,
    userUid: params.uid,
    deviceId: device.id,
    deviceName: device.name,
    jobId: params.jobId ?? null,
    engine,
    connectionId,
    targetPath: targetLabel.slice(0, 300),
    archiveName: parsed.archiveName || defaultArchiveName,
    archivePath: parsed.archivePath ?? parsed.archiveName ?? defaultArchiveName,
    sizeBytes: Math.max(0, Math.floor(Number(parsed.sizeBytes) || 0)),
    checksumSha256: parsed.checksumSha256,
    encrypted: 1,
    status: "completed",
    retentionExpiresAt,
    verifiedAt: nowIso,
    errorMessage: null,
    createdByActor: params.actor,
    createdAt: nowIso,
  };
  await db.insert(backupArchives).values(completedRecord);

  const prunedCount = await pruneOldJobArchives({
    store: params.store,
    uid: params.uid,
    device,
    jobId: params.jobId ?? null,
    retentionCount: params.retentionCount ?? 7,
  });

  return {
    ok: true,
    archive: completedRecord,
    prunedCount,
    executedViaAgent: true,
  };
}

export async function verifyBackupArchiveById(params: {
  store: BackupRunnerStore;
  uid: string;
  archiveId: string;
}): Promise<
  | {
      ok: true;
      archive: typeof backupArchives.$inferSelect;
      verified: boolean;
      checksumValid: boolean;
      decryptionValid: boolean;
      sizeBytes: number;
      reason: string;
    }
  | { ok: false; error: string }
> {
  const rows = await db
    .select()
    .from(backupArchives)
    .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, params.archiveId)))
    .limit(1);
  const archive = rows[0];
  if (!archive) return { ok: false, error: "backup-archive-not-found" };

  const device = await params.store.getDevice(params.uid, archive.deviceId);
  if (!device) return { ok: false, error: "device-not-found" };
  if (!params.store.relay.hasLiveAgent(device.id)) {
    return { ok: false, error: "device-agent-offline" };
  }

  let encryptionRef: string | null = null;
  if (archive.jobId) {
    const jobs = await db
      .select({ encryptionRef: backupJobs.encryptionRef })
      .from(backupJobs)
      .where(and(eq(backupJobs.userUid, params.uid), eq(backupJobs.id, archive.jobId)))
      .limit(1);
    encryptionRef = jobs[0]?.encryptionRef ?? null;
  }

  const encryptionKey = await resolveBackupEncryptionKey(params.store, params.uid, encryptionRef);
  const verifyPayload: Record<string, unknown> = {
    archiveName: archive.archiveName,
    expectedChecksumSha256: archive.checksumSha256,
  };
  if (encryptionKey) verifyPayload["encryptionKey"] = encryptionKey;

  const env = params.store.relay.createEnvelope(device.id, {
    toolName: "backup.verify",
    toolGroup: "backups",
    risk: "read" as const,
    content: JSON.stringify(verifyPayload),
    approvalGranted: true,
    source: "internal" as const,
    policy: device.policy,
  });

  const agentRes = await params.store.relay.dispatchToLiveAgent(env, 15_000);
  if (!agentRes.result?.allowed || !agentRes.result.output) {
    const reason = agentRes.result?.reason ?? agentRes.error ?? "backup-verify-failed";
    const [updated] = await db
      .update(backupArchives)
      .set({
        status: reason === "archive-not-found" ? "missing" : "corrupt",
        errorMessage: reason.slice(0, 240),
      })
      .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, archive.id)))
      .returning();
    return {
      ok: true,
      archive: updated ?? archive,
      verified: false,
      checksumValid: false,
      decryptionValid: false,
      sizeBytes: archive.sizeBytes,
      reason,
    };
  }

  const parsed = JSON.parse(agentRes.result.output) as {
    verified?: boolean;
    checksumValid?: boolean;
    decryptionValid?: boolean;
    sizeBytes?: number;
    reason?: string;
  };
  const nowIso = new Date().toISOString();
  const isOk = Boolean(parsed.verified);
  const [updated] = await db
    .update(backupArchives)
    .set({
      status: isOk ? "completed" : "corrupt",
      verifiedAt: isOk ? nowIso : archive.verifiedAt,
      sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : archive.sizeBytes,
      errorMessage: isOk ? null : (parsed.reason ?? "verification-failed").slice(0, 240),
    })
    .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, archive.id)))
    .returning();

  return {
    ok: true,
    archive: updated ?? archive,
    verified: isOk,
    checksumValid: parsed.checksumValid ?? isOk,
    decryptionValid: parsed.decryptionValid ?? isOk,
    sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : archive.sizeBytes,
    reason: parsed.reason ?? (isOk ? "verified" : "verification-failed"),
  };
}

export async function deleteBackupArchiveById(params: {
  store: BackupRunnerStore;
  uid: string;
  archiveId: string;
}): Promise<{ ok: true; deleted: true; id: string; deletedFromAgent: boolean } | { ok: false; error: string }> {
  const rows = await db
    .select()
    .from(backupArchives)
    .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, params.archiveId)))
    .limit(1);
  const archive = rows[0];
  if (!archive) return { ok: false, error: "backup-archive-not-found" };

  let deletedFromAgent = false;
  const device = await params.store.getDevice(params.uid, archive.deviceId);
  if (device && params.store.relay.hasLiveAgent(device.id)) {
    const env = params.store.relay.createEnvelope(device.id, {
      toolName: "backup.prune",
      toolGroup: "backups",
      risk: "destructive" as const,
      content: JSON.stringify({ archiveNames: [archive.archiveName] }),
      approvalGranted: true,
      source: "internal" as const,
      policy: device.policy,
    });
    const res = await params.store.relay.dispatchToLiveAgent(env, 8_000).catch(() => undefined);
    deletedFromAgent = Boolean(res?.result?.allowed);
  }

  await db
    .delete(backupArchives)
    .where(and(eq(backupArchives.userUid, params.uid), eq(backupArchives.id, archive.id)));

  return { ok: true, deleted: true, id: archive.id, deletedFromAgent };
}

export async function runBackupJobNow(params: {
  store: BackupRunnerStore;
  uid: string;
  jobId: string;
  actor: string;
}): Promise<
  | {
      ok: true;
      job: typeof backupJobs.$inferSelect;
      archive: typeof backupArchives.$inferSelect;
      prunedCount: number;
    }
  | { ok: false; error: string }
> {
  const rows = await db
    .select()
    .from(backupJobs)
    .where(and(eq(backupJobs.userUid, params.uid), eq(backupJobs.id, params.jobId)))
    .limit(1);
  const job = rows[0];
  if (!job) return { ok: false, error: "backup-job-not-found" };
  if (job.status === "awaiting_confirmation") {
    return { ok: false, error: "backup-job-awaiting-confirmation" };
  }
  if (job.status === "paused") {
    return { ok: false, error: "backup-job-paused" };
  }

  const execRes = await executeBackupArchiveNow({
    store: params.store,
    uid: params.uid,
    deviceId: job.deviceId,
    actor: params.actor,
    engine: job.engine,
    connectionId: job.connectionId,
    targetPath: job.targetPath,
    jobId: job.id,
    encryptionRef: job.encryptionRef,
    retentionCount: job.retentionCount,
  });

  const nowIso = new Date().toISOString();
  const nextRunAt = computeNextBackupRunAt(job.scheduleExpression);

  if (!execRes.ok) {
    await db
      .update(backupJobs)
      .set({
        lastRunAt: nowIso,
        nextRunAt,
        lastError: execRes.error.slice(0, 240),
        updatedAt: nowIso,
      })
      .where(and(eq(backupJobs.userUid, params.uid), eq(backupJobs.id, job.id)));
    return { ok: false, error: execRes.error };
  }

  const [updatedJob] = await db
    .update(backupJobs)
    .set({
      lastRunAt: nowIso,
      nextRunAt,
      lastArchiveId: execRes.archive.id,
      lastError: execRes.executedViaAgent ? null : "device-agent-offline",
      updatedAt: nowIso,
    })
    .where(and(eq(backupJobs.userUid, params.uid), eq(backupJobs.id, job.id)))
    .returning();

  return {
    ok: true,
    job: updatedJob ?? job,
    archive: execRes.archive,
    prunedCount: execRes.prunedCount,
  };
}

export async function processDueBackupJobs(store: BackupRunnerStore): Promise<number> {
  const nowIso = new Date().toISOString();
  const due = await db
    .select()
    .from(backupJobs)
    .where(and(eq(backupJobs.status, "active"), lte(backupJobs.nextRunAt, nowIso)))
    .limit(10);

  let ran = 0;
  for (const job of due) {
    if (!store.relay.hasLiveAgent(job.deviceId)) continue;
    await runBackupJobNow({
      store,
      uid: job.userUid,
      jobId: job.id,
      actor: `backup-job:${job.id}`,
    });
    ran += 1;
  }
  return ran;
}
