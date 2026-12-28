import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import type { MarketplaceDeviceSkillResult } from "@myshell/contracts";
import { AdminSessionGuard, CurrentUid } from "../auth/local-session.guard.js";
import { SkillsMarketplaceService } from "../marketplace/skills-marketplace.service.js";
import { MyShellStore } from "../store/myshell.store.js";
import {
  addAdminMarketplaceTool,
  createAdminMarketplaceItem,
  deleteAdminMarketplaceInstallation,
  deleteAdminMarketplaceItem,
  deleteAdminMarketplaceTool,
  groupTargetDevicesByOwner,
  listAdminMarketplaceCatalog,
  listAdminMarketplaceInstallations,
  listAdminMarketplaceTargetDevices,
  recordMarketplaceSkillTestAudit,
  seedBuiltinOfficialMcpServers,
  updateAdminMarketplaceInstallation,
  updateAdminMarketplaceItem,
  updateAdminMarketplaceItemStatus,
  type AdminMarketplaceToolInput,
  type AdminMarketplaceUpsertInput,
  type MarketplaceRiskLevel,
} from "./admin-marketplace.service.js";

function mapMarketplaceError(error: unknown): never {
  if (error instanceof NotFoundException || error instanceof ConflictException) {
    throw error;
  }
  const code = error instanceof Error ? error.message : "marketplace-operation-failed";
  if (code === "marketplace-slug-already-exists") {
    throw new ConflictException({ error: code });
  }
  if (code === "marketplace-owner-not-found") {
    throw new NotFoundException({ error: code });
  }
  throw new BadRequestException({ error: code });
}

@Controller("v1/admin/marketplace")
@UseGuards(AdminSessionGuard)
export class AdminMarketplaceController {
  constructor(
    @Inject(SkillsMarketplaceService)
    private readonly skillsMarketplace: SkillsMarketplaceService,
    @Inject(MyShellStore)
    private readonly store: MyShellStore,
  ) {}

  @Get()
  getOverview() {
    const liveDeviceIds = new Set(this.store.relay.listConnectedDeviceIds());
    const catalog = listAdminMarketplaceCatalog();
    const officialMcpServers = this.skillsMarketplace.getOfficialMcpServersPreview();
    const installations = listAdminMarketplaceInstallations();
    const skillsFeed = this.skillsMarketplace.getCacheStatus();
    const devices = listAdminMarketplaceTargetDevices(liveDeviceIds);

    return {
      summary: {
        catalogTotal: catalog.length,
        publishedCount: catalog.filter((item) => item.isPublished).length,
        featuredCount: catalog.filter((item) => item.featured).length,
        globalCount: catalog.filter((item) => item.visibility === "global").length,
        privateCount: catalog.filter((item) => item.visibility === "private").length,
        officialMcpCount: officialMcpServers.length,
        installationsTotal: installations.length,
        activeInstallationsCount: installations.filter((inst) => inst.enabled).length,
      },
      catalog,
      officialMcpServers,
      installations,
      devices,
      skillsFeed,
    };
  }

  @Post("catalog")
  createCatalogItem(
    @CurrentUid() actorUid: string,
    @Body() body: Omit<AdminMarketplaceUpsertInput, "actorUid">,
  ) {
    try {
      const item = createAdminMarketplaceItem({
        ...body,
        actorUid,
      });
      return { ok: true, item };
    } catch (error) {
      mapMarketplaceError(error);
    }
  }

  @Put("catalog/:id")
  updateCatalogItem(
    @CurrentUid() actorUid: string,
    @Param("id") id: string,
    @Body() body: Partial<Omit<AdminMarketplaceUpsertInput, "actorUid">>,
  ) {
    try {
      const item = updateAdminMarketplaceItem(id, {
        ...body,
        actorUid,
      });
      if (!item) throw new NotFoundException({ error: "marketplace-item-not-found" });
      return { ok: true, item };
    } catch (error) {
      mapMarketplaceError(error);
    }
  }

  @Patch("catalog/:id/status")
  updateCatalogItemStatus(
    @CurrentUid() actorUid: string,
    @Param("id") id: string,
    @Body() body: { isPublished?: boolean; featured?: boolean },
  ) {
    if (body?.isPublished !== undefined && typeof body.isPublished !== "boolean") {
      throw new BadRequestException({ error: "invalid-published-flag" });
    }
    if (body?.featured !== undefined && typeof body.featured !== "boolean") {
      throw new BadRequestException({ error: "invalid-featured-flag" });
    }
    const item = updateAdminMarketplaceItemStatus(id, {
      actorUid,
      ...(typeof body?.isPublished === "boolean" ? { isPublished: body.isPublished } : {}),
      ...(typeof body?.featured === "boolean" ? { featured: body.featured } : {}),
    });
    if (!item) throw new NotFoundException({ error: "marketplace-item-not-found" });
    return { ok: true, item };
  }

  @Delete("catalog/:id")
  deleteCatalogItem(@CurrentUid() actorUid: string, @Param("id") id: string) {
    const deleted = deleteAdminMarketplaceItem(id, actorUid);
    if (!deleted) throw new NotFoundException({ error: "marketplace-item-not-found" });
    return { ok: true, deleted: true };
  }

  @Post("catalog/:id/tools")
  addTool(
    @CurrentUid() actorUid: string,
    @Param("id") id: string,
    @Body() body: AdminMarketplaceToolInput,
  ) {
    try {
      const tool = addAdminMarketplaceTool(id, actorUid, body);
      if (!tool) throw new NotFoundException({ error: "marketplace-item-not-found" });
      return { ok: true, tool };
    } catch (error) {
      mapMarketplaceError(error);
    }
  }

