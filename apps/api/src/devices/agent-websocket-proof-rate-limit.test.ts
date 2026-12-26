import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { enforceAgentWebSocketProofRateLimit } from "./agent-websocket-proof-rate-limit.js";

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

describe("Agent WebSocket proof rate limit", () => {
  let database: Database.Database | undefined;

  afterEach(() => {
    database?.close();
    database = undefined;
  });

  it("limits invalid proofs per enrolled device", () => {
    database = createDatabase();
    const options = { database, now: 1_000 };
    for (let i = 0; i < 20; i += 1) {
      enforceAgentWebSocketProofRateLimit("device-a", "192.0.2.10", options);
    }
    expect(() => enforceAgentWebSocketProofRateLimit("device-a", "192.0.2.10", options))
      .toThrow(RateLimitExceededError);
  });

  it("keeps different device buckets independent", () => {
    database = createDatabase();
    const options = { database, now: 2_000 };
    for (let i = 0; i < 20; i += 1) {
      enforceAgentWebSocketProofRateLimit("device-a", "192.0.2.10", options);
    }
    expect(() => enforceAgentWebSocketProofRateLimit("device-b", "192.0.2.10", options)).not.toThrow();
  });

  it("limits a noisy source across multiple device identities", () => {
    database = createDatabase();
    const options = { database, now: 3_000 };
    for (let i = 0; i < 100; i += 1) {
      enforceAgentWebSocketProofRateLimit(`device-${i}`, "192.0.2.11", options);
    }
    expect(() => enforceAgentWebSocketProofRateLimit("device-next", "192.0.2.11", options))
      .toThrow(RateLimitExceededError);
  });

  it("starts a fresh window after expiry", () => {
    database = createDatabase();
    const options = { database, windowMs: 1_000 };
    for (let i = 0; i < 20; i += 1) {
      enforceAgentWebSocketProofRateLimit("device-c", "192.0.2.12", { ...options, now: 10_000 });
    }
    expect(() => enforceAgentWebSocketProofRateLimit("device-c", "192.0.2.12", {
      ...options, now: 10_500,
    })).toThrow(RateLimitExceededError);
    expect(() => enforceAgentWebSocketProofRateLimit("device-c", "192.0.2.12", {
      ...options, now: 11_001,
    })).not.toThrow();
  });

  it("does not store raw device identifiers or source addresses in bucket keys", () => {
    database = createDatabase();
    enforceAgentWebSocketProofRateLimit("sensitive-device-id", "192.0.2.13", { database, now: 4_000 });
    const keys = database.prepare("SELECT bucket_key FROM auth_rate_limits").all() as Array<{ bucket_key: string }>;
    expect(keys.some(({ bucket_key }) => bucket_key.includes("sensitive-device-id") || bucket_key.includes("192.0.2.13"))).toBe(false);
  });
});
