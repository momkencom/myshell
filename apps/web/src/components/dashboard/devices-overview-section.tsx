"use client";

import * as React from "react";
import type { DeviceRecord, Platform } from "@myshell/contracts";
import { Activity, Laptop, RefreshCw, Server, ShieldAlert, ShieldCheck, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authFetch, useLocale } from "@/components/providers";
import { DevicesSection } from "./devices-section";

interface HostDeviceStatusPayload {
  allowed: boolean;
  machine: {
    hostname: string;
    platform: Platform;
    arch: string;
    cpus: number;
    totalMemMb: number;
    nodeVersion: string;
    agentVersion: string;
  };
  enrolled: boolean;
  device?: DeviceRecord;
  liveTunnelConnected: boolean;
}

interface DevicesOverviewSectionProps {
  devices: DeviceRecord[];
  onSelectDevice: (device: DeviceRecord) => void;
  onInspectDevice?: (device: DeviceRecord) => void;
  onOpenPairing: () => void;
  onDevicesChanged?: () => Promise<void> | void;
}

const PLATFORMS: Platform[] = ["linux", "windows", "darwin"];

function relativeTime(value: string, locale: "ar" | "en"): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return locale === "ar" ? "غير متاح" : "Unavailable";
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return locale === "ar" ? "الآن" : "Just now";
  if (minutes < 60) return locale === "ar" ? `منذ ${minutes} دقيقة` : `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return locale === "ar" ? `منذ ${hours} ساعة` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return locale === "ar" ? `منذ ${days} يوم` : `${days}d ago`;
}

export function DevicesOverviewSection({
  devices,
  onSelectDevice,
  onInspectDevice,
  onOpenPairing,
  onDevicesChanged,
}: DevicesOverviewSectionProps) {
  const { locale } = useLocale();
  const [hostStatus, setHostStatus] = React.useState<HostDeviceStatusPayload | null>(null);
  const [enrollingHost, setEnrollingHost] = React.useState(false);

  const loadHostStatus = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/devices/host/status", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as HostDeviceStatusPayload;
      setHostStatus(data);
    } catch {
      // Optional status card; fail silently if unavailable
    }
  }, []);

  React.useEffect(() => {
    void loadHostStatus();
  }, [loadHostStatus, devices.length]);

  const handleEnrollHost = async () => {
    setEnrollingHost(true);
    try {
      const res = await authFetch("/v1/devices/host/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => null)) as {
        device?: DeviceRecord;
        reconnected?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.device) {
        throw new Error(data?.error || (locale === "ar" ? "تعذر إضافة الجهاز المضيف." : "Failed to enroll host device."));
      }
      toast.success(
        data.reconnected
          ? locale === "ar"
            ? `تم إعادة ربط الجهاز المضيف (${data.device.name}).`
            : `Reconnected host device (${data.device.name}).`
          : locale === "ar"
            ? `تمت إضافة الجهاز المضيف (${data.device.name}) بنجاح.`
            : `Added host device (${data.device.name}) to devices.`,
      );
      await onDevicesChanged?.();
      await loadHostStatus();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : locale === "ar"
            ? "تعذر إضافة الجهاز المضيف."
            : "Could not add host device.",
      );
    } finally {
      setEnrollingHost(false);
    }
  };

  const hostConnected = Boolean(
    hostStatus?.enrolled &&
      hostStatus.device &&
      hostStatus.device.status === "online" &&
      hostStatus.liveTunnelConnected,
  );
  const online = devices.filter((device) => device.status === "online").length;
  const offline = devices.filter((device) => device.status === "offline").length;
  const revoked = devices.filter((device) => device.status === "revoked").length;
  const readOnly = devices.filter((device) => device.policy.mode === "read-only").length;
  const shellEnabled = devices.filter((device) => device.policy.shellEnabled).length;
  const protectedCount = devices.filter((device) => device.policy.mode === "read-only" && !device.policy.shellEnabled).length;
  const onlinePercent = devices.length ? Math.round((online / devices.length) * 100) : 0;
  const latest = [...devices].sort((a, b) => Date.parse(b.lastHeartbeatAt) - Date.parse(a.lastHeartbeatAt)).slice(0, 5);
  const platformLabel: Record<Platform, string> = {
    linux: locale === "ar" ? "لينكس" : "Linux",
    windows: "Windows",
    darwin: locale === "ar" ? "macOS" : "macOS",
  };
  const statusLabel = (status: DeviceRecord["status"]) =>
    status === "online" ? (locale === "ar" ? "متصل" : "Online") :
    status === "offline" ? (locale === "ar" ? "غير متصل" : "Offline") :
    (locale === "ar" ? "ملغي" : "Revoked");

  const metrics = [
    { label: locale === "ar" ? "إجمالي الأجهزة" : "Total devices", value: devices.length, detail: locale === "ar" ? "الأجهزة المسجلة" : "Enrolled devices", icon: Laptop },
    { label: locale === "ar" ? "متصلة الآن" : "Online now", value: online, detail: `${onlinePercent}% ${locale === "ar" ? "من الأسطول" : "of fleet"}`, icon: Wifi },
    { label: locale === "ar" ? "غير متصلة" : "Offline", value: offline, detail: locale === "ar" ? "بانتظار نبضة اتصال" : "Awaiting heartbeat", icon: Activity },
    { label: locale === "ar" ? "وضع القراءة فقط" : "Read-only", value: readOnly, detail: locale === "ar" ? "سياسة الجهاز الحالية" : "Current device policy", icon: ShieldCheck },
  ];

  return (
    <div className="space-y-6">

      {hostStatus?.allowed && (
        <Card className={`py-4 shadow-none ${hostConnected ? "border-border bg-card" : "border-primary/30 bg-primary/5"}`}>
          <CardContent className="flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg border ${hostConnected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "border-primary/25 bg-background text-primary"}`}>
                <Server className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {hostConnected
                      ? locale === "ar"
                        ? "الجهاز المضيف الحالي"
                        : "Current hosting machine"
                      : hostStatus.enrolled
                        ? locale === "ar"
                          ? "إعادة ربط الجهاز المضيف للمشروع"
                          : "Reconnect hosting machine"
                        : locale === "ar"
                          ? "إضافة الجهاز المضيف الحالي للمشروع"
                          : "Add current hosting machine"}
                  </h3>
                  {hostConnected && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      {locale === "ar" ? "متصل" : "Connected"}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  <bdi dir="ltr" className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono">
                    <span className="text-foreground">{hostStatus.machine.hostname}</span>
                    <span aria-hidden="true">·</span>
                    <span>{hostStatus.machine.platform}/{hostStatus.machine.arch}</span>
                    <span aria-hidden="true">·</span>
                    <span className="whitespace-nowrap">{hostStatus.machine.cpus} CPU</span>
                    <span aria-hidden="true">·</span>
                    <span className="whitespace-nowrap">{(hostStatus.machine.totalMemMb / 1024).toFixed(1)} GB RAM</span>
                  </bdi>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hostConnected && hostStatus.device && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onSelectDevice(hostStatus.device!)}
                  className="min-h-[38px]"
                >
                  <Laptop className="size-3.5" aria-hidden="true" />
                  <span>{locale === "ar" ? "فتح الجهاز" : "Open device"}</span>
                </Button>
              )}
              <Button
                type="button"
                variant={hostConnected ? "outline" : "default"}
                size="sm"
                disabled={enrollingHost}
                onClick={() => void handleEnrollHost()}
                className="min-h-[38px] shrink-0"
              >
                {enrollingHost ? (
                  <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Wifi className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {enrollingHost
                    ? locale === "ar"
                      ? "جارٍ الربط..."
                      : "Connecting..."
                    : hostStatus.enrolled
                      ? locale === "ar"
                        ? "إعادة الربط"
                        : "Reconnect host"
                      : locale === "ar"
                        ? "إضافة الجهاز المضيف"
                        : "Add this host"}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <Card key={metric.label} className="gap-3 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{metric.label}</span>
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                </div>
              </CardHeader>
              <CardContent className="px-4">
                <div className="text-3xl font-semibold tracking-tight tabular-nums">{metric.value}</div>
                <p className="mt-1 text-xs text-muted-foreground">{metric.detail}</p>
              </CardContent>
            </Card>
          );
        })}
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <Card className="gap-3 py-4 shadow-none lg:col-span-2">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-sm">{locale === "ar" ? "صحة الأسطول" : "Fleet health"}</CardTitle>
            <p className="text-xs text-muted-foreground">{locale === "ar" ? "حالة الاتصال الحالية بناءً على آخر نبضة مسجلة." : "Current connectivity based on each device's latest recorded heartbeat."}</p>
          </CardHeader>
          <CardContent className="space-y-4 px-4">
            <div className="flex items-end justify-between gap-3">
              <div><span className="text-3xl font-semibold tabular-nums">{onlinePercent}%</span><span className="ms-2 text-xs text-muted-foreground">{locale === "ar" ? "متصل" : "online"}</span></div>
              <span className="text-xs text-muted-foreground tabular-nums">{online} / {devices.length}</span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${online} online, ${offline} offline, ${revoked} revoked`}>
              {devices.length > 0 && <>
                <div className="bg-emerald-500" style={{ width: `${(online / devices.length) * 100}%` }} />
                <div className="bg-amber-500" style={{ width: `${(offline / devices.length) * 100}%` }} />
                <div className="bg-muted-foreground/40" style={{ width: `${(revoked / devices.length) * 100}%` }} />
              </>}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
              <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-emerald-500" />{statusLabel("online")} <b className="tabular-nums">{online}</b></span>
              <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-amber-500" />{statusLabel("offline")} <b className="tabular-nums">{offline}</b></span>
              <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full bg-muted-foreground/50" />{statusLabel("revoked")} <b className="tabular-nums">{revoked}</b></span>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-3 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><CardTitle className="text-sm">{locale === "ar" ? "وضع الحماية" : "Security posture"}</CardTitle></CardHeader>
          <CardContent className="space-y-3 px-4">
            <div className="flex items-center justify-between gap-2 text-sm"><span className="inline-flex items-center gap-2 text-muted-foreground"><ShieldCheck className="size-4" />{locale === "ar" ? "قراءة فقط" : "Read-only"}</span><b className="tabular-nums">{readOnly}</b></div>
            <div className="flex items-center justify-between gap-2 text-sm"><span className="inline-flex items-center gap-2 text-muted-foreground"><ShieldAlert className="size-4" />{locale === "ar" ? "وضع آمن (قراءة فقط)" : "Read-only + shell off"}</span><b className="tabular-nums">{protectedCount}</b></div>
            <div className="flex items-center justify-between gap-2 text-sm"><span className="inline-flex items-center gap-2 text-muted-foreground"><Server className="size-4" />{locale === "ar" ? "Shell مفعّل" : "Shell enabled"}</span><b className="tabular-nums">{shellEnabled}</b></div>
            <p className="border-t pt-3 text-[11px] leading-relaxed text-muted-foreground">{locale === "ar" ? "هذه مؤشرات من السياسة السحابية المسجلة؛ تظل سياسة الجهاز المحلية هي الحد الأمني الأعلى." : "These figures reflect the stored cloud policy; the device's local policy remains the security ceiling."}</p>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <Card className="gap-3 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><CardTitle className="text-sm">{locale === "ar" ? "الأجهزة حسب النظام" : "Devices by platform"}</CardTitle></CardHeader>
          <CardContent className="space-y-3 px-4">
            {PLATFORMS.map((platform) => {
              const count = devices.filter((device) => device.platform === platform).length;
              const percent = devices.length ? (count / devices.length) * 100 : 0;
              return <div key={platform} className="space-y-1.5"><div className="flex justify-between text-xs"><span>{platformLabel[platform]}</span><span className="tabular-nums text-muted-foreground">{count}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} /></div></div>;
            })}
          </CardContent>
        </Card>
        <Card className="gap-3 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><CardTitle className="text-sm">{locale === "ar" ? "أحدث نشاط للأجهزة" : "Latest device activity"}</CardTitle></CardHeader>
          <CardContent className="px-0">
            {latest.length ? <div className="divide-y">{latest.map((device) => <button key={device.id} type="button" onClick={() => onSelectDevice(device)} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-start transition-colors hover:bg-muted/40"><span className="min-w-0"><span className="block truncate text-sm font-medium">{device.name}</span><span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"><bdi dir="ltr" className="font-mono">{device.hostname}</bdi><span aria-hidden="true">·</span><span>{platformLabel[device.platform]}</span>{device.metrics ? <><span aria-hidden="true">·</span><bdi dir="ltr" className="font-mono tabular-nums text-[11px]">CPU {device.metrics.cpuPercent}% · RAM {device.metrics.memoryPercent}%{device.metrics.diskPercent !== undefined ? ` · Disk ${device.metrics.diskPercent}%` : ""}</bdi></> : null}</span></span><span className="shrink-0 text-end"><span className="block text-xs font-medium">{statusLabel(device.status)}</span><span className="block text-[11px] text-muted-foreground">{relativeTime(device.lastHeartbeatAt, locale)}</span></span></button>)}</div> : <p className="px-4 py-5 text-xs text-muted-foreground">{locale === "ar" ? "لا توجد أجهزة مسجلة بعد." : "No enrolled devices yet."}</p>}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <div><h2 className="text-base font-semibold">{locale === "ar" ? "كل الأجهزة" : "All devices"}</h2><p className="text-xs text-muted-foreground">{locale === "ar" ? "ابحث وصفِّ حسب الحالة والمنصة والسياسة، ثم افتح الجهاز لعرض تفاصيله وإدارته." : "Search and filter by status, platform, and policy, then open a device to inspect and manage it."}</p></div>
        <DevicesSection
          devices={devices}
          onSelectDevice={onSelectDevice}
          onInspectDevice={onInspectDevice}
          onOpenPairing={onOpenPairing}
        />
      </section>
    </div>
  );
}
