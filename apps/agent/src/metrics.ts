import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DeviceMetricsRecord } from "@myshell/contracts";

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

let previousCpuSnapshot: CpuTimesSnapshot | null = null;

function readCpuTimes(): CpuTimesSnapshot {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.irq +
      cpu.times.idle;
  }
  return { idle, total };
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function computeCpuPercent(cpuCores: number, loadAvg1m: number): number {
  const current = readCpuTimes();
  if (previousCpuSnapshot) {
    const totalDelta = current.total - previousCpuSnapshot.total;
    const idleDelta = current.idle - previousCpuSnapshot.idle;
    previousCpuSnapshot = current;
    if (totalDelta > 0) {
      return clampPercent(((totalDelta - idleDelta) / totalDelta) * 100);
    }
  } else {
    previousCpuSnapshot = current;
  }
  if (cpuCores > 0 && loadAvg1m > 0) {
    return clampPercent((loadAvg1m / cpuCores) * 100);
  }
  if (current.total > 0) {
    return clampPercent(((current.total - current.idle) / current.total) * 100);
  }
  return 0;
}

async function readRootDiskUsage(): Promise<{
  diskUsedGb?: number;
  diskTotalGb?: number;
  diskPercent?: number;
}> {
  if (typeof fs.statfs !== "function") return {};
  try {
    const target = process.platform === "win32" ? path.parse(process.cwd()).root : "/";
    const stats = await fs.statfs(target);
    const blockSize = Number(stats.bsize);
    const totalBlocks = Number(stats.blocks);
    const availableBlocks = Number(stats.bavail);
    if (
      !Number.isFinite(blockSize) ||
      !Number.isFinite(totalBlocks) ||
      !Number.isFinite(availableBlocks) ||
      blockSize <= 0 ||
      totalBlocks <= 0
    ) {
      return {};
    }
    const totalBytes = totalBlocks * blockSize;
    const freeBytes = Math.min(totalBytes, Math.max(0, availableBlocks * blockSize));
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const gb = 1024 * 1024 * 1024;
    return {
      diskTotalGb: Math.round((totalBytes / gb) * 10) / 10,
      diskUsedGb: Math.round((usedBytes / gb) * 10) / 10,
      diskPercent: clampPercent((usedBytes / totalBytes) * 100),
    };
  } catch {
    return {};
  }
}

/** Collect real host CPU, memory, load, uptime, and root disk utilization. */
export async function collectHostMetrics(): Promise<DeviceMetricsRecord> {
  const cpuCores = os.cpus().length || 1;
  const loadAvg1m = Math.round((os.loadavg()[0] ?? 0) * 100) / 100;
  const cpuPercent = computeCpuPercent(cpuCores, loadAvg1m);

  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const mb = 1024 * 1024;
  const memoryTotalMb = Math.max(1, Math.round(totalBytes / mb));
  const memoryUsedMb = Math.min(memoryTotalMb, Math.max(0, Math.round(usedBytes / mb)));
  const memoryPercent = totalBytes > 0 ? clampPercent((usedBytes / totalBytes) * 100) : 0;

  const disk = await readRootDiskUsage();

  return {
    cpuPercent,
    cpuCores,
    memoryUsedMb,
    memoryTotalMb,
    memoryPercent,
    ...(disk.diskUsedGb !== undefined ? { diskUsedGb: disk.diskUsedGb } : {}),
    ...(disk.diskTotalGb !== undefined ? { diskTotalGb: disk.diskTotalGb } : {}),
    ...(disk.diskPercent !== undefined ? { diskPercent: disk.diskPercent } : {}),
    loadAvg1m,
    uptimeSeconds: Math.max(0, Math.floor(os.uptime())),
    collectedAt: new Date().toISOString(),
  };
}

/** Validate and clamp untrusted telemetry payloads before persistence. */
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
    if (Number.isFinite(diskPercent)) {
      out.diskPercent = clampPercent(diskPercent);
    }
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
