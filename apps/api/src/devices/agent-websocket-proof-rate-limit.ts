import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { consumeAuthRateLimits } from "../auth/rate-limit.js";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_DEVICE_ATTEMPTS = 20;
const MAX_FAILED_SOURCE_ATTEMPTS = 100;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Persistently limits only malformed, invalid-signature, and replayed Agent
 * WebSocket proofs. Benign disconnects and proof timeouts must not consume a
 * failure attempt.
 */
export function enforceAgentWebSocketProofRateLimit(
  deviceId: string,
  sourceIp: string,
  options: { now?: number; windowMs?: number; database?: Database.Database } = {},
): void {
  const device = deviceId.trim().slice(0, 255);
  const source = sourceIp.trim().slice(0, 255);
  if (!device) throw new Error("invalid-agent-proof-rate-limit-device");

  const buckets = [
    { key: `agent-ws-pop:device:${digest(device)}`, max: MAX_FAILED_DEVICE_ATTEMPTS },
    ...(source ? [{ key: `agent-ws-pop:ip:${digest(source)}`, max: MAX_FAILED_SOURCE_ATTEMPTS }] : []),
  ];
  consumeAuthRateLimits(buckets, {
    windowMs: options.windowMs ?? WINDOW_MS,
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.database ? { database: options.database } : {}),
  });
}
