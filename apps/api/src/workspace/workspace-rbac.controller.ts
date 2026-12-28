import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
  NotFoundException,
} from "@nestjs/common";
import type { WorkspaceMemberRole, WorkspaceMemberStatus } from "@myshell/contracts";
import {
  deleteWorkspaceMember,
  listMembershipsForUser,
  listWorkspaceMembers,
  upsertWorkspaceMember,
} from "@myshell/database";
import { isValidWorkspaceRole } from "@myshell/security";
import { CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/workspace/members")
export class WorkspaceRbacController {
  @Get()
  list(@CurrentUser() user: { uid: string; email: string }) {
    return {
      members: listWorkspaceMembers(user.uid),
      sharedWorkspaces: listMembershipsForUser(user.uid, user.email),
    };
  }

  @Post()
  upsert(
    @CurrentUser() user: { uid: string; email: string },
    @Body()
    body: {
      memberEmail?: string;
      role?: WorkspaceMemberRole;
      allowedGatewayIds?: string[];
      status?: WorkspaceMemberStatus;
    },
  ) {
    const email = typeof body?.memberEmail === "string" ? body.memberEmail.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) {
      throw new BadRequestException({ error: "valid-member-email-required" });
    }
    if (email === user.email.toLowerCase()) {
      throw new BadRequestException({ error: "cannot-invite-self" });
    }
    const role: WorkspaceMemberRole = isValidWorkspaceRole(body?.role) ? body.role : "viewer";
    const status: WorkspaceMemberStatus = body?.status === "suspended" ? "suspended" : "active";
    const allowedGatewayIds = Array.isArray(body?.allowedGatewayIds)
      ? body.allowedGatewayIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];

    const member = upsertWorkspaceMember(user.uid, {
      memberEmail: email,
      role,
      allowedGatewayIds,
      status,
      invitedBy: user.email,
    });
    return { member };
  }

  @Delete(":id")
  remove(@CurrentUser() user: { uid: string }, @Param("id") id: string) {
    const deleted = deleteWorkspaceMember(user.uid, id);
    if (!deleted) throw new NotFoundException({ error: "workspace-member-not-found" });
    return { deleted: true, id };
  }
}
