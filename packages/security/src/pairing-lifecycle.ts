import { createHmac, randomBytes } from "node:crypto";
import { createPairingCode, hashPairingCode } from "./pairing.js";

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_TTL_MS = 5 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

export type PairingPlatform = "linux" | "windows" | "darwin";

export interface CreatePairingSessionRecord {
  organizationId: string;
  createdByUserId: string;
  codeHash: string;
  expiresAt: Date;
}

export type ConsumeAndEnrollInput = {
  organizationId: string;
  sessionId: string;
  codeHash: string;
  now: Date;
  maxAttempts: number;
  deviceName: string;
  platform: PairingPlatform;
  credentialHash: string;
};

export type ConsumeAndEnrollResult =
  | { status: "consumed"; deviceId: string }
  | { status: "invalid" | "expired" | "locked" };

export interface PairingStore {
  createSession(input: CreatePairingSessionRecord): Promise<{ id: string; expiresAt: Date }>;
  /**
   * Must execute as one database transaction: find the matching unconsumed session
   * in the organization, increment attempts on mismatch, reject expiry/lockout,
   * consume exactly once, then insert device, default policy, credential and audit event.
   */
  consumeAndEnroll(input: ConsumeAndEnrollInput): Promise<ConsumeAndEnrollResult>;
}

export interface CreatePairingSessionInput {
  organizationId: string;
  userId: string;
  pepper: string;
  now?: Date;
  ttlMs?: number;
}

export interface CreatedPairingSession {
  sessionId: string;
  code: string;
  expiresAt: Date;
}

export async function createPairingSession(
  store: PairingStore,
  input: CreatePairingSessionInput,
): Promise<CreatedPairingSession> {
  const ttlMs = input.ttlMs ?? DEFAULT_TTL_MS;
  if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_TTL_MS) {
    throw new Error("Pairing session lifetime must be between 1 and 300000 ms.");
  }

  const code = createPairingCode();
  const expiresAt = new Date((input.now ?? new Date()).getTime() + ttlMs);
  const saved = await store.createSession({
    organizationId: input.organizationId,
    createdByUserId: input.userId,
    codeHash: hashPairingCode(code, input.pepper),
    expiresAt,
  });

  return { sessionId: saved.id, code, expiresAt: saved.expiresAt };
}

export interface ConsumePairingSessionInput {
  sessionId: string;
  code: string;
  pepper: string;
  credentialPepper: string;
  organizationId: string;
  deviceName: string;
  platform: PairingPlatform;
  now?: Date;
}

export type ConsumedPairingSession =
  | { status: "consumed"; deviceId: string; credential: string }
  | { status: "invalid" | "expired" | "locked" };

function hashCredential(token: string, pepper: string): string {
  if (Buffer.byteLength(pepper, "utf8") < 32) {
    throw new Error("Credential pepper must contain at least 32 bytes.");
  }
  return createHmac("sha256", pepper)
    .update("myshell:device-credential:v1:")
    .update(token, "utf8")
    .digest("hex");
}

export async function consumePairingSession(
  store: PairingStore,
  input: ConsumePairingSessionInput,
): Promise<ConsumedPairingSession> {
  let codeHash: string;
  try {
    codeHash = hashPairingCode(input.code, input.pepper);
  } catch {
    return { status: "invalid" };
  }

  const credential = randomBytes(32).toString("hex");
  const result = await store.consumeAndEnroll({
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    codeHash,
    now: input.now ?? new Date(),
    maxAttempts: MAX_FAILED_ATTEMPTS,
    deviceName: input.deviceName,
    platform: input.platform,
    credentialHash: hashCredential(credential, input.credentialPepper),
  });

  if (result.status !== "consumed") return result;
  return { status: "consumed", deviceId: result.deviceId, credential };
}
