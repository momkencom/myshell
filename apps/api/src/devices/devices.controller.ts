import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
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
import type { Platform } from "@myshell/contracts";
import type { Request } from "express";
import { resolveLocalSession } from "../auth/local-auth.js";
import { RateLimitExceededError } from "../auth/rate-limit.js";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { HostDeviceService } from "./host-device.service.js";
import { enforceEnrollmentRateLimit } from "./enrollment-rate-limit.js";
import { normalizeAgentEnrollmentMetadata } from "./enrollment-validation.js";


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
  @Post("devices/:id/rotate-token")
  async rotateDeviceToken(@CurrentUid() uid: string, @Param("id") id: string) {
    const agentToken = await this.store.rotateAgentToken(uid, id);
    if (!agentToken) throw new NotFoundException({ error: "device-not-found-or-revoked" });
    return { deviceId: id, agentToken, rotatedAt: new Date().toISOString() };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/revoke")
  async revokeDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.revokeDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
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
    return { device: result.device, agentToken: result.agentToken };
  }

  @Post("agents/heartbeat")
  async heartbeat(
    @Headers("authorization") authHeader: string | undefined,
    @Body() body: { deviceId?: string; metrics?: unknown },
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
    const device = await this.store.recordAgentHeartbeat(verified.deviceId, body?.metrics);
    if (!device) {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    return { ok: true, lastHeartbeatAt: device.lastHeartbeatAt };
  }

}
