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
  Query,
  UseGuards,
} from "@nestjs/common";
import type { DeviceMode } from "@myshell/contracts";
import { AdminSessionGuard, CurrentUid } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import {
  getAdminPlatformOverview,
  listAllAdminDevices,
  listAllAdminExecutionLogs,
  listAllAdminIntegrations,
  listAllAdminPlatformAudit,
  listAllAdminSecurity,
  listAllAdminSessions,
  resolveAdminApproval,
  revokeAdminDevice,
  revokeAdminMcpToken,
  revokeAdminSession,
  revokeAllUserSessions,
  updateAdminDevicePolicy,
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
}
