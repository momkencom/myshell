import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  ConflictException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { createHash } from "node:crypto";
import {
  isValidAdminSetupPassword,
  isValidAdminSetupPasswordFormat,
} from "./setup-key.js";
import { assertSameOrigin } from "./origin.js";
import { consumeAuthRateLimits, RateLimitExceededError } from "./rate-limit.js";
import {
  createInitialAdmin,
  getInitialSetupStatus,
  listUserSessions,
  loginLocalUser,
  registerLocalUser,
  resolveLocalSession,
  revokeLocalSession,
  revokeOtherUserSessions,
  revokeUserSessionById,
  changeLocalPassword,
  completePasswordReset,
  resetPasswordAuthenticated,
} from "./local-auth.js";
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  deleteUserPasskey,
  listUserPasskeys,
  resolveWebAuthnRpFromRequest,
  verifyAndStoreRegistration,
  verifyAuthenticationAndCreateSession,
} from "./webauthn.js";
import {
  buildSocialAuthorizeUrl,
  isSocialProviderId,
  listSocialAuthProviders,
  SOCIAL_CALLBACK_PATH,
  SOCIAL_STATE_COOKIE_NAME,
} from "./social-auth.js";

const COOKIE = process.env["SESSION_COOKIE_NAME"] ?? "myshell_session";
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return req.secure || req.protocol === "https" || forwardedProto === "https";
}

