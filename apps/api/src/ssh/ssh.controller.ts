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
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import type { Platform, SshActionType, SshAuthType } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { resolvePublicOrigin } from "../agent-bundle.js";
import { SshValidationError } from "./ssh-agent.service.js";
import { MyShellStore } from "../store/myshell.store.js";

function mapSshError(err: unknown): never {
  if (err instanceof SshValidationError) {
    if (err.code === "ssh-connection-not-found" || err.code === "device-not-found") {
      throw new NotFoundException({ error: err.code, message: err.message });
    }
    throw new BadRequestException({ error: err.code, message: err.message });
  }
  throw err;
}

@UseGuards(LocalSessionGuard)
@Controller("v1/ssh-connections")
export class SshController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async list(@CurrentUid() uid: string) {
    return { connections: await this.store.listSshConnections(uid) };
  }

  @Post()
  async create(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authType?: SshAuthType;
      secret?: string;
      passphrase?: string;
      deviceId?: string;
      platform?: Platform;
      installService?: boolean;
      useSudo?: boolean;
    },
  ) {
    if (!body?.host || !body?.username || !body?.secret) {
      throw new BadRequestException({
        error: "missing-ssh-fields",
        message: "Host, username, and SSH password or private key are required.",
      });
    }
    try {
      const connection = await this.store.createSshConnection(uid, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        host: body.host,
        ...(body.port !== undefined ? { port: body.port } : {}),
        username: body.username,
        authType: body.authType ?? "password",
        secret: body.secret,
        ...(body.passphrase !== undefined ? { passphrase: body.passphrase } : {}),
        ...(body.deviceId !== undefined ? { deviceId: body.deviceId } : {}),
        ...(body.platform !== undefined ? { platform: body.platform } : {}),
        ...(body.installService !== undefined ? { installService: body.installService } : {}),
        ...(body.useSudo !== undefined ? { useSudo: body.useSudo } : {}),
      });
      return { connection };
    } catch (err) {
      mapSshError(err);
    }
  }

  @Patch(":id")
  async update(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      host?: string;
      port?: number;
      username?: string;
      authType?: SshAuthType;
      secret?: string;
      passphrase?: string | null;
      deviceId?: string | null;
      platform?: Platform;
      installService?: boolean;
      useSudo?: boolean;
    },
  ) {
    try {
      const connection = await this.store.updateSshConnection(uid, id, body ?? {});
      if (!connection) {
        throw new NotFoundException({ error: "ssh-connection-not-found", id });
      }
      return { connection };
    } catch (err) {
      mapSshError(err);
    }
  }

  @Delete(":id")
  async remove(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteSshConnection(uid, id);
    if (!deleted) {
      throw new NotFoundException({ error: "ssh-connection-not-found", id });
    }
    return { deleted: true, id };
  }

  private async handleAction(
    req: Request,
    uid: string,
    id: string,
    action: SshActionType,
    body?: { serverUrl?: string; deviceId?: string },
  ) {
    const serverUrl = body?.serverUrl?.trim() || resolvePublicOrigin(req.headers);
    try {
      return await this.store.runSshAgentAction(uid, id, action, serverUrl, body?.deviceId);
    } catch (err) {
      mapSshError(err);
    }
  }

  @Post(":id/test")
  async test(
    @Req() req: Request,
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { serverUrl?: string },
  ) {
    return this.handleAction(req, uid, id, "test", body);
  }

  @Post(":id/install")
  async install(
    @Req() req: Request,
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { serverUrl?: string; deviceId?: string },
  ) {
    return this.handleAction(req, uid, id, "install", body);
  }

  @Post(":id/repair")
  async repair(
    @Req() req: Request,
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { serverUrl?: string; deviceId?: string },
  ) {
    return this.handleAction(req, uid, id, "repair", body);
  }

  @Post(":id/upgrade")
  async upgrade(
    @Req() req: Request,
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { serverUrl?: string; deviceId?: string },
  ) {
    return this.handleAction(req, uid, id, "upgrade", body);
  }
}
