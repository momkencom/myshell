import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { PoliciesController } from "./policies.controller.js";
import type { MyShellStore } from "../store/myshell.store.js";

function createStoreStub() {
  return {
    getWorkspaceAllowedRoots: vi.fn().mockResolvedValue({
      mode: "paths" as const,
      allowedRoots: ["/app/applet"],
    }),
    setWorkspaceAllowedRoots: vi.fn().mockImplementation(async (_uid, input) => ({
      mode: input.mode,
      allowedRoots: input.allowedRoots,
      appliedPaths: input.mode === "all" ? ["/"] : input.allowedRoots,
      updatedDevicesCount: 2,
    })),
    listDevices: vi.fn().mockResolvedValue([{ id: "dev-1" }, { id: "dev-2" }]),
    updatePolicy: vi.fn().mockImplementation(async (_uid, deviceId, patch) => ({
      id: deviceId,
      policy: {
        mode: "restricted",
        shellEnabled: true,
        allowedPaths: patch.allowedPaths ?? ["/"],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    })),
  } as unknown as MyShellStore;
}

describe("PoliciesController allowedRoots endpoints", () => {
  it("returns allowedRoots enriched with appliedPaths and devicesCount", async () => {
    const store = createStoreStub();
    const controller = new PoliciesController(store);

    const res = await controller.getAllowedRoots("owner-1");
    expect(res).toEqual({
      mode: "paths",
      allowedRoots: ["/app/applet"],
      appliedPaths: ["/app/applet"],
      devicesCount: 2,
    });
  });

  it("rejects invalid mode, empty list in paths mode, traversal, relative, and wildcard entries in paths mode", async () => {
    const store = createStoreStub();
    const controller = new PoliciesController(store);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "invalid", allowedRoots: ["/srv"] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "paths", allowedRoots: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "paths", allowedRoots: ["relative/dir"] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "paths", allowedRoots: ["/srv/../etc"] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "paths", allowedRoots: ["all"] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.updateAllowedRoots("owner-1", { mode: "paths", allowedRoots: ["/srv/\0bad"] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("accepts valid workspace folders in paths mode and normalizes trailing slashes", async () => {
    const store = createStoreStub();
    const controller = new PoliciesController(store);

    const res = await controller.updateAllowedRoots("owner-1", {
      mode: "paths",
      allowedRoots: ["/app/applet/", "/srv/work"],
    });
    expect(res).toEqual({
      mode: "paths",
      allowedRoots: ["/app/applet", "/srv/work"],
      appliedPaths: ["/app/applet", "/srv/work"],
      updatedDevicesCount: 2,
    });
  });

  it("accepts mode=all and validates allowedPaths on per-device policy updates", async () => {
    const store = createStoreStub();
    const controller = new PoliciesController(store);

    const res = await controller.updateAllowedRoots("owner-1", {
      mode: "all",
      allowedRoots: ["/"],
    });
    expect(res).toMatchObject({ mode: "all", appliedPaths: ["/"], updatedDevicesCount: 2 });

    await expect(
      controller.updatePolicy("owner-1", "dev-1", { allowedPaths: ["../escape"] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const updated = await controller.updatePolicy("owner-1", "dev-1", {
      allowedPaths: ["all"],
    });
    expect(updated.device.policy.allowedPaths).toEqual(["/"]);
  });
});
