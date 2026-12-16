import { afterAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-admin-users-"));
const databasePath = join(directory, "admin.sqlite");
process.env["SQLITE_PATH"] = databasePath;
const setup = new Database(databasePath);
setup.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL
  );
  CREATE TABLE admin_audit_events (
    id TEXT PRIMARY KEY,
    actor_uid TEXT NOT NULL,
    target_uid TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action = 'user.role_changed'),
    previous_role TEXT NOT NULL CHECK (previous_role IN ('admin', 'member')),
    new_role TEXT NOT NULL CHECK (new_role IN ('admin', 'member')),
    created_at TEXT NOT NULL
  );
  INSERT INTO users (uid, email, role, created_at) VALUES
    ('admin-1', 'admin1@example.test', 'admin', '2026-01-01'),
    ('admin-2', 'admin2@example.test', 'admin', '2026-01-02'),
    ('member-1', 'member@example.test', 'member', '2026-01-03');
`);
setup.close();

const { listAdminAuditEvents, listManagedUsers, updateManagedUserRole } = await import("./admin-users.js");
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("administrator account management", () => {
  it("lists safe account fields without password hashes", async () => {
    const rows = await listManagedUsers();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ uid: "admin-1", role: "admin" });
    expect(rows[0]).not.toHaveProperty("passwordHash");
  });

  it("allows an administrator to promote and demote another account and records both changes", async () => {
    updateManagedUserRole({ actorUid: "admin-1", targetUid: "member-1", role: "admin" });
    expect(() => updateManagedUserRole({
      actorUid: "admin-1", targetUid: "member-1", role: "member",
    })).not.toThrow();
    const events = await listAdminAuditEvents();
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actorUid: "admin-1", targetUid: "member-1", action: "user.role_changed",
        previousRole: "member", newRole: "admin",
      }),
      expect.objectContaining({
        actorUid: "admin-1", targetUid: "member-1", action: "user.role_changed",
        previousRole: "admin", newRole: "member",
      }),
    ]));
  });

  it("prevents an administrator from demoting their own account", () => {
    expect(() => updateManagedUserRole({
      actorUid: "admin-1", targetUid: "admin-1", role: "member",
    })).toThrow("cannot-demote-self");
  });

  it("never allows the final administrator to be demoted", () => {
    updateManagedUserRole({ actorUid: "admin-1", targetUid: "admin-2", role: "member" });
    expect(() => updateManagedUserRole({
      actorUid: "admin-1", targetUid: "admin-1", role: "member",
    })).toThrow("cannot-demote-self");
    expect(() => updateManagedUserRole({
      actorUid: "admin-2", targetUid: "admin-1", role: "member",
    })).toThrow("last-admin-required");
  });

  it("does not record no-op or rejected role changes", async () => {
    const before = await listAdminAuditEvents();
    updateManagedUserRole({ actorUid: "admin-1", targetUid: "admin-1", role: "admin" });
    expect(() => updateManagedUserRole({
      actorUid: "admin-1", targetUid: "admin-1", role: "member",
    })).toThrow("cannot-demote-self");
    expect(await listAdminAuditEvents()).toHaveLength(before.length);
  });

  it("rejects unknown target accounts", () => {
    expect(() => updateManagedUserRole({
      actorUid: "admin-1", targetUid: "missing", role: "admin",
    })).toThrow("user-not-found");
  });
});
