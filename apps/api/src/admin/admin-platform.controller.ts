import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { DeviceMode } from "@myshell/contracts";
import { AdminSessionGuard, CurrentUid } from "../auth/local-session.guard.js";
import {
  deleteAdminOAuthProviderConfig,
  listAdminOAuthProviderConfigs,
  upsertAdminOAuthProviderConfig,
} from "../services/app-oauth.js";
import { probeMarketplaceAppEndpoint } from "../services/dynamic-marketplace.js";
import { importOpenApiSpec } from "../services/openapi-importer.js";
import {
  listAllAdminSubscriptions,
  resetAdminSubscriptionUsage,
  SUBSCRIPTION_TIER_PRESETS,
  updateAdminSubscription,
  type SubscriptionTier,
} from "../services/subscriptions.js";
import { MyShellStore } from "../store/myshell.store.js";
import {
  createAdminSqliteBackup,
  deleteAdminService,
  deleteAdminSqliteBackup,
  deleteAdminTrigger,
  getAdminBackupDownloadPath,
  getAdminPlatformOverview,
  inspectAdminTableRecords,
  listAdminSqliteBackups,
  listAllAdminDevices,
  listAllAdminExecutionLogs,
  listAllAdminIntegrations,
  listAllAdminMcpGateways,
  listAllAdminPlatformAudit,
  listAllAdminSecurity,
  listAllAdminSessions,
  resolveAdminApproval,
  revokeAdminAppAccount,
  revokeAdminDevice,
  revokeAdminMcpToken,
  revokeAdminSession,
  revokeAllUserSessions,
  toggleAdminMcpGateway,
  toggleAdminTrigger,
  updateAdminAppAccount,
  updateAdminDevicePolicy,
  updateAdminService,
  listAdminMarketplaceCatalog,
  listAdminStreamSnapshot,
  publishAdminMarketplaceApp,
  syncOfficialAdminMarketplaceCatalog,
  upsertAdminMarketplaceApp,
  deleteAdminMarketplaceApp,
} from "./admin-platform.service.js";
import {
  alertsSignature,
  diffAuditEvents,
  jobsSignature,
  statusSignature,
} from "./admin-stream.js";

