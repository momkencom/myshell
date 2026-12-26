import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { SkillsMarketplaceService } from "./skills-marketplace.service.js";

@Controller("v1/marketplace")
@UseGuards(LocalSessionGuard)
export class MarketplaceController {
  constructor(
    @Inject(SkillsMarketplaceService)
    private readonly marketplaceService: SkillsMarketplaceService,
  ) {}

  @Get("skills")
  async searchOrListSkills(
    @Query("q") q?: string,
    @Query("page") page?: string,
    @Query("sortBy") sortBy?: "installs" | "name" | "trending",
  ) {
    const pageNum = page ? parseInt(page, 10) : 0;
    return this.marketplaceService.fetchCatalog({
      ...(q ? { q } : {}),
      page: Number.isFinite(pageNum) ? pageNum : 0,
      ...(sortBy ? { sortBy } : {}),
    });
  }

  @Get("skills/detail")
  async getSkillDetail(
    @Query("source") source?: string,
    @Query("skillId") skillId?: string,
  ) {
    const cleanSource = source?.trim();
    const cleanSkillId = skillId?.trim();
    if (!cleanSource || !cleanSkillId) {
      throw new BadRequestException({ error: "source-and-skillId-required" });
    }
    return this.marketplaceService.getSkillDetail(cleanSource, cleanSkillId);
  }

  @Get("skills/fleet")
  async getFleetSkillsInventory(
    @CurrentUid() uid: string,
    @Query("refresh") refresh?: string,
  ) {
    const shouldRefresh = refresh === "1" || refresh === "true";
    return this.marketplaceService.getFleetSkillsInventory(uid, shouldRefresh);
  }

  @Post("skills/deploy")
  async batchDeploySkill(
    @CurrentUid() uid: string,
    @Body()
    body: {
      operation?: "install" | "update" | "remove" | "check";
      skillName?: unknown;
      source?: unknown;
      sourceUrl?: unknown;
      description?: unknown;
      content?: unknown;
      files?: unknown;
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
    const description = typeof body?.description === "string" ? body.description.trim() : undefined;
    const content = typeof body?.content === "string" ? body.content : undefined;
    const overwrite = body?.overwrite === true;
    const useCli = body?.useCli !== false;
    const files =
      body?.files && typeof body.files === "object" && !Array.isArray(body.files)
        ? (body.files as Record<string, string>)
        : undefined;

    return this.marketplaceService.batchSkillAction(uid, uid, {
      operation,
      skillName,
      ...(source ? { source } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(description ? { description } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(files ? { files } : {}),
      deviceIds,
      overwrite,
      useCli,
    });
  }

  @Get("mcp-servers/preview")
  async getOfficialMcpServersPreview() {
    const servers = this.marketplaceService.getOfficialMcpServersPreview();
    return {
      servers,
      total: servers.length,
      phase: 2,
      roadmapNote: "Phase 1 focuses on AI Skills (~/.agents/skills) via skills.sh & npx skills CLI. Official MCP Servers expand here in Phase 2.",
    };
  }
}
