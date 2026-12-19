"use client";

import * as React from "react";
import type { AuditEventRecord, DeviceMode, DeviceRecord, OperationRisk } from "@myshell/contracts";
import {
  Activity,
  CalendarDays,
  Clock3,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Globe,
  HardDrive,
  KeyRound,
  MemoryStick,
  Network,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Radio,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { authFetch, useLocale } from "@/components/providers";
import { DeviceConsole } from "./device-console";
import { SemanticStatus } from "./status-label";

interface DeviceDetailSectionProps {
  device: DeviceRecord | null;
  onUpdated: () => Promise<void>;
}

const RISK_OPTIONS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

export function DeviceDetailSection({ device, onUpdated }: DeviceDetailSectionProps) {
  const { t, dir, locale } = useLocale();
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<"console" | "policy">("console");
  const [auditEvents, setAuditEvents] = React.useState<AuditEventRecord[]>([]);
  const [auditLoading, setAuditLoading] = React.useState(false);
  const [auditError, setAuditError] = React.useState(false);
  const [auditRisk, setAuditRisk] = React.useState<"all" | OperationRisk>("all");
  const [auditDecision, setAuditDecision] = React.useState<"all" | "permitted" | "denied">("all");

  const [mode, setMode] = React.useState<DeviceMode>("read-only");
  const [shellEnabled, setShellEnabled] = React.useState(false);
  const [allowedPathsText, setAllowedPathsText] = React.useState("");
  const [blockedCommandsText, setBlockedCommandsText] = React.useState("");
  const [requireApprovalFor, setRequireApprovalFor] = React.useState<OperationRisk[]>([
    "write",
    "destructive",
    "privileged",
  ]);
  const [saving, setSaving] = React.useState(false);
  const [actionError, setActionError] = React.useState("");
  const [retryAction, setRetryAction] = React.useState<(() => void) | null>(null);

  const [simRisk, setSimRisk] = React.useState<OperationRisk>("write");
  const [simCommand, setSimCommand] = React.useState("");
  const [simPath, setSimPath] = React.useState("");
  const [simApproval, setSimApproval] = React.useState(false);
  const [simResult, setSimResult] = React.useState<{ allowed: boolean; reason: string } | null>(null);
  const [evaluating, setEvaluating] = React.useState(false);

  const [heartbeating, setHeartbeating] = React.useState(false);
  const [collectingMetrics, setCollectingMetrics] = React.useState(false);
  const [rotatingToken, setRotatingToken] = React.useState(false);
  const [rotatedToken, setRotatedToken] = React.useState<string | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const lastDeviceIdRef = React.useRef<string | null>(null);
  const lastPolicySigRef = React.useRef<string>("");

  React.useEffect(() => {
    if (!device) {
      setAuditEvents([]);
      return;
    }
    let active = true;
    setAuditLoading(true);
    setAuditError(false);
    authFetch(`/v1/audit-events?deviceId=${encodeURIComponent(device.id)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Audit request failed");
        const data = (await response.json()) as { auditEvents?: AuditEventRecord[] };
        if (active) setAuditEvents(Array.isArray(data.auditEvents) ? data.auditEvents : []);
      })
      .catch(() => {
        if (active) {
          setAuditEvents([]);
          setAuditError(true);
        }
      })
      .finally(() => {
        if (active) setAuditLoading(false);
      });
    return () => { active = false; };
  }, [device?.id]);

  React.useEffect(() => {
    if (!device) {
      lastDeviceIdRef.current = null;
      lastPolicySigRef.current = "";
      return;
    }
    const isNew = lastDeviceIdRef.current !== device.id;
    const nextSig = JSON.stringify(device.policy);
    const changed = lastPolicySigRef.current !== nextSig;
    lastDeviceIdRef.current = device.id;
    if (isNew || changed) {
      lastPolicySigRef.current = nextSig;
      setMode(device.policy.mode);
      setShellEnabled(device.policy.shellEnabled);
      setAllowedPathsText(device.policy.allowedPaths.join("\n"));
      setBlockedCommandsText(device.policy.blockedCommands.join(", "));
      setRequireApprovalFor(device.policy.requireApprovalFor);
    }
    if (isNew) {
      setActionError("");
      setRetryAction(null);
      setSimPath(device.policy.allowedPaths[0] ? `${device.policy.allowedPaths[0]}/status.log` : "");
      setSimCommand("");
      setSimResult(null);
      setRotatedToken(null);
      setConfirmingRevoke(false);
    }
  }, [device]);

  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;

  if (!device) {
    return (
      <div role="alert" className="rounded-xl border bg-card p-8 text-center space-y-4">
        <p className="text-sm text-muted-foreground">{t.deviceDetail.notFound}</p>
        <Button type="button" variant="outline" onClick={() => router.push("/devices")} className="min-h-[42px]">
          <BackIcon className="size-4" aria-hidden="true" />
          <span>{t.actions.backToDevices}</span>
        </Button>
      </div>
    );
  }

  const isRevoked = device.status === "revoked";
  const heartbeatTimestamp = Date.parse(device.lastHeartbeatAt);
  const heartbeatAgeMs = Number.isFinite(heartbeatTimestamp) ? Math.max(0, Date.now() - heartbeatTimestamp) : null;
  const heartbeatFresh = heartbeatAgeMs !== null && heartbeatAgeMs <= 90_000;
  const heartbeatAgeLabel = heartbeatAgeMs === null
    ? (locale === "ar" ? "لا توجد بيانات نبض صالحة" : "No valid heartbeat data")
    : heartbeatAgeMs < 60_000
      ? (locale === "ar" ? `منذ ${Math.max(1, Math.floor(heartbeatAgeMs / 1000))} ثانية` : `${Math.max(1, Math.floor(heartbeatAgeMs / 1000))} seconds ago`)
      : (locale === "ar" ? `منذ ${Math.floor(heartbeatAgeMs / 60_000)} دقيقة` : `${Math.floor(heartbeatAgeMs / 60_000)} minutes ago`);
  const connectionHealthy = device.status === "online" && heartbeatFresh && Boolean(device.liveTunnelConnected);
  const connectionDiagnosis = isRevoked
    ? (locale === "ar" ? "اعتماد هذا الجهاز ملغى. أعد إقرانه بعد التأكد من ملكيته." : "This device is revoked. Re-pair it after verifying ownership.")
    : device.status !== "online" || !heartbeatFresh
      ? (locale === "ar" ? "لم تصل نبضة حديثة خلال مهلة 90 ثانية. تحقق من تشغيل خدمة الوكيل واتصال الجهاز الصادر بالخادم." : "No recent heartbeat was received within the 90-second window. Check that the agent service is running and the device can reach the server outbound.")
      : !device.liveTunnelConnected
        ? (locale === "ar" ? "النبضات تصل، لكن النفق الحي غير متصل. تحقق من اتصال WebSocket الصادر و TLS وإعدادات الشبكة." : "Heartbeats are arriving, but the live tunnel is disconnected. Check outbound WebSocket, TLS, and network configuration.")
        : (locale === "ar" ? "النبضات والنفق الحي يعملان بصورة طبيعية." : "Heartbeats and the live tunnel are healthy.");
  const reasonText = (reason: string) => (t.reasons as Record<string, string>)[reason] ?? reason;

  const toggleRiskApproval = (risk: OperationRisk) => {
    setRequireApprovalFor((prev) =>
      prev.includes(risk) ? prev.filter((r) => r !== risk) : [...prev, risk],
    );
  };

  const handleSavePolicy = async () => {
    setActionError("");
    setRetryAction(() => () => { void handleSavePolicy(); });
    setSaving(true);
    try {
      const res = await authFetch(`/v1/policies/${encodeURIComponent(device.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          shellEnabled: mode === "read-only" ? false : shellEnabled,
          allowedPaths: allowedPathsText.split("\n").map((s) => s.trim()).filter(Boolean),
          blockedCommands: blockedCommandsText.split(",").map((s) => s.trim()).filter(Boolean),
          requireApprovalFor,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      setActionError("");
      setRetryAction(null);
      toast.success(t.actions.savePolicy);
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluate = async () => {
    setActionError("");
    setRetryAction(() => () => { void handleEvaluate(); });
    setEvaluating(true);
    try {
      const res = await authFetch(`/v1/policies/${encodeURIComponent(device.id)}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          risk: simRisk,
          command: simCommand.trim() || undefined,
          path: simPath.trim() || undefined,
          approvalGranted: simApproval,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { decision: { allowed: boolean; reason: string } };
      setSimResult(data.decision);
      await onUpdated();
      setActionError("");
      setRetryAction(null);
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setEvaluating(false);
    }
  };

  const handleHeartbeat = async () => {
    setActionError("");
    setRetryAction(() => () => { void handleHeartbeat(); });
    setHeartbeating(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/heartbeat`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      setActionError("");
      setRetryAction(null);
      toast.success(t.actions.sendHeartbeat);
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setHeartbeating(false);
    }
  };

  const handleRotateToken = async () => {
    setActionError("");
    setRetryAction(null);
    setRotatingToken(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/rotate-token`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { agentToken?: string };
      if (data.agentToken) setRotatedToken(data.agentToken);
      await onUpdated();
      setActionError("");
      toast.success(t.actions.rotateAgentToken);
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setRotatingToken(false);
    }
  };

  const handleRevoke = async () => {
    setActionError("");
    setRetryAction(null);
    setRevoking(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/revoke`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      setConfirmingRevoke(false);
      setActionError("");
      toast.success(t.actions.revokeDevice);
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setRevoking(false);
    }
  };

  const handleDelete = async () => {
    setActionError("");
    setRetryAction(null);
    setDeleting(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      setActionError("");
      toast.success(t.actions.deleteDevice);
      router.push("/devices");
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setDeleting(false);
    }
  };

  const runtimeShortcuts = [
    { href: `/docker?deviceId=${encodeURIComponent(device.id)}`, label: t.nav.docker, icon: Boxes },
    { href: `/processes?deviceId=${encodeURIComponent(device.id)}`, label: t.nav.processes, icon: Activity },
    { href: `/nginx?deviceId=${encodeURIComponent(device.id)}`, label: t.nav.nginx, icon: Globe },
    { href: `/systemctl?deviceId=${encodeURIComponent(device.id)}`, label: t.nav.systemctl, icon: Cpu },
    { href: `/services`, label: t.nav.services, icon: Network },
    { href: `/env`, label: t.nav.env, icon: SlidersHorizontal },
  ];

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => router.push("/devices")} className="min-h-[38px]">
          <BackIcon className="size-4" aria-hidden="true" />
          <span>{t.actions.backToDevices}</span>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          {!isRevoked ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={heartbeating} onClick={() => void handleHeartbeat()} className="min-h-[38px]">
                <Activity className="size-4" aria-hidden="true" />
                <span>{t.actions.sendHeartbeat}</span>
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={rotatingToken} onClick={() => void handleRotateToken()} className="min-h-[38px]">
                <KeyRound className="size-4" aria-hidden="true" />
                <span>{t.actions.rotateAgentToken}</span>
              </Button>
              {!confirmingRevoke ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setConfirmingRevoke(true)} className="min-h-[38px] text-destructive hover:text-destructive">
                  <Trash2 className="size-4" aria-hidden="true" />
                  <span>{t.actions.revokeDevice}</span>
                </Button>
              ) : (
                <>
                  <Button type="button" variant="destructive" size="sm" disabled={revoking} onClick={() => void handleRevoke()} className="min-h-[38px]">
                    {t.actions.confirmRevoke}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setConfirmingRevoke(false)} className="min-h-[38px]">
                    {t.actions.cancel}
                  </Button>
                </>
              )}
            </>
          ) : (
            <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={() => void handleDelete()} className="min-h-[38px]">
              <Trash2 className="size-4" aria-hidden="true" />
              <span>{t.actions.deleteDevice}</span>
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 break-words">{actionError}</p>
          {retryAction && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || evaluating || heartbeating || rotatingToken || revoking || deleting}
              onClick={retryAction}
              className="min-h-[40px] shrink-0"
            >
              {t.actions.retry}
            </Button>
          )}
        </div>
      )}

      {rotatedToken && (
        <div role="status" aria-live="polite" className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2 dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            {t.deviceDetail.rotatedTokenBanner}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code dir="ltr" className="font-mono text-xs break-all">{rotatedToken}</code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(rotatedToken).catch(() => {});
                setCopiedToken(true);
                setTimeout(() => setCopiedToken(false), 1800);
              }}
              className="min-h-[36px]"
            >
              {copiedToken ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{copiedToken ? t.actions.copied : t.actions.copyCode}</span>
            </Button>
          </div>
        </div>
      )}

      <Card className="gap-3 py-4 shadow-none">
        <CardContent className="flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0 space-y-1">
            <h2 className="truncate text-lg font-semibold">{device.name}</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{t.filters[device.platform]}</span>
              <span>{device.region}</span>
              <span dir="ltr" className="font-mono">{device.hostname}</span>
            </div>
            <code dir="ltr" className="block break-all text-[11px] text-muted-foreground">{device.id}</code>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[40px] shrink-0"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(device.id);
                toast.success(t.actions.copied);
              } catch {
                toast.error(locale === "ar" ? "تعذر نسخ معرّف الجهاز" : "Could not copy device ID");
              }
            }}
          >
            <Copy className="size-4" aria-hidden="true" />
            <span>{t.actions.copyCode}</span>
          </Button>
        </CardContent>
      </Card>

      {/* Telemetry Summary Strip */}
      <div aria-label={t.sections.deviceDetailTitle} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="gap-1 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <span className="text-xs text-muted-foreground">{t.table.status}</span>
          </CardHeader>
          <CardContent className="px-4">
            <SemanticStatus
              tone={device.status === "online" ? "success" : device.status === "revoked" ? "danger" : "neutral"}
              icon={device.status === "online" ? "check" : device.status === "revoked" ? "denied" : "offline"}
              liveDot={device.status === "online" && Boolean(device.liveTunnelConnected)}
              label={
                device.status === "online" && device.liveTunnelConnected
                  ? t.statusLabels.liveTunnel
                  : t.statusLabels[device.status]
              }
            />
          </CardContent>
        </Card>

        <Card className="gap-1 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <span className="text-xs text-muted-foreground">{t.deviceDetail.hostnameLabel}</span>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-sm font-semibold font-mono truncate">{device.hostname}</div>
          </CardContent>
        </Card>

        <Card className="gap-1 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <span className="text-xs text-muted-foreground">{t.deviceDetail.policyModeLabel}</span>
          </CardHeader>
          <CardContent className="px-4">
            <div className="text-sm font-semibold">{t.modes[device.policy.mode]}</div>
          </CardContent>
        </Card>

        <Card className="gap-1 py-4 shadow-none">
          <CardHeader className="px-4 pb-0">
            <span className="text-xs text-muted-foreground">{t.deviceDetail.agentVersionLabel}</span>
          </CardHeader>
          <CardContent className="px-4">
            <div dir="ltr" className="text-sm font-semibold font-mono tabular-nums">
              v{device.agentVersion} · {device.region}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live Host CPU / RAM / Disk Metrics */}
      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="flex flex-row items-center justify-between gap-2 px-5 pb-0">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="size-4 text-primary" aria-hidden="true" />
              {locale === "ar" ? "موارد المضيف الحية (CPU / RAM / Disk)" : "Live Host Resources (CPU / RAM / Disk)"}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {device.metrics
                ? (locale === "ar"
                    ? `آخر قراءة فعلية: ${new Date(device.metrics.collectedAt).toLocaleString("ar")}`
                    : `Last collected: ${new Date(device.metrics.collectedAt).toLocaleString("en")}`)
                : (locale === "ar"
                    ? "بانتظار نبضة من وكيل الجهاز تحمل قياسات الموارد."
                    : "Awaiting a live agent heartbeat carrying host telemetry.")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={collectingMetrics || isRevoked}
            className="min-h-[36px] shrink-0"
            onClick={async () => {
              setCollectingMetrics(true);
              try {
                const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/metrics/collect`, {
                  method: "POST",
                });
                const payload = (await res.json()) as { ok?: boolean; error?: string };
                if (!res.ok || !payload.ok) {
                  toast.info(
                    payload.error === "device-agent-offline"
                      ? (locale === "ar" ? "وكيل الجهاز غير متصل حالياً عبر النفق الحي." : "Live agent tunnel is currently offline.")
                      : (locale === "ar" ? "تعذر جمع القياسات." : "Unable to collect host metrics."),
                  );
                  return;
                }
                toast.success(locale === "ar" ? "تم تحديث قياسات المضيف." : "Host metrics updated.");
                await onUpdated();
              } catch {
                toast.error(locale === "ar" ? "تعذر الاتصال بالخادم." : "Unable to reach server.");
              } finally {
                setCollectingMetrics(false);
              }
            }}
          >
            <RefreshCw className={`size-3.5 ${collectingMetrics ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{locale === "ar" ? "جمع الآن" : "Collect Now"}</span>
          </Button>
        </CardHeader>
        <CardContent className="px-5">
          {device.metrics ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Cpu className="size-3.5" aria-hidden="true" /> CPU
                  </span>
                  <span dir="ltr" className="font-mono font-medium tabular-nums">
                    {device.metrics.cpuPercent}%{device.metrics.cpuCores ? ` (${device.metrics.cpuCores}c)` : ""}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className={`h-full rounded-full ${device.metrics.cpuPercent >= 90 ? "bg-destructive" : device.metrics.cpuPercent >= 75 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${Math.min(100, Math.max(0, device.metrics.cpuPercent))}%` }} />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <MemoryStick className="size-3.5" aria-hidden="true" /> RAM
                  </span>
                  <span dir="ltr" className="font-mono font-medium tabular-nums">
                    {device.metrics.memoryPercent}% · {(device.metrics.memoryUsedMb / 1024).toFixed(1)}/{(device.metrics.memoryTotalMb / 1024).toFixed(1)} GB
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className={`h-full rounded-full ${device.metrics.memoryPercent >= 90 ? "bg-destructive" : device.metrics.memoryPercent >= 75 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${Math.min(100, Math.max(0, device.metrics.memoryPercent))}%` }} />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <HardDrive className="size-3.5" aria-hidden="true" /> Disk (/)
                  </span>
                  <span dir="ltr" className="font-mono font-medium tabular-nums">
                    {device.metrics.diskPercent !== undefined
                      ? `${device.metrics.diskPercent}%${device.metrics.diskUsedGb !== undefined && device.metrics.diskTotalGb !== undefined ? ` · ${device.metrics.diskUsedGb}/${device.metrics.diskTotalGb} GB` : ""}`
                      : "—"}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  {device.metrics.diskPercent !== undefined && (
                    <div className={`h-full rounded-full ${device.metrics.diskPercent >= 90 ? "bg-destructive" : device.metrics.diskPercent >= 75 ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${Math.min(100, Math.max(0, device.metrics.diskPercent))}%` }} />
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
              {locale === "ar"
                ? "لا توجد قياسات CPU أو RAM أو قرص محفوظة بعد. عند اتصال الوكيل ستُحدّث تلقائياً مع كل نبضة."
                : "No host CPU, RAM, or disk readings recorded yet. Once connected, the agent sends them automatically on every heartbeat."}
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="gap-4 py-4 shadow-none">
        <CardHeader className="px-5 pb-0">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-primary" aria-hidden="true" />{t.deviceDetail.activityTitle}</CardTitle>
          <p className="text-xs text-muted-foreground">{t.deviceDetail.activityDescription}</p>
        </CardHeader>
        <CardContent className="space-y-4 px-5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="device-audit-risk" className="text-xs">{t.filters.riskFilterLabel}</Label>
              <Select value={auditRisk} onValueChange={(value) => setAuditRisk(value as typeof auditRisk)}><SelectTrigger id="device-audit-risk" className="min-h-[40px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t.filters.all}</SelectItem>{RISK_OPTIONS.map((risk) => <SelectItem key={risk} value={risk}>{t.risks[risk]}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1"><Label htmlFor="device-audit-decision" className="text-xs">{t.filters.decisionFilterLabel}</Label>
              <Select value={auditDecision} onValueChange={(value) => setAuditDecision(value as typeof auditDecision)}><SelectTrigger id="device-audit-decision" className="min-h-[40px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t.filters.all}</SelectItem><SelectItem value="permitted">{t.statusLabels.permitted}</SelectItem><SelectItem value="denied">{t.statusLabels.denied}</SelectItem></SelectContent></Select>
            </div>
          </div>
          {auditLoading ? <p role="status" className="py-5 text-center text-sm text-muted-foreground">{t.deviceDetail.activityLoading}</p> : auditError ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-muted-foreground">{t.deviceDetail.activityError}</div> : auditEvents.filter((event) => (auditRisk === "all" || event.risk === auditRisk) && (auditDecision === "all" || event.decision === auditDecision)).length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">{t.deviceDetail.activityEmpty}</p> : (
            <ol className="space-y-3">{auditEvents.filter((event) => (auditRisk === "all" || event.risk === auditRisk) && (auditDecision === "all" || event.decision === auditDecision)).map((event) => (
              <li key={event.id} className="rounded-lg border p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{event.action}</span><span className={"rounded-full px-2 py-0.5 text-[10px] font-semibold " + (event.decision === "permitted" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-destructive/10 text-destructive")}>{t.statusLabels[event.decision]}</span></div><p className="text-xs text-muted-foreground">{event.toolGroup} · {t.risks[event.risk]} · {event.actor}</p></div>
                  <time className="shrink-0 text-[11px] text-muted-foreground" dateTime={event.timestamp}>{Number.isFinite(Date.parse(event.timestamp)) ? new Date(event.timestamp).toLocaleString(locale === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : event.timestamp}</time>
                </div>
                <details className="mt-3 border-t pt-2 text-xs"><summary className="min-h-[32px] cursor-pointer py-1 font-medium">{t.deviceDetail.activityDetails}</summary><dl className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
                  <div><dt className="text-muted-foreground">{t.table.reason}</dt><dd className="mt-0.5 break-words">{(t.reasons as Record<string, string>)[event.reason] ?? event.reason}</dd></div>
                  <div><dt className="text-muted-foreground">{t.deviceDetail.activityLifecycle}</dt><dd className="mt-0.5">{event.lifecycleState}</dd></div>
                  {event.command && <div className="sm:col-span-2"><dt className="text-muted-foreground">{t.deviceDetail.activityCommand}</dt><dd dir="ltr" className="mt-0.5 break-all rounded bg-muted p-2 font-mono">{event.command}</dd></div>}
                  {event.path && <div className="sm:col-span-2"><dt className="text-muted-foreground">{t.deviceDetail.activityPath}</dt><dd dir="ltr" className="mt-0.5 break-all rounded bg-muted p-2 font-mono">{event.path}</dd></div>}
                </dl></details>
              </li>
            ))}</ol>
          )}
        </CardContent>
      </Card>

      {/* Quick Runtime Shortcuts */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label={locale === "ar" ? "معلومات الاتصال والتشغيل" : "Connection and runtime details"}>
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><span className="flex items-center gap-2 text-xs text-muted-foreground"><Radio className="size-3.5" aria-hidden="true" />{locale === "ar" ? "النفق الحي" : "Live tunnel"}</span></CardHeader>
          <CardContent className="px-4"><SemanticStatus tone={device.liveTunnelConnected ? "success" : "neutral"} icon={device.liveTunnelConnected ? "check" : "offline"} label={device.liveTunnelConnected ? (locale === "ar" ? "متصل" : "Connected") : (locale === "ar" ? "غير متصل" : "Disconnected")} /></CardContent>
        </Card>
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><span className="flex items-center gap-2 text-xs text-muted-foreground"><Users className="size-3.5" aria-hidden="true" />{locale === "ar" ? "الجلسات النشطة" : "Active sessions"}</span></CardHeader>
          <CardContent className="px-4"><div className="text-sm font-semibold tabular-nums">{device.activeSessionsCount}</div></CardContent>
        </Card>
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><span className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="size-3.5" aria-hidden="true" />{locale === "ar" ? "آخر نبضة" : "Last heartbeat"}</span></CardHeader>
          <CardContent className="px-4"><div className="text-xs font-semibold">{Number.isFinite(Date.parse(device.lastHeartbeatAt)) ? new Date(device.lastHeartbeatAt).toLocaleString(locale === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : (locale === "ar" ? "غير متاح" : "Unavailable")}</div></CardContent>
        </Card>
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-4 pb-0"><span className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="size-3.5" aria-hidden="true" />{locale === "ar" ? "تاريخ التسجيل" : "Enrolled"}</span></CardHeader>
          <CardContent className="px-4"><div className="text-xs font-semibold">{Number.isFinite(Date.parse(device.enrolledAt)) ? new Date(device.enrolledAt).toLocaleDateString(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }) : (locale === "ar" ? "غير متاح" : "Unavailable")}</div></CardContent>
        </Card>
      </div>

      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">{locale === "ar" ? "تشخيص الاتصال" : "Connection diagnostics"}</CardTitle>
            <SemanticStatus
              tone={connectionHealthy ? "success" : isRevoked ? "danger" : "warning"}
              icon={connectionHealthy ? "check" : "alert"}
              label={connectionHealthy ? (locale === "ar" ? "سليم" : "Healthy") : isRevoked ? (locale === "ar" ? "ملغى" : "Revoked") : (locale === "ar" ? "يتطلب الانتباه" : "Needs attention")}
            />
          </div>
        </CardHeader>
        <CardContent className="px-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{locale === "ar" ? "عمر آخر نبضة" : "Last heartbeat age"}</span>
            <span className="font-semibold tabular-nums">{heartbeatAgeLabel}</span>
          </div>
          <p className="text-sm text-muted-foreground leading-6" role="status" aria-live="polite">{connectionDiagnosis}</p>
          {!isRevoked && !connectionHealthy && (
            <p className="text-xs text-muted-foreground">
              {locale === "ar" ? "المهلة المعتمدة للخادم: 90 ثانية. بعد الإصلاح، حدّث بيانات الجهاز للتحقق من عودة الاتصال." : "Server heartbeat timeout: 90 seconds. After repairing the agent or network, refresh device data to confirm recovery."}
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="px-5 pb-0">
          <CardTitle className="text-sm font-semibold">{t.deviceDetail.quickRuntimesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="px-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {runtimeShortcuts.map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.href}
                  type="button"
                  variant="outline"
                  onClick={() => router.push(item.href)}
                  className="h-auto min-h-[44px] justify-start gap-2 px-3 py-2.5"
                >
                  <Icon className="size-4 text-primary shrink-0" aria-hidden="true" />
                  <span className="text-xs font-medium truncate">{item.label}</span>
                </Button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Console + Policy Workspace */}
      <Card className="gap-4 py-5 shadow-none">
        <CardContent className="px-5 space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 max-w-md">
            <button
              type="button"
              onClick={() => setActiveTab("console")}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === "console" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.console.tabConsole}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("policy")}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === "policy" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.console.tabPolicy}
            </button>
          </div>

          {activeTab === "console" ? (
            <DeviceConsole
              device={device}
              onUpdated={onUpdated}
              onSwitchToPolicy={() => setActiveTab("policy")}
            />
          ) : (
            <div className="space-y-5 max-w-2xl">
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold">{t.inspector.title}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">{t.inspector.subtitle}</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="detail-policy-mode" className="text-xs font-medium">
                      {t.inspector.modeLabel}
                    </Label>
                    <Select
                      value={mode}
                      disabled={isRevoked}
                      onValueChange={(val) => {
                        const nextMode = val as DeviceMode;
                        setMode(nextMode);
                        if (nextMode === "read-only") setShellEnabled(false);
                      }}
                    >
                      <SelectTrigger id="detail-policy-mode" className="min-h-[42px] w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="read-only">{t.modes["read-only"]}</SelectItem>
                        <SelectItem value="restricted">{t.modes.restricted}</SelectItem>
                        <SelectItem value="full">{t.modes.full}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 min-h-[42px]">
                    <div className="space-y-0.5">
                      <Label htmlFor="detail-shell-switch" className="text-xs font-medium cursor-pointer">
                        {t.inspector.shellLabel}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">{t.inspector.shellHint}</p>
                    </div>
                    <Switch
                      id="detail-shell-switch"
                      checked={mode === "read-only" ? false : shellEnabled}
                      disabled={isRevoked || mode === "read-only"}
                      onCheckedChange={setShellEnabled}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="detail-allowed-paths" className="text-xs font-medium">
                    {t.inspector.allowedPathsLabel}
                  </Label>
                  <textarea
                    id="detail-allowed-paths"
                    rows={3}
                    disabled={isRevoked}
                    value={allowedPathsText}
                    onChange={(e) => setAllowedPathsText(e.target.value)}
                    dir="ltr"
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs font-mono shadow-xs outline-none focus-visible:border-ring"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="detail-blocked-cmds" className="text-xs font-medium">
                    {t.inspector.blockedCommandsLabel}
                  </Label>
                  <Input
                    id="detail-blocked-cmds"
                    dir="ltr"
                    disabled={isRevoked}
                    value={blockedCommandsText}
                    onChange={(e) => setBlockedCommandsText(e.target.value)}
                    className="min-h-[42px] font-mono text-xs"
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-medium">{t.inspector.approvalLabel}</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {RISK_OPTIONS.map((risk) => {
                      const active = requireApprovalFor.includes(risk);
                      return (
                        <button
                          key={risk}
                          type="button"
                          disabled={isRevoked}
                          onClick={() => toggleRiskApproval(risk)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-md border text-xs font-medium transition-colors ${
                            active
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-background text-muted-foreground hover:text-foreground border-input"
                          }`}
                        >
                          {t.risks[risk]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Button type="button" onClick={() => void handleSavePolicy()} disabled={saving || isRevoked} className="min-h-[42px]">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>{t.actions.savePolicy}</span>
                </Button>
              </div>

              <Separator />

              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold">{t.inspector.simulatorTitle}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">{t.inspector.simulatorDesc}</p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select value={simRisk} onValueChange={(v) => setSimRisk(v as OperationRisk)}>
                    <SelectTrigger className="min-h-[42px] w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RISK_OPTIONS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {t.risks[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 min-h-[42px]">
                    <Label htmlFor="detail-sim-approval" className="text-xs font-medium cursor-pointer">
                      {t.inspector.grantApproval}
                    </Label>
                    <Switch id="detail-sim-approval" checked={simApproval} onCheckedChange={setSimApproval} />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    dir="ltr"
                    value={simPath}
                    onChange={(e) => setSimPath(e.target.value)}
                    placeholder={t.inspector.pathPlaceholder}
                    className="min-h-[42px] font-mono text-xs"
                  />
                  <Input
                    dir="ltr"
                    value={simCommand}
                    onChange={(e) => setSimCommand(e.target.value)}
                    placeholder={t.inspector.commandPlaceholder}
                    className="min-h-[42px] font-mono text-xs"
                  />
                </div>

                <Button type="button" variant="secondary" onClick={() => void handleEvaluate()} disabled={evaluating} className="min-h-[42px]">
                  <Play className="size-4" aria-hidden="true" />
                  <span>{t.actions.evaluateAction}</span>
                </Button>

                {simResult && (
                  <div
                    className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                      simResult.allowed
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
                        : "border-red-200 bg-red-50/70 text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
                    }`}
                  >
                    {simResult.allowed ? <CheckCircle2 className="size-4 shrink-0 mt-0.5" /> : <AlertTriangle className="size-4 shrink-0 mt-0.5" />}
                    <div className="space-y-0.5">
                      <div className="font-semibold">{simResult.allowed ? t.statusLabels.permitted : t.statusLabels.denied}</div>
                      <div>{reasonText(simResult.reason)} (<code className="font-mono">{simResult.reason}</code>)</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {isRevoked && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{t.inspector.revokedBanner}</span>
        </div>
      )}
    </section>
  );
}
