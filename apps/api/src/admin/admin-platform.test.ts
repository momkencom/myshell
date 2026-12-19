import { afterAll, describe, expect, it } from "vitest";
import fs, { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-admin-platform-"));
const databasePath = join(directory, "platform.sqlite");
process.env["SQLITE_PATH"] = databasePath;
delete process.env["MYSHELL_VAULT_KEY"];

const dbPkg = await import("@myshell/database");
const adminUsers = await import("./admin-users.js");
const adminPlatform = await import("./admin-platform.service.js");
const appOAuth = await import("../services/app-oauth.js");

afterAll(() => {
  delete process.env["MYSHELL_VAULT_KEY"];
  rmSync(directory, { recursive: true, force: true });
});

describe("super admin platform controls", () => {
  it("auto-generates and reloads a persistent local vault key when unset", () => {
    const first = dbPkg.bootstrapPersistentVaultKey(databasePath);
    expect(first).toBe("local-file");
    expect(dbPkg.getVaultKeySource()).toBe("local-file");
    const keyFile = join(directory, ".myshell-vault.key");
    expect(fs.existsSync(keyFile)).toBe(true);
    const saved = fs.readFileSync(keyFile, "utf8").trim();
    expect(saved.length).toBeGreaterThanOrEqual(32);

    process.env["MYSHELL_VAULT_KEY"] = "";
    const second = dbPkg.bootstrapPersistentVaultKey(databasePath);
    expect(second).toBe("local-file");
    expect(process.env["MYSHELL_VAULT_KEY"]).toBe(saved);
  });

  it("encrypts OAuth credentials in SQLite, prioritizes them over env, and honors disabled flag", () => {
    process.env["GITHUB_CLIENT_ID"] = "env-gh-id";
    process.env["GITHUB_CLIENT_SECRET"] = "env-gh-secret-0000";

    const saved = appOAuth.upsertAdminOAuthProviderConfig({
      actorUid: "admin-seed",
      appId: "github",
      clientId: "db-github-client-id-1234",
      clientSecret: "db-github-super-secret-value-9999",
      scopesOverride: "repo read:user user:email",
      enabled: true,
    });

    expect(saved).not.toBeNull();
    expect(saved?.source).toBe("database");
    expect(saved?.configured).toBe(true);
    expect(saved?.clientSecretMasked).toBe("••••••••9999");

    const row = dbPkg.db
      .select()
      .from(dbPkg.platformOAuthConfigs)
      .all()
      .find((r) => r.appId === "github");
    expect(row).toBeDefined();
    expect(row?.clientSecretCiphertext).not.toContain("db-github-super-secret-value-9999");

    const resolved = appOAuth.getOAuthProviderCredentials(appOAuth.APP_OAUTH_PROVIDERS["github"]!);
    expect(resolved).toMatchObject({
      clientId: "db-github-client-id-1234",
      clientSecret: "db-github-super-secret-value-9999",
      source: "database",
      scopesOverride: ["repo", "read:user", "user:email"],
    });

    appOAuth.upsertAdminOAuthProviderConfig({
      actorUid: "admin-seed",
      appId: "github",
      enabled: false,
    });
    expect(appOAuth.getOAuthProviderCredentials(appOAuth.APP_OAUTH_PROVIDERS["github"]!)).toBeNull();

    expect(appOAuth.deleteAdminOAuthProviderConfig("github")).toBe(true);
    delete process.env["GITHUB_CLIENT_ID"];
    delete process.env["GITHUB_CLIENT_SECRET"];
  });

  it("manages user creation, password resets with session invalidation, and safe account deletion", async () => {
    const primaryAdmin = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "root-admin@example.test",
      password: "AdminPassword!2026",
      displayName: "Root Admin",
      role: "admin",
    });

    const operator = await adminUsers.createManagedUser({
      actorUid: primaryAdmin.uid,
      email: "operator@example.test",
      password: "OperatorPass!2026",
      displayName: "Operator",
      role: "member",
    });

    dbPkg.db
      .insert(dbPkg.authSessions)
      .values({
        id: "sess-op-1",
        tokenHash: "hash-should-never-leak",
        userUid: operator.uid,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        createdAt: new Date().toISOString(),
      })
      .run();

    const reset = await adminUsers.resetManagedUserPassword({
      actorUid: primaryAdmin.uid,
      targetUid: operator.uid,
      newPassword: "NewOperatorPass!2026",
    });
    expect(reset.revokedSessions).toBe(1);

    expect(() =>
      adminUsers.deleteManagedUser({ actorUid: primaryAdmin.uid, targetUid: primaryAdmin.uid }),
    ).toThrow("cannot-delete-self");

    expect(() =>
      adminUsers.deleteManagedUser({ actorUid: operator.uid, targetUid: primaryAdmin.uid }),
    ).toThrow("last-admin-required");

    const deleted = adminUsers.deleteManagedUser({
      actorUid: primaryAdmin.uid,
      targetUid: operator.uid,
    });
    expect(deleted.email).toBe("operator@example.test");
  });

  it("redacts sensitive columns in table inspection and creates/verifies confined SQLite backups", async () => {
    const inspector = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "inspector@example.test",
      password: "InspectorPass!2026",
      role: "member",
    });

    dbPkg.db
      .insert(dbPkg.envVariables)
      .values({
        id: "env-secret-1",
        userUid: inspector.uid,
        key: "PROD_API_TOKEN",
        value: "plain-secret-should-be-masked",
        isSecret: true,
        scope: "global",
        syncDirection: "push",
        syncStatus: "synced",
        updatedAt: new Date().toISOString(),
      })
      .run();

    const usersInspect = await adminPlatform.inspectAdminTableRecords({ table: "users" });
    expect(usersInspect).not.toBeNull();
    expect(usersInspect?.columns).not.toContain("passwordHash");
    expect(JSON.stringify(usersInspect?.rows)).not.toContain("scrypt");

    const envInspect = await adminPlatform.inspectAdminTableRecords({ table: "env_variables" });
    expect(envInspect?.rows[0]?.["value"]).toBe("••••••••");

    expect(await adminPlatform.inspectAdminTableRecords({ table: "sqlite_master" })).toBeNull();

    const backup = await adminPlatform.createAdminSqliteBackup(inspector.uid);
    expect(backup.integrityOk).toBe(true);
    expect(backup.sizeBytes).toBeGreaterThan(0);

    const listed = adminPlatform.listAdminSqliteBackups();
    expect(listed.some((b) => b.filename === backup.filename)).toBe(true);

    expect(adminPlatform.getAdminBackupDownloadPath("../secret.sqlite")).toBeNull();
    expect(adminPlatform.getAdminBackupDownloadPath(backup.filename)).not.toBeNull();

    expect(adminPlatform.deleteAdminSqliteBackup(backup.filename)).toBe(true);
  });
});
