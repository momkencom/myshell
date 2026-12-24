import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import type { DevicePolicyConfig } from "@myshell/contracts";
import { validateBackupEngine, type SupportedBackupEngine } from "@myshell/security";

const ARCHIVE_MAGIC = Buffer.from("MSHBK1", "ascii");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = ARCHIVE_MAGIC.byteLength + SALT_BYTES + IV_BYTES + TAG_BYTES;
const MAX_FS_ARCHIVE_BYTES = 25 * 1024 * 1024; // 25 MiB uncompressed safety cap
const MAX_FS_FILES = 500;

export function getAgentBackupRoot(): string {
  const configured = process.env["MYSHELL_BACKUP_DIR"]?.trim();
  const root = path.resolve(configured || path.join(process.cwd(), "data", "backups"));
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    return fs.realpathSync(root);
  } catch {
    return root;
  }
}

export function isPathStrictlyInside(candidatePath: string, rootPath: string): boolean {
  const normalizedRoot = rootPath.endsWith(path.sep) ? rootPath : `${rootPath}${path.sep}`;
  return candidatePath === rootPath || candidatePath.startsWith(normalizedRoot);
}

export function resolveConfinedBackupSource(
  rawPath: string,
  allowedPaths: string[],
): { ok: true; fullPath: string } | { ok: false; reason: string } {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.length > 512) {
    return { ok: false, reason: "invalid-backup-path" };
  }
  if (allowedPaths.length === 0) {
    return { ok: false, reason: "no-allowed-paths-configured" };
  }

  const normalizedRoots = allowedPaths
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const resolved = path.resolve(entry);
      try {
        return fs.realpathSync(resolved);
      } catch {
        return resolved;
      }
    });

  const resolvedTarget = path.resolve(trimmed);
  if (!fs.existsSync(resolvedTarget)) {
    return { ok: false, reason: "backup-source-not-found" };
  }
  const realTarget = fs.realpathSync(resolvedTarget);
  const allowed = normalizedRoots.some((root) => isPathStrictlyInside(realTarget, root));
  if (!allowed) {
    return { ok: false, reason: "path-outside-allowed-roots" };
  }
  return { ok: true, fullPath: realTarget };
}

export function resolveConfinedArchiveName(
  rawName: string,
  backupRoot = getAgentBackupRoot(),
): { ok: true; fullPath: string; archiveName: string } | { ok: false; reason: string } {
  const base = path.basename(rawName.trim());
  if (!base || base !== rawName.trim() || base.includes("\0") || base.includes("..") || base.length > 180) {
    return { ok: false, reason: "invalid-archive-name" };
  }
  const candidate = path.resolve(backupRoot, base);
  if (!isPathStrictlyInside(candidate, backupRoot)) {
    return { ok: false, reason: "archive-outside-backup-root" };
  }
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (!isPathStrictlyInside(real, backupRoot)) {
      return { ok: false, reason: "archive-symlink-escape-blocked" };
    }
    return { ok: true, fullPath: real, archiveName: base };
  }
  return { ok: true, fullPath: candidate, archiveName: base };
}

function createTarHeader(name: string, size: number, mode = 0o644): Buffer {
  const header = Buffer.alloc(512, 0);
  const cleanName = name.replace(/\\/g, "/").slice(0, 99);
  header.write(cleanName, 0, 100, "utf8");
  header.write(mode.toString(8).padStart(7, "0"), 100, 8, "ascii");
  header.write("0000000", 108, 8, "ascii"); // uid
  header.write("0000000", 116, 8, "ascii"); // gid
  header.write(size.toString(8).padStart(11, "0"), 124, 12, "ascii");
  header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0"), 136, 12, "ascii");
  header.fill(" ", 148, 156, "ascii"); // checksum placeholder
  header.write("0", 156, 1, "ascii"); // regular file
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) {
    checksum += header[i] ?? 0;
  }
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return header;
}

export function buildTarBuffer(entries: Array<{ name: string; data: Buffer; mode?: number }>): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    chunks.push(createTarHeader(entry.name, entry.data.byteLength, entry.mode ?? 0o644));
    chunks.push(entry.data);
    const remainder = entry.data.byteLength % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0)); // Standard two-block EOF marker
  return Buffer.concat(chunks);
}

