import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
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
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { HostDeviceService } from "./host-device.service.js";
import {
  getAgentDistributionStatus,
  resolvePublicOrigin,
  verifyAgentDistributionSources,
} from "../agent-bundle.js";

const enrollmentAttempts = new Map<string, { count: number; resetAt: number }>();
const ENROLLMENT_WINDOW_MS = 15 * 60 * 1000;
const ENROLLMENT_MAX_ATTEMPTS = 10;

function enforceEnrollmentRateLimit(req: Request): void {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const current = enrollmentAttempts.get(ip);
  if (current && current.resetAt > now && current.count >= ENROLLMENT_MAX_ATTEMPTS) {
    throw new HttpException(
      {
        error: "enrollment-rate-limited",
        retryAfterSeconds: Math.ceil((current.resetAt - now) / 1000),
      },
      429,
    );
  }
  if (!current || current.resetAt <= now) {
    enrollmentAttempts.set(ip, { count: 1, resetAt: now + ENROLLMENT_WINDOW_MS });
  } else {
    current.count += 1;
  }
  if (enrollmentAttempts.size > 5000) {
    for (const [key, value] of enrollmentAttempts) {
      if (value.resetAt <= now) enrollmentAttempts.delete(key);
    }
  }
}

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
      name?: string;
      hostname?: string;
      platform?: Platform;
    },
  ) {
    enforceEnrollmentRateLimit(req);
    if (!body?.code) {
      throw new BadRequestException({ error: "pairing-code-required" });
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

    const payload: { code: string; name?: string; hostname?: string; platform?: Platform } = {
      code: body.code,
    };
    if (body.name) payload.name = body.name;
    if (body.hostname) payload.hostname = body.hostname;
    if (body.platform) payload.platform = body.platform;

    const result = await this.store.enrollAgent(payload, expectedUid);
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

  @UseGuards(LocalSessionGuard)
  @Get("agents/distribution")
  async getAgentDistribution(
    @Req() req: Request,
    @Query("npmPackage") npmPackage?: string,
    @Query("githubRepo") githubRepo?: string,
    @Query("releaseTag") releaseTag?: string,
  ) {
    const serverUrl = resolvePublicOrigin(req.headers);
    const overrides = {
      ...(npmPackage ? { npmPackage } : {}),
      ...(githubRepo ? { githubRepo } : {}),
      ...(releaseTag ? { releaseTag } : {}),
    };
    return await getAgentDistributionStatus(
      serverUrl,
      Object.keys(overrides).length ? overrides : undefined,
    );
  }

  @UseGuards(LocalSessionGuard)
  @Post("agents/distribution/verify")
  async verifyAgentDistribution(
    @Req() req: Request,
    @Body() body?: { npmPackage?: string; githubRepo?: string; releaseTag?: string },
  ) {
    const serverUrl = resolvePublicOrigin(req.headers);
    const overrides = {
      ...(body?.npmPackage ? { npmPackage: body.npmPackage } : {}),
      ...(body?.githubRepo ? { githubRepo: body.githubRepo } : {}),
      ...(body?.releaseTag ? { releaseTag: body.releaseTag } : {}),
    };
    return await verifyAgentDistributionSources(
      serverUrl,
      Object.keys(overrides).length ? overrides : undefined,
    );
  }
}
