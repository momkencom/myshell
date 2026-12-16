import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  listAdminAuditEvents,
  updateManagedUserRole,
  listManagedUsers,
  type ManagedUserRole,
} from "../../../../src/auth/admin-users.js";
import { AdminSessionGuard } from "../auth/local-session.guard.js";
import { CurrentUid } from "../auth/local-session.guard.js";

@Controller("v1/admin")
@UseGuards(AdminSessionGuard)
export class AdminUsersController {
  @Get("users")
  async listUsers() {
    return { users: await listManagedUsers() };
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
