import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { enforceAgentWebSocketAuthRateLimit } from "./agent-websocket-rate-limit.js";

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

describe("Agent WebSocket authentication rate limit", () => {
  let database: Database.Database | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it("limits failed handshakes per source IP", () => {
    database = createDatabase();
    const options = { database, now: 1_000 };
    for (let i = 0; i < 30; i += 1) {
      enforceAgentWebSocketAuthRateLimit("192.0.2.10", options);
    }
    expect(() => enforceAgentWebSocketAuthRateLimit("192.0.2.10", options))
      .toThrow(RateLimitExceededError);
  });

  it("keeps different source IP buckets independent", () => {
    database = createDatabase();
    const options = { database, now: 2_000 };
    for (let i = 0; i < 30; i += 1) {
      enforceAgentWebSocketAuthRateLimit("192.0.2.10", options);
    }
    expect(() => enforceAgentWebSocketAuthRateLimit("192.0.2.11", options)).not.toThrow();
  });

  it("starts a fresh window after expiry", () => {
    database = createDatabase();
    const options = { database, windowMs: 1_000 };
    for (let i = 0; i < 30; i += 1) {
      enforceAgentWebSocketAuthRateLimit("192.0.2.12", { ...options, now: 10_000 });
    }
    expect(() => enforceAgentWebSocketAuthRateLimit("192.0.2.12", {
      ...options, now: 10_500,
    })).toThrow(RateLimitExceededError);
    expect(() => enforceAgentWebSocketAuthRateLimit("192.0.2.12", {
      ...options, now: 11_001,
    })).not.toThrow();
  });
});
