"use client";

import * as React from "react";
import type { DeviceRecord, DeviceTaskRunRecord } from "@myshell/contracts";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  Radio,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LatencySparkline, latencyTone, PulsingLiveDot } from "./latency-sparkline";

interface AgentHealthTelemetryWidgetProps {
  devices: DeviceRecord[];
  onNavigateTelemetry?: () => void;
  onRefreshOverview?: () => Promise<void>;
}

type StatusFilter = "all" | "ok" | "warn" | "fail";

const POLL_INTERVAL_MS = 10_000;

function formatRelative(iso: string | undefined, isAr: boolean): string {
  if (!iso) return isAr ? "غير متاح" : "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return isAr ? `منذ ${sec}ث` : `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return isAr ? `منذ ${min}د` : `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return isAr ? `منذ ${hrs}س` : `${hrs}h ago`;
  return isAr ? `منذ ${Math.floor(hrs / 24)}ي` : `${Math.floor(hrs / 24)}d ago`;
}

function barColor(pct: number): string {
  if (pct >= 90) return "bg-destructive";
  if (pct >= 75) return "bg-amber-500";
  return "bg-primary";
}

function statusBadgeClass(status: DeviceTaskRunRecord["status"]): string {
  if (status === "ok") return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400";
  if (status === "warn") return "bg-amber-500/12 text-amber-700 dark:text-amber-400";
  return "bg-rose-500/12 text-rose-700 dark:text-rose-400";
}

function StatusIcon({ status }: { status: DeviceTaskRunRecord["status"] }) {
  if (status === "ok") return <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />;
  if (status === "warn") return <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />;
  return <XCircle className="size-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />;
}

