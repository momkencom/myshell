import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import type { DeviceVerificationMethod, Platform } from "@myshell/contracts";
import {
  approveDeviceVerification,
  computeEd25519Fingerprint,
  consumeApprovedDeviceVerification,
  consumeChallenge,
  consumeDeviceSetupKey,
  createDeviceKeyChallenge,
  createDeviceSetupKey,
  createDeviceVerification,
  denyDeviceVerification,
  getDevicePublicKey,
  getDeviceVerificationByDeviceCode,
  getDeviceVerificationByUserCode,
  getPendingChallenge,
  listDeviceSetupKeys,
  listUserDeviceVerifications,
  revokeDeviceSetupKey,
  updateDeviceVerificationMetadata,
} from "@myshell/database";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { enforceEnrollmentRateLimit } from "./enrollment-rate-limit.js";
import { normalizeAgentEnrollmentMetadata } from "./enrollment-validation.js";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function verifyEd25519RawPublicKey(rawBase64: string): { ok: true; normalized: string; fingerprint: string } | { ok: false; error: string } {
  const cleaned = rawBase64.trim();
  if (!cleaned || cleaned.length > 256) {
    return { ok: false, error: "invalid-ed25519-public-key" };
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(cleaned, "base64");
  } catch {
    return { ok: false, error: "invalid-ed25519-public-key" };
  }
  if (bytes.length !== 32) {
    return { ok: false, error: "ed25519-public-key-must-be-32-bytes" };
  }
  const normalized = bytes.toString("base64");
  return {
    ok: true,
    normalized,
    fingerprint: computeEd25519Fingerprint(normalized),
  };
}

function verifyEd25519Signature(rawPublicKeyBase64: string, messageBase64: string, signatureBase64: string): boolean {
  try {
    const pubBytes = Buffer.from(rawPublicKeyBase64.trim(), "base64");
    if (pubBytes.length !== 32) return false;
    const messageBytes = Buffer.from(messageBase64.trim(), "base64");
    const signatureBytes = Buffer.from(signatureBase64.trim(), "base64");
    if (signatureBytes.length !== 64) return false;
    const keyObj = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, pubBytes]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, messageBytes, keyObj, signatureBytes);
  } catch {
    return false;
  }
}

function resolveRequestOrigin(req: Request): string {
  const configured = process.env["APP_URL"]?.trim();
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost && /^[a-zA-Z0-9.:-]+$/.test(forwardedHost)) {
    const proto = forwardedProto === "http" ? "http" : "https";
    return `${proto}://${forwardedHost}`;
  }
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  const host = req.get("host");
  if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
    const proto = req.secure || req.protocol === "https" ? "https" : "http";
    return `${proto}://${host}`;
  }
  return "https://shell.momken.com";
}

