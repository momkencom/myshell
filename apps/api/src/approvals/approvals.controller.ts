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
  Query,
  UseGuards,
} from "@nestjs/common";
import type { ApprovalDuration } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_DURATIONS = new Set<ApprovalDuration>(["once", "for_1h", "always"]);

@UseGuards(LocalSessionGuard)
@Controller("v1/approvals")
export class ApprovalsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listApprovals(@CurrentUid() uid: string, @Query("status") status?: string) {
    return { approvals: await this.store.listApprovalRequests(uid, status) };
  }

  @Get("grants")
  async listGrants(@CurrentUid() uid: string, @Query("deviceId") deviceId?: string) {
    return { grants: await this.store.listApprovalGrants(uid, deviceId) };
  }

  @Delete("grants/:id")
  async revokeGrant(@CurrentUid() uid: string, @Param("id") id: string) {
    const revoked = await this.store.revokeApprovalGrant(uid, id);
    if (!revoked) throw new NotFoundException({ error: "grant-not-found", id });
    return { grant: revoked };
  }

  @Post(":id/approve")
  async approve(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { duration?: ApprovalDuration },
  ) {
    const duration: ApprovalDuration = body?.duration ?? "once";
    if (!VALID_DURATIONS.has(duration)) {
      throw new BadRequestException({ error: "invalid-approval-duration" });
    }
    const result = await this.store.resolveApproval(uid, id, "approved", duration);
    if (!result.approval) throw new NotFoundException({ error: "approval-not-found", id });
    return result;
  }

  @Post(":id/reject")
  async reject(@CurrentUid() uid: string, @Param("id") id: string) {
    const result = await this.store.resolveApproval(uid, id, "rejected");
    if (!result.approval) throw new NotFoundException({ error: "approval-not-found", id });
    return result;
  }
}
