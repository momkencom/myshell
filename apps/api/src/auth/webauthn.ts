import {
  createHash,
  createPublicKey,
  createVerify,
  randomBytes,
  timingSafeEqual,
  type webcrypto,
} from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { authSessions, db, users, webauthnCredentials } from "@myshell/database";
import type { LocalAuthUser } from "./local-auth.js";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CHALLENGES = 1000;
const DEFAULT_RP_NAME = "MyShell Platform";

interface PendingChallenge {
  challenge: string;
  mode: "register" | "authenticate";
  userUid?: string;
  rpId: string;
  origin: string;
  expiresAt: number;
}

const pendingChallenges = new Map<string, PendingChallenge>();

function pruneChallenges(now = Date.now()): void {
  for (const [key, entry] of pendingChallenges.entries()) {
    if (entry.expiresAt <= now) {
      pendingChallenges.delete(key);
    }
  }
  if (pendingChallenges.size > MAX_PENDING_CHALLENGES) {
    const oldest = [...pendingChallenges.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    for (const [key] of oldest.slice(0, pendingChallenges.size - MAX_PENDING_CHALLENGES)) {
      pendingChallenges.delete(key);
    }
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function b64urlDecode(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

function b64urlEncode(buffer: Buffer | Uint8Array): string {
  return Buffer.from(buffer).toString("base64url");
}

function safeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Minimal deterministic CBOR decoder covering the subset used by WebAuthn
 * COSE public keys and attestation objects (unsigned/negative ints, bytes,
 * text, arrays, maps). Fails closed on unsupported or truncated encodings.
 */
function decodeCborValue(buf: Buffer, offset: number): { value: unknown; nextOffset: number } {
  if (offset >= buf.length) throw new Error("cbor-truncated");
  const initial = buf[offset]!;
  const major = initial >> 5;
  const additional = initial & 0x1f;
  let pos = offset + 1;

  const readUint = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) {
      if (pos + 1 > buf.length) throw new Error("cbor-truncated");
      const v = buf.readUInt8(pos);
      pos += 1;
      return v;
    }
    if (info === 25) {
      if (pos + 2 > buf.length) throw new Error("cbor-truncated");
      const v = buf.readUInt16BE(pos);
      pos += 2;
      return v;
    }
    if (info === 26) {
      if (pos + 4 > buf.length) throw new Error("cbor-truncated");
      const v = buf.readUInt32BE(pos);
      pos += 4;
      return v;
    }
    throw new Error("cbor-unsupported-length");
  };

  if (major === 0) {
    return { value: readUint(additional), nextOffset: pos };
  }
  if (major === 1) {
    return { value: -1 - readUint(additional), nextOffset: pos };
  }
  if (major === 2) {
    const len = readUint(additional);
    if (pos + len > buf.length) throw new Error("cbor-truncated");
    const slice = buf.subarray(pos, pos + len);
    return { value: Buffer.from(slice), nextOffset: pos + len };
  }
  if (major === 3) {
    const len = readUint(additional);
    if (pos + len > buf.length) throw new Error("cbor-truncated");
    const str = buf.subarray(pos, pos + len).toString("utf8");
    return { value: str, nextOffset: pos + len };
  }
  if (major === 4) {
    const len = readUint(additional);
    if (len > 256) throw new Error("cbor-array-too-large");
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const item = decodeCborValue(buf, pos);
      arr.push(item.value);
      pos = item.nextOffset;
    }
    return { value: arr, nextOffset: pos };
  }
  if (major === 5) {
    const len = readUint(additional);
    if (len > 256) throw new Error("cbor-map-too-large");
    const map = new Map<string | number, unknown>();
    for (let i = 0; i < len; i++) {
      const k = decodeCborValue(buf, pos);
      pos = k.nextOffset;
      const v = decodeCborValue(buf, pos);
      pos = v.nextOffset;
      if (typeof k.value === "string" || typeof k.value === "number") {
        map.set(k.value, v.value);
      }
    }
    return { value: map, nextOffset: pos };
  }
  if (major === 7) {
    if (additional === 20) return { value: false, nextOffset: pos };
    if (additional === 21) return { value: true, nextOffset: pos };
    if (additional === 22) return { value: null, nextOffset: pos };
  }
  throw new Error("cbor-unsupported-type");
}

export interface ParsedAuthenticatorData {
  rpIdHash: Buffer;
  flags: number;
  userPresent: boolean;
  userVerified: boolean;
  attestedCredentialIncluded: boolean;
  signCount: number;
  credentialId?: Buffer;
  cosePublicKey?: Map<string | number, unknown>;
}

/** Parses WebAuthn authenticatorData bytes (both attestation and assertion). */
export function parseAuthenticatorData(authData: Buffer): ParsedAuthenticatorData {
  if (authData.length < 37) throw new Error("authdata-too-short");
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32]!;
  const signCount = authData.readUInt32BE(33);
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const attestedCredentialIncluded = (flags & 0x40) !== 0;

  const result: ParsedAuthenticatorData = {
    rpIdHash,
    flags,
    userPresent,
    userVerified,
    attestedCredentialIncluded,
    signCount,
  };

  if (attestedCredentialIncluded) {
    // 16 bytes AAGUID + 2 bytes credentialIdLength
    if (authData.length < 55) throw new Error("authdata-attested-too-short");
    const credIdLen = authData.readUInt16BE(53);
    const credStart = 55;
    const credEnd = credStart + credIdLen;
    if (credIdLen === 0 || credIdLen > 1024 || credEnd >= authData.length) {
      throw new Error("authdata-invalid-credential-id");
    }
    const credentialId = authData.subarray(credStart, credEnd);
    const decoded = decodeCborValue(authData, credEnd);
    if (!(decoded.value instanceof Map)) {
      throw new Error("authdata-invalid-cose-key");
    }
    result.credentialId = Buffer.from(credentialId);
    result.cosePublicKey = decoded.value;
  }

  return result;
}

