import { describe, expect, it } from "vitest";
import { computeReconnectDelayMs } from "./sse-backoff.js";

describe("computeReconnectDelayMs", () => {
  it("grows exponentially and caps at maxMs without jitter", () => {
    const opts = { baseMs: 1000, maxMs: 30_000, factor: 2, jitterRatio: 0 };
    expect(computeReconnectDelayMs(0, opts)).toBe(1000);
    expect(computeReconnectDelayMs(1, opts)).toBe(2000);
    expect(computeReconnectDelayMs(2, opts)).toBe(4000);
    expect(computeReconnectDelayMs(3, opts)).toBe(8000);
    expect(computeReconnectDelayMs(4, opts)).toBe(16_000);
    expect(computeReconnectDelayMs(5, opts)).toBe(30_000);
    expect(computeReconnectDelayMs(10, opts)).toBe(30_000);
  });

  it("applies bounded symmetric jitter around the exponential curve", () => {
    const low = computeReconnectDelayMs(2, {
      baseMs: 1000,
      maxMs: 30_000,
      factor: 2,
      jitterRatio: 0.2,
      randomFn: () => 0,
    });
    const high = computeReconnectDelayMs(2, {
      baseMs: 1000,
      maxMs: 30_000,
      factor: 2,
      jitterRatio: 0.2,
      randomFn: () => 1,
    });
    const mid = computeReconnectDelayMs(2, {
      baseMs: 1000,
      maxMs: 30_000,
      factor: 2,
      jitterRatio: 0.2,
      randomFn: () => 0.5,
    });

    expect(low).toBe(3200);
    expect(mid).toBe(4000);
    expect(high).toBe(4800);
  });

  it("clamps negative attempts and caps jittered values at maxMs", () => {
    expect(
      computeReconnectDelayMs(-3, { baseMs: 1000, maxMs: 10_000, jitterRatio: 0 }),
    ).toBe(1000);
    expect(
      computeReconnectDelayMs(9, {
        baseMs: 1000,
        maxMs: 10_000,
        jitterRatio: 0.2,
        randomFn: () => 1,
      }),
    ).toBe(10_000);
  });
});
