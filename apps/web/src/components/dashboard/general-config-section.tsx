"use client";

import * as React from "react";
import { Lock, RefreshCw, Search, ShieldAlert, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { authFetch, useAuth, useLocale } from "@/components/providers";

type ConfigGroup =
  | "all"
  | "core"
  | "security"
  | "browser"
  | "agent"
  | "mcp-toolkit"
  | "oauth"
  | "marketplace";

interface ConfigVariableStatus {
  key: string;
  group: Exclude<ConfigGroup, "all">;
  configured: boolean;
  sensitive: boolean;
  displayValue?: string;
}

interface ConfigStatusResponse {
  checkedAt: string;
  runtime: {
    nodeVersion: string;
    uptimeSeconds: number;
    nodeEnv: string;
    port: string;
    readonlyMode: boolean;
    appUrl: string;
    sessionCookieName: string;
    databaseFilename: string;
    databaseSizeBytes: number;
    vaultKeySource: string;
    vaultKeyConfigured: boolean;
    agentBinaryFound: boolean;
    agentBinaryExecutable: boolean;
    agentBinarySource: string;
  };
  oauthProviders: Array<{
    appId: string;
    name: string;
    configured: boolean;
    source: string;
  }>;
  variables: ConfigVariableStatus[];
}

const GROUP_OPTIONS: Array<{ value: ConfigGroup; en: string; ar: string }> = [
  { value: "all", en: "All groups", ar: "كل المجموعات" },
  { value: "core", en: "Core & Runtime", ar: "الأساس والتشغيل" },
  { value: "security", en: "Security & Vault", ar: "الأمان والخزنة" },
  { value: "browser", en: "Browser MCP", ar: "متصفح MCP" },
  { value: "agent", en: "Go Agent", ar: "وكيل Go" },
  { value: "mcp-toolkit", en: "MCP Toolkit", ar: "حزمة MCP" },
  { value: "oauth", en: "OAuth & Sign-In", ar: "OAuth والدخول" },
  { value: "marketplace", en: "Marketplace", ar: "السوق" },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function groupLabel(group: Exclude<ConfigGroup, "all">, ar: boolean): string {
  const found = GROUP_OPTIONS.find((item) => item.value === group);
  return found ? (ar ? found.ar : found.en) : group;
}

export function GeneralConfigSection() {
  const { user } = useAuth();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [data, setData] = React.useState<ConfigStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [group, setGroup] = React.useState<ConfigGroup>("all");

  const loadStatus = React.useCallback(async () => {
    if (!user?.isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/v1/admin/config-status", { cache: "no-store" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const payload = (await res.json()) as ConfigStatusResponse;
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "config-status-load-failed");
    } finally {
      setLoading(false);
    }
  }, [user?.isAdmin]);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  if (!user?.isAdmin) {
    return (
      <div className="rounded-lg border border-border bg-card p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">
              {ar ? "هذه الصفحة متاحة للمشرفين فقط" : "Administrator access required"}
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {ar
                ? "حالة إعدادات الخادم ومتغيرات البيئة العامة متاحة لحسابات المشرفين فقط. يمكنك إدارة متغيرات مساحة العمل الخاصة بك من صفحة متغيرات البيئة."
                : "Server-wide configuration status and environment flags are restricted to administrators. You can manage workspace-scoped variables from Env Variables."}
            </p>
            <Button asChild variant="outline" size="sm" className="mt-1">
              <Link href="/env" className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{ar ? "الانتقال إلى متغيرات البيئة" : "Open Env Variables"}</span>
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const variables = data?.variables ?? [];
  const filtered = variables.filter((item) => {
    if (group !== "all" && item.group !== group) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return item.key.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
  });

  const configuredCount = variables.filter((v) => v.configured).length;
  const oauthConfigured = data?.oauthProviders.filter((p) => p.configured).length ?? 0;
  const oauthTotal = data?.oauthProviders.length ?? 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "بيئة التشغيل" : "Runtime"}
          </p>
          <p className="mt-1.5 font-mono text-sm font-medium text-foreground">
            {data ? `${data.runtime.nodeEnv} · ${data.runtime.nodeVersion}` : "—"}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {data
              ? `${ar ? "المنفذ" : "Port"} ${data.runtime.port} · ${data.runtime.databaseFilename} (${formatBytes(data.runtime.databaseSizeBytes)})`
              : "—"}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "مفتاح الخزنة" : "Vault Key"}
          </p>
          <div className="mt-1.5 flex items-center gap-2 text-sm font-medium text-foreground">
            <span
              className={`h-2 w-2 rounded-full ${
                data?.runtime.vaultKeyConfigured || data?.runtime.vaultKeySource === "file"
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            <span>
              {data
                ? data.runtime.vaultKeySource === "env"
                  ? ar
                    ? "معيّن عبر البيئة"
                    : "Configured (env)"
                  : data.runtime.vaultKeySource === "file"
                    ? ar
                      ? "مفتاح محفوظ محلياً"
                      : "Persisted key file"
                    : ar
                      ? "غير معيّن"
                      : "Unset"
                : "—"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {ar ? "لا تُعرض القيم السرية إطلاقاً" : "Secret values are never exposed"}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "ثنائي وكيل Go" : "Go Agent Binary"}
          </p>
          <div className="mt-1.5 flex items-center gap-2 text-sm font-medium text-foreground">
            <span
              className={`h-2 w-2 rounded-full ${
                data?.runtime.agentBinaryFound && data.runtime.agentBinaryExecutable
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            <span>
              {data
                ? data.runtime.agentBinaryFound && data.runtime.agentBinaryExecutable
                  ? ar
                    ? "جاهز للتشغيل"
                    : "Ready"
                  : data.runtime.agentBinaryFound
                    ? ar
                      ? "غير قابل للتنفيذ"
                      : "Not executable"
                    : ar
                      ? "غير موجود"
                      : "Missing"
                : "—"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {data ? `${ar ? "المصدر" : "Source"}: ${data.runtime.agentBinarySource}` : "—"}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "موفرّو OAuth" : "OAuth Providers"}
          </p>
          <p className="mt-1.5 text-sm font-medium text-foreground tabular-nums">
            {data ? `${oauthConfigured} / ${oauthTotal}` : "—"}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {data
              ? ar
                ? `${configuredCount} من ${variables.length} متغيراً معيّناً`
                : `${configuredCount} of ${variables.length} env vars set`
              : "—"}
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={ar ? "بحث باسم المتغير..." : "Filter by variable key..."}
                className="h-8 w-full rounded-md border border-border bg-background ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground/40 focus:outline-none"
              />
            </div>
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value as ConfigGroup)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:border-foreground/40 focus:outline-none"
            >
              {GROUP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {ar ? opt.ar : opt.en}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </Button>
        </div>

        {error && (
          <div className="border-b border-border bg-destructive/5 px-4 py-3 text-xs text-destructive">
            {ar ? `تعذر تحميل حالة الإعدادات: ${error}` : `Failed to load configuration status: ${error}`}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="px-4 py-2.5 text-start">{ar ? "المتغير" : "Variable"}</th>
                <th className="px-4 py-2.5 text-start">{ar ? "المجموعة" : "Group"}</th>
                <th className="px-4 py-2.5 text-start">{ar ? "الحالة" : "Status"}</th>
                <th className="px-4 py-2.5 text-start">{ar ? "القيمة / الملاحظة" : "Value"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && !data ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    {ar ? "جاري فحص الإعدادات..." : "Loading configuration status..."}
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    {ar ? "لا توجد متغيرات مطابقة للبحث." : "No variables match your filter."}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.key} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        {item.sensitive && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
                        <span dir="ltr">{item.key}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{groupLabel(item.group, ar)}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            item.configured
                              ? "bg-emerald-500"
                              : item.displayValue
                                ? "bg-sky-500"
                                : "bg-muted-foreground/40"
                          }`}
                        />
                        <span className="text-foreground">
                          {item.configured
                            ? ar
                              ? "معيّن"
                              : "Configured"
                            : item.displayValue
                              ? ar
                                ? "افتراضي"
                                : "Default"
                              : ar
                                ? "غير معيّن"
                                : "Not set"}
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {item.sensitive
                        ? item.configured
                          ? "••••••••"
                          : "—"
                        : item.displayValue ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {data && data.oauthProviders.length > 0 && (
        <div className="rounded-lg border border-border bg-card">
          <div className="border-b border-border px-4 py-3">
            <h3 className="text-xs font-medium text-foreground">
              {ar ? "حالة موفرّي OAuth" : "OAuth Providers"}
            </h3>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {ar
                ? "يُعرض مصدر التهيئة فقط (متغيرات البيئة أو قاعدة البيانات) دون كشف مفاتيح العميل."
                : "Displays configuration source only (env or database) without exposing client secrets."}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                  <th className="px-4 py-2 text-start">{ar ? "الموفر" : "Provider"}</th>
                  <th className="px-4 py-2 text-start">{ar ? "المعرّف" : "App ID"}</th>
                  <th className="px-4 py-2 text-start">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2 text-start">{ar ? "المصدر" : "Source"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.oauthProviders.map((provider) => (
                  <tr key={provider.appId} className="hover:bg-muted/20">
                    <td className="px-4 py-2 font-medium text-foreground">{provider.name}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {provider.appId}
                    </td>
                    <td className="px-4 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            provider.configured ? "bg-emerald-500" : "bg-muted-foreground/40"
                          }`}
                        />
                        <span>
                          {provider.configured
                            ? ar
                              ? "مهيّأ"
                              : "Configured"
                            : ar
                              ? "غير مهيّأ"
                              : "Not configured"}
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {provider.source}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
