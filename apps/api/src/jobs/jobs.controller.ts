import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import type { OperationRisk } from "@myshell/contracts";
import { CurrentUid, FirebaseAuthGuard } from "../auth/firebase-auth.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(FirebaseAuthGuard)
@Controller("v1/jobs")
export class JobsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listJobs(
    @CurrentUid() uid: string,
    @Query("deviceId") deviceId?: string,
    @Query("status") status?: string,
  ) {
    const filters: { deviceId?: string; status?: string } = {};
    if (deviceId) filters.deviceId = deviceId;
    if (status) filters.status = status;
    return { jobs: await this.store.listJobs(uid, filters) };
  }

  @Get(":id")
  async getJob(@CurrentUid() uid: string, @Param("id") id: string) {
    const job = await this.store.getJob(uid, id);
    if (!job) throw new NotFoundException({ error: "job-not-found", id });
    return { job };
  }

  @Post()
  async createJob(
    @CurrentUid() uid: string,
    @Body()
    body: {
      deviceId?: string;
      toolName?: string;
      risk?: OperationRisk;
      summary?: string;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
    },
  ) {
    if (!body?.deviceId || !body?.toolName) {
      throw new BadRequestException({ error: "deviceId-and-toolName-required" });
    }
    const input: Parameters<MyShellStore["createJob"]>[1] = {
      deviceId: body.deviceId,
      toolName: body.toolName,
      risk: body.risk ?? "read",
      summary: body.summary ?? body.toolName,
    };
    if (body.command) input.command = body.command;
    if (body.path) input.path = body.path;
    if (body.approvalGranted !== undefined) input.approvalGranted = body.approvalGranted;

    const result = await this.store.createJob(uid, input);
    if (result.error || !result.job) {
      throw new BadRequestException({ error: result.error ?? "job-rejected" });
    }
    return { job: result.job };
  }

  @Post(":id/cancel")
  async cancelJob(@CurrentUid() uid: string, @Param("id") id: string) {
    const job = await this.store.cancelJob(uid, id);
    if (!job) throw new NotFoundException({ error: "job-not-found", id });
    return { job };
  }
}
