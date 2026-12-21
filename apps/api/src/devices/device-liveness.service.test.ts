import { describe, expect, it, vi } from "vitest";
import {
  DEVICE_HEARTBEAT_TIMEOUT_MS,
  DEVICE_LIVENESS_SWEEP_INTERVAL_MS,
  DeviceLivenessService,
} from "./device-liveness.service.js";
import type { MyShellStore } from "../store/myshell.store.js";

describe("DeviceLivenessService", () => {
  it("marks devices offline using a 90-second heartbeat cutoff", async () => {
    const markStaleDevicesOffline = vi.fn().mockResolvedValue(2);
    const service = new DeviceLivenessService({
      markStaleDevicesOffline,
    } as unknown as MyShellStore);
    const now = Date.parse("2026-12-15T12:00:00.000Z");

    await expect(service.sweepStaleDevices(now)).resolves.toBe(2);
    expect(markStaleDevicesOffline).toHaveBeenCalledWith(
      new Date(now - DEVICE_HEARTBEAT_TIMEOUT_MS).toISOString(),
    );
  });

  it("prevents overlapping sweeps", async () => {
    let finish: ((value: number) => void) | undefined;
    const markStaleDevicesOffline = vi.fn(() => new Promise<number>((resolve) => {
      finish = resolve;
    }));
    const service = new DeviceLivenessService({
      markStaleDevicesOffline,
    } as unknown as MyShellStore);

    const first = service.sweepStaleDevices(1_000_000);
    await expect(service.sweepStaleDevices(1_000_001)).resolves.toBe(0);
    expect(markStaleDevicesOffline).toHaveBeenCalledTimes(1);
    finish?.(1);
    await expect(first).resolves.toBe(1);
  });

  it("schedules and clears the liveness sweep timer", () => {
    vi.useFakeTimers();
    const service = new DeviceLivenessService({
      markStaleDevicesOffline: vi.fn().mockResolvedValue(0),
    } as unknown as MyShellStore);

    service.onModuleInit();
    expect(vi.getTimerCount()).toBe(2);
    vi.advanceTimersByTime(DEVICE_LIVENESS_SWEEP_INTERVAL_MS);
    service.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