/** Converts a COSE public key map (ES256 -7 or RS256 -257) into SPKI PEM. */
export function coseKeyToSpkiPem(coseKey: Map<string | number, unknown>): {
  spkiPem: string;
  algorithm: number;
} {
  const kty = coseKey.get(1);
  const alg = coseKey.get(3);

  // EC2 P-256 (ES256, alg = -7)
  if (kty === 2 && alg === -7) {
    const crv = coseKey.get(-1);
    const x = coseKey.get(-2);
    const y = coseKey.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw new Error("unsupported-ec-key");
    }
    const jwk: webcrypto.JsonWebKey = {
      kty: "EC",
      crv: "P-256",
      x: b64urlEncode(x),
      y: b64urlEncode(y),
    };
    const keyObj = createPublicKey({ key: jwk, format: "jwk" });
    return {
      spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString(),
      algorithm: -7,
    };
  }

  // RSA (RS256, alg = -257)
  if (kty === 3 && alg === -257) {
    const n = coseKey.get(-1);
    const e = coseKey.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e) || n.length < 256 || e.length < 1) {
      throw new Error("unsupported-rsa-key");
    }
    const jwk: webcrypto.JsonWebKey = {
      kty: "RSA",
      n: b64urlEncode(n),
      e: b64urlEncode(e),
    };
    const keyObj = createPublicKey({ key: jwk, format: "jwk" });
    return {
      spkiPem: keyObj.export({ type: "spki", format: "pem" }).toString(),
      algorithm: -257,
    };
  }

  throw new Error("unsupported-passkey-algorithm");
}

/** Verifies clientDataJSON type, challenge, and origin strictly. */
export function verifyClientDataJson(
  clientDataBytes: Buffer,
  expectedType: "webauthn.create" | "webauthn.get",
  expectedChallenge: string,
  expectedOrigin: string,
): { ok: true } | { ok: false; error: string } {
  let parsed: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    parsed = JSON.parse(clientDataBytes.toString("utf8")) as typeof parsed;
  } catch {
    return { ok: false, error: "invalid-client-data-json" };
  }
  if (parsed.type !== expectedType) return { ok: false, error: "invalid-webauthn-type" };
  if (typeof parsed.challenge !== "string" || !safeEqualUtf8(parsed.challenge, expectedChallenge)) {
    return { ok: false, error: "invalid-webauthn-challenge" };
  }
  if (typeof parsed.origin !== "string" || !safeEqualUtf8(parsed.origin, expectedOrigin)) {
    return { ok: false, error: "invalid-webauthn-origin" };
  }
  return { ok: true };
}

