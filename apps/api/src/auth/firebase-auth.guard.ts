import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth } from "../../../../src/lib/firebase-admin.js";
import { MyShellStore } from "../store/myshell.store.js";

export interface AuthenticatedExpressRequest extends Request {
  user?: DecodedIdToken;
}

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedExpressRequest>();
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedException({ error: "unauthorized-missing-token" });
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      throw new UnauthorizedException({ error: "unauthorized-empty-token" });
    }

    let decoded: DecodedIdToken;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch (error) {
      console.error("Error verifying Firebase ID token:", error);
      throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
    }

    req.user = decoded;

    try {
      const displayName = typeof decoded["name"] === "string" ? decoded["name"] : null;
      await this.store.ensureUserWorkspace(decoded.uid, decoded.email ?? "", displayName);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Database query failed. Please try again later.";
      throw new InternalServerErrorException({ error: message });
    }

    return true;
  }
}

export const CurrentUid = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedExpressRequest>();
  if (!req.user?.uid) {
    throw new UnauthorizedException({ error: "unauthorized-missing-user" });
  }
  return req.user.uid;
});
