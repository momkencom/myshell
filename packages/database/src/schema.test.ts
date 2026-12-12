import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { auditEvents, deviceCredentials, devicePolicies, devices, jobs, memberships, mcpClients, organizations, pairingSessions, users } from "./schema.js";

describe("MyShell PostgreSQL schema", () => {
  it("defines the core tenant and device tables", () => {
    expect([
      getTableConfig(users).name,
      getTableConfig(organizations).name,
      getTableConfig(memberships).name,
      getTableConfig(devices).name,
    ]).toEqual(["users", "organizations", "memberships", "devices"]);
  });

  it("stores only a hash for device credentials", () => {
    const columns = getTableConfig(deviceCredentials).columns.map((column) => column.name);
    expect(columns).toContain("token_hash");
    expect(columns).not.toContain("token");
  });

  it("defaults every device policy to read-only with shell disabled", () => {
    const columns = getTableConfig(devicePolicies).columns;
    expect(columns.find((column) => column.name === "mode")?.default).toBe("read-only");
    expect(columns.find((column) => column.name === "shell_enabled")?.default).toBe(false);
  });

  it("has expiry and one-time consumption fields on pairing sessions", () => {
    const columns = getTableConfig(pairingSessions).columns.map((column) => column.name);
    expect(columns).toContain("expires_at");
    expect(columns).toContain("consumed_at");
    expect(columns).toContain("failed_attempts");
  });

  it("records jobs and immutable audit metadata", () => {
    expect(getTableConfig(jobs).name).toBe("jobs");
    expect(getTableConfig(auditEvents).name).toBe("audit_events");
    expect(getTableConfig(mcpClients).name).toBe("mcp_clients");
  });
});