/** Verifies rpIdHash matches SHA-256(rpId). */
export function verifyRpIdHash(rpIdHash: Buffer, rpId: string): boolean {
  const expected = createHash("sha256").update(rpId, "utf8").digest();
  return rpIdHash.length === expected.length && timingSafeEqual(rpIdHash, expected);
}

/** Verifies a WebAuthn assertion signature over authenticatorData || sha256(clientDataJSON). */
export function verifyAssertionSignature(input: {
  spkiPem: string;
  algorithm: number;
  authenticatorData: Buffer;
  clientDataBytes: Buffer;
  signature: Buffer;
}): boolean {
  const clientDataHash = createHash("sha256").update(input.clientDataBytes).digest();
  const signedData = Buffer.concat([input.authenticatorData, clientDataHash]);
  const key = createPublicKey(input.spkiPem);
  const verifier = createVerify("sha256");
  verifier.update(signedData);
  verifier.end();
  if (input.algorithm === -7) {
    return verifier.verify({ key, dsaEncoding: "der" }, input.signature);
  }
  if (input.algorithm === -257) {
    return verifier.verify(key, input.signature);
  }
  return false;
}

export function resolveWebAuthnRpFromRequest(input: {
  hostHeader?: string | undefined;
  protocol: string;
  originHeader?: string | undefined;
}): { rpId: string; origin: string } {
  const rawHost = input.hostHeader?.split(",")[0]?.trim() || "localhost";
  const rpId = rawHost.replace(/:\d+$/, "").toLowerCase();
  let origin = `${input.protocol}://${rawHost}`;
  if (input.originHeader) {
    try {
      const parsed = new URL(input.originHeader);
      if (parsed.hostname.toLowerCase() === rpId) {
        origin = parsed.origin;
      }
    } catch {
      // keep derived origin
    }
  }
  return { rpId, origin };
}

export interface PasskeySummary {
  id: string;
  label: string;
  algorithm: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export async function listUserPasskeys(userUid: string): Promise<PasskeySummary[]> {
  const rows = await db
    .select({
      id: webauthnCredentials.id,
      label: webauthnCredentials.label,
      algorithm: webauthnCredentials.algorithm,
      transportsJson: webauthnCredentials.transportsJson,
      createdAt: webauthnCredentials.createdAt,
      lastUsedAt: webauthnCredentials.lastUsedAt,
    })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.userUid, userUid))
    .orderBy(desc(webauthnCredentials.createdAt));

  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    algorithm: row.algorithm,
    transports: Array.isArray(row.transportsJson) ? row.transportsJson : [],
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  }));
}

export function deleteUserPasskey(userUid: string, credentialId: string): boolean {
  const deleted = db
    .delete(webauthnCredentials)
    .where(and(eq(webauthnCredentials.userUid, userUid), eq(webauthnCredentials.id, credentialId)))
    .returning({ id: webauthnCredentials.id })
    .all();
  return deleted.length > 0;
}

export async function createRegistrationOptions(input: {
  user: LocalAuthUser;
  rpId: string;
  origin: string;
}) {
  pruneChallenges();
  const challenge = b64urlEncode(randomBytes(32));
  const challengeId = randomBytes(16).toString("base64url");
  pendingChallenges.set(challengeId, {
    challenge,
    mode: "register",
    userUid: input.user.uid,
    rpId: input.rpId,
    origin: input.origin,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });

  const existing = await listUserPasskeys(input.user.uid);
  return {
    challengeId,
    publicKey: {
      challenge,
      rp: { name: DEFAULT_RP_NAME, id: input.rpId },
      user: {
        id: b64urlEncode(Buffer.from(input.user.uid, "utf8")),
        name: input.user.email,
        displayName: input.user.displayName || input.user.email,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      timeout: 60_000,
      attestation: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred",
      },
      excludeCredentials: existing.map((cred) => ({
        id: cred.id,
        type: "public-key",
        ...(cred.transports.length > 0 ? { transports: cred.transports } : {}),
      })),
    },
  };
}