@Controller("v1/admin")
@UseGuards(AdminSessionGuard)
export class AdminPlatformController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  private getLiveDeviceIds(): Set<string> {
    return new Set(this.store.relay.listConnectedDeviceIds());
  }

  @Get("overview")
  async overview() {
    return getAdminPlatformOverview(this.getLiveDeviceIds());
  }

  @Get("devices")
  async devices() {
    return { devices: await listAllAdminDevices(this.getLiveDeviceIds()) };
  }

  @Patch("devices/:id/policy")
  async updateDevicePolicy(
    @CurrentUid() actorUid: string,
    @Param("id") deviceId: string,
    @Body() body: { mode?: string; shellEnabled?: boolean },
  ) {
    if (body?.mode !== "read-only" && body?.mode !== "restricted" && body?.mode !== "full") {
      throw new BadRequestException({ error: "invalid-policy-mode" });
    }
    const updated = await updateAdminDevicePolicy({
      actorUid,
      deviceId,
      mode: body.mode as DeviceMode,
      ...(typeof body.shellEnabled === "boolean" ? { shellEnabled: body.shellEnabled } : {}),
    });
    if (!updated) throw new NotFoundException({ error: "device-not-found" });
    return { ok: true, device: updated };
  }

  @Post("devices/:id/revoke")
  async revokeDevice(@CurrentUid() actorUid: string, @Param("id") deviceId: string) {
    const result = await revokeAdminDevice({ actorUid, deviceId });
    if (!result) throw new NotFoundException({ error: "device-not-found" });
    this.store.relay.disconnectAgent(deviceId, "device-revoked-by-super-admin");
    return { ok: true, device: result };
  }

  @Get("sessions")
  async sessions() {
    return { sessions: await listAllAdminSessions() };
  }

  @Delete("sessions/:id")
  async revokeSession(@Param("id") sessionId: string) {
    const deleted = await revokeAdminSession(sessionId);
    if (!deleted) throw new NotFoundException({ error: "session-not-found" });
    return { ok: true, deleted: true };
  }

  @Delete("users/:uid/sessions")
  async revokeUserSessions(@Param("uid") targetUid: string) {
    const revokedCount = await revokeAllUserSessions(targetUid);
    return { ok: true, uid: targetUid, revokedCount };
  }

  @Get("integrations")
  async integrations() {
    return listAllAdminIntegrations();
  }

  @Patch("app-accounts/:id")
  async updateAppAccount(
    @CurrentUid() actorUid: string,
    @Param("id") accountId: string,
    @Body() body: { mcpEnabled?: boolean; status?: string },
  ) {
    if (
      body?.status !== undefined &&
      body.status !== "healthy" &&
      body.status !== "disabled" &&
      body.status !== "expired"
    ) {
      throw new BadRequestException({ error: "invalid-account-status" });
    }
    const updated = await updateAdminAppAccount({
      actorUid,
      accountId,
      ...(typeof body?.mcpEnabled === "boolean" ? { mcpEnabled: body.mcpEnabled } : {}),
      ...(body?.status ? { status: body.status } : {}),
    });
    if (!updated) throw new NotFoundException({ error: "account-not-found" });
    return { ok: true, account: updated };
  }

  @Delete("app-accounts/:id")
  async revokeAppAccount(@CurrentUid() actorUid: string, @Param("id") accountId: string) {
    const ok = await revokeAdminAppAccount({ actorUid, accountId });
    if (!ok) throw new NotFoundException({ error: "account-not-found" });
    return { ok: true, deleted: true };
  }

  @Patch("triggers/:id")
  async toggleTrigger(
    @CurrentUid() actorUid: string,
    @Param("id") triggerId: string,
    @Body() body: { enabled?: boolean },
  ) {
    if (typeof body?.enabled !== "boolean") {
      throw new BadRequestException({ error: "invalid-enabled-flag" });
    }
    const updated = await toggleAdminTrigger({
      actorUid,
      triggerId,
      enabled: body.enabled,
    });
    if (!updated) throw new NotFoundException({ error: "trigger-not-found" });
    return { ok: true, trigger: updated };
  }

  @Delete("triggers/:id")
  async removeTrigger(@CurrentUid() actorUid: string, @Param("id") triggerId: string) {
    const ok = await deleteAdminTrigger({ actorUid, triggerId });
    if (!ok) throw new NotFoundException({ error: "trigger-not-found" });
    return { ok: true, deleted: true };
  }

  @Patch("services/:id")
  async updateService(
    @CurrentUid() actorUid: string,
    @Param("id") serviceId: string,
    @Body() body: { aiEnabled?: boolean; status?: string },
  ) {
    if (body?.status !== undefined && body.status !== "unknown" && body.status !== "disabled") {
      throw new BadRequestException({ error: "invalid-service-status" });
    }
    const updated = await updateAdminService({
      actorUid,
      serviceId,
      ...(typeof body?.aiEnabled === "boolean" ? { aiEnabled: body.aiEnabled } : {}),
      ...(body?.status ? { status: body.status } : {}),
    });
    if (!updated) throw new NotFoundException({ error: "service-not-found" });
    return { ok: true, service: updated };
  }

  @Delete("services/:id")
  async removeService(@CurrentUid() actorUid: string, @Param("id") serviceId: string) {
    const ok = await deleteAdminService({ actorUid, serviceId });
    if (!ok) throw new NotFoundException({ error: "service-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("oauth-providers")
  oauthProviders() {
    return { providers: listAdminOAuthProviderConfigs() };
  }

  @Put("oauth-providers/:appId")
  saveOAuthProvider(
    @CurrentUid() actorUid: string,
    @Param("appId") appId: string,
    @Body()
    body: {
      providerName?: string;
      authStrategy?: "oauth2" | "github-app";
      authorizeUrl?: string;
      tokenUrl?: string;
      profileUrl?: string;
      apiBaseUrl?: string;
      scopeSeparator?: string;
      tokenAuthStyle?: "body" | "basic";
      usePkce?: boolean;
      githubAppSlug?: string;
      githubAppId?: string;
      privateKeyPem?: string;
      clientId?: string;
      clientSecret?: string;
      scopesOverride?: string;
      enabled?: boolean;
    },
  ) {
    try {
      const saved = upsertAdminOAuthProviderConfig({
        actorUid,
        appId,
        ...(typeof body?.providerName === "string" ? { providerName: body.providerName } : {}),
        ...(body?.authStrategy === "oauth2" || body?.authStrategy === "github-app"
          ? { authStrategy: body.authStrategy }
          : {}),
        ...(typeof body?.authorizeUrl === "string" ? { authorizeUrl: body.authorizeUrl } : {}),
        ...(typeof body?.tokenUrl === "string" ? { tokenUrl: body.tokenUrl } : {}),
        ...(typeof body?.profileUrl === "string" ? { profileUrl: body.profileUrl } : {}),
        ...(typeof body?.apiBaseUrl === "string" ? { apiBaseUrl: body.apiBaseUrl } : {}),
        ...(typeof body?.scopeSeparator === "string" ? { scopeSeparator: body.scopeSeparator } : {}),
        ...(body?.tokenAuthStyle === "body" || body?.tokenAuthStyle === "basic"
          ? { tokenAuthStyle: body.tokenAuthStyle }
          : {}),
        ...(typeof body?.usePkce === "boolean" ? { usePkce: body.usePkce } : {}),
        ...(typeof body?.githubAppSlug === "string" ? { githubAppSlug: body.githubAppSlug } : {}),
        ...(typeof body?.githubAppId === "string" ? { githubAppId: body.githubAppId } : {}),
        ...(typeof body?.privateKeyPem === "string" ? { privateKeyPem: body.privateKeyPem } : {}),
        ...(typeof body?.clientId === "string" ? { clientId: body.clientId } : {}),
        ...(typeof body?.clientSecret === "string" ? { clientSecret: body.clientSecret } : {}),
        ...(typeof body?.scopesOverride === "string" ? { scopesOverride: body.scopesOverride } : {}),
        ...(typeof body?.enabled === "boolean" ? { enabled: body.enabled } : {}),
      });
      if (!saved) throw new NotFoundException({ error: "oauth-provider-not-supported" });
      return { ok: true, provider: saved };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      const code = error instanceof Error ? error.message : "oauth-config-save-failed";
      throw new BadRequestException({ error: code });
    }
  }

  @Delete("oauth-providers/:appId")
  deleteOAuthProvider(@Param("appId") appId: string) {
    const ok = deleteAdminOAuthProviderConfig(appId);
    if (!ok) throw new NotFoundException({ error: "oauth-config-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("system/backups")
  listBackups() {
    return { backups: listAdminSqliteBackups() };
  }

  @Post("system/backups")
  async createBackup(@CurrentUid() actorUid: string) {
    const backup = await createAdminSqliteBackup(actorUid);
    return { ok: true, backup };
  }

  @Get("system/backups/:filename/download")
  downloadBackup(@Param("filename") filename: string, @Res() res: Response) {
    const filePath = getAdminBackupDownloadPath(filename);
    if (!filePath) throw new NotFoundException({ error: "backup-not-found" });
    res.download(filePath, filename);
  }

  @Delete("system/backups/:filename")
  deleteBackup(@Param("filename") filename: string) {
    const deleted = deleteAdminSqliteBackup(filename);
    if (!deleted) throw new NotFoundException({ error: "backup-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("system/tables/:table")
  async inspectTable(
    @Param("table") table: string,
    @Query("limit") rawLimit?: string,
    @Query("offset") rawOffset?: string,
  ) {
    const limit = rawLimit && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : 25;
    const offset = rawOffset && /^\d{1,6}$/.test(rawOffset) ? Number(rawOffset) : 0;
    const result = await inspectAdminTableRecords({ table, limit, offset });
    if (!result) throw new NotFoundException({ error: "table-not-allowed" });
    return result;
  }

  @Get("execution-logs")
  async executionLogs(
    @Query("source") source?: string,
    @Query("status") status?: string,
    @Query("limit") rawLimit?: string,
  ) {
    const limit = rawLimit && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : 100;
    const logs = await listAllAdminExecutionLogs({
      ...(source ? { source } : {}),
      ...(status ? { status } : {}),
      limit,
    });
    return { logs };
  }

  @Get("logs/stream")
  async streamLogs(
    @Req() req: Request,
    @Res() res: Response,
    @Query("source") source?: string,
    @Query("status") status?: string,
  ) {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let closed = false;
    let lastExecTopId = "";
    let lastGwTopId = "";
    let lastAuditTopId = "";

    const writeEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const fetchPayload = async () => {
      const [execLogs, auditData, gwData] = await Promise.all([
        listAllAdminExecutionLogs({
          ...(source ? { source } : {}),
          ...(status ? { status } : {}),
          limit: 150,
        }),
        listAllAdminPlatformAudit(150),
        listAllAdminMcpGateways(200),
      ]);
      return {
        execLogs,
        gwLogs: gwData.logs,
        auditData,
        timestamp: new Date().toISOString(),
      };
    };

    try {
      const initial = await fetchPayload();
      lastExecTopId = initial.execLogs[0]?.id ?? "";
      lastGwTopId = initial.gwLogs[0]?.id ?? "";
      lastAuditTopId = initial.auditData.auditEvents[0]?.id ?? "";
      writeEvent("snapshot", initial);
    } catch {
      writeEvent("error", { error: "initial-stream-load-failed" });
    }

    const pollTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      void fetchPayload()
        .then((next) => {
          const nextExecTop = next.execLogs[0]?.id ?? "";
          const nextGwTop = next.gwLogs[0]?.id ?? "";
          const nextAuditTop = next.auditData.auditEvents[0]?.id ?? "";
          if (
            nextExecTop !== lastExecTopId ||
            nextGwTop !== lastGwTopId ||
            nextAuditTop !== lastAuditTopId
          ) {
            lastExecTopId = nextExecTop;
            lastGwTopId = nextGwTop;
            lastAuditTopId = nextAuditTop;
            writeEvent("update", next);
          }
        })
        .catch(() => {
          // Keep SSE connection alive across transient read errors
        });
    }, 2000);

    const pingTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      res.write(": ping\n\n");
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      if (!res.writableEnded) res.end();
    };

    req.on("close", cleanup);
    res.on("close", cleanup);
  }

  @Get("events/stream")
  async streamEvents(@Req() req: Request, @Res() res: Response) {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let closed = false;
    let seq = 1;
    let lastJobsSig = "";
    let lastAlertsSig = "";
    let lastStatusSig = "";
    let seenAuditIds = new Set<string>();

    const writeEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      const id = seq++;
      res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    res.write("retry: 3000\n\n");

    try {
      const initial = await listAdminStreamSnapshot(this.getLiveDeviceIds());
      lastJobsSig = jobsSignature(initial.jobs);
      lastAlertsSig = alertsSignature(initial.alerts);
      lastStatusSig = statusSignature(initial.status);
      seenAuditIds = new Set(initial.auditEvents.map((e) => e.id));
      writeEvent("snapshot", initial);
    } catch {
      writeEvent("error", { error: "initial-events-stream-load-failed" });
    }

    const pollTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      void listAdminStreamSnapshot(this.getLiveDeviceIds())
        .then((next) => {
          if (closed || res.writableEnded) return;
          const nextJobsSig = jobsSignature(next.jobs);
          if (nextJobsSig !== lastJobsSig) {
            lastJobsSig = nextJobsSig;
            writeEvent("jobs_update", { jobs: next.jobs, timestamp: next.timestamp });
          }

          const nextAlertsSig = alertsSignature(next.alerts);
          if (nextAlertsSig !== lastAlertsSig) {
            lastAlertsSig = nextAlertsSig;
            writeEvent("resource_alert", { alerts: next.alerts, timestamp: next.timestamp });
          }

          const nextStatusSig = statusSignature(next.status);
          if (nextStatusSig !== lastStatusSig) {
            lastStatusSig = nextStatusSig;
            writeEvent("status_update", { status: next.status, timestamp: next.timestamp });
          }

          const freshAudit = diffAuditEvents(seenAuditIds, next.auditEvents);
          if (freshAudit.length > 0) {
            for (const ev of freshAudit) {
              seenAuditIds.add(ev.id);
            }
            if (seenAuditIds.size > 200) {
              seenAuditIds = new Set(next.auditEvents.map((e) => e.id));
            }
            writeEvent("audit_event", {
              events: freshAudit,
              auditEvents: next.auditEvents,
              timestamp: next.timestamp,
            });
          }
        })
        .catch(() => {
          // Keep SSE connection alive across transient read errors
        });
    }, 2000);

    const pingTimer = setInterval(() => {
      if (closed || res.writableEnded) return;
      res.write(": ping\n\n");
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      if (!res.writableEnded) res.end();
    };

    req.on("close", cleanup);
    res.on("close", cleanup);
  }

  @Get("platform-audit")
  async platformAudit(@Query("limit") rawLimit?: string) {
    const limit = rawLimit && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : 120;
    return listAllAdminPlatformAudit(limit);
  }

  @Get("security")
  async security() {
    return listAllAdminSecurity();
  }

  @Post("approvals/:id/resolve")
  async resolveApproval(
    @CurrentUid() actorUid: string,
    @Param("id") approvalId: string,
    @Body() body: { resolution?: string },
  ) {
    if (body?.resolution !== "approved" && body?.resolution !== "rejected") {
      throw new BadRequestException({ error: "invalid-resolution" });
    }
    const result = await resolveAdminApproval({
      actorUid,
      approvalId,
      resolution: body.resolution,
    });
    if (!result) throw new NotFoundException({ error: "approval-not-found" });
    return { ok: true, approval: result };
  }

  @Delete("mcp-tokens/:id")
  async revokeMcpToken(@CurrentUid() actorUid: string, @Param("id") tokenId: string) {
    const ok = await revokeAdminMcpToken({ actorUid, tokenId });
    if (!ok) throw new NotFoundException({ error: "mcp-token-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("mcp-gateways")
  async mcpGateways(@Query("limit") rawLimit?: string) {
    const limit = rawLimit && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : 120;
    return listAllAdminMcpGateways(limit);
  }

  @Patch("mcp-gateways/:id")
  async toggleMcpGateway(
    @CurrentUid() actorUid: string,
    @Param("id") gatewayId: string,
    @Body() body: { enabled?: boolean },
  ) {
    if (typeof body?.enabled !== "boolean") {
      throw new BadRequestException({ error: "invalid-enabled-flag" });
    }
    const updated = await toggleAdminMcpGateway({
      actorUid,
      gatewayId,
      enabled: body.enabled,
    });
    if (!updated) throw new NotFoundException({ error: "gateway-not-found" });
    return { ok: true, gateway: updated };
  }

  @Get("marketplace-catalog")
  async marketplaceCatalog() {
    return listAdminMarketplaceCatalog();
  }

  private mapMarketplaceError(error: unknown): never {
    const code = error instanceof Error ? error.message : "marketplace-save-failed";
    if (code === "app-slug-already-exists") {
      throw new ConflictException({ error: code });
    }
    if (
      code === "invalid-app-slug" ||
      code === "app-name-required" ||
      code === "invalid-base-url" ||
      code === "invalid-base-url-protocol" ||
      code === "base-url-credentials-not-allowed" ||
      code === "invalid-tool-path" ||
      code === "invalid-icon-url" ||
      code === "too-many-tools" ||
      code === "oauth-not-configured-before-publish"
    ) {
      throw new BadRequestException({ error: code });
    }
    throw error;
  }

  @Post("marketplace-catalog/sync-official")
  async syncOfficialCatalog(@CurrentUid() actorUid: string) {
    const res = await syncOfficialAdminMarketplaceCatalog(actorUid);
    return { ok: true, ...res };
  }

  @Post("marketplace-catalog")
  async createMarketplaceApp(
    @CurrentUid() actorUid: string,
    @Body()
    body: {
      slug: string;
      name: string;
      publisher?: string;
      category: string;
      description: string;
      docsUrl?: string | null;
      protocols?: string[];
      authMethods?: string[];
      capabilities?: string[];
      featured?: boolean;
      recommendedTransport?: string;
      authType: string;
      authHeaderName?: string | null;
      baseUrl: string;
      isPublished?: boolean;
      iconUrl?: string;
      itemType?: string;
      installMode?: string;
      localConfig?: Record<string, unknown> | null;
      instructionsMarkdown?: string | null;
      prompts?: Array<Record<string, unknown>>;
      resources?: Array<Record<string, unknown>>;
      tools?: Array<{
        actionKey?: string;
        name: string;
        labelAr?: string;
        description: string;
        descriptionAr?: string;
        method: string;
        path: string;
        riskLevel: string;
        parametersSchemaJson?: Record<string, unknown>;
      }>;
    },
  ) {
    if (!body?.slug || !body?.name || !body?.baseUrl) {
      throw new BadRequestException({ error: "slug-name-baseurl-required" });
    }
    try {
      return await upsertAdminMarketplaceApp({
        actorUid,
        ...body,
      });
    } catch (error) {
      this.mapMarketplaceError(error);
    }
  }

  @Put("marketplace-catalog/:id")
  async updateMarketplaceApp(
    @CurrentUid() actorUid: string,
    @Param("id") appId: string,
    @Body()
    body: {
      slug: string;
      name: string;
      publisher?: string;
      category: string;
      description: string;
      docsUrl?: string | null;
      protocols?: string[];
      authMethods?: string[];
      capabilities?: string[];
      featured?: boolean;
      recommendedTransport?: string;
      authType: string;
      authHeaderName?: string | null;
      baseUrl: string;
      isPublished?: boolean;
      iconUrl?: string;
      itemType?: string;
      installMode?: string;
      localConfig?: Record<string, unknown> | null;
      instructionsMarkdown?: string | null;
      prompts?: Array<Record<string, unknown>>;
      resources?: Array<Record<string, unknown>>;
      tools?: Array<{
        actionKey?: string;
        name: string;
        labelAr?: string;
        description: string;
        descriptionAr?: string;
        method: string;
        path: string;
        riskLevel: string;
        parametersSchemaJson?: Record<string, unknown>;
      }>;
    },
  ) {
    try {
      return await upsertAdminMarketplaceApp({
        actorUid,
        id: appId,
        ...body,
      });
    } catch (error) {
      this.mapMarketplaceError(error);
    }
  }

  @Post("marketplace-catalog/import-openapi")
  async importMarketplaceOpenApi(
    @Body() body: { url?: string; spec?: string | Record<string, unknown> },
  ) {
    try {
      const result = await importOpenApiSpec({
        ...(typeof body?.url === "string" ? { url: body.url } : {}),
        ...(body?.spec !== undefined ? { spec: body.spec } : {}),
      });
      return { ok: true, spec: result };
    } catch (error) {
      const code = error instanceof Error ? error.message : "openapi-import-failed";
      throw new BadRequestException({ error: code });
    }
  }

  @Post("marketplace-catalog/:id/probe")
  async probeMarketplaceApp(@Param("id") appId: string) {
    const result = await this.store.probeMarketplaceApp("admin", appId);
    if (!result) throw new NotFoundException({ error: "marketplace-app-not-found" });
    return result;
  }

  @Patch("marketplace-catalog/:id/publish")
  async publishMarketplaceApp(
    @CurrentUid() actorUid: string,
    @Param("id") appId: string,
    @Body() body: { isPublished?: boolean },
  ) {
    const isPublished = body?.isPublished ?? true;
    try {
      const res = await publishAdminMarketplaceApp({ actorUid, appId, isPublished });
      if (!res) throw new NotFoundException({ error: "marketplace-app-not-found" });
      return { ok: true, app: res };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.mapMarketplaceError(error);
    }
  }

  @Delete("marketplace-catalog/:id")
  async deleteMarketplaceApp(@CurrentUid() actorUid: string, @Param("id") appId: string) {
    const ok = await deleteAdminMarketplaceApp({ actorUid, appId });
    if (!ok) throw new NotFoundException({ error: "marketplace-app-not-found" });
    return { ok: true, deleted: true };
  }

  @Get("subscriptions")
  async subscriptions() {
    const list = await listAllAdminSubscriptions();
    return {
      subscriptions: list,
      tiers: Object.values(SUBSCRIPTION_TIER_PRESETS),
    };
  }

  @Patch("subscriptions/:uid")
  updateSubscription(
    @Param("uid") targetUid: string,
    @Body()
    body: {
      tier?: string;
      monthlyQuota?: number;
      burstRateLimit?: number;
    },
  ) {
    const tier =
      body?.tier === "free" || body?.tier === "pro" || body?.tier === "enterprise"
        ? (body.tier as SubscriptionTier)
        : undefined;
    if (body?.tier !== undefined && !tier) {
      throw new BadRequestException({ error: "invalid-subscription-tier" });
    }
    const updated = updateAdminSubscription(targetUid, {
      ...(tier ? { tier } : {}),
      ...(typeof body?.monthlyQuota === "number" ? { monthlyQuota: body.monthlyQuota } : {}),
      ...(typeof body?.burstRateLimit === "number" ? { burstRateLimit: body.burstRateLimit } : {}),
    });
    if (!updated) throw new NotFoundException({ error: "user-not-found" });
    return { ok: true, subscription: updated };
  }

  @Post("subscriptions/:uid/reset")
  resetSubscription(@Param("uid") targetUid: string) {
    const updated = resetAdminSubscriptionUsage(targetUid);
    if (!updated) throw new NotFoundException({ error: "user-not-found" });
    return { ok: true, subscription: updated };
  }
}
