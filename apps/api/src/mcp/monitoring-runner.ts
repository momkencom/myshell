import crypto from "node:crypto";
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import type { AlertRuleMetric, AlertRuleRecord, DeviceRecord, DeviceUpdatePackage, DeviceUpdateScanRecord } from "@myshell/contracts";
import { alertRules, db, deviceUpdateScans, monitoringAlerts, uptimeChecks } from "@myshell/database";
import { isPrivateOrLoopbackHost, validateServiceEndpointUrl } from "../proxy-security.js";
import { MyShellStore } from "../store/myshell.store.js";

export const MONITORING_SWEEP_INTERVAL_MS = 60_000;
const UPTIME_FETCH_TIMEOUT_MS = 5_000;

export function mapAlertRuleRow(row: typeof alertRules.$inferSelect): AlertRuleRecord {
  return {
    id: row.id,
    name: row.name,
    deviceId: row.deviceId,
    metric: row.metric as AlertRuleMetric,
    threshold: row.threshold,
    severity: row.severity as "info" | "warning" | "critical",
    enabled: row.enabled,
    lastTriggeredAt: row.lastTriggeredAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapUpdateScanRow(row: typeof deviceUpdateScans.$inferSelect): DeviceUpdateScanRecord {
  let packages: DeviceUpdatePackage[] = [];
  try {
    const parsed = JSON.parse(row.packagesJson) as unknown;
    if (Array.isArray(parsed)) packages = parsed as DeviceUpdatePackage[];
  } catch {
    packages = [];
  }
  return {
    id: row.id,
    deviceId: row.deviceId,
    manager: row.manager,
    pendingCount: row.pendingCount,
    securityCount: row.securityCount,
    packages,
    status: (row.status === "ok" || row.status === "unavailable" || row.status === "error"
      ? row.status
      : "error"),
    scannedAt: row.scannedAt,
    error: row.error,
  };
}

async function openOrReuseAlert(params: {
  userUid: string;
  deviceId: string | null;
  deviceName: string | null;
  source: string;
  severity: string;
  title: string;
  message: string;
}): Promise<boolean> {
  const existing = await db
    .select()
    .from(monitoringAlerts)
    .where(
      and(
        eq(monitoringAlerts.userUid, params.userUid),
        eq(monitoringAlerts.source, params.source),
        eq(monitoringAlerts.title, params.title),
        eq(monitoringAlerts.status, "open"),
      ),
    )
    .limit(1);
  if (existing[0]) return false;

  const now = new Date().toISOString();
  await db.insert(monitoringAlerts).values({
    id: `alt-${crypto.randomBytes(6).toString("hex")}`,
    userUid: params.userUid,
    deviceId: params.deviceId,
    deviceName: params.deviceName,
    source: params.source,
    severity: params.severity,
    title: params.title,
    message: params.message,
    status: "open",
    createdAt: now,
    clearedAt: null,
  });
  return true;
}

async function clearMatchingAlerts(params: {
  userUid: string;
  source: string;
  title: string;
}): Promise<number> {
  const now = new Date().toISOString();
  const cleared = await db
    .update(monitoringAlerts)
    .set({ status: "cleared", clearedAt: now })
    .where(
      and(
        eq(monitoringAlerts.userUid, params.userUid),
        eq(monitoringAlerts.source, params.source),
        eq(monitoringAlerts.title, params.title),
        eq(monitoringAlerts.status, "open"),
      ),
    )
    .returning();
  return cleared.length;
}

export interface UptimeProbeResult {
  check?: typeof uptimeChecks.$inferSelect;
  error?: string;
  statusCode?: number;
}

/**
 * Runs a single SSRF-safe HTTP HEAD probe for an uptime check, records status,
 * and opens/clears monitoring alerts automatically on state transitions.
 */
export async function runSingleUptimeCheck(
  uid: string,
  checkId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UptimeProbeResult> {
  const rows = await db
    .select()
    .from(uptimeChecks)
    .where(and(eq(uptimeChecks.userUid, uid), eq(uptimeChecks.id, checkId)))
    .limit(1);
  const check = rows[0];
  if (!check) return { error: "check-not-found", statusCode: 404 };

  const validated = validateServiceEndpointUrl(check.targetUrl, "direct-http");
  if (!validated.ok || isPrivateOrLoopbackHost(validated.url.hostname)) {
    return { error: "unsafe-check-target", statusCode: 400 };
  }

  const start = Date.now();
  let status: "up" | "down" = "down";
  let httpCode: number | null = null;
  let lastError: string | null = null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), UPTIME_FETCH_TIMEOUT_MS);
    const res = await fetchImpl(validated.url.toString(), {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));
    httpCode = res.status;
    status = res.status >= 200 && res.status < 400 ? "up" : "down";
    if (status === "down") lastError = `HTTP ${res.status}`;
  } catch (error) {
    lastError = error instanceof Error ? error.message.slice(0, 200) : "request-failed";
  }

  const now = new Date().toISOString();
  const latency = Date.now() - start;
  const updated = await db
    .update(uptimeChecks)
    .set({
      lastStatus: status,
      lastStatusCode: httpCode,
      lastLatencyMs: latency,
      lastCheckedAt: now,
      lastError,
      updatedAt: now,
    })
    .where(and(eq(uptimeChecks.userUid, uid), eq(uptimeChecks.id, checkId)))
    .returning();

  const alertTitle = `Uptime down: ${check.name}`;
  if (status === "down") {
    await openOrReuseAlert({
      userUid: uid,
      deviceId: null,
      deviceName: null,
      source: `uptime:${check.id}`,
      severity: "critical",
      title: alertTitle,
      message: `${check.targetUrl} returned ${lastError ?? "unreachable"} (${latency}ms)`,
    });
  } else if (check.lastStatus === "down") {
    await clearMatchingAlerts({
      userUid: uid,
      source: `uptime:${check.id}`,
      title: alertTitle,
    });
  }

  return updated[0] ? { check: updated[0] } : { error: "check-not-found", statusCode: 404 };
}

