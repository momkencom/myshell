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
import { executeApprovedRemoteMcpTool } from "../mcp/mcp-registry.service.js";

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

  private resolveCredential = async (uid: string, ref: string) =>
    ref.startsWith("vault:/")
      ? this.store.getDecryptedVaultSecretByPath(uid, ref)
      : this.store.getDecryptedVaultSecret(uid, ref);

  @Post(":id/approve")
  async approve(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body?: { duration?: ApprovalDuration; commandPattern?: string },
  ) {
    const duration: ApprovalDuration = body?.duration ?? "once";
    if (!VALID_DURATIONS.has(duration)) {
      throw new BadRequestException({ error: "invalid-approval-duration" });
    }
    const commandPattern =
      typeof body?.commandPattern === "string" && body.commandPattern.trim().length > 0
        ? body.commandPattern.trim()
        : undefined;
    try {
      const result = await this.store.resolveApproval(uid, id, "approved", duration, commandPattern);
      if (!result.approval) throw new NotFoundException({ error: "approval-not-found", id });
      const payload = result.approval.payload;
      if (payload?.source === "remote_mcp") {
        if (!payload.remoteMcpServerId || !payload.remoteMcpToolId || !payload.remoteMcpToolVersion || !payload.remoteMcpArguments) {
          throw new BadRequestException({ error: "remote-mcp-approval-payload-invalid" });
        }
        try {
          const remoteMcpExecution = await executeApprovedRemoteMcpTool(
            uid,
            payload.remoteMcpServerId,
            payload.remoteMcpToolId,
            payload.remoteMcpToolVersion,
            result.approval.risk,
            payload.remoteMcpArguments,
            this.resolveCredential,
          );
          return { ...result, remoteMcpExecution };
        } catch (error) {
          throw new BadRequestException({ error: error instanceof Error ? error.message : "remote-mcp-approved-execution-failed" });
        }
      }
      return result;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) throw error;
      throw new BadRequestException({ error: error instanceof Error ? error.message : "approval-failed" });
    }
  }

  @Post(":id/reject")
  async reject(@CurrentUid() uid: string, @Param("id") id: string) {
    const result = await this.store.resolveApproval(uid, id, "rejected");
    if (!result.approval) throw new NotFoundException({ error: "approval-not-found", id });
    return result;
  }
}
