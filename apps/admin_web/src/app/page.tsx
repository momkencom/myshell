"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Database,
  KeyRound,
  PlugZap,
  Server,
  ShieldAlert,
  Users,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  KpiTile,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminExecutionLogRecord,
  type AdminOverviewResponse,
  type AdminPlatformAuditResponse,
} from "@/lib/admin-types";
import { formatBytes, formatRelativeTime, formatUptime } from "@/lib/utils";

export default function AdminOverviewPage() {
  const { ar, refreshNonce } = useAdmin();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [recentLogs, setRecentLogs] = useState<AdminExecutionLogRecord[]>([]);
  const [recentAudit, setRecentAudit] = useState<AdminPlatformAuditResponse["auditEvents"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      const [ovRes, logRes, audRes] = await Promise.all([
        adminFetch<AdminOverviewResponse>("/v1/admin/overview"),
        adminFetch<{ logs: AdminExecutionLogRecord[] }>("/v1/admin/execution-logs?limit=6"),
        adminFetch<AdminPlatformAuditResponse>("/v1/admin/platform-audit?limit=6"),
      ]);
      if (cancelled) return;
      if (!ovRes.ok) {
        setError(ovRes.error);
      } else {
        setOverview(ovRes.data);
      }
      if (logRes.ok) setRecentLogs(logRes.data.logs ?? []);
      if (audRes.ok) setRecentAudit(audRes.data.auditEvents ?? []);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "مركز التحكم الشامل" : "Platform Overview"}
        title={ar ? "لوحة المشرف العام لمنصة MyShell" : "MyShell Super Admin Console"}
        description={
          ar
            ? "مؤشرات حية عبر جميع الحسابات والأجهزة والتكاملات والسجلات من قاعدة البيانات الرئيسية."
            : "Live cross-tenant telemetry for users, sessions, device tunnels, connected apps, executions, and security controls."
        }
        actions={
          <Link
            href="/system"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Database className="h-3.5 w-3.5" />
            <span>{ar ? "حالة النظام والقاعدة" : "System Health"}</span>
          </Link>
        }
      />

      {error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg border border-border bg-card" />
          ))}
        </div>
      ) : overview ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <KpiTile
              label={ar ? "المستخدمون والجلسات" : "Users & Active Sessions"}
              value={overview.users.total}
              meta={
                ar
                  ? `${overview.users.admins} مشرف · ${overview.users.members} عضو · ${overview.users.activeSessions} جلسة نشطة`
                  : `${overview.users.admins} admins · ${overview.users.members} members · ${overview.users.activeSessions} active sessions`
              }
              icon={<Users className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "الأجهزة والأنفاق الحية" : "Devices & Live Tunnels"}
              value={overview.devices.total}
              meta={
                ar
                  ? `${overview.devices.online} متصل · ${overview.devices.liveTunnels} نفق حي · ${overview.devices.revoked} ملغى`
                  : `${overview.devices.online} online · ${overview.devices.liveTunnels} live WS · ${overview.devices.revoked} revoked`
              }
              tone={overview.devices.liveTunnels > 0 ? "positive" : "neutral"}
              icon={<Server className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "حسابات التطبيقات والموصلات" : "App Accounts & Proxy Hub"}
              value={overview.apps.accountsTotal + overview.services.total}
              meta={
                ar
                  ? `${overview.apps.accountsHealthy} سليم · ${overview.apps.accountsNeedsReconnect} يحتاج ربط · ${overview.services.total} خدمة`
                  : `${overview.apps.accountsHealthy} healthy · ${overview.apps.accountsNeedsReconnect} reconnect · ${overview.services.total} services`
              }
              tone={overview.apps.accountsNeedsReconnect > 0 ? "warning" : "neutral"}
              icon={<PlugZap className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "عمليات التنفيذ" : "Tool Executions"}
              value={overview.executions.total}
              meta={
                ar
                  ? `${overview.executions.success} ناجح · ${overview.executions.error} خطأ · ${overview.executions.denied} مرفوض`
                  : `${overview.executions.success} ok · ${overview.executions.error} error · ${overview.executions.denied} denied`
              }
              tone={overview.executions.error > 0 ? "warning" : "positive"}
              icon={<Activity className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "الموافقات المعلقة" : "Pending Approvals"}
              value={overview.security.pendingApprovals}
              meta={
                ar
                  ? `من إجمالي ${overview.security.totalApprovals} · ${overview.security.deniedOps} عملية مرفوضة`
                  : `of ${overview.security.totalApprovals} total · ${overview.security.deniedOps} denied ops`
              }
              tone={overview.security.pendingApprovals > 0 ? "warning" : "neutral"}
              icon={<ShieldAlert className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "مفاتيح MCP والخزنة" : "Active MCP Tokens"}
              value={overview.security.activeMcpTokens}
              meta={
                ar
                  ? `${overview.security.vaultSecrets} سر بالخزنة · ${overview.security.envVars} متغير بيئة`
                  : `${overview.security.vaultSecrets} vault secrets · ${overview.security.envVars} env vars`
              }
              icon={<KeyRound className="h-4 w-4" />}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <SurfaceCard
              className="lg:col-span-2"
              title={ar ? "جاهزية مزودي OAuth" : "OAuth Provider Readiness"}
              description={
                ar
                  ? `${overview.system.oauthConfiguredCount} من ${overview.system.oauthTotalCount} مزود جاهز (قاعدة البيانات أو البيئة)`
                  : `${overview.system.oauthConfiguredCount} of ${overview.system.oauthTotalCount} providers ready (DB or env)`
              }
              actions={
                <Link
                  href="/integrations"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <span>{ar ? "التكاملات" : "View integrations"}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              }
            >
              <div className="grid sm:grid-cols-2">
                {overview.system.oauthProviders.map((provider, idx) => (
                  <div
                    key={provider.appId}
                    className={`flex items-center justify-between gap-2 border-b border-border/50 px-4 py-2.5 ${
                      idx % 2 === 0 ? "sm:border-e" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <p dir="ltr" className="truncate text-xs font-semibold uppercase tracking-wide text-foreground rtl:text-right">
                        {provider.appId}
                      </p>
                      <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right">
                        {provider.clientIdEnvVar}
                      </p>
                    </div>
                    <StatusDot
                      tone={provider.configured ? "positive" : "neutral"}
                      label={
                        provider.configured
                          ? ar
                            ? "مُعدّ"
                            : "Ready"
                          : ar
                            ? "غير مُعدّ"
                            : "Env missing"
                      }
                    />
                  </div>
                ))}
              </div>
            </SurfaceCard>

            <SurfaceCard
              title={ar ? "قاعدة البيانات والتشغيل" : "Database & Runtime"}
              description={ar ? "فحص مباشر من الخادم الرئيسي" : "Live server process metadata"}
            >
              <dl className="divide-y divide-border/60 text-xs">
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "ملف SQLite" : "SQLite DB"}</dt>
                  <dd className="font-mono text-foreground">{overview.system.dbPath}</dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "حجم القاعدة" : "DB Size"}</dt>
                  <dd dir="ltr" className="tabular-nums font-medium text-foreground">
                    {formatBytes(overview.system.dbSizeBytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "مفتاح الخزنة" : "Vault Key"}</dt>
                  <dd>
                    <StatusDot
                      tone={overview.system.vaultKeyConfigured ? "positive" : "warning"}
                      label={
                        overview.system.vaultKeyConfigured
                          ? overview.system.vaultKeySource === "local-file"
                            ? ar
                              ? "محلي تلقائي"
                              : "Auto (local)"
                            : ar
                              ? "بيئة الخادم"
                              : "Env"
                          : ar
                            ? "غير مضبوط"
                            : "Unset"
                      }
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "إصدار Node" : "Node.js"}</dt>
                  <dd className="font-mono text-foreground">{overview.system.nodeVersion}</dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "مدة التشغيل" : "Uptime"}</dt>
                  <dd className="tabular-nums text-foreground">
                    {formatUptime(overview.system.uptimeSeconds, ar)}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "المهام الجارية" : "Jobs (Running/Queued)"}</dt>
                  <dd className="tabular-nums text-foreground">
                    {overview.jobs.running} / {overview.jobs.queued}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-muted-foreground">{ar ? "مشغلات الويب هوك" : "Webhook Triggers"}</dt>
                  <dd className="tabular-nums text-foreground">
                    {overview.apps.triggersEnabled}/{overview.apps.triggersTotal} ({overview.apps.triggerEventsTotal})
                  </dd>
                </div>
                {overview.mcpGateway ? (
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <dt className="text-muted-foreground">{ar ? "بوابات MCP" : "MCP Gateways"}</dt>
                    <dd className="tabular-nums text-foreground">
                      {overview.mcpGateway.gatewaysEnabled}/{overview.mcpGateway.gatewaysTotal} ·{" "}
                      {overview.mcpGateway.logsTotal} {ar ? "استدعاء" : "calls"}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </SurfaceCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SurfaceCard
              title={ar ? "آخر عمليات التنفيذ" : "Recent App Executions"}
              actions={
                <Link href="/logs" className="text-xs font-medium text-primary hover:underline">
                  {ar ? "عرض الكل" : "View all"}
                </Link>
              }
            >
              {loading ? (
                <LoadingBlock rows={4} />
              ) : recentLogs.length === 0 ? (
                <EmptyState
                  title={ar ? "لا توجد عمليات تنفيذ بعد" : "No executions recorded yet"}
                  description={
                    ar
                      ? "ستظهر هنا عمليات MCP والويب هوك وتنفيذ التطبيقات."
                      : "App actions triggered via Studio, MCP, or webhooks will appear here."
                  }
                />
              ) : (
                <div className="divide-y divide-border/60">
                  {recentLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-mono font-medium text-foreground">
                          {log.appId}.{log.actionId}
                        </p>
                        <p className="truncate text-muted-foreground">
                          {log.ownerEmail} · {log.source} · {formatRelativeTime(log.createdAt, ar)}
                        </p>
                      </div>
                      <StatusDot
                        tone={
                          log.status === "success"
                            ? "positive"
                            : log.status === "error" || log.status === "denied"
                              ? "danger"
                              : "warning"
                        }
                        label={log.status}
                      />
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>

            <SurfaceCard
              title={ar ? "آخر أحداث التدقيق" : "Recent Audit Events"}
              actions={
                <Link href="/logs" className="text-xs font-medium text-primary hover:underline">
                  {ar ? "عرض الكل" : "View all"}
                </Link>
              }
            >
              {loading ? (
                <LoadingBlock rows={4} />
              ) : recentAudit.length === 0 ? (
                <EmptyState
                  title={ar ? "لا توجد أحداث تدقيق بعد" : "No audit events recorded yet"}
                />
              ) : (
                <div className="divide-y divide-border/60">
                  {recentAudit.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-mono font-medium text-foreground">
                          {ev.action}
                        </p>
                        <p className="truncate text-muted-foreground">
                          {ev.ownerEmail} · {ev.deviceName} · {formatRelativeTime(ev.timestamp, ar)}
                        </p>
                      </div>
                      <StatusDot
                        tone={
                          ev.decision === "permitted"
                            ? "positive"
                            : ev.decision === "denied"
                              ? "danger"
                              : "warning"
                        }
                        label={ev.decision}
                      />
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          </div>
        </>
      ) : null}
    </div>
  );
}
