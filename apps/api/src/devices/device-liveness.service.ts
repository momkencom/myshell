import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { MyShellStore } from "../store/myshell.store.js";
import { refreshDueAdminMarketplaceMcpTools, ADMIN_MCP_REFRESH_INTERVAL_MS } from "../services/dynamic-marketplace.js";

export const DEVICE_HEARTBEAT_TIMEOUT_MS = 90_000;
export const DEVICE_LIVENESS_SWEEP_INTERVAL_MS = 30_000;

@Injectable()
export class DeviceLivenessService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private mcpRefreshTimer: NodeJS.Timeout | undefined;
  private mcpRefreshRunning = false;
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
    void this.refreshMarketplaceMcpTools().catch((error: unknown) => {
      console.error("Initial MCP marketplace refresh failed", error);
    });
    this.mcpRefreshTimer = setInterval(() => {
      void this.refreshMarketplaceMcpTools().catch((error: unknown) => {
        console.error("Scheduled MCP marketplace refresh failed", error);
      });
    }, ADMIN_MCP_REFRESH_INTERVAL_MS);
    this.mcpRefreshTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.mcpRefreshTimer) clearInterval(this.mcpRefreshTimer);
    this.timer = undefined;
    this.mcpRefreshTimer = undefined;
  }

  async refreshMarketplaceMcpTools() {
    if (this.mcpRefreshRunning) return { checked: 0, refreshed: 0, failed: 0, skipped: 1 };
    this.mcpRefreshRunning = true;
    try {
      return await refreshDueAdminMarketplaceMcpTools();
    } finally {
      this.mcpRefreshRunning = false;
    }
  }

  async sweepStaleDevices(now = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const cutoff = new Date(now - DEVICE_HEARTBEAT_TIMEOUT_MS).toISOString();
      return await this.store.markStaleDevicesOffline(cutoff);
    } finally {
      this.running = false;
    }
  }
}
