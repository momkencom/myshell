"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { PlugZap, Webhook, Layers } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { adminFetch, type AdminIntegrationsResponse } from "@/lib/admin-types";
import { formatRelativeTime } from "@/lib/utils";

type IntegrationTab = "accounts" | "triggers" | "services";

export default function AdminIntegrationsPage() {
  const { ar, refreshNonce } = useAdmin();
  const [data, setData] = useState<AdminIntegrationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<IntegrationTab>("accounts");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const res = await adminFetch<AdminIntegrationsResponse>("/v1/admin/integrations");
      if (cancelled) return;
      if (res.ok) setData(res.data);
      else toast.error(res.error);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  const accounts = data?.appAccounts ?? [];
  const triggers = data?.triggers ?? [];
  const services = data?.services ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "التكاملات والموصلات" : "Integrations"}
        title={ar ? "التطبيقات المتصلة ومشغلات الويب هوك ومركز الخدمات" : "Apps, Triggers & Proxy Hub"}
        description={
          ar
            ? "استعراض مركزي لجميع حسابات OAuth ومشغلات الويب هوك وخدمات البروكسي مع إخفاء التوكنات والمفاتيح السرية."
            : "Cross-tenant inventory of connected app accounts, HMAC webhook triggers, and Proxy Hub connections (masked hints only)."
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-3">
        {(
          [
            {
              key: "accounts",
              label: ar ? `حسابات التطبيقات (${accounts.length})` : `App Accounts (${accounts.length})`,
              icon: PlugZap,
            },
            {
              key: "triggers",
              label: ar ? `مشغلات الويب هوك (${triggers.length})` : `Webhook Triggers (${triggers.length})`,
              icon: Webhook,
            },
            {
              key: "services",
              label: ar ? `خدمات البروكسي (${services.length})` : `Proxy Hub Services (${services.length})`,
              icon: Layers,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "border-primary bg-primary/12 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={5} />
        ) : tab === "accounts" ? (
          accounts.length === 0 ? (
            <EmptyState
              icon={<PlugZap className="h-6 w-6" />}
              title={ar ? "لا توجد حسابات تطبيقات متصلة بعد" : "No connected app accounts yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التطبيق" : "Toolkit"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحساب" : "Account"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المصادقة" : "Auth"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">MCP</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر تحديث" : "Updated"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {accounts.map((acc) => (
                    <tr key={acc.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3 font-mono font-semibold text-foreground">{acc.appId}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{acc.accountLabel}</p>
                        {acc.tokenMasked ? (
                          <p className="font-mono text-[11px] text-muted-foreground">{acc.tokenMasked}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{acc.ownerEmail}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {acc.authMethod}
                      </td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={acc.mcpEnabled ? "info" : "neutral"}
                          label={acc.mcpEnabled ? (ar ? "مفعّل" : "Enabled") : ar ? "معطّل" : "Off"}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={
                            acc.status === "healthy"
                              ? "positive"
                              : acc.status === "expired" || acc.status === "error"
                                ? "danger"
                                : "warning"
                          }
                          label={acc.status}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(acc.updatedAt, ar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "triggers" ? (
          triggers.length === 0 ? (
            <EmptyState
              icon={<Webhook className="h-6 w-6" />}
              title={ar ? "لا توجد مشغلات ويب هوك بعد" : "No webhook triggers registered yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الاسم" : "Trigger"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التطبيق والحدث" : "App / Event"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "State"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التنفيذات" : "Events"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر تشغيل" : "Last Triggered"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {triggers.map((t) => (
                    <tr key={t.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{t.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{t.secretMasked ?? "••••"}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-foreground">
                        {t.appId} / {t.eventType}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{t.ownerEmail}</td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={t.enabled ? "positive" : "neutral"}
                          label={t.enabled ? (ar ? "نشط" : "Active") : ar ? "متوقف" : "Paused"}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">{t.triggerCount}</td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(t.lastTriggeredAt, ar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : services.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title={ar ? "لا توجد خدمات بروكسي مسجلة بعد" : "No Proxy Hub services registered yet"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الخدمة" : "Service"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "النوع" : "Kind"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "نقطة النهاية" : "Endpoint"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">AI</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر فحص" : "Checked"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {services.map((s) => (
                  <tr key={s.id} className="hover:bg-accent/40">
                    <td className="px-4 py-3 font-medium text-foreground">{s.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{s.ownerEmail}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                      {s.kind} · {s.transport}
                    </td>
                    <td className="max-w-[240px] truncate px-4 py-3 font-mono text-[11px] text-muted-foreground">
                      {s.endpointUrl}
                    </td>
                    <td className="px-4 py-3">
                      <StatusDot
                        tone={s.aiEnabled ? "info" : "neutral"}
                        label={s.aiEnabled ? (ar ? "مسموح" : "On") : ar ? "معطّل" : "Off"}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <StatusDot
                        tone={
                          s.status === "healthy"
                            ? "positive"
                            : s.status === "error" || s.status === "unreachable"
                              ? "danger"
                              : "warning"
                        }
                        label={s.status}
                      />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {formatRelativeTime(s.lastCheckedAt, ar)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
