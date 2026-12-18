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
import type { EnvScope, EnvSyncDirection } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_SCOPES = new Set<EnvScope>(["workspace", "device", "service", "ai-readable"]);
const VALID_DIRECTIONS = new Set<EnvSyncDirection>(["two-way", "push-only", "pull-only"]);

@Controller("v1/env")
@UseGuards(LocalSessionGuard)
export class EnvController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listEnv(
    @CurrentUid() uid: string,
    @Query("scope") scope?: string,
    @Query("targetId") targetId?: string,
  ) {
    const filters: { scope?: string; targetId?: string } = {};
    if (scope) filters.scope = scope;
    if (targetId) filters.targetId = targetId;
    return { variables: await this.store.listEnvVariables(uid, filters) };
  }

  @Post()
  async createEnv(
    @CurrentUid() uid: string,
    @Body()
    body: {
      key?: string;
      value?: string;
      isSecret?: boolean;
      vaultSecretId?: string;
      scope?: EnvScope;
      targetId?: string;
      syncDirection?: EnvSyncDirection;
    },
  ) {
    if (!body?.key || !body.key.trim()) {
      throw new BadRequestException({ error: "env-key-required" });
    }
    const scope = body.scope && VALID_SCOPES.has(body.scope) ? body.scope : "workspace";
    const syncDirection =
      body.syncDirection && VALID_DIRECTIONS.has(body.syncDirection)
        ? body.syncDirection
        : "two-way";

    const variable = await this.store.upsertEnvVariable(uid, {
      key: body.key,
      isSecret: Boolean(body.isSecret),
      scope,
      syncDirection,
      ...(typeof body.value === "string" ? { value: body.value } : {}),
      ...(typeof body.vaultSecretId === "string" && body.vaultSecretId.trim()
        ? { vaultSecretId: body.vaultSecretId }
        : {}),
      ...(typeof body.targetId === "string" && body.targetId.trim()
        ? { targetId: body.targetId }
        : {}),
    });
    return { variable };
  }

  @Patch(":id")
  async updateEnv(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body: {
      key?: string;
      value?: string;
      isSecret?: boolean;
      vaultSecretId?: string;
      scope?: EnvScope;
      targetId?: string;
      syncDirection?: EnvSyncDirection;
    },
  ) {
    if (!body?.key?.trim()) {
      throw new BadRequestException({ error: "env-key-required" });
    }
    const scope = body.scope && VALID_SCOPES.has(body.scope) ? body.scope : "workspace";
    const syncDirection =
      body.syncDirection && VALID_DIRECTIONS.has(body.syncDirection)
        ? body.syncDirection
        : "two-way";

    const variable = await this.store.upsertEnvVariable(uid, {
      id,
      key: body.key,
      isSecret: Boolean(body.isSecret),
      scope,
      syncDirection,
      ...(typeof body.value === "string" ? { value: body.value } : {}),
      ...(typeof body.vaultSecretId === "string" && body.vaultSecretId.trim()
        ? { vaultSecretId: body.vaultSecretId }
        : {}),
      ...(typeof body.targetId === "string" && body.targetId.trim()
        ? { targetId: body.targetId }
        : {}),
    });
    return { variable };
  }

  @Post("sync")
  async syncEnv(
    @CurrentUid() uid: string,
    @Body() body: { deviceId?: string; mode?: "push" | "pull" | "two-way" },
  ) {
    if (!body?.deviceId?.trim()) {
      throw new BadRequestException({ error: "device-id-required" });
    }
    const mode = body.mode === "push" || body.mode === "pull" ? body.mode : "two-way";
    const result = await this.store.syncEnvWithDevice(uid, body.deviceId.trim(), mode);
    if (!result.ok && result.error === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found" });
    }
    return result;
  }

  @Delete(":id")
  async deleteEnv(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteEnvVariable(uid, id);
    if (!deleted) throw new NotFoundException({ error: "env-variable-not-found", id });
    return { deleted: true, id };
  }
}
