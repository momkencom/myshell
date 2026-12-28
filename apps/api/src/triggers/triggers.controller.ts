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
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import type { TriggerTargetType } from "@myshell/contracts";
import {
  createWebhookTrigger,
  deleteWebhookTrigger,
  listTriggerDeliveries,
  listWebhookTriggers,
  updateWebhookTrigger,
} from "@myshell/database";
import { CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import { resolveWorkspaceContext } from "../workspace/workspace-context.js";
import { TriggersService } from "./triggers.service.js";

const VALID_TARGET_TYPES = new Set<TriggerTargetType>(["none", "webhook", "device_job", "mcp_tool"]);

@UseGuards(LocalSessionGuard)
@Controller("v1/triggers")
export class TriggersController {
  constructor(@Inject(TriggersService) private readonly triggersService: TriggersService) {}

  @Get()
  list(@Req() req: Request, @CurrentUser() user: { uid: string; email: string }) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:read");
    return { triggers: listWebhookTriggers(ctx.targetUid) };
  }

  @Post()
  create(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Body()
    body: {
      name?: string;
      appId?: string;
      eventType?: string;
      enabled?: boolean;
      targetType?: TriggerTargetType;
      targetUrl?: string;
      targetDeviceId?: string;
      targetActionId?: string;
      eventFilter?: Record<string, unknown>;
      retryMax?: number;
      signingSecret?: string;
    },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:write");
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) throw new BadRequestException({ error: "trigger-name-required" });
    const eventType =
      typeof body?.eventType === "string" && body.eventType.trim()
        ? body.eventType.trim().slice(0, 80)
        : "webhook.event";
    const targetType: TriggerTargetType =
      body?.targetType && VALID_TARGET_TYPES.has(body.targetType) ? body.targetType : "none";

    if (targetType === "webhook") {
      if (!body?.targetUrl?.trim()) throw new BadRequestException({ error: "target-url-required" });
      const check = validateServiceEndpointUrl(body.targetUrl.trim(), "direct-http");
      if (!check.ok) throw new BadRequestException({ error: check.error });
    }

    const created = createWebhookTrigger(ctx.targetUid, {
      name: name.slice(0, 80),
      ...(typeof body?.appId === "string" && body.appId.trim() ? { appId: body.appId.trim() } : {}),
      eventType,
      ...(typeof body?.enabled === "boolean" ? { enabled: body.enabled } : {}),
      targetType,
      ...(typeof body?.targetUrl === "string" && body.targetUrl.trim()
        ? { targetUrl: body.targetUrl.trim() }
        : {}),
      ...(typeof body?.targetDeviceId === "string" && body.targetDeviceId.trim()
        ? { targetDeviceId: body.targetDeviceId.trim() }
        : {}),
      ...(typeof body?.targetActionId === "string" && body.targetActionId.trim()
        ? { targetActionId: body.targetActionId.trim() }
        : {}),
      ...(body?.eventFilter && typeof body.eventFilter === "object"
        ? { eventFilter: body.eventFilter }
        : {}),
      ...(typeof body?.retryMax === "number" ? { retryMax: body.retryMax } : {}),
      ...(typeof body?.signingSecret === "string" && body.signingSecret.trim()
        ? { signingSecret: body.signingSecret.trim() }
        : {}),
    });

    return {
      trigger: created.trigger,
      signingSecretOnce: created.signingSecretPlaintext,
    };
  }

  @Get("deliveries")
  deliveries(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Query("triggerId") triggerId?: string,
    @Query("limit") limitRaw?: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:read");
    const limit = limitRaw ? Number(limitRaw) : 100;
    return {
      deliveries: listTriggerDeliveries(ctx.targetUid, {
        ...(triggerId ? { triggerId } : {}),
        limit: Number.isFinite(limit) ? limit : 100,
      }),
    };
  }

  @Post("deliveries/:deliveryId/retry")
  async retry(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("deliveryId") deliveryId: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:write");
    const delivery = await this.triggersService.retryDelivery(ctx.targetUid, deliveryId);
    if (!delivery) throw new NotFoundException({ error: "delivery-not-found" });
    return { delivery };
  }

  @Patch(":id")
  update(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body()
    body: Partial<{
      name: string;
      eventType: string;
      enabled: boolean;
      targetType: TriggerTargetType;
      targetUrl: string | null;
      targetDeviceId: string | null;
      targetActionId: string | null;
      eventFilter: Record<string, unknown>;
      retryMax: number;
    }>,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:write");
    if (body.targetType === "webhook" && typeof body.targetUrl === "string") {
      const check = validateServiceEndpointUrl(body.targetUrl.trim(), "direct-http");
      if (!check.ok) throw new BadRequestException({ error: check.error });
    }
    const updated = updateWebhookTrigger(ctx.targetUid, id, body);
    if (!updated) throw new NotFoundException({ error: "trigger-not-found" });
    return { trigger: updated };
  }

  @Post(":id/test")
  async testFire(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body() body?: { payload?: Record<string, unknown> },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:write");
    const delivery = await this.triggersService.fireTestEvent(ctx.targetUid, id, body?.payload);
    if (!delivery) throw new NotFoundException({ error: "trigger-not-found" });
    return { delivery };
  }

  @Delete(":id")
  remove(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "triggers:write");
    const deleted = deleteWebhookTrigger(ctx.targetUid, id);
    if (!deleted) throw new NotFoundException({ error: "trigger-not-found" });
    return { deleted: true, id };
  }
}
