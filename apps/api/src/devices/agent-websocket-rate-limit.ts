import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { consumeAuthRateLimits } from "../auth/rate-limit.js";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 30;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Persistently limits failed Agent WebSocket handshakes by source IP. */
export function enforceAgentWebSocketAuthRateLimit(
  ip: string,
  options: { now?: number; windowMs?: number; database?: Database.Database } = {},
): void {
  const source = ip.trim().slice(0, 255) || "unknown";
  consumeAuthRateLimits(
    [{ key: `agent-ws-auth:ip:${digest(source)}`, max: MAX_FAILED_ATTEMPTS }],
    {
      windowMs: options.windowMs ?? WINDOW_MS,
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.database ? { database: options.database } : {}),
    },
  );
}
