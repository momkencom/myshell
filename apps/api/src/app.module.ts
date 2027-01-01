import "reflect-metadata";
import { Module } from "@nestjs/common";
import { LocalSessionGuard } from "./auth/local-session.guard.js";
import { LocalAuthController } from "./auth/local-auth.controller.js";
import { AdminUsersController } from "./admin/admin-users.controller.js";
import { AdminPlatformController } from "./admin/admin-platform.controller.js";
import { AdminMarketplaceController } from "./admin/admin-marketplace.controller.js";
import { AdminSessionGuard } from "./auth/local-session.guard.js";
import { MyShellStore } from "./store/myshell.store.js";
import { DevicesController } from "./devices/devices.controller.js";
import { DeviceManagementController } from "./devices/device-management.controller.js";
import { DeviceVerificationController } from "./devices/device-verification.controller.js";
import { DeviceLivenessService } from "./devices/device-liveness.service.js";
import { HostDeviceService } from "./devices/host-device.service.js";
import { MonitoringSchedulerService } from "./mcp/monitoring-runner.js";
import { McpHealthSchedulerService } from "./mcp/mcp-health-scheduler.service.js";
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
import { SubscriptionsController } from "./subscriptions/subscriptions.controller.js";
import { ServicesController } from "./services/services.controller.js";
import { SchedulesController } from "./schedules/schedules.controller.js";
import { McpSuiteController } from "./mcp/mcp-suite.controller.js";
import { McpRegistryController } from "./mcp/mcp-registry.controller.js";
import { McpOAuthCallbackController } from "./mcp/mcp-oauth.controller.js";
import { DiscoveryController } from "./mcp/discovery.controller.js";
import { PluginPackController } from "./mcp/plugin-pack.controller.js";
import { MarketplaceController } from "./marketplace/marketplace.controller.js";
import { SkillsMarketplaceService } from "./marketplace/skills-marketplace.service.js";
import { GatewayController } from "./mcp/gateway.controller.js";
import { TriggersController } from "./triggers/triggers.controller.js";
import { TriggersService } from "./triggers/triggers.service.js";
import { WorkspaceRbacController } from "./workspace/workspace-rbac.controller.js";
import { SshController } from "./devices/ssh.controller.js";
import { SshService } from "./devices/ssh.service.js";

@Module({
  controllers: [
    OverviewController,
    DevicesController,
    DeviceManagementController,
    DeviceVerificationController,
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
    AdminMarketplaceController,
    VaultController,
    EnvController,
    SubscriptionsController,
    ServicesController,
    SchedulesController,
    McpSuiteController,
    McpRegistryController,
    McpOAuthCallbackController,
    DiscoveryController,
    PluginPackController,
    MarketplaceController,
    GatewayController,
    TriggersController,
    WorkspaceRbacController,
    SshController,
  ],
  providers: [
    MyShellStore,
    LocalSessionGuard,
    AdminSessionGuard,
    DeviceLivenessService,
    HostDeviceService,
    MonitoringSchedulerService,
    McpHealthSchedulerService,
    SkillsMarketplaceService,
    TriggersService,
    SshService,
  ],
  exports: [MyShellStore, LocalSessionGuard, HostDeviceService, SkillsMarketplaceService, TriggersService],
})
export class AppModule {}
