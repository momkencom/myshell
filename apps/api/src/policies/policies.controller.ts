import {
  BadRequestException,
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
import type { DevicePolicyConfig, OperationRisk, TrustLevel } from "@myshell/contracts";
import {
  isValidTrustLevel,
  TRUST_LEVEL_PRESETS,
  validateAllowedRootsList,
} from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/policies")
export class PoliciesController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("workspace/trust")
  async getWorkspaceTrust(@CurrentUid() uid: string) {
    const trustLevel = await this.store.getWorkspaceTrustLevel(uid);
    return { trustLevel, presets: Object.values(TRUST_LEVEL_PRESETS) };
  }

  @Patch("workspace/trust")
  async updateWorkspaceTrust(
    @CurrentUid() uid: string,
    @Body() body: { trustLevel?: TrustLevel },
  ) {
    if (!isValidTrustLevel(body?.trustLevel)) {
      throw new BadRequestException({ error: "invalid-trust-level" });
    }
    const trustLevel = await this.store.setWorkspaceTrustLevel(uid, body.trustLevel);
    return { trustLevel, preset: TRUST_LEVEL_PRESETS[trustLevel] };
  }

  @Get("allowed-roots")
  async getAllowedRoots(@CurrentUid() uid: string) {
    const [settings, devices] = await Promise.all([
      this.store.getWorkspaceAllowedRoots(uid),
      this.store.listDevices(uid),
    ]);
    const appliedPaths = settings.mode === "all" ? ["/"] : settings.allowedRoots;
    return {
      ...settings,
      appliedPaths,
      devicesCount: devices.length,
    };
  }

  @Patch("allowed-roots")
  async updateAllowedRoots(
    @CurrentUid() uid: string,
    @Body() body: { allowedRoots?: unknown; mode?: unknown },
  ) {
    const mode = body?.mode;
    if (mode !== "all" && mode !== "paths") {
      throw new BadRequestException({ error: "invalid-allowed-roots-mode" });
    }
    let validatedRoots: string[] = [];
    if (mode === "paths") {
      const check = validateAllowedRootsList(body?.allowedRoots, {
        requireNonEmpty: true,
        allowWildcard: false,
      });
      if (!check.ok) {
        throw new BadRequestException({ error: check.error });
      }
      validatedRoots = check.roots;
    } else if (body?.allowedRoots !== undefined) {
      const check = validateAllowedRootsList(body.allowedRoots, {
        requireNonEmpty: false,
        allowWildcard: true,
      });
      if (!check.ok) {
        throw new BadRequestException({ error: check.error });
      }
      validatedRoots = check.roots;
    }
    return await this.store.setWorkspaceAllowedRoots(uid, {
      mode,
      allowedRoots: validatedRoots,
    });
  }

  @Patch(":deviceId/trust")
  async updateDeviceTrust(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body() body: { trustLevel?: TrustLevel | null },
  ) {
    const raw = body?.trustLevel;
    if (raw !== null && raw !== undefined && !isValidTrustLevel(raw)) {
      throw new BadRequestException({ error: "invalid-trust-level" });
    }
    const device = await this.store.updateDeviceTrustLevel(
      uid,
      deviceId,
      raw === undefined ? null : raw,
    );
    if (!device) throw new NotFoundException({ error: "device-not-found", deviceId });
    return { device };
  }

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
    let nextBody: Partial<DevicePolicyConfig> = body ?? {};
    if (body && body.allowedPaths !== undefined) {
      const check = validateAllowedRootsList(body.allowedPaths, {
        requireNonEmpty: false,
        allowWildcard: true,
      });
      if (!check.ok) {
        throw new BadRequestException({ error: check.error });
      }
      nextBody = { ...body, allowedPaths: check.roots };
    }
    const device = await this.store.updatePolicy(uid, deviceId, nextBody);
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
