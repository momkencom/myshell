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
import { getDevicePresets } from "../device-console-tools.js";
import { MyShellStore } from "../store/myshell.store.js";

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
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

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
  @Get("devices/:id")
  async getDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
  }

  @UseGuards(LocalSessionGuard)
  @Get("devices/:id/presets")
  async getPresets(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { presets: getDevicePresets(device.platform) };
  }

  @UseGuards(LocalSessionGuard)
  @Post("devices/:id/execute")
  async executeConsoleTool(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email: string; name?: string | null; isAdmin: boolean },
    @Param("id") id: string,
    @Body()
    body: {
      toolName?: string;
      command?: string;
      path?: string;
      content?: string;
      oldText?: string;
      newText?: string;
      query?: string;
      pattern?: string;
      processId?: string;
      url?: string;
      selector?: string;
      text?: string;
      sessionId?: string;
      fullPage?: boolean;
      approvalGranted?: boolean;
      createJob?: boolean;
    },
  ) {
    if (!body?.toolName || typeof body.toolName !== "string") {
      throw new BadRequestException({ error: "toolName-required" });
    }
    const actor = user.email || user.uid;
    const actionPayload: Parameters<MyShellStore["executeDeviceConsoleAction"]>[3] = {
      toolName: body.toolName,
    };
    if (typeof body.command === "string") actionPayload.command = body.command;
    if (typeof body.path === "string") actionPayload.path = body.path;
    if (typeof body.content === "string") actionPayload.content = body.content;
    if (typeof body.oldText === "string") actionPayload.oldText = body.oldText;
    if (typeof body.newText === "string") actionPayload.newText = body.newText;
    if (typeof body.query === "string") actionPayload.query = body.query;
    if (typeof body.pattern === "string") actionPayload.pattern = body.pattern;
    if (typeof body.processId === "string") actionPayload.processId = body.processId;
    if (typeof body.url === "string") actionPayload.url = body.url;
    if (typeof body.selector === "string") actionPayload.selector = body.selector;
    if (typeof body.text === "string") actionPayload.text = body.text;
    if (typeof body.sessionId === "string") actionPayload.sessionId = body.sessionId;
    if (typeof body.fullPage === "boolean") actionPayload.fullPage = body.fullPage;
    if (typeof body.approvalGranted === "boolean") actionPayload.approvalGranted = body.approvalGranted;
    if (typeof body.createJob === "boolean") actionPayload.createJob = body.createJob;

    const result = await this.store.executeDeviceConsoleAction(uid, id, actor, actionPayload);
    if (result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found", id });
    }
    if (result.error) {
      throw new BadRequestException({ error: result.error });
    }
    return result;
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
    @CurrentUser() user: { uid: string; email: string; name?: string | null; isAdmin: boolean },
    @Param("id") id: string,
  ) {
    const result = await this.store.collectDeviceMetrics(uid, id, user.email || user.uid);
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
}
