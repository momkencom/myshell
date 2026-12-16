import Database from "better-sqlite3";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const sourcePath = resolve(process.env["SQLITE_PATH"] ?? "./data/myshell.sqlite");
const destinationArg = process.argv[2];
if (!destinationArg) {
  throw new Error("usage: pnpm db:backup -- /absolute/path/to/backup.sqlite");
}
const destinationPath = resolve(destinationArg);
if (sourcePath === destinationPath) {
  throw new Error("backup-destination-must-differ-from-source");
}
if (existsSync(destinationPath)) {
  throw new Error("backup-destination-already-exists");
}

mkdirSync(dirname(destinationPath), { recursive: true, mode: 0o700 });
const source = new Database(sourcePath, { readonly: true, fileMustExist: true });

try {
  await source.backup(destinationPath);
} finally {
  source.close();
}

chmodSync(destinationPath, 0o600);
const verification = new Database(destinationPath, { readonly: true, fileMustExist: true });
try {
  const result = verification.pragma("integrity_check") as Array<{ integrity_check: string }>;
  if (result.length !== 1 || result[0]?.integrity_check !== "ok") {
    throw new Error("sqlite-backup-integrity-check-failed");
  }
  const tableCount = verification.prepare(
    "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table'",
  ).get() as { count: number };
  process.stdout.write(`Verified SQLite backup: ${tableCount.count} tables.\n`);
} finally {
  verification.close();
}
