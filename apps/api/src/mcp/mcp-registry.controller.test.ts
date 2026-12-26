import { describe, expect, it, vi } from "vitest";
import { BadRequestException } from "@nestjs/common";
import { db, users } from "@myshell/database";
import type { MyShellStore } from "../store/myshell.store.js";
import { McpRegistryController } from "./mcp-registry.controller.js";

describe("McpRegistryController device association", () => {
  it("rejects a device ID that is not owned by the authenticated workspace", async () => {
    await db.insert(users).values({ uid: "owner-a", email: "owner-a@example.com" }).onConflictDoNothing();
    const store = { getDevice: vi.fn(async () => undefined) } as unknown as MyShellStore;
    const controller = new McpRegistryController(store);

    await expect(controller.register("owner-a", { uid: "owner-a" }, {
      name: "external-mcp",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
      deviceId: "device-owned-by-another-user",
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(store.getDevice).toHaveBeenCalledWith("owner-a", "device-owned-by-another-user");
  });
});
