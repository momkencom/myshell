import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  UseGuards,
} from "@nestjs/common";
import type { McpGroupStatus } from "@myshell/contracts";
import { CurrentUid, FirebaseAuthGuard } from "../auth/firebase-auth.guard.js";
import { API_STATUS, API_VERSION } from "../index.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1")
export class OverviewController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("health")
  health() {
    return {
      status: "ok",
      service: "@myshell/api",
      framework: "nestjs",
      database: "postgresql",
      orm: "drizzle-orm",
      version: API_VERSION,
      phase: API_STATUS,
    };
  }

  @UseGuards(FirebaseAuthGuard)
  @Get("overview")
  async overview(@CurrentUid() uid: string) {
    return this.store.getOverview(uid);
  }

  @UseGuards(FirebaseAuthGuard)
  @Get("mcp/tools")
  async mcpTools(@CurrentUid() uid: string) {
    return { toolGroups: await this.store.listMcpToolGroups(uid) };
  }

  @UseGuards(FirebaseAuthGuard)
  @Patch("mcp/tools/:id")
  async updateMcpToolGroup(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { status?: McpGroupStatus; requiresApproval?: boolean },
  ) {
    const updated = await this.store.updateMcpToolGroup(uid, id, body ?? {});
    if (!updated) throw new NotFoundException({ error: "tool-group-not-found", id });
    return { toolGroup: updated };
  }
}
