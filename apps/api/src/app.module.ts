import "reflect-metadata";
import { Module } from "@nestjs/common";
import { FirebaseAuthGuard } from "./auth/firebase-auth.guard.js";
import { LocalAuthController } from "./auth/local-auth.controller.js";
import { MyShellStore } from "./store/myshell.store.js";
import { DevicesController } from "./devices/devices.controller.js";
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
    PoliciesController,
    PairingController,
    AuditController,
    ApprovalsController,
    TokensController,
    JobsController,
    OAuthController,
    LocalAuthController,
  ],
  providers: [MyShellStore, FirebaseAuthGuard],
  exports: [MyShellStore, FirebaseAuthGuard],
})
export class AppModule {}
