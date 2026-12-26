import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import type {
  DeviceSetupKeyRecord,
  DeviceVerificationMethod,
  DeviceVerificationRecord,
  DeviceVerificationStatus,
  Platform,
} from "@myshell/contracts";
import { db } from "./connection.js";
import { deviceSetupKeys, devices, deviceVerifications } from "./schema.js";
import { decryptSecretValue, encryptSecretValue } from "./vault-crypto.js";

const VERIFICATION_TTL_MS = 10 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function hashVerificationSecret(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function generateUserCode(): string {
  let chars = "";
  for (let i = 0; i < 9; i += 1) {
    chars += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)]!;
  }
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

export function normalizeUserCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.startsWith("MSH") && cleaned.length >= 11) {
    const core = cleaned.slice(3);
    if (core.length === 8 || core.length === 9) {
      return `MSH-${core.slice(0, 4)}-${core.slice(4)}`;
    }
  }
  if (cleaned.length === 8 || cleaned.length === 9) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  }
  return raw.trim().toUpperCase();
}

export function computeEd25519Fingerprint(rawPublicKeyBase64: string): string {
  const bytes = Buffer.from(rawPublicKeyBase64.trim(), "base64");
  const digest = createHash("sha256").update(bytes).digest("hex");
  return `SHA256:${digest.slice(0, 16).match(/.{1,4}/g)?.join(":") ?? digest.slice(0, 16)}`;
}

export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function toVerificationRecord(row: typeof deviceVerifications.$inferSelect): DeviceVerificationRecord {
  const expired = row.status === "pending" && Date.parse(row.expiresAt) <= Date.now();
  return {
    id: row.id,
    userCode: row.userCode,
    label: row.label,
    hostname: row.hostname,
    platform: row.platform as Platform,
    arch: row.arch,
    ipHint: row.ipHint,
    publicKeyFingerprint: row.publicKeyFingerprint,
    verificationMethod: row.verificationMethod as DeviceVerificationMethod,
    status: (expired ? "expired" : row.status) as DeviceVerificationStatus,
    deviceId: row.deviceId,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    approvedAt: row.approvedAt,
  };
}

export function createDeviceVerification(input: {
  label?: string;
  hostname: string;
  platform: Platform;
  arch?: string;
  ipHint?: string;
  publicKey?: string;
  publicKeyFingerprint?: string;
  verificationMethod?: DeviceVerificationMethod;
  ttlMs?: number;
}): {
  record: DeviceVerificationRecord;
  deviceCode: string;
  challengeNonce?: string;
} {
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + (input.ttlMs ?? VERIFICATION_TTL_MS)).toISOString();
  const id = `dver_${randomBytes(12).toString("hex")}`;
  const deviceCode = `msdv_${randomBytes(24).toString("base64url")}`;
  const userCode = generateUserCode();
  const challengeNonce = input.publicKey ? randomBytes(32).toString("base64") : undefined;
  const challengeExpiresAt = challengeNonce ? new Date(nowMs + CHALLENGE_TTL_MS).toISOString() : null;

  db.insert(deviceVerifications).values({
    id,
    userCode,
    deviceCodeHash: hashVerificationSecret(deviceCode),
    userUid: null,
    deviceId: null,
    label: (input.label ?? "").trim().slice(0, 64),
    hostname: input.hostname.trim().slice(0, 128),
    platform: input.platform,
    arch: (input.arch ?? "amd64").trim().slice(0, 32),
    ipHint: input.ipHint?.trim().slice(0, 64) ?? null,
    publicKey: input.publicKey?.trim() ?? null,
    publicKeyFingerprint: input.publicKeyFingerprint ?? null,
    challengeNonce: challengeNonce ?? null,
    challengeExpiresAt,
    verificationMethod: input.verificationMethod ?? "web_url",
    status: "pending",
    issuedAgentTokenEnc: null,
    expiresAt,
    createdAt,
    approvedAt: null,
    consumedAt: null,
  }).run();

  const row = db.select().from(deviceVerifications).where(eq(deviceVerifications.id, id)).get()!;
  return {
    record: toVerificationRecord(row),
    deviceCode,
    ...(challengeNonce ? { challengeNonce } : {}),
  };
}

