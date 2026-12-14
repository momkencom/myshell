import { Body, Controller, Get, Post, Req, Res, UnauthorizedException, BadRequestException } from "@nestjs/common";
import type { Request, Response } from "express";
import { loginLocalUser, registerLocalUser, resolveLocalSession, revokeLocalSession } from "../../../../src/auth/local-auth.js";

const COOKIE = process.env["SESSION_COOKIE_NAME"] ?? "myshell_session";
const COOKIE_OPTIONS = { httpOnly: true, secure: process.env["NODE_ENV"] === "production", sameSite: "lax" as const, path: "/", maxAge: 30 * 24 * 60 * 60 * 1000 };

function tokenFrom(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const item of header.split(";")) {
    const [key, ...value] = item.trim().split("=");
    if (key === COOKIE) {
      try { return decodeURIComponent(value.join("=")); } catch { return undefined; }
    }
  }
  return undefined;
}

@Controller("v1/auth")
export class LocalAuthController {
  @Post("register")
  async register(@Body() body: { email?: string; password?: string; displayName?: string }, @Res({ passthrough: true }) res: Response) {
    if (typeof body?.email !== "string" || typeof body.password !== "string") throw new BadRequestException({ error: "email-and-password-required" });
    try {
      const input: { email: string; password: string; displayName?: string } = { email: body.email, password: body.password };
      if (typeof body.displayName === "string") input.displayName = body.displayName;
      const result = await registerLocalUser(input);
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
      return { user: result.user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "registration-failed";
      if (code === "invalid-email" || code === "weak-password") throw new BadRequestException({ error: code });
      if (code === "email-already-registered") throw new BadRequestException({ error: code });
      throw error;
    }
  }

  @Post("login")
  async login(@Body() body: { email?: string; password?: string }, @Res({ passthrough: true }) res: Response) {
    if (typeof body?.email !== "string" || typeof body.password !== "string") throw new BadRequestException({ error: "email-and-password-required" });
    try {
      const result = await loginLocalUser(body.email, body.password);
      res.cookie(COOKIE, result.sessionToken, COOKIE_OPTIONS);
      return { user: result.user };
    } catch {
      throw new UnauthorizedException({ error: "invalid-credentials" });
    }
  }

  @Post("logout")
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = tokenFrom(req);
    if (token) revokeLocalSession(token);
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env["NODE_ENV"] === "production", sameSite: "lax", path: "/" });
    return { ok: true };
  }

  @Get("me")
  async me(@Req() req: Request) {
    const token = tokenFrom(req);
    const user = token ? await resolveLocalSession(token) : null;
    if (!user) return { user: null };
    return { user };
  }
}
