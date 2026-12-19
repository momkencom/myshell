import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  createManagedUser,
  deleteManagedUser,
  listAdminAuditEvents,
  listManagedUsers,
  resetManagedUserPassword,
  updateManagedUserRole,
  type ManagedUserRole,
} from "./admin-users.js";
import { AdminSessionGuard, CurrentUid } from "../auth/local-session.guard.js";

@Controller("v1/admin")
@UseGuards(AdminSessionGuard)
export class AdminUsersController {
  @Get("users")
  async listUsers() {
    return { users: await listManagedUsers() };
  }

  @Post("users")
  async createUser(
    @CurrentUid() actorUid: string,
    @Body() body: { email?: string; password?: string; displayName?: string; role?: string },
  ) {
    const role = body?.role === "admin" ? "admin" : body?.role === "member" || !body?.role ? "member" : null;
    if (!role) {
      throw new BadRequestException({ error: "invalid-role" });
    }
    try {
      const user = await createManagedUser({
        actorUid,
        email: typeof body?.email === "string" ? body.email : "",
        password: typeof body?.password === "string" ? body.password : "",
        ...(typeof body?.displayName === "string" ? { displayName: body.displayName } : {}),
        role,
      });
      return { ok: true, user };
    } catch (error) {
      const code = error instanceof Error ? error.message : "user-create-failed";
      if (
        code === "invalid-email" ||
        code === "weak-password" ||
        code === "invalid-role" ||
        code === "email-already-registered"
      ) {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Post("users/:uid/reset-password")
  async resetPassword(
    @CurrentUid() actorUid: string,
    @Param("uid") targetUid: string,
    @Body() body: { newPassword?: string },
  ) {
    try {
      const res = await resetManagedUserPassword({
        actorUid,
        targetUid,
        newPassword: typeof body?.newPassword === "string" ? body.newPassword : "",
      });
      return { ok: true, uid: targetUid, revokedSessions: res.revokedSessions };
    } catch (error) {
      const code = error instanceof Error ? error.message : "password-reset-failed";
      if (code === "user-not-found") {
        throw new NotFoundException({ error: code });
      }
      if (code === "weak-password") {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Delete("users/:uid")
  deleteUser(@CurrentUid() actorUid: string, @Param("uid") targetUid: string) {
    try {
      const res = deleteManagedUser({ actorUid, targetUid });
      return { ok: true, uid: targetUid, email: res.email };
    } catch (error) {
      const code = error instanceof Error ? error.message : "user-delete-failed";
      if (code === "user-not-found") {
        throw new NotFoundException({ error: code });
      }
      if (code === "cannot-delete-self" || code === "last-admin-required") {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }

  @Get("audit-events")
  async listAuditEvents(@Query("limit") rawLimit?: string) {
    if (rawLimit !== undefined && (!/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1)) {
      throw new BadRequestException({ error: "invalid-limit" });
    }
    const limit = rawLimit === undefined ? 100 : Number(rawLimit);
    return { events: await listAdminAuditEvents(limit) };
  }

  @Patch("users/:uid/role")
  updateUserRole(
    @CurrentUid() actorUid: string,
    @Param("uid") targetUid: string,
    @Body() body: { role?: string },
  ) {
    if (body?.role !== "admin" && body?.role !== "member") {
      throw new BadRequestException({ error: "invalid-role" });
    }
    try {
      updateManagedUserRole({ actorUid, targetUid, role: body.role as ManagedUserRole });
      return { ok: true, uid: targetUid, role: body.role };
    } catch (error) {
      const code = error instanceof Error ? error.message : "role-update-failed";
      if (code === "user-not-found") {
        throw new BadRequestException({ error: code });
      }
      if (code === "cannot-demote-self" || code === "last-admin-required") {
        throw new BadRequestException({ error: code });
      }
      throw error;
    }
  }
}
