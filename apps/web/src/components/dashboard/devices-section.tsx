"use client";

import * as React from "react";
import type { DeviceMode, DeviceRecord, DeviceStatus, Platform } from "@myshell/contracts";
import {
  ArrowUpCircle,
  ChevronLeft,
  ChevronRight,
  Laptop,
  Search,
  Server,
  Settings,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRouter } from "next/navigation";
import { authFetch, useLocale } from "@/components/providers";
import { compareClientAgentVersions, type AgentReleaseSummary } from "@/lib/agent-version";
import { SemanticStatus } from "./status-label";

interface DevicesSectionProps {
  devices: DeviceRecord[];
  onSelectDevice: (device: DeviceRecord) => void;
  onInspectDevice?: ((device: DeviceRecord) => void) | undefined;
  onOpenPairing: () => void;
}

function formatRelativeTime(iso: string, locale: "ar" | "en"): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return locale === "ar" ? "غير متاح" : "Unavailable";
  const diffMins = Math.max(0, Math.round((Date.now() - timestamp) / 60_000));
  if (diffMins < 1) return locale === "ar" ? "الآن" : "just now";
  if (diffMins < 60) return locale === "ar" ? `منذ ${diffMins} د` : `${diffMins}m ago`;
  const hours = Math.round(diffMins / 60);
  if (hours < 24) return locale === "ar" ? `منذ ${hours} س` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  return locale === "ar" ? `منذ ${days} ي` : `${days}d ago`;
}

