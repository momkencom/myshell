import { describe, expect, it } from "vitest";
import { collectHostMetrics, sanitizeDeviceMetrics } from "./metrics.js";

describe("host metrics collector", () => {
  it("collects real bounded CPU, RAM, load, uptime, and ISO timestamp", async () => {
    const metrics = await collectHostMetrics();
    expect(metrics.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(metrics.cpuPercent).toBeLessThanOrEqual(100);
    expect(metrics.memoryPercent).toBeGreaterThanOrEqual(0);
    expect(metrics.memoryPercent).toBeLessThanOrEqual(100);
    expect(metrics.memoryTotalMb).toBeGreaterThan(0);
    expect(metrics.memoryUsedMb).toBeGreaterThanOrEqual(0);
    expect(metrics.memoryUsedMb).toBeLessThanOrEqual(metrics.memoryTotalMb);
    expect(metrics.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(metrics.collectedAt))).toBe(false);
    if (metrics.diskPercent !== undefined) {
      expect(metrics.diskPercent).toBeGreaterThanOrEqual(0);
      expect(metrics.diskPercent).toBeLessThanOrEqual(100);
    }
  });

  it("sanitizes and clamps untrusted metrics payloads", () => {
    const clamped = sanitizeDeviceMetrics({
      cpuPercent: 185.7,
      cpuCores: 8,
      memoryUsedMb: 4096,
      memoryTotalMb: 8192,
      memoryPercent: -12,
      diskUsedGb: 20.44,
      diskTotalGb: 100.12,
      diskPercent: 120,
      loadAvg1m: 1.234,
      uptimeSeconds: 3600.9,
      collectedAt: "2026-12-18T10:00:00.000Z",
    });
    expect(clamped).toEqual({
      cpuPercent: 100,
      cpuCores: 8,
      memoryUsedMb: 4096,
      memoryTotalMb: 8192,
      memoryPercent: 0,
      diskUsedGb: 20.4,
      diskTotalGb: 100.1,
      diskPercent: 100,
      loadAvg1m: 1.23,
      uptimeSeconds: 3600,
      collectedAt: "2026-12-18T10:00:00.000Z",
    });

    expect(sanitizeDeviceMetrics(null)).toBeUndefined();
    expect(sanitizeDeviceMetrics({ cpuPercent: NaN, memoryTotalMb: 0 })).toBeUndefined();
  });
});
