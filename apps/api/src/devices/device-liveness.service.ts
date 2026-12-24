import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { MyShellStore } from "../store/myshell.store.js";

export const DEVICE_HEARTBEAT_TIMEOUT_MS = 90_000;
export const DEVICE_LIVENESS_SWEEP_INTERVAL_MS = 30_000;

@Injectable()
export class DeviceLivenessService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  onModuleInit(): void {
    void this.sweepStaleDevices().catch((error: unknown) => {
      console.error("Initial device liveness sweep failed", error);
    });
    this.timer = setInterval(() => {
      void this.sweepStaleDevices().catch((error: unknown) => {
        console.error("Scheduled device liveness sweep failed", error);
      });
    }, DEVICE_LIVENESS_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async sweepStaleDevices(now = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const cutoff = new Date(now - DEVICE_HEARTBEAT_TIMEOUT_MS).toISOString();
      const markedOffline = await this.store.markStaleDevicesOffline(cutoff);
      if (typeof (this.store as { pingConnectedAgents?: () => Promise<number> }).pingConnectedAgents === "function") {
        await this.store.pingConnectedAgents();
      }
      return markedOffline;
    } finally {
      this.running = false;
    }
  }
}
