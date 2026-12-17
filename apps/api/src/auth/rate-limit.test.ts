import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { consumeAuthRateLimits, RateLimitExceededError } from "./rate-limit.js";

function createDatabase(): Database.Database {
  const database = new Database(":memory:");
  database.exec(`
    CREATE TABLE auth_rate_limits (
      bucket_key TEXT PRIMARY KEY,
      attempt_count INTEGER NOT NULL CHECK (attempt_count >= 0),
      reset_at INTEGER NOT NULL
    );
    CREATE INDEX idx_auth_rate_limits_reset_at ON auth_rate_limits(reset_at);
  `);
  return database;
}

describe("persistent authentication rate limits", () => {
  let database: Database.Database | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it("persists counts across callers and rejects at the configured limit", () => {
    database = createDatabase();
    const options = { database, now: 1_000, windowMs: 60_000 };
    consumeAuthRateLimits([{ key: "login:ip:hashed", max: 2 }], options);
    consumeAuthRateLimits([{ key: "login:ip:hashed", max: 2 }], options);
    expect(() => consumeAuthRateLimits([{ key: "login:ip:hashed", max: 2 }], options))
      .toThrow(RateLimitExceededError);
  });

  it("does not consume any bucket when one bucket is already limited", () => {
    database = createDatabase();
    const options = { database, now: 2_000, windowMs: 60_000 };
    consumeAuthRateLimits([{ key: "identity", max: 1 }], options);

    expect(() => consumeAuthRateLimits([
      { key: "ip", max: 10 },
      { key: "identity", max: 1 },
    ], options)).toThrow(RateLimitExceededError);

    const ipBucket = database.prepare(
      "SELECT attempt_count FROM auth_rate_limits WHERE bucket_key = 'ip'",
    ).get();
    expect(ipBucket).toBeUndefined();
  });

  it("starts a fresh window after the previous bucket expires", () => {
    const db = createDatabase();
    database = db;
    consumeAuthRateLimits([{ key: "register", max: 1 }], {
      database: db, now: 10_000, windowMs: 1_000,
    });
    expect(() => consumeAuthRateLimits([{ key: "register", max: 1 }], {
      database: db, now: 10_500, windowMs: 1_000,
    })).toThrow(RateLimitExceededError);

    expect(() => consumeAuthRateLimits([{ key: "register", max: 1 }], {
      database: db, now: 11_001, windowMs: 1_000,
    })).not.toThrow();
  });
});
