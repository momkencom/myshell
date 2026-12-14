import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";

declare global {
  // eslint-disable-next-line no-var
  var _myShellSqlite: Database.Database | undefined;
}

function openDatabase(): Database.Database {
  if (!globalThis._myShellSqlite) {
    const filename = resolve(process.env["SQLITE_PATH"] ?? "./data/myshell.sqlite");
    mkdirSync(dirname(filename), { recursive: true });
    const sqlite = new Database(filename);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    globalThis._myShellSqlite = sqlite;
  }
  return globalThis._myShellSqlite;
}

export const sqlite = openDatabase();
export const db = drizzle(sqlite, { schema });
export type MyShellDb = typeof db;