function cookieOptionsFor(req: Request) {
  const isHttps = isHttpsRequest(req);
  return {
    httpOnly: true,
    secure: isHttps || process.env["NODE_ENV"] === "production",
    sameSite: (isHttps ? "none" : "lax") as "none" | "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_MS,
  };
}
function enforceRateLimit(
  req: Request,
  action: "login" | "register" | "password-change" | "password-reset-request" | "password-reset",
  email: string,
): void {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  try {
    consumeAuthRateLimits([
      { key: `${action}:ip:${digest(ip)}`, max: action === "login" ? 100 : 20 },
      { key: `${action}:identity:${digest(`${ip}:\u0000${email}`)}`, max: 20 },
    ]);
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw new HttpException({
        error: "too-many-attempts",
        retryAfterSeconds: error.retryAfterSeconds,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    throw error;
  }
}

function tokenFrom(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const item of header.split(";")) {
    const [key, ...value] = item.trim().split("=");
    if (key === COOKIE) {
      try {
        return decodeURIComponent(value.join("="));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

@Controller("v1/auth")
export class LocalAuthController {
  @Get("setup/status")
  setupStatus() {
    return getInitialSetupStatus();
  }

  @Get("social/providers")
  socialProviders() {
    return { providers: listSocialAuthProviders() };
  }

  @Get("social/:provider/url")
  socialAuthorizeUrl(
    @Param("provider") provider: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!isSocialProviderId(provider)) {
      throw new NotFoundException({ error: "social-provider-not-supported" });
    }
    const result = buildSocialAuthorizeUrl(provider);
    if (!result.ok) {
      throw new BadRequestException({
        error: result.error,
        provider,
        clientIdEnvVar: result.clientIdEnvVar,
        clientSecretEnvVar: result.clientSecretEnvVar,
        redirectUri: result.redirectUri,
        setupUrl: result.setupUrl,
      });
    }
    res.cookie(SOCIAL_STATE_COOKIE_NAME, result.nonce, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: SOCIAL_CALLBACK_PATH,
      maxAge: 10 * 60 * 1000,
    });
    return {
      url: result.url,
      provider: result.provider,
      redirectUri: result.redirectUri,
    };
  }

  @Post("setup")
  async setup(
    @Req() req: Request,
    @Body() body: { email?: string; password?: string; displayName?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    const setupIp = req.ip || req.socket.remoteAddress || "unknown";
    const setupDigest = (value: string) => createHash("sha256").update(value).digest("hex");
    try {
      consumeAuthRateLimits([
        { key: `admin-setup:ip:${setupDigest(setupIp)}`, max: 5 },
        { key: "admin-setup:global", max: 10 },
      ]);
    } catch (error) {
      if (error instanceof RateLimitExceededError) {
        throw new HttpException(
          { error: "too-many-attempts", retryAfterSeconds: error.retryAfterSeconds },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw error;
    }
    const configuredPassword = process.env["MYSHELL_ADMIN_SETUP_PASSWORD"];
    if (!isValidAdminSetupPasswordFormat(configuredPassword)) {
      throw new ServiceUnavailableException({ error: "admin-setup-password-not-configured" });
    }
    const suppliedPassword = req.get("x-myshell-setup-password") ?? "";
    if (!isValidAdminSetupPassword(suppliedPassword, configuredPassword)) {
      throw new UnauthorizedException({ error: "invalid-admin-setup-password" });
    }
    if (typeof body?.email !== "string" || typeof body.password !== "string") {
      throw new BadRequestException({ error: "email-and-password-required" });
    }
    try {
      const result = await createInitialAdmin({
        email: body.email,
        password: body.password,
        ...(typeof body.displayName === "string" ? { displayName: body.displayName } : {}),
      });
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { user: result.user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "setup-failed";
      if (code === "setup-already-completed") throw new ConflictException({ error: code });
      if (["invalid-email", "weak-password", "email-already-registered"].includes(code)) {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Post("register")
  async register(
    @Req() req: Request,
    @Body() body: { email?: string; password?: string; displayName?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    if (typeof body?.email !== "string" || typeof body.password !== "string") {
      throw new BadRequestException({ error: "email-and-password-required" });
    }
    enforceRateLimit(req, "register", body.email.trim().toLowerCase());

    try {
      const input: { email: string; password: string; displayName?: string } = {
        email: body.email,
        password: body.password,
      };
      if (typeof body.displayName === "string") input.displayName = body.displayName;
      const result = await registerLocalUser(input);
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { user: result.user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "registration-failed";
      if (code === "setup-required") throw new ConflictException({ error: code });
      if (
        code === "invalid-email" ||
        code === "weak-password" ||
        code === "email-already-registered"
      ) {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Post("login")
  async login(
    @Req() req: Request,
    @Body() body: { email?: string; password?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    if (typeof body?.email !== "string" || typeof body.password !== "string") {
      throw new BadRequestException({ error: "email-and-password-required" });
    }
    enforceRateLimit(req, "login", body.email.trim().toLowerCase());

    try {
      const result = await loginLocalUser(body.email, body.password);
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { user: result.user };
    } catch {
      throw new UnauthorizedException({ error: "invalid-credentials" });
    }
  }

  @Post("password/change")
  async changePassword(
    @Req() req: Request,
    @Body() body: { currentPassword?: string; newPassword?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    if (typeof body?.currentPassword !== "string" || typeof body.newPassword !== "string") {
      throw new BadRequestException({ error: "current-and-new-password-required" });
    }
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    enforceRateLimit(req, "password-change", user.email);

    try {
      const result = await changeLocalPassword({
        userUid: user.uid,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { ok: true };
    } catch (error) {
      const code = error instanceof Error ? error.message : "password-change-failed";
      if (code === "invalid-current-password") {
        throw new UnauthorizedException({ error: code });
      }
      if (code === "weak-password") throw new BadRequestException({ error: code });
      if (code === "password-changed-concurrently") {
        throw new ConflictException({ error: code });
      }
      throw error;
    }
  }

  @Post("password/reset-request")
  async passwordResetRequest(
    @Req() req: Request,
    @Body() body: { email?: string },
  ) {
    assertSameOrigin(req);
    if (typeof body?.email !== "string" || !body.email.trim()) {
      throw new BadRequestException({ error: "email-required" });
    }
    const cleanEmail = body.email.trim().toLowerCase();
    enforceRateLimit(req, "password-reset-request", cleanEmail);
    throw new ServiceUnavailableException({ error: "password-reset-delivery-not-configured" });
  }

  @Post("password/reset")
  async passwordReset(
    @Req() req: Request,
    @Body() body: { email?: string; code?: string; newPassword?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    if (
      typeof body?.email !== "string" ||
      typeof body?.code !== "string" ||
      typeof body?.newPassword !== "string"
    ) {
      throw new BadRequestException({ error: "email-code-and-password-required" });
    }
    const cleanEmail = body.email.trim().toLowerCase();
    enforceRateLimit(req, "password-reset", cleanEmail);
    try {
      const result = await completePasswordReset({
        email: cleanEmail,
        code: body.code.trim(),
        newPassword: body.newPassword,
      });
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { ok: true, user: result.user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "password-reset-failed";
      if (code === "invalid-reset-code" || code === "reset-code-expired-or-invalid") {
        throw new BadRequestException({ error: code });
      }
      if (code === "too-many-reset-attempts") {
        throw new HttpException({ error: code }, HttpStatus.TOO_MANY_REQUESTS);
      }
      if (code === "weak-password") {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Post("password/reset-authenticated")
  async passwordResetAuthenticated(
    @Req() req: Request,
    @Body() body: { newPassword?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    enforceRateLimit(req, "password-change", user.email);

    if (typeof body?.newPassword !== "string") {
      throw new BadRequestException({ error: "new-password-required" });
    }
    try {
      const result = await resetPasswordAuthenticated({
        userUid: user.uid,
        newPassword: body.newPassword,
      });
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { ok: true };
    } catch (error) {
      const code = error instanceof Error ? error.message : "password-reset-failed";
      if (code === "weak-password") throw new BadRequestException({ error: code });
      throw error;
    }
  }

  @Post("logout")
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    if (token) revokeLocalSession(token);
    const { maxAge: _maxAge, ...clearOptions } = cookieOptionsFor(req);
    res.clearCookie(COOKIE, clearOptions);
    return { ok: true };
  }

  @Get("me")
  async me(@Req() req: Request) {
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    return { user };
  }

  @Get("sessions")
  async sessions(@Req() req: Request) {
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    return { sessions: listUserSessions(user.uid, token) };
  }

  @Post("sessions/revoke-others")
  async revokeOtherSessions(@Req() req: Request) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    const revokedCount = revokeOtherUserSessions(user.uid, token);
    return { ok: true, revokedCount };
  }

  @Delete("sessions/:id")
  async revokeSessionById(@Req() req: Request, @Param("id") sessionId: string) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    const deleted = revokeUserSessionById(user.uid, sessionId);
    if (!deleted) throw new NotFoundException({ error: "session-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("passkeys")
  async listPasskeys(@Req() req: Request) {
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    return { passkeys: await listUserPasskeys(user.uid) };
  }

  @Delete("passkeys/:id")
  async deletePasskey(@Req() req: Request, @Param("id") credentialId: string) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    const deleted = deleteUserPasskey(user.uid, credentialId);
    if (!deleted) throw new NotFoundException({ error: "passkey-not-found" });
    return { ok: true, deleted: true };
  }

  @Post("passkeys/register/options")
  async passkeyRegisterOptions(@Req() req: Request) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    const { rpId, origin } = resolveWebAuthnRpFromRequest({
      hostHeader: req.get("x-forwarded-host") || req.get("host"),
      protocol: isHttpsRequest(req) ? "https" : "http",
      originHeader: req.get("origin"),
    });
    return createRegistrationOptions({ user, rpId, origin });
  }

  @Post("passkeys/register/verify")
  async passkeyRegisterVerify(
    @Req() req: Request,
    @Body()
    body: {
      challengeId?: string;
      label?: string;
      credential?: {
        id?: string;
        rawId?: string;
        response?: {
          clientDataJSON?: string;
          attestationObject?: string;
          transports?: string[];
        };
      };
    },
  ) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    if (typeof body?.challengeId !== "string" || !body.credential) {
      throw new BadRequestException({ error: "invalid-attestation-payload" });
    }
    try {
      const passkey = await verifyAndStoreRegistration({
        user,
        challengeId: body.challengeId,
        ...(typeof body.label === "string" ? { label: body.label } : {}),
        credential: body.credential,
      });
      return { ok: true, passkey };
    } catch (error) {
      const code = error instanceof Error ? error.message : "passkey-registration-failed";
      throw new BadRequestException({ error: code });
    }
  }

  @Post("passkeys/login/options")
  async passkeyLoginOptions(
    @Req() req: Request,
    @Body() body: { email?: string },
  ) {
    assertSameOrigin(req);
    enforceRateLimit(req, "login", (body?.email ?? "passkey").trim().toLowerCase());
    const { rpId, origin } = resolveWebAuthnRpFromRequest({
      hostHeader: req.get("x-forwarded-host") || req.get("host"),
      protocol: isHttpsRequest(req) ? "https" : "http",
      originHeader: req.get("origin"),
    });
    return createAuthenticationOptions({
      rpId,
      origin,
      ...(typeof body?.email === "string" && body.email.trim() ? { email: body.email } : {}),
    });
  }

  @Post("passkeys/login/verify")
  async passkeyLoginVerify(
    @Req() req: Request,
    @Body()
    body: {
      challengeId?: string;
      credential?: {
        id?: string;
        rawId?: string;
        response?: {
          clientDataJSON?: string;
          authenticatorData?: string;
          signature?: string;
          userHandle?: string | null;
        };
      };
    },
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOrigin(req);
    enforceRateLimit(req, "login", "passkey-verify");
    if (typeof body?.challengeId !== "string" || !body.credential) {
      throw new BadRequestException({ error: "invalid-assertion-payload" });
    }
    try {
      const result = await verifyAuthenticationAndCreateSession({
        challengeId: body.challengeId,
        credential: body.credential,
      });
      res.cookie(COOKIE, result.sessionToken, cookieOptionsFor(req));
      return { user: result.user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "passkey-auth-failed";
      throw new UnauthorizedException({ error: code });
    }
  }
}
