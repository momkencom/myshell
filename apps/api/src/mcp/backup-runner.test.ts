import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import type { DeviceRecord } from "@myshell/contracts";
import { backupArchives, backupJobs, db, devices, users } from "@myshell/database";
import { RelayCoordinator } from "@myshell/relay";
import { eq } from "drizzle-orm";
import {
  deleteBackupArchiveById,
  executeBackupArchiveNow,
  processDueBackupJobs,
  runBackupJobNow,
  verifyBackupArchiveById,
} from "./backup-runner.js";

const tempDirs: string[] = [];
const prevBackupDir = process.env["MYSHELL_BACKUP_DIR"];
const prevBackupKey = process.env["MYSHELL_BACKUP_KEY"];

afterEach(() => {
  if (prevBackupDir === undefined) delete process.env["MYSHELL_BACKUP_DIR"];
  else process.env["MYSHELL_BACKUP_DIR"] = prevBackupDir;
  if (prevBackupKey === undefined) delete process.env["MYSHELL_BACKUP_KEY"];
  else process.env["MYSHELL_BACKUP_KEY"] = prevBackupKey;

  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Automated DB BackupRunner", () => {
  it("runs redacted SQLite DB backups via agent, verifies integrity, prunes by retention, and executes due jobs", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-runner-bkp-"));
    tempDirs.push(dir);
    process.env["MYSHELL_BACKUP_DIR"] = dir;
    process.env["MYSHELL_BACKUP_KEY"] = "runner-test-secret-key-000123456";

    const uid = "user-bkp-test";
    const now = new Date().toISOString();
    await db
      .insert(users)
      .values({ uid, email: `${uid}@example.com` })
      .onConflictDoNothing();

    await db
      .insert(devices)
      .values({
        id: "dev-bkp-1",
        userUid: uid,
        name: "Backup Host",
        hostname: "backup.local",
        platform: "linux",
        status: "online",
        agentVersion: "1.0.0",
        region: "local",
        lastHeartbeatAt: now,
        enrolledAt: now,
        activeSessionsCount: 0,
        policyMode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      })
      .onConflictDoNothing();

    const device: DeviceRecord = {
      id: "dev-bkp-1",
      name: "Backup Host",
      hostname: "backup.local",
      platform: "linux",
      status: "online",
      agentVersion: "1.0.0",
      region: "local",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      trustLevel: 3,
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    };

    const relay = new RelayCoordinator();
    const socket = {
      readyState: 1,
      close: vi.fn(),
      terminate: vi.fn(),
      send: vi.fn((raw: string, cb?: (err?: Error) => void) => {
        cb?.();
        const msg = JSON.parse(raw) as {
          type: string;
          envelope?: {
            requestId: string;
            payload: { toolName: string; path?: string; content?: string };
          };
        };
        if (msg.type !== "execute" || !msg.envelope) return;
        const { requestId, payload } = msg.envelope;
        const handle = async () => {
          const backupRoot = process.env["MYSHELL_BACKUP_DIR"] ?? path.join(process.cwd(), "data", "backups");
          fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
          if (payload.toolName === "backup.create") {
            const parsed = payload.content ? JSON.parse(payload.content) as Record<string, unknown> : {};
            const archiveName = String(parsed["archiveName"] ?? "fixture.tar.gz.enc");
            const archivePath = path.join(backupRoot, archiveName);
            const encryptedFixture = Buffer.concat([Buffer.from("MSHBK1"), crypto.randomBytes(64)]);
            fs.writeFileSync(archivePath, encryptedFixture, { mode: 0o600 });
            const checksumSha256 = crypto.createHash("sha256").update(encryptedFixture).digest("hex");
            relay.handleAgentResponse(device.id, {
              requestId,
              allowed: true,
              reason: "permitted",
              output: JSON.stringify({ archiveName, archivePath, sizeBytes: encryptedFixture.length, checksumSha256 }),
              redactedCount: 0,
            });
          } else if (payload.toolName === "backup.verify") {
            const parsed = payload.content ? JSON.parse(payload.content) as Record<string, unknown> : {};
            const archiveName = String(parsed["archiveName"] ?? "");
            const archivePath = path.join(backupRoot, archiveName);
            const exists = Boolean(archiveName) && fs.existsSync(archivePath);
            const bytes = exists ? fs.readFileSync(archivePath) : Buffer.alloc(0);
            const checksum = crypto.createHash("sha256").update(bytes).digest("hex");
            const checksumValid = exists && checksum === parsed["expectedChecksumSha256"];
            const decryptionValid = checksumValid && typeof parsed["encryptionKey"] === "string";
            relay.handleAgentResponse(device.id, {
              requestId,
              allowed: true,
              reason: "permitted",
              output: JSON.stringify({
                verified: decryptionValid,
                checksumValid,
                decryptionValid,
                sizeBytes: bytes.length,
                reason: decryptionValid ? "verified" : "archive-auth-tag-or-key-mismatch",
              }),
              redactedCount: 0,
            });
          } else if (payload.toolName === "backup.prune") {
            const parsed = payload.content ? JSON.parse(payload.content) as Record<string, unknown> : {};
            const archiveNames = Array.isArray(parsed["archiveNames"]) ? parsed["archiveNames"].filter((name): name is string => typeof name === "string") : [];
            for (const archiveName of archiveNames) {
              if (path.basename(archiveName) === archiveName && !archiveName.includes("..")) {
                fs.rmSync(path.join(backupRoot, archiveName), { force: true });
              }
            }
            relay.handleAgentResponse(device.id, {
              requestId,
              allowed: true,
              reason: "permitted",
              output: JSON.stringify({ pruned: true, removed: archiveNames }),
              redactedCount: 0,
            });
          }
        };
        void handle();
      }),
    } as unknown as WebSocket;

    relay.registerAgentSocket(device.id, uid, socket);
    const store = {
      relay,
      getDevice: async (u: string, id: string) => (u === uid && id === device.id ? device : undefined),
    };

    // Create immediate redacted DB snapshot backup
    const createRes = await executeBackupArchiveNow({
      store,
      uid,
      deviceId: device.id,
      actor: "test",
      engine: "sqlite",
      connectionId: "workspace-sqlite-ro",
      retentionCount: 1,
    });
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;
    expect(createRes.executedViaAgent).toBe(true);
    expect(createRes.archive.status).toBe("completed");
    expect(createRes.archive.sizeBytes).toBeGreaterThan(44);

    // Verify encrypted archive integrity via agent
    const verifyRes = await verifyBackupArchiveById({
      store,
      uid,
      archiveId: createRes.archive.id,
    });
    expect(verifyRes.ok).toBe(true);
    if (verifyRes.ok) {
      expect(verifyRes.verified).toBe(true);
      expect(verifyRes.checksumValid).toBe(true);
      expect(verifyRes.decryptionValid).toBe(true);
    }

    // Create an active backup job due in the past and trigger processDueBackupJobs
    await db.insert(backupJobs).values({
      id: "bjob-due-1",
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      name: "Scheduled Workspace SQLite",
      engine: "sqlite",
      connectionId: "workspace-sqlite-ro",
      targetPath: "sqlite:workspace",
      scheduleExpression: "@hourly",
      encryptionRef: "vault:/backups/default-key",
      retentionCount: 1,
      status: "active",
      createdByActor: "owner",
      confirmedAt: now,
      lastRunAt: null,
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
      lastArchiveId: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });

    const ranDue = await processDueBackupJobs(store);
    expect(ranDue).toBe(1);

    // Run a second time on the same job; retentionCount=1 should prune the previous job archive
    const runSecond = await runBackupJobNow({ store, uid, jobId: "bjob-due-1", actor: "owner" });
    expect(runSecond.ok).toBe(true);
    if (runSecond.ok) {
      expect(runSecond.prunedCount).toBe(1);
    }

    // Delete latest archive and verify cleanup from agent & DB
    const delRes = await deleteBackupArchiveById({
      store,
      uid,
      archiveId: createRes.archive.id,
    });
    expect(delRes).toMatchObject({ ok: true, deleted: true, deletedFromAgent: true });

    const remaining = await db
      .select()
      .from(backupArchives)
      .where(eq(backupArchives.id, createRes.archive.id));
    expect(remaining).toHaveLength(0);
  });
});
