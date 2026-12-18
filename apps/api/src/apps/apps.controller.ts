import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1/apps")
@UseGuards(LocalSessionGuard)
export class AppsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("marketplace")
  async marketplace(@CurrentUid() uid: string) {
    return { apps: await this.store.listMarketplaceApps(uid) };
  }

  @Get("installed")
  async installed(@CurrentUid() uid: string) {
    return this.store.listInstalledApps(uid);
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
