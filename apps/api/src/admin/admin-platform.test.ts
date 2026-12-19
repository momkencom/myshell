import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { AdminSessionGuard } from "../auth/local-session.guard.js";
import { AdminPlatformController } from "./admin-platform.controller.js";
import type { MyShellStore } from "../store/myshell.store.js";

describe("AdminPlatformController security & validation", () => {
  it("protects all /v1/admin/* endpoints with AdminSessionGuard", () => {
    const guards = Reflect.getMetadata("__guards__", AdminPlatformController) as unknown[];
    expect(Array.isArray(guards)).toBe(true);
    expect(guards).toContain(AdminSessionGuard);
  });

  it("rejects invalid device policy mode overrides", async () => {
    const fakeStore = {
      relay: { listConnectedDeviceIds: () => [] },
    } as unknown as MyShellStore;
    const controller = new AdminPlatformController(fakeStore);
    await expect(
      controller.updateDevicePolicy("admin-uid", "dev-1", { mode: "god-mode" }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects invalid approval resolution values", async () => {
    const fakeStore = {
      relay: { listConnectedDeviceIds: () => [] },
    } as unknown as MyShellStore;
    const controller = new AdminPlatformController(fakeStore);
    await expect(
      controller.resolveApproval("admin-uid", "apr-1", { resolution: "maybe" }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
