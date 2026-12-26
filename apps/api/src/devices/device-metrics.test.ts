import { describe, expect, it } from "vitest";
import { sanitizeDeviceMetrics } from "./device-metrics.js";

describe("sanitizeDeviceMetrics", () => {
  it("rejects incomplete or non-finite telemetry", () => {
    expect(sanitizeDeviceMetrics(null)).toBeUndefined();
    expect(sanitizeDeviceMetrics({ cpuPercent: "NaN" })).toBeUndefined();
    expect(sanitizeDeviceMetrics({ cpuPercent: 1, memoryUsedMb: 1, memoryTotalMb: 0, memoryPercent: 1 })).toBeUndefined();
  });

  it("clamps percentages and normalizes optional metrics", () => {
    const result = sanitizeDeviceMetrics({
      cpuPercent: 140,
      memoryUsedMb: -2,
      memoryTotalMb: 1024.4,
      memoryPercent: -4,
      cpuCores: 8.6,
      diskUsedGb: 4.26,
      diskTotalGb: 10.04,
      diskPercent: 130,
      loadAvg1m: 1.237,
      uptimeSeconds: 10.9,
      collectedAt: "2026-12-26T00:00:00.000Z",
    });
    expect(result).toMatchObject({
      cpuPercent: 100,
      memoryUsedMb: 0,
      memoryTotalMb: 1024,
      memoryPercent: 0,
      cpuCores: 9,
      diskUsedGb: 4.3,
      diskTotalGb: 10,
      diskPercent: 100,
      loadAvg1m: 1.24,
      uptimeSeconds: 10,
    });
  });
});
