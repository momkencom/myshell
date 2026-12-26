import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySqliteMigrations } from "./migrate.js";

describe("SQLite migration runner", () => {
  let database: Database.Database;
  let folder: string;

  beforeEach(() => {
    database = new Database(":memory:");
    folder = mkdtempSync(join(tmpdir(), "myshell-migrations-"));
  });

  afterEach(() => {
    database.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("applies migrations once and preserves data on subsequent startup", () => {
    writeFileSync(join(folder, "0001_create_records.sql"), "CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT NOT NULL);");
    applySqliteMigrations(database, folder);
    database.prepare("INSERT INTO records (value) VALUES (?)").run("preserved");
    applySqliteMigrations(database, folder);

    const row = database.prepare("SELECT value FROM records WHERE id = 1").get() as { value: string };
    expect(row.value).toBe("preserved");
    expect(database.prepare("SELECT COUNT(*) AS count FROM _myshell_migrations").get()).toMatchObject({ count: 1 });
  });

  it("closes the legacy implicit workspace-wide default and preserves explicit Allow All", () => {
    database.exec(`
      CREATE TABLE users (uid TEXT PRIMARY KEY);
      INSERT INTO users (uid) VALUES ("legacy-default"), ("explicit-all");
      CREATE TABLE workspace_settings (
        user_uid TEXT PRIMARY KEY NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
        trust_level INTEGER NOT NULL DEFAULT 3,
        allowed_roots TEXT NOT NULL DEFAULT '["/app/applet", "/"]',
        allowed_roots_mode TEXT NOT NULL DEFAULT 'all',
        updated_at TEXT NOT NULL DEFAULT "now"
      );
      INSERT INTO workspace_settings (user_uid) VALUES ("legacy-default");
      INSERT INTO workspace_settings (user_uid, allowed_roots, allowed_roots_mode)
        VALUES ("explicit-all", '["/"]', "all");
    `);
    const migration = readFileSync(
      new URL("./migrations/0031_workspace_filesystem_defaults_closed.sql", import.meta.url),
      "utf8",
    );
    writeFileSync(join(folder, "0031_workspace_filesystem_defaults_closed.sql"), migration);
    applySqliteMigrations(database, folder);

    const rows = database.prepare(
      "SELECT user_uid, allowed_roots, allowed_roots_mode FROM workspace_settings ORDER BY user_uid",
    ).all() as Array<{ user_uid: string; allowed_roots: string; allowed_roots_mode: string }>;
    expect(rows).toEqual([
      { user_uid: "explicit-all", allowed_roots: '["/"]', allowed_roots_mode: "all" },
      { user_uid: "legacy-default", allowed_roots: "[]", allowed_roots_mode: "paths" },
    ]);
    const defaults = database.prepare("PRAGMA table_info(workspace_settings)").all() as Array<{ name: string; dflt_value: string | null }>;
    expect(defaults.find((column) => column.name === "allowed_roots")?.dflt_value).toBe("'[]'");
    expect(defaults.find((column) => column.name === "allowed_roots_mode")?.dflt_value).toBe("'paths'");
  });

  it("rejects edits to an already-applied migration", () => {
    const file = join(folder, "0001_create_records.sql");
    writeFileSync(file, "CREATE TABLE records (id INTEGER PRIMARY KEY);");
    applySqliteMigrations(database, folder);
    writeFileSync(file, "CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT);");

    expect(() => applySqliteMigrations(database, folder)).toThrow("sqlite-migration-checksum-mismatch");
  });

  it("rejects deletion of an already-applied migration file", () => {
    const file = join(folder, "0001_create_records.sql");
    writeFileSync(file, "CREATE TABLE records (id INTEGER PRIMARY KEY);");
    applySqliteMigrations(database, folder);
    unlinkSync(file);
    writeFileSync(join(folder, "0002_next.sql"), "CREATE TABLE next_table (id INTEGER PRIMARY KEY);");

    expect(() => applySqliteMigrations(database, folder)).toThrow("sqlite-applied-migration-file-missing");
  });

  it("does not record a migration whose SQL fails", () => {
    writeFileSync(join(folder, "0001_broken.sql"), "CREATE TABL broken (id INTEGER);");

    expect(() => applySqliteMigrations(database, folder)).toThrow();
    const row = database.prepare("SELECT COUNT(*) AS count FROM _myshell_migrations").get() as { count: number };
    expect(row.count).toBe(0);
  });
});
