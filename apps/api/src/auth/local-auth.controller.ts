import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  ConflictException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { assertSameOrigin } from "./origin.js";
import {
  createInitialAdmin,
  getInitialSetupStatus,
  loginLocalUser,
  registerLocalUser,
  resolveLocalSession,
  revokeLocalSession,
  changeLocalPassword,
} from "../../../../src/auth/local-auth.js";

const COOKIE = process.env["SESSION_COOKIE_NAME"] ?? "myshell_session";
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env["NODE_ENV"] === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 30 * 24 * 60 * 60 * 1000,
};
const RATE_WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map<string, { count: number; resetAt: number }>();

function enforceRateLimit(req: Request, action: "login" | "register" | "password-change", email: string): void {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const limits = [
    { key: `${action}:ip:${ip}`, max: action === "login" ? 30 : 10 },
    { key: `${action}:identity:${ip}:${email}`, max: 5 },
  ];

  if (attempts.size > 5000) {
    for (const [key, value] of attempts) {
      if (value.resetAt <= now) attempts.delete(key);
    }
  }

  for (const limit of limits) {
    const current = attempts.get(limit.key);
    if (current && current.resetAt > now && current.count >= limit.max) {
      throw new HttpException({
        error: "too-many-attempts",
        retryAfterSeconds: Math.ceil((current.resetAt - now) / 1000),
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  for (const limit of limits) {
    const current = attempts.get(limit.key);
    if (!current || current.resetAt <= now) {
      attempts.set(limit.key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    } else {
      current.count += 1;
    }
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

  @Post("setup")
  async setup(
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
      const result = await createInitialAdmin({
        email: body.email,
        password: body.password,
        ...(typeof body.displayName === "string" ? { displayName: body.displayName } : {}),
      });
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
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
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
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
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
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
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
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

  @Post("logout")
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOrigin(req);
    const token = tokenFrom(req);
    if (token) revokeLocalSession(token);
    res.clearCookie(COOKIE, {
      httpOnly: true,
      secure: process.env["NODE_ENV"] === "production",
      sameSite: "lax",
      path: "/",
    });
    return { ok: true };
  }

  @Get("me")
  async me(@Req() req: Request) {
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    return { user };
  }
}