export function AgentHealthTelemetryWidget({
  devices,
  onNavigateTelemetry,
  onRefreshOverview,
}: AgentHealthTelemetryWidgetProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const [taskRuns, setTaskRuns] = React.useState<DeviceTaskRunRecord[]>([]);
  const [loadingRuns, setLoadingRuns] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoPoll, setAutoPoll] = React.useState(true);
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");
  const [expandedRunId, setExpandedRunId] = React.useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = React.useState<number | null>(null);
  const [secondsAgo, setSecondsAgo] = React.useState(0);
  const [syncError, setSyncError] = React.useState(false);

  const loadTaskRuns = React.useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setRefreshing(true);
    try {
      const res = await authFetch("/v1/discovery/task-runs?limit=30", { cache: "no-store" });
      if (!res.ok) throw new Error("task-runs-fetch-failed");
      const data = (await res.json()) as { taskRuns?: DeviceTaskRunRecord[] };
      setTaskRuns(Array.isArray(data.taskRuns) ? data.taskRuns : []);
      setLastSyncedAt(Date.now());
      setSecondsAgo(0);
      setSyncError(false);
    } catch {
      if (!silent) setSyncError(true);
    } finally {
      setLoadingRuns(false);
      if (!silent) setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void loadTaskRuns();
  }, [loadTaskRuns]);

  React.useEffect(() => {
    if (!autoPoll) return;
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadTaskRuns({ silent: true });
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(pollTimer);
  }, [autoPoll, loadTaskRuns]);

  React.useEffect(() => {
    if (!lastSyncedAt) return;
    const tick = window.setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastSyncedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [lastSyncedAt]);

  const handleManualSync = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadTaskRuns({ silent: true }),
        onRefreshOverview ? onRefreshOverview() : Promise.resolve(),
      ]);
      toast.success(isAr ? "تم تحديث قياسات وكيل Go." : "Go agent telemetry refreshed.");
    } finally {
      setRefreshing(false);
    }
  };

  const deviceNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) map.set(d.id, d.name);
    return map;
  }, [devices]);

  const syncMetrics = React.useMemo(() => {
    const liveDevices = devices.filter((d) => d.status === "online" && d.liveTunnelConnected);
    const goAgents = devices.filter((d) => (d.agentVersion ?? "").includes("-go"));
    const withMetrics = devices.filter((d) => Boolean(d.metrics));
    const avgCpu =
      withMetrics.length > 0
        ? Math.round((withMetrics.reduce((s, d) => s + (d.metrics?.cpuPercent ?? 0), 0) / withMetrics.length) * 10) / 10
        : null;
    const avgMem =
      withMetrics.length > 0
        ? Math.round((withMetrics.reduce((s, d) => s + (d.metrics?.memoryPercent ?? 0), 0) / withMetrics.length) * 10) / 10
        : null;
    const withDisk = withMetrics.filter((d) => d.metrics?.diskPercent !== undefined);
    const avgDisk =
      withDisk.length > 0
        ? Math.round((withDisk.reduce((s, d) => s + (d.metrics?.diskPercent ?? 0), 0) / withDisk.length) * 10) / 10
        : null;
    const withLatency = liveDevices.filter((d) => typeof d.tunnelLatencyMs === "number");
    const avgLatency =
      withLatency.length > 0
        ? Math.round(withLatency.reduce((s, d) => s + (d.tunnelLatencyMs ?? 0), 0) / withLatency.length)
        : null;
    const latestHeartbeat = devices
      .map((d) => d.lastHeartbeatAt)
      .filter(Boolean)
      .sort()
      .at(-1);
    const sampleHistory = withLatency[0]?.tunnelLatencyHistory;
    return {
      total: devices.length,
      liveCount: liveDevices.length,
      goCount: goAgents.length,
      avgCpu,
      avgMem,
      avgDisk,
      avgLatency,
      latestHeartbeat,
      sampleHistory,
    };
  }, [devices]);

  const runCounts = React.useMemo(() => {
    let ok = 0;
    let warn = 0;
    let fail = 0;
    for (const run of taskRuns) {
      if (run.status === "ok") ok += 1;
      else if (run.status === "warn") warn += 1;
      else fail += 1;
    }
    return { total: taskRuns.length, ok, warn, fail };
  }, [taskRuns]);

  const filteredRuns = React.useMemo(() => {
    if (statusFilter === "all") return taskRuns.slice(0, 8);
    return taskRuns.filter((r) => r.status === statusFilter).slice(0, 8);
  }, [taskRuns, statusFilter]);

  const latestSqliteFinding = React.useMemo(() => {
    for (const run of taskRuns) {
      const found = run.findings?.find((f) => f.label === "local-sqlite");
      if (found) return found;
    }
    return null;
  }, [taskRuns]);

  const healthGauges = [
    { label: "CPU", value: syncMetrics.avgCpu, icon: Cpu },
    { label: "RAM", value: syncMetrics.avgMem, icon: MemoryStick },
    { label: isAr ? "القرص" : "Disk", value: syncMetrics.avgDisk, icon: HardDrive },
  ];

  const filterTabs: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: "all", label: isAr ? "الكل" : "All", count: runCounts.total },
    { id: "ok", label: isAr ? "سليم" : "OK", count: runCounts.ok },
    { id: "warn", label: isAr ? "تحذير" : "Warn", count: runCounts.warn },
    { id: "fail", label: isAr ? "فشل" : "Fail", count: runCounts.fail },
  ];

  return (
    <Card className="gap-4 py-5 shadow-none" dir={dir}>
      <CardHeader className="px-5 pb-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="size-4 text-primary shrink-0" aria-hidden="true" />
              <CardTitle className="text-base font-semibold">
                {isAr ? "مؤشرات صحة ومزامنة وكيل Go" : "Go Agent Health & Sync Telemetry"}
              </CardTitle>
              {autoPoll && !syncError && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <PulsingLiveDot tone={syncMetrics.liveCount > 0 ? "good" : "idle"} />
                  <span>{isAr ? "مباشر" : "Live"}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? `تحديث تلقائي كل 10ث · آخر مزامنة ${lastSyncedAt ? `منذ ${secondsAgo}ث` : "جارٍ التحميل..."} · آخر نبضة ${formatRelative(syncMetrics.latestHeartbeat, isAr)}`
                : `Auto-syncs every 10s · synced ${lastSyncedAt ? `${secondsAgo}s ago` : "now"} · last heartbeat ${formatRelative(syncMetrics.latestHeartbeat, isAr)}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAutoPoll((v) => !v)}
              className="min-h-[36px] gap-1.5"
            >
              {autoPoll ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
              <span>{autoPoll ? (isAr ? "إيقاف التحديث" : "Pause") : (isAr ? "تشغيل التحديث" : "Resume")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleManualSync()}
              className="min-h-[36px] gap-1.5"
            >
              <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{isAr ? "مزامنة" : "Sync"}</span>
            </Button>
            {onNavigateTelemetry && (
              <Button type="button" variant="ghost" size="sm" onClick={onNavigateTelemetry} className="min-h-[36px]">
                {isAr ? "التفاصيل" : "Details"}
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 px-5">
        {/* Sync metrics strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border bg-muted/20 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "الأنفاق الحية / Go" : "Live Tunnels / Go"}</span>
              <Radio className="size-3.5" aria-hidden="true" />
            </div>
            <div dir="ltr" className="text-lg font-semibold tabular-nums">
              {syncMetrics.liveCount} / {syncMetrics.total}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              {isAr ? `${syncMetrics.goCount} وكيل Go مسجل` : `${syncMetrics.goCount} Go agent(s) registered`}
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "زمن الاستجابة" : "Avg Tunnel Latency"}</span>
              <Clock className="size-3.5" aria-hidden="true" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span dir="ltr" className="text-lg font-semibold tabular-nums">
                {syncMetrics.avgLatency !== null ? `${syncMetrics.avgLatency}ms` : "—"}
              </span>
              {syncMetrics.liveCount > 0 && (
                <LatencySparkline
                  live
                  {...(syncMetrics.sampleHistory !== undefined ? { samples: syncMetrics.sampleHistory } : {})}
                  {...(syncMetrics.avgLatency !== null ? { latestMs: syncMetrics.avgLatency } : {})}
                  width={54}
                  height={16}
                />
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {latencyTone(syncMetrics.avgLatency ?? undefined) === "good"
                ? (isAr ? "اتصال مستقر" : "Healthy relay link")
                : (isAr ? "بانتظار قراءة" : "Awaiting live sample")}
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "الموارد المتوسطة" : "Fleet Resource Avg"}</span>
              <Cpu className="size-3.5" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              {healthGauges.map(({ label, value, icon: Icon }) => {
                const pct = value !== null ? Math.max(0, Math.min(100, value)) : 0;
                return (
                  <div key={label} className="flex items-center gap-2 text-[11px]">
                    <Icon className="size-3 text-muted-foreground shrink-0" aria-hidden="true" />
                    <span className="w-9 text-muted-foreground shrink-0">{label}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      {value !== null && (
                        <div className={`h-full rounded-full transition-all duration-300 ${barColor(pct)}`} style={{ width: `${pct}%` }} />
                      )}
                    </div>
                    <span dir="ltr" className="w-9 text-end font-mono tabular-nums">
                      {value !== null ? `${value}%` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "قاعدة SQLite المحلية" : "Embedded SQLite Store"}</span>
              <Database className="size-3.5" aria-hidden="true" />
            </div>
            <div dir="ltr" className="text-lg font-semibold tabular-nums">
              {runCounts.ok} <span className="text-xs font-normal text-muted-foreground">ok</span>{" "}
              {runCounts.warn > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  {runCounts.warn} <span className="text-xs font-normal">warn</span>
                </span>
              )}
              {runCounts.fail > 0 && (
                <span className="ms-1 text-rose-600 dark:text-rose-400">
                  {runCounts.fail} <span className="text-xs font-normal">fail</span>
                </span>
              )}
            </div>
            <div dir="ltr" className="truncate font-mono text-[10px] text-muted-foreground">
              {latestSqliteFinding?.detail ?? (isAr ? "WAL · مجمّع قراءة نشط" : "WAL · pooled readers")}
            </div>
          </div>
        </div>

        {/* Local scheduled task execution results */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {isAr ? "نتائج المهام المحلية المجدولة" : "Local Scheduled Task Executions"}
            </h3>
            <div className="flex flex-wrap items-center gap-1 rounded-md border bg-muted/30 p-1">
              {filterTabs.map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-medium transition-colors tabular-nums whitespace-nowrap ${
                      active
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                );
              })}
            </div>
          </div>

          {syncError ? (
            <div className="rounded-lg border border-dashed border-destructive/40 bg-destructive/5 px-4 py-6 text-center text-xs text-muted-foreground">
              {isAr ? "تعذر تحميل سجل المهام المحلية الآن." : "Unable to load local task run logs right now."}
            </div>
          ) : loadingRuns ? (
            <div className="space-y-2">
              <div className="h-12 rounded-lg bg-muted/40 animate-pulse" />
              <div className="h-12 rounded-lg bg-muted/40 animate-pulse" />
            </div>
          ) : filteredRuns.length === 0 ? (
            <div className="rounded-lg border border-dashed bg-muted/15 px-4 py-6 text-center text-xs text-muted-foreground">
              {isAr
                ? "لا توجد نتائج مهام محلية مطابقة بعد. بمجرد مزامنة وكيل Go ستظهر فحوصات السلسلة والقرص والصحة هنا."
                : "No matching local task executions yet. Once a Go agent syncs, toolchain, disk, SQLite, and health results appear here."}
            </div>
          ) : (
            <div className="divide-y rounded-lg border">
              {filteredRuns.map((run) => {
                const expanded = expandedRunId === run.id;
                const deviceLabel = deviceNameMap.get(run.deviceId) ?? run.deviceId.slice(0, 12);
                return (
                  <div key={run.id} className="bg-card">
                    <button
                      type="button"
                      onClick={() => setExpandedRunId(expanded ? null : run.id)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/30"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <StatusIcon status={run.status} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="truncate text-sm font-medium">{run.scheduleName}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">{deviceLabel}</span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{run.summary}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${statusBadgeClass(run.status)}`}>
                          {run.status}
                        </span>
                        <span dir="ltr" className="hidden font-mono text-[11px] text-muted-foreground tabular-nums sm:inline">
                          {run.durationMs}ms
                        </span>
                        <span className="hidden text-[11px] text-muted-foreground tabular-nums md:inline">
                          {formatRelative(run.finishedAt, isAr)}
                        </span>
                        {expanded ? (
                          <ChevronUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        )}
                      </div>
                    </button>
                    <AnimatePresence initial={false}>
                      {expanded && run.findings && run.findings.length > 0 && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.18 }}
                          className="overflow-hidden border-t bg-muted/15"
                        >
                          <div className="grid gap-1.5 px-4 py-2.5 sm:grid-cols-2">
                            {run.findings.map((finding, idx) => (
                              <div key={`${run.id}-${finding.label}-${idx}`} className="flex items-start gap-2 text-xs">
                                <StatusIcon status={finding.status} />
                                <div className="min-w-0">
                                  <span className="font-mono font-medium">{finding.label}</span>
                                  {finding.detail && (
                                    <span dir="ltr" className="ms-1.5 break-all text-muted-foreground">
                                      {finding.detail}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