/**
 * Evaluates enabled CPU, memory, and disk alert rules for a workspace's online devices.
 */
export async function evaluateAlertRulesForDevices(
  uid: string,
  devices: DeviceRecord[],
): Promise<{ triggered: number; cleared: number }> {
  const rules = await db
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.userUid, uid), eq(alertRules.enabled, true)));

  let triggered = 0;
  let cleared = 0;
  const now = new Date().toISOString();

  for (const rule of rules) {
    if (rule.metric === "uptime_down") continue;
    const targets = rule.deviceId
      ? devices.filter((d) => d.id === rule.deviceId)
      : devices;

    for (const device of targets) {
      if (device.status !== "online" || !device.metrics) continue;
      let value: number | undefined;
      if (rule.metric === "cpu") value = device.metrics.cpuPercent;
      else if (rule.metric === "memory") value = device.metrics.memoryPercent;
      else if (rule.metric === "disk") value = device.metrics.diskPercent;
      if (value === undefined || !Number.isFinite(value)) continue;

      const source = `rule:${rule.id}:${device.id}`;
      const title = `${rule.name} (${device.name})`;
      if (value >= rule.threshold) {
        const opened = await openOrReuseAlert({
          userUid: uid,
          deviceId: device.id,
          deviceName: device.name,
          source,
          severity: rule.severity,
          title,
          message: `${rule.metric.toUpperCase()} at ${value.toFixed(1)}% (threshold ${rule.threshold}%)`,
        });
        if (opened) {
          triggered += 1;
          await db
            .update(alertRules)
            .set({ lastTriggeredAt: now, updatedAt: now })
            .where(and(eq(alertRules.userUid, uid), eq(alertRules.id, rule.id)));
        }
      } else {
        const resolved = await clearMatchingAlerts({ userUid: uid, source, title });
        cleared += resolved;
      }
    }
  }

  return { triggered, cleared };
}

/**
 * Triggers a live OS package update scan via the connected agent and stores the result.
 */
