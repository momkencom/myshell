import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { CurrentUid, FirebaseAuthGuard } from "../auth/firebase-auth.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(FirebaseAuthGuard)
@Controller("v1/approvals")
export class ApprovalsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listApprovals(@CurrentUid() uid: string, @Query("status") status?: string) {
    return { approvals: await this.store.listApprovalRequests(uid, status) };
  }

  @Post(":id/approve")
  async approve(@CurrentUid() uid: string, @Param("id") id: string) {
    const result = await this.store.resolveApproval(uid, id, "approved");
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