function collectFilesystemTarEntries(sourcePath: string, allowedRootCheckPath: string): Buffer {
  const entries: Array<{ name: string; data: Buffer; mode?: number }> = [];
  let totalBytes = 0;
  const baseParent = path.dirname(sourcePath);

  const visit = (currentPath: string, depth: number) => {
    if (depth > 8 || entries.length >= MAX_FS_FILES) return;
    const stat = fs.lstatSync(currentPath);
    if (stat.isSymbolicLink()) return; // Never follow symlinks during archiving
    if (stat.isFile()) {
      if (totalBytes + stat.size > MAX_FS_ARCHIVE_BYTES) {
        throw new Error("backup-size-limit-exceeded");
      }
      const data = fs.readFileSync(currentPath);
      totalBytes += data.byteLength;
      const rel = path.relative(baseParent, currentPath) || path.basename(currentPath);
      entries.push({ name: rel, data, mode: stat.mode & 0o777 });
      return;
    }
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(currentPath, { withFileTypes: true })) {
        if (child.name === ".git" || child.name === "node_modules") continue;
        const childFull = path.join(currentPath, child.name);
        if (!isPathStrictlyInside(childFull, allowedRootCheckPath)) continue;
        visit(childFull, depth + 1);
      }
    }
  };

  visit(sourcePath, 0);
  return buildTarBuffer(entries);
}

