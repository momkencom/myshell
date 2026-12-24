import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { DevicePolicyConfig } from "@myshell/contracts";
import {
  encryptBackupPayload,
  executeDeviceBackupCreate,
  executeDeviceBackupPrune,
  executeDeviceBackupVerify,
  resolveConfinedArchiveName,
  resolveConfinedBackupSource,
  verifyEncryptedBackupBuffer,
} from "./backup.js";

const tempDirs: string[] = [];
const prevBackupDir = process.env["MYSHELL_BACKUP_DIR"];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (prevBackupDir === undefined) delete process.env["MYSHELL_BACKUP_DIR"];
  else process.env["MYSHELL_BACKUP_DIR"] = prevBackupDir;

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("agent backup runtime", () => {
  it("encrypts payloads with MSHBK1 AES-256-GCM and rejects tampering or wrong keys", () => {
    const key = "myshell-backup-test-encryption-key-01";
    const plain = Buffer.from(JSON.stringify({ table: "devices", count: 2 }), "utf8");
    const encrypted = encryptBackupPayload(plain, key);

    expect(encrypted.subarray(0, 6).toString("ascii")).toBe("MSHBK1");

    const ok = verifyEncryptedBackupBuffer(encrypted, key);
    expect(ok).toEqual({ ok: true, decompressedBytes: plain.byteLength });

    const wrongKey = verifyEncryptedBackupBuffer(encrypted, "wrong-encryption-key-00000000");
    expect(wrongKey.ok).toBe(false);

    const tampered = Buffer.from(encrypted);
    const lastIdx = tampered.byteLength - 1;
    tampered[lastIdx] = (tampered[lastIdx] ?? 0) ^ 0xff;
    const corrupt = verifyEncryptedBackupBuffer(tampered, key);
    expect(corrupt.ok).toBe(false);
  });

  it("enforces path confinement and blocks path traversal on archive names", () => {
    const root = makeTempDir("myshell-bkp-root-");
    const allowedDir = makeTempDir("myshell-allowed-");
    const secretDir = makeTempDir("myshell-secret-");
    fs.writeFileSync(path.join(allowedDir, "notes.txt"), "safe");
    fs.writeFileSync(path.join(secretDir, "creds.txt"), "unsafe");

    expect(resolveConfinedBackupSource(path.join(allowedDir, "notes.txt"), [allowedDir]).ok).toBe(true);
    expect(resolveConfinedBackupSource(path.join(secretDir, "creds.txt"), [allowedDir]).ok).toBe(false);
    expect(resolveConfinedArchiveName("../escape.enc", root).ok).toBe(false);
    expect(resolveConfinedArchiveName("nested/archive.enc", root).ok).toBe(false);
    expect(resolveConfinedArchiveName("valid-archive.tar.gz.enc", root).ok).toBe(true);
  });

  it("creates, verifies, and prunes confined SQLite hot backups and logical DB dumps", async () => {
    const backupDir = makeTempDir("myshell-agent-backups-");
    const sourceDir = makeTempDir("myshell-agent-src-");
    process.env["MYSHELL_BACKUP_DIR"] = backupDir;

    const dbPath = path.join(sourceDir, "app.sqlite");
    const sqlite = new Database(dbPath);
    sqlite.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT);");
    sqlite.exec("INSERT INTO items (label) VALUES ('alpha'), ('beta');");
    sqlite.close();

    const policy: DevicePolicyConfig = {
      mode: "read-only",
      shellEnabled: false,
      allowedPaths: [sourceDir],
      blockedCommands: [],
      requireApprovalFor: [],
    };
    const key = "super-secure-test-key-" + crypto.randomBytes(6).toString("hex");

    const createSqlite = await executeDeviceBackupCreate({
      policy,
      targetPath: dbPath,
      rawContent: JSON.stringify({
        engine: "sqlite",
        archiveName: "sqlite-hot-1.tar.gz.enc",
        targetPath: dbPath,
        encryptionKey: key,
      }),
    });
    expect(createSqlite.allowed).toBe(true);
    const createdMeta = JSON.parse(createSqlite.output!) as {
      archiveName: string;
      checksumSha256: string;
      sizeBytes: number;
    };
    expect(createdMeta.archiveName).toBe("sqlite-hot-1.tar.gz.enc");
    expect(createdMeta.sizeBytes).toBeGreaterThan(44);
    expect(fs.existsSync(path.join(backupDir, "sqlite-hot-1.tar.gz.enc"))).toBe(true);

    const verifyOk = await executeDeviceBackupVerify({
      rawContent: JSON.stringify({
        archiveName: "sqlite-hot-1.tar.gz.enc",
        expectedChecksumSha256: createdMeta.checksumSha256,
        encryptionKey: key,
      }),
    });
    expect(verifyOk.allowed).toBe(true);
    const verifyMeta = JSON.parse(verifyOk.output!) as {
      verified: boolean;
      checksumValid: boolean;
      decryptionValid: boolean;
    };
    expect(verifyMeta.verified).toBe(true);
    expect(verifyMeta.checksumValid).toBe(true);
    expect(verifyMeta.decryptionValid).toBe(true);

    const dumpBase64 = Buffer.from(
      JSON.stringify({ engine: "postgres", tables: [{ name: "users", rows: [] }] }),
      "utf8",
    ).toString("base64");
    const createLogical = await executeDeviceBackupCreate({
      policy,
      rawContent: JSON.stringify({
        engine: "postgres",
        archiveName: "pg-logical-1.tar.gz.enc",
        logicalDumpBase64: dumpBase64,
        encryptionKey: key,
      }),
    });
    expect(createLogical.allowed).toBe(true);

    const pruneRes = await executeDeviceBackupPrune({
      rawContent: JSON.stringify({
        archiveNames: ["sqlite-hot-1.tar.gz.enc", "../outside.enc"],
      }),
    });
    expect(pruneRes.allowed).toBe(true);
    const pruned = JSON.parse(pruneRes.output!) as { removed: string[] };
    expect(pruned.removed).toEqual(["sqlite-hot-1.tar.gz.enc"]);
    expect(fs.existsSync(path.join(backupDir, "sqlite-hot-1.tar.gz.enc"))).toBe(false);
    expect(fs.existsSync(path.join(backupDir, "pg-logical-1.tar.gz.enc"))).toBe(true);
  });
});
