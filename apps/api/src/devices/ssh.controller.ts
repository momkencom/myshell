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
import type { SshAuthType, SshConnectionRecord } from "@myshell/contracts";
import { redactDynamicValues, redactSensitiveOutput } from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { SshService, validateSshHost, validateSshUsername } from "./ssh.service.js";

interface SshConnectionInput {
  name?: string;
  host?: string;
  port?: number;
  username?: string;
  authType?: SshAuthType;
  secret?: string;
  passphrase?: string | null;
  deviceId?: string | null;
  platform?: "linux" | "windows" | "darwin";
}

@UseGuards(LocalSessionGuard)
@Controller("v1/ssh-connections")
export class SshController {
  constructor(
    @Inject(MyShellStore) private readonly store: MyShellStore,
    @Inject(SshService) private readonly ssh: SshService,
  ) {}

  @Get()
  async list(@CurrentUid() uid: string) {
    return { connections: await this.store.listSshConnections(uid) };
  }

  @Get(":id")
  async get(@CurrentUid() uid: string, @Param("id") id: string) {
    const connection = await this.store.getSshConnection(uid, id);
    if (!connection) throw new NotFoundException({ error: "ssh-connection-not-found" });
    return { connection };
  }

  @Post()
  async create(@CurrentUid() uid: string, @Body() body: SshConnectionInput) {
    const input = this.validateCreate(body);
    const connection = await this.store.createSshConnection(uid, input);
    return { connection };
  }

  @Patch(":id")
  async update(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: SshConnectionInput,
  ) {
    const existing = await this.store.getSshConnection(uid, id);
    if (!existing) throw new NotFoundException({ error: "ssh-connection-not-found" });
    if (body.authType !== undefined && body.authType !== existing.authType && !body.secret) {
      throw new BadRequestException({ error: "ssh-secret-required-when-changing-auth-type" });
    }

    const patch: Parameters<MyShellStore["updateSshConnection"]>[2] = {};
    if (body.name !== undefined) patch.name = this.cleanName(body.name);
    if (body.host !== undefined) patch.host = this.cleanHost(body.host);
    if (body.port !== undefined) patch.port = this.cleanPort(body.port);
    if (body.username !== undefined) patch.username = this.cleanUsername(body.username);
    if (body.authType !== undefined) patch.authType = this.cleanAuthType(body.authType);
    if (body.secret !== undefined) patch.secret = this.cleanSecret(body.authType ?? existing.authType, body.secret);
    if (body.passphrase !== undefined) patch.passphrase = body.passphrase === null ? null : this.cleanPassphrase(body.passphrase);
    if (body.deviceId !== undefined) patch.deviceId = body.deviceId;
    if (body.platform !== undefined) {
      if (!["linux", "windows", "darwin"].includes(body.platform)) throw new BadRequestException({ error: "invalid-ssh-platform" });
      patch.platform = body.platform;
    }

    const connection = await this.store.updateSshConnection(uid, id, patch);
    if (!connection) throw new NotFoundException({ error: "ssh-connection-not-found" });
    return { connection };
  }

  @Delete(":id")
  async remove(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteSshConnection(uid, id);
    if (!deleted) throw new NotFoundException({ error: "ssh-connection-not-found" });
    return { deleted: true };
  }

  @Post(":id/test")
  async test(@CurrentUid() uid: string, @Param("id") id: string) {
    return this.execute(uid, id, "test", "printf myshell-ssh-ok");
  }

  @Post(":id/run")
  async run(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { command?: string },
  ) {
    const command = typeof body?.command === "string" ? body.command : "";
    if (!command.trim()) throw new BadRequestException({ error: "ssh-command-required" });
    return this.execute(uid, id, "run", command);
  }

  private async execute(uid: string, id: string, action: "test" | "run", command: string) {
    const withSecret = await this.store.getSshConnectionWithSecret(uid, id);
    if (!withSecret) throw new NotFoundException({ error: "ssh-connection-not-found" });
    const { record, secret, passphrase } = withSecret;
    const result = await this.ssh.execute({
      host: record.host,
      port: record.port,
      username: record.username,
      authType: record.authType,
      secret,
      ...(passphrase !== undefined ? { passphrase } : {}),
      command,
    });
    const dynamicRedacted = redactDynamicValues(result.output, [secret, passphrase ?? ""]);
    const output = redactSensitiveOutput(dynamicRedacted.text, 16_384).text;
    const updated = await this.store.updateSshConnectionStatus(uid, id, {
      action,
      status: result.ok ? "connected" : "error",
      ...(result.error !== undefined ? { message: result.error } : {}),
      output,
    });
    await this.store.auditSshOperation(uid, id, {
      action,
      success: result.ok,
      ...(result.error !== undefined ? { error: result.error } : {}),
      ...(result.error === "ssh-execution-timed-out" ? { timedOut: true } : {}),
    });
    return { connection: updated ?? record, result: { ...result, output } };
  }

  private validateCreate(body: SshConnectionInput): {
    name: string;
    host: string;
    port: number;
    username: string;
    authType: SshAuthType;
    secret: string;
    passphrase?: string;
    deviceId?: string;
    platform?: "linux" | "windows" | "darwin";
  } {
    const authType = this.cleanAuthType(body.authType);
    if (body.platform !== undefined && !["linux", "windows", "darwin"].includes(body.platform)) {
      throw new BadRequestException({ error: "invalid-ssh-platform" });
    }
    return {
      name: this.cleanName(body.name),
      host: this.cleanHost(body.host),
      port: this.cleanPort(body.port),
      username: this.cleanUsername(body.username),
      authType,
      secret: this.cleanSecret(authType, body.secret),
      ...(body.passphrase ? { passphrase: this.cleanPassphrase(body.passphrase) } : {}),
      ...(body.deviceId ? { deviceId: body.deviceId } : {}),
      ...(body.platform ? { platform: body.platform } : {}),
    };
  }

  private cleanName(value: unknown): string {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name || name.length > 64) throw new BadRequestException({ error: "invalid-ssh-name" });
    return name;
  }

  private cleanHost(value: unknown): string {
    const host = typeof value === "string" ? value.trim() : "";
    if (!validateSshHost(host)) throw new BadRequestException({ error: "invalid-ssh-host" });
    return host;
  }

  private cleanUsername(value: unknown): string {
    const username = typeof value === "string" ? value.trim() : "";
    if (!validateSshUsername(username)) throw new BadRequestException({ error: "invalid-ssh-username" });
    return username;
  }

  private cleanPort(value: unknown): number {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 65535) {
      throw new BadRequestException({ error: "invalid-ssh-port" });
    }
    return value as number;
  }

  private cleanAuthType(value: unknown): SshAuthType {
    if (value !== "password" && value !== "private-key") {
      throw new BadRequestException({ error: "invalid-ssh-auth-type" });
    }
    return value;
  }

  private cleanSecret(authType: SshAuthType, value: unknown): string {
    const secret = typeof value === "string" ? value : "";
    if (!secret || secret.length > (authType === "private-key" ? 64 * 1024 : 1024)) {
      throw new BadRequestException({ error: "invalid-ssh-secret" });
    }
    if (/[\x00]/.test(secret)) throw new BadRequestException({ error: "invalid-ssh-secret" });
    return secret;
  }

  private cleanPassphrase(value: unknown): string {
    const passphrase = typeof value === "string" ? value : "";
    if (passphrase.length > 1024 || /[\x00]/.test(passphrase)) {
      throw new BadRequestException({ error: "invalid-ssh-passphrase" });
    }
    return passphrase;
  }
}