export function DevicesSection({
  devices,
  onSelectDevice,
  onInspectDevice,
  onOpenPairing,
}: DevicesSectionProps) {
  const { t, locale, dir } = useLocale();
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | DeviceStatus>("all");
  const [platformFilter, setPlatformFilter] = React.useState<"all" | Platform>("all");
  const [modeFilter, setModeFilter] = React.useState<"all" | DeviceMode>("all");
  const [latestReleaseVersion, setLatestReleaseVersion] = React.useState<string | null>(null);
  const [density, setDensity] = React.useState<"compact" | "normal" | "relaxed">(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("myshell_devices_table_density");
      if (saved === "compact" || saved === "normal" || saved === "relaxed") return saved;
    }
    return "normal";
  });

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("myshell_devices_table_density", density);
    }
  }, [density]);

  React.useEffect(() => {
    let cancelled = false;
    void authFetch("/v1/devices/agent-release", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as AgentReleaseSummary;
        if (!cancelled && data?.latestVersion) {
          setLatestReleaseVersion(data.latestVersion);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((device) => {
      if (statusFilter !== "all" && device.status !== statusFilter) return false;
      if (platformFilter !== "all" && device.platform !== platformFilter) return false;
      if (modeFilter !== "all" && device.policy.mode !== modeFilter) return false;
      if (q) {
        const hay = `${device.name} ${device.hostname} ${device.region} ${device.id} ${device.agentVersion} ${device.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, search, statusFilter, platformFilter, modeFilter]);

  const DisclosureIcon = dir === "rtl" ? ChevronLeft : ChevronRight;

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.filters.searchPlaceholder}
            aria-label={t.filters.searchPlaceholder}
            className="min-h-[44px] ps-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {/* Status filter segmented control */}
          <div role="group" aria-label={t.filters.statusFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
            {(["all", "online", "offline", "revoked"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                aria-pressed={statusFilter === s}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === s
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {s === "all" ? t.filters.all : t.filters[s]}
              </button>
            ))}
          </div>

          {/* Platform filter segmented control */}
          <div role="group" aria-label={t.filters.platformFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
            {(["all", "linux", "darwin", "windows"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPlatformFilter(p)}
                aria-pressed={platformFilter === p}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  platformFilter === p
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {p === "all" ? t.filters.all : t.filters[p]}
              </button>
            ))}
          </div>

          {/* Mode filter segmented control */}
          <div role="group" aria-label={t.filters.modeFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
            {(["all", "read-only", "restricted", "full"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                aria-pressed={modeFilter === m}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  modeFilter === m
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "all"
                  ? t.filters.all
                  : m === "read-only"
                    ? t.filters.readOnly
                    : t.modes[m]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
          {filtered.length} / {devices.length} {t.filters.results}
        </p>
        <div className="flex items-center gap-2">
          {/* Table Density Toggle */}
          <div role="group" aria-label={t.table.density} className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5 text-xs">
            {(["compact", "normal", "relaxed"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDensity(d)}
                aria-pressed={density === d}
                className={`min-h-[32px] px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  density === d
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {d === "compact"
                  ? t.table.densityCompact
                  : d === "normal"
                    ? t.table.densityNormal
                    : t.table.densityRelaxed}
              </button>
            ))}
          </div>

          {(search || statusFilter !== "all" || platformFilter !== "all" || modeFilter !== "all") && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setPlatformFilter("all");
                setModeFilter("all");
              }}
              className="min-h-[36px]"
            >
              {t.actions.clearFilters}
            </Button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
          <Server className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t.empty.devices}</p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setPlatformFilter("all");
                setModeFilter("all");
              }}
              className="min-h-[44px]"
            >
              {t.actions.clearFilters}
            </Button>
            <Button type="button" onClick={onOpenPairing} className="min-h-[44px]">
              {t.actions.pairDevice}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile-first touch list rows (< md) */}
          <div className="divide-y rounded-xl border bg-card md:hidden">
            {filtered.map((device) => (
              <button
                key={device.id}
                type="button"
                onClick={() => onSelectDevice(device)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-start transition-colors hover:bg-muted/40 active:bg-muted min-h-[64px]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-foreground">
                    <Laptop className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-semibold truncate">{device.name}</div>
                    <div className="text-xs text-muted-foreground truncate tabular-nums">
                      {t.filters[device.platform]} · {t.modes[device.policy.mode]} · {device.agentVersion || "—"}
                      {device.region !== "local-host" &&
                      latestReleaseVersion &&
                      compareClientAgentVersions(device.agentVersion, latestReleaseVersion).updateAvailable
                        ? locale === "ar"
                          ? ` (تحديث v${latestReleaseVersion})`
                          : ` (v${latestReleaseVersion} available)`
                        : ""}{" "}
                      · {formatRelativeTime(device.lastHeartbeatAt, locale)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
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
                    showSparkline
                    {...(device.tunnelLatencyMs !== undefined
                      ? { latencyMs: device.tunnelLatencyMs }
                      : {})}
                    {...(device.tunnelLatencyHistory !== undefined
                      ? { latencyHistory: device.tunnelLatencyHistory }
                      : {})}
                    label={
                      device.status === "online" && device.liveTunnelConnected
                        ? t.statusLabels.liveTunnel
                        : t.statusLabels[device.status]
                    }
                  />
                  <DisclosureIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
              </button>
            ))}
          </div>

          {/* High-density desktop table (md+) */}
          <div className="hidden md:block rounded-xl border bg-card overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/35 hover:bg-muted/35">
                  <TableHead className="text-start">{t.table.device}</TableHead>
                  <TableHead className="text-start">{t.table.platform}</TableHead>
                  <TableHead className="text-start">{t.table.mode}</TableHead>
                  <TableHead className="text-start">{t.table.shell}</TableHead>
                  <TableHead className="text-start">{t.table.status}</TableHead>
                  <TableHead className="text-end">{t.table.heartbeat}</TableHead>
                  <TableHead className="text-end">{t.table.action}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((device) => {
                  const rowHeight =
                    density === "compact"
                      ? "h-9 py-1"
                      : density === "relaxed"
                        ? "h-16 py-3"
                        : "h-12 py-2";
                  return (
                    <TableRow
                      key={device.id}
                      onClick={() => router.push(`/devices/${encodeURIComponent(device.id)}`)}
                      className={`${rowHeight} cursor-pointer transition-colors`}
                    >
                    <TableCell>
                      <div className="font-medium text-sm">{device.name}</div>
                      <div dir="ltr" className="text-xs text-muted-foreground font-mono">
                        {device.hostname} · {device.region}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums flex flex-wrap items-center gap-1.5">
                        <span>Agent {device.agentVersion || "—"}</span>
                        {device.region !== "local-host" &&
                          latestReleaseVersion &&
                          compareClientAgentVersions(device.agentVersion, latestReleaseVersion)
                            .updateAvailable && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                                <ArrowUpCircle className="size-3" aria-hidden="true" />
                                <span>
                                  {locale === "ar"
                                    ? `تحديث v${latestReleaseVersion}`
                                    : `v${latestReleaseVersion} available`}
                                </span>
                              </span>
                            </>
                          )}
                        {device.verificationMethod && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{device.verificationMethod}</span>
                          </>
                        )}
                        {device.publicKeyFingerprint && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span dir="ltr" className="font-mono truncate max-w-[180px]" title={device.publicKeyFingerprint}>
                              {device.publicKeyFingerprint}
                            </span>
                          </>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {t.filters[device.platform]}
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      <SemanticStatus
                        tone={device.policy.mode === "read-only" ? "neutral" : "warning"}
                        icon={device.policy.mode === "read-only" ? "lock" : "alert"}
                        label={t.modes[device.policy.mode]}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="size-3.5" aria-hidden="true" />
                        <span>
                          {device.policy.shellEnabled
                            ? t.statusLabels.enabled
                            : t.statusLabels.disabled}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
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
                        showSparkline
                        showLatencyValue
                        {...(device.tunnelLatencyMs !== undefined
                          ? { latencyMs: device.tunnelLatencyMs }
                          : {})}
                        {...(device.tunnelLatencyHistory !== undefined
                          ? { latencyHistory: device.tunnelLatencyHistory }
                          : {})}
                        label={
                          device.status === "online" && device.liveTunnelConnected
                            ? t.statusLabels.liveTunnel
                            : t.statusLabels[device.status]
                        }
                      />
                    </TableCell>
                    <TableCell className="text-end text-xs text-muted-foreground tabular-nums">
                      {formatRelativeTime(device.lastHeartbeatAt, locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            router.push(`/devices/${encodeURIComponent(device.id)}`);
                          }}
                          className="whitespace-nowrap shrink-0"
                        >
                          {t.actions.openDevicePage}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={locale === "ar" ? `طرفية ${device.name}` : `Console for ${device.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            router.push(`/devices/${encodeURIComponent(device.id)}`);
                          }}
                        >
                          <Laptop className="size-4" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={locale === "ar" ? `إعدادات ${device.name}` : `Settings for ${device.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            router.push(`/devices/${encodeURIComponent(device.id)}/settings`);
                          }}
                        >
                          <Settings className="size-4" aria-hidden="true" />
                        </Button>
                        {onInspectDevice && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectDevice(device);
                            }}
                            className="whitespace-nowrap shrink-0"
                          >
                            {locale === "ar" ? "معاينة" : "Inspect"}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            </Table>
          </div>
        </>
      )}
    </section>
  );
}
