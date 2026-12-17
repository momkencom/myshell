import { afterAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-seed-test-"));
const databasePath = join(directory, "seed.sqlite");
process.env["SQLITE_PATH"] = databasePath;

const { DEMO_ACCOUNT_SEEDS, seedDemoAccounts } = await import("./seed.js");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("demo login account seeding", () => {
  it("seeds admin and member demo accounts with scrypt hashes and is idempotent", async () => {
    const first = await seedDemoAccounts();
    expect(first.seededEmails).toEqual(DEMO_ACCOUNT_SEEDS.map((a) => a.email));

    const sqlite = new Database(databasePath, { readonly: true });
    const rows = sqlite
      .prepare("SELECT uid, email, display_name, role, password_hash FROM users ORDER BY created_at")
      .all() as Array<{
      uid: string;
      email: string;
      display_name: string | null;
      role: string;
      password_hash: string | null;
    }>;
    sqlite.close();

    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.email === "admin@myshell.demo")).toMatchObject({
      uid: "demo-admin",
      role: "admin",
    });
    expect(rows.find((r) => r.email === "member@myshell.demo")).toMatchObject({
      uid: "demo-member",
      role: "member",
    });
    for (const row of rows) {
      expect(row.password_hash).toMatch(/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/);
    }

    const second = await seedDemoAccounts();
    expect(second.seededEmails).toEqual([]);
  });
});
