import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { enforceEnrollmentRateLimit } from "./enrollment-rate-limit.js";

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

describe("persistent Agent enrollment rate limits", () => {
  let database: Database.Database | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it("limits guesses for one pairing code across different IP addresses", () => {
    database = createDatabase();
    const options = { database, now: 1_000 };
    for (const ip of ["192.0.2.1", "192.0.2.2", "192.0.2.3", "192.0.2.4", "192.0.2.5"]) {
      enforceEnrollmentRateLimit({ ip, code: "MSH-1234-ABCDEFGHJK" }, options);
    }
    expect(() => enforceEnrollmentRateLimit({
      ip: "192.0.2.6", code: "msh1234abcdefghjk",
    }, options)).toThrow(RateLimitExceededError);
  });

  it("limits one source IP across different pairing codes", () => {
    database = createDatabase();
    const options = { database, now: 2_000 };
    for (let i = 0; i < 10; i += 1) {
      enforceEnrollmentRateLimit({ ip: "192.0.2.10", code: `MSH-${i}-ABCDEFGHJK` }, options);
    }
    expect(() => enforceEnrollmentRateLimit({
      ip: "192.0.2.10", code: "MSH-9999-ABCDEFGHJK",
    }, options)).toThrow(RateLimitExceededError);
  });

  it("starts a fresh window after expiry", () => {
    database = createDatabase();
    const options = { database, windowMs: 1_000 };
    for (let i = 0; i < 5; i += 1) {
      enforceEnrollmentRateLimit(
        { ip: `192.0.2.${i}`, code: "MSH-1234-ABCDEFGHJK" },
        { ...options, now: 10_000 },
      );
    }
    expect(() => enforceEnrollmentRateLimit(
      { ip: "192.0.2.20", code: "MSH-1234-ABCDEFGHJK" },
      { ...options, now: 10_500 },
    )).toThrow(RateLimitExceededError);
    expect(() => enforceEnrollmentRateLimit(
      { ip: "192.0.2.20", code: "MSH-1234-ABCDEFGHJK" },
      { ...options, now: 11_001 },
    )).not.toThrow();
  });
});
