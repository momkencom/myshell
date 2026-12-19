"use client";

import type { DeviceRecord, PlatformOverviewResponse } from "@myshell/contracts";
import {
  Activity,
  Boxes,
  Cpu,
  Globe,
  Laptop,
  Lock,
  Network,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocale } from "@/components/providers";
import { OnboardingChecklist } from "./onboarding-checklist";
import { SemanticStatus } from "./status-label";

interface OverviewSectionProps {
  overview: PlatformOverviewResponse;
  onSelectDevice: (device: DeviceRecord) => void;
  onNavigate: (
    tab:
      | "devices"
      | "audit"
      | "mcp"
      | "services"
      | "vault"
      | "env"
      | "docker"
      | "processes"
      | "nginx"
      | "systemctl",
  ) => void;
  onOpenPairing: () => void;
}

export function OverviewSection({
  overview,
  onSelectDevice,
  onNavigate,
  onOpenPairing,
}: OverviewSectionProps) {
  const { t, locale } = useLocale();

  const kpis = [
    {
      label: t.kpis.connectedDevices,
      value: overview.onlineDevices,
      sub: `${t.kpis.ofTotal} ${overview.totalDevices}`,
      icon: Laptop,
    },
    {
      label: t.kpis.readOnlyPosture,
      value: overview.readOnlyDevices,
      sub: t.kpis.defaultSafe,
      icon: ShieldCheck,
    },
    {
      label: t.kpis.registeredServices,
      value: overview.totalServices ?? 0,
      sub: `${overview.healthyServices ?? 0} ${t.kpis.healthyServices}`,
      icon: Network,
    },
    {
      label: t.kpis.vaultSecrets,
      value: overview.totalVaultSecrets ?? 0,
      sub: `${overview.totalEnvVars ?? 0} ${t.kpis.envVariables}`,
      icon: Lock,
    },
  ];

  const platformShortcuts = [
    { id: "services" as const, label: t.nav.services, icon: Network },
    { id: "vault" as const, label: t.nav.vault, icon: Lock },
    { id: "env" as const, label: t.nav.env, icon: SlidersHorizontal },
    { id: "docker" as const, label: t.nav.docker, icon: Boxes },
    { id: "processes" as const, label: t.nav.processes, icon: Activity },
    { id: "nginx" as const, label: t.nav.nginx, icon: Globe },
    { id: "systemctl" as const, label: t.nav.systemctl, icon: Cpu },
  ];

  const reasonText = (reason: string) => {
    const dict = t.reasons as Record<string, string>;
    return dict[reason] ?? reason;
  };

  return (
    <div className="space-y-6">
      <OnboardingChecklist
        totalDevices={overview.totalDevices}
        totalServices={overview.totalServices ?? 0}
        onOpenPairing={onOpenPairing}
      />

      {overview.pendingApprovals > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/25">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-amber-900 dark:text-amber-200">
            <ShieldAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span className="tabular-nums">
              {overview.pendingApprovals} {t.approvals.pendingBanner}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onNavigate("audit")}
            className="min-h-[38px] whitespace-nowrap shrink-0 bg-background"
          >
            {t.approvals.reviewNow}
          </Button>
        </div>
      )}

      {/* 4-column metric strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label} className="gap-2 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{item.label}</span>
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                </div>
              </CardHeader>
              <CardContent className="px-4">
                <div className="text-2xl font-bold tracking-tight tabular-nums">{item.value}</div>
                <div className="text-xs text-muted-foreground mt-0.5 tabular-nums">{item.sub}</div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Quick Enterprise Module Navigation Strip */}
      <div className="flex flex-wrap items-center gap-2">
        {platformShortcuts.map((shortcut) => {
          const Icon = shortcut.icon;
          return (
            <Button
              key={shortcut.id}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onNavigate(shortcut.id)}
              className="min-h-[40px] gap-2 bg-card whitespace-nowrap"
            >
              <Icon className="size-4 text-primary shrink-0" aria-hidden="true" />
              <span>{shortcut.label}</span>
            </Button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Managed Fleet summary */}
        <Card className="lg:col-span-7 min-w-0 gap-3 py-5 shadow-none">
          <CardHeader className="px-5 pb-2">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <CardTitle className="text-base font-semibold">{t.sections.fleetTitle}</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">{t.sections.fleetDesc}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onNavigate("devices")}
                className="min-h-[38px] whitespace-nowrap shrink-0"
              >
                {t.nav.devices}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="px-0">
            {overview.devices.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 border-t px-5 py-8 text-center">
                <p className="text-xs text-muted-foreground">{t.empty.fleetEmpty}</p>
                <Button type="button" size="sm" onClick={onOpenPairing} className="min-h-[38px]">
                  {t.actions.pairDevice}
                </Button>
              </div>
            ) : (
              <div className="divide-y border-t">
                {overview.devices.slice(0, 4).map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => onSelectDevice(device)}
                    className="flex w-full items-center justify-between gap-3 px-5 py-3 text-start transition-colors hover:bg-muted/40 min-h-[56px]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{device.name}</div>
                      <div className="text-xs text-muted-foreground font-mono truncate">
                        {t.filters[device.platform]} · {t.modes[device.policy.mode]} ·{" "}
                        {device.policy.shellEnabled ? t.statusLabels.enabled : t.statusLabels.disabled}
                      </div>
                    </div>
                    <SemanticStatus
                      tone={
                        device.status === "online"
                          ? "success"
                          : device.status === "revoked"
                            ? "danger"
                            : "neutral"
                      }
                      icon={
                        device.status === "online"
                          ? "check"
                          : device.status === "revoked"
                            ? "denied"
                            : "offline"
                      }
                      liveDot={device.status === "online" && Boolean(device.liveTunnelConnected)}
                      label={
                        device.status === "online" && device.liveTunnelConnected
                          ? t.statusLabels.liveTunnel
                          : t.statusLabels[device.status]
                      }
                    />
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Pairing Sessions + Recent Decisions */}
        <div className="lg:col-span-5 min-w-0 space-y-6">
          <Card className="gap-3 py-5 shadow-none min-w-0">
            <CardHeader className="px-5 pb-2">
              <div className="flex items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <CardTitle className="text-base font-semibold">{t.sections.pairingTitle}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">{t.sections.pairingDesc}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={onOpenPairing}
                  className="min-h-[38px] whitespace-nowrap shrink-0"
                >
                  {t.actions.pairDevice}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {overview.pairingSessions.length === 0 ? (
                <div className="border-t px-5 py-6 text-xs text-muted-foreground">
                  {t.empty.pairingEmpty}
                </div>
              ) : (
                <div className="divide-y border-t">
                  {overview.pairingSessions.slice(0, 3).map((pair) => (
                    <div
                      key={pair.id}
                      className="flex items-center justify-between gap-3 px-5 py-3 min-h-[52px]"
                    >
                      <div className="min-w-0">
                        <div dir="ltr" className="font-mono text-xs font-semibold tabular-nums">
                          {pair.code}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {pair.label} · {t.filters[pair.targetPlatform]}
                        </div>
                      </div>
                      <SemanticStatus
                        tone={
                          pair.status === "pending"
                            ? "warning"
                            : pair.status === "consumed"
                              ? "success"
                              : "neutral"
                        }
                        icon={pair.status === "pending" ? "clock" : "check"}
                        label={t.statusLabels[pair.status]}
                      />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="gap-3 py-5 shadow-none">
            <CardHeader className="px-5 pb-2">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-base font-semibold">{t.nav.audit}</CardTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onNavigate("audit")}
                  className="min-h-[38px] whitespace-nowrap shrink-0"
                >
                  {t.filters.all}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {overview.recentAuditEvents.length === 0 ? (
                <div className="border-t px-5 py-6 text-xs text-muted-foreground">
                  {t.empty.audit}
                </div>
              ) : (
                <div className="divide-y border-t">
                  {overview.recentAuditEvents.slice(0, 3).map((ev) => (
                    <div key={ev.id} className="px-5 py-3 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium truncate">{ev.action}</span>
                        <SemanticStatus
                          tone={ev.decision === "permitted" ? "success" : "danger"}
                          icon={ev.decision === "permitted" ? "check" : "denied"}
                          label={t.statusLabels[ev.decision]}
                        />
                      </div>
                      <div className="text-xs text-muted-foreground truncate tabular-nums">
                        {ev.deviceName} · {reasonText(ev.reason)} ·{" "}
                        {new Date(ev.timestamp).toLocaleTimeString(
                          locale === "ar" ? "ar-SA" : "en-US",
                          { hour: "2-digit", minute: "2-digit" },
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
