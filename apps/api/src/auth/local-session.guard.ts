import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { resolveLocalSession } from "../../../../src/auth/local-auth.js";
import { assertSameOrigin } from "./origin.js";

export interface AuthenticatedExpressRequest extends Request {
  user?: { uid: string; email: string; name?: string | null };
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) {
      try { return decodeURIComponent(item.slice(separator + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

@Injectable()
export class LocalSessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedExpressRequest>();
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : undefined;
    const token = bearer || readCookie(req.headers.cookie, process.env["SESSION_COOKIE_NAME"] ?? "myshell_session");
    if (!token) throw new UnauthorizedException({ error: "unauthorized-missing-token" });
    if (!bearer && !["GET", "HEAD", "OPTIONS"].includes(req.method)) assertSameOrigin(req);
    const user = await resolveLocalSession(token);
    if (!user) throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    req.user = { uid: user.uid, email: user.email, name: user.displayName };
    return true;
  }
}

export const CurrentUid = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedExpressRequest>();
  if (!req.user?.uid) throw new UnauthorizedException({ error: "unauthorized-missing-user" });
  return req.user.uid;
});