export async function runOsUpdateScanForDevice(
  store: Pick<MyShellStore, "getDevice" | "dispatchMcpToolCall">,
  uid: string,
  deviceId: string,
  actor = "console",
): Promise<{ scan?: DeviceUpdateScanRecord; error?: string; statusCode?: number }> {
  const device = await store.getDevice(uid, deviceId);
  if (!device) return { error: "device-not-found", statusCode: 404 };
  if (device.status !== "online") return { error: "device-offline", statusCode: 409 };

  const res = await store.dispatchMcpToolCall(uid, {
    deviceId: device.id,
    toolName: "system.updates",
    toolGroup: "monitoring",
    risk: "read",
    actor,
    source: "console",
  });

  const now = new Date().toISOString();
  let manager = "unknown";
  let pendingCount = 0;
  let securityCount = 0;
  let packages: DeviceUpdatePackage[] = [];
  let status: "ok" | "unavailable" | "error" = res.allowed ? "ok" : "error";
  let errorMsg: string | null = res.allowed ? null : res.reason;

  if (res.allowed && res.output) {
    try {
      const parsed = JSON.parse(res.output) as {
        manager?: string;
        pendingCount?: number;
        securityCount?: number;
        packages?: DeviceUpdatePackage[];
        status?: "ok" | "unavailable" | "error";
        error?: string;
      };
      manager = typeof parsed.manager === "string" ? parsed.manager : "unknown";
      pendingCount = typeof parsed.pendingCount === "number" ? parsed.pendingCount : 0;
      securityCount = typeof parsed.securityCount === "number" ? parsed.securityCount : 0;
      packages = Array.isArray(parsed.packages) ? parsed.packages.slice(0, 100) : [];
      status = parsed.status === "ok" || parsed.status === "unavailable" ? parsed.status : "error";
      errorMsg = parsed.error ?? null;
    } catch {
      status = "error";
      errorMsg = "invalid-scan-payload";
    }
  }

  const record = {
    id: `upd-${crypto.randomBytes(6).toString("hex")}`,
    userUid: uid,
    deviceId: device.id,
    manager,
    pendingCount,
    securityCount,
    packagesJson: JSON.stringify(packages),
    status,
    scannedAt: now,
    error: errorMsg,
  };
  await db.insert(deviceUpdateScans).values(record);

  if (securityCount > 0) {
    await openOrReuseAlert({
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      source: `updates:${device.id}`,
      severity: "warning",
      title: `Security updates available: ${device.name}`,
      message: `${securityCount} security update(s) (${pendingCount} total) detected via ${manager}.`,
    });
  } else if (status === "ok" && securityCount === 0) {
    await clearMatchingAlerts({
      userUid: uid,
      source: `updates:${device.id}`,
      title: `Security updates available: ${device.name}`,
    });
  }

  return { scan: mapUpdateScanRow(record) };
}

export async function listLatestUpdateScans(uid: string): Promise<DeviceUpdateScanRecord[]> {
  const rows = await db
    .select()
    .from(deviceUpdateScans)
    .where(eq(deviceUpdateScans.userUid, uid))
    .orderBy(desc(deviceUpdateScans.scannedAt))
    .limit(200);
  const seen = new Set<string>();
  const latest: DeviceUpdateScanRecord[] = [];
  for (const row of rows) {
    if (seen.has(row.deviceId)) continue;
    seen.add(row.deviceId);
    latest.push(mapUpdateScanRow(row));
  }
  return latest;
}

@Injectable()
export class MonitoringSchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => {
      void this.sweep().catch((error: unknown) => {
        console.error("Scheduled monitoring sweep failed", error);
      });
    }, MONITORING_SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async sweep(nowMs = Date.now()): Promise<{ checksRun: number; rulesEvaluated: number }> {
    if (this.running) return { checksRun: 0, rulesEvaluated: 0 };
    this.running = true;
    let checksRun = 0;
    let rulesEvaluated = 0;
    try {
      const checks = await db.select().from(uptimeChecks).limit(200);
      for (const check of checks) {
        const lastMs = check.lastCheckedAt ? Date.parse(check.lastCheckedAt) : 0;
        const intervalMs = Math.max(60, check.intervalSeconds || 300) * 1000;
        if (nowMs - lastMs >= intervalMs) {
          await runSingleUptimeCheck(check.userUid, check.id);
          checksRun += 1;
        }
      }

      const activeRules = await db
        .select({ userUid: alertRules.userUid })
        .from(alertRules)
        .where(eq(alertRules.enabled, true));
      const userUids = [...new Set(activeRules.map((r) => r.userUid))];
      for (const uid of userUids) {
        const devices = await this.store.listDevices(uid);
        await evaluateAlertRulesForDevices(uid, devices);
        rulesEvaluated += 1;
      }
    } finally {
      this.running = false;
    }
    return { checksRun, rulesEvaluated };
  }
}