  @Delete("tools/:toolId")
  deleteTool(@CurrentUid() actorUid: string, @Param("toolId") toolId: string) {
    const deleted = deleteAdminMarketplaceTool(toolId, actorUid);
    if (!deleted) throw new NotFoundException({ error: "marketplace-tool-not-found" });
    return { ok: true, deleted: true };
  }

  @Post("official-mcp/seed")
  seedOfficialMcp(@CurrentUid() actorUid: string) {
    const result = seedBuiltinOfficialMcpServers(actorUid);
    return {
      ok: true,
      ...result,
      officialMcpServers: this.skillsMarketplace.getOfficialMcpServersPreview(),
    };
  }

  @Patch("installations/:id")
  updateInstallation(
    @CurrentUid() actorUid: string,
    @Param("id") id: string,
    @Body()
    body: {
      enabled?: boolean;
      exposeViaMcp?: boolean;
      defaultRisk?: MarketplaceRiskLevel;
      status?: "installed" | "disabled" | "error" | "pending";
    },
  ) {
    if (
      body?.defaultRisk !== undefined &&
      body.defaultRisk !== "read" &&
      body.defaultRisk !== "write" &&
      body.defaultRisk !== "destructive" &&
      body.defaultRisk !== "privileged"
    ) {
      throw new BadRequestException({ error: "invalid-default-risk" });
    }
    const installation = updateAdminMarketplaceInstallation(id, {
      actorUid,
      ...(typeof body?.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(typeof body?.exposeViaMcp === "boolean" ? { exposeViaMcp: body.exposeViaMcp } : {}),
      ...(body?.defaultRisk ? { defaultRisk: body.defaultRisk } : {}),
      ...(body?.status ? { status: body.status } : {}),
    });
    if (!installation) {
      throw new NotFoundException({ error: "marketplace-installation-not-found" });
    }
    return { ok: true, installation };
  }

  @Delete("installations/:id")
  deleteInstallation(@CurrentUid() actorUid: string, @Param("id") id: string) {
    const deleted = deleteAdminMarketplaceInstallation(id, actorUid);
    if (!deleted) {
      throw new NotFoundException({ error: "marketplace-installation-not-found" });
    }
    return { ok: true, deleted: true };
  }

  @Post("skills-cache/clear")
  clearSkillsCache() {
    return {
      ok: true,
      ...this.skillsMarketplace.clearCaches(),
    };
  }

  @Post("skills/test-deploy")
  async testSkillDeploy(
    @CurrentUid() actorUid: string,
    @Body()
    body: {
      operation?: "install" | "update" | "remove" | "check";
      skillName?: unknown;
      source?: unknown;
      sourceUrl?: unknown;
      description?: unknown;
      content?: unknown;
      deviceIds?: unknown;
      overwrite?: unknown;
      useCli?: unknown;
    },
  ) {
    const operation =
      body?.operation === "update" ||
      body?.operation === "remove" ||
      body?.operation === "check"
        ? body.operation
        : "install";

    const skillName = typeof body?.skillName === "string" ? body.skillName.trim() : "";
    if (!skillName && operation !== "check") {
      throw new BadRequestException({ error: "skillName-required" });
    }

    const deviceIds = Array.isArray(body?.deviceIds)
      ? body.deviceIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim()))
      : [];
    if (deviceIds.length === 0) {
      throw new BadRequestException({ error: "at-least-one-deviceId-required" });
    }

    const source = typeof body?.source === "string" ? body.source.trim() : undefined;
    const sourceUrl = typeof body?.sourceUrl === "string" ? body.sourceUrl.trim() : undefined;
    const description =
      typeof body?.description === "string" ? body.description.trim() : undefined;
    const content = typeof body?.content === "string" ? body.content : undefined;
    const overwrite = body?.overwrite === true;
    const useCli = body?.useCli !== false;

    const { byOwner, missingIds } = groupTargetDevicesByOwner(deviceIds);
    const resultsByDevice = new Map<string, MarketplaceDeviceSkillResult>();

    for (const missingId of missingIds) {
      resultsByDevice.set(missingId, {
        deviceId: missingId,
        deviceName: missingId,
        ok: false,
        status: "failed",
        error: "device-not-found",
        durationMs: 0,
      });
    }

    for (const [ownerUid, ownerDeviceIds] of byOwner.entries()) {
      const batchRes = await this.skillsMarketplace.batchSkillAction(
        ownerUid,
        `admin:${actorUid}`,
        {
          operation,
          skillName,
          ...(source ? { source } : {}),
          ...(sourceUrl ? { sourceUrl } : {}),
          ...(description ? { description } : {}),
          ...(content !== undefined ? { content } : {}),
          deviceIds: ownerDeviceIds,
          overwrite,
          useCli,
        },
      );
      for (const item of batchRes.results) {
        resultsByDevice.set(item.deviceId, item);
      }
    }

    const results = deviceIds.map(
      (id) =>
        resultsByDevice.get(id) ?? {
          deviceId: id,
          deviceName: id,
          ok: false,
          status: "failed",
          error: "device-not-found",
          durationMs: 0,
        },
    );

    const successCount = results.filter((r) => r.ok).length;
    recordMarketplaceSkillTestAudit({
      actorUid,
      operation,
      skillName,
      deviceCount: results.length,
      successCount,
    });

    return {
      ok: true,
      operation,
      skillName,
      ...(source ? { source } : {}),
      testedAt: new Date().toISOString(),
      results,
    };
  }
}
