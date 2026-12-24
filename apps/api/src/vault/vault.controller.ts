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
  Query,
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
  async listSecrets(
    @CurrentUid() uid: string,
    @Query("prefix") prefix?: string,
  ) {
    return {
      secrets: await this.store.listVaultSecrets(
        uid,
        prefix ? { pathPrefix: prefix } : undefined,
      ),
    };
  }

  @Get("requests")
  async listSecretRequests(
    @CurrentUid() uid: string,
    @Query("status") status?: string,
  ) {
    return { requests: await this.store.listSecretRequests(uid, status) };
  }

  @Post("requests")
  async createSecretRequest(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      path?: string;
      description?: string;
      scope?: SecretScope;
      allowedDeviceIds?: string[];
      isOneTime?: boolean;
      requestedBy?: string;
    },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException({ error: "secret-name-required" });
    }
    const scope: SecretScope = body.scope && VALID_SCOPES.has(body.scope) ? body.scope : "workspace";
    try {
      const request = await this.store.createSecretRequest(uid, {
        name: body.name.trim(),
        ...(body.path?.trim() ? { path: body.path.trim() } : {}),
        ...(typeof body.description === "string" ? { description: body.description } : {}),
        scope,
        ...(Array.isArray(body.allowedDeviceIds) ? { allowedDeviceIds: body.allowedDeviceIds } : {}),
        isOneTime: Boolean(body.isOneTime),
        requestedBy: body.requestedBy?.trim() || "workspace-owner",
      });
      return { request, entryUrl: `/vault?request=${encodeURIComponent(request.id)}` };
    } catch (error) {
      throw new BadRequestException({
        error: error instanceof Error ? error.message : "invalid-vault-path",
      });
    }
  }

  @Post("requests/:id/fulfill")
  async fulfillSecretRequest(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { value?: string },
  ) {
    if (!body?.value || typeof body.value !== "string" || body.value.trim().length === 0) {
      throw new BadRequestException({ error: "secret-value-required" });
    }
    const result = await this.store.fulfillSecretRequest(uid, id, body.value);
    if (result.error === "secret-request-not-found") {
      throw new NotFoundException({ error: result.error, id });
    }
    if (result.error) {
      throw new BadRequestException({ error: result.error });
    }
    return { request: result.request, secret: result.secret };
  }

  @Delete("requests/:id")
  async cancelSecretRequest(@CurrentUid() uid: string, @Param("id") id: string) {
    const cancelled = await this.store.cancelSecretRequest(uid, id);
    if (!cancelled) throw new NotFoundException({ error: "secret-request-not-found", id });
    return { cancelled: true, id };
  }

  @Post()
  async createSecret(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      path?: string;
      description?: string;
      scope?: SecretScope;
      deviceId?: string;
      allowedDeviceIds?: string[];
      serviceId?: string;
      isOneTime?: boolean;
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
    try {
      const secret = await this.store.createVaultSecret(uid, {
        name: body.name.trim(),
        scope,
        plaintextValue: body.value,
        ...(body.path?.trim() ? { path: body.path.trim() } : {}),
        ...(typeof body.description === "string" ? { description: body.description } : {}),
        ...(typeof body.deviceId === "string" && body.deviceId.trim() ? { deviceId: body.deviceId } : {}),
        ...(Array.isArray(body.allowedDeviceIds) ? { allowedDeviceIds: body.allowedDeviceIds } : {}),
        ...(typeof body.serviceId === "string" && body.serviceId.trim() ? { serviceId: body.serviceId } : {}),
        isOneTime: Boolean(body.isOneTime),
      });
      return { secret };
    } catch (error) {
      throw new BadRequestException({
        error: error instanceof Error ? error.message : "invalid-vault-path",
      });
    }
  }

  @Get(":id/versions")
  async listVersions(@CurrentUid() uid: string, @Param("id") id: string) {
    return { versions: await this.store.listVaultSecretVersions(uid, id) };
  }

  @Post(":id/rollback")
  async rollbackSecret(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { version?: number },
  ) {
    if (typeof body?.version !== "number" || !Number.isInteger(body.version) || body.version < 1) {
      throw new BadRequestException({ error: "valid-version-required" });
    }
    const secret = await this.store.rollbackVaultSecret(uid, id, body.version);
    if (!secret) throw new NotFoundException({ error: "secret-version-not-found", id });
    return { secret };
  }

  @Post(":id/rotate")
  async rotateSecret(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { value?: string; note?: string },
  ) {
    if (!body?.value || typeof body.value !== "string" || body.value.trim().length === 0) {
      throw new BadRequestException({ error: "secret-value-required" });
    }
    const secret = await this.store.rotateVaultSecret(uid, id, body.value, body.note);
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
