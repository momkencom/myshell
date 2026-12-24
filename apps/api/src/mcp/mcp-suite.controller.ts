import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq, gte } from "drizzle-orm";
import {
  activeTunnels,
  alertRules,
  auditEvents,
  backupArchives,
  backupJobs,
  db,
  desktopSessions,
  deviceMetricsHistory,
  interactiveSessions,
  internalWebLinks,
  monitoringAlerts,
  readOnlyDatabases,
  serverCosts,
  uptimeChecks,
} from "@myshell/database";
import {
  computeNextBackupRunAt,
  MCP_SUITE_SCOPES,
  redactSensitiveOutput,
  TERMALIN_MCP_PARITY_CATALOG,
  validateBackupEngine,
  validateDatabaseEngine,
  validateTunnelPort,
  validateTunnelTtlMinutes,
  validateWebLinkUrl,
} from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { isPrivateOrLoopbackHost, validateServiceEndpointUrl } from "../proxy-security.js";
import { MyShellStore } from "../store/myshell.store.js";
import {
  listLatestUpdateScans,
  mapAlertRuleRow,
  runOsUpdateScanForDevice,
  runSingleUptimeCheck,
} from "./monitoring-runner.js";
import {
  deleteBackupArchiveById,
  executeBackupArchiveNow,
  runBackupJobNow,
  verifyBackupArchiveById,
} from "./backup-runner.js";
import { recordDeviceMetricsSample } from "./mcp-suite-executor.js";
import {
  inspectDatabaseTableSchema,
  inspectDatabaseTables,
  listReadOnlyDatabaseConnections,
  runReadOnlyDatabaseQuery,
  testDatabaseConnection,
  WORKSPACE_SQLITE_CONNECTION_ID,
} from "./read-only-db.js";
import {
  closeTunnelBroker,
  getTunnelStatusDetails,
  openLocalTunnelBroker,
  probeTunnelTarget,
} from "./tunnel-broker.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/mcp-suite")
export class McpSuiteController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("catalog")
  getCatalog() {
    const byPhase = { A: 0, B: 0, C: 0, D: 0 };
    const byEffect = { read: 0, change: 0 };
    const byCategory: Record<string, number> = {};
    for (const tool of TERMALIN_MCP_PARITY_CATALOG) {
      byPhase[tool.phase] += 1;
      byEffect[tool.effect] += 1;
      byCategory[tool.category] = (byCategory[tool.category] ?? 0) + 1;
    }
    return {
      totalParityTools: TERMALIN_MCP_PARITY_CATALOG.length,
      scopes: [...MCP_SUITE_SCOPES],
      summary: { byPhase, byEffect, byCategory },
      tools: TERMALIN_MCP_PARITY_CATALOG,
    };
  }

  @Get("monitoring")
  async getMonitoring(@CurrentUid() uid: string) {
    const devices = await this.store.listDevices(uid);
    for (const dev of devices.slice(0, 5)) {
      if (dev.status === "online" && dev.metrics) {
        const existing = await db
          .select({ collectedAt: deviceMetricsHistory.collectedAt })
          .from(deviceMetricsHistory)
          .where(and(eq(deviceMetricsHistory.userUid, uid), eq(deviceMetricsHistory.deviceId, dev.id)))
          .orderBy(desc(deviceMetricsHistory.collectedAt))
          .limit(1);
        const lastTs = existing[0]?.collectedAt ? Date.parse(existing[0].collectedAt) : 0;
        if (!lastTs || Date.now() - lastTs > 60_000) {
          await recordDeviceMetricsSample(uid, dev);
        }
      }
    }

    const [alerts, checks, history] = await Promise.all([
      db
        .select()
        .from(monitoringAlerts)
        .where(eq(monitoringAlerts.userUid, uid))
        .orderBy(desc(monitoringAlerts.createdAt))
        .limit(100),
      db
        .select()
        .from(uptimeChecks)
        .where(eq(uptimeChecks.userUid, uid))
        .orderBy(desc(uptimeChecks.updatedAt))
        .limit(100),
      db
        .select()
        .from(deviceMetricsHistory)
        .where(eq(deviceMetricsHistory.userUid, uid))
        .orderBy(desc(deviceMetricsHistory.collectedAt))
        .limit(60),
    ]);
    return { alerts, checks, history };
  }

  @Post("alerts")
  async createAlert(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      severity?: "info" | "warning" | "critical";
      title?: string;
      message?: string;
    },
  ) {
    const title = body?.title?.trim();
    if (!title) throw new BadRequestException({ error: "alert-title-required" });
    const device = body.deviceId ? await this.store.getDevice(uid, body.deviceId) : undefined;
    const severity =
      body.severity === "info" || body.severity === "critical" ? body.severity : "warning";
    const record = {
      id: `alt-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device?.id ?? null,
      deviceName: device?.name ?? null,
      source: "manual",
      severity,
      title: title.slice(0, 140),
      message: (body.message ?? "").trim().slice(0, 500),
      status: "open",
      createdAt: new Date().toISOString(),
      clearedAt: null,
    };
    await db.insert(monitoringAlerts).values(record);
    return { alert: record };
  }

  @Post("alerts/:id/clear")
  async clearAlert(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .update(monitoringAlerts)
      .set({ status: "cleared", clearedAt: new Date().toISOString() })
      .where(and(eq(monitoringAlerts.userUid, uid), eq(monitoringAlerts.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "alert-not-found" });
    return { alert: rows[0] };
  }

  @Post("checks")
  async createCheck(
    @CurrentUid() uid: string,
    @Body() body: { name?: string; targetUrl?: string; intervalSeconds?: number },
  ) {
    const name = body?.name?.trim();
    const rawUrl = body?.targetUrl?.trim() ?? "";
    if (!name) throw new BadRequestException({ error: "check-name-required" });
    const validated = validateServiceEndpointUrl(rawUrl, "direct-http");
    if (!validated.ok) throw new BadRequestException({ error: validated.error });
    const now = new Date().toISOString();
    const intervalSeconds = Math.max(60, Math.min(86_400, Math.floor(Number(body.intervalSeconds) || 300)));
    const record = {
      id: `chk-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      name: name.slice(0, 120),
      targetUrl: validated.url.toString(),
      kind: "http",
      intervalSeconds,
      lastStatus: "unknown",
      lastStatusCode: null,
      lastLatencyMs: null,
      lastCheckedAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(uptimeChecks).values(record);
    return { check: record };
  }

  @Post("checks/:id/run")
  async runCheck(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await runSingleUptimeCheck(uid, id);
    if (res.error) {
      if (res.statusCode === 404) throw new NotFoundException({ error: res.error });
      throw new BadRequestException({ error: res.error });
    }
    return { check: res.check };
  }

  @Delete("checks/:id")
  async deleteCheck(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .delete(uptimeChecks)
      .where(and(eq(uptimeChecks.userUid, uid), eq(uptimeChecks.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "check-not-found" });
    return { deleted: true, id };
  }

  @Get("alert-rules")
  async listAlertRules(@CurrentUid() uid: string) {
    const rows = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.userUid, uid))
      .orderBy(desc(alertRules.createdAt));
    return { rules: rows.map(mapAlertRuleRow) };
  }

  @Post("alert-rules")
  async createAlertRule(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      deviceId?: string | null;
      metric?: string;
      threshold?: number;
      severity?: string;
      enabled?: boolean;
    },
  ) {
    const name = body?.name?.trim();
    if (!name) throw new BadRequestException({ error: "rule-name-required" });
    const metric = body?.metric;
    if (metric !== "cpu" && metric !== "memory" && metric !== "disk" && metric !== "uptime_down") {
      throw new BadRequestException({ error: "invalid-alert-metric" });
    }
    const severity = body?.severity === "info" || body?.severity === "critical" ? body.severity : "warning";
    const threshold = Math.max(1, Math.min(100, Number(body?.threshold) || 85));
    const deviceId = typeof body?.deviceId === "string" && body.deviceId.trim() ? body.deviceId.trim() : null;
    const now = new Date().toISOString();
    const record = {
      id: `rul-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      name: name.slice(0, 120),
      deviceId,
      metric,
      threshold,
      severity,
      enabled: body?.enabled !== false,
      lastTriggeredAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(alertRules).values(record);
    return { rule: mapAlertRuleRow(record) };
  }

  @Delete("alert-rules/:id")
  async deleteAlertRule(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .delete(alertRules)
      .where(and(eq(alertRules.userUid, uid), eq(alertRules.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "rule-not-found" });
    return { deleted: true, id };
  }

  @Get("updates")
  async listUpdateScans(@CurrentUid() uid: string) {
    const scans = await listLatestUpdateScans(uid);
    return { scans };
  }

  @Post("updates/:deviceId/scan")
  async scanDeviceUpdates(@CurrentUid() uid: string, @Param("deviceId") deviceId: string) {
    const result = await runOsUpdateScanForDevice(this.store, uid, deviceId);
    if (result.error) {
      if (result.statusCode === 404) throw new NotFoundException({ error: result.error });
      throw new BadRequestException({ error: result.error });
    }
    return { scan: result.scan };
  }

  @Get("costs")
  async listCosts(@CurrentUid() uid: string) {
    const rows = await db
      .select()
      .from(serverCosts)
      .where(eq(serverCosts.userUid, uid))
      .orderBy(desc(serverCosts.updatedAt));
    const totalsByCurrency: Record<string, number> = {};
    for (const row of rows) {
      const monthly = row.billingCycle === "yearly" ? row.monthlyAmount / 12 : row.monthlyAmount;
      totalsByCurrency[row.currency] = Number(((totalsByCurrency[row.currency] ?? 0) + monthly).toFixed(2));
    }
    return { costs: rows, totalsByCurrency };
  }

  @Post("costs")
  async createCost(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      label?: string;
      provider?: string;
      monthlyAmount?: number;
      currency?: string;
      billingCycle?: "monthly" | "yearly";
      renewalNote?: string;
    },
  ) {
    const label = body?.label?.trim();
    const amount = Number(body?.monthlyAmount);
    if (!label) throw new BadRequestException({ error: "cost-label-required" });
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
      throw new BadRequestException({ error: "invalid-amount" });
    }
    const currency = (body.currency ?? "USD").trim().toUpperCase().slice(0, 6) || "USD";
    const now = new Date().toISOString();
    const record = {
      id: `cost-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: body.deviceId?.trim() || null,
      label: label.slice(0, 120),
      provider: (body.provider ?? "").trim().slice(0, 80),
      monthlyAmount: Number(amount.toFixed(2)),
      currency,
      billingCycle: body.billingCycle === "yearly" ? "yearly" : "monthly",
      renewalNote: body.renewalNote?.trim().slice(0, 140) || null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(serverCosts).values(record);
    return { cost: record };
  }

  @Delete("costs/:id")
  async deleteCost(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .delete(serverCosts)
      .where(and(eq(serverCosts.userUid, uid), eq(serverCosts.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "cost-not-found" });
    return { deleted: true, id };
  }

  @Get("web-links")
  async listWebLinks(@CurrentUid() uid: string) {
    const links = await db
      .select()
      .from(internalWebLinks)
      .where(eq(internalWebLinks.userUid, uid))
      .orderBy(desc(internalWebLinks.updatedAt));
    return { links };
  }

  @Post("web-links")
  async createWebLink(
    @CurrentUid() uid: string,
    @Body() body: { name?: string; url?: string; deviceId?: string; category?: string; notes?: string },
  ) {
    const name = body?.name?.trim();
    if (!name) throw new BadRequestException({ error: "link-name-required" });
    const urlCheck = validateWebLinkUrl(body?.url ?? "");
    if (!urlCheck.ok) throw new BadRequestException({ error: urlCheck.reason });
    const now = new Date().toISOString();
    const record = {
      id: `lnk-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: body.deviceId?.trim() || null,
      name: name.slice(0, 120),
      url: urlCheck.url,
      category: (body.category ?? "internal").trim().slice(0, 48),
      notes: (body.notes ?? "").trim().slice(0, 400),
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(internalWebLinks).values(record);
    return { link: record };
  }

  @Patch("web-links/:id")
  async updateWebLink(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { name?: string; url?: string; category?: string; notes?: string },
  ) {
    const updates: Partial<typeof internalWebLinks.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (body?.name?.trim()) updates.name = body.name.trim().slice(0, 120);
    if (body?.url !== undefined) {
      const urlCheck = validateWebLinkUrl(body.url);
      if (!urlCheck.ok) throw new BadRequestException({ error: urlCheck.reason });
      updates.url = urlCheck.url;
    }
    if (body?.category !== undefined) updates.category = body.category.trim().slice(0, 48);
    if (body?.notes !== undefined) updates.notes = body.notes.trim().slice(0, 400);
    const rows = await db
      .update(internalWebLinks)
      .set(updates)
      .where(and(eq(internalWebLinks.userUid, uid), eq(internalWebLinks.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "link-not-found" });
    return { link: rows[0] };
  }

  @Delete("web-links/:id")
  async deleteWebLink(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .delete(internalWebLinks)
      .where(and(eq(internalWebLinks.userUid, uid), eq(internalWebLinks.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "link-not-found" });
    return { deleted: true, id };
  }

  @Get("backups")
  async listBackups(@CurrentUid() uid: string) {
    const [jobs, archives] = await Promise.all([
      db.select().from(backupJobs).where(eq(backupJobs.userUid, uid)).orderBy(desc(backupJobs.updatedAt)),
      db.select().from(backupArchives).where(eq(backupArchives.userUid, uid)).orderBy(desc(backupArchives.createdAt)),
    ]);
    return { jobs, archives };
  }

  @Post("backups/jobs")
  async createBackupJob(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      name?: string;
      engine?: string;
      connectionId?: string;
      targetPath?: string;
      scheduleExpression?: string;
      encryptionRef?: string;
      retentionCount?: number;
    },
  ) {
    const deviceId = body?.deviceId?.trim();
    const name = body?.name?.trim();
    const engineCheck = validateBackupEngine(body?.engine ?? "filesystem");
    if (!engineCheck.ok) throw new BadRequestException({ error: engineCheck.reason });

    const connectionId = body?.connectionId?.trim() || null;
    let targetPath = body?.targetPath?.trim() ?? "";

    if (engineCheck.engine !== "filesystem" && connectionId) {
      const conns = await listReadOnlyDatabaseConnections(uid);
      const matched = conns.find((c) => c.id === connectionId);
      if (!matched) throw new NotFoundException({ error: "database-connection-not-found" });
      if (!targetPath) targetPath = `${matched.engine}:${matched.name}`;
    } else if (!targetPath) {
      throw new BadRequestException({ error: "device-name-and-path-required" });
    }

    if (!deviceId || !name) {
      throw new BadRequestException({ error: "device-name-and-path-required" });
    }
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    const now = new Date().toISOString();
    const record = {
      id: `bjob-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      name: name.slice(0, 120),
      engine: engineCheck.engine,
      connectionId,
      targetPath: targetPath.slice(0, 300),
      scheduleExpression: (body.scheduleExpression ?? "0 3 * * *").trim().slice(0, 64),
      encryptionRef: (body.encryptionRef ?? "vault:/backups/default-key").trim().slice(0, 160),
      retentionCount: Math.max(1, Math.min(90, Math.floor(Number(body.retentionCount) || 7))),
      status: "awaiting_confirmation",
      createdByActor: "workspace-owner",
      confirmedAt: null,
      lastRunAt: null,
      nextRunAt: null,
      lastArchiveId: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(backupJobs).values(record);
    return { job: record };
  }

  @Post("backups/jobs/:id/confirm")
  async confirmBackupJob(@CurrentUid() uid: string, @Param("id") id: string) {
    const existing = await db
      .select()
      .from(backupJobs)
      .where(and(eq(backupJobs.userUid, uid), eq(backupJobs.id, id)))
      .limit(1);
    const job = existing[0];
    if (!job) throw new NotFoundException({ error: "backup-job-not-found" });
    const now = new Date().toISOString();
    const nextRunAt = computeNextBackupRunAt(job.scheduleExpression);
    const rows = await db
      .update(backupJobs)
      .set({ status: "active", confirmedAt: now, nextRunAt, updatedAt: now })
      .where(and(eq(backupJobs.userUid, uid), eq(backupJobs.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "backup-job-not-found" });
    return { job: rows[0] };
  }

  @Post("backups/jobs/:id/run")
  async runBackupJob(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await runBackupJobNow({
      store: this.store,
      uid,
      jobId: id,
      actor: "workspace-owner",
    });
    if (!res.ok) {
      if (res.error === "backup-job-not-found") throw new NotFoundException({ error: res.error });
      throw new BadRequestException({ error: res.error });
    }
    return res;
  }

  @Post("backups/create")
  async createBackupArchive(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      engine?: string;
      connectionId?: string;
      targetPath?: string;
      jobId?: string;
      encryptionRef?: string;
      retentionCount?: number;
    },
  ) {
    const deviceId = body?.deviceId?.trim();
    if (!deviceId || (!body?.targetPath?.trim() && !body?.connectionId?.trim())) {
      throw new BadRequestException({ error: "device-and-path-required" });
    }
    const res = await executeBackupArchiveNow({
      store: this.store,
      uid,
      deviceId,
      actor: "workspace-owner",
      engine: body.engine ?? "filesystem",
      connectionId: body.connectionId,
      targetPath: body.targetPath,
      jobId: body.jobId,
      encryptionRef: body.encryptionRef ?? "vault:/backups/default-key",
      retentionCount: body.retentionCount,
    });
    if (!res.ok) {
      if (res.error === "device-not-found") throw new NotFoundException({ error: res.error });
      throw new BadRequestException({ error: res.error });
    }
    return res;
  }

  @Post("backups/archives/:id/verify")
  async verifyBackupArchive(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await verifyBackupArchiveById({
      store: this.store,
      uid,
      archiveId: id,
    });
    if (!res.ok) {
      if (res.error === "backup-archive-not-found") throw new NotFoundException({ error: res.error });
      throw new BadRequestException({ error: res.error });
    }
    return res;
  }

  @Delete("backups/archives/:id")
  async deleteBackupArchive(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await deleteBackupArchiveById({
      store: this.store,
      uid,
      archiveId: id,
    });
    if (!res.ok) throw new NotFoundException({ error: res.error });
    return res;
  }

  @Get("sessions")
  async listSessions(@CurrentUid() uid: string) {
    const sessions = await db
      .select()
      .from(interactiveSessions)
      .where(eq(interactiveSessions.userUid, uid))
      .orderBy(desc(interactiveSessions.lastActivityAt))
      .limit(100);
    return { sessions };
  }

  @Post("sessions")
  async createSession(
    @CurrentUid() uid: string,
    @Body() body: { deviceId?: string; kind?: string; program?: string; label?: string },
  ) {
    const deviceId = body?.deviceId?.trim();
    if (!deviceId) throw new BadRequestException({ error: "device-id-required" });
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    const now = new Date().toISOString();
    const record = {
      id: `ses-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      kind: body.kind === "interactive" || body.kind === "console_tab" ? body.kind : "persistent",
      program: (body.program ?? "shell").trim().slice(0, 48),
      label: (body.label ?? `${device.name} session`).trim().slice(0, 100),
      status: "open",
      outputBuffer: "",
      createdByActor: "workspace-owner",
      createdAt: now,
      lastActivityAt: now,
      closedAt: null,
    };
    await db.insert(interactiveSessions).values(record);
    return { session: record };
  }

  @Post("sessions/:id/close")
  async closeSession(@CurrentUid() uid: string, @Param("id") id: string) {
    const now = new Date().toISOString();
    const rows = await db
      .update(interactiveSessions)
      .set({ status: "closed", closedAt: now, lastActivityAt: now })
      .where(and(eq(interactiveSessions.userUid, uid), eq(interactiveSessions.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "session-not-found" });
    return { session: rows[0] };
  }

  @Get("tunnels")
  async listTunnels(@CurrentUid() uid: string) {
    const tunnels = await db
      .select()
      .from(activeTunnels)
      .where(eq(activeTunnels.userUid, uid))
      .orderBy(desc(activeTunnels.createdAt))
      .limit(100);
    const enriched = await Promise.all(
      tunnels.map(async (tunnel) => {
        if (tunnel.status !== "active") return tunnel;
        const details = await getTunnelStatusDetails(uid, tunnel.id);
        return details?.tunnel ?? tunnel;
      }),
    );
    return { tunnels: enriched };
  }

  @Post("tunnels")
  async createTunnel(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      localPort?: number;
      remotePort?: number;
      ttlMinutes?: number;
      protocol?: string;
    },
  ) {
    const deviceId = body?.deviceId?.trim();
    const localCheck = validateTunnelPort(body?.localPort ?? 0, { allowEphemeralZero: true });
    const remoteCheck = validateTunnelPort(body?.remotePort, { allowEphemeralZero: false });
    const ttlCheck = validateTunnelTtlMinutes(body?.ttlMinutes, 15);
    if (!deviceId) throw new BadRequestException({ error: "device-id-required" });
    if (!localCheck.ok) throw new BadRequestException({ error: localCheck.reason });
    if (!remoteCheck.ok) throw new BadRequestException({ error: remoteCheck.reason });
    if (!ttlCheck.ok) throw new BadRequestException({ error: ttlCheck.reason });

    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });

    const res = await openLocalTunnelBroker({
      uid,
      actor: "workspace-owner",
      device,
      relay: this.store.relay,
      localPort: localCheck.port,
      remotePort: remoteCheck.port,
      ttlMinutes: ttlCheck.ttlMinutes,
      protocol: body.protocol,
    });
    if (!res.ok) {
      throw new BadRequestException({ error: res.error });
    }
    return {
      tunnel: res.tunnel,
      targetReachable: res.targetReachable,
      probeLatencyMs: res.probeLatencyMs,
      ...(res.probeError ? { probeError: res.probeError } : {}),
    };
  }

  @Get("tunnels/:id/status")
  async getTunnelStatus(@CurrentUid() uid: string, @Param("id") id: string) {
    const details = await getTunnelStatusDetails(uid, id);
    if (!details) throw new NotFoundException({ error: "tunnel-not-found" });
    return details;
  }

  @Post("tunnels/:id/probe")
  async probeTunnel(@CurrentUid() uid: string, @Param("id") id: string) {
    const existing = await db
      .select({ deviceId: activeTunnels.deviceId })
      .from(activeTunnels)
      .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, id)))
      .limit(1);
    const device = existing[0] ? await this.store.getDevice(uid, existing[0].deviceId) : undefined;
    const res = await probeTunnelTarget({
      uid,
      tunnelId: id,
      relay: this.store.relay,
      device,
    });
    if (!res.ok) throw new NotFoundException({ error: res.error });
    return res;
  }

  @Post("tunnels/:id/close")
  async closeTunnel(@CurrentUid() uid: string, @Param("id") id: string) {
    const closed = await closeTunnelBroker(uid, id, this.store.relay, "closed");
    if (!closed) throw new NotFoundException({ error: "tunnel-not-found" });
    return { tunnel: closed };
  }

  @Get("desktop")
  async listDesktop(@CurrentUid() uid: string) {
    const sessions = await db
      .select({
        id: desktopSessions.id,
        deviceId: desktopSessions.deviceId,
        deviceName: desktopSessions.deviceName,
        label: desktopSessions.label,
        url: desktopSessions.url,
        status: desktopSessions.status,
        width: desktopSessions.width,
        height: desktopSessions.height,
        lastScreenshotBase64: desktopSessions.lastScreenshotBase64,
        lastScreenshotAt: desktopSessions.lastScreenshotAt,
        lastAction: desktopSessions.lastAction,
        createdAt: desktopSessions.createdAt,
        updatedAt: desktopSessions.updatedAt,
      })
      .from(desktopSessions)
      .where(eq(desktopSessions.userUid, uid))
      .orderBy(desc(desktopSessions.updatedAt))
      .limit(50);
    return { sessions };
  }

  @Post("desktop")
  async openDesktop(
    @CurrentUid() uid: string,
    @Body() body: { deviceId?: string; label?: string; url?: string; width?: number; height?: number },
  ) {
    const deviceId = body?.deviceId?.trim();
    if (!deviceId) throw new BadRequestException({ error: "device-id-required" });
    let validatedUrl: string | null = null;
    if (typeof body?.url === "string" && body.url.trim()) {
      const check = validateWebLinkUrl(body.url);
      if (!check.ok) throw new BadRequestException({ error: check.reason });
      validatedUrl = check.url;
    }
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    const now = new Date().toISOString();
    const record = {
      id: `dsk-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      label: (body.label ?? `${device.name} Desktop`).trim().slice(0, 100),
      url: validatedUrl,
      status: "ready",
      width: Math.max(320, Math.min(3840, Math.floor(Number(body.width) || 1280))),
      height: Math.max(240, Math.min(2160, Math.floor(Number(body.height) || 720))),
      lastScreenshotBase64: null as string | null,
      lastScreenshotAt: null as string | null,
      lastAction: "open",
      createdByActor: "workspace-owner",
      createdAt: now,
      updatedAt: now,
    };
    if (validatedUrl && device.status === "online") {
      const navRes = await this.store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "browser.navigate",
        toolGroup: "browser",
        risk: "read",
        actor: "workspace-owner",
        sessionId: record.id,
        url: validatedUrl,
        approvalGranted: true,
        source: "console",
      });
      if (navRes.allowed) {
        const shot = await this.store.dispatchMcpToolCall(uid, {
          deviceId: device.id,
          toolName: "browser.screenshot",
          toolGroup: "browser",
          risk: "read",
          actor: "workspace-owner",
          sessionId: record.id,
          url: validatedUrl,
          approvalGranted: true,
          source: "console",
        });
        if (shot.allowed && shot.imageBase64) {
          record.lastScreenshotBase64 = shot.imageBase64;
          record.lastScreenshotAt = now;
          record.lastAction = "screenshot";
        }
      }
    }
    await db.insert(desktopSessions).values(record);
    return { session: record };
  }

  @Post("desktop/:id/screenshot")
  async captureDesktopScreenshot(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { url?: string },
  ) {
    const rows = await db
      .select()
      .from(desktopSessions)
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, id)))
      .limit(1);
    const session = rows[0];
    if (!session) throw new NotFoundException({ error: "desktop-session-not-found" });

    let targetUrl = session.url ?? undefined;
    if (typeof body?.url === "string" && body.url.trim()) {
      const check = validateWebLinkUrl(body.url);
      if (!check.ok) throw new BadRequestException({ error: check.reason });
      targetUrl = check.url;
    }

    if (!targetUrl) {
      throw new BadRequestException({
        error: "desktop-session-url-required",
        message: "Configure a URL on this session to capture a live screenshot via the agent browser adapter.",
      });
    }

    const device = await this.store.getDevice(uid, session.deviceId);
    if (!device || device.status !== "online") {
      return {
        session,
        captureStatus: "agent-tunnel-offline",
        captured: false,
      };
    }

    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: session.deviceId,
      toolName: "browser.screenshot",
      toolGroup: "browser",
      risk: "read",
      actor: "workspace-owner",
      sessionId: session.id,
      url: targetUrl,
      approvalGranted: true,
      source: "console",
    });

    const now = new Date().toISOString();
    if (!res.allowed || !res.imageBase64) {
      return {
        session,
        captureStatus: res.reason || "agent-capture-unavailable",
        captured: false,
      };
    }

    const updated = await db
      .update(desktopSessions)
      .set({
        url: targetUrl,
        lastScreenshotBase64: res.imageBase64,
        lastScreenshotAt: now,
        lastAction: "screenshot",
        updatedAt: now,
      })
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, session.id)))
      .returning();

    return {
      session: updated[0] ?? session,
      captureStatus: "captured_via_agent",
      captured: true,
    };
  }

  @Post("desktop/:id/close")
  async closeDesktop(@CurrentUid() uid: string, @Param("id") id: string) {
    const rows = await db
      .update(desktopSessions)
      .set({ status: "closed", lastAction: "close", updatedAt: new Date().toISOString() })
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "desktop-session-not-found" });
    return { session: rows[0] };
  }

  // ── Vault-Backed Read-Only Databases & 30-Day History ──────────────────
  @Get("databases")
  async listDatabases(@CurrentUid() uid: string) {
    const connections = await listReadOnlyDatabaseConnections(uid);
    return { connections };
  }

  @Post("databases")
  async createDatabase(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      engine?: string;
      connectionString?: string;
      notes?: string;
    },
  ) {
    const name = body?.name?.trim();
    if (!name) throw new BadRequestException({ error: "database-name-required" });
    const engineCheck = validateDatabaseEngine(body?.engine);
    if (!engineCheck.ok) throw new BadRequestException({ error: engineCheck.reason });
    const rawConnection = body?.connectionString?.trim();
    if (!rawConnection || rawConnection.length > 2048) {
      throw new BadRequestException({ error: "connection-string-required" });
    }

    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "connection";
    const id = `db-${crypto.randomBytes(6).toString("hex")}`;
    const secret = await this.store.createVaultSecret(uid, {
      name: `db_${slug}_${id.slice(-4)}`,
      path: `/databases/${slug}-${id.slice(-4)}`,
      description: `Read-only ${engineCheck.engine} connection for ${name.slice(0, 80)}`,
      scope: "workspace",
      createdByActor: "workspace-owner",
      plaintextValue: rawConnection,
    });

    const now = new Date().toISOString();
    const record = {
      id,
      userUid: uid,
      name: name.slice(0, 120),
      engine: engineCheck.engine,
      vaultSecretId: secret.id,
      vaultSecretPath: secret.path,
      notes: (body.notes ?? "").trim().slice(0, 300),
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(readOnlyDatabases).values(record);
    return {
      connection: {
        id: record.id,
        name: record.name,
        engine: record.engine,
        readOnly: true,
        builtin: false,
        vaultSecretPath: record.vaultSecretPath,
        notes: record.notes,
        createdAt: record.createdAt,
      },
    };
  }

  @Delete("databases/:id")
  async deleteDatabase(@CurrentUid() uid: string, @Param("id") id: string) {
    if (id === WORKSPACE_SQLITE_CONNECTION_ID) {
      throw new BadRequestException({ error: "cannot-delete-builtin-database" });
    }
    const rows = await db
      .delete(readOnlyDatabases)
      .where(and(eq(readOnlyDatabases.userUid, uid), eq(readOnlyDatabases.id, id)))
      .returning();
    if (!rows[0]) throw new NotFoundException({ error: "database-connection-not-found" });
    return { deleted: true, id };
  }

  @Post("databases/:id/test")
  async testDatabase(@CurrentUid() uid: string, @Param("id") id: string) {
    const result = await testDatabaseConnection({ store: this.store, uid, connectionId: id });
    if (!result.ok) throw new BadRequestException({ error: result.error });
    return result;
  }

  @Post("databases/:id/tables")
  async listDatabaseTables(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { schema?: string },
  ) {
    const result = await inspectDatabaseTables({
      store: this.store,
      uid,
      connectionId: id,
      schema: body?.schema,
    });
    if (!result.ok) throw new BadRequestException({ error: result.error });
    return result;
  }

  @Post("databases/:id/schema")
  async getDatabaseTableSchema(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { table?: string; schema?: string },
  ) {
    const result = await inspectDatabaseTableSchema({
      store: this.store,
      uid,
      connectionId: id,
      schema: body?.schema,
      table: body?.table ?? "",
    });
    if (!result.ok) throw new BadRequestException({ error: result.error });
    return result;
  }

  @Post("databases/:id/query")
  async runDatabaseQuery(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { sql?: string; explain?: boolean },
  ) {
    const result = await runReadOnlyDatabaseQuery({
      store: this.store,
      uid,
      connectionId: id,
      sql: body?.sql ?? "",
      explain: body?.explain === true,
    });
    if (!result.ok) throw new BadRequestException({ error: result.error });
    return result;
  }

  @Get("history")
  async getInvocationHistory(@CurrentUid() uid: string) {
    const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userUid, uid), gte(auditEvents.timestamp, sinceIso)))
      .orderBy(desc(auditEvents.timestamp))
      .limit(120);
    return {
      windowDays: 30,
      history: rows.map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        deviceId: r.deviceId,
        deviceName: r.deviceName,
        toolGroup: r.toolGroup,
        action: r.action,
        risk: r.risk,
        decision: r.decision,
        actor: r.actor,
        reason: r.reason,
        command: r.command ? redactSensitiveOutput(r.command).text : null,
        path: r.path,
      })),
    };
  }
}