export function getDeviceVerificationByUserCode(rawUserCode: string): (DeviceVerificationRecord & {
  publicKey: string | null;
  challengeNonce: string | null;
  challengeExpiresAt: string | null;
  userUid: string | null;
}) | undefined {
  const userCode = normalizeUserCode(rawUserCode);
  const row = db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.userCode, userCode))
    .get();
  if (!row) return undefined;
  return {
    ...toVerificationRecord(row),
    publicKey: row.publicKey,
    challengeNonce: row.challengeNonce,
    challengeExpiresAt: row.challengeExpiresAt,
    userUid: row.userUid,
  };
}

export function getDeviceVerificationByDeviceCode(rawDeviceCode: string): {
  record: DeviceVerificationRecord;
  userUid: string | null;
  publicKey: string | null;
  challengeNonce: string | null;
  challengeExpiresAt: string | null;
  issuedAgentTokenEnc: string | null;
} | undefined {
  const hash = hashVerificationSecret(rawDeviceCode.trim());
  const row = db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.deviceCodeHash, hash))
    .get();
  if (!row) return undefined;
  return {
    record: toVerificationRecord(row),
    userUid: row.userUid,
    publicKey: row.publicKey,
    challengeNonce: row.challengeNonce,
    challengeExpiresAt: row.challengeExpiresAt,
    issuedAgentTokenEnc: row.issuedAgentTokenEnc,
  };
}

export function approveDeviceVerification(input: {
  userCode: string;
  userUid: string;
  deviceId: string;
  agentToken: string;
  label?: string;
}): DeviceVerificationRecord | undefined {
  const userCode = normalizeUserCode(input.userCode);
  const existing = db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.userCode, userCode))
    .get();
  if (!existing || existing.status !== "pending") return undefined;
  if (Date.parse(existing.expiresAt) <= Date.now()) {
    db.update(deviceVerifications)
      .set({ status: "expired" })
      .where(eq(deviceVerifications.id, existing.id))
      .run();
    return undefined;
  }

  const enc = encryptSecretValue(input.agentToken);
  const approvedAt = new Date().toISOString();
  db.update(deviceVerifications)
    .set({
      userUid: input.userUid,
      deviceId: input.deviceId,
      label: (input.label ?? existing.label).trim().slice(0, 64),
      status: "approved",
      issuedAgentTokenEnc: JSON.stringify(enc),
      approvedAt,
    })
    .where(eq(deviceVerifications.id, existing.id))
    .run();

  const updated = db.select().from(deviceVerifications).where(eq(deviceVerifications.id, existing.id)).get();
  return updated ? toVerificationRecord(updated) : undefined;
}

export function denyDeviceVerification(userCode: string, userUid: string): DeviceVerificationRecord | undefined {
  const normalized = normalizeUserCode(userCode);
  const existing = db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.userCode, normalized))
    .get();
  if (!existing || existing.status !== "pending") return undefined;

  db.update(deviceVerifications)
    .set({ status: "denied", userUid })
    .where(eq(deviceVerifications.id, existing.id))
    .run();

  const updated = db.select().from(deviceVerifications).where(eq(deviceVerifications.id, existing.id)).get();
  return updated ? toVerificationRecord(updated) : undefined;
}

export function consumeApprovedDeviceVerification(rawDeviceCode: string): {
  record: DeviceVerificationRecord;
  agentToken: string;
} | undefined {
  const hash = hashVerificationSecret(rawDeviceCode.trim());
  const existing = db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.deviceCodeHash, hash))
    .get();
  if (!existing || existing.status !== "approved" || !existing.issuedAgentTokenEnc) return undefined;

  const parsed = JSON.parse(existing.issuedAgentTokenEnc) as {
    ciphertext: string;
    iv: string;
    authTag: string;
  };
  const agentToken = decryptSecretValue(parsed);
  const consumedAt = new Date().toISOString();
  db.update(deviceVerifications)
    .set({
      status: "consumed",
      issuedAgentTokenEnc: null,
      consumedAt,
    })
    .where(eq(deviceVerifications.id, existing.id))
    .run();

  const updated = db.select().from(deviceVerifications).where(eq(deviceVerifications.id, existing.id)).get()!;
  return {
    record: toVerificationRecord(updated),
    agentToken,
  };
}

