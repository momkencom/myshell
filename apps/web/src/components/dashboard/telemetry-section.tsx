"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import {
  Activity,
  Cpu,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Server,
  WifiOff,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LatencySparkline, latencyTone, PulsingLiveDot } from "./latency-sparkline";
import { GatewayObservabilityPanel } from "./gateway-observability-panel";

interface TelemetrySectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
  onOpenPairing: () => void;
}

function formatUptime(seconds: number | undefined, isAr: boolean): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return "—";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return isAr ? `${days}ي ${hours}س` : `${days}d ${hours}h`;
  if (hours > 0) return isAr ? `${hours}س ${minutes}د` : `${hours}h ${minutes}m`;
  return isAr ? `${minutes}د` : `${minutes}m`;
}

function formatRelative(iso: string | undefined, isAr: boolean): string {
  if (!iso) return isAr ? "لم يتم الاستلام" : "Never received";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return isAr ? `منذ ${sec} ثانية` : `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return isAr ? `منذ ${min} دقيقة` : `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return isAr ? `منذ ${hrs} ساعة` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return isAr ? `منذ ${days} يوم` : `${days}d ago`;
}

function barTone(percent: number): string {
  if (percent >= 90) return "bg-destructive";
  if (percent >= 75) return "bg-amber-500";
  return "bg-primary";
}

function UsageBar({
  label,
  valueText,
  percent,
  icon: Icon,
}: {
  label: string;
  valueText: string;
  percent: number | undefined;
  icon: React.ComponentType<{ className?: string }>;
}) {
  const safePercent = percent !== undefined ? Math.max(0, Math.min(100, percent)) : undefined;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </span>
        <span dir="ltr" className="font-mono text-xs font-medium tabular-nums">
          {valueText}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={safePercent ?? 0}>
        {safePercent !== undefined && (
          <div
            className={`h-full rounded-full transition-all duration-300 ${barTone(safePercent)}`}
            style={{ width: `${safePercent}%` }}
          />
        )}
      </div>
    </div>
  );
}

