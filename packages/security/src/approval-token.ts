import crypto from "node:crypto";

export const APPROVAL_TOKEN_MAX_TTL_MS = 120_000;
const CLOCK_SKEW_MS = 10_000;
const MAX_REPLAY_ENTRIES = 1_000;

export interface ApprovalTokenClaims {
  v: 1;
  approvalId: string;
  nonce: string;
  deviceId: string;
  toolName: string;
  pluginId?: string;
  pluginAction?: string;
  pluginToolName?: string;
  issuedAt: number;
  expiresAt: number;
}

export interface SignApprovalTokenInput {
  approvalId: string;
  deviceId: string;
  toolName: string;
  pluginId?: string;
  pluginAction?: string;
  pluginToolName?: string;
  nowMs?: number;
  ttlMs?: number;
}

export interface VerifyApprovalTokenExpected {
  deviceId: string;
  toolName: string;
  pluginId?: string;
  pluginAction?: string;
  pluginToolName?: string;
  nowMs?: number;
}

export interface VerifyApprovalTokenResult {
  valid: boolean;
  reason: string;
  approvalId?: string;
  nonce?: string;
}

/**
 * Derives a domain-separated HMAC key from the paired device credential hash.
 * Both the control plane (database) and the agent (OS credential store) already
 * hold/can compute SHA-256(agentToken). Rotating or revoking the device token
 * immediately invalidates every previously issued approval token.
 */
export function deriveApprovalSigningKey(deviceTokenHash: string): Buffer {
  return crypto
    .createHmac("sha256", deviceTokenHash)
    .update("myshell:approval-token:v1")
    .digest();
}

export function hashAgentTokenForApproval(agentToken: string): string {
  return crypto.createHash("sha256").update(agentToken).digest("hex");
}

function hmacSign(key: Buffer, payloadB64: string): Buffer {
  return crypto.createHmac("sha256", key).update(payloadB64).digest();
}

export function signApprovalToken(
  deviceTokenHash: string,
  input: SignApprovalTokenInput,
): string {
  if (!deviceTokenHash || deviceTokenHash.length < 16) {
    throw new Error("invalid-approval-signing-key");
  }
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = Math.max(1_000, Math.min(input.ttlMs ?? APPROVAL_TOKEN_MAX_TTL_MS, APPROVAL_TOKEN_MAX_TTL_MS));
  const claims: ApprovalTokenClaims = {
    v: 1,
    approvalId: input.approvalId,
    nonce: crypto.randomBytes(16).toString("base64url"),
    deviceId: input.deviceId,
    toolName: input.toolName,
    ...(input.pluginId !== undefined ? { pluginId: input.pluginId } : {}),
    ...(input.pluginAction !== undefined ? { pluginAction: input.pluginAction } : {}),
    ...(input.pluginToolName !== undefined ? { pluginToolName: input.pluginToolName } : {}),
    issuedAt: nowMs,
    expiresAt: nowMs + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sigB64 = hmacSign(deriveApprovalSigningKey(deviceTokenHash), payloadB64).toString("base64url");
  return `${payloadB64}.${sigB64}`;
}

export function verifyApprovalToken(
  deviceTokenHash: string,
  token: string,
  expected: VerifyApprovalTokenExpected,
  replayGuard?: Set<string>,
): VerifyApprovalTokenResult {
  if (!deviceTokenHash || deviceTokenHash.length < 16) {
    return { valid: false, reason: "approval-key-missing" };
  }
  if (!token || typeof token !== "string" || token.length > 1_024) {
    return { valid: false, reason: "approval-token-malformed" };
  }
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf(".")) {
    return { valid: false, reason: "approval-token-malformed" };
  }
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) {
    return { valid: false, reason: "approval-token-malformed" };
  }

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, "base64url");
  } catch {
    return { valid: false, reason: "approval-token-malformed" };
  }
  const expectedSig = hmacSign(deriveApprovalSigningKey(deviceTokenHash), payloadB64);
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { valid: false, reason: "approval-token-invalid-signature" };
  }

  let claims: ApprovalTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as ApprovalTokenClaims;
  } catch {
    return { valid: false, reason: "approval-token-invalid-payload" };
  }

  if (
    !claims ||
    claims.v !== 1 ||
    typeof claims.approvalId !== "string" ||
    !claims.approvalId ||
    typeof claims.nonce !== "string" ||
    claims.nonce.length < 12 ||
    typeof claims.issuedAt !== "number" ||
    typeof claims.expiresAt !== "number"
  ) {
    return { valid: false, reason: "approval-token-invalid-claims" };
  }

  const nowMs = expected.nowMs ?? Date.now();
  if (
    claims.expiresAt <= claims.issuedAt ||
    claims.expiresAt - claims.issuedAt > APPROVAL_TOKEN_MAX_TTL_MS
  ) {
    return { valid: false, reason: "approval-token-invalid-ttl" };
  }
  if (nowMs < claims.issuedAt - CLOCK_SKEW_MS || nowMs > claims.expiresAt) {
    return { valid: false, reason: "approval-token-expired" };
  }

  if (claims.deviceId !== expected.deviceId) {
    return { valid: false, reason: "approval-token-device-mismatch" };
  }
  if (claims.toolName !== expected.toolName) {
    return { valid: false, reason: "approval-token-tool-mismatch" };
  }
  if ((claims.pluginId ?? undefined) !== (expected.pluginId ?? undefined)) {
    return { valid: false, reason: "approval-token-plugin-mismatch" };
  }
  if ((claims.pluginAction ?? undefined) !== (expected.pluginAction ?? undefined)) {
    return { valid: false, reason: "approval-token-action-mismatch" };
  }
  if ((claims.pluginToolName ?? undefined) !== (expected.pluginToolName ?? undefined)) {
    return { valid: false, reason: "approval-token-plugin-tool-mismatch" };
  }

  if (replayGuard) {
    if (replayGuard.has(claims.nonce)) {
      return { valid: false, reason: "approval-token-replayed" };
    }
    if (replayGuard.size >= MAX_REPLAY_ENTRIES) {
      const oldest = replayGuard.values().next().value;
      if (oldest !== undefined) replayGuard.delete(oldest);
    }
    replayGuard.add(claims.nonce);
  }

  return {
    valid: true,
    reason: "verified",
    approvalId: claims.approvalId,
    nonce: claims.nonce,
  };
}