export function listUserDeviceVerifications(userUid: string): DeviceVerificationRecord[] {
  return db
    .select()
    .from(deviceVerifications)
    .where(eq(deviceVerifications.userUid, userUid))
    .orderBy(desc(deviceVerifications.createdAt))
    .limit(50)
    .all()
    .map(toVerificationRecord);
}

export function updateDeviceVerificationMetadata(input: {
  deviceId: string;
  publicKey?: string;
  publicKeyFingerprint?: string;
  verificationMethod: DeviceVerificationMethod;
}): void {
  db.update(devices)
    .set({
      verificationMethod: input.verificationMethod,
      ...(input.publicKey ? { publicKey: input.publicKey } : {}),
      ...(input.publicKeyFingerprint ? { publicKeyFingerprint: input.publicKeyFingerprint } : {}),
    })
    .where(eq(devices.id, input.deviceId))
    .run();
}

export function getDevicePublicKey(deviceId: string): {
  id: string;
  userUid: string;
  publicKey: string | null;
  publicKeyFingerprint: string | null;
  status: string;
} | undefined {
  return db
    .select({
      id: devices.id,
      userUid: devices.userUid,
      publicKey: devices.publicKey,
      publicKeyFingerprint: devices.publicKeyFingerprint,
      status: devices.status,
    })
    .from(devices)
    .where(eq(devices.id, deviceId))
    .get();
}

export function createDeviceKeyChallenge(input: {
  deviceId: string;
  hostname: string;
  platform: Platform;
  publicKey: string;
  publicKeyFingerprint: string;
}): { id: string; challengeNonce: string; expiresAt: string } {
  const nowMs = Date.now();
  const id = `dchg_${randomBytes(12).toString("hex")}`;
  const challengeNonce = randomBytes(32).toString("base64");
  const expiresAt = new Date(nowMs + CHALLENGE_TTL_MS).toISOString();
  const userCode = generateUserCode();
  const deviceCode = `msdv_${randomBytes(24).toString("base64url")}`;
  db.insert(deviceVerifications).values({
    id,
    userCode,
    deviceCodeHash: hashVerificationSecret(deviceCode),
    userUid: null,
    deviceId: input.deviceId,
    label: "",
    hostname: input.hostname.slice(0, 128),
    platform: input.platform,
    arch: "amd64",
    publicKey: input.publicKey,
    publicKeyFingerprint: input.publicKeyFingerprint,
    challengeNonce,
    challengeExpiresAt: expiresAt,
    verificationMethod: "ed25519_challenge",
    status: "pending",
    expiresAt,
    createdAt: new Date(nowMs).toISOString(),
  }).run();
  return { id, challengeNonce, expiresAt };
}

export function getPendingChallenge(challengeId: string) {
  return db
    .select()
    .from(deviceVerifications)
    .where(and(eq(deviceVerifications.id, challengeId), eq(deviceVerifications.verificationMethod, "ed25519_challenge")))
    .get();
}

export function consumeChallenge(challengeId: string): boolean {
  const now = new Date().toISOString();
  const consumed = db.update(deviceVerifications)
    .set({ status: "consumed", consumedAt: now })
    .where(and(
      eq(deviceVerifications.id, challengeId),
      eq(deviceVerifications.verificationMethod, "ed25519_challenge"),
      eq(deviceVerifications.status, "pending"),
      gt(deviceVerifications.challengeExpiresAt, now),
      gt(deviceVerifications.expiresAt, now),
    ))
    .returning({ id: deviceVerifications.id })
    .get();
  return Boolean(consumed);
}

