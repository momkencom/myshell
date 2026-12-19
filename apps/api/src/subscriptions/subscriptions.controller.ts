import { Controller, Get, UseGuards } from "@nestjs/common";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { getOrCreateUserSubscription, SUBSCRIPTION_TIER_PRESETS } from "../services/subscriptions.js";

@Controller("v1/subscriptions")
@UseGuards(LocalSessionGuard)
export class SubscriptionsController {
  @Get("me")
  getMySubscription(@CurrentUid() uid: string) {
    return {
      subscription: getOrCreateUserSubscription(uid),
      tiers: Object.values(SUBSCRIPTION_TIER_PRESETS),
    };
  }
}
