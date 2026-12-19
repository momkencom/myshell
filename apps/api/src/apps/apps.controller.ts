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
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1/apps")
@UseGuards(LocalSessionGuard)
export class AppsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("marketplace")
  async marketplace(@CurrentUid() uid: string) {
    const apps = await this.store.listMarketplaceApps(uid);
    return {
      apps: apps.map((app) => ({
        ...app,
        actionsCount: this.store.listAppActions(app.id).length,
      })),
    };
  }

  @Get("installed")
  async installed(@CurrentUid() uid: string) {
    return this.store.listInstalledApps(uid);
  }

  @Get(":appId/actions")
  async appActions(@Param("appId") appId: string) {
    return { appId, actions: this.store.listAppActions(appId) };
  }

  @Post(":appId/actions/:actionId")
  async executeAction(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email: string; name?: string | null; isAdmin: boolean },
    @Param("appId") appId: string,
    @Param("actionId") actionId: string,
    @Body() body: { connectionId?: string; params?: Record<string, unknown> },
  ) {
    if (!body?.connectionId || typeof body.connectionId !== "string") {
      throw new BadRequestException({ error: "connection-id-required" });
    }
    const actor = user.email || user.uid;
    const result = await this.store.runAppAction(uid, appId, actionId, {
      connectionId: body.connectionId.trim(),
      params: body.params && typeof body.params === "object" ? body.params : {},
      actor: "workspace-owner",
    });
    if (result.reason === "app-not-found" || result.reason === "app-action-not-found" || result.reason === "service-not-found") {
      throw new NotFoundException({ error: result.reason, appId, actionId });
    }
    if (!result.allowed && result.reason.startsWith("missing-param:")) {
      throw new BadRequestException({ error: result.reason });
    }
    if (!result.allowed && result.reason.startsWith("invalid-param:")) {
      throw new BadRequestException({ error: result.reason });
    }
    if (!result.allowed && result.reason === "connection-app-mismatch") {
      throw new BadRequestException({ error: result.reason });
    }
    return { ...result, requestedBy: actor };
  }

  @Get(":appId/connections")
  async appConnections(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.listAppConnections(uid, appId);
    if (!result.installed) {
      throw new NotFoundException({ error: "app-not-installed", appId });
    }
    return { appId, connections: result.connections };
  }

  @Post(":appId/install")
  async install(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.installMarketplaceApp(uid, appId);
    if (result.error === "app-not-found") {
      throw new NotFoundException({ error: result.error, appId });
    }
    if (result.error || !result.installation) {
      throw new BadRequestException({ error: result.error ?? "app-install-failed" });
    }
    return { installation: result.installation };
  }

  @Delete(":appId")
  async uninstall(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const deleted = await this.store.uninstallMarketplaceApp(uid, appId);
    if (!deleted) throw new NotFoundException({ error: "app-installation-not-found", appId });
    return { deleted: true, appId };
  }
}