function toSetupKeyRecord(row: typeof deviceSetupKeys.$inferSelect): DeviceSetupKeyRecord {
  let status: DeviceSetupKeyRecord["status"] = "active";
  if (row.revokedAt) status = "revoked";
  else if (Date.parse(row.expiresAt) <= Date.now()) status = "expired";
  else if (row.usesCount >= row.maxUses) status = "exhausted";
  return {
    id: row.id,
    label: row.label,
    prefix: row.prefix,
    targetPlatform: row.targetPlatform as Platform,
    maxUses: row.maxUses,
    usesCount: row.usesCount,
    status,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

export function createDeviceSetupKey(input: {
  userUid: string;
  label: string;
  targetPlatform?: Platform;
  maxUses?: number;
  expiresInHours?: number;
}): { setupKey: DeviceSetupKeyRecord; plaintextKey: string } {
  const id = `dsk_${randomBytes(10).toString("hex")}`;
  const rawSecret = randomBytes(24).toString("base64url");
  const plaintextKey = `msh_setup_${rawSecret}`;
  const prefix = plaintextKey.slice(0, 16);
  const nowMs = Date.now();
  const maxUses = Math.min(100, Math.max(1, Math.trunc(input.maxUses ?? 1)));
  const expiresHours = Math.min(24 * 90, Math.max(1, Math.trunc(input.expiresInHours ?? 24)));
  const expiresAt = new Date(nowMs + expiresHours * 3600_000).toISOString();
  const createdAt = new Date(nowMs).toISOString();

  db.insert(deviceSetupKeys).values({
    id,
    userUid: input.userUid,
    label: input.label.trim().slice(0, 64) || "Linux server setup key",
    prefix,
    keyHash: hashVerificationSecret(plaintextKey),
    targetPlatform: input.targetPlatform ?? "linux",
    maxUses,
    usesCount: 0,
    revokedAt: null,
    expiresAt,
    createdAt,
    lastUsedAt: null,
  }).run();

  const row = db.select().from(deviceSetupKeys).where(eq(deviceSetupKeys.id, id)).get()!;
  return { setupKey: toSetupKeyRecord(row), plaintextKey };
}

export function listDeviceSetupKeys(userUid: string): DeviceSetupKeyRecord[] {
  return db
    .select()
    .from(deviceSetupKeys)
    .where(eq(deviceSetupKeys.userUid, userUid))
    .orderBy(desc(deviceSetupKeys.createdAt))
    .all()
    .map(toSetupKeyRecord);
}

export function revokeDeviceSetupKey(userUid: string, id: string): boolean {
  const existing = db
    .select()
    .from(deviceSetupKeys)
    .where(and(eq(deviceSetupKeys.id, id), eq(deviceSetupKeys.userUid, userUid)))
    .get();
  if (!existing) return false;
  db.update(deviceSetupKeys)
    .set({ revokedAt: new Date().toISOString() })
    .where(eq(deviceSetupKeys.id, id))
    .run();
  return true;
}

export function consumeDeviceSetupKey(plaintextKey: string):
  | { ok: true; userUid: string; setupKeyId: string; targetPlatform: Platform }
  | { ok: false; error: string } {
  const trimmed = plaintextKey.trim();
  if (!trimmed.startsWith("msh_setup_")) {
    return { ok: false, error: "invalid-setup-key" };
  }
  const keyHash = hashVerificationSecret(trimmed);
  const row = db.select().from(deviceSetupKeys).where(eq(deviceSetupKeys.keyHash, keyHash)).get();
  if (!row) return { ok: false, error: "invalid-setup-key" };
  if (row.revokedAt) return { ok: false, error: "setup-key-revoked" };
  if (Date.parse(row.expiresAt) <= Date.now()) return { ok: false, error: "setup-key-expired" };
  if (row.usesCount >= row.maxUses) return { ok: false, error: "setup-key-exhausted" };

  db.update(deviceSetupKeys)
    .set({
      usesCount: row.usesCount + 1,
      lastUsedAt: new Date().toISOString(),
    })
    .where(eq(deviceSetupKeys.id, row.id))
    .run();

  return {
    ok: true,
    userUid: row.userUid,
    setupKeyId: row.id,
    targetPlatform: row.targetPlatform as Platform,
  };
}
