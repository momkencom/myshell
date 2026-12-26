import type { DeviceMetricsRecord } from "@myshell/contracts";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

/** Validate and clamp untrusted telemetry before it is persisted by the API. */
export function sanitizeDeviceMetrics(raw: unknown): DeviceMetricsRecord | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const input = raw as Record<string, unknown>;
  const cpuPercent = Number(input.cpuPercent);
  const memoryUsedMb = Number(input.memoryUsedMb);
  const memoryTotalMb = Number(input.memoryTotalMb);
  const memoryPercent = Number(input.memoryPercent);
  if (
    !Number.isFinite(cpuPercent) ||
    !Number.isFinite(memoryUsedMb) ||
    !Number.isFinite(memoryTotalMb) ||
    !Number.isFinite(memoryPercent) ||
    memoryTotalMb <= 0
  ) {
    return undefined;
  }

  const out: DeviceMetricsRecord = {
    cpuPercent: clampPercent(cpuPercent),
    memoryUsedMb: Math.max(0, Math.round(memoryUsedMb)),
    memoryTotalMb: Math.max(1, Math.round(memoryTotalMb)),
    memoryPercent: clampPercent(memoryPercent),
    collectedAt:
      typeof input.collectedAt === "string" && !Number.isNaN(Date.parse(input.collectedAt))
        ? input.collectedAt
        : new Date().toISOString(),
  };

  if (input.cpuCores !== undefined) {
    const cpuCores = Number(input.cpuCores);
    if (Number.isFinite(cpuCores) && cpuCores > 0 && cpuCores <= 4096) {
      out.cpuCores = Math.round(cpuCores);
    }
  }
  if (input.diskUsedGb !== undefined) {
    const diskUsedGb = Number(input.diskUsedGb);
    if (Number.isFinite(diskUsedGb) && diskUsedGb >= 0) {
      out.diskUsedGb = Math.round(diskUsedGb * 10) / 10;
    }
  }
  if (input.diskTotalGb !== undefined) {
    const diskTotalGb = Number(input.diskTotalGb);
    if (Number.isFinite(diskTotalGb) && diskTotalGb > 0) {
      out.diskTotalGb = Math.round(diskTotalGb * 10) / 10;
    }
  }
  if (input.diskPercent !== undefined) {
    const diskPercent = Number(input.diskPercent);
    if (Number.isFinite(diskPercent)) out.diskPercent = clampPercent(diskPercent);
  }
  if (input.loadAvg1m !== undefined) {
    const loadAvg1m = Number(input.loadAvg1m);
    if (Number.isFinite(loadAvg1m) && loadAvg1m >= 0) {
      out.loadAvg1m = Math.round(loadAvg1m * 100) / 100;
    }
  }
  if (input.uptimeSeconds !== undefined) {
    const uptimeSeconds = Number(input.uptimeSeconds);
    if (Number.isFinite(uptimeSeconds) && uptimeSeconds >= 0) {
      out.uptimeSeconds = Math.floor(uptimeSeconds);
    }
  }
  return out;
}
