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

  it("supports Google social OAuth preset, custom OAuth providers, HTTPS URL enforcement, and verification", () => {
    const initialList = appOAuth.listAdminOAuthProviderConfigs();
    const google = initialList.find((p) => p.appId === "google");
    expect(google).toBeDefined();
    expect(google?.socialLoginSupported).toBe(true);
    expect(google?.socialRedirectUri).toMatch(/\/auth\/social\/callback$/);

    expect(() =>
      appOAuth.upsertAdminOAuthProviderConfig({
        actorUid: "admin-seed",
        appId: "custom-crm",
        providerName: "Custom CRM",
        authorizeUrl: "http://insecure.example.com/oauth/authorize",
        tokenUrl: "https://crm.example.com/oauth/token",
        clientId: "crm-client-1234",
        clientSecret: "crm-secret-5678",
      }),
    ).toThrow("oauth-url-must-be-https:authorize-url");

    expect(() =>
      appOAuth.upsertAdminOAuthProviderConfig({
        actorUid: "admin-seed",
        appId: "custom-crm",
        providerName: "Custom CRM",
        authorizeUrl: "https://127.0.0.1/oauth/authorize",
        tokenUrl: "https://crm.example.com/oauth/token",
        clientId: "crm-client-1234",
        clientSecret: "crm-secret-5678",
      }),
    ).toThrow("oauth-url-blocked:authorize-url");

    const customSaved = appOAuth.upsertAdminOAuthProviderConfig({
      actorUid: "admin-seed",
      appId: "custom-crm",
      providerName: "Custom CRM",
      authorizeUrl: "https://crm.example.com/oauth/authorize",
      tokenUrl: "https://crm.example.com/oauth/token",
      apiBaseUrl: "https://api.crm.example.com",
      clientId: "crm-client-1234",
      clientSecret: "crm-secret-5678",
      tokenAuthStyle: "basic",
      usePkce: true,
      scopesOverride: "read write",
      enabled: true,
    });

    expect(customSaved?.isDynamic).toBe(true);
    expect(customSaved?.configured).toBe(true);
    expect(customSaved?.usePkce).toBe(true);
    expect(customSaved?.tokenAuthStyle).toBe("basic");

    const verifyOk = appOAuth.verifyAdminOAuthProviderConfig("custom-crm");
    expect(verifyOk).toMatchObject({
      appId: "custom-crm",
      valid: true,
      configured: true,
      enabled: true,
      vaultDecryptOk: true,
      endpointsValid: true,
    });

    expect(appOAuth.deleteAdminOAuthProviderConfig("custom-crm")).toBe(true);
  });

  it("encrypts GitHub App Client ID, Client Secret, Private Key, and Webhook Secret, verifies decryption, and redacts table inspection", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "pkcs1", format: "pem" },
    });

    expect(() =>
      appOAuth.upsertAdminOAuthProviderConfig({
        actorUid: "admin-seed",
        appId: "github",
        authStrategy: "github-app",
        githubAppSlug: "myshell-bot",
        githubAppId: "987654",
        privateKeyPem: privateKey,
        webhookSecret: "short",
      }),
    ).toThrow("invalid-github-webhook-secret");

    const saved = appOAuth.upsertAdminOAuthProviderConfig({
      actorUid: "admin-seed",
      appId: "github",
      authStrategy: "github-app",
      githubAppSlug: "myshell-bot",
      githubAppId: "987654",
      clientId: "Iv1.testclient1234",
      clientSecret: "gh-app-client-secret-7788",
      webhookSecret: "whsec-super-strong-signing-secret-4321",
      privateKeyPem: privateKey,
      enabled: true,
    });

    expect(saved).toMatchObject({
      appId: "github",
      authStrategy: "github-app",
      configured: true,
      source: "database",
      githubAppSlug: "myshell-bot",
      githubAppId: "987654",
      clientIdMasked: "••••••••1234",
      clientSecretMasked: "••••••••7788",
      webhookSecretMasked: "••••••••4321",
    });

    expect(appOAuth.getGitHubAppWebhookSecret()).toBe("whsec-super-strong-signing-secret-4321");

    const verified = appOAuth.verifyAdminOAuthProviderConfig("github");
    expect(verified).toMatchObject({
      appId: "github",
      valid: true,
      vaultDecryptOk: true,
      webhookSecretConfigured: true,
      webhookSecretDecryptOk: true,
    });

    // Updating only enabled flag preserves existing encrypted secrets
    const updated = appOAuth.upsertAdminOAuthProviderConfig({
      actorUid: "admin-seed",
      appId: "github",
      authStrategy: "github-app",
      githubAppSlug: "myshell-bot",
      githubAppId: "987654",
      enabled: true,
    });
    expect(updated?.webhookSecretMasked).toBe("••••••••4321");
    expect(updated?.clientSecretMasked).toBe("••••••••7788");
    expect(appOAuth.getGitHubAppWebhookSecret()).toBe("whsec-super-strong-signing-secret-4321");

    // Table inspector must strip ciphertext/iv/authTag columns
    const inspected = await adminPlatform.inspectAdminTableRecords({ table: "platform_oauth_configs" });
    expect(inspected?.columns).not.toContain("clientSecretCiphertext");
    expect(inspected?.columns).not.toContain("privateKeyCiphertext");
    expect(inspected?.columns).not.toContain("webhookSecretCiphertext");
    expect(JSON.stringify(inspected?.rows)).not.toContain("whsec-super-strong-signing-secret-4321");
    expect(JSON.stringify(inspected?.rows)).not.toContain("gh-app-client-secret-7788");

    expect(appOAuth.deleteAdminOAuthProviderConfig("github")).toBe(true);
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
