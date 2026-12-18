import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { SecretScope } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_SCOPES = new Set<SecretScope>(["workspace", "device", "service"]);

@Controller("v1/vault")
@UseGuards(LocalSessionGuard)
export class VaultController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listSecrets(@CurrentUid() uid: string) {
    return { secrets: await this.store.listVaultSecrets(uid) };
  }

  @Post()
  async createSecret(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      scope?: SecretScope;
      deviceId?: string;
      serviceId?: string;
      value?: string;
    },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException({ error: "secret-name-required" });
    }
    if (!body?.value || typeof body.value !== "string" || body.value.trim().length === 0) {
      throw new BadRequestException({ error: "secret-value-required" });
    }
    const scope: SecretScope = body.scope && VALID_SCOPES.has(body.scope) ? body.scope : "workspace";
    const secret = await this.store.createVaultSecret(uid, {
      name: body.name.trim(),
      scope,
      plaintextValue: body.value,
      ...(typeof body.description === "string" ? { description: body.description } : {}),
      ...(typeof body.deviceId === "string" && body.deviceId.trim() ? { deviceId: body.deviceId } : {}),
      ...(typeof body.serviceId === "string" && body.serviceId.trim() ? { serviceId: body.serviceId } : {}),
    });
    return { secret };
  }

  @Post(":id/rotate")
  async rotateSecret(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { value?: string },
  ) {
    if (!body?.value || typeof body.value !== "string" || body.value.trim().length === 0) {
      throw new BadRequestException({ error: "secret-value-required" });
    }
    const secret = await this.store.rotateVaultSecret(uid, id, body.value);
    if (!secret) throw new NotFoundException({ error: "secret-not-found", id });
    return { secret };
  }

  @Delete(":id")
  async deleteSecret(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteVaultSecret(uid, id);
    if (!deleted) throw new NotFoundException({ error: "secret-not-found", id });
    return { deleted: true, id };
  }
}
