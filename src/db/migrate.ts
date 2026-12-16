import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";

interface AppliedMigration {
  migration_name: string;
  checksum: string;
}

/**
 * Apply checked-in SQL migrations exactly once. A checksum mismatch is fatal:
 * changing an already-applied migration would make deployments non-reproducible.
 */
export function applySqliteMigrations(database: Database.Database, folder: string): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS _myshell_migrations (
      migration_name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = new Map(
    (database.prepare("SELECT migration_name, checksum FROM _myshell_migrations")
      .all() as AppliedMigration[]).map((row) => [row.migration_name, row.checksum]),
  );

  const files = readdirSync(folder)
    .filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/.test(name))
    .sort();

  if (files.length === 0) {
    throw new Error("sqlite-migrations-missing");
  }
  for (const appliedName of applied.keys()) {
    if (!files.includes(appliedName)) {
      throw new Error(`sqlite-applied-migration-file-missing:${appliedName}`);
    }
  }

  for (const migrationName of files) {
    const sql = readFileSync(join(folder, migrationName), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previousChecksum = applied.get(migrationName);

    if (previousChecksum !== undefined) {
      if (previousChecksum !== checksum) {
        throw new Error(`sqlite-migration-checksum-mismatch:${migrationName}`);
      }
      continue;
    }

    const apply = database.transaction(() => {
      database.exec(sql);
      database.prepare(
        "INSERT INTO _myshell_migrations (migration_name, checksum, applied_at) VALUES (?, ?, ?)",
      ).run(migrationName, checksum, new Date().toISOString());
    });
    apply.immediate();
  }
}
