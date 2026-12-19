import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, sqliteDatabase, subscriptions, users } from "@myshell/database";

export type SubscriptionTier = "free" | "pro" | "enterprise";

export interface SubscriptionTierPreset {
  tier: SubscriptionTier;
  monthlyQuota: number;
  burstRateLimit: number;
  labelEn: string;
  labelAr: string;
}

export const SUBSCRIPTION_TIER_PRESETS: Record<SubscriptionTier, SubscriptionTierPreset> = {
  free: {
    tier: "free",
    monthlyQuota: 500,
    burstRateLimit: 30,
    labelEn: "Free",
    labelAr: "مجاني",
  },
  pro: {
    tier: "pro",
    monthlyQuota: 10_000,
    burstRateLimit: 120,
    labelEn: "Pro",
    labelAr: "احترافي",
  },
  enterprise: {
    tier: "enterprise",
    monthlyQuota: 100_000,
    burstRateLimit: 600,
    labelEn: "Enterprise",
    labelAr: "مؤسسي",
  },
};

export interface SubscriptionUsageSnapshot {
  id: string;
  userUid: string;
  tier: SubscriptionTier;
  monthlyQuota: number;
  currentCalls: number;
  burstRateLimit: number;
  percentUsed: number;
  warning: boolean;
  exceeded: boolean;
  renewsAt: string;
  updatedAt: string;
}

export interface AdminSubscriptionView extends SubscriptionUsageSnapshot {
  userEmail: string;
  userName: string | null;
  userRole: string;
}

export interface ConsumeQuotaResult {
  allowed: boolean;
  status: 200 | 429;
  error?: "quota-exceeded";
  warning: boolean;
  usage: SubscriptionUsageSnapshot;
}

function nextRenewalIso(fromMs = Date.now()): string {
  return new Date(fromMs + 30 * 24 * 60 * 60 * 1000).toISOString();
}

function normalizeTier(raw: string | undefined): SubscriptionTier {
  if (raw === "pro" || raw === "enterprise" || raw === "free") {
    return raw;
  }
  return "free";
}

function toSnapshot(row: typeof subscriptions.$inferSelect): SubscriptionUsageSnapshot {
  const monthlyQuota = Math.max(1, Number(row.monthlyQuota) || 500);
  const currentCalls = Math.max(0, Number(row.currentCalls) || 0);
  const percentUsed = Math.min(999, Math.round((currentCalls / monthlyQuota) * 1000) / 10);
  return {
    id: row.id,
    userUid: row.userUid,
    tier: normalizeTier(row.tier),
    monthlyQuota,
    currentCalls,
    burstRateLimit: Math.max(1, Number(row.burstRateLimit) || 30),
    percentUsed,
    warning: percentUsed >= 80 && currentCalls < monthlyQuota,
    exceeded: currentCalls >= monthlyQuota,
    renewsAt: row.renewsAt,
    updatedAt: row.updatedAt,
  };
}

export function getOrCreateUserSubscription(userUid: string): SubscriptionUsageSnapshot {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const tx = sqliteDatabase.transaction(() => {
    let row = db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userUid, userUid))
      .limit(1)
      .get();

    if (!row) {
      const preset = SUBSCRIPTION_TIER_PRESETS.free;
      const newRow = {
        id: `sub_${randomUUID().slice(0, 12)}`,
        userUid,
        tier: preset.tier,
        monthlyQuota: preset.monthlyQuota,
        currentCalls: 0,
        burstRateLimit: preset.burstRateLimit,
        renewsAt: nextRenewalIso(now),
        updatedAt: nowIso,
      };
      db.insert(subscriptions).values(newRow).run();
      row = newRow;
    } else if (row.renewsAt <= nowIso) {
      const nextRenew = nextRenewalIso(now);
      db.update(subscriptions)
        .set({ currentCalls: 0, renewsAt: nextRenew, updatedAt: nowIso })
        .where(eq(subscriptions.id, row.id))
        .run();
      row = { ...row, currentCalls: 0, renewsAt: nextRenew, updatedAt: nowIso };
    }

    return toSnapshot(row);
  });

  return tx();
}

/**
 * Atomically checks and increments monthly tool-call quota inside a SQLite transaction.
 * - Soft warning flag is true starting at 80% utilization.
 * - Hard block (allowed=false, status=429) triggers at 100% utilization.
 */
