import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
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
