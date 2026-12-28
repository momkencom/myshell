import "reflect-metadata";
import { HttpStatus, UnauthorizedException } from "@nestjs/common";
import { HTTP_CODE_METADATA } from "@nestjs/common/constants.js";
import { describe, expect, it, vi } from "vitest";
import { DevicesController } from "./devices.controller.js";
import type { MyShellStore } from "../store/myshell.store.js";
import type { HostDeviceService } from "./host-device.service.js";

describe("DevicesController agent policy sync contract", () => {
  it("returns HTTP 200 for POST /v1/agents/policy/applied to match agent-go", () => {
    const httpCode = Reflect.getMetadata(
      HTTP_CODE_METADATA,
      DevicesController.prototype.acknowledgeAgentPolicy,
    );
    expect(httpCode).toBe(HttpStatus.OK);
  });

  it("rejects mismatched X-MyShell-Device-Id and verifies matching policy revision", async () => {
    const policy = {
      mode: "restricted" as const,
      shellEnabled: false,
      allowedPaths: ["/workspace"],
      blockedCommands: [],
      requireApprovalFor: [],
    };
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const fakeStore = {
      verifyAgentToken: vi.fn().mockResolvedValue({ userUid: "u1", deviceId: "dev-1" }),
      getDevice: vi.fn().mockResolvedValue({ id: "dev-1", name: "Host", status: "online" }),
      getPolicy: vi.fn().mockResolvedValue(policy),
      appendAudit,
    } as unknown as MyShellStore;

    const controller = new DevicesController(fakeStore, {} as HostDeviceService);

    await expect(
      controller.getAgentPolicy("Bearer tok-1", "dev-other"),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const fetched = await controller.getAgentPolicy("Bearer tok-1", "dev-1");
    expect(fetched.deviceId).toBe("dev-1");
    expect(fetched.revision).toMatch(/^[a-f0-9]{64}$/);

    const ack = await controller.acknowledgeAgentPolicy("Bearer tok-1", {
      deviceId: "dev-1",
      revision: fetched.revision,
    });
    expect(ack).toEqual({ ok: true, deviceId: "dev-1", revision: fetched.revision });
    expect(appendAudit).toHaveBeenCalledTimes(1);
  });
});
