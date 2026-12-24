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
import type { OperationRisk, ScheduleKind } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_KINDS = new Set<ScheduleKind>(["cron", "interval"]);

@UseGuards(LocalSessionGuard)
@Controller("v1/schedules")
export class SchedulesController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listSchedules(@CurrentUid() uid: string, @Query("status") status?: string) {
    return { schedules: await this.store.listSchedules(uid, status) };
  }

  @Post()
  async createSchedule(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      deviceId?: string;
      toolName?: string;
      risk?: OperationRisk;
      command?: string;
      path?: string;
      summary?: string;
      secretRefs?: string[];
      kind?: ScheduleKind;
      expression?: string;
      timezone?: string;
      requireConfirmation?: boolean;
    },
  ) {
    if (!body?.name?.trim()) throw new BadRequestException({ error: "schedule-name-required" });
    if (!body?.deviceId?.trim()) throw new BadRequestException({ error: "device-id-required" });
    if (!body?.toolName?.trim()) throw new BadRequestException({ error: "tool-name-required" });
    if (!body?.expression?.trim()) throw new BadRequestException({ error: "schedule-expression-required" });
    const kind: ScheduleKind = body.kind && VALID_KINDS.has(body.kind) ? body.kind : "interval";

    const res = await this.store.createSchedule(uid, {
      name: body.name,
      deviceId: body.deviceId,
      toolName: body.toolName,
      kind,
      expression: body.expression,
      ...(body.risk ? { risk: body.risk } : {}),
      ...(body.command ? { command: body.command } : {}),
      ...(body.path ? { path: body.path } : {}),
      ...(body.summary ? { summary: body.summary } : {}),
      ...(Array.isArray(body.secretRefs) ? { secretRefs: body.secretRefs } : {}),
      ...(body.timezone ? { timezone: body.timezone } : {}),
      createdByActor: "workspace-owner",
      // Default to awaiting_confirmation when explicitly requested or omit for human UI creation
      requireConfirmation: body.requireConfirmation ?? true,
    });
    if (res.error) throw new BadRequestException({ error: res.error });
    return { schedule: res.schedule };
  }

  @Post(":id/confirm")
  async confirmSchedule(@CurrentUid() uid: string, @Param("id") id: string) {
    const schedule = await this.store.confirmSchedule(uid, id);
    if (!schedule) throw new NotFoundException({ error: "schedule-not-found", id });
    return { schedule };
  }

  @Post(":id/pause")
  async pauseSchedule(@CurrentUid() uid: string, @Param("id") id: string) {
    const schedule = await this.store.setScheduleStatus(uid, id, "paused");
    if (!schedule) throw new NotFoundException({ error: "schedule-not-found", id });
    return { schedule };
  }

  @Post(":id/resume")
  async resumeSchedule(@CurrentUid() uid: string, @Param("id") id: string) {
    const schedule = await this.store.setScheduleStatus(uid, id, "active");
    if (!schedule) throw new NotFoundException({ error: "schedule-not-found", id });
    return { schedule };
  }

  @Post(":id/run-now")
  async runNow(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await this.store.runScheduleNow(uid, id);
    if (res.error === "schedule-not-found") {
      throw new NotFoundException({ error: res.error, id });
    }
    if (res.error) throw new BadRequestException({ error: res.error });
    return res;
  }

  @Delete(":id")
  async deleteSchedule(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteSchedule(uid, id);
    if (!deleted) throw new NotFoundException({ error: "schedule-not-found", id });
    return { deleted: true, id };
  }
}