export function TelemetrySection({ devices, onUpdated, onOpenPairing }: TelemetrySectionProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const router = useRouter();
  const [collectingId, setCollectingId] = React.useState<string | null>(null);
  const [collectingAll, setCollectingAll] = React.useState(false);

  const devicesWithMetrics = React.useMemo(
    () => devices.filter((device) => Boolean(device.metrics)),
    [devices],
  );
  const liveTunnelDevices = React.useMemo(
    () => devices.filter((device) => device.status === "online" && device.liveTunnelConnected),
    [devices],
  );

  const fleetAverages = React.useMemo(() => {
    if (devicesWithMetrics.length === 0) {
      return { cpu: null, mem: null, disk: null };
    }
    const cpuSum = devicesWithMetrics.reduce((acc, d) => acc + (d.metrics?.cpuPercent ?? 0), 0);
    const memSum = devicesWithMetrics.reduce((acc, d) => acc + (d.metrics?.memoryPercent ?? 0), 0);
    const withDisk = devicesWithMetrics.filter((d) => d.metrics?.diskPercent !== undefined);
    const diskAvg =
      withDisk.length > 0
        ? withDisk.reduce((acc, d) => acc + (d.metrics?.diskPercent ?? 0), 0) / withDisk.length
        : null;
    return {
      cpu: Math.round((cpuSum / devicesWithMetrics.length) * 10) / 10,
      mem: Math.round((memSum / devicesWithMetrics.length) * 10) / 10,
      disk: diskAvg !== null ? Math.round(diskAvg * 10) / 10 : null,
    };
  }, [devicesWithMetrics]);

  const collectOne = async (device: DeviceRecord) => {
    setCollectingId(device.id);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/metrics/collect`, {
        method: "POST",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        toast.info(
          data.error === "device-agent-offline"
            ? (isAr
                ? `${device.name}: وكيل الجهاز غير متصل حالياً عبر النفق الحي.`
                : `${device.name}: live agent tunnel is offline.`)
            : (isAr ? `تعذر جمع قياسات ${device.name}.` : `Unable to collect metrics from ${device.name}.`),
        );
        return;
      }
      toast.success(
        isAr ? `تم تحديث قياسات ${device.name}.` : `Updated live metrics for ${device.name}.`,
      );
      await onUpdated();
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach server.");
    } finally {
      setCollectingId(null);
    }
  };

  const collectAllOnline = async () => {
    if (liveTunnelDevices.length === 0) {
      toast.info(
        isAr
          ? "لا توجد أجهزة متصلة بنفق حي حالياً لجمع القياسات."
          : "No devices currently have an active live agent tunnel.",
      );
      return;
    }
    setCollectingAll(true);
    let updated = 0;
    try {
      await Promise.all(
        liveTunnelDevices.map(async (device) => {
          const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/metrics/collect`, {
            method: "POST",
          });
          if (res.ok) {
            const payload = (await res.json()) as { ok?: boolean };
            if (payload.ok) updated += 1;
          }
        }),
      );
      await onUpdated();
      toast.success(
        isAr
          ? `تم تحديث قياسات ${updated} من ${liveTunnelDevices.length} أجهزة متصلة.`
          : `Collected metrics from ${updated} of ${liveTunnelDevices.length} connected devices.`,
      );
    } finally {
      setCollectingAll(false);
    }
  };

  return (
    <section className="space-y-6" dir={dir}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "متوسط CPU" : "Fleet Avg CPU"}</span>
              <Cpu className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-2xl font-semibold tabular-nums rtl:text-right ltr:text-left">
              {fleetAverages.cpu !== null ? `${fleetAverages.cpu}%` : "—"}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAr
                ? `${devicesWithMetrics.length} من ${devices.length} أجهزة أرسلت قياسات`
                : `${devicesWithMetrics.length} of ${devices.length} reporting`}
            </p>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "متوسط RAM" : "Fleet Avg Memory"}</span>
              <MemoryStick className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-2xl font-semibold tabular-nums rtl:text-right ltr:text-left">
              {fleetAverages.mem !== null ? `${fleetAverages.mem}%` : "—"}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAr ? "مُجمّع من نبضات الوكيل" : "From live agent heartbeats"}
            </p>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "متوسط القرص" : "Fleet Avg Disk"}</span>
              <HardDrive className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-2xl font-semibold tabular-nums rtl:text-right ltr:text-left">
              {fleetAverages.disk !== null ? `${fleetAverages.disk}%` : "—"}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAr ? "القسم الجذري لكل خادم" : "Root mount capacity"}
            </p>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{isAr ? "أنفاق حية نشطة" : "Live Tunnels"}</span>
              <Activity className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-2xl font-semibold tabular-nums rtl:text-right ltr:text-left">
              {liveTunnelDevices.length} / {devices.length}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAr ? "تحديث تلقائي مع النبضات" : "Auto-syncs on heartbeat"}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {isAr
            ? "تُجمع قياسات CPU والذاكرة والقرص مباشرةً من وكلاء الأجهزة الحية وتُحفظ مع كل نبضة اتصال."
            : "CPU, RAM, and disk readings are collected strictly from live device agents on each heartbeat or on-demand sync."}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={collectingAll || liveTunnelDevices.length === 0}
          onClick={() => void collectAllOnline()}
          className="min-h-[38px]"
        >
          <RefreshCw className={`size-3.5 ${collectingAll ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>{isAr ? "جمع القياسات من المتصلة" : "Sync Connected Hosts"}</span>
        </Button>
      </div>

      {devices.length === 0 ? (
        <Card className="py-10 text-center shadow-none">
          <CardContent className="space-y-3">
            <Server className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">
              {isAr ? "لا توجد أجهزة مسجلة بعد لعرض قياسات الموارد." : "No enrolled devices yet to display host metrics."}
            </p>
            <Button type="button" onClick={onOpenPairing}>
              {isAr ? "إقران جهاز" : "Pair Device"}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {devices.map((device) => {
            const metrics = device.metrics;
            const live = device.status === "online" && Boolean(device.liveTunnelConnected);
            const cpuLabel = metrics
              ? `${metrics.cpuPercent}%${metrics.cpuCores ? ` (${metrics.cpuCores}c)` : ""}`
              : "—";
            const memLabel = metrics
              ? `${metrics.memoryPercent}% · ${(metrics.memoryUsedMb / 1024).toFixed(1)}/${(metrics.memoryTotalMb / 1024).toFixed(1)} GB`
              : "—";
            const diskLabel =
              metrics && metrics.diskPercent !== undefined
                ? `${metrics.diskPercent}%${metrics.diskUsedGb !== undefined && metrics.diskTotalGb !== undefined ? ` · ${metrics.diskUsedGb}/${metrics.diskTotalGb} GB` : ""}`
                : "—";

            return (
              <Card key={device.id} className="gap-4 py-4 shadow-none">
                <CardHeader className="flex flex-row items-start justify-between gap-3 px-4 pb-0">
                  <div className="min-w-0 space-y-1">
                    <CardTitle className="truncate text-base">{device.name}</CardTitle>
                    <p className="truncate text-xs text-muted-foreground">
                      <span dir="ltr" className="font-mono">{device.hostname}</span> · {device.platform} · {device.region}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
                      {live ? (
                        <PulsingLiveDot tone={latencyTone(device.tunnelLatencyMs)} />
                      ) : (
                        <WifiOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      )}
                      <span className={live ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
                        {live ? (isAr ? "نفق حي" : "Live tunnel") : isAr ? "غير متصل" : "Offline"}
                      </span>
                    </span>
                    {live && (
                      <LatencySparkline
                        live
                        {...(device.tunnelLatencyHistory !== undefined
                          ? { samples: device.tunnelLatencyHistory }
                          : {})}
                        {...(device.tunnelLatencyMs !== undefined
                          ? { latestMs: device.tunnelLatencyMs }
                          : {})}
                        width={56}
                        height={14}
                        showValue
                      />
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 px-4">
                  {metrics ? (
                    <div className="space-y-3">
                      <UsageBar
                        label="CPU"
                        valueText={cpuLabel}
                        percent={metrics.cpuPercent}
                        icon={Cpu}
                      />
                      <UsageBar
                        label={isAr ? "الذاكرة (RAM)" : "Memory (RAM)"}
                        valueText={memLabel}
                        percent={metrics.memoryPercent}
                        icon={MemoryStick}
                      />
                      <UsageBar
                        label={isAr ? "القرص (/)" : "Disk (/)"}
                        valueText={diskLabel}
                        percent={metrics.diskPercent}
                        icon={HardDrive}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-[11px] text-muted-foreground">
                        <span className="tabular-nums">
                          {isAr ? "متوسط الحمل (1د):" : "Load (1m):"}{" "}
                          <strong dir="ltr" className="font-mono text-foreground">
                            {metrics.loadAvg1m !== undefined ? metrics.loadAvg1m.toFixed(2) : "—"}
                          </strong>
                        </span>
                        <span className="tabular-nums">
                          {isAr ? "مدة التشغيل:" : "Uptime:"}{" "}
                          <strong className="font-medium text-foreground">
                            {formatUptime(metrics.uptimeSeconds, isAr)}
                          </strong>
                        </span>
                        <span>
                          {isAr ? "آخر تحديث:" : "Updated:"} {formatRelative(metrics.collectedAt, isAr)}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed bg-muted/20 p-4 text-xs text-muted-foreground">
                      {live
                        ? (isAr
                            ? "النفق متصل — اضغط مزامنة القياسات لالتقاط قراءة CPU وRAM والقرص الفعلية."
                            : "Live tunnel connected — click Collect Now to capture real CPU, RAM, and disk readings.")
                        : (isAr
                            ? "بانتظار اتصال وكيل الجهاز وإرسال أول نبضة تتضمن قياسات الموارد."
                            : "Awaiting live agent connection and first heartbeat carrying host metrics.")}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={collectingId === device.id}
                      onClick={() => void collectOne(device)}
                      className="min-h-[38px]"
                    >
                      <RefreshCw
                        className={`size-3.5 ${collectingId === device.id ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      <span>{isAr ? "مزامنة القياسات" : "Collect Now"}</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => router.push(`/devices/${encodeURIComponent(device.id)}`)}
                      className="min-h-[38px]"
                    >
                      {isAr ? "فتح إدارة الجهاز" : "Open Device Control"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <GatewayObservabilityPanel />
    </section>
  );
}
