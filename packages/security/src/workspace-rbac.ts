import type { WorkspaceMemberRecord, WorkspaceMemberRole } from "@myshell/contracts";

export type WorkspacePermission =
  | "gateways:read"
  | "gateways:write"
  | "firewall:read"
  | "firewall:write"
  | "triggers:read"
  | "triggers:write"
  | "analytics:read"
  | "audit:read"
  | "members:manage";

export const WORKSPACE_ROLE_PERMISSIONS: Record<WorkspaceMemberRole, ReadonlySet<WorkspacePermission>> = {
  owner: new Set<WorkspacePermission>([
    "gateways:read",
    "gateways:write",
    "firewall:read",
    "firewall:write",
    "triggers:read",
    "triggers:write",
    "analytics:read",
    "audit:read",
    "members:manage",
  ]),
  operator: new Set<WorkspacePermission>([
    "gateways:read",
    "gateways:write",
    "firewall:read",
    "firewall:write",
    "triggers:read",
    "triggers:write",
    "analytics:read",
    "audit:read",
  ]),
  auditor: new Set<WorkspacePermission>([
    "gateways:read",
    "firewall:read",
    "triggers:read",
    "analytics:read",
    "audit:read",
  ]),
  viewer: new Set<WorkspacePermission>([
    "gateways:read",
    "analytics:read",
  ]),
};

export function isValidWorkspaceRole(value: unknown): value is WorkspaceMemberRole {
  return value === "owner" || value === "operator" || value === "auditor" || value === "viewer";
}

export function hasWorkspacePermission(
  role: WorkspaceMemberRole,
  permission: WorkspacePermission,
): boolean {
  return WORKSPACE_ROLE_PERMISSIONS[role].has(permission);
}

export function canMemberAccessGateway(
  member: Pick<WorkspaceMemberRecord, "role" | "status" | "allowedGatewayIds"> | null | undefined,
  gatewayId: string,
): boolean {
  if (!member) return true; // Workspace owner themselves
  if (member.status !== "active") return false;
  if (member.role === "owner") return true;
  if (member.allowedGatewayIds.length === 0) return true;
  return member.allowedGatewayIds.includes(gatewayId);
}
