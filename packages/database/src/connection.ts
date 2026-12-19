import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";
import { applySqliteMigrations } from "./migrate.js";

declare global {
  // eslint-disable-next-line no-var
  var _myShellSqlite: Database.Database | undefined;
}

function openDatabase(): Database.Database {
  if (!globalThis._myShellSqlite) {
    const configuredPath = process.env["SQLITE_PATH"];
    const useMemoryForVitest = !configuredPath && process.env["VITEST"] === "true";
    const filename = useMemoryForVitest ? ":memory:" : resolve(configuredPath ?? "./data/myshell.sqlite");
    if (!useMemoryForVitest) {
      mkdirSync(dirname(filename), { recursive: true });
    }
    const sqlite = new Database(filename);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");

    const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), "migrations");
    applySqliteMigrations(sqlite, migrationsFolder);

    globalThis._myShellSqlite = sqlite;
  }
  return globalThis._myShellSqlite;
}

export function getSqliteFilePath(): string | null {
  const configuredPath = process.env["SQLITE_PATH"];
  const useMemoryForVitest = !configuredPath && process.env["VITEST"] === "true";
  if (useMemoryForVitest) return null;
  return resolve(configuredPath ?? "./data/myshell.sqlite");
}

const sqlite = openDatabase();
export const sqliteDatabase: Database.Database = sqlite;
export const db = drizzle(sqlite, { schema });
export type MyShellDb = typeof db;
