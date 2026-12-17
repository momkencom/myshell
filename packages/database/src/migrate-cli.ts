import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applySqliteMigrations } from "./migrate.js";

const filename = resolve(process.env["SQLITE_PATH"] ?? "./data/myshell.sqlite");
mkdirSync(dirname(filename), { recursive: true });
const database = new Database(filename);

try {
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  applySqliteMigrations(database, join(dirname(fileURLToPath(import.meta.url)), "migrations"));
  process.stdout.write("SQLite migrations applied successfully.\n");
} finally {
  database.close();
}
