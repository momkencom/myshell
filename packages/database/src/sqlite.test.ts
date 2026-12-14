import { describe, expect, it } from "vitest";
import { DATABASE_PROVIDER, hashMcpToken, ORM } from "./index.js";

describe("@myshell/database SQLite configuration", () => {
  it("exports sqlite and drizzle-orm provider identifiers", () => {
    expect(DATABASE_PROVIDER).toBe("sqlite");
    expect(ORM).toBe("drizzle-orm");
  });

  it("produces deterministic SHA-256 token hashes without storing raw secrets", () => {
    const raw = "msh_tok_test_sqlite_123";
    const h1 = hashMcpToken(raw);
    const h2 = hashMcpToken(raw);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toContain(raw);
  });
});
