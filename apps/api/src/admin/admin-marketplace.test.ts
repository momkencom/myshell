import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-admin-marketplace-"));
const databasePath = join(directory, "marketplace.sqlite");
process.env["SQLITE_PATH"] = databasePath;

const dbPkg = await import("@myshell/database");
const adminUsers = await import("./admin-users.js");
const adminMarketplace = await import("./admin-marketplace.service.js");
const adminPlatform = await import("./admin-platform.service.js");
const { SkillsMarketplaceService } = await import("../marketplace/skills-marketplace.service.js");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("super admin marketplace management", () => {
  it("enforces HTTPS and SSRF validation, slug uniqueness, and atomic tool definitions CRUD", async () => {
    const admin = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "mkt-admin@example.test",
      password: "AdminPassword!2026",
      role: "admin",
    });

    expect(() =>
      adminMarketplace.createAdminMarketplaceItem({
        actorUid: admin.uid,
        name: "Insecure Remote MCP",
        description: "Must be rejected because of HTTP",
        installMode: "remote-mcp",
        recommendedTransport: "streamable-http",
        baseUrl: "http://mcp.example.com/sse",
      }),
    ).toThrow("marketplace-url-must-be-https:base-url");

    expect(() =>
      adminMarketplace.createAdminMarketplaceItem({
        actorUid: admin.uid,
        name: "Loopback SSRF MCP",
        description: "Must be rejected because of loopback host",
        installMode: "remote-mcp",
        recommendedTransport: "streamable-http",
        baseUrl: "https://127.0.0.1/mcp",
      }),
    ).toThrow("marketplace-url-blocked:base-url");

    const created = adminMarketplace.createAdminMarketplaceItem({
      actorUid: admin.uid,
      name: "Supabase Edge MCP",
      slug: "Supabase Edge MCP!!",
      publisher: "Supabase Inc",
      category: "database",
      description: "Query Postgres schemas and inspect edge functions over MCP.",
      itemType: "mcp-server",
      installMode: "remote-mcp",
      recommendedTransport: "streamable-http",
      authType: "bearer_token",
      baseUrl: "https://mcp.supabase.com/v1",
      docsUrl: "https://supabase.com/docs/guides/mcp",
      isPublished: true,
      featured: true,
      tools: [
        {
          actionKey: "list_tables",
          name: "list_tables",
          description: "List public schema tables",
          method: "POST",
          path: "/mcp/tools/list_tables",
          riskLevel: "read",
        },
      ],
    });

    expect(created.slug).toBe("supabase-edge-mcp");
    expect(created.tools).toHaveLength(1);
    expect(created.isPublished).toBe(true);
    expect(created.featured).toBe(true);

    expect(() =>
      adminMarketplace.createAdminMarketplaceItem({
        actorUid: admin.uid,
        slug: "supabase-edge-mcp",
        name: "Duplicate Slug",
        description: "Should fail uniqueness",
        installMode: "local-mcp",
      }),
    ).toThrow("marketplace-slug-already-exists");

    const addedTool = adminMarketplace.addAdminMarketplaceTool(created.id, admin.uid, {
      actionKey: "execute_sql",
      name: "execute_sql",
      description: "Run read-only analytical query",
      method: "POST",
      path: "/mcp/tools/execute_sql",
      riskLevel: "write",
    });
    expect(addedTool?.name).toBe("execute_sql");

    const toggled = adminMarketplace.updateAdminMarketplaceItemStatus(created.id, {
      actorUid: admin.uid,
      isPublished: false,
      featured: false,
    });
    expect(toggled?.isPublished).toBe(false);
    expect(toggled?.featured).toBe(false);
    expect(toggled?.tools).toHaveLength(2);

    const updated = adminMarketplace.updateAdminMarketplaceItem(created.id, {
      actorUid: admin.uid,
      name: "Supabase Cloud MCP",
      isPublished: true,
      tools: [
        {
          actionKey: "list_tables",
          name: "list_tables",
          description: "List public schema tables",
          method: "GET",
          path: "/mcp/tools/list_tables",
          riskLevel: "read",
        },
      ],
    });
    expect(updated?.name).toBe("Supabase Cloud MCP");
    expect(updated?.tools).toHaveLength(1);

    expect(adminMarketplace.deleteAdminMarketplaceItem(created.id, admin.uid)).toBe(true);
    expect(adminMarketplace.getAdminMarketplaceItemById(created.id)).toBeNull();
  });

  it("seeds built-in official MCP presets and reflects DB edits/unpublish in SkillsMarketplaceService", () => {
    const seedResult = adminMarketplace.seedBuiltinOfficialMcpServers("bootstrap");
    expect(seedResult.created).toBeGreaterThanOrEqual(5);

    const catalog = adminMarketplace.listAdminMarketplaceCatalog();
    const githubMcp = catalog.find((item) => item.slug === "mcp-github");
    expect(githubMcp).toBeDefined();
    expect(githubMcp?.isBuiltinPreset).toBe(true);

    adminMarketplace.updateAdminMarketplaceItem(githubMcp!.id, {
      actorUid: "bootstrap",
      name: "GitHub Enterprise Official MCP",
    });

    const skillsService = new SkillsMarketplaceService({} as never);
    const preview1 = skillsService.getOfficialMcpServersPreview();
    expect(preview1.find((s) => s.id === "mcp-github")?.name).toBe("GitHub Enterprise Official MCP");

    adminMarketplace.updateAdminMarketplaceItemStatus(githubMcp!.id, {
      actorUid: "bootstrap",
      isPublished: false,
    });

    const preview2 = skillsService.getOfficialMcpServersPreview();
    expect(preview2.some((s) => s.id === "mcp-github")).toBe(false);

    // Clear cache API check
    const clearResult = skillsService.clearCaches();
    expect(clearResult.clearedAt).toBeTruthy();
    expect(clearResult.status.catalogEntries).toBe(0);
  });

  it("manages tenant installations while strictly redacting auth and env secrets", async () => {
    const member = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "tenant-user@example.test",
      password: "MemberPassword!2026",
      role: "member",
    });

    const nowIso = new Date().toISOString();
    dbPkg.db
      .insert(dbPkg.devices)
      .values({
        id: "dev-mkt-1",
        userUid: member.uid,
        name: "Prod Workstation",
        hostname: "prod-ws.local",
        platform: "linux",
        status: "online",
        agentVersion: "1.0.0",
        region: "eu-west",
        lastHeartbeatAt: nowIso,
        enrolledAt: nowIso,
        policyMode: "restricted",
        shellEnabled: true,
        allowedPaths: ["/srv"],
        blockedCommands: [],
        requireApprovalFor: ["destructive"],
      })
      .run();

    dbPkg.db
      .insert(dbPkg.appInstallations)
      .values({
        id: "inst-secret-1",
        userUid: member.uid,
        appId: "mcp-postgres",
        deviceId: "dev-mkt-1",
        installMode: "local-mcp",
        enabled: true,
        status: "installed",
        exposeViaMcp: true,
        defaultRisk: "write",
        authMode: "bearer",
        authSecretsJson: JSON.stringify({ token: "super-secret-bearer-token-9999" }),
        envConfigJson: JSON.stringify({ PGHOST: "db.internal" }),
        envSecretsJson: JSON.stringify({ PGPASSWORD: "pg-secret-password-8888" }),
        installedAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const installations = adminMarketplace.listAdminMarketplaceInstallations();
    expect(installations).toHaveLength(1);
    expect(installations[0]).toMatchObject({
      id: "inst-secret-1",
      ownerEmail: "tenant-user@example.test",
      deviceName: "Prod Workstation",
      hasAuthSecrets: true,
      hasEnvSecrets: true,
      envKeysCount: 1,
    });
    const serialized = JSON.stringify(installations);
    expect(serialized).not.toContain("super-secret-bearer-token-9999");
    expect(serialized).not.toContain("pg-secret-password-8888");

    // Table inspector redaction check
    const inspected = await adminPlatform.inspectAdminTableRecords({ table: "app_installations" });
    expect(inspected?.columns).not.toContain("authSecretsJson");
    expect(inspected?.columns).not.toContain("envSecretsJson");
    expect(JSON.stringify(inspected?.rows)).not.toContain("super-secret-bearer-token-9999");

    const updated = adminMarketplace.updateAdminMarketplaceInstallation("inst-secret-1", {
      actorUid: "bootstrap",
      enabled: false,
      exposeViaMcp: false,
      defaultRisk: "read",
    });
    expect(updated).toMatchObject({
      enabled: false,
      exposeViaMcp: false,
      defaultRisk: "read",
      status: "disabled",
    });

    expect(adminMarketplace.deleteAdminMarketplaceInstallation("inst-secret-1", "bootstrap")).toBe(
      true,
    );
  });
});
