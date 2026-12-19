"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Cpu, Database, HardDrive, Lock } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  KpiTile,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { adminFetch, type AdminOverviewResponse } from "@/lib/admin-types";
import { formatBytes, formatDateTime, formatUptime } from "@/lib/utils";

export default function AdminSystemPage() {
  const { ar, refreshNonce } = useAdmin();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const res = await adminFetch<AdminOverviewResponse>("/v1/admin/overview");
      if (cancelled) return;
      if (res.ok) setOverview(res.data);
      else toast.error(res.error);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  const tableEntries = overview ? Object.entries(overview.system.tableCounts) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "صحة البنية التحتية" : "Infrastructure"}
        title={ar ? "قاعدة البيانات وحالة التشغيل" : "Database & System Health"}
        description={
          ar
            ? "تفاصيل ملف SQLite وعدد الصفوف في كل جدول وإعدادات تشفير الخزنة ومزودي OAuth."
            : "Live SQLite storage diagnostics, exact row counts across core tables, vault encryption key state, and runtime info."
        }
      />

      {loading && !overview ? (
        <LoadingBlock rows={6} />
      ) : overview ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile
              label={ar ? "حجم قاعدة البيانات" : "SQLite Size"}
              value={formatBytes(overview.system.dbSizeBytes)}
              meta={overview.system.dbPath}
              icon={<HardDrive className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "مدة التشغيل" : "Process Uptime"}
              value={formatUptime(overview.system.uptimeSeconds, ar)}
              meta={overview.system.nodeVersion}
              icon={<Cpu className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "تشفير الخزنة" : "Vault Master Key"}
              value={
                overview.system.vaultKeyConfigured
                  ? ar
                    ? "مضبوط"
                    : "Active"
                  : ar
                    ? "مفقود"
                    : "Unset"
              }
              meta="MYSHELL_VAULT_KEY"
              tone={overview.system.vaultKeyConfigured ? "positive" : "warning"}
              icon={<Lock className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "مزودو OAuth" : "OAuth Providers"}
              value={`${overview.system.oauthConfiguredCount}/${overview.system.oauthTotalCount}`}
              meta={ar ? "مُعدّ عبر البيئة" : "configured in env"}
              icon={<Database className="h-4 w-4" />}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SurfaceCard
              title={ar ? "جداول SQLite" : "SQLite Table Row Counts"}
              description={
                ar
                  ? `آخر لقطة: ${formatDateTime(overview.generatedAt, ar)}`
                  : `Snapshot generated ${formatDateTime(overview.generatedAt, ar)}`
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجدول" : "Table"}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{ar ? "الصفوف" : "Rows"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {tableEntries.map(([table, count]) => (
                      <tr key={table} className="hover:bg-accent/40">
                        <td className="px-4 py-2 font-mono text-foreground">{table}</td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-foreground">
                          {count.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>

            <SurfaceCard
              title={ar ? "مصفوفة مزودي OAuth" : "OAuth Provider Configuration Matrix"}
              description={
                ar
                  ? "لا تُعرض قيم المفاتيح السرية إطلاقاً — فقط حالة الضبط وأسماء المتغيرات."
                  : "Secret values are never exposed — only env variable names and configuration state."
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-start font-medium">{ar ? "المزود" : "Provider"}</th>
                      <th className="px-4 py-2.5 text-start font-medium">{ar ? "المتغيرات المطلوبة" : "Required Env"}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{ar ? "الحالة" : "Status"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {overview.system.oauthProviders.map((p) => (
                      <tr key={p.appId} className="hover:bg-accent/40">
                        <td dir="ltr" className="px-4 py-2.5 font-semibold uppercase text-foreground rtl:text-right">
                          {p.appId}
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground rtl:text-right">
                          {p.clientIdEnvVar}
                        </td>
                        <td className="px-4 py-2.5 text-end">
                          <StatusDot
                            tone={p.configured ? "positive" : "neutral"}
                            label={p.configured ? (ar ? "جاهز" : "Ready") : ar ? "غير مضبوط" : "Missing"}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>
          </div>
        </>
      ) : null}
    </div>
  );
}
