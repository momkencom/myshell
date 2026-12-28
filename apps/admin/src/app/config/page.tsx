"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Lock, RefreshCw, Search } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { adminFetch } from "@/lib/admin-types";

interface ConfigVariableStatus {
  key: string;
  group: string;
  configured: boolean;
  sensitive: boolean;
  displayValue?: string;
}

interface AdminConfigStatusResponse {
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

export default function AdminConfigStatusPage() {
  const { ar } = useAdmin();
  const [data, setData] = useState<AdminConfigStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminFetch<AdminConfigStatusResponse>("/v1/admin/config-status");
    if (res.ok) {
      setData(res.data);
    } else {
      setError(res.error ?? `HTTP ${res.status}`);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const variables = data?.variables ?? [];
  const groups = Array.from(new Set(variables.map((v) => v.group)));
  const filtered = variables.filter((item) => {
    if (group !== "all" && item.group !== group) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return item.key.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
  });

  const configuredCount = variables.filter((v) => v.configured).length;
  const oauthConfigured = data?.oauthProviders.filter((p) => p.configured).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground">
            {ar ? "حالة الإعدادات العامة" : "General Configuration Status"}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {ar
              ? "مراقبة حالة متغيرات البيئة ومفتاح الخزنة وثنائي الوكيل وموفري OAuth دون عرض القيم السرية."
              : "Inspect environment flags, Vault key source, Go agent readiness, and OAuth provider status without exposing secrets."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-[11px] text-muted-foreground">{ar ? "التشغيل" : "Runtime"}</div>
          <div className="mt-1 font-mono text-sm font-medium text-foreground">
            {data ? `${data.runtime.nodeEnv} · ${data.runtime.nodeVersion}` : "—"}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {data ? `${ar ? "المنفذ" : "Port"} ${data.runtime.port} · ${data.runtime.databaseFilename}` : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-[11px] text-muted-foreground">{ar ? "مفتاح الخزنة" : "Vault Key"}</div>
          <div className="mt-1 flex items-center gap-2 text-sm font-medium text-foreground">
            <span
              className={`h-2 w-2 rounded-full ${
                data?.runtime.vaultKeyConfigured || data?.runtime.vaultKeySource === "file"
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            <span>{data ? data.runtime.vaultKeySource : "—"}</span>
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-[11px] text-muted-foreground">{ar ? "ثنائي وكيل Go" : "Go Agent Binary"}</div>
          <div className="mt-1 flex items-center gap-2 text-sm font-medium text-foreground">
            <span
              className={`h-2 w-2 rounded-full ${
                data?.runtime.agentBinaryFound && data?.runtime.agentBinaryExecutable
                  ? "bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            <span>
              {data
                ? data.runtime.agentBinaryFound && data.runtime.agentBinaryExecutable
                  ? ar
                    ? "جاهز"
                    : "Ready"
                  : ar
                    ? "غير جاهز"
                    : "Not ready"
                : "—"}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            {data ? data.runtime.agentBinarySource : "—"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-[11px] text-muted-foreground">{ar ? "التهيئة" : "Configured"}</div>
          <div className="mt-1 text-sm font-medium text-foreground tabular-nums">
            {data ? `${configuredCount} / ${variables.length}` : "—"}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {data ? `OAuth: ${oauthConfigured} / ${data.oauthProviders.length}` : "—"}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث باسم المتغير..." : "Filter variables..."}
              className="h-8 w-full rounded-md border border-border bg-background ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <select
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
          >
            <option value="all">{ar ? "كل المجموعات" : "All groups"}</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="px-4 py-2 text-start">{ar ? "المتغير" : "Variable"}</th>
                <th className="px-4 py-2 text-start">{ar ? "المجموعة" : "Group"}</th>
                <th className="px-4 py-2 text-start">{ar ? "الحالة" : "Status"}</th>
                <th className="px-4 py-2 text-start">{ar ? "القيمة" : "Value"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading && !data ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                    {ar ? "جاري التحميل..." : "Loading..."}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.key} className="hover:bg-muted/20">
                    <td className="px-4 py-2 font-mono text-[11px] font-medium text-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        {item.sensitive && <Lock className="h-3 w-3 text-muted-foreground" />}
                        <span dir="ltr">{item.key}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{item.group}</td>
                    <td className="px-4 py-2">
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
                        <span>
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
                    <td className="px-4 py-2 font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {item.sensitive ? (item.configured ? "••••••••" : "—") : (item.displayValue ?? "—")}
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
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3 text-xs font-medium text-foreground">
            <span>{ar ? "موفرّو OAuth" : "OAuth Providers"}</span>
            <Link
              href="/oauth"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <span>{ar ? "إعداد وتكوين OAuth" : "Configure OAuth Providers"}</span>
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
            </Link>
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
