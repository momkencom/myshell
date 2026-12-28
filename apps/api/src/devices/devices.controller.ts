import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { resolveLocalSession } from "../auth/local-auth.js";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { HostDeviceService } from "./host-device.service.js";
import { enforceEnrollmentRateLimit } from "./enrollment-rate-limit.js";
import { normalizeAgentEnrollmentMetadata } from "./enrollment-validation.js";
import { resolveInstallerOrigin } from "./agent-installer.js";


@Controller("v1")
export class DevicesController {
  constructor(
    @Inject(MyShellStore) private readonly store: MyShellStore,
    @Inject(HostDeviceService) private readonly hostDeviceService: HostDeviceService,
  ) {}

  @UseGuards(LocalSessionGuard)
  @Get("devices")
  async listDevices(
    @CurrentUid() uid: string,
    @Query("platform") platform?: string,
    @Query("mode") mode?: string,
    @Query("status") status?: string,
    @Query("q") q?: string,
  ) {
    const filters: { platform?: string; mode?: string; status?: string; q?: string } = {};
    if (platform) filters.platform = platform;
    if (mode) filters.mode = mode;
    if (status) filters.status = status;
    if (q) filters.q = q;
    return { devices: await this.store.listDevices(uid, filters) };
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/agent-release")
  async getLatestAgentRelease(@Req() req: Request) {
    const origin = resolveInstallerOrigin(req);
    return this.store.getAgentReleaseInfo(origin);
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/host/status")
  async getHostDeviceStatus(@CurrentUser() user: { uid: string; isAdmin: boolean }) {
    return this.hostDeviceService.getHostDeviceStatus(user);
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/host/enroll")
  async enrollHostDevice(
    @CurrentUser() user: { uid: string; isAdmin: boolean },
    @Body() body?: { name?: string },
  ) {
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 64) : undefined;
    return this.hostDeviceService.enrollHostDevice(user, {
      ...(name ? { name } : {}),
      connectTunnel: true,
    });
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/:id")
  async getDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/heartbeat")
  async deviceHeartbeat(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { metrics?: unknown },
  ) {
    const device = await this.store.recordHeartbeat(uid, id, body?.metrics);
    if (!device) throw new NotFoundException({ error: "device-not-found-or-revoked", id });
    return { device };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/metrics/collect")
  async collectDeviceMetrics(
    @CurrentUid() uid: string,
    @Param("id") id: string,
  ) {
    const result = await this.store.collectDeviceMetrics(uid, id, uid);
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    return result;
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/ping")
  async pingDevice(
    @CurrentUid() uid: string,
    @Param("id") id: string,
  ) {
    const result = await this.store.pingDeviceTunnel(uid, id);
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    return result;
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/connect-tunnel")
  async connectTunnel(
    @CurrentUid() uid: string,
    @Param("id") id: string,
  ) {
    const result = await this.store.connectSimulatedTunnel(uid, id);
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    if (result.error === "device-revoked") {
      throw new BadRequestException({ error: "device-revoked", id });
    }
    return result;
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/version-check")
  async checkDeviceVersion(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Req() req: Request,
  ) {
    const origin = resolveInstallerOrigin(req);
    const result = await this.store.checkDeviceAgentVersion(uid, id, origin);
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    return result;
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/upgrade")
  async upgradeDeviceAgent(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Req() req: Request,
    @Body() body?: { fromSource?: boolean },
  ) {
    const origin = resolveInstallerOrigin(req);
    const result = await this.store.upgradeDeviceAgent(uid, id, uid, {
      fromSource: body?.fromSource === true,
      serverUrl: origin,
    });
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    return result;
  }


  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/rotate-token")
  async rotateDeviceToken(@CurrentUid() uid: string, @Param("id") id: string) {
    const agentToken = await this.store.rotateAgentToken(uid, id);
    if (!agentToken) throw new NotFoundException({ error: "device-not-found-or-revoked" });
    return { deviceId: id, agentToken, rotatedAt: new Date().toISOString() };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/repair-code")
  async createRepairCode(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    if (device.status === "revoked") {
      throw new BadRequestException({ error: "device-revoked", id });
    }
    const pairingSession = await this.store.createPairingSession(uid, {
      label: device.name,
      targetPlatform: device.platform,
      repairDeviceId: device.id,
    });
    return { pairingSession, deviceId: device.id };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/revoke")
  async revokeDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.revokeDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/:id/skills")
  async listDeviceSkills(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.list",
      toolGroup: "files",
      risk: "read",
      actor: uid,
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { skills: [], total: 0 };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/:id/skills/:skillName")
  async loadDeviceSkill(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("skillName") skillName: string,
    @Query("file") file?: string,
  ) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const cleanName = skillName.trim();
    if (!cleanName || cleanName.length > 80) {
      throw new BadRequestException({ error: "invalid-skill-name" });
    }
    const cleanFile = typeof file === "string" && file.trim() ? file.trim() : undefined;
    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.load",
      toolGroup: "files",
      risk: "read",
      actor: uid,
      query: cleanName,
      ...(cleanFile ? { destination: cleanFile } : {}),
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { name: cleanName, content: res.output ?? "" };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/skills/check")
  async checkDeviceSkills(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.check",
      toolGroup: "files",
      risk: "read",
      actor: uid,
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { skills: [], total: 0 };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/skills/update")
  async updateDeviceSkills(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body?: {
      name?: unknown;
      source?: unknown;
      sourceUrl?: unknown;
    },
  ) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const name = typeof body?.name === "string" ? body.name.trim() : undefined;
    const source = typeof body?.source === "string" ? body.source.trim() : undefined;
    const sourceUrl = typeof body?.sourceUrl === "string" ? body.sourceUrl.trim() : undefined;

    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.update",
      toolGroup: "files",
      risk: "write",
      actor: uid,
      ...(name ? { query: name } : {}),
      ...(sourceUrl ? { url: sourceUrl } : {}),
      content: JSON.stringify({
        ...(name ? { name } : {}),
        ...(source ? { source } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
      }),
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { updated: true, name };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/skills/install")
  async installDeviceSkill(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body: {
      name?: unknown;
      description?: unknown;
      content?: unknown;
      files?: unknown;
      source?: unknown;
      sourceUrl?: unknown;
      overwrite?: unknown;
      useCli?: unknown;
    },
  ) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : undefined;
    const content = typeof body?.content === "string" ? body.content : undefined;
    const source = typeof body?.source === "string" ? body.source.trim() : undefined;
    const sourceUrl = typeof body?.sourceUrl === "string" ? body.sourceUrl.trim() : undefined;
    const files =
      body?.files && typeof body.files === "object" && !Array.isArray(body.files)
        ? (body.files as Record<string, string>)
        : undefined;
    const overwrite = body?.overwrite === true;
    const useCli = body?.useCli !== false;

    if (!name || (!content && !files && !sourceUrl && !source)) {
      throw new BadRequestException({ error: "skill-name-and-source-or-content-required" });
    }

    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.install",
      toolGroup: "files",
      risk: "write",
      actor: uid,
      query: name,
      ...(sourceUrl ? { url: sourceUrl } : {}),
      content: JSON.stringify({
        name,
        ...(description ? { description } : {}),
        ...(content !== undefined ? { content } : {}),
        ...(files ? { files } : {}),
        ...(source ? { source } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        overwrite,
        useCli,
      }),
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { installed: true, name };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Delete("devices/:id/skills/:skillName")
  async uninstallDeviceSkill(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("skillName") skillName: string,
  ) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    const cleanName = skillName.trim();
    if (!cleanName || cleanName.length > 80) {
      throw new BadRequestException({ error: "invalid-skill-name" });
    }
    const res = await this.store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.uninstall",
      toolGroup: "files",
      risk: "destructive",
      actor: uid,
      query: cleanName,
      approvalGranted: true,
      source: "console",
    });
    if (!res.allowed) {
      throw new BadRequestException({ error: res.reason });
    }
    try {
      return JSON.parse(res.output ?? "{}");
    } catch {
      return { uninstalled: true, name: cleanName };
    }
  }

  @UseGuards(LocalSessionGuard)
  @Delete("devices/:id")
  async deleteDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await this.store.deleteDevice(uid, id);
    if (!res.deleted) {
      if (res.error === "device-not-found") {
        throw new NotFoundException({ error: res.error, id });
      }
      throw new BadRequestException({ error: res.error ?? "delete-failed", id });
    }
    return { deleted: true, id };
  }

  @Post("agents/enroll")
  async enrollAgent(
    @Req() req: Request,
    @Headers("authorization") authHeader: string | undefined,
    @Body()
    body: {
      code?: string;
      name?: unknown;
      hostname?: unknown;
      platform?: unknown;
    },
  ) {
    if (typeof body?.code !== "string" || !body.code.trim() || body.code.length > 128) {
      throw new BadRequestException({ error: "pairing-code-required" });
    }
    const metadata = normalizeAgentEnrollmentMetadata(body ?? {});
    if (!metadata.ok) {
      throw new BadRequestException({ error: metadata.error });
    }
    try {
      enforceEnrollmentRateLimit({
        ip: req.ip || req.socket.remoteAddress || "unknown",
        code: body.code,
      });
    } catch (error) {
      if (error instanceof RateLimitExceededError) {
        throw new HttpException({
          error: "enrollment-rate-limited",
          retryAfterSeconds: error.retryAfterSeconds,
        }, HttpStatus.TOO_MANY_REQUESTS);
      }
      throw error;
    }

    let expectedUid: string | undefined;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      try {
        const user = await resolveLocalSession(token);
        if (!user) throw new Error("invalid-session");
        expectedUid = user.uid;
      } catch {
        throw new UnauthorizedException({ error: "unauthorized-invalid-token" });
      }
    }

    const result = await this.store.enrollAgent({
      code: body.code,
      ...metadata.value,
    }, expectedUid);
    if (result.error) {
      throw new BadRequestException({ error: result.error });
    }
    return {
      device: result.device,
      agentToken: result.agentToken,
      ...(result.repaired ? { repaired: true } : {}),
    };
  }

  @Get("agents/policy")
  async getAgentPolicy(
    @Headers("authorization") authHeader: string | undefined,
    @Headers("x-myshell-device-id") declaredDeviceId: string | undefined,
  ) {
    const rawToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";
    const verified = await this.store.verifyAgentToken(rawToken);
    if (!verified) {
      throw new UnauthorizedException({ error: "unauthorized-invalid-agent-token" });
    }
    if (declaredDeviceId && declaredDeviceId !== verified.deviceId) {
      throw new UnauthorizedException({ error: "unauthorized-device-mismatch" });
    }
    const device = await this.store.getDevice(verified.userUid, verified.deviceId);
    if (!device || device.status === "revoked") {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    const policy = await this.store.getPolicy(verified.userUid, verified.deviceId);
    if (!policy) throw new NotFoundException({ error: "device-policy-not-found" });
    const revision = crypto
      .createHash("sha256")
      .update(JSON.stringify({ deviceId: verified.deviceId, policy }))
      .digest("hex");
    return { deviceId: verified.deviceId, revision, policy };
  }

  @Post("agents/policy/applied")
  @HttpCode(HttpStatus.OK)
  async acknowledgeAgentPolicy(
    @Headers("authorization") authHeader: string | undefined,
    @Body() body: { deviceId?: string; revision?: string },
  ) {
    const rawToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";
    const verified = await this.store.verifyAgentToken(rawToken);
    if (!verified) {
      throw new UnauthorizedException({ error: "unauthorized-invalid-agent-token" });
    }
    if (body?.deviceId !== verified.deviceId ||
        typeof body?.revision !== "string" ||
        !/^[a-f0-9]{64}$/.test(body.revision)) {
      throw new BadRequestException({ error: "invalid-policy-acknowledgment" });
    }
    const device = await this.store.getDevice(verified.userUid, verified.deviceId);
    if (!device || device.status === "revoked") {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    const policy = await this.store.getPolicy(verified.userUid, verified.deviceId);
    if (!policy) throw new NotFoundException({ error: "device-policy-not-found" });
    const currentRevision = crypto
      .createHash("sha256")
      .update(JSON.stringify({ deviceId: verified.deviceId, policy }))
      .digest("hex");
    if (currentRevision !== body.revision) {
      throw new BadRequestException({ error: "policy-revision-stale" });
    }
    await this.store.appendAudit(verified.userUid, {
      deviceId: verified.deviceId,
      deviceName: device.name,
      toolGroup: "security",
      action: "policy.applied",
      risk: "privileged",
      decision: "permitted",
      reason: `revision=${body.revision}`,
      actor: verified.deviceId,
      lifecycleState: "completed",
    });
    return { ok: true, deviceId: verified.deviceId, revision: body.revision };
  }

  @Post("agents/heartbeat")
  async heartbeat(
    @Headers("authorization") authHeader: string | undefined,
    @Body() body: { deviceId?: string; metrics?: unknown; agentVersion?: unknown },
  ) {
    const rawToken =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";
    const verified = await this.store.verifyAgentToken(rawToken);
    if (!verified) {
      throw new UnauthorizedException({ error: "unauthorized-invalid-agent-token" });
    }
    const targetDeviceId = body?.deviceId?.trim() || verified.deviceId;
    if (targetDeviceId !== verified.deviceId) {
      throw new UnauthorizedException({ error: "unauthorized-device-mismatch" });
    }
    const agentVersion = typeof body?.agentVersion === "string" ? body.agentVersion : undefined;
    const device = await this.store.recordAgentHeartbeat(verified.deviceId, body?.metrics, agentVersion);
    if (!device) {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    return { ok: true, lastHeartbeatAt: device.lastHeartbeatAt };
  }

}
