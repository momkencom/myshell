import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { consumeAuthRateLimits } from "../auth/rate-limit.js";

const WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_ATTEMPTS = 10;
const CODE_MAX_ATTEMPTS = 5;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Persistently limits enrollment guesses across API restarts and workers.
 * Pairing codes are hashed before being used as rate-limit bucket identifiers.
 */
export function enforceEnrollmentRateLimit(
  input: { ip: string; code: string },
  options: { now?: number; windowMs?: number; database?: Database.Database } = {},
): void {
  const ip = input.ip.trim() || "unknown";
  const normalizedCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!normalizedCode || normalizedCode.length > 128) {
    throw new Error("invalid-enrollment-rate-limit-input");
  }

  consumeAuthRateLimits(
    [
      { key: `enroll:ip:${digest(ip)}`, max: IP_MAX_ATTEMPTS },
      { key: `enroll:code:${digest(normalizedCode)}`, max: CODE_MAX_ATTEMPTS },
    ],
    {
      windowMs: options.windowMs ?? WINDOW_MS,
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.database ? { database: options.database } : {}),
    },
  );
}
