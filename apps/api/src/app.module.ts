import "reflect-metadata";
import { Module } from "@nestjs/common";
import { LocalSessionGuard } from "./auth/local-session.guard.js";
import { LocalAuthController } from "./auth/local-auth.controller.js";
import { AdminUsersController } from "./admin/admin-users.controller.js";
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

@Module({
  controllers: [
    OverviewController,
    DevicesController,
    DeviceManagementController,
    PoliciesController,
    PairingController,
    AuditController,
    ApprovalsController,
    TokensController,
    JobsController,
    OAuthController,
    LocalAuthController,
    AdminUsersController,
  ],
  providers: [MyShellStore, LocalSessionGuard, AdminSessionGuard, DeviceLivenessService],
  exports: [MyShellStore, LocalSessionGuard],
})
export class AppModule {}