function rateLimitOrThrow(ip: string, bucket: string): void {
  try {
    enforceEnrollmentRateLimit({ ip, code: bucket });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw new HttpException(
        { error: "verification-rate-limited", retryAfterSeconds: error.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw error;
  }
}

function normalizeMethod(raw: unknown): DeviceVerificationMethod {
  if (
    raw === "pairing_code" ||
    raw === "web_url" ||
    raw === "qr_code" ||
    raw === "setup_key" ||
    raw === "token" ||
    raw === "ed25519_challenge"
  ) {
    return raw;
  }
  return "web_url";
}

@Controller("v1/devices")
export class DeviceVerificationController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Post("verify/start")
  async startVerification(
    @Req() req: Request,
    @Body()
    body: {
      name?: unknown;
      hostname?: unknown;
      platform?: unknown;
      arch?: unknown;
      publicKey?: unknown;
      verificationMethod?: unknown;
    },
  ) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    rateLimitOrThrow(ip, "verify-start");

    const metadata = normalizeAgentEnrollmentMetadata(body ?? {});
    if (!metadata.ok) {
      throw new BadRequestException({ error: metadata.error });
    }

    let publicKey: string | undefined;
    let publicKeyFingerprint: string | undefined;
    if (typeof body?.publicKey === "string" && body.publicKey.trim()) {
      const checkedKey = verifyEd25519RawPublicKey(body.publicKey);
      if (!checkedKey.ok) throw new BadRequestException({ error: checkedKey.error });
      publicKey = checkedKey.normalized;
      publicKeyFingerprint = checkedKey.fingerprint;
    }

    const arch =
      typeof body?.arch === "string" && /^[a-z0-9_.-]{1,32}$/i.test(body.arch.trim())
        ? body.arch.trim()
        : "amd64";

    const method = normalizeMethod(body?.verificationMethod);
    const { record, deviceCode, challengeNonce } = createDeviceVerification({
      label: metadata.value.name ?? metadata.value.hostname ?? "new-device",
      hostname: metadata.value.hostname ?? "unknown.local",
      platform: (metadata.value.platform ?? "linux") as Platform,
      arch,
      ipHint: ip.slice(0, 64),
      ...(publicKey && publicKeyFingerprint ? { publicKey, publicKeyFingerprint } : {}),
      verificationMethod: method,
    });

    const origin = resolveRequestOrigin(req);
    const verificationUrl = `${origin}/verify-device?code=${encodeURIComponent(record.userCode)}`;

    return {
      verificationId: record.id,
      deviceCode,
      userCode: record.userCode,
      verificationUrl,
      qrPayload: verificationUrl,
      publicKeyFingerprint: record.publicKeyFingerprint ?? null,
      ...(challengeNonce ? { challengeNonce } : {}),
      expiresAt: record.expiresAt,
      intervalSeconds: 3,
    };
  }

  @Post("verify/poll")
  async pollVerification(
    @Req() req: Request,
    @Body() body: { deviceCode?: unknown; signature?: unknown },
  ) {
    const deviceCode = typeof body?.deviceCode === "string" ? body.deviceCode.trim() : "";
    if (!deviceCode || deviceCode.length < 16 || deviceCode.length > 256) {
      throw new BadRequestException({ error: "device-code-required" });
    }
    const found = getDeviceVerificationByDeviceCode(deviceCode);
    if (!found) {
      rateLimitOrThrow(req.ip || req.socket.remoteAddress || "unknown", "verify-poll-miss");
      throw new NotFoundException({ error: "verification-not-found" });
    }

    if (found.record.status === "pending") {
      return { status: "pending", expiresAt: found.record.expiresAt };
    }
    if (found.record.status === "denied") {
      return { status: "denied" };
    }
    if (found.record.status === "expired") {
      return { status: "expired" };
    }
    if (found.record.status === "consumed") {
      return { status: "consumed" };
    }

    if (found.publicKey && found.challengeNonce) {
      if (
        !found.challengeExpiresAt ||
        Date.parse(found.challengeExpiresAt) <= Date.now()
      ) {
        throw new UnauthorizedException({ error: "device-proof-challenge-expired" });
      }
      const signature = typeof body?.signature === "string" ? body.signature.trim() : "";
      if (!signature) {
        return {
          status: "challenge_required",
          challengeNonce: found.challengeNonce,
          publicKeyFingerprint: found.record.publicKeyFingerprint ?? null,
        };
      }
      if (!verifyEd25519Signature(found.publicKey, found.challengeNonce, signature)) {
        rateLimitOrThrow(req.ip || req.socket.remoteAddress || "unknown", `sig-fail-${found.record.userCode}`);
        throw new UnauthorizedException({ error: "invalid-ed25519-signature" });
      }
    }

    const consumed = consumeApprovedDeviceVerification(deviceCode);
    if (!consumed) {
      return { status: "consumed" };
    }

    return {
      status: "approved",
      deviceId: consumed.record.deviceId,
      agentToken: consumed.agentToken,
      publicKeyFingerprint: consumed.record.publicKeyFingerprint ?? null,
      verificationMethod: consumed.record.verificationMethod,
      serverUrl: resolveRequestOrigin(req),
    };
  }

  @UseGuards(LocalSessionGuard)
  @Get("verify/lookup")
  lookupVerification(@Query("code") rawCode?: string) {
    if (!rawCode || !rawCode.trim()) {
      throw new BadRequestException({ error: "verification-code-required" });
    }
    const found = getDeviceVerificationByUserCode(rawCode);
    if (!found) {
      throw new NotFoundException({ error: "verification-code-not-found" });
    }
    return {
      verification: {
        id: found.id,
        userCode: found.userCode,
        label: found.label,
        hostname: found.hostname,
        platform: found.platform,
        arch: found.arch,
        ipHint: found.ipHint,
        publicKeyFingerprint: found.publicKeyFingerprint,
        verificationMethod: found.verificationMethod,
        status: found.status,
        deviceId: found.deviceId,
        expiresAt: found.expiresAt,
        createdAt: found.createdAt,
        approvedAt: found.approvedAt,
      },
    };
  }

  @UseGuards(LocalSessionGuard)
  @Get("verify/history")
  listVerificationHistory(@CurrentUid() uid: string) {
    return { verifications: listUserDeviceVerifications(uid) };
  }

  @UseGuards(LocalSessionGuard)
  @Post("verify/approve")
  async approveVerification(
    @CurrentUid() uid: string,
    @Body() body: { code?: unknown; name?: unknown },
  ) {
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!code) throw new BadRequestException({ error: "verification-code-required" });
    const pending = getDeviceVerificationByUserCode(code);
    if (!pending) throw new NotFoundException({ error: "verification-code-not-found" });
    if (pending.status !== "pending") {
      throw new BadRequestException({ error: `verification-${pending.status}` });
    }

    const deviceName =
      typeof body?.name === "string" && body.name.trim()
        ? body.name.trim().slice(0, 64)
        : pending.label || pending.hostname;

    const { device, agentToken } = await this.store.enrollDeviceForWorkspace(uid, {
      name: deviceName,
      hostname: pending.hostname,
      platform: pending.platform,
      agentVersion: "1.0.0-go",
      verificationMethod: pending.verificationMethod,
      ...(pending.publicKey ? { publicKey: pending.publicKey } : {}),
      ...(pending.publicKeyFingerprint ? { publicKeyFingerprint: pending.publicKeyFingerprint } : {}),
      actor: uid,
    });

    const approved = approveDeviceVerification({
      userCode: pending.userCode,
      userUid: uid,
      deviceId: device.id,
      agentToken,
      label: deviceName,
    });
    if (!approved) {
      throw new BadRequestException({ error: "verification-no-longer-pending" });
    }

    return { verification: approved, device };
  }

  @UseGuards(LocalSessionGuard)
  @Post("verify/deny")
  denyVerification(@CurrentUid() uid: string, @Body() body: { code?: unknown }) {
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!code) throw new BadRequestException({ error: "verification-code-required" });
    const denied = denyDeviceVerification(code, uid);
    if (!denied) throw new BadRequestException({ error: "verification-not-pending" });
    return { verification: denied };
  }

  @Post("enroll/setup-key")
  async enrollWithSetupKey(
    @Req() req: Request,
    @Body()
    body: {
      setupKey?: unknown;
      name?: unknown;
      hostname?: unknown;
      platform?: unknown;
      publicKey?: unknown;
      agentVersion?: unknown;
    },
  ) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const rawKey = typeof body?.setupKey === "string" ? body.setupKey.trim() : "";
    if (!rawKey) throw new BadRequestException({ error: "setup-key-required" });
    rateLimitOrThrow(ip, rawKey.slice(0, 16));

    const metadata = normalizeAgentEnrollmentMetadata(body ?? {});
    if (!metadata.ok) throw new BadRequestException({ error: metadata.error });

    let publicKey: string | undefined;
    let publicKeyFingerprint: string | undefined;
    if (typeof body?.publicKey === "string" && body.publicKey.trim()) {
      const checked = verifyEd25519RawPublicKey(body.publicKey);
      if (!checked.ok) throw new BadRequestException({ error: checked.error });
      publicKey = checked.normalized;
      publicKeyFingerprint = checked.fingerprint;
    }

    const consumed = consumeDeviceSetupKey(rawKey);
    if (!consumed.ok) throw new UnauthorizedException({ error: consumed.error });

    const { device, agentToken } = await this.store.enrollDeviceForWorkspace(consumed.userUid, {
      name: metadata.value.name ?? metadata.value.hostname ?? "linux-server",
      hostname: metadata.value.hostname ?? "linux.local",
      platform: (metadata.value.platform ?? consumed.targetPlatform) as Platform,
      agentVersion: typeof body?.agentVersion === "string" ? body.agentVersion : "1.0.0-go",
      verificationMethod: "setup_key",
      ...(publicKey ? { publicKey } : {}),
      ...(publicKeyFingerprint ? { publicKeyFingerprint } : {}),
      actor: `setup-key:${consumed.setupKeyId}`,
    });

    return { device, agentToken, serverUrl: resolveRequestOrigin(req) };
  }

  @Post("enroll/token")
  async verifyHeadlessToken(
    @Req() req: Request,
    @Headers("authorization") authHeader: string | undefined,
    @Body() body: { publicKey?: unknown; agentVersion?: unknown },
  ) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    rateLimitOrThrow(ip, "enroll-token");

    const rawToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";
    if (!rawToken) throw new UnauthorizedException({ error: "agent-token-required" });

    const verified = await this.store.verifyAgentToken(rawToken);
    if (!verified) throw new UnauthorizedException({ error: "unauthorized-invalid-agent-token" });

    if (typeof body?.publicKey === "string" && body.publicKey.trim()) {
      const checked = verifyEd25519RawPublicKey(body.publicKey);
      if (!checked.ok) throw new BadRequestException({ error: checked.error });
      const existingKey = getDevicePublicKey(verified.deviceId);
      if (!existingKey || existingKey.status === "revoked") {
        throw new NotFoundException({ error: "device-not-found-or-revoked" });
      }
      if (existingKey.publicKey && existingKey.publicKey !== checked.normalized) {
        throw new UnauthorizedException({ error: "device-public-key-already-bound" });
      }
      // A bearer token may bootstrap a missing key once, but cannot rotate an
      // already-bound identity. Rotation must use the separate re-pair flow.
      if (!existingKey.publicKey) {
        updateDeviceVerificationMetadata({
          deviceId: verified.deviceId,
          publicKey: checked.normalized,
          publicKeyFingerprint: checked.fingerprint,
          verificationMethod: "token",
        });
      }
    }

    const device = await this.store.recordAgentHeartbeat(verified.deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found-or-revoked" });

    return {
      verified: true,
      device,
      serverUrl: resolveRequestOrigin(req),
    };
  }

  @Post("key/challenge")
  async createKeyChallenge(
    @Req() req: Request,
    @Body() body: { deviceId?: unknown; publicKey?: unknown },
  ) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const deviceId = typeof body?.deviceId === "string" ? body.deviceId.trim() : "";
    if (!deviceId) throw new BadRequestException({ error: "device-id-required" });
    rateLimitOrThrow(ip, `chg-${deviceId.slice(0, 32)}`);

    const device = getDevicePublicKey(deviceId);
    if (!device || device.status === "revoked") {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    if (!device.publicKey) {
      throw new BadRequestException({ error: "device-has-no-bound-public-key" });
    }

    const challenge = createDeviceKeyChallenge({
      deviceId: device.id,
      hostname: device.id,
      platform: "linux",
      publicKey: device.publicKey,
      publicKeyFingerprint: device.publicKeyFingerprint ?? computeEd25519Fingerprint(device.publicKey),
    });

    return {
      challengeId: challenge.id,
      challengeNonce: challenge.challengeNonce,
      expiresAt: challenge.expiresAt,
      publicKeyFingerprint: device.publicKeyFingerprint,
    };
  }

  @Post("key/verify")
  async verifyKeyChallenge(
    @Req() req: Request,
    @Body() body: { challengeId?: unknown; signature?: unknown },
  ) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const challengeId = typeof body?.challengeId === "string" ? body.challengeId.trim() : "";
    const signature = typeof body?.signature === "string" ? body.signature.trim() : "";
    if (!challengeId || !signature) {
      throw new BadRequestException({ error: "challenge-id-and-signature-required" });
    }
    rateLimitOrThrow(ip, `vrf-${challengeId.slice(0, 32)}`);

    const challenge = getPendingChallenge(challengeId);
    if (!challenge || challenge.status !== "pending" || !challenge.challengeNonce || !challenge.publicKey) {
      throw new BadRequestException({ error: "challenge-invalid-or-expired" });
    }
    if (challenge.challengeExpiresAt && Date.parse(challenge.challengeExpiresAt) <= Date.now()) {
      consumeChallenge(challenge.id);
      throw new BadRequestException({ error: "challenge-expired" });
    }

    if (!verifyEd25519Signature(challenge.publicKey, challenge.challengeNonce, signature)) {
      throw new UnauthorizedException({ error: "invalid-ed25519-signature" });
    }

    if (!consumeChallenge(challenge.id)) {
      throw new BadRequestException({ error: "challenge-invalid-or-expired" });
    }
    if (challenge.deviceId) {
      updateDeviceVerificationMetadata({
        deviceId: challenge.deviceId,
        verificationMethod: "ed25519_challenge",
      });
      await this.store.recordAgentHeartbeat(challenge.deviceId);
    }

    return {
      verified: true,
      deviceId: challenge.deviceId,
      publicKeyFingerprint: challenge.publicKeyFingerprint,
      verifiedAt: new Date().toISOString(),
    };
  }

  @UseGuards(LocalSessionGuard)
  @Get("setup-keys")
  listSetupKeys(@CurrentUid() uid: string) {
    return { setupKeys: listDeviceSetupKeys(uid) };
  }

  @UseGuards(LocalSessionGuard)
  @Post("setup-keys")
  createSetupKey(
    @CurrentUid() uid: string,
    @Body()
    body: {
      label?: unknown;
      targetPlatform?: unknown;
      maxUses?: unknown;
      expiresInHours?: unknown;
    },
  ) {
    const label = typeof body?.label === "string" ? body.label.trim() : "Linux server setup key";
    const targetPlatform: Platform =
      body?.targetPlatform === "darwin" || body?.targetPlatform === "windows"
        ? body.targetPlatform
        : "linux";
    const maxUses = typeof body?.maxUses === "number" && Number.isFinite(body.maxUses) ? body.maxUses : 1;
    const expiresInHours =
      typeof body?.expiresInHours === "number" && Number.isFinite(body.expiresInHours)
        ? body.expiresInHours
        : 24;

    return createDeviceSetupKey({
      userUid: uid,
      label,
      targetPlatform,
      maxUses,
      expiresInHours,
    });
  }

  @UseGuards(LocalSessionGuard)
  @Delete("setup-keys/:id")
  revokeSetupKey(@CurrentUid() uid: string, @Param("id") id: string) {
    const ok = revokeDeviceSetupKey(uid, id);
    if (!ok) throw new NotFoundException({ error: "setup-key-not-found", id });
    return { revoked: true, id };
  }
}
