"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { CreditCard, RotateCcw, Save } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminSubscriptionRecord,
  type AdminSubscriptionsResponse,
  type SubscriptionTierPreset,
} from "@/lib/admin-types";
import { formatDateTime } from "@/lib/utils";

interface RowDraft {
  tier: "free" | "pro" | "enterprise";
  monthlyQuota: string;
  burstRateLimit: string;
}

export default function AdminSubscriptionsPage() {
  const { ar, refreshNonce } = useAdmin();
  const [rows, setRows] = useState<AdminSubscriptionRecord[]>([]);
  const [tiers, setTiers] = useState<SubscriptionTierPreset[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [loading, setLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const res = await adminFetch<AdminSubscriptionsResponse>("/v1/admin/subscriptions");
    if (res.ok) {
      const list = res.data.subscriptions ?? [];
      setRows(list);
      setTiers(res.data.tiers ?? []);
      const nextDrafts: Record<string, RowDraft> = {};
      for (const item of list) {
        nextDrafts[item.userUid] = {
          tier: item.tier,
          monthlyQuota: String(item.monthlyQuota),
          burstRateLimit: String(item.burstRateLimit),
        };
      }
      setDrafts(nextDrafts);
    } else {
      toast.error(res.error);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [refreshNonce]);

  const handleTierChange = (userUid: string, nextTier: "free" | "pro" | "enterprise") => {
    const preset = tiers.find((t) => t.tier === nextTier);
    setDrafts((prev) => ({
      ...prev,
      [userUid]: {
        tier: nextTier,
        monthlyQuota: preset ? String(preset.monthlyQuota) : prev[userUid]?.monthlyQuota ?? "500",
        burstRateLimit: preset ? String(preset.burstRateLimit) : prev[userUid]?.burstRateLimit ?? "30",
      },
    }));
  };

  const handleSave = async (row: AdminSubscriptionRecord) => {
    const draft = drafts[row.userUid];
    if (!draft) return;
    const monthlyQuota = Number(draft.monthlyQuota);
    const burstRateLimit = Number(draft.burstRateLimit);
    if (!Number.isFinite(monthlyQuota) || monthlyQuota < 1) {
      toast.error(ar ? "الحد الشهري غير صالح" : "Monthly quota must be a positive number");
      return;
    }
    if (!Number.isFinite(burstRateLimit) || burstRateLimit < 1) {
      toast.error(ar ? "حد المعدل غير صالح" : "Burst rate limit must be a positive number");
      return;
    }
    setBusyUid(row.userUid);
    const res = await adminFetch(`/v1/admin/subscriptions/${encodeURIComponent(row.userUid)}`, {
      method: "PATCH",
      body: JSON.stringify({
        tier: draft.tier,
        monthlyQuota: Math.floor(monthlyQuota),
        burstRateLimit: Math.floor(burstRateLimit),
      }),
    });
    setBusyUid(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar ? `تم تحديث باقة ${row.userEmail}` : `Updated subscription for ${row.userEmail}`,
    );
    void load();
  };

  const handleReset = async (row: AdminSubscriptionRecord) => {
    setBusyUid(row.userUid);
    const res = await adminFetch(`/v1/admin/subscriptions/${encodeURIComponent(row.userUid)}/reset`, {
      method: "POST",
    });
    setBusyUid(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar ? `تم تصفير استهلاك ${row.userEmail}` : `Reset monthly usage for ${row.userEmail}`,
    );
    void load();
  };

  const warningsCount = rows.filter((r) => r.warning).length;
  const exceededCount = rows.filter((r) => r.exceeded).length;
  const totalCalls = rows.reduce((sum, r) => sum + r.currentCalls, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "الخطط والاستهلاك" : "Plans & Quotas"}
        title={ar ? "إدارة الاشتراكات وحدود الاستخدام" : "Subscription Plans & Tool-Call Quotas"}
        description={
          ar
            ? "تُطبّق حدود الاستخدام فورياً على بوابة MCP: تنبيه ناعم عند 80% وإيقاف مؤقت HTTP 429 عند 100%."
            : "Monthly quotas are enforced live across the MCP gateway and tool runner: soft warning at 80%, HTTP 429 block at 100%."
        }
      />

      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-4 sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse">
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "إجمالي الحسابات" : "Accounts"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
            {loading ? "—" : rows.length}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "إجمالي الاستدعاءات" : "Calls This Cycle"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
            {loading ? "—" : totalCalls.toLocaleString()}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "قرب الحد (≥ 80%)" : "Warning (≥ 80%)"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {loading ? "—" : warningsCount}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "متجاوز الحد (100%)" : "Blocked (100%)"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            {loading ? "—" : exceededCount}
          </p>
        </div>
      </div>

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<CreditCard className="h-6 w-6" />}
            title={ar ? "لا توجد اشتراكات بعد" : "No subscriptions found"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المستخدم" : "User"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الباقة" : "Tier"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الاستهلاك الشهري" : "Monthly Usage"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحد الشهري" : "Quota"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "معدل/دقيقة" : "Burst / min"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التجديد" : "Renews"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {rows.map((row) => {
                  const draft = drafts[row.userUid] ?? {
                    tier: row.tier,
                    monthlyQuota: String(row.monthlyQuota),
                    burstRateLimit: String(row.burstRateLimit),
                  };
                  const busy = busyUid === row.userUid;
                  const meterWidth = Math.min(100, Math.max(0, row.percentUsed));
                  const barClass = row.exceeded
                    ? "bg-rose-500"
                    : row.warning
                      ? "bg-amber-500"
                      : "bg-emerald-500";
                  return (
                    <tr key={row.userUid} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{row.userName || row.userEmail}</p>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                          {row.userEmail} · {row.userRole}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Tier for ${row.userEmail}`}
                          value={draft.tier}
                          disabled={busy}
                          onChange={(e) =>
                            handleTierChange(row.userUid, e.target.value as "free" | "pro" | "enterprise")
                          }
                          className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="free">free</option>
                          <option value="pro">pro</option>
                          <option value="enterprise">enterprise</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 min-w-[180px]">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <StatusDot
                            tone={row.exceeded ? "danger" : row.warning ? "warning" : "positive"}
                            label={`${row.currentCalls.toLocaleString()} / ${row.monthlyQuota.toLocaleString()}`}
                          />
                          <span className="font-mono text-muted-foreground">{row.percentUsed}%</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full transition-all ${barClass}`}
                            style={{ width: `${meterWidth}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min={1}
                          max={10000000}
                          disabled={busy}
                          value={draft.monthlyQuota}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [row.userUid]: { ...draft, monthlyQuota: e.target.value },
                            }))
                          }
                          className="h-8 w-24 rounded-md border border-input bg-background px-2 font-mono text-xs tabular-nums text-foreground"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          disabled={busy}
                          value={draft.burstRateLimit}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [row.userUid]: { ...draft, burstRateLimit: e.target.value },
                            }))
                          }
                          className="h-8 w-20 rounded-md border border-input bg-background px-2 font-mono text-xs tabular-nums text-foreground"
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatDateTime(row.renewsAt, ar)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSave(row)}
                            className="inline-flex h-7 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/15 whitespace-nowrap shrink-0"
                          >
                            <Save className="h-3 w-3" />
                            <span>{ar ? "حفظ" : "Save"}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReset(row)}
                            className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{ar ? "تصفير" : "Reset"}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
