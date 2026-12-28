import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { listScheduledMcpServers } from "@myshell/database";
import { MyShellStore } from "../store/myshell.store.js";
import { pingRemoteMcpServer } from "./mcp-registry.service.js";

export const MCP_HEALTH_SWEEP_INTERVAL_MS = 60_000;
const MAX_CONCURRENT_CHECKS = 4;

@Injectable()
export class McpHealthSchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.runDueChecks();
    }, MCP_HEALTH_SWEEP_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private resolveCredential = async (uid: string, ref: string) =>
    ref.startsWith("vault:/")
      ? this.store.getDecryptedVaultSecretByPath(uid, ref)
      : this.store.getDecryptedVaultSecret(uid, ref);

  async runDueChecks(nowMs = Date.now()): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const scheduled = listScheduledMcpServers();
      const due = scheduled.filter((server) => {
        if (!server.enabled || server.pingIntervalMinutes <= 0) return false;
        if (!server.lastHealthAt) return true;
        const lastMs = Date.parse(server.lastHealthAt);
        if (!Number.isFinite(lastMs)) return true;
        return nowMs - lastMs >= server.pingIntervalMinutes * 60_000;
      });
      if (due.length === 0) return 0;

      let cursor = 0;
      let checked = 0;
      const workers = Array.from({ length: Math.min(MAX_CONCURRENT_CHECKS, due.length) }, async () => {
        while (cursor < due.length) {
          const idx = cursor;
          cursor += 1;
          const server = due[idx]!;
          try {
            await pingRemoteMcpServer(server.userUid, server.id, this.resolveCredential, "scheduled");
            checked += 1;
          } catch {
            // Individual server failure is recorded by pingRemoteMcpServer.
          }
        }
      });
      await Promise.all(workers);
      return checked;
    } finally {
      this.sweeping = false;
    }
  }
}
