import { Controller, Get, Inject, Query, UseGuards } from "@nestjs/common";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/audit-events")
export class AuditController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listAuditEvents(
    @CurrentUid() uid: string,
    @Query("deviceId") deviceId?: string,
    @Query("decision") decision?: string,
    @Query("risk") risk?: string,
  ) {
    const filters: { deviceId?: string; decision?: string; risk?: string } = {};
    if (deviceId) filters.deviceId = deviceId;
    if (decision) filters.decision = decision;
    if (risk) filters.risk = risk;
    return { auditEvents: await this.store.listAuditEvents(uid, filters) };
  }
}
