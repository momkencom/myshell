import "reflect-metadata";
import { Module, type OnModuleInit } from "@nestjs/common";
import { LocalSessionGuard } from "./auth/local-session.guard.js";
import { LocalAuthController } from "./auth/local-auth.controller.js";
import { AdminUsersController } from "./admin/admin-users.controller.js";
import { AdminPlatformController } from "./admin/admin-platform.controller.js";
import { AdminSessionGuard } from "./auth/local-session.guard.js";
import { MyShellStore } from "./store/myshell.store.js";
import { DevicesController } from "./devices/devices.controller.js";
import { DeviceManagementController } from "./devices/device-management.controller.js";
import { DeviceLivenessService } from "./devices/device-liveness.service.js";
import { PoliciesController } from "./policies/policies.controller.js";
import { PairingController } from "./pairing/pairing.controller.js";
import { AuditController } from "./audit/audit.controller.js";
import { OverviewController } from "./overview/overview.controller.js";
import { ApprovalsController } from "./approvals/approvals.controller.js";
import { TokensController } from "./tokens/tokens.controller.js";
import { JobsController } from "./jobs/jobs.controller.js";
import { OAuthController } from "./oauth/oauth.controller.js";
import { VaultController } from "./vault/vault.controller.js";
import { EnvController } from "./env/env.controller.js";
import { AppsController } from "./apps/apps.controller.js";
import { McpGatewayController } from "./mcp-gateway/mcp-gateway.controller.js";
import { SubscriptionsController } from "./subscriptions/subscriptions.controller.js";
import { DevicePluginsController } from "./plugins/device-plugins.controller.js";
import { SshController } from "./ssh/ssh.controller.js";
import { ensureOfficialMarketplaceCatalogSeeded } from "./services/marketplace-seed.js";

@Module({
  controllers: [
    OverviewController,
    DevicesController,
    DeviceManagementController,
    DevicePluginsController,
    SshController,
    PoliciesController,
    PairingController,
    AuditController,
    ApprovalsController,
    TokensController,
    JobsController,
    OAuthController,
    LocalAuthController,
    AdminUsersController,
    AdminPlatformController,
    VaultController,
    EnvController,
    AppsController,
    McpGatewayController,
    SubscriptionsController,
  ],
  providers: [MyShellStore, LocalSessionGuard, AdminSessionGuard, DeviceLivenessService],
  exports: [MyShellStore, LocalSessionGuard],
})
export class AppModule implements OnModuleInit {
  onModuleInit(): void {
    ensureOfficialMarketplaceCatalogSeeded(false);
  }
}
