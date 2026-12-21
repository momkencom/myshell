import Database from "better-sqlite3";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applySqliteMigrations } from "../packages/database/src/migrate.js";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = resolve(process.env["SQLITE_PATH"] ?? "./data/myshell.sqlite");
const dataDir = dirname(dbPath);

async function run() {
  console.log("=== MyShell Database Reset & Seed ===");
  console.log(`Target database: ${dbPath}`);

  // 1. Clean existing SQLite database files
  const filesToDelete = [
    dbPath,
    `${dbPath}-shm`,
    `${dbPath}-wal`,
  ];

  for (const file of filesToDelete) {
    if (existsSync(file)) {
      rmSync(file, { force: true });
      console.log(`Removed: ${file}`);
    }
  }

  mkdirSync(dataDir, { recursive: true });

  // 2. Open new database and apply all migrations
  console.log("Applying SQLite migrations (0001 - 0020)...");
  const migrationsFolder = resolve(rootDir, "packages/database/src/migrations");
  const sqlite = new Database(dbPath);
  try {
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    applySqliteMigrations(sqlite, migrationsFolder);
    console.log("All migrations applied successfully.");
  } finally {
    sqlite.close();
  }

  // 3. Seed official marketplace apps
  console.log("Seeding official marketplace catalog (130+ apps)...");
  const { ensureOfficialMarketplaceCatalogSeeded } = await import("../apps/api/src/services/marketplace-seed.js");
  const seedResult = ensureOfficialMarketplaceCatalogSeeded(true);
  console.log(`Marketplace seeded: ${seedResult.seeded}, appsAdded: ${seedResult.appsAdded}, toolsAdded: ${seedResult.toolsAdded}`);

  // 4. Verify seeded count
  const verifyDb = new Database(dbPath);
  try {
    const appCount = (verifyDb.prepare("SELECT COUNT(*) as count FROM marketplace_app_catalog").get() as { count: number }).count;
    const toolCount = (verifyDb.prepare("SELECT COUNT(*) as count FROM marketplace_app_tool_definitions").get() as { count: number }).count;
    console.log(`Verification: ${appCount} official apps and ${toolCount} tool definitions in SQLite database.`);
    if (appCount < 100) {
      throw new Error(`Expected at least 100 apps seeded, found: ${appCount}`);
    }
  } finally {
    verifyDb.close();
  }

  console.log("Database reset and seed completed successfully!");
}

run().catch((err) => {
  console.error("Database reset failed:", err);
  process.exit(1);
});
