import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";

const directory = mkdtempSync(join(tmpdir(), "myshell-marketplace-test-"));
const databasePath = join(directory, "marketplace-test.sqlite");
process.env["SQLITE_PATH"] = databasePath;

const databasePkg = await import("@myshell/database");
const { db, marketplaceAppCatalog, marketplaceAppToolDefinitions, bootstrapPersistentVaultKey, sqliteDatabase } = databasePkg;
bootstrapPersistentVaultKey(databasePath);

const { ensureOfficialMarketplaceCatalogSeeded } = await import("./services/marketplace-seed.js");
const { APP_MARKETPLACE } = await import("./services/apps-marketplace.catalog.js");
const {
  collectMcpToolsPages,
  deletePrivateCustomApp,
  discoverAdminMarketplaceMcpTools,
  getUnifiedAppActions,
  getUnifiedAppManifest,
  getUnifiedMarketplaceApps,
  listPrivateCustomApps,
  probeMarketplaceAppEndpoint,
  upsertPrivateCustomApp,
} = await import("./services/dynamic-marketplace.js");
const { MyShellStore } = await import("./store/myshell.store.js");

afterAll(() => {
  sqliteDatabase.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("Dynamic Marketplace & Per-User Private Custom Apps", () => {
  it("seeds all official catalog apps into SQLite idempotently and enforces DB-only visibility", () => {
    const first = ensureOfficialMarketplaceCatalogSeeded(false);
    expect(first.seeded).toBe(true);
    expect(first.appsAdded).toBe(APP_MARKETPLACE.length);
    expect(first.toolsAdded).toBeGreaterThan(0);

    const second = ensureOfficialMarketplaceCatalogSeeded(false);
    expect(second).toEqual({ seeded: false, appsAdded: 0, toolsAdded: 0 });

    const published = getUnifiedMarketplaceApps();
    expect(published).toHaveLength(APP_MARKETPLACE.length);
    const github = published.find((a) => a.id === "github");
    expect(github).toBeDefined();
    expect(github?.toolsCount ?? 0).toBeGreaterThan(0);

    // Unpublishing in SQLite hides the app completely — no static catalog fallback
    db.update(marketplaceAppCatalog)
      .set({ isPublished: false })
      .where(eq(marketplaceAppCatalog.slug, "sentry"))
      .run();
    expect(getUnifiedMarketplaceApps().some((a) => a.id === "sentry")).toBe(false);
    expect(getUnifiedAppManifest("sentry")).toBeUndefined();

    // Restore for subsequent checks
    db.update(marketplaceAppCatalog)
      .set({ isPublished: true })
      .where(eq(marketplaceAppCatalog.slug, "sentry"))
      .run();
  });

  describe("MCP tools/list pagination", () => {
    it("collects tools across pages and forwards each cursor with a unique request id", async () => {
      const calls: Array<{ cursor: string | undefined; id: number }> = [];
      const result = await collectMcpToolsPages(async (cursor, id) => {
        calls.push({ cursor, id });
        return id === 2
          ? { jsonrpc: "2.0", id, result: { tools: [{ name: "first" }], nextCursor: "page-2" } }
          : { jsonrpc: "2.0", id, result: { tools: [{ name: "second" }] } };
      });

      expect(result).toEqual({ ok: true, tools: [{ name: "first" }, { name: "second" }] });
      expect(calls).toEqual([{ cursor: undefined, id: 2 }, { cursor: "page-2", id: 3 }]);
    });

    it("rejects a repeated cursor without requesting the repeated page", async () => {
      const cursors: Array<string | undefined> = [];
      const result = await collectMcpToolsPages(async (cursor, id) => {
        cursors.push(cursor);
        return { jsonrpc: "2.0", id, result: { tools: [{ name: `tool-${id}` }], nextCursor: "repeat" } };
      });

      expect(result).toEqual({ ok: false, error: "mcp-tools-list-invalid-cursor" });
      expect(cursors).toEqual([undefined, "repeat"]);
    });

    it("rejects malformed cursors and mismatched JSON-RPC response ids", async () => {
      const malformed = await collectMcpToolsPages(async (_cursor, id) => ({
        jsonrpc: "2.0", id, result: { tools: [], nextCursor: 42 },
      }));
      const mismatched = await collectMcpToolsPages(async (_cursor, id) => ({
        jsonrpc: "2.0", id: id + 1, result: { tools: [] },
      }));

      expect(malformed).toEqual({ ok: false, error: "mcp-tools-list-invalid-cursor" });
      expect(mismatched).toEqual({ ok: false, error: "mcp-tools-list-failed" });
    });

    it("rejects pages that would exceed the 50-tool limit", async () => {
      const result = await collectMcpToolsPages(async (_cursor, id) => ({
        jsonrpc: "2.0",
        id,
        result: { tools: Array.from({ length: 51 }, (_, index) => ({ name: `tool-${index}` })) },
      }));

      expect(result).toEqual({ ok: false, error: "mcp-tools-list-tool-limit-exceeded" });
    });

    it("stops after ten pages even when the server keeps returning cursors", async () => {
      let requests = 0;
      const result = await collectMcpToolsPages(async (_cursor, id) => {
        requests++;
        return { jsonrpc: "2.0", id, result: { tools: [{ name: `tool-${id}` }], nextCursor: `cursor-${id}` } };
      });

      expect(result).toEqual({ ok: false, error: "mcp-tools-list-pagination-limit-exceeded" });
      expect(requests).toBe(10);
    });
  });

  it("preserves the last discovered MCP tools when a refresh is rejected before network access", async () => {
    const app = db.select().from(marketplaceAppCatalog).where(eq(marketplaceAppCatalog.slug, "generic-mcp")).get();
    expect(app).toBeDefined();
    if (!app) return;

    const previousBaseUrl = app.baseUrl;
    const previousAuthType = app.authType;
    const previousTools = db.select().from(marketplaceAppToolDefinitions)
      .where(eq(marketplaceAppToolDefinitions.appId, app.id)).all();
    expect(previousTools.length).toBeGreaterThan(0);

    db.update(marketplaceAppCatalog)
      .set({ baseUrl: "http://127.0.0.1:43127/mcp", authType: "none" })
      .where(eq(marketplaceAppCatalog.id, app.id))
      .run();

    try {
      const result = await discoverAdminMarketplaceMcpTools(app.id);
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/private|localhost|address|url/i);

      const toolsAfterFailure = db.select().from(marketplaceAppToolDefinitions)
        .where(eq(marketplaceAppToolDefinitions.appId, app.id)).all();
      expect(toolsAfterFailure.map((tool) => tool.id)).toEqual(previousTools.map((tool) => tool.id));
      expect(toolsAfterFailure.map((tool) => tool.name)).toEqual(previousTools.map((tool) => tool.name));
    } finally {
      db.update(marketplaceAppCatalog)
        .set({ baseUrl: previousBaseUrl, authType: previousAuthType })
        .where(eq(marketplaceAppCatalog.id, app.id))
        .run();
    }
  });

  it("enforces strict ownerUid isolation for Private Custom Apps", async () => {
    // Seed users so FK constraints (owner_uid -> users.uid) are satisfied
    const repo = new databasePkg.MyShellSqliteRepository();
    await repo.ensureUserWorkspace("user-alpha", "alpha@example.com", "Alpha");
    await repo.ensureUserWorkspace("user-beta", "beta@example.com", "Beta");

    expect(() =>
      upsertPrivateCustomApp({
        ownerUid: "user-alpha",
        slug: "github",
        name: "Colliding GitHub",
        baseUrl: "https://example.com/api",
      }),
    ).toThrow("app-slug-conflicts-with-marketplace");

    const created = upsertPrivateCustomApp({
      ownerUid: "user-alpha",
      slug: "alpha-internal-crm",
      name: "Alpha CRM",
      category: "custom",
      description: "Private internal CRM",
      baseUrl: "https://crm.example.com/api",
      authType: "bearer_token",
      token: "secret-alpha-token-1234",
      mcpEnabled: true,
      allowedRisks: ["read", "write"],
      requireApprovalFor: ["write"],
      tools: [
        {
          name: "list_deals",
          description: "List CRM deals",
          method: "GET",
          path: "/deals/{stage}",
          riskLevel: "read",
          parametersSchemaJson: {
            type: "object",
            properties: {
              stage: { type: "string", description: "Pipeline stage" },
            },
            required: ["stage"],
          },
        },
      ],
    });

    expect(created.slug).toBe("alpha-internal-crm");
    expect(created.tools).toHaveLength(1);
    expect(created.account?.hasToken).toBe(true);
    expect(created.account?.allowedRisks).toEqual(["read", "write"]);

    // Never appears in global marketplace
    expect(getUnifiedMarketplaceApps().some((a) => a.id === "alpha-internal-crm")).toBe(false);

    // Owner sees it and resolves manifest + tools
    expect(listPrivateCustomApps("user-alpha")).toHaveLength(1);
    expect(getUnifiedAppManifest("alpha-internal-crm", "user-alpha")?.isPrivate).toBe(true);
    expect(getUnifiedAppActions("alpha-internal-crm", "user-alpha")).toHaveLength(1);

    // Another user cannot list, resolve, probe, update, or delete Alpha's private app
    expect(listPrivateCustomApps("user-beta")).toHaveLength(0);
    expect(getUnifiedAppManifest("alpha-internal-crm", "user-beta")).toBeUndefined();
    expect(getUnifiedAppActions("alpha-internal-crm", "user-beta")).toEqual([]);
    await expect(probeMarketplaceAppEndpoint(created.id, "user-beta")).resolves.toBeNull();
    expect(deletePrivateCustomApp("user-beta", created.id)).toBe(false);

    // Owner can delete cleanly
    expect(deletePrivateCustomApp("user-alpha", created.id)).toBe(true);
    expect(listPrivateCustomApps("user-alpha")).toHaveLength(0);
  });

  it("returns explicit live-tunnel-required errors instead of simulated offline outputs", async () => {
    const store = new MyShellStore();
    const repo = new databasePkg.MyShellSqliteRepository();
    await store.ensureUserWorkspace("user-offline", "offline@example.com", "Offline User");
    const now = new Date().toISOString();
    await repo.insertDevice("user-offline", {
      id: "dev-offline-test",
      name: "Offline Box",
      hostname: "offline-box.local",
      platform: "linux",
      status: "offline",
      agentVersion: "0.3.0",
      region: "local",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: ["/etc"],
        blockedCommands: [],
        requireApprovalFor: ["write", "destructive", "privileged"],
      },
    });

    await repo.recordAgentHeartbeatById("dev-offline-test", now);

    await store.upsertEnvVariable("user-offline", {
      key: "API_SECRET",
      value: "topsecret-value",
      isSecret: true,
      scope: "device",
      targetId: "dev-offline-test",
      syncDirection: "push-only",
    });
    const envSync = await store.syncEnvWithDevice("user-offline", "dev-offline-test", "push");
    expect(envSync.ok).toBe(false);
    expect(envSync.error).toBe("live-tunnel-required");
    expect(envSync.variables[0]?.syncStatus).toBe("pending-push");

    const vars = await store.listEnvVariables("user-offline");
    expect(vars[0]?.syncStatus).not.toBe("synced");
  });
});