export async function verifyAndStoreRegistration(input: {
  user: LocalAuthUser;
  challengeId: string;
  label?: string;
  credential: {
    id?: string;
    rawId?: string;
    response?: {
      clientDataJSON?: string;
      attestationObject?: string;
      transports?: string[];
    };
  };
}): Promise<PasskeySummary> {
  pruneChallenges();
  const pending = pendingChallenges.get(input.challengeId);
  if (!pending || pending.mode !== "register" || pending.userUid !== input.user.uid) {
    throw new Error("invalid-or-expired-challenge");
  }
  pendingChallenges.delete(input.challengeId);

  const clientDataB64 = input.credential.response?.clientDataJSON;
  const attestationB64 = input.credential.response?.attestationObject;
  if (!clientDataB64 || !attestationB64) {
    throw new Error("invalid-attestation-payload");
  }

  const clientDataBytes = b64urlDecode(clientDataB64);
  const clientCheck = verifyClientDataJson(
    clientDataBytes,
    "webauthn.create",
    pending.challenge,
    pending.origin,
  );
  if (!clientCheck.ok) throw new Error(clientCheck.error);

  const attestationBytes = b64urlDecode(attestationB64);
  const decodedAtt = decodeCborValue(attestationBytes, 0);
  if (!(decodedAtt.value instanceof Map)) {
    throw new Error("invalid-attestation-object");
  }
  const authDataVal = decodedAtt.value.get("authData");
  if (!Buffer.isBuffer(authDataVal)) {
    throw new Error("missing-auth-data");
  }

  const authData = parseAuthenticatorData(authDataVal);
  if (!verifyRpIdHash(authData.rpIdHash, pending.rpId)) {
    throw new Error("rp-id-mismatch");
  }
  if (!authData.userPresent || !authData.attestedCredentialIncluded || !authData.credentialId || !authData.cosePublicKey) {
    throw new Error("missing-attested-credential");
  }

  const { spkiPem, algorithm } = coseKeyToSpkiPem(authData.cosePublicKey);
  const credentialId = b64urlEncode(authData.credentialId);

  const duplicate = db
    .select({ id: webauthnCredentials.id })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.id, credentialId))
    .limit(1)
    .get();
  if (duplicate) {
    throw new Error("passkey-already-registered");
  }

  const cleanLabel = (input.label ?? "").trim().slice(0, 64) || "Passkey";
  const transports = Array.isArray(input.credential.response?.transports)
    ? input.credential.response.transports.filter((t): t is string => typeof t === "string").slice(0, 8)
    : [];
  const createdAt = new Date().toISOString();

  db.insert(webauthnCredentials)
    .values({
      id: credentialId,
      userUid: input.user.uid,
      label: cleanLabel,
      publicKeySpki: spkiPem,
      algorithm,
      counter: authData.signCount,
      transportsJson: transports,
      createdAt,
      lastUsedAt: null,
    })
    .run();

  return {
    id: credentialId,
    label: cleanLabel,
    algorithm,
    transports,
    createdAt,
    lastUsedAt: null,
  };
}

export async function createAuthenticationOptions(input: {
  rpId: string;
  origin: string;
  email?: string;
}) {
  pruneChallenges();
  const challenge = b64urlEncode(randomBytes(32));
  const challengeId = randomBytes(16).toString("base64url");
  pendingChallenges.set(challengeId, {
    challenge,
    mode: "authenticate",
    rpId: input.rpId,
    origin: input.origin,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });

  let allowCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }> | undefined;
  const email = input.email?.trim().toLowerCase();
  if (email) {
    const userRow = await db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    const found = userRow[0];
    if (found) {
      const creds = await listUserPasskeys(found.uid);
      if (creds.length > 0) {
        allowCredentials = creds.map((cred) => ({
          id: cred.id,
          type: "public-key",
          ...(cred.transports.length > 0 ? { transports: cred.transports } : {}),
        }));
      }
    }
  }

  return {
    challengeId,
    publicKey: {
      challenge,
      rpId: input.rpId,
      timeout: 60_000,
      userVerification: "preferred",
      ...(allowCredentials ? { allowCredentials } : {}),
    },
  };
}

