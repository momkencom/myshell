import { describe, expect, it } from "vitest";
import {
  canMemberAccessGateway,
  hasWorkspacePermission,
  isValidWorkspaceRole,
} from "./workspace-rbac.js";

describe("workspace-rbac", () => {
  it("validates workspace role names", () => {
    expect(isValidWorkspaceRole("owner")).toBe(true);
    expect(isValidWorkspaceRole("operator")).toBe(true);
    expect(isValidWorkspaceRole("auditor")).toBe(true);
    expect(isValidWorkspaceRole("viewer")).toBe(true);
    expect(isValidWorkspaceRole("superadmin")).toBe(false);
  });

  it("enforces least-privilege role permission matrix", () => {
    expect(hasWorkspacePermission("owner", "members:manage")).toBe(true);
    expect(hasWorkspacePermission("operator", "gateways:write")).toBe(true);
    expect(hasWorkspacePermission("operator", "members:manage")).toBe(false);
    expect(hasWorkspacePermission("auditor", "audit:read")).toBe(true);
    expect(hasWorkspacePermission("auditor", "firewall:write")).toBe(false);
    expect(hasWorkspacePermission("viewer", "analytics:read")).toBe(true);
    expect(hasWorkspacePermission("viewer", "triggers:write")).toBe(false);
  });

  it("restricts member gateway access when allowedGatewayIds is scoped", () => {
    expect(
      canMemberAccessGateway({ role: "operator", status: "active", allowedGatewayIds: ["gw_1"] }, "gw_1"),
    ).toBe(true);
    expect(
      canMemberAccessGateway({ role: "operator", status: "active", allowedGatewayIds: ["gw_1"] }, "gw_2"),
    ).toBe(false);
    expect(
      canMemberAccessGateway({ role: "operator", status: "suspended", allowedGatewayIds: [] }, "gw_1"),
    ).toBe(false);
  });
});
