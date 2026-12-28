"use client";

import * as React from "react";
import type {
  GatewayAnalyticsResponse,
  McpGatewayLogRecord,
} from "@myshell/contracts";
import { Download, Gauge, ShieldAlert, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { SemanticStatus } from "./status-label";

interface SubscriptionSummary {
  tier: string;
  monthlyQuota: number;
  currentCalls: number;
  maxDevices: number;
  currentDevices: number;
}

export function GatewayObservabilityPanel() {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [analytics, setAnalytics] = React.useState<GatewayAnalyticsResponse | null>(null);
  const [logs, setLogs] = React.useState<McpGatewayLogRecord[]>([]);
  const [subscription, setSubscription] = React.useState<SubscriptionSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [anaRes, logsRes, subRes] = await Promise.all([
        authFetch("/v1/mcp/gateways/analytics?windowHours=24", { cache: "no-store" }),
        authFetch("/v1/mcp/gateways/logs?limit=40", { cache: "no-store" }),
        authFetch("/v1/subscriptions/me", { cache: "no-store" }),
      ]);
      if (anaRes.ok) {
        setAnalytics((await anaRes.json()) as GatewayAnalyticsResponse);
      }
      if (logsRes.ok) {
        const d = (await logsRes.json()) as { logs?: McpGatewayLogRecord[] };
        setLogs(Array.isArray(d.logs) ? d.logs : []);
      }
      if (subRes.ok) {
        const d = (await subRes.json()) as { subscription?: SubscriptionSummary };
        if (d.subscription) setSubscription(d.subscription);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل تحليلات بوابة MCP." : "Unable to load MCP gateway analytics.");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredLogs = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((l) =>
      `${l.toolName} ${l.gatewaySlug} ${l.policyReason} ${l.status}`.toLowerCase().includes(q),
    );
  }, [logs, search]);

  const handleExport = async (format: "csv" | "json") => {
    try {
      const res = await authFetch(`/v1/mcp/gateways/logs?limit=500&format=${format}`);
      if (!res.ok) throw new Error("Export failed");
      const content = await res.text();
      const blob = new Blob([content], {
        type: format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `myshell-gateway-logs.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(ar ? `تم تصدير السجلات (${format.toUpperCase()})` : `Exported gateway logs (${format.toUpperCase()})`);
    } catch {
      toast.error(ar ? "تعذر التصدير" : "Export failed");
    }
  };

  const quotaPct = subscription && subscription.monthlyQuota > 0
    ? Math.min(100, Math.round((subscription.currentCalls / subscription.monthlyQuota) * 100))
    : 0;

  return (
    <div className="space-y-5 border-t border-border pt-6" dir={dir}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <TrendingUp className="size-4 text-primary shrink-0" aria-hidden="true" />
            <span>{ar ? "تحليلات بوابة MCP واستهلاك الحصة (آخر 24 ساعة)" : "MCP Gateway Observability & Monthly Quota (Last 24h)"}</span>
          </h3>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "معدل الأخطاء، كمون p50/p95، وتدخلات جدار الحماية عبر كافة نقاط /mcp و/mcp/gw/:slug."
              : "Latency percentiles (p50/p95), error rates, firewall interventions, and metered quota consumption across /mcp and /mcp/gw/:slug."}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport("csv")} className="whitespace-nowrap">
            <Download className="size-3.5" aria-hidden="true" />
            <span>CSV</span>
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport("json")} className="whitespace-nowrap">
            <Download className="size-3.5" aria-hidden="true" />
            <span>JSON</span>
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 space-y-1">
          <div className="text-xs text-muted-foreground">{ar ? "إجمالي استدعاءات MCP" : "Total MCP Tool Calls"}</div>
          <div dir="ltr" className="text-2xl font-semibold font-mono tabular-nums">
            {loading ? "—" : analytics?.totalCalls ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums">
            {ar ? "نسبة الأخطاء:" : "Error rate:"} {analytics?.errorRatePercent ?? 0}%
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-1">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>{ar ? "الكمون p50 / p95" : "Latency p50 / p95"}</span>
            <Gauge className="size-3.5" aria-hidden="true" />
          </div>
          <div dir="ltr" className="text-2xl font-semibold font-mono tabular-nums">
            {analytics ? `${analytics.p50LatencyMs} / ${analytics.p95LatencyMs}ms` : "—"}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {ar ? "الوسيط / النسبة 95" : "Median / 95th percentile"}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-1">
          <div className="text-xs text-muted-foreground flex items-center justify-between">
            <span>{ar ? "الحظر وتنقيح البيانات" : "Blocks & DLP Redactions"}</span>
            <ShieldAlert className="size-3.5" aria-hidden="true" />
          </div>
          <div dir="ltr" className="text-2xl font-semibold font-mono tabular-nums">
            {analytics ? `${analytics.blockedCalls} / ${analytics.redactionsTotal}` : "—"}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {ar ? "مكالمات محظورة / تنقيحات DLP" : "Blocked calls / DLP redactions"}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{ar ? "الحصة الشهرية" : "Monthly Quota"}</span>
            <span className="font-mono uppercase text-foreground">{subscription?.tier ?? "free"}</span>
          </div>
          <div dir="ltr" className="text-lg font-semibold font-mono tabular-nums">
            {subscription ? `${subscription.currentCalls} / ${subscription.monthlyQuota}` : "—"}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full ${quotaPct >= 90 ? "bg-destructive" : "bg-primary"}`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Gateway Execution Log Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-border px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-sm font-semibold text-foreground">
            {ar ? "سجل استدعاءات البوابة" : "Gateway Tool Call Logs"}
          </h4>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "تصفية بالأداة أو البوابة..." : "Filter by tool, gateway, or status..."}
            className="h-8 w-full sm:w-64 rounded-md border border-border bg-background px-3 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        {filteredLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            {ar ? "لا توجد سجلات بوابة مطابقة بعد." : "No matching gateway logs recorded yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground text-start">
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الوقت" : "Time"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "البوابة" : "Gateway"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الأداة" : "Tool"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الكمون" : "Latency"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "السبب" : "Policy"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredLogs.slice(0, 25).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{log.gatewaySlug}</td>
                    <td className="px-4 py-2.5 font-mono text-foreground">{log.toolName}</td>
                    <td className="px-4 py-2.5">
                      <SemanticStatus
                        tone={log.status === "blocked" ? "danger" : log.status === "error" ? "warning" : "success"}
                        icon={log.status === "blocked" ? "denied" : log.status === "error" ? "alert" : "check"}
                        label={`${log.status} (${log.httpStatus})`}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{log.latencyMs}ms</td>
                    <td className="px-4 py-2.5 text-muted-foreground max-w-xs truncate">{log.policyReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
