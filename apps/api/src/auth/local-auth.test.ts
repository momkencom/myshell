import { afterAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-auth-test-"));
const databasePath = join(directory, "auth.sqlite");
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
  CREATE TABLE auth_sessions (
    id TEXT PRIMARY KEY,
    user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE auth_password_resets (
    id TEXT PRIMARY KEY,
    user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );
`);
setup.close();

const {
  registerLocalUser,
  createInitialAdmin,
  getInitialSetupStatus,
  loginLocalUser,
  resolveLocalSession,
  revokeLocalSession,
  changeLocalPassword,
  requestPasswordReset,
  completePasswordReset,
  resetPasswordAuthenticated,
} = await import("./local-auth.js");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("local SQLite authentication", () => {
  it("keeps first-admin setup available when legacy member accounts exist", async () => {
    const legacyDb = new Database(databasePath);
    legacyDb.prepare(
      "INSERT INTO users (uid, email, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("legacy-user", "legacy@example.com", "Legacy User", null, "member", new Date().toISOString());

    expect(await getInitialSetupStatus()).toEqual({ needsSetup: true });
    await expect(registerLocalUser({
      email: "premature@example.com",
      password: "valid-password-123",
    })).rejects.toThrow("setup-required");
    legacyDb.prepare("DELETE FROM users WHERE uid = ?").run("legacy-user");
    legacyDb.close();
  });

  it("blocks public signup until the administrator setup is completed", async () => {
    await expect(registerLocalUser({ email: "early@example.com", password: "valid-password-123" }))
      .rejects.toThrow("setup-required");
  });

  it("creates exactly one initial administrator before regular registration is enabled", async () => {
    expect(await getInitialSetupStatus()).toEqual({ needsSetup: true });
    const admin = await createInitialAdmin({
      email: "owner@example.com",
      password: "initial-admin-password-123",
      displayName: "Workspace Owner",
    });
    expect(admin.user.isAdmin).toBe(true);
    expect(await resolveLocalSession(admin.sessionToken)).toMatchObject({ isAdmin: true });
    expect(await getInitialSetupStatus()).toEqual({ needsSetup: false });
    await expect(createInitialAdmin({
      email: "second-owner@example.com",
      password: "another-admin-password-123",
    })).rejects.toThrow("setup-already-completed");
  });

  it("registers a user with normalized email and a resolvable opaque session", async () => {
    const result = await registerLocalUser({
      email: "  Test.User@Example.com ",
      password: "correct-horse-battery-staple",
      displayName: "Test User",
    });

    expect(result.user.email).toBe("test.user@example.com");
    expect(result.user.isAdmin).toBe(false);
    expect(result.sessionToken).toHaveLength(43);
    expect(await resolveLocalSession(result.sessionToken)).toMatchObject({
      uid: result.user.uid,
      email: "test.user@example.com",
      displayName: "Test User",
    });
  });

  it("authenticates the password and creates a separate session", async () => {
    const first = await registerLocalUser({
      email: "login@example.com",
      password: "another-correct-password",
    });
    const second = await loginLocalUser("LOGIN@example.com", "another-correct-password");

    expect(second.user.uid).toBe(first.user.uid);
    expect(second.sessionToken).not.toBe(first.sessionToken);
    expect(await resolveLocalSession(second.sessionToken)).not.toBeNull();
  });

  it("rejects duplicate email registration and invalid credentials", async () => {
    await registerLocalUser({
      email: "duplicate@example.com",
      password: "valid-password-123",
    });

    await expect(registerLocalUser({
      email: "DUPLICATE@example.com",
      password: "valid-password-123",
    })).rejects.toThrow("email-already-registered");

    await expect(loginLocalUser("duplicate@example.com", "incorrect-password"))
      .rejects.toThrow("invalid-credentials");
  });

  it("changes password and revokes every previous session", async () => {
    const first = await registerLocalUser({
      email: "password-change@example.com",
      password: "original-password-123",
    });
    const second = await loginLocalUser("password-change@example.com", "original-password-123");

    const changed = await changeLocalPassword({
      userUid: first.user.uid,
      currentPassword: "original-password-123",
      newPassword: "replacement-password-456",
    });

    expect(await resolveLocalSession(first.sessionToken)).toBeNull();
    expect(await resolveLocalSession(second.sessionToken)).toBeNull();
    expect(await resolveLocalSession(changed.sessionToken)).toMatchObject({ uid: first.user.uid });
    await expect(loginLocalUser("password-change@example.com", "original-password-123"))
      .rejects.toThrow("invalid-credentials");
    await expect(loginLocalUser("password-change@example.com", "replacement-password-456"))
      .resolves.toMatchObject({ user: { uid: first.user.uid } });
  });

  it("rejects password changes with an incorrect current password", async () => {
    const user = await registerLocalUser({
      email: "password-denied@example.com",
      password: "original-password-123",
    });
    await expect(changeLocalPassword({
      userUid: user.user.uid,
      currentPassword: "incorrect-password",
      newPassword: "replacement-password-456",
    })).rejects.toThrow("invalid-current-password");
    expect(await resolveLocalSession(user.sessionToken)).not.toBeNull();
  });

  it("revokes a session and rejects malformed or unknown tokens", async () => {
    const result = await registerLocalUser({
      email: "revoke@example.com",
      password: "valid-password-456",
    });

    revokeLocalSession(result.sessionToken);

    expect(await resolveLocalSession(result.sessionToken)).toBeNull();
    expect(await resolveLocalSession("")).toBeNull();
    expect(await resolveLocalSession("x".repeat(257))).toBeNull();
  });

  it("enforces email and password validation", async () => {
    await expect(registerLocalUser({
      email: "not-an-email",
      password: "valid-password-789",
    })).rejects.toThrow("invalid-email");

    await expect(registerLocalUser({
      email: "short@example.com",
      password: "short",
    })).rejects.toThrow("weak-password");
  });

  describe("password reset flows", () => {
    it("requests and completes a password reset with 6-digit code", async () => {
      const registered = await registerLocalUser({
        email: "reset-flow@example.com",
        password: "original-pass-123",
      });

      // Existing session should be active
      expect(await resolveLocalSession(registered.sessionToken)).not.toBeNull();

      // Request reset
      const reqRes = await requestPasswordReset("reset-flow@example.com");
      expect(reqRes.ok).toBe(true);
      expect(reqRes.code).toBeDefined();
      expect(reqRes.code).toMatch(/^\d{6}$/);

      // Complete reset with valid code and new password
      const completeRes = await completePasswordReset({
        email: "reset-flow@example.com",
        code: reqRes.code!,
        newPassword: "brand-new-password-456",
      });

      expect(completeRes.user.email).toBe("reset-flow@example.com");
      expect(completeRes.sessionToken).toBeDefined();

      // Old session must be revoked
      expect(await resolveLocalSession(registered.sessionToken)).toBeNull();

      // New session must be valid
      expect(await resolveLocalSession(completeRes.sessionToken)).toMatchObject({
        email: "reset-flow@example.com",
      });

      // Login with new password should succeed
      await expect(loginLocalUser("reset-flow@example.com", "brand-new-password-456"))
        .resolves.toMatchObject({ user: { email: "reset-flow@example.com" } });

      // Old password should fail
      await expect(loginLocalUser("reset-flow@example.com", "original-pass-123"))
        .rejects.toThrow("invalid-credentials");
    });

    it("rejects invalid or expired reset code and enforces attempt limit", async () => {
      await registerLocalUser({
        email: "invalid-code@example.com",
        password: "original-pass-123",
      });

      const reqRes = await requestPasswordReset("invalid-code@example.com");
      expect(reqRes.code).toBeDefined();

      // Attempt with wrong code
      await expect(completePasswordReset({
        email: "invalid-code@example.com",
        code: "000000",
        newPassword: "brand-new-password-456",
      })).rejects.toThrow("invalid-reset-code");

      // Exhaust remaining attempts (up to 5 attempts)
      for (let i = 0; i < 4; i++) {
        await expect(completePasswordReset({
          email: "invalid-code@example.com",
          code: "000000",
          newPassword: "brand-new-password-456",
        })).rejects.toThrow();
      }

      // 6th attempt should fail with too-many-reset-attempts
      await expect(completePasswordReset({
        email: "invalid-code@example.com",
        code: reqRes.code!,
        newPassword: "brand-new-password-456",
      })).rejects.toThrow("too-many-reset-attempts");
    });

    it("resets password for an authenticated user directly", async () => {
      const user = await registerLocalUser({
        email: "direct-reset@example.com",
        password: "original-pass-123",
      });

      const resetRes = await resetPasswordAuthenticated({
        userUid: user.user.uid,
        newPassword: "direct-new-pass-789",
      });

      expect(resetRes.sessionToken).toBeDefined();
      expect(await resolveLocalSession(resetRes.sessionToken)).toMatchObject({
        email: "direct-reset@example.com",
      });

      // Previous session must be revoked
      expect(await resolveLocalSession(user.sessionToken)).toBeNull();

      // Can login with new password
      await expect(loginLocalUser("direct-reset@example.com", "direct-new-pass-789"))
        .resolves.toMatchObject({ user: { email: "direct-reset@example.com" } });
    });
  });
});