export function consumeUserQuota(userUid: string, amount = 1): ConsumeQuotaResult {
  const delta = Math.max(1, Math.floor(amount));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const tx = sqliteDatabase.transaction((): ConsumeQuotaResult => {
    let row = db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userUid, userUid))
      .limit(1)
      .get();

    if (!row) {
      const preset = SUBSCRIPTION_TIER_PRESETS.free;
      const newRow = {
        id: `sub_${randomUUID().slice(0, 12)}`,
        userUid,
        tier: preset.tier,
        monthlyQuota: preset.monthlyQuota,
        currentCalls: 0,
        burstRateLimit: preset.burstRateLimit,
        renewsAt: nextRenewalIso(now),
        updatedAt: nowIso,
      };
      db.insert(subscriptions).values(newRow).run();
      row = newRow;
    } else if (row.renewsAt <= nowIso) {
      const nextRenew = nextRenewalIso(now);
      db.update(subscriptions)
        .set({ currentCalls: 0, renewsAt: nextRenew, updatedAt: nowIso })
        .where(eq(subscriptions.id, row.id))
        .run();
      row = { ...row, currentCalls: 0, renewsAt: nextRenew, updatedAt: nowIso };
    }

    const monthlyQuota = Math.max(1, Number(row.monthlyQuota) || 500);
    const currentCalls = Math.max(0, Number(row.currentCalls) || 0);

    if (currentCalls >= monthlyQuota || currentCalls + delta > monthlyQuota) {
      const usage = toSnapshot(row);
      return {
        allowed: false,
        status: 429,
        error: "quota-exceeded",
        warning: true,
        usage: { ...usage, exceeded: true },
      };
    }

    const nextCalls = currentCalls + delta;
    db.update(subscriptions)
      .set({ currentCalls: nextCalls, updatedAt: nowIso })
      .where(eq(subscriptions.id, row.id))
      .run();

    const usage = toSnapshot({ ...row, currentCalls: nextCalls, updatedAt: nowIso });
    return {
      allowed: true,
      status: 200,
      warning: usage.percentUsed >= 80,
      usage,
    };
  });

  return tx();
}

export async function listAllAdminSubscriptions(): Promise<AdminSubscriptionView[]> {
  const allUsers = await db
    .select({
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(users);

  return allUsers.map((u) => {
    const snapshot = getOrCreateUserSubscription(u.uid);
    return {
      ...snapshot,
      userEmail: u.email,
      userName: u.displayName,
      userRole: u.role,
    };
  });
}

export function updateAdminSubscription(
  userUid: string,
  patch: {
    tier?: SubscriptionTier;
    monthlyQuota?: number;
    burstRateLimit?: number;
  },
): SubscriptionUsageSnapshot | null {
  const userRow = db
    .select({ uid: users.uid })
    .from(users)
    .where(eq(users.uid, userUid))
    .limit(1)
    .get();
  if (!userRow) return null;

  const existing = getOrCreateUserSubscription(userUid);
  const nextTier = patch.tier && patch.tier in SUBSCRIPTION_TIER_PRESETS ? patch.tier : existing.tier;
  const preset = SUBSCRIPTION_TIER_PRESETS[nextTier];

  const monthlyQuota =
    typeof patch.monthlyQuota === "number" && Number.isFinite(patch.monthlyQuota)
      ? Math.max(1, Math.min(10_000_000, Math.floor(patch.monthlyQuota)))
      : patch.tier
        ? preset.monthlyQuota
        : existing.monthlyQuota;

  const burstRateLimit =
    typeof patch.burstRateLimit === "number" && Number.isFinite(patch.burstRateLimit)
      ? Math.max(1, Math.min(10_000, Math.floor(patch.burstRateLimit)))
      : patch.tier
        ? preset.burstRateLimit
        : existing.burstRateLimit;

  const nowIso = new Date().toISOString();
  db.update(subscriptions)
    .set({
      tier: nextTier,
      monthlyQuota,
      burstRateLimit,
      updatedAt: nowIso,
    })
    .where(eq(subscriptions.id, existing.id))
    .run();

  return getOrCreateUserSubscription(userUid);
}

export function resetAdminSubscriptionUsage(userUid: string): SubscriptionUsageSnapshot | null {
  const userRow = db
    .select({ uid: users.uid })
    .from(users)
    .where(eq(users.uid, userUid))
    .limit(1)
    .get();
  if (!userRow) return null;

  const existing = getOrCreateUserSubscription(userUid);
  const nowIso = new Date().toISOString();
  db.update(subscriptions)
    .set({
      currentCalls: 0,
      renewsAt: nextRenewalIso(),
      updatedAt: nowIso,
    })
    .where(eq(subscriptions.id, existing.id))
    .run();

  return getOrCreateUserSubscription(userUid);
}
