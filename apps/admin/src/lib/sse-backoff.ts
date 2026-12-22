export interface SseBackoffOptions {
  baseMs?: number;
  maxMs?: number;
  factor?: number;
  jitterRatio?: number;
  randomFn?: () => number;
}

export const DEFAULT_SSE_BACKOFF: Required<Omit<SseBackoffOptions, "randomFn">> = {
  baseMs: 1000,
  maxMs: 30_000,
  factor: 2,
  jitterRatio: 0.2,
};

/**
 * Computes an exponential backoff reconnect delay with bounded symmetric jitter.
 * `attempt` is 0-indexed (0 = first retry after disconnect).
 */
export function computeReconnectDelayMs(
  attempt: number,
  options: SseBackoffOptions = {},
): number {
  const baseMs = Math.max(100, options.baseMs ?? DEFAULT_SSE_BACKOFF.baseMs);
  const maxMs = Math.max(baseMs, options.maxMs ?? DEFAULT_SSE_BACKOFF.maxMs);
  const factor = Math.max(1, options.factor ?? DEFAULT_SSE_BACKOFF.factor);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? DEFAULT_SSE_BACKOFF.jitterRatio));
  const randomFn = options.randomFn ?? Math.random;

  const safeAttempt = Math.max(0, Math.floor(Number.isFinite(attempt) ? attempt : 0));
  const rawDelay = Math.min(maxMs, baseMs * Math.pow(factor, safeAttempt));
  if (jitterRatio === 0) {
    return Math.round(rawDelay);
  }
  // Map [0, 1) -> [-jitterRatio, +jitterRatio]
  const rand = Math.min(1, Math.max(0, randomFn()));
  const jitterOffset = (rand * 2 - 1) * jitterRatio * rawDelay;
  return Math.max(100, Math.min(maxMs, Math.round(rawDelay + jitterOffset)));
}
