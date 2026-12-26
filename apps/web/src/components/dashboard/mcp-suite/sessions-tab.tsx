"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Camera, Clock, Monitor, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatArchiveSize,
  type DesktopRow,
  type SessionRow,
  type TunnelRow,
} from "./types";

interface SessionsTabProps {
  ar: boolean;
  devices: DeviceRecord[];
  sessions: SessionRow[];
  tunnels: TunnelRow[];
  desktops: DesktopRow[];
  onPostJson: (url: string, body: unknown, successMsg: string) => Promise<boolean>;
  onReload: () => Promise<void>;
}

export function SessionsTab({
  ar,
  devices,
  sessions,
  tunnels,
  desktops,
  onPostJson,
  onReload,
}: SessionsTabProps) {
  const [sessionDeviceId, setSessionDeviceId] = React.useState("");
  const [tunnelOpen, setTunnelOpen] = React.useState(false);
  const [desktopOpen, setDesktopOpen] = React.useState(false);

  const [tunnelLocalPort, setTunnelLocalPort] = React.useState("0");
  const [tunnelRemotePort, setTunnelRemotePort] = React.useState("3000");
  const [tunnelTtlMinutes, setTunnelTtlMinutes] = React.useState("15");
  const [probingTunnelId, setProbingTunnelId] = React.useState<string | null>(null);
  const [tunnelProbeResults, setTunnelProbeResults] = React.useState<
    Record<string, { reachable: boolean; latencyMs: number | null; error?: string }>
  >({});
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [desktopUrl, setDesktopUrl] = React.useState("");
  const [capturingDesktopId, setCapturingDesktopId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!sessionDeviceId && devices[0]?.id) {
      setSessionDeviceId(devices[0].id);
    }
  }, [devices, sessionDeviceId]);

  React.useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const formatTunnelTtlRemaining = (expiresAt: string | null) => {
    if (!expiresAt) return ar ? "بدون انتهاء" : "No expiry";
    const diffMs = Date.parse(expiresAt) - nowMs;
    if (!Number.isFinite(diffMs)) return "—";
    if (diffMs <= 0) return ar ? "منتهي" : "Expired";
    const mins = Math.ceil(diffMs / 60_000);
    return ar ? `متبقي ${mins} د` : `${mins}m left`;
  };

  const handleOpenTunnel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionDeviceId) return;
    const localPort = Number(tunnelLocalPort === "" ? "0" : tunnelLocalPort);
    const remotePort = Number(tunnelRemotePort);
    const ttlMinutes = Number(tunnelTtlMinutes);
    const res = await authFetch("/v1/mcp-suite/tunnels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: sessionDeviceId,
        localPort,
        remotePort,
        ttlMinutes,
      }),
    });
    const data = (await res.json()) as {
      tunnel?: TunnelRow;
      targetReachable?: boolean;
      probeLatencyMs?: number | null;
      probeError?: string;
      error?: string;
    };
    if (!res.ok || !data.tunnel) {
      toast.error(data.error ?? (ar ? "تعذر فتح النفق المحلي" : "Could not open loopback tunnel"));
      return;
    }
    setTunnelProbeResults((prev) => ({
      ...prev,
      [data.tunnel!.id]: {
        reachable: Boolean(data.targetReachable),
        latencyMs: data.probeLatencyMs ?? null,
        ...(data.probeError ? { error: data.probeError } : {}),
      },
    }));
    toast.success(
      ar
        ? `تم فتح النفق 127.0.0.1:${data.tunnel.localPort} ← ${data.tunnel.remotePort}`
        : `Loopback tunnel 127.0.0.1:${data.tunnel.localPort} -> ${data.tunnel.remotePort} active`,
    );
    setTunnelOpen(false);
    await onReload();
  };

  const handleProbeTunnel = async (tunnelId: string) => {
    setProbingTunnelId(tunnelId);
    try {
      const res = await authFetch(`/v1/mcp-suite/tunnels/${encodeURIComponent(tunnelId)}/probe`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        reachable?: boolean;
        latencyMs?: number | null;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر فحص النفق" : "Tunnel probe failed"));
        return;
      }
      setTunnelProbeResults((prev) => ({
        ...prev,
        [tunnelId]: {
          reachable: Boolean(data.reachable),
          latencyMs: data.latencyMs ?? null,
          ...(data.error ? { error: data.error } : {}),
        },
      }));
      if (data.reachable) {
        toast.success(
          ar ? `المنفذ المستهدف متاح (${data.latencyMs ?? 0}ms)` : `Target reachable (${data.latencyMs ?? 0}ms)`,
        );
      } else {
        toast.info(data.error ?? (ar ? "المنفذ المستهدف غير مستجيب حالياً" : "Target port unreachable"));
      }
    } finally {
      setProbingTunnelId(null);
    }
  };

  const handleOpenDesktop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionDeviceId) return;
    const ok = await onPostJson(
      "/v1/mcp-suite/desktop",
      { deviceId: sessionDeviceId, ...(desktopUrl.trim() ? { url: desktopUrl.trim() } : {}) },
      ar ? "تم فتح جلسة سطح المكتب" : "Desktop session opened",
    );
    if (ok) {
      setDesktopUrl("");
      setDesktopOpen(false);
    }
  };

  const handleCaptureDesktop = async (session: DesktopRow) => {
    setCapturingDesktopId(session.id);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/desktop/${encodeURIComponent(session.id)}/screenshot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(desktopUrl.trim() && !session.url ? { url: desktopUrl.trim() } : {}),
        },
      );
      const data = (await res.json()) as {
        captured?: boolean;
        captureStatus?: string;
        error?: string;
      };
      if (!res.ok) {
        toast.error(
          data.error ?? (ar ? "أدخل رابطاً صالحاً للجلسة لالتقاط لقطة" : "Provide a URL on this session to capture"),
        );
        return;
      }
      if (data.captured) {
        toast.success(ar ? "تم التقاط لقطة شاشة حية عبر الوكيل" : "Live screenshot captured via agent");
      } else {
        toast.info(data.captureStatus ?? (ar ? "الوكيل غير متصل أو بدون لقطة" : "Agent unavailable"));
      }
      await onReload();
    } finally {
      setCapturingDesktopId(null);
    }
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{ar ? "الجلسات النشطة" : "Sessions"}</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={!sessionDeviceId}
              onClick={() =>
                void onPostJson(
                  "/v1/mcp-suite/sessions",
                  { deviceId: sessionDeviceId, kind: "persistent" },
                  ar ? "تم فتح الجلسة" : "Session opened",
                )
              }
            >
              <Plus className="size-3.5" />
              {ar ? "فتح" : "Open"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium truncate text-foreground">{s.label}</div>
                  <div className="text-muted-foreground">
                    {s.kind} · {s.status}
                  </div>
                </div>
                {s.status === "open" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      void onPostJson(
                        `/v1/mcp-suite/sessions/${encodeURIComponent(s.id)}/close`,
                        {},
                        ar ? "تم إغلاق الجلسة" : "Session closed",
                      )
                    }
                    aria-label={`Close session ${s.label}`}
                  >
                    <X className="size-3.5" />
                  </Button>
                )}
              </li>
            ))}
            {sessions.length === 0 && (
              <li className="py-3 text-xs text-muted-foreground">{ar ? "لا توجد جلسات." : "No sessions."}</li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                {ar ? "الأنفاق المؤقتة (Loopback)" : "Ephemeral Loopback Tunnels"}
              </h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {ar
                  ? "ربط 127.0.0.1 فقط مع إغلاق تلقائي عند انتهاء المهلة."
                  : "127.0.0.1 loopback-only forwarding with TTL expiry."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={devices.length === 0}
              onClick={() => setTunnelOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "فتح نفق" : "Open Tunnel"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {tunnels.map((t) => {
              const probe = tunnelProbeResults[t.id];
              return (
                <li key={t.id} className="space-y-1 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 font-mono">
                      <bdi dir="ltr">127.0.0.1:{t.localPort} → {t.remotePort}</bdi>
                      <div className="text-[11px] font-sans text-muted-foreground">
                        {t.deviceName} · <span className="font-medium">{t.status}</span>
                        {t.status === "active" && (
                          <span className="ms-1.5 inline-flex items-center gap-0.5 font-mono tabular-nums">
                            <Clock className="size-2.5" />
                            {formatTunnelTtlRemaining(t.expiresAt)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {t.status === "active" && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="whitespace-nowrap"
                            disabled={probingTunnelId === t.id}
                            onClick={() => void handleProbeTunnel(t.id)}
                            aria-label={`Probe tunnel ${t.localPort}`}
                          >
                            {probingTunnelId === t.id ? "…" : ar ? "فحص" : "Probe"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() =>
                              void onPostJson(
                                `/v1/mcp-suite/tunnels/${encodeURIComponent(t.id)}/close`,
                                {},
                                ar ? "تم إغلاق النفق" : "Tunnel closed",
                              )
                            }
                            aria-label={`Close tunnel ${t.localPort}`}
                          >
                            <X className="size-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
                    <span>{t.activeConnections} conn</span>
                    <span>·</span>
                    <span>{formatArchiveSize(t.bytesForwarded)} forwarded</span>
                    {probe && (
                      <>
                        <span>·</span>
                        <span
                          className={
                            probe.reachable
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          }
                        >
                          {probe.reachable ? `target up (${probe.latencyMs ?? 0}ms)` : probe.error ?? "target unreachable"}
                        </span>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
            {tunnels.length === 0 && (
              <li className="py-3 text-xs text-muted-foreground">{ar ? "لا توجد أنفاق." : "No tunnels."}</li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{ar ? "سطح المكتب عن بُعد" : "Remote Desktop"}</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={devices.length === 0}
              onClick={() => setDesktopOpen(true)}
            >
              <Monitor className="size-3.5" />
              {ar ? "فتح جلسة" : "Open Desktop"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {desktops.map((d) => (
              <li key={d.id} className="space-y-1.5 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate text-foreground">{d.label}</div>
                    {d.url && (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        <bdi dir="ltr">{d.url}</bdi>
                      </div>
                    )}
                    <div className="text-muted-foreground font-mono tabular-nums">
                      <bdi dir="ltr">{d.width}×{d.height}</bdi> · {d.status}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {d.status !== "closed" && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          disabled={capturingDesktopId === d.id}
                          onClick={() => void handleCaptureDesktop(d)}
                          aria-label="Capture screenshot"
                        >
                          <Camera className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() =>
                            void onPostJson(
                              `/v1/mcp-suite/desktop/${encodeURIComponent(d.id)}/close`,
                              {},
                              ar ? "تم إغلاق الجلسة" : "Desktop session closed",
                            )
                          }
                          aria-label="Close desktop session"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {d.lastScreenshotBase64 && (
                  <img
                    src={`data:image/png;base64,${d.lastScreenshotBase64}`}
                    alt={d.label}
                    className="w-full rounded border border-border object-cover"
                  />
                )}
              </li>
            ))}
            {desktops.length === 0 && (
              <li className="py-3 text-xs text-muted-foreground">
                {ar ? "لا توجد جلسات سطح مكتب." : "No desktop sessions."}
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Open Tunnel Dialog */}
      <Dialog open={tunnelOpen} onOpenChange={setTunnelOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "فتح نفق loopback مؤقت" : "Open Ephemeral Loopback Tunnel"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "أنشئ إعادة توجيه محلي 127.0.0.1 مع إغلاق تلقائي بانتهاء المهلة."
                : "Forward a local 127.0.0.1 port to a device service port with automatic TTL expiry."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleOpenTunnel(e)} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="tun-device" className="block text-xs font-medium">
                {ar ? "الجهاز المستهدف" : "Target device"}
              </label>
              <select
                id="tun-device"
                value={sessionDeviceId}
                onChange={(e) => setSessionDeviceId(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label htmlFor="tun-local" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "المنفذ المحلي" : "Local (0=auto)"}
                </label>
                <input
                  id="tun-local"
                  type="number"
                  min={0}
                  max={65535}
                  dir="ltr"
                  value={tunnelLocalPort}
                  onChange={(e) => setTunnelLocalPort(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="tun-remote" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "منفذ الجهاز" : "Remote Port"}
                </label>
                <input
                  id="tun-remote"
                  type="number"
                  min={1024}
                  max={65535}
                  dir="ltr"
                  value={tunnelRemotePort}
                  onChange={(e) => setTunnelRemotePort(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="tun-ttl" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "المدة (TTL)" : "TTL"}
                </label>
                <select
                  id="tun-ttl"
                  value={tunnelTtlMinutes}
                  onChange={(e) => setTunnelTtlMinutes(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-1.5 text-xs"
                >
                  <option value="5">5m</option>
                  <option value="15">15m</option>
                  <option value="60">60m</option>
                  <option value="240">240m</option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setTunnelOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" disabled={!sessionDeviceId}>
                <Plus className="size-3.5" />
                {ar ? "فتح النفق" : "Open Tunnel"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Open Remote Desktop Dialog */}
      <Dialog open={desktopOpen} onOpenChange={setDesktopOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "فتح جلسة سطح مكتب عن بُعد" : "Open Remote Desktop Session"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "اختر الجهاز ورابط الواجهة الاختياري لالتقاط لقطات الشاشة."
                : "Select target device and optional local web URL for live screenshot capture."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleOpenDesktop(e)} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="dsk-device" className="block text-xs font-medium">
                {ar ? "الجهاز" : "Device"}
              </label>
              <select
                id="dsk-device"
                value={sessionDeviceId}
                onChange={(e) => setSessionDeviceId(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="dsk-url" className="block text-xs font-medium">
                {ar ? "رابط واجهة الويب (اختياري)" : "Target URL for live capture (optional)"}
              </label>
              <input
                id="dsk-url"
                type="url"
                dir="ltr"
                value={desktopUrl}
                onChange={(e) => setDesktopUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setDesktopOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" disabled={!sessionDeviceId}>
                <Monitor className="size-3.5" />
                {ar ? "فتح الجلسة" : "Open Session"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