export function encryptBackupPayload(plainPayload: Buffer, encryptionKey: string): Buffer {
  if (!encryptionKey || encryptionKey.trim().length < 16) {
    throw new Error("missing-or-weak-backup-encryption-key");
  }
  const compressed = zlib.gzipSync(plainPayload, { level: 6 });
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const derivedKey = crypto.scryptSync(encryptionKey, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", derivedKey, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([ARCHIVE_MAGIC, salt, iv, authTag, ciphertext]);
}

export function verifyEncryptedBackupBuffer(encryptedBuffer: Buffer, encryptionKey: string): {
  ok: true;
  decompressedBytes: number;
} | {
  ok: false;
  reason: string;
} {
  if (!encryptionKey || encryptionKey.trim().length < 16) {
    return { ok: false, reason: "missing-backup-encryption-key" };
  }
  if (encryptedBuffer.byteLength < HEADER_BYTES) {
    return { ok: false, reason: "corrupt-archive-header" };
  }
  const magic = encryptedBuffer.subarray(0, ARCHIVE_MAGIC.byteLength);
  if (!magic.equals(ARCHIVE_MAGIC)) {
    return { ok: false, reason: "invalid-archive-magic" };
  }
  const saltStart = ARCHIVE_MAGIC.byteLength;
  const ivStart = saltStart + SALT_BYTES;
  const tagStart = ivStart + IV_BYTES;
  const cipherStart = tagStart + TAG_BYTES;

  const salt = encryptedBuffer.subarray(saltStart, ivStart);
  const iv = encryptedBuffer.subarray(ivStart, tagStart);
  const authTag = encryptedBuffer.subarray(tagStart, cipherStart);
  const ciphertext = encryptedBuffer.subarray(cipherStart);

  try {
    const derivedKey = crypto.scryptSync(encryptionKey, salt, 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", derivedKey, iv);
    decipher.setAuthTag(authTag);
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const decompressed = zlib.gunzipSync(compressed);
    return { ok: true, decompressedBytes: decompressed.byteLength };
  } catch {
    return { ok: false, reason: "archive-auth-tag-or-key-mismatch" };
  }
}

export interface AgentBackupCreatePayload {
  engine?: SupportedBackupEngine;
  archiveName?: string;
  targetPath?: string;
  encryptionKey?: string;
  logicalDumpBase64?: string;
  allowWorkspaceSqlite?: boolean;
}

export interface AgentBackupResult {
  allowed: boolean;
  reason: string;
  output?: string;
}

function resolveDefaultBackupKey(explicitKey?: string, agentFallbackKey?: string): string {
  const candidates = [
    explicitKey,
    process.env["MYSHELL_BACKUP_KEY"],
    process.env["MYSHELL_VAULT_KEY"],
    agentFallbackKey,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length >= 16) {
      return candidate.trim();
    }
  }
  return "";
}

export async function executeDeviceBackupCreate(params: {
  policy: DevicePolicyConfig;
  rawContent?: string;
  targetPath?: string;
  agentFallbackKey?: string;
}): Promise<AgentBackupResult> {
  let payload: AgentBackupCreatePayload = {};
  if (params.rawContent) {
    try {
      payload = JSON.parse(params.rawContent) as AgentBackupCreatePayload;
    } catch {
      return { allowed: false, reason: "invalid-backup-payload" };
    }
  }

  const engineCheck = validateBackupEngine(payload.engine, "filesystem");
  if (!engineCheck.ok) {
    return { allowed: false, reason: engineCheck.reason };
  }
  const engine = engineCheck.engine;
  const encryptionKey = resolveDefaultBackupKey(payload.encryptionKey, params.agentFallbackKey);
  if (!encryptionKey) {
    return { allowed: false, reason: "missing-backup-encryption-key" };
  }

  const backupRoot = getAgentBackupRoot();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const defaultArchiveName = `myshell-${engine}-${stamp}-${crypto.randomBytes(4).toString("hex")}.tar.gz.enc`;
  const archiveCheck = resolveConfinedArchiveName(payload.archiveName || defaultArchiveName, backupRoot);
  if (!archiveCheck.ok) {
    return { allowed: false, reason: archiveCheck.reason };
  }

  let plainArchiveBytes: Buffer;
  const tempFiles: string[] = [];

  try {
    if (typeof payload.logicalDumpBase64 === "string" && payload.logicalDumpBase64.length > 0) {
      const dumpBytes = Buffer.from(payload.logicalDumpBase64, "base64");
      if (dumpBytes.byteLength > MAX_FS_ARCHIVE_BYTES) {
        return { allowed: false, reason: "backup-size-limit-exceeded" };
      }
      plainArchiveBytes = buildTarBuffer([
        { name: `${engine}-snapshot-${stamp}.json`, data: dumpBytes },
      ]);
    } else if (engine === "sqlite") {
      const sourceRaw = (payload.targetPath || params.targetPath || "").trim();
      const sourceCheck = resolveConfinedBackupSource(sourceRaw, params.policy.allowedPaths);
      if (!sourceCheck.ok) {
        return { allowed: false, reason: sourceCheck.reason };
      }
      const stat = fs.statSync(sourceCheck.fullPath);
      if (!stat.isFile()) {
        return { allowed: false, reason: "sqlite-source-must-be-file" };
      }
      const stagingDir = path.join(backupRoot, ".staging");
      fs.mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
      const stagingDbPath = path.join(
        stagingDir,
        `sqlite-${process.pid}-${crypto.randomBytes(6).toString("hex")}.sqlite`,
      );
      tempFiles.push(stagingDbPath);

      const sqliteDb = new Database(sourceCheck.fullPath, { readonly: true, fileMustExist: true });
      try {
        await sqliteDb.backup(stagingDbPath);
      } finally {
        sqliteDb.close();
      }
      const snapshotBytes = fs.readFileSync(stagingDbPath);
      if (snapshotBytes.byteLength > MAX_FS_ARCHIVE_BYTES) {
        return { allowed: false, reason: "backup-size-limit-exceeded" };
      }
      plainArchiveBytes = buildTarBuffer([
        { name: path.basename(sourceCheck.fullPath), data: snapshotBytes },
      ]);
    } else if (engine === "filesystem") {
      const sourceRaw = (payload.targetPath || params.targetPath || "").trim();
      const sourceCheck = resolveConfinedBackupSource(sourceRaw, params.policy.allowedPaths);
      if (!sourceCheck.ok) {
        return { allowed: false, reason: sourceCheck.reason };
      }
      plainArchiveBytes = collectFilesystemTarEntries(sourceCheck.fullPath, sourceCheck.fullPath);
    } else {
      return { allowed: false, reason: "logical-dump-required-for-network-db-engine" };
    }

    const encrypted = encryptBackupPayload(plainArchiveBytes, encryptionKey);
    const tmpOut = `${archiveCheck.fullPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    tempFiles.push(tmpOut);
    fs.writeFileSync(tmpOut, encrypted, { mode: 0o600 });
    fs.renameSync(tmpOut, archiveCheck.fullPath);
    const checksumSha256 = crypto.createHash("sha256").update(encrypted).digest("hex");

    return {
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        ok: true,
        engine,
        archiveName: archiveCheck.archiveName,
        archivePath: archiveCheck.fullPath,
        sizeBytes: encrypted.byteLength,
        checksumSha256,
        encrypted: true,
        verifiedAt: new Date().toISOString(),
      }),
    };
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message.slice(0, 160) : "backup-create-failed",
    };
  } finally {
    for (const temp of tempFiles) {
      try {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      } catch {
        // Best-effort temp cleanup
      }
    }
  }
}

export async function executeDeviceBackupVerify(params: {
  rawContent?: string;
  agentFallbackKey?: string;
}): Promise<AgentBackupResult> {
  let payload: { archiveName?: string; expectedChecksumSha256?: string; encryptionKey?: string } = {};
  if (params.rawContent) {
    try {
      payload = JSON.parse(params.rawContent) as typeof payload;
    } catch {
      return { allowed: false, reason: "invalid-verify-payload" };
    }
  }
  const archiveName = (payload.archiveName ?? "").trim();
  if (!archiveName) {
    return { allowed: false, reason: "archive-name-required" };
  }
  const archiveCheck = resolveConfinedArchiveName(archiveName);
  if (!archiveCheck.ok) {
    return { allowed: false, reason: archiveCheck.reason };
  }
  if (!fs.existsSync(archiveCheck.fullPath)) {
    return { allowed: false, reason: "archive-file-not-found" };
  }

  const fileBytes = fs.readFileSync(archiveCheck.fullPath);
  const actualChecksum = crypto.createHash("sha256").update(fileBytes).digest("hex");
  if (payload.expectedChecksumSha256) {
    const expectedBuf = Buffer.from(payload.expectedChecksumSha256.trim().toLowerCase(), "utf8");
    const actualBuf = Buffer.from(actualChecksum, "utf8");
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return { allowed: false, reason: "archive-checksum-mismatch" };
    }
  }

  const encryptionKey = resolveDefaultBackupKey(payload.encryptionKey, params.agentFallbackKey);
  const cryptoCheck = verifyEncryptedBackupBuffer(fileBytes, encryptionKey);
  if (!cryptoCheck.ok) {
    return { allowed: false, reason: cryptoCheck.reason };
  }

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      ok: true,
      verified: true,
      checksumValid: true,
      decryptionValid: true,
      archiveName: archiveCheck.archiveName,
      sizeBytes: fileBytes.byteLength,
      decompressedBytes: cryptoCheck.decompressedBytes,
      checksumSha256: actualChecksum,
      verifiedAt: new Date().toISOString(),
    }),
  };
}

export async function executeDeviceBackupPrune(params: {
  rawContent?: string;
}): Promise<AgentBackupResult> {
  let payload: { archiveNames?: unknown } = {};
  if (params.rawContent) {
    try {
      payload = JSON.parse(params.rawContent) as typeof payload;
    } catch {
      return { allowed: false, reason: "invalid-prune-payload" };
    }
  }
  const names = Array.isArray(payload.archiveNames)
    ? payload.archiveNames.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 100)
    : [];
  const backupRoot = getAgentBackupRoot();
  const removed: string[] = [];
  for (const name of names) {
    const check = resolveConfinedArchiveName(name, backupRoot);
    if (!check.ok) continue;
    try {
      if (fs.existsSync(check.fullPath)) {
        fs.unlinkSync(check.fullPath);
        removed.push(check.archiveName);
      }
    } catch {
      // Ignore individual unlink failures
    }
  }
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({ ok: true, removed }),
  };
}
