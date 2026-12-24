import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db, readOnlyDatabases, users } from "@myshell/database";
import {
  WORKSPACE_SQLITE_CONNECTION_ID,
  inspectDatabaseTableSchema,
  inspectDatabaseTables,
  runReadOnlyDatabaseQuery,
  sanitizeDatabaseError,
  testDatabaseConnection,
  type SecretResolverStore,
} from "./read-only-db.js";

describe("read-only database inspection engine", () => {
  let tmpDir: string | undefined;
  let testUid: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-ro-db-test-"));
  });

  afterEach(async () => {
    if (testUid) {
      await db.delete(users).where(eq(users.uid, testUid));
      testUid = undefined;
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  it("tests the built-in SQLite connection, filters sensitive tables, and inspects indexes and foreign keys", async () => {
    const store: SecretResolverStore = {};
    const testResult = await testDatabaseConnection({
      store,
      uid: "non-existent-user",
      connectionId: WORKSPACE_SQLITE_CONNECTION_ID,
    });
    expect(testResult.ok).toBe(true);
    if (!testResult.ok) return;
    expect(testResult.engine).toBe("sqlite");
    expect(testResult.readOnlyVerified).toBe(true);
    expect(testResult.version).toContain("SQLite");

    const tablesResult = await inspectDatabaseTables({
      store,
      uid: "non-existent-user",
      connectionId: WORKSPACE_SQLITE_CONNECTION_ID,
    });
    expect(tablesResult.ok).toBe(true);
    if (!tablesResult.ok) return;
    expect(tablesResult.activeSchema).toBe("main");
    expect(tablesResult.tables.some((t) => t.name === "devices")).toBe(true);
    expect(tablesResult.tables.some((t) => t.name === "users")).toBe(false);
    expect(tablesResult.tables.some((t) => t.name === "vault_secrets")).toBe(false);

    const schemaResult = await inspectDatabaseTableSchema({
      store,
      uid: "non-existent-user",
      connectionId: WORKSPACE_SQLITE_CONNECTION_ID,
      table: "devices",
    });
    expect(schemaResult.ok).toBe(true);
    if (!schemaResult.ok) return;
    expect(schemaResult.columns.some((c) => c.name === "id" && c.primaryKey)).toBe(true);
    expect(schemaResult.foreignKeys.some((fk) => fk.referencedTable === "users")).toBe(true);
    expect(schemaResult.ddl).toContain("CREATE TABLE");
  });

  it("inspects external SQLite tables, views, indexes, foreign keys, and redacts sensitive columns", async () => {
    const sqlitePath = path.join(tmpDir!, "analytics.sqlite");
    const extDb = new Database(sqlitePath);
    extDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        secret_token TEXT NOT NULL DEFAULT 'tok-hidden'
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE NO ACTION,
        slug TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE UNIQUE INDEX idx_projects_org_slug ON projects(org_id, slug);
      CREATE UNIQUE INDEX idx_org_secret_token ON organizations(secret_token);
      CREATE VIEW active_projects AS
        SELECT id, org_id, slug FROM projects WHERE status = 'active';
      INSERT INTO organizations (id, name, secret_token) VALUES ('org-1', 'Acme', 'secret-val-123');
      INSERT INTO projects (id, org_id, slug, status) VALUES ('prj-1', 'org-1', 'web', 'active');
    `);
    extDb.close();

    testUid = `uid-rodb-${Date.now()}`;
    const now = new Date().toISOString();
    await db.insert(users).values({
      uid: testUid,
      email: `${testUid}@example.test`,
      role: "member",
      createdAt: now,
    });
    const connId = `db-test-${Date.now()}`;
    await db.insert(readOnlyDatabases).values({
      id: connId,
      userUid: testUid,
      name: "Analytics SQLite",
      engine: "sqlite",
      vaultSecretId: "sec-db-1",
      vaultSecretPath: "/db/analytics",
      notes: "",
      createdAt: now,
      updatedAt: now,
    });

    const store: SecretResolverStore = {
      getDecryptedVaultSecret: async (uid, secretId) =>
        uid === testUid && secretId === "sec-db-1" ? sqlitePath : undefined,
    };

    const ping = await testDatabaseConnection({ store, uid: testUid, connectionId: connId });
    expect(ping.ok).toBe(true);
    if (ping.ok) {
      expect(ping.database).toBe("analytics.sqlite");
      expect(ping.readOnlyVerified).toBe(true);
    }

    const tablesRes = await inspectDatabaseTables({ store, uid: testUid, connectionId: connId });
    expect(tablesRes.ok).toBe(true);
    if (!tablesRes.ok) return;
    const projectsTable = tablesRes.tables.find((t) => t.name === "projects");
    const activeView = tablesRes.tables.find((t) => t.name === "active_projects");
    expect(projectsTable?.type).toBe("table");
    expect(projectsTable?.estimatedRows).toBe(1);
    expect(activeView?.type).toBe("view");

    const orgSchema = await inspectDatabaseTableSchema({
      store,
      uid: testUid,
      connectionId: connId,
      table: "organizations",
    });
    expect(orgSchema.ok).toBe(true);
    if (orgSchema.ok) {
      expect(orgSchema.columns.some((c) => c.name === "secret_token")).toBe(false);
      expect(orgSchema.indexes.some((i) => i.name === "idx_org_secret_token")).toBe(false);
    }

    const projSchema = await inspectDatabaseTableSchema({
      store,
      uid: testUid,
      connectionId: connId,
      table: "projects",
    });
    expect(projSchema.ok).toBe(true);
    if (projSchema.ok) {
      expect(projSchema.columns.find((c) => c.name === "status")?.defaultValue).toBe("'active'");
      expect(projSchema.indexes.some((i) => i.name === "idx_projects_org_slug" && i.unique && i.columns.length === 2)).toBe(true);
      expect(projSchema.foreignKeys).toEqual([
        {
          column: "org_id",
          referencedTable: "organizations",
          referencedColumn: "id",
          onUpdate: "NO ACTION",
          onDelete: "CASCADE",
        },
      ]);
    }

    const queryRes = await runReadOnlyDatabaseQuery({
      store,
      uid: testUid,
      connectionId: connId,
      sql: "SELECT id, name, secret_token FROM organizations",
    });
    expect(queryRes.ok).toBe(true);
    if (queryRes.ok) {
      expect(queryRes.columns).toEqual(["id", "name", "secret_token"]);
      expect(queryRes.rows[0]?.["secret_token"]).toBe("[REDACTED]");
      expect(queryRes.durationMs).toBeGreaterThanOrEqual(0);
    }

    const explainRes = await runReadOnlyDatabaseQuery({
      store,
      uid: testUid,
      connectionId: connId,
      sql: "SELECT id, slug FROM projects WHERE org_id = 'org-1'",
      explain: true,
    });
    expect(explainRes.ok).toBe(true);
    if (explainRes.ok) {
      expect(explainRes.rows.length).toBeGreaterThan(0);
    }

    const writeBlocked = await runReadOnlyDatabaseQuery({
      store,
      uid: testUid,
      connectionId: connId,
      sql: "DELETE FROM projects",
    });
    expect(writeBlocked.ok).toBe(false);

    const pragmaBlocked = await runReadOnlyDatabaseQuery({
      store,
      uid: testUid,
      connectionId: connId,
      sql: "PRAGMA writable_schema = ON",
    });
    expect(pragmaBlocked.ok).toBe(false);
  });

  it("redacts database DSNs and passwords from sanitized error strings", () => {
    const cleaned = sanitizeDatabaseError(
      new Error("connect failed postgres://alice:supersecret@db.internal:5432/prod and mysql://bob:pass123@10.0.0.5/app password=topsecret"),
    );
    expect(cleaned).not.toContain("supersecret");
    expect(cleaned).not.toContain("pass123");
    expect(cleaned).not.toContain("topsecret");
    expect(cleaned).toContain("[REDACTED_DSN]");
  });
});
