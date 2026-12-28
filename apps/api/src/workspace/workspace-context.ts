import { ForbiddenException } from "@nestjs/common";
import type { Request } from "express";
import type { WorkspaceMemberRole } from "@myshell/contracts";
import { getActiveMembershipForUser } from "@myshell/database";
import {
  canMemberAccessGateway,
  hasWorkspacePermission,
  type WorkspacePermission,
} from "@myshell/security";

export interface WorkspaceAuthContext {
  targetUid: string;
  actorUid: string;
  actorEmail: string;
  role: WorkspaceMemberRole;
  allowedGatewayIds: string[];
  isDelegated: boolean;
}

export function resolveWorkspaceContext(
  req: Request,
  user: { uid: string; email: string },
  requiredPermission: WorkspacePermission,
  gatewayId?: string,
): WorkspaceAuthContext {
  const requestedOwner = req.get("x-workspace-owner")?.trim();
  if (!requestedOwner || requestedOwner === user.uid) {
    return {
      targetUid: user.uid,
      actorUid: user.uid,
      actorEmail: user.email,
      role: "owner",
      allowedGatewayIds: [],
      isDelegated: false,
    };
  }

  const membership = getActiveMembershipForUser(user.uid, user.email, requestedOwner);
  if (!membership) {
    throw new ForbiddenException({ error: "workspace-access-denied" });
  }
  if (!hasWorkspacePermission(membership.role, requiredPermission)) {
    throw new ForbiddenException({
      error: "workspace-permission-denied",
      role: membership.role,
      requiredPermission,
    });
  }
  if (gatewayId && !canMemberAccessGateway(membership, gatewayId)) {
    throw new ForbiddenException({
      error: "workspace-gateway-scope-denied",
      gatewayId,
    });
  }

  return {
    targetUid: requestedOwner,
    actorUid: user.uid,
    actorEmail: user.email,
    role: membership.role,
    allowedGatewayIds: membership.allowedGatewayIds,
    isDelegated: true,
  };
}
