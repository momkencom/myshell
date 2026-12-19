import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { auditEvents, db, devices } from "@myshell/database";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1/devices")
@UseGuards(LocalSessionGuard)
export class DeviceManagementController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Patch(":id")
  async renameDevice(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { name?: unknown },
  ) {
    if (typeof body?.name !== "string") {
      throw new BadRequestException({ error: "device-name-required" });
    }
    const name = body.name.trim();
    if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new BadRequestException({ error: "invalid-device-name", maxLength: 64 });
    }

    const updated = await db.transaction((tx) => {
      const rows = tx
        .update(devices)
        .set({ name })
        .where(and(eq(devices.userUid, uid), eq(devices.id, id)))
        .returning()
        .all();
      const device = rows[0];
      if (!device) return undefined;
      tx.insert(auditEvents).values({
        id: `aud-${crypto.randomUUID()}`,
        userUid: uid,
        timestamp: new Date().toISOString(),
        deviceId: device.id,
        deviceName: name,
        toolGroup: "devices",
        action: "device.rename",
        risk: "write",
        decision: "permitted",
        reason: "owner-renamed-device",
        actor: "workspace-owner",
        lifecycleState: "completed",
      }).run();
      return device;
    });

    if (!updated) throw new NotFoundException({ error: "device-not-found", id });
    return { device: updated };
  }

  @Post(":id/rotate-token")
  async rotateAgentToken(
    @CurrentUid() uid: string,
    @Param("id") id: string,
  ) {
    const agentToken = await this.store.rotateAgentToken(uid, id);
    if (!agentToken) {
      throw new NotFoundException({ error: "active-device-not-found", id });
    }
    return { agentToken };
  }
}
