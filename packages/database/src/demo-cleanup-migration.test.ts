import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";

const migrationPath = join(dirname(fileURLToPath(import.meta.url)), "migrations", "0004_remove_demo_accounts.sql");
const database = new Database(":memory:");
database.exec(`
  CREATE TABLE users (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE auth_sessions (
    id TEXT PRIMARY KEY,
    user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

afterEach(() => {
  database.exec("DELETE FROM auth_sessions; DELETE FROM users;");
});

describe("remove demo accounts migration", () => {
  it("removes only the fixed demo identities and their sessions", () => {
    const now = new Date().toISOString();
    const insertUser = database.prepare("INSERT INTO users (uid, email, role, created_at) VALUES (?, ?, ?, ?)");
    const insertSession = database.prepare("INSERT INTO auth_sessions (id, user_uid, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)");
    insertUser.run("demo-admin", "admin@myshell.demo", "admin", now);
    insertUser.run("demo-member", "member@myshell.demo", "member", now);
    insertUser.run("real-owner", "owner@example.com", "admin", now);
    insertSession.run("demo-session", "demo-admin", "demo-hash", now, now);
    insertSession.run("real-session", "real-owner", "real-hash", now, now);

    database.exec(readFileSync(migrationPath, "utf8"));

    expect(database.prepare("SELECT uid FROM users ORDER BY uid").all()).toEqual([{ uid: "real-owner" }]);
    expect(database.prepare("SELECT id, user_uid FROM auth_sessions").all()).toEqual([
      { id: "real-session", user_uid: "real-owner" },
    ]);
  });
});
