import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { Platform } from "@myshell/contracts";
import { adminAuth } from "../../../../src/lib/firebase-admin.js";
import { CurrentUid, FirebaseAuthGuard } from "../auth/firebase-auth.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1")
export class DevicesController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @UseGuards(FirebaseAuthGuard)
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

  @UseGuards(FirebaseAuthGuard)
  @Get("devices/:id")
  async getDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.getDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
  }

  @UseGuards(FirebaseAuthGuard)
  @Post("devices/:id/heartbeat")
  async deviceHeartbeat(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.recordHeartbeat(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found-or-revoked", id });
    return { device };
  }

  @UseGuards(FirebaseAuthGuard)
  @Post("devices/:id/revoke")
  async revokeDevice(@CurrentUid() uid: string, @Param("id") id: string) {
    const device = await this.store.revokeDevice(uid, id);
    if (!device) throw new NotFoundException({ error: "device-not-found", id });
    return { device };
  }

  @UseGuards(FirebaseAuthGuard)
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
    @Headers("authorization") authHeader: string | undefined,
    @Body()
    body: {
      code?: string;
      name?: string;
      hostname?: string;
      platform?: Platform;
    },
  ) {
    if (typeof body?.code !== "string" || body.code.trim().length < 8 || body.code.length > 64) {
      throw new BadRequestException({ error: "invalid-pairing-code-format" });
    }
    if (body.name !== undefined && (typeof body.name !== "string" || body.name.length > 160)) {
      throw new BadRequestException({ error: "invalid-device-name" });
    }
    if (body.hostname !== undefined && (typeof body.hostname !== "string" || body.hostname.length > 253)) {
      throw new BadRequestException({ error: "invalid-device-hostname" });
    }
    if (body.platform !== undefined && !["linux", "windows", "darwin"].includes(body.platform)) {
      throw new BadRequestException({ error: "invalid-device-platform" });
    }

    let expectedUid: string | undefined;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        expectedUid = decoded.uid;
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
    @Body() body: { deviceId?: string },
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
    const device = await this.store.recordAgentHeartbeat(verified.deviceId);
    if (!device) {
      throw new NotFoundException({ error: "device-not-found-or-revoked" });
    }
    return { ok: true, lastHeartbeatAt: device.lastHeartbeatAt };
  }
}
