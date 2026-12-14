import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/policies")
export class PoliciesController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get(":deviceId")
  async getPolicy(@CurrentUid() uid: string, @Param("deviceId") deviceId: string) {
    const policy = await this.store.getPolicy(uid, deviceId);
    if (!policy) throw new NotFoundException({ error: "device-not-found", deviceId });
    return { deviceId, policy };
  }

  @Patch(":deviceId")
  async updatePolicy(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body() body: Partial<DevicePolicyConfig>,
  ) {
    const device = await this.store.updatePolicy(uid, deviceId, body ?? {});
    if (!device) throw new NotFoundException({ error: "device-not-found", deviceId });
    return { device };
  }

  @Post(":deviceId/evaluate")
  async evaluatePolicy(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body()
    body: {
      risk?: OperationRisk;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
      toolGroup?: string;
      action?: string;
    },
  ) {
    const reqPayload: {
      risk: OperationRisk;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
      toolGroup?: string;
      action?: string;
    } = {
      risk: body?.risk ?? "read",
    };
    if (body?.command) reqPayload.command = body.command;
    if (body?.path) reqPayload.path = body.path;
    if (body?.approvalGranted !== undefined) reqPayload.approvalGranted = body.approvalGranted;
    if (body?.toolGroup) reqPayload.toolGroup = body.toolGroup;
    if (body?.action) reqPayload.action = body.action;

    const result = await this.store.evaluateOperation(uid, deviceId, reqPayload);
    if (!result) throw new NotFoundException({ error: "device-not-found", deviceId });
    return result;
  }
}
