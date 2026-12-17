import type Database from "better-sqlite3";
import { db } from "@myshell/database";

export interface RateLimitBucket {
  key: string;
  max: number;
}

export class RateLimitExceededError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("too-many-attempts");
    this.name = "RateLimitExceededError";
  }
}

/**
 * Atomically consumes all buckets in the same SQLite write transaction.
 * This survives process restarts and coordinates callers sharing this database.
 */
export function consumeAuthRateLimits(
  buckets: RateLimitBucket[],
  options: { now?: number; windowMs?: number; database?: Database.Database } = {},
): void {
  const database = options.database ?? db.$client;
  const now = options.now ?? Date.now();
  const windowMs = options.windowMs ?? 15 * 60 * 1000;

  if (!buckets.length || buckets.some((bucket) =>
    !bucket.key || bucket.key.length > 512 || !Number.isSafeInteger(bucket.max) || bucket.max < 1
  )) {
    throw new Error("invalid-rate-limit-bucket");
  }

  const consume = database.transaction(() => {
    database.prepare("DELETE FROM auth_rate_limits WHERE reset_at <= ?").run(now);

    const select = database.prepare(
      "SELECT attempt_count, reset_at FROM auth_rate_limits WHERE bucket_key = ?",
    );
    for (const bucket of buckets) {
      const current = select.get(bucket.key) as
        | { attempt_count: number; reset_at: number }
        | undefined;
      if (current && current.reset_at > now && current.attempt_count >= bucket.max) {
        throw new RateLimitExceededError(Math.max(1, Math.ceil((current.reset_at - now) / 1000)));
      }
    }

    const upsert = database.prepare(`
      INSERT INTO auth_rate_limits (bucket_key, attempt_count, reset_at)
      VALUES (?, 1, ?)
      ON CONFLICT(bucket_key) DO UPDATE SET
        attempt_count = CASE
          WHEN auth_rate_limits.reset_at <= excluded.reset_at - ? THEN 1
          ELSE auth_rate_limits.attempt_count + 1
        END,
        reset_at = CASE
          WHEN auth_rate_limits.reset_at <= excluded.reset_at - ? THEN excluded.reset_at
          ELSE auth_rate_limits.reset_at
        END
    `);
    for (const bucket of buckets) {
      upsert.run(bucket.key, now + windowMs, windowMs, windowMs);
    }
  });
  consume.immediate();
}
