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
  UseGuards,
} from "@nestjs/common";
import type { Platform } from "@myshell/contracts";
import { CurrentUid, FirebaseAuthGuard } from "../auth/firebase-auth.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(FirebaseAuthGuard)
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
    },
  ) {
    const label = body?.label ?? "new-managed-device";
    const targetPlatform = body?.targetPlatform ?? "linux";
    if (typeof label !== "string" || label.length > 160) {
      throw new BadRequestException({ error: "invalid-device-label" });
    }
    if (!["linux", "windows", "darwin"].includes(targetPlatform)) {
      throw new BadRequestException({ error: "invalid-target-platform" });
    }
    const session = await this.store.createPairingSession(uid, {
      label,
      targetPlatform,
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