export async function verifyAuthenticationAndCreateSession(input: {
  challengeId: string;
  credential: {
    id?: string;
    rawId?: string;
    response?: {
      clientDataJSON?: string;
      authenticatorData?: string;
      signature?: string;
      userHandle?: string | null;
    };
  };
}): Promise<{ user: LocalAuthUser; sessionToken: string }> {
  pruneChallenges();
  const pending = pendingChallenges.get(input.challengeId);
  if (!pending || pending.mode !== "authenticate") {
    throw new Error("invalid-or-expired-challenge");
  }
  pendingChallenges.delete(input.challengeId);

  const credId = input.credential.id || input.credential.rawId;
  const clientDataB64 = input.credential.response?.clientDataJSON;
  const authDataB64 = input.credential.response?.authenticatorData;
  const signatureB64 = input.credential.response?.signature;
  if (!credId || !clientDataB64 || !authDataB64 || !signatureB64) {
    throw new Error("invalid-assertion-payload");
  }

  const clientDataBytes = b64urlDecode(clientDataB64);
  const clientCheck = verifyClientDataJson(
    clientDataBytes,
    "webauthn.get",
    pending.challenge,
    pending.origin,
  );
  if (!clientCheck.ok) throw new Error(clientCheck.error);

  const authDataBytes = b64urlDecode(authDataB64);
  const authData = parseAuthenticatorData(authDataBytes);
  if (!verifyRpIdHash(authData.rpIdHash, pending.rpId)) {
    throw new Error("rp-id-mismatch");
  }
  if (!authData.userPresent) {
    throw new Error("user-presence-required");
  }

  const row = db
    .select({
      credId: webauthnCredentials.id,
      userUid: webauthnCredentials.userUid,
      publicKeySpki: webauthnCredentials.publicKeySpki,
      algorithm: webauthnCredentials.algorithm,
      counter: webauthnCredentials.counter,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(webauthnCredentials)
    .innerJoin(users, eq(webauthnCredentials.userUid, users.uid))
    .where(eq(webauthnCredentials.id, credId))
    .limit(1)
    .get();

  if (!row) {
    throw new Error("passkey-not-found");
  }

  const signatureBytes = b64urlDecode(signatureB64);
  const validSig = verifyAssertionSignature({
    spkiPem: row.publicKeySpki,
    algorithm: row.algorithm,
    authenticatorData: authDataBytes,
    clientDataBytes,
    signature: signatureBytes,
  });
  if (!validSig) {
    throw new Error("invalid-passkey-signature");
  }

  // Enforce monotonic sign count when authenticator tracks counters (> 0)
  if ((row.counter > 0 || authData.signCount > 0) && authData.signCount <= row.counter) {
    throw new Error("passkey-counter-replay-detected");
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const sessionToken = randomBytes(32).toString("base64url");

  db.transaction((tx) => {
    tx.update(webauthnCredentials)
      .set({
        counter: Math.max(row.counter, authData.signCount),
        lastUsedAt: nowIso,
      })
      .where(eq(webauthnCredentials.id, row.credId))
      .run();
    tx.insert(authSessions)
      .values({
        id: randomBytes(16).toString("hex"),
        userUid: row.userUid,
        tokenHash: hashToken(sessionToken),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
        createdAt: nowIso,
      })
      .run();
  }, { behavior: "immediate" });

  return {
    user: {
      uid: row.userUid,
      email: row.email,
      displayName: row.displayName,
      isAdmin: row.role === "admin",
    },
    sessionToken,
  };
}
