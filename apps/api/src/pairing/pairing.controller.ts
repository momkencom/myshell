import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { Platform } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/pairing-sessions")
export class PairingController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listPairingSessions(@CurrentUid() uid: string) {
    return { pairingSessions: await this.store.listPairingSessions(uid) };
  }

  @Post()
  async createPairingSession(
    @CurrentUid() uid: string,
    @Body()
    body: {
      label?: string;
      targetPlatform?: Platform;
      repairDeviceId?: string;
    },
  ) {
    const repairDeviceId =
      typeof body?.repairDeviceId === "string" && body.repairDeviceId.trim()
        ? body.repairDeviceId.trim()
        : undefined;
    const session = await this.store.createPairingSession(uid, {
      label: body?.label ?? "new-managed-device",
      targetPlatform: body?.targetPlatform ?? "linux",
      ...(repairDeviceId ? { repairDeviceId } : {}),
    });
    return { pairingSession: session };
  }

  @Delete(":id")
  async deletePairingSession(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deletePairingSession(uid, id);
    if (!deleted) throw new NotFoundException({ error: "pairing-session-not-found", id });
    return { deleted: true, id };
  }
}
