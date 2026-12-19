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
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import type { DeviceMode } from "@myshell/contracts";
import { AdminSessionGuard, CurrentUid } from "../auth/local-session.guard.js";
import {
  deleteAdminOAuthProviderConfig,
  listAdminOAuthProviderConfigs,
  upsertAdminOAuthProviderConfig,
} from "../services/app-oauth.js";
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
} from "./admin-platform.service.js";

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
}
