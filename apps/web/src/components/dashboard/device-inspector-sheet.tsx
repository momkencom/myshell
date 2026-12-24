"use client";

import * as React from "react";
import type { DeviceMode, DeviceRecord, OperationRisk } from "@myshell/contracts";
import { Activity, AlertTriangle, CheckCircle2, ExternalLink, Play, ShieldAlert, ShieldCheck, Trash2, Clock3, CalendarDays, Fingerprint, Radio, Server, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "@/components/providers";
import { authFetch } from "@/components/providers";
import { LatencySparkline, latencyTone, PulsingLiveDot } from "./latency-sparkline";
import { SemanticStatus } from "./status-label";
import { DeviceManagementActions } from "./device-management-actions";

interface DeviceInspectorSheetProps {
  device: DeviceRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => Promise<void>;
}

const RISK_OPTIONS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

export function DeviceInspectorSheet({
  device,
  open,
  onOpenChange,
  onUpdated,
}: DeviceInspectorSheetProps) {
  const { t, dir } = useLocale();
  const router = useRouter();
  const [isMobile, setIsMobile] = React.useState(false);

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

  // Policy evaluator state
  const [simRisk, setSimRisk] = React.useState<OperationRisk>("write");
  const [simCommand, setSimCommand] = React.useState("");
  const [simPath, setSimPath] = React.useState("");
  const [simApproval, setSimApproval] = React.useState(false);
  const [simResult, setSimResult] = React.useState<{ allowed: boolean; reason: string } | null>(null);
  const [evaluating, setEvaluating] = React.useState(false);

  const [confirmingRevoke, setConfirmingRevoke] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [heartbeating, setHeartbeating] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const lastDeviceIdRef = React.useRef<string | null>(null);
  const lastPolicySigRef = React.useRef<string>("");
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  React.useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 1024);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  React.useEffect(() => {
    if (!device) {
      lastDeviceIdRef.current = null;
      lastPolicySigRef.current = "";
      return;
    }
    const isNewDevice = lastDeviceIdRef.current !== device.id;
    const nextPolicySig = JSON.stringify(device.policy);
    const policyChanged = lastPolicySigRef.current !== nextPolicySig;
    lastDeviceIdRef.current = device.id;
    if (isNewDevice || policyChanged) {
      lastPolicySigRef.current = nextPolicySig;
      setMode(device.policy.mode);
      setShellEnabled(device.policy.shellEnabled);
      setAllowedPathsText(device.policy.allowedPaths.join("\n"));
      setBlockedCommandsText(device.policy.blockedCommands.join(", "));
      setRequireApprovalFor(device.policy.requireApprovalFor);
    }
    if (isNewDevice) {
      setSimPath(device.policy.allowedPaths[0] ? `${device.policy.allowedPaths[0]}/status.log` : "");
      setSimCommand("");
      setSimResult(null);
      setConfirmingRevoke(false);
      setConfirmingDelete(false);
    }
  }, [device]);

  if (!device) return null;

  const isRevoked = device.status === "revoked";

  const toggleRiskApproval = (risk: OperationRisk) => {
    setRequireApprovalFor((prev) =>
      prev.includes(risk) ? prev.filter((r) => r !== risk) : [...prev, risk],
    );
  };

  const handleSavePolicy = async () => {
    setSaving(true);
    try {
      const allowedPaths = allowedPathsText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const blockedCommands = blockedCommandsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await authFetch(`/v1/policies/${encodeURIComponent(device.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          shellEnabled: mode === "read-only" ? false : shellEnabled,
          allowedPaths,
          blockedCommands,
          requireApprovalFor,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.actions.savePolicy);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluate = async () => {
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
      const data = (await res.json()) as {
        decision: { allowed: boolean; reason: string };
      };
      setSimResult(data.decision);
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setEvaluating(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/revoke`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      setConfirmingRevoke(false);
      toast.success(t.actions.revokeDevice);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRevoking(false);
    }
  };

  const handleHeartbeat = async () => {
    setHeartbeating(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/heartbeat`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.actions.sendHeartbeat);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setHeartbeating(false);
    }
  };

  const handleDeleteDevice = async () => {
    setDeleting(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      onOpenChange(false);
      toast.success(t.actions.deleteDevice);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setDeleting(false);
    }
  };

  const sheetSide = isMobile ? "bottom" : dir === "rtl" ? "left" : "right";

  const reasonText = (reason: string) => {
    const dict = t.reasons as Record<string, string>;
    return dict[reason] ?? reason;
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={sheetSide}
        className={
          isMobile
            ? "max-h-[90vh] rounded-t-2xl overflow-y-auto overflow-x-hidden px-4 pb-6 pt-2"
            : "w-full sm:max-w-4xl overflow-y-auto overflow-x-hidden px-6 py-6"
        }
      >
        {isMobile && (
          <div
            className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-muted-foreground/30"
            aria-hidden="true"
          />
        )}

        <SheetHeader className="p-0 pb-4 text-start min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pe-8 min-w-0">
            <SheetTitle className="text-lg font-semibold tracking-tight truncate min-w-0">
              {device.name}
            </SheetTitle>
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
          </div>
          <SheetDescription className="text-xs text-muted-foreground font-mono tabular-nums break-words">
            {device.hostname} · {device.platform} · v{device.agentVersion} · {device.region}
          </SheetDescription>
          <div className="pt-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                router.push(`/devices/${encodeURIComponent(device.id)}`);
              }}
              className="min-h-[34px] text-xs whitespace-nowrap"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
              <span>{t.actions.openDevicePage}</span>
            </Button>
          </div>
        </SheetHeader>

        {isRevoked && (
          <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            <span>{t.inspector.revokedBanner}</span>
          </div>
        )}

        <section aria-label="Device overview" className="mb-6 space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border bg-card p-3">
              <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Radio className="size-3.5" />
                {dir === "rtl" ? "الاتصال المباشر" : "Live tunnel"}
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="inline-flex items-center gap-1.5 text-sm font-semibold">
                  {device.liveTunnelConnected && (
                    <PulsingLiveDot tone={latencyTone(device.tunnelLatencyMs)} />
                  )}
                  <span>
                    {device.liveTunnelConnected
                      ? dir === "rtl"
                        ? "متصل"
                        : "Connected"
                      : dir === "rtl"
                        ? "غير متصل"
                        : "Disconnected"}
                  </span>
                </div>
                {device.liveTunnelConnected && (
                  <LatencySparkline
                    live
                    {...(device.tunnelLatencyHistory !== undefined
                      ? { samples: device.tunnelLatencyHistory }
                      : {})}
                    {...(device.tunnelLatencyMs !== undefined
                      ? { latestMs: device.tunnelLatencyMs }
                      : {})}
                    width={84}
                    height={18}
                    showValue
                  />
                )}
              </div>
            </div>
            <div className="rounded-xl border bg-card p-3"><div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><Users className="size-3.5" />{dir === "rtl" ? "الجلسات النشطة" : "Active sessions"}</div><div className="text-sm font-semibold tabular-nums">{device.activeSessionsCount}</div></div>
            <div className="rounded-xl border bg-card p-3"><div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="size-3.5" />{dir === "rtl" ? "آخر نبضة" : "Last heartbeat"}</div><div className="text-sm font-semibold">{new Date(device.lastHeartbeatAt).toLocaleString(dir === "rtl" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" })}</div></div>
            <div className="rounded-xl border bg-card p-3"><div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{dir === "rtl" ? "تاريخ التسجيل" : "Enrolled"}</div><div className="text-sm font-semibold">{new Date(device.enrolledAt).toLocaleDateString(dir === "rtl" ? "ar" : "en", { dateStyle: "medium" })}</div></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border bg-card p-3.5"><div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground"><Fingerprint className="size-3.5" />{dir === "rtl" ? "معرّف الجهاز" : "Device identifier"}</div><code dir="ltr" className="block break-all text-xs">{device.id}</code></div>
            <div className="rounded-xl border bg-card p-3.5"><div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground"><Server className="size-3.5" />{dir === "rtl" ? "بيئة التشغيل" : "Runtime environment"}</div><div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><span className="font-medium">{device.platform}</span><span className="text-muted-foreground">{dir === "rtl" ? "إصدار الوكيل" : "Agent version"}: <code dir="ltr">{device.agentVersion}</code></span><span className="text-muted-foreground">{device.region}</span></div></div>
          </div>
          <div className="rounded-xl border bg-card p-3.5">
            <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">{dir === "rtl" ? "ملخص سياسة الجهاز" : "Device policy summary"}</h3><span className="rounded-full border px-2.5 py-1 text-[11px] font-medium">{t.modes[device.policy.mode]}</span></div>
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div><div className="text-muted-foreground">{dir === "rtl" ? "Shell" : "Shell access"}</div><div className="mt-1 font-semibold">{device.policy.shellEnabled ? t.statusLabels.enabled : t.statusLabels.disabled}</div></div>
              <div><div className="text-muted-foreground">{dir === "rtl" ? "المسارات المسموحة" : "Allowed paths"}</div><div className="mt-1 font-semibold tabular-nums">{device.policy.allowedPaths.length}</div></div>
              <div><div className="text-muted-foreground">{dir === "rtl" ? "الأوامر المحظورة" : "Blocked commands"}</div><div className="mt-1 font-semibold tabular-nums">{device.policy.blockedCommands.length}</div></div>
              <div><div className="text-muted-foreground">{dir === "rtl" ? "تتطلب موافقة" : "Approval required"}</div><div className="mt-1 font-semibold tabular-nums">{device.policy.requireApprovalFor.length}</div></div>
            </div>
          </div>
        </section>


        <div className="min-w-0 space-y-5">
          {/* Authoritative Policy Form */}
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold">{t.inspector.title}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">{t.inspector.subtitle}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="policy-mode" className="text-xs font-medium">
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
                  <SelectTrigger id="policy-mode" className="min-h-[44px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read-only">{t.modes["read-only"]}</SelectItem>
                    <SelectItem value="restricted">{t.modes.restricted}</SelectItem>
                    <SelectItem value="full">{t.modes.full}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 min-h-[44px]">
                <div className="space-y-0.5">
                  <Label htmlFor="shell-switch" className="text-xs font-medium cursor-pointer">
                    {t.inspector.shellLabel}
                  </Label>
                  <p className="text-[11px] text-muted-foreground">{t.inspector.shellHint}</p>
                </div>
                <Switch
                  id="shell-switch"
                  checked={mode === "read-only" ? false : shellEnabled}
                  disabled={isRevoked || mode === "read-only"}
                  onCheckedChange={setShellEnabled}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="allowed-paths" className="text-xs font-medium">
                {t.inspector.allowedPathsLabel}
              </Label>
              <textarea
                id="allowed-paths"
                rows={2}
                disabled={isRevoked}
                value={allowedPathsText}
                onChange={(e) => setAllowedPathsText(e.target.value)}
                dir="ltr"
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs font-mono shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="blocked-commands" className="text-xs font-medium">
                {t.inspector.blockedCommandsLabel}
              </Label>
              <Input
                id="blocked-commands"
                dir="ltr"
                disabled={isRevoked}
                value={blockedCommandsText}
                onChange={(e) => setBlockedCommandsText(e.target.value)}
                className="min-h-[44px] font-mono text-xs"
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
                      className={`min-h-[38px] px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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

            <Button
              type="button"
              onClick={handleSavePolicy}
              disabled={saving || isRevoked}
              className="w-full min-h-[44px] whitespace-nowrap"
            >
              <ShieldCheck className="size-4" aria-hidden="true" />
              <span>{t.actions.savePolicy}</span>
            </Button>
          </div>

          <Separator />

          {/* Live Fail-Closed Policy Evaluator */}
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold">{t.inspector.simulatorTitle}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">{t.inspector.simulatorDesc}</p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">{t.table.risk}</Label>
                <Select value={simRisk} onValueChange={(v) => setSimRisk(v as OperationRisk)}>
                  <SelectTrigger className="min-h-[44px] w-full">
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
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 min-h-[44px]">
                <Label htmlFor="sim-approval" className="text-xs font-medium cursor-pointer">
                  {t.inspector.grantApproval}
                </Label>
                <Switch
                  id="sim-approval"
                  checked={simApproval}
                  onCheckedChange={setSimApproval}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                dir="ltr"
                value={simPath}
                onChange={(e) => setSimPath(e.target.value)}
                placeholder={t.inspector.pathPlaceholder}
                className="min-h-[44px] font-mono text-xs"
              />
              <Input
                dir="ltr"
                value={simCommand}
                onChange={(e) => setSimCommand(e.target.value)}
                placeholder={t.inspector.commandPlaceholder}
                className="min-h-[44px] font-mono text-xs"
              />
            </div>

            <Button
              type="button"
              variant="secondary"
              onClick={handleEvaluate}
              disabled={evaluating}
              className="w-full min-h-[44px] whitespace-nowrap"
            >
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
                {simResult.allowed ? (
                  <CheckCircle2 className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {simResult.allowed ? t.statusLabels.permitted : t.statusLabels.denied}
                  </div>
                  <div className="text-muted-foreground dark:text-current/80">
                    {reasonText(simResult.reason)} (<code className="font-mono">{simResult.reason}</code>)
                  </div>
                </div>
              </div>
            )}
          </div>

          <Separator />
          <DeviceManagementActions device={device} onUpdated={onUpdated} />
          <Separator />
          {!isRevoked ? (
            <div className="space-y-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={heartbeating}
                onClick={handleHeartbeat}
                className="w-full min-h-[44px] whitespace-nowrap"
              >
                <Activity className="size-4" aria-hidden="true" />
                <span>{t.actions.sendHeartbeat}</span>
              </Button>
              <div className="flex items-center justify-between gap-3">
                {!confirmingRevoke ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmingRevoke(true)}
                    className="w-full min-h-[44px] text-destructive hover:text-destructive whitespace-nowrap"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    <span>{t.actions.revokeDevice}</span>
                  </Button>
                ) : (
                  <div className="flex w-full items-center gap-2">
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={revoking}
                      onClick={handleRevoke}
                      className="flex-1 min-h-[44px] whitespace-nowrap"
                    >
                      {t.actions.confirmRevoke}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setConfirmingRevoke(false)}
                      className="min-h-[44px] whitespace-nowrap"
                    >
                      {t.actions.cancel}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            !confirmingDelete ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmingDelete(true)}
                className="w-full min-h-[44px] text-destructive hover:text-destructive whitespace-nowrap"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span>{t.actions.deleteDevice}</span>
              </Button>
            ) : (
              <div className="flex w-full items-center gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deleting}
                  onClick={handleDeleteDevice}
                  className="flex-1 min-h-[44px] whitespace-nowrap"
                >
                  {t.actions.deleteDevice}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmingDelete(false)}
                  className="min-h-[44px] whitespace-nowrap"
                >
                  {t.actions.cancel}
                </Button>
              </div>
            )
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

