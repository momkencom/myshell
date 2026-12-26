"use client";

import * as React from "react";
import Link from "next/link";
import type {
  AuditEventRecord,
  DeviceMode,
  DeviceRecord,
  OperationRisk,
  PairingSessionRecord,
  TrustLevel,
} from "@myshell/contracts";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Boxes,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FolderOpen,
  Globe,
  HardDrive,
  Loader2,
  MemoryStick,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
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
import { Switch } from "@/components/ui/switch";
import { authFetch, useLocale } from "@/components/providers";
import {
  compareClientAgentVersions,
  type AgentReleaseSummary,
  type AgentUpgradeResult,
  type AgentVersionCheckResult,
} from "@/lib/agent-version";
import { DeviceManagementActions } from "./device-management-actions";
import { DeviceSkillsCard } from "./device-skills-card";
import {
  buildDeviceSubPageHref,
  type DeviceSubPage,
  DeviceSubPageNav,
  getDeviceSubPageMeta,
} from "./device-subpage-nav";
import { LatencySparkline } from "./latency-sparkline";
import { SemanticStatus } from "./status-label";
import { TrustSlider } from "./trust-slider";

interface DeviceDetailSectionProps {
  device: DeviceRecord | null;
  devices: DeviceRecord[];
  subPage: DeviceSubPage;
  workspaceTrustLevel?: TrustLevel;
  loadingDevice?: boolean;
  onUpdated: () => Promise<void>;
  onOpenPairing: () => void;
}

const RISK_OPTIONS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

function formatTimestamp(iso: string, locale: "ar" | "en"): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return locale === "ar" ? "غير متاح" : "Unavailable";
  return new Date(ts).toLocaleString(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatDate(iso: string, locale: "ar" | "en"): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return locale === "ar" ? "غير متاح" : "Unavailable";
  return new Date(ts).toLocaleDateString(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
  });
}

export function DeviceDetailSection({
  device,
  devices,
  subPage,
  workspaceTrustLevel = 2,
  loadingDevice = false,
  onUpdated,
  onOpenPairing,
}: DeviceDetailSectionProps) {
  const { t, dir, locale } = useLocale();
  const ar = locale === "ar";
  const router = useRouter();

  // Audit activity state
  const [auditEvents, setAuditEvents] = React.useState<AuditEventRecord[]>([]);
  const [auditLoading, setAuditLoading] = React.useState(false);
  const [auditError, setAuditError] = React.useState(false);
  const [auditRisk, setAuditRisk] = React.useState<"all" | OperationRisk>("all");
  const [auditDecision, setAuditDecision] = React.useState<"all" | "permitted" | "denied">("all");
  const [auditSearch, setAuditSearch] = React.useState("");

  // Policy editor state
  const [mode, setMode] = React.useState<DeviceMode>("read-only");
  const [shellEnabled, setShellEnabled] = React.useState(false);
  const [allowedPathsText, setAllowedPathsText] = React.useState("");
  const [blockedCommandsText, setBlockedCommandsText] = React.useState("");
  const [requireApprovalFor, setRequireApprovalFor] = React.useState<OperationRisk[]>([
    "write",
    "destructive",
    "privileged",
  ]);
  const [savingPolicy, setSavingPolicy] = React.useState(false);
  const [savingTrust, setSavingTrust] = React.useState(false);

  // Policy evaluator state
  const [simRisk, setSimRisk] = React.useState<OperationRisk>("write");
  const [simCommand, setSimCommand] = React.useState("");
  const [simPath, setSimPath] = React.useState("");
  const [simApproval, setSimApproval] = React.useState(false);
  const [simResult, setSimResult] = React.useState<{ allowed: boolean; reason: string } | null>(null);
  const [evaluating, setEvaluating] = React.useState(false);

  // Action states
  const [actionError, setActionError] = React.useState("");
  const [retryAction, setRetryAction] = React.useState<(() => void) | null>(null);
  const [heartbeating, setHeartbeating] = React.useState(false);
  const [pinging, setPinging] = React.useState(false);
  const [pingResult, setPingResult] = React.useState<{
    ok: boolean;
    status: "healthy" | "degraded" | "offline" | "revoked" | "error";
    latencyMs?: number;
    checkedAt: string;
    error?: string;
  } | null>(null);
  const [latencySamples, setLatencySamples] = React.useState<number[]>([]);
  const [collectingMetrics, setCollectingMetrics] = React.useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [rotatingAgent, setRotatingAgent] = React.useState(false);
  const [confirmingAgentRepair, setConfirmingAgentRepair] = React.useState(false);
  const [repairSession, setRepairSession] = React.useState<PairingSessionRecord | null>(null);
  const [copiedRepairCode, setCopiedRepairCode] = React.useState(false);

  // Agent version check & web upgrade state
  const [releaseInfo, setReleaseInfo] = React.useState<AgentReleaseSummary | null>(null);
  const [versionCheck, setVersionCheck] = React.useState<AgentVersionCheckResult | null>(null);
  const [upgradeResult, setUpgradeResult] = React.useState<AgentUpgradeResult | null>(null);
  const [checkingVersion, setCheckingVersion] = React.useState(false);
  const [upgradingAgent, setUpgradingAgent] = React.useState(false);
  const [copiedUpgradeCmd, setCopiedUpgradeCmd] = React.useState<"cli" | "installer" | null>(null);

  const serverLatencySig = (device?.tunnelLatencyHistory ?? []).join(",");

  React.useEffect(() => {
    let cancelled = false;
    void authFetch("/v1/devices/agent-release", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as AgentReleaseSummary;
        if (!cancelled && data?.latestVersion) {
          setReleaseInfo(data);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    setRepairSession(null);
    setCopiedRepairCode(false);
    setConfirmingAgentRepair(false);
    setPingResult(null);
    setVersionCheck(null);
    setUpgradeResult(null);
    setCopiedUpgradeCmd(null);
    setLatencySamples(device?.tunnelLatencyHistory ?? []);
  }, [device?.id]);

  React.useEffect(() => {
    if (!serverLatencySig) return;
    setLatencySamples(device?.tunnelLatencyHistory ?? []);
  }, [serverLatencySig]);

  const lastDeviceIdRef = React.useRef<string | null>(null);
  const lastPolicySigRef = React.useRef<string>("");

  const fetchAudit = React.useCallback(async (deviceId: string) => {
    setAuditLoading(true);
    setAuditError(false);
    try {
      const response = await authFetch(`/v1/audit-events?deviceId=${encodeURIComponent(deviceId)}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Audit request failed");
      const data = (await response.json()) as { auditEvents?: AuditEventRecord[] };
      setAuditEvents(Array.isArray(data.auditEvents) ? data.auditEvents : []);
    } catch {
      setAuditEvents([]);
      setAuditError(true);
    } finally {
      setAuditLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!device) {
      setAuditEvents([]);
      return;
    }
    if (subPage === "overview" || subPage === "activity") {
      void fetchAudit(device.id);
    }
  }, [device?.id, subPage, fetchAudit]);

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
      setConfirmingRevoke(false);
      setAuditSearch("");
    }
  }, [device]);

  const filteredAuditEvents = React.useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditEvents.filter((event) => {
      if (auditRisk !== "all" && event.risk !== auditRisk) return false;
      if (auditDecision !== "all" && event.decision !== auditDecision) return false;
      if (q) {
        const hay = `${event.action} ${event.actor} ${event.toolGroup} ${event.reason} ${event.command ?? ""} ${event.path ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditEvents, auditRisk, auditDecision, auditSearch]);

  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;
  const subPageMeta = getDeviceSubPageMeta(subPage, locale);

  if (!device && loadingDevice) {
    return (
      <section className="space-y-4" aria-busy="true">
        <div className="h-10 w-40 rounded-lg border bg-muted/40 animate-pulse" />
        <div className="h-24 rounded-xl border bg-muted/40 animate-pulse" />
        <div className="h-11 rounded-lg border bg-muted/40 animate-pulse" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="h-24 rounded-xl border bg-muted/40 animate-pulse" />
          ))}
        </div>
      </section>
    );
  }

  if (!device) {
    return (
      <div role="alert" className="rounded-xl border bg-card p-10 text-center space-y-4">
        <p className="text-sm text-muted-foreground">{t.deviceDetail.notFound}</p>
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push("/devices")}
          className="min-h-[42px]"
        >
          <BackIcon className="size-4" aria-hidden="true" />
          <span>{t.actions.backToDevices}</span>
        </Button>
      </div>
    );
  }

  const isRevoked = device.status === "revoked";
  const heartbeatTimestamp = Date.parse(device.lastHeartbeatAt);
  const heartbeatAgeMs = Number.isFinite(heartbeatTimestamp)
    ? Math.max(0, Date.now() - heartbeatTimestamp)
    : null;
  const heartbeatFresh = heartbeatAgeMs !== null && heartbeatAgeMs <= 90_000;
  const heartbeatAgeLabel =
    heartbeatAgeMs === null
      ? ar
        ? "لا توجد بيانات نبض صالحة"
        : "No valid heartbeat data"
      : heartbeatAgeMs < 60_000
        ? ar
          ? `منذ ${Math.max(1, Math.floor(heartbeatAgeMs / 1000))} ثانية`
          : `${Math.max(1, Math.floor(heartbeatAgeMs / 1000))} seconds ago`
        : ar
          ? `منذ ${Math.floor(heartbeatAgeMs / 60_000)} دقيقة`
          : `${Math.floor(heartbeatAgeMs / 60_000)} minutes ago`;
  const connectionHealthy =
    device.status === "online" && heartbeatFresh && Boolean(device.liveTunnelConnected);
  const connectionDiagnosis = isRevoked
    ? ar
      ? "اعتماد هذا الجهاز ملغى. أعد إقرانه بعد التأكد من ملكيته."
      : "This device is revoked. Re-pair it after verifying ownership."
    : device.status !== "online" || !heartbeatFresh
      ? ar
        ? "لم تصل نبضة حديثة خلال مهلة 90 ثانية. تحقق من تشغيل خدمة الوكيل واتصال الجهاز الصادر بالخادم."
        : "No recent heartbeat was received within the 90-second window. Check that the agent service is running and the device can reach the server outbound."
      : !device.liveTunnelConnected
        ? ar
          ? "النبضات تصل، لكن النفق الحي غير متصل. تحقق من اتصال WebSocket الصادر و TLS وإعدادات الشبكة."
          : "Heartbeats are arriving, but the live tunnel is disconnected. Check outbound WebSocket, TLS, and network configuration."
        : ar
          ? "النبضات والنفق الحي يعملان بصورة طبيعية."
          : "Heartbeats and the live tunnel are healthy.";

  const reasonText = (reason: string) => (t.reasons as Record<string, string>)[reason] ?? reason;

  const toggleRiskApproval = (risk: OperationRisk) => {
    setRequireApprovalFor((prev) =>
      prev.includes(risk) ? prev.filter((r) => r !== risk) : [...prev, risk],
    );
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(device.id);
      toast.success(t.actions.copied);
    } catch {
      toast.error(ar ? "تعذر نسخ معرّف الجهاز" : "Could not copy device ID");
    }
  };

  const handleHeartbeat = async () => {
    setActionError("");
    setRetryAction(() => () => {
      void handleHeartbeat();
    });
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

  const handleCollectMetrics = async () => {
    setCollectingMetrics(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/metrics/collect`, {
        method: "POST",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        toast.info(
          payload.error === "device-agent-offline"
            ? ar
              ? "وكيل الجهاز غير متصل حالياً عبر النفق الحي."
              : "Live agent tunnel is currently offline."
            : ar
              ? "تعذر جمع القياسات."
              : "Unable to collect host metrics.",
        );
        return;
      }
      toast.success(ar ? "تم تحديث قياسات المضيف." : "Host metrics updated.");
      await onUpdated();
    } catch {
      toast.error(ar ? "تعذر الاتصال بالخادم." : "Unable to reach server.");
    } finally {
      setCollectingMetrics(false);
    }
  };

  const handleTestPing = async () => {
    if (isRevoked) return;
    const toastId = toast.loading(
      ar
        ? `جارٍ اختبار نفق WebSocket لـ "${device.name}"...`
        : `Pinging WebSocket tunnel for ${device.name}...`,
    );
    setPinging(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/ping`, {
        method: "POST",
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: "healthy" | "degraded" | "offline" | "revoked" | "error";
        liveTunnelConnected?: boolean;
        latencyMs?: number;
        latencyHistory?: number[];
        checkedAt?: string;
        error?: string;
      };
      const status = payload.status ?? (res.ok && payload.ok ? "healthy" : "error");
      const checkedAt = payload.checkedAt ?? new Date().toISOString();
      setPingResult({
        ok: Boolean(payload.ok),
        status,
        ...(payload.latencyMs !== undefined ? { latencyMs: payload.latencyMs } : {}),
        checkedAt,
        ...(payload.error ? { error: payload.error } : {}),
      });
      if (Array.isArray(payload.latencyHistory) && payload.latencyHistory.length > 0) {
        setLatencySamples(payload.latencyHistory);
      } else if (payload.ok && payload.latencyMs !== undefined) {
        const nextLatency = payload.latencyMs;
        setLatencySamples((prev) => [...prev.slice(-15), nextLatency]);
      }

      if (res.ok && payload.ok) {
        const ms = payload.latencyMs !== undefined ? `${payload.latencyMs} ms` : "—";
        toast.success(
          ar
            ? `النفق الحي سليم · ${ms}`
            : `Tunnel healthy · ${ms}`,
          {
            id: toastId,
            description: ar
              ? `استجاب الجهاز "${device.name}" لإطار ping بنجاح.`
              : `${device.name} responded to WebSocket ping frame.`,
          },
        );
        await onUpdated();
      } else if (status === "degraded" || payload.error === "ping-timeout") {
        toast.warning(
          ar ? "انتهت مهلة اختبار Ping (النفق بطيء أو غير مستجيب)" : "Ping timed out — tunnel degraded",
          {
            id: toastId,
            description: ar
              ? "مقبس WebSocket مفتوح لكن لم يصل رد pong خلال 5 ثوانٍ."
              : "WebSocket is open, but no pong arrived within 5 seconds.",
          },
        );
      } else {
        toast.error(
          ar ? "النفق الحي غير متصل" : "WebSocket tunnel offline",
          {
            id: toastId,
            description:
              payload.error === "agent-websocket-not-connected"
                ? ar
                  ? "لا يوجد اتصال WebSocket نشط لهذا الجهاز حالياً."
                  : "No active WebSocket tunnel is connected for this device."
                : payload.error ?? (ar ? "تعذر التحقق من صحة النفق." : "Could not verify tunnel health."),
          },
        );
      }
    } catch {
      setPingResult({
        ok: false,
        status: "error",
        checkedAt: new Date().toISOString(),
        error: "network-error",
      });
      toast.error(
        ar ? "تعذر الاتصال بالخادم لاختبار Ping." : "Unable to reach server for ping test.",
        { id: toastId },
      );
    } finally {
      setPinging(false);
    }
  };

  const [connectingTunnel, setConnectingTunnel] = React.useState(false);

  const handleConnectTunnel = async () => {
    if (isRevoked) return;
    setConnectingTunnel(true);
    const toastId = toast.loading(
      ar
        ? `جارٍ توصيل النفق الحي لـ "${device.name}"...`
        : `Connecting live tunnel for ${device.name}...`,
    );
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/connect-tunnel`, {
        method: "POST",
      });
      const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "tunnel-connection-failed");
      }
      toast.success(
        ar ? "تم توصيل النفق الحي بنجاح" : "Live WebSocket tunnel connected successfully",
        { id: toastId },
      );
      await onUpdated();
    } catch {
      toast.error(
        ar ? "تعذر توصيل النفق الحي" : "Could not connect live tunnel",
        { id: toastId },
      );
    } finally {
      setConnectingTunnel(false);
    }
  };

  const handleCheckAgentVersion = async () => {
    setCheckingVersion(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/version-check`, {
        method: "POST",
      });
      const payload = (await res.json().catch(() => ({}))) as AgentVersionCheckResult;
      if (!res.ok || !payload.latestVersion) {
        throw new Error(payload.error || "version-check-failed");
      }
      setVersionCheck(payload);
      if (payload.release) {
        setReleaseInfo(payload.release);
      }
      if (payload.source === "live-tunnel") {
        await onUpdated();
      }
      if (payload.isHostEmbedded) {
        toast.info(
          ar
            ? `وكيل مضيف مدمج (v${payload.installedVersion})`
            : `Host-embedded agent (v${payload.installedVersion})`,
        );
      } else if (payload.updateAvailable) {
        toast.warning(
          ar
            ? `يتوفر تحديث للوكيل: v${payload.installedVersion} ← v${payload.latestVersion}`
            : `Agent update available: v${payload.installedVersion} -> v${payload.latestVersion}`,
        );
      } else if (payload.comparison === "up-to-date" || payload.comparison === "ahead") {
        toast.success(
          ar
            ? `الوكيل محدث (v${payload.installedVersion})`
            : `Agent is up to date (v${payload.installedVersion})`,
        );
      } else {
        toast.info(
          ar
            ? `الإصدار المسجل: v${payload.installedVersion} · أحدث إصدار: v${payload.latestVersion}`
            : `Installed: v${payload.installedVersion} · Latest: v${payload.latestVersion}`,
        );
      }
    } catch {
      toast.error(
        ar ? "تعذر فحص إصدار الوكيل." : "Unable to check agent version.",
      );
    } finally {
      setCheckingVersion(false);
    }
  };

  const handleUpgradeAgent = async () => {
    if (isRevoked) return;
    setUpgradingAgent(true);
    const toastId = toast.loading(
      ar
        ? `جارٍ ترقية الوكيل على "${device.name}"...`
        : `Upgrading agent on ${device.name}...`,
    );
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/upgrade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromSource: false }),
      });
      const payload = (await res.json().catch(() => ({}))) as AgentUpgradeResult;
      if (!res.ok && !payload.status) {
        throw new Error(payload.error || "upgrade-failed");
      }
      setUpgradeResult(payload);
      if (payload.ok && payload.status === "upgraded") {
        toast.success(
          ar
            ? `تمت ترقية الوكيل: v${payload.previousVersion} ← v${payload.targetVersion}`
            : `Agent upgraded: v${payload.previousVersion} -> v${payload.targetVersion}`,
          {
            id: toastId,
            description: payload.artifact
              ? `${payload.artifact}${payload.sha256 ? ` · ${payload.sha256.slice(0, 12)}…` : ""}`
              : undefined,
          },
        );
        await onUpdated();
        const recheck = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/version-check`, {
          method: "POST",
        }).catch(() => null);
        if (recheck?.ok) {
          const checked = (await recheck.json().catch(() => null)) as AgentVersionCheckResult | null;
          if (checked?.latestVersion) setVersionCheck(checked);
        }
      } else if (payload.status === "offline") {
        toast.warning(
          ar
            ? "النفق الحي غير متصل — استخدم أمر CLI للترقية"
            : "Live tunnel offline — run the CLI upgrade command on the device",
          { id: toastId },
        );
      } else if (payload.status === "host-embedded") {
        toast.info(
          ar
            ? "هذا الوكيل مدمج مع الخادم المضيف ويُحدّث معه تلقائياً."
            : "This host-embedded agent is managed with the server runtime.",
          { id: toastId },
        );
      } else {
        toast.error(
          payload.error
            ? `${ar ? "فشلت الترقية:" : "Upgrade failed:"} ${payload.error}`
            : ar
              ? "تعذرت ترقية الوكيل."
              : "Could not upgrade agent.",
          { id: toastId },
        );
      }
    } catch {
      toast.error(
        ar ? "تعذر الاتصال بالخادم لترقية الوكيل." : "Unable to reach server for agent upgrade.",
        { id: toastId },
      );
    } finally {
      setUpgradingAgent(false);
    }
  };

  const handleCopyUpgradeCommand = async (kind: "cli" | "installer", cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedUpgradeCmd(kind);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedUpgradeCmd(null), 1800);
    } catch {
      toast.error(ar ? "تعذر نسخ الأمر." : "Could not copy command.");
    }
  };


  const handleSavePolicy = async () => {
    setActionError("");
    setRetryAction(() => () => {
      void handleSavePolicy();
    });
    setSavingPolicy(true);
    try {
      const res = await authFetch(`/v1/policies/${encodeURIComponent(device.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          shellEnabled: mode === "read-only" ? false : shellEnabled,
          allowedPaths: allowedPathsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          blockedCommands: blockedCommandsText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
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
      setSavingPolicy(false);
    }
  };

  const handleSaveTrustLevel = async (nextLevel: TrustLevel | null) => {
    setSavingTrust(true);
    try {
      const res = await authFetch(`/v1/policies/${encodeURIComponent(device.id)}/trust`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trustLevel: nextLevel }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(
        nextLevel === null
          ? ar
            ? "تمت استعادة مستوى الثقة الافتراضي لمساحة العمل."
            : "Device trust reverted to workspace default."
          : ar
            ? `تم تحديث مستوى الثقة إلى L${nextLevel}.`
            : `Device trust updated to L${nextLevel}.`,
      );
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSavingTrust(false);
    }
  };

  const handleEvaluate = async () => {
    setActionError("");
    setRetryAction(() => () => {
      void handleEvaluate();
    });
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

  const handleRepairAgent = async () => {
    if (isRevoked) return;
    if (!confirmingAgentRepair) {
      setConfirmingAgentRepair(true);
      return;
    }
    setConfirmingAgentRepair(false);
    setRotatingAgent(true);
    setRepairSession(null);
    setCopiedRepairCode(false);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/repair-code`, {
        method: "POST",
      });
      const payload = (await res.json()) as {
        pairingSession?: PairingSessionRecord;
        error?: string;
      };
      if (!res.ok || !payload.pairingSession) {
        throw new Error(payload.error || "repair-code-generation-failed");
      }
      setRepairSession(payload.pairingSession);
      toast.success(
        ar
          ? "تم إنشاء رمز إعادة الإقران. شغّل myshell repair على الجهاز."
          : "Re-pair code created. Run myshell repair on the device.",
      );
      await onUpdated();
    } catch {
      toast.error(ar ? "تعذر إنشاء رمز إعادة الإقران." : "Could not create re-pair code.");
    } finally {
      setRotatingAgent(false);
    }
  };

  const handleCopyRepairCode = async () => {
    if (!repairSession?.code) return;
    try {
      await navigator.clipboard.writeText(repairSession.code);
      setCopiedRepairCode(true);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedRepairCode(false), 1800);
    } catch {
      toast.error(ar ? "تعذر نسخ رمز إعادة الإقران." : "Could not copy re-pair code.");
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
      toast.success(t.actions.deleteDevice);
      router.push("/devices");
    } catch {
      setActionError(t.empty.error);
      toast.error(t.empty.error);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="space-y-6">
      {/* Full-Page Device Header */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.push("/devices")}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              <BackIcon className="size-4" aria-hidden="true" />
              <span>{t.actions.backToDevices}</span>
            </Button>

            {devices.length > 1 && (
              <Select
                value={device.id}
                onValueChange={(nextId) => {
                  router.push(buildDeviceSubPageHref(nextId, subPage));
                }}
              >
                <SelectTrigger
                  aria-label={ar ? "التبديل إلى جهاز آخر" : "Switch device"}
                  className="min-h-[38px] w-auto max-w-[240px] text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {devices.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRevoked && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pinging}
                  onClick={() => void handleTestPing()}
                  className={`min-h-[38px] whitespace-nowrap shrink-0 transition-colors ${
                    pingResult?.ok
                      ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                      : pingResult?.status === "degraded"
                        ? "border-amber-500/40 text-amber-700 dark:text-amber-400"
                        : ""
                  }`}
                >
                  {pinging ? (
                    <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                  ) : (
                    <Radio className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {pinging
                      ? ar
                        ? "جارٍ الفحص..."
                        : "Pinging..."
                      : ar
                        ? "اختبار Ping"
                        : "Test Ping"}
                  </span>
                </Button>
                {!device.liveTunnelConnected && (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={connectingTunnel}
                    onClick={() => void handleConnectTunnel()}
                    className="min-h-[38px] whitespace-nowrap shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    {connectingTunnel ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Zap className="size-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {connectingTunnel
                        ? ar ? "جارٍ التوصيل..." : "Connecting..."
                        : ar ? "توصيل النفق الحي" : "Connect Live Tunnel"}
                    </span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={heartbeating}
                  onClick={() => void handleHeartbeat()}
                  className="min-h-[38px] whitespace-nowrap shrink-0"
                >
                  <Activity className="size-4" aria-hidden="true" />
                  <span>{t.actions.sendHeartbeat}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={collectingMetrics}
                  onClick={() => void handleCollectMetrics()}
                  className="min-h-[38px] whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`size-3.5 ${collectingMetrics ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{ar ? "جمع القياسات" : "Collect metrics"}</span>
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRevoked || rotatingAgent}
              onClick={() => void handleRepairAgent()}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`size-3.5 ${rotatingAgent ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{confirmingAgentRepair ? (ar ? "تأكيد إعادة الإقران" : "Confirm re-pair") : (ar ? "إعادة إقران Agent" : "Re-pair Agent")}</span>
            </Button>
            {confirmingAgentRepair && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmingAgentRepair(false)} className="min-h-[38px]">
                {ar ? "إلغاء" : "Cancel"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyId()}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              <Copy className="size-3.5" aria-hidden="true" />
              <span>{ar ? "نسخ المعرّف" : "Copy ID"}</span>
            </Button>
          </div>
        </div>

        {repairSession && (
          <Card className="border-primary/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                {ar ? "رمز إعادة إقران الجهاز" : "Device re-pair code"}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {ar
                  ? "استخدم هذا الرمز لمرة واحدة لإعادة إقران الجهاز وتدوير اعتماده تلقائياً."
                  : "Use this one-time code to re-pair the device and automatically rotate its credential."}
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-4 py-3">
                <code
                  dir="ltr"
                  className="font-mono text-2xl font-bold tracking-wider text-foreground tabular-nums select-all"
                >
                  {repairSession.code}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCopyRepairCode()}
                  className="shrink-0"
                >
                  {copiedRepairCode ? (
                    <Check className="size-4 text-emerald-500" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  <span>{copiedRepairCode ? (ar ? "تم النسخ" : "Copied") : (ar ? "نسخ الرمز" : "Copy code")}</span>
                </Button>
              </div>
              <div className="rounded-md border border-dashed bg-muted/40 p-2.5 space-y-1">
                <p className="text-xs font-medium text-foreground">
                  {ar ? "شغّل هذا الأمر على الجهاز:" : "Run on the device:"}
                </p>
                <code dir="ltr" className="block break-all text-xs font-mono text-muted-foreground select-all">
                  {`myshell repair --server ${typeof window !== "undefined" ? window.location.origin : "https://shell.momken.com"} --code ${repairSession.code}`}
                </code>
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">
                {t.pairingDialog.expiresAtLabel}:{" "}
                {new Intl.DateTimeFormat(ar ? "ar" : "en", {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(repairSession.expiresAt))}
              </p>
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight [text-wrap:balance] truncate">
                {device.name}
              </h1>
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
                {...((pingResult?.latencyMs ?? device.tunnelLatencyMs) !== undefined
                  ? { latencyMs: pingResult?.latencyMs ?? device.tunnelLatencyMs }
                  : {})}
                {...(latencySamples.length > 0
                  ? { latencyHistory: latencySamples }
                  : device.tunnelLatencyHistory !== undefined
                    ? { latencyHistory: device.tunnelLatencyHistory }
                    : {})}
                label={
                  device.status === "online" && device.liveTunnelConnected
                    ? t.statusLabels.liveTunnel
                    : t.statusLabels[device.status]
                }
              />
              <AnimatePresence mode="wait">
                {pingResult && (
                  <motion.span
                    key={`${pingResult.checkedAt}-${pingResult.status}`}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2 }}
                    role="status"
                    aria-live="polite"
                    className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums ${
                      pingResult.ok
                        ? "text-emerald-700 dark:text-emerald-400"
                        : pingResult.status === "degraded"
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-destructive"
                    }`}
                  >
                    <span aria-hidden="true" className="text-muted-foreground">·</span>
                    <span dir="ltr" className="font-mono">
                      {pingResult.ok && pingResult.latencyMs !== undefined
                        ? `${pingResult.latencyMs} ms`
                        : pingResult.status === "degraded"
                          ? ar
                            ? "مهلة منتهية"
                            : "Timeout"
                          : ar
                            ? "غير متصل"
                            : "Offline"}
                    </span>
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>{t.filters[device.platform]}</span>
              <span aria-hidden="true">·</span>
              <span>{device.region}</span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono">{device.hostname}</span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono tabular-nums">
                v{versionCheck?.installedVersion ?? (device.agentVersion || "—")}
              </span>
              {(() => {
                const isHostEmbedded = device.region === "local-host";
                const latest = versionCheck?.latestVersion ?? releaseInfo?.latestVersion;
                const cmp =
                  versionCheck?.comparison ??
                  (latest ? compareClientAgentVersions(device.agentVersion, latest).comparison : "unknown");
                const hasUpdate = !isHostEmbedded && cmp === "outdated" && Boolean(latest);
                if (!hasUpdate) return null;
                return (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                      <ArrowUpCircle className="size-3.5" aria-hidden="true" />
                      <span>
                        {ar ? `يتوفر تحديث (v${latest})` : `Update available (v${latest})`}
                      </span>
                    </span>
                  </>
                );
              })()}
              <span aria-hidden="true">·</span>
              <span className="truncate">{t.modes[device.policy.mode]}</span>
              {device.verificationMethod && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono">{device.verificationMethod}</span>
                </>
              )}
              {device.publicKeyFingerprint && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono tabular-nums break-all">
                    {device.publicKeyFingerprint}
                  </span>
                </>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">{subPageMeta.desc}</p>
          </div>
        </div>

        <DeviceSubPageNav deviceId={device.id} activeSubPage={subPage} />
      </div>

      {isRevoked && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{t.inspector.revokedBanner}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="min-w-0 break-words">{actionError}</p>
          {retryAction && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingPolicy || evaluating || heartbeating || revoking || deleting}
              onClick={retryAction}
              className="min-h-[40px] shrink-0"
            >
              {t.actions.retry}
            </Button>
          )}
        </div>
      )}

      {/* SUB-PAGE: OVERVIEW */}
      {subPage === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="gap-1.5 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <span className="text-xs text-muted-foreground">{ar ? "النفق الحي" : "Live tunnel"}</span>
              </CardHeader>
              <CardContent className="px-4 space-y-2">
                <SemanticStatus
                  tone={device.liveTunnelConnected ? "success" : "neutral"}
                  icon={device.liveTunnelConnected ? "check" : "offline"}
                  liveDot={Boolean(device.liveTunnelConnected)}
                  {...((pingResult?.latencyMs ?? device.tunnelLatencyMs) !== undefined
                    ? { latencyMs: pingResult?.latencyMs ?? device.tunnelLatencyMs }
                    : {})}
                  label={
                    device.liveTunnelConnected
                      ? ar
                        ? "متصل"
                        : "Connected"
                      : ar
                        ? "غير متصل"
                        : "Disconnected"
                  }
                />
                {device.liveTunnelConnected && (
                  <LatencySparkline
                    live
                    samples={latencySamples.length > 0 ? latencySamples : (device.tunnelLatencyHistory ?? [])}
                    {...((pingResult?.latencyMs ?? device.tunnelLatencyMs) !== undefined
                      ? { latestMs: pingResult?.latencyMs ?? device.tunnelLatencyMs }
                      : {})}
                    width={96}
                    height={22}
                    showValue
                  />
                )}
              </CardContent>
            </Card>

            <Card className="gap-1.5 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <span className="text-xs text-muted-foreground">
                  {t.deviceDetail.policyModeLabel}
                </span>
              </CardHeader>
              <CardContent className="px-4">
                <div className="text-sm font-semibold">{t.modes[device.policy.mode]}</div>
                <p className="text-[11px] text-muted-foreground">
                  {device.policy.shellEnabled
                    ? ar
                      ? "الطرفية مفعلة"
                      : "Shell enabled"
                    : ar
                      ? "الطرفية معطلة"
                      : "Shell disabled"}
                </p>
              </CardContent>
            </Card>

            <Card className="gap-1.5 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <span className="text-xs text-muted-foreground">
                  {ar ? "الجلسات النشطة" : "Active sessions"}
                </span>
              </CardHeader>
              <CardContent className="px-4">
                <div className="text-2xl font-semibold tabular-nums">{device.activeSessionsCount}</div>
              </CardContent>
            </Card>

            <Card className="gap-1.5 py-4 shadow-none">
              <CardHeader className="px-4 pb-0">
                <span className="text-xs text-muted-foreground">
                  {ar ? "آخر نبضة" : "Last heartbeat"}
                </span>
              </CardHeader>
              <CardContent className="px-4">
                <div className="text-sm font-semibold tabular-nums">{heartbeatAgeLabel}</div>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {formatTimestamp(device.lastHeartbeatAt, locale)}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3 items-stretch">
            <Card className="gap-3 py-4 shadow-none lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between gap-2 px-5 pb-0">
                <div className="space-y-0.5">
                  <CardTitle className="text-sm font-semibold">
                    {ar ? "موارد المضيف الحية" : "Live host resources"}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {device.metrics
                      ? ar
                        ? `آخر قراءة: ${formatTimestamp(device.metrics.collectedAt, locale)}`
                        : `Last collected: ${formatTimestamp(device.metrics.collectedAt, locale)}`
                      : ar
                        ? "بانتظار نبضة من وكيل الجهاز تحمل قياسات الموارد."
                        : "Awaiting a live agent heartbeat carrying host telemetry."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={collectingMetrics || isRevoked}
                  className="min-h-[36px] shrink-0 whitespace-nowrap"
                  onClick={() => void handleCollectMetrics()}
                >
                  <RefreshCw
                    className={`size-3.5 ${collectingMetrics ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{ar ? "جمع الآن" : "Collect now"}</span>
                </Button>
              </CardHeader>
              <CardContent className="px-5">
                {device.metrics ? (
                  <div className="grid gap-5 sm:grid-cols-3 pt-1">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <Cpu className="size-3.5" aria-hidden="true" /> CPU
                        </span>
                        <span dir="ltr" className="font-mono font-semibold tabular-nums">
                          {device.metrics.cpuPercent}%
                          {device.metrics.cpuCores ? ` (${device.metrics.cpuCores}c)` : ""}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full rounded-full ${
                            device.metrics.cpuPercent >= 90
                              ? "bg-destructive"
                              : device.metrics.cpuPercent >= 75
                                ? "bg-amber-500"
                                : "bg-primary"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, device.metrics.cpuPercent))}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <MemoryStick className="size-3.5" aria-hidden="true" /> RAM
                        </span>
                        <span dir="ltr" className="font-mono font-semibold tabular-nums">
                          {device.metrics.memoryPercent}% · {(device.metrics.memoryUsedMb / 1024).toFixed(1)}/
                          {(device.metrics.memoryTotalMb / 1024).toFixed(1)} GB
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full rounded-full ${
                            device.metrics.memoryPercent >= 90
                              ? "bg-destructive"
                              : device.metrics.memoryPercent >= 75
                                ? "bg-amber-500"
                                : "bg-primary"
                          }`}
                          style={{
                            width: `${Math.min(100, Math.max(0, device.metrics.memoryPercent))}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <HardDrive className="size-3.5" aria-hidden="true" /> Disk (/)
                        </span>
                        <span dir="ltr" className="font-mono font-semibold tabular-nums">
                          {device.metrics.diskPercent !== undefined
                            ? `${device.metrics.diskPercent}%${
                                device.metrics.diskUsedGb !== undefined &&
                                device.metrics.diskTotalGb !== undefined
                                  ? ` · ${device.metrics.diskUsedGb}/${device.metrics.diskTotalGb} GB`
                                  : ""
                              }`
                            : "—"}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        {device.metrics.diskPercent !== undefined && (
                          <div
                            className={`h-full rounded-full ${
                              device.metrics.diskPercent >= 90
                                ? "bg-destructive"
                                : device.metrics.diskPercent >= 75
                                  ? "bg-amber-500"
                                  : "bg-primary"
                            }`}
                            style={{
                              width: `${Math.min(100, Math.max(0, device.metrics.diskPercent))}%`,
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed bg-muted/20 p-4 text-xs text-muted-foreground">
                    {ar
                      ? "لا توجد قياسات CPU أو RAM أو قرص محفوظة بعد. عند اتصال الوكيل ستُحدّث تلقائياً مع كل نبضة."
                      : "No host CPU, RAM, or disk readings recorded yet. Once connected, the agent sends them automatically on every heartbeat."}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="gap-3 py-4 shadow-none">
              <CardHeader className="px-5 pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm font-semibold">
                    {ar ? "تشخيص الاتصال" : "Connection diagnostics"}
                  </CardTitle>
                  <SemanticStatus
                    tone={connectionHealthy ? "success" : isRevoked ? "danger" : "warning"}
                    icon={connectionHealthy ? "check" : "alert"}
                    label={
                      connectionHealthy
                        ? ar
                          ? "سليم"
                          : "Healthy"
                        : isRevoked
                          ? ar
                            ? "ملغى"
                            : "Revoked"
                          : ar
                            ? "يتطلب الانتباه"
                            : "Needs attention"
                    }
                  />
                </div>
              </CardHeader>
              <CardContent className="px-5 space-y-3">
                <p className="text-xs leading-6 text-muted-foreground" role="status" aria-live="polite">
                  {connectionDiagnosis}
                </p>
                <dl className="space-y-1.5 border-t pt-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{ar ? "تاريخ التسجيل" : "Enrolled"}</dt>
                    <dd className="font-medium tabular-nums">{formatDate(device.enrolledAt, locale)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{ar ? "المهلة" : "Timeout"}</dt>
                    <dd className="font-medium tabular-nums">90s</dd>
                  </div>
                </dl>
                {!isRevoked && !connectionHealthy && (
                  <Link
                    href={buildDeviceSubPageHref(device.id, "settings")}
                    className="inline-flex text-xs font-medium text-primary hover:underline"
                  >
                    {ar ? "إصلاح اتصال الوكيل من الإعدادات" : "Repair agent credential in Settings"}
                  </Link>
                )}
              </CardContent>
            </Card>
          </div>



          {/* Agent Version & Release Updates */}
          {(() => {
            const isHostEmbedded = device.region === "local-host";
            const installed = versionCheck?.installedVersion ?? (device.agentVersion || "unknown");
            const latest = versionCheck?.latestVersion ?? releaseInfo?.latestVersion ?? "—";
            const comparison =
              versionCheck?.comparison ??
              (latest !== "—"
                ? compareClientAgentVersions(device.agentVersion, latest).comparison
                : "unknown");
            const updateAvailable = !isHostEmbedded && comparison === "outdated";
            const serverOrigin =
              versionCheck?.release?.serverUrl ??
              releaseInfo?.serverUrl ??
              (typeof window !== "undefined" ? window.location.origin : "https://shell.momken.com");
            const cliCmd =
              upgradeResult?.cliUpgradeCommand ??
              versionCheck?.cliUpgradeCommand ??
              `myshell upgrade --server ${serverOrigin}`;
            const installerCmd =
              upgradeResult?.installerUpgradeCommand ??
              versionCheck?.installerUpgradeCommand ??
              `curl -fsSL ${serverOrigin}/install/remote-linux.sh | sh`;
            const matchingArtifacts = (versionCheck?.release?.artifacts ?? releaseInfo?.artifacts ?? []).filter(
              (a) => a.platform === device.platform,
            );

            return (
              <Card className="gap-3 py-4 shadow-none">
                <CardHeader className="flex flex-col gap-3 px-5 pb-0 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <CardTitle className="text-sm font-semibold">
                        {ar ? "إصدار وكيل الجهاز والتحديثات" : "Client agent version & updates"}
                      </CardTitle>
                      <SemanticStatus
                        tone={
                          isHostEmbedded
                            ? "neutral"
                            : updateAvailable
                              ? "warning"
                              : comparison === "up-to-date" || comparison === "ahead"
                                ? "success"
                                : "neutral"
                        }
                        icon={
                          isHostEmbedded
                            ? "check"
                            : updateAvailable
                              ? "alert"
                              : comparison === "up-to-date" || comparison === "ahead"
                                ? "check"
                                : "offline"
                        }
                        label={
                          isHostEmbedded
                            ? ar
                              ? "مدمج مع المضيف"
                              : "Host-embedded"
                            : updateAvailable
                              ? ar
                                ? "يتوفر تحديث"
                                : "Update available"
                              : comparison === "up-to-date"
                                ? ar
                                  ? "محدث"
                                  : "Up to date"
                                : comparison === "ahead"
                                  ? ar
                                    ? "إصدار أحدث"
                                    : "Ahead"
                                  : ar
                                    ? "غير محدد"
                                    : "Unknown"
                        }
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {isHostEmbedded
                        ? ar
                          ? "وكيل الخادم المحلي مدمج مع المنصة ويُدار تلقائياً مع تحديثات الخادم."
                          : "The local host agent runs embedded inside the server runtime and updates with the platform."
                        : updateAvailable
                          ? ar
                            ? `إصدار أحدث متاح للتثبيت المباشر عبر الويب (${installed} ← ${latest}).`
                            : `A newer client release is ready to install from the web (${installed} -> ${latest}).`
                          : ar
                            ? "قارن الإصدار المثبت على الجهاز مع أحدث إصدار رسمي أو نفّذ الترقية عن بُعد."
                            : "Compare the installed client agent against the latest server release or upgrade remotely."}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={checkingVersion || isRevoked}
                      onClick={() => void handleCheckAgentVersion()}
                      className="min-h-[36px] whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`size-3.5 ${checkingVersion ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      <span>
                        {checkingVersion
                          ? ar
                            ? "جارٍ الفحص..."
                            : "Checking..."
                          : ar
                            ? "فحص الإصدار"
                            : "Check version"}
                      </span>
                    </Button>
                    {!isHostEmbedded && (
                      <Button
                        type="button"
                        variant={updateAvailable ? "default" : "outline"}
                        size="sm"
                        disabled={upgradingAgent || isRevoked}
                        onClick={() => void handleUpgradeAgent()}
                        className="min-h-[36px] whitespace-nowrap"
                      >
                        {upgradingAgent ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="size-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {upgradingAgent
                            ? ar
                              ? "جارٍ الترقية..."
                              : "Upgrading..."
                            : updateAvailable
                              ? ar
                                ? `ترقية إلى v${latest}`
                                : `Upgrade to v${latest}`
                              : ar
                                ? "ترقية من الويب"
                                : "Upgrade from web"}
                        </span>
                      </Button>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="px-5 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                    <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 space-y-0.5">
                      <div className="text-muted-foreground">
                        {ar ? "الإصدار المثبت" : "Installed version"}
                      </div>
                      <div dir="ltr" className="font-mono text-sm font-semibold tabular-nums">
                        v{installed}
                      </div>
                      {versionCheck && (
                        <div className="text-[11px] text-muted-foreground">
                          {versionCheck.source === "live-tunnel"
                            ? ar
                              ? "تم التحقق عبر النفق الحي"
                              : "Verified via live tunnel"
                            : ar
                              ? "من آخر نبضة مسجلة"
                              : "From last recorded heartbeat"}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 space-y-0.5">
                      <div className="text-muted-foreground">
                        {ar ? "أحدث إصدار متاح" : "Latest client release"}
                      </div>
                      <div dir="ltr" className="font-mono text-sm font-semibold tabular-nums">
                        {latest === "—" ? "—" : `v${latest}`}
                      </div>
                      {releaseInfo?.releasedAt && (
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {formatDate(releaseInfo.releasedAt, locale)}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 space-y-0.5">
                      <div className="text-muted-foreground">
                        {ar ? "حالة التوافق" : "Release channel"}
                      </div>
                      <div className="text-sm font-semibold">
                        {isHostEmbedded
                          ? ar
                            ? "Node مدمج"
                            : "Embedded Node"
                          : device.liveTunnelConnected
                            ? ar
                              ? "ترقية فورية متاحة"
                              : "Web upgrade ready"
                            : ar
                              ? "يتطلب CLI أو النفق الحي"
                              : "CLI / tunnel required"}
                      </div>
                      {matchingArtifacts.length > 0 && !isHostEmbedded && (
                        <div dir="ltr" className="text-[11px] text-muted-foreground font-mono truncate">
                          {matchingArtifacts.map((a) => a.arch).join(" · ")}
                        </div>
                      )}
                    </div>
                  </div>

                  {upgradeResult?.ok && upgradeResult.status === "upgraded" && (
                    <div
                      role="status"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                        <span>
                          {ar
                            ? `تمت الترقية بنجاح من v${upgradeResult.previousVersion} إلى v${upgradeResult.targetVersion}`
                            : `Upgraded successfully from v${upgradeResult.previousVersion} to v${upgradeResult.targetVersion}`}
                        </span>
                      </div>
                      {upgradeResult.artifact && (
                        <span dir="ltr" className="font-mono text-[11px] opacity-85">
                          {upgradeResult.artifact}
                        </span>
                      )}
                    </div>
                  )}

                  {!isHostEmbedded && (!device.liveTunnelConnected || upgradeResult?.status === "offline") && (
                    <div className="rounded-lg border border-dashed bg-muted/25 p-3 space-y-2 text-xs">
                      <p className="font-medium text-foreground">
                        {ar
                          ? "ترقية يدوية عبر الطرفية (عندما يكون النفق الحي غير متصل):"
                          : "Manual terminal upgrade (when the live tunnel is offline):"}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2">
                        <code dir="ltr" className="font-mono text-[11px] text-muted-foreground break-all select-all">
                          {cliCmd}
                        </code>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleCopyUpgradeCommand("cli", cliCmd)}
                          className="h-7 px-2 shrink-0"
                        >
                          {copiedUpgradeCmd === "cli" ? (
                            <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{ar ? "نسخ" : "Copy"}</span>
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2">
                        <code dir="ltr" className="font-mono text-[11px] text-muted-foreground break-all select-all">
                          {installerCmd}
                        </code>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleCopyUpgradeCommand("installer", installerCmd)}
                          className="h-7 px-2 shrink-0"
                        >
                          {copiedUpgradeCmd === "installer" ? (
                            <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{ar ? "نسخ" : "Copy"}</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })()}

          <DeviceSkillsCard device={device} />

          {/* Recent Activity Preview */}
          <Card className="gap-3 py-4 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-2 px-5 pb-0">
              <CardTitle className="text-sm font-semibold">
                {t.deviceDetail.activityTitle}
              </CardTitle>
              <Link
                href={buildDeviceSubPageHref(device.id, "activity")}
                className="text-xs font-medium text-primary hover:underline whitespace-nowrap shrink-0"
              >
                {ar ? "عرض كل النشاط" : "View all activity"}
              </Link>
            </CardHeader>
            <CardContent className="px-0">
              {auditLoading ? (
                <p role="status" className="px-5 py-6 text-center text-xs text-muted-foreground">
                  {t.deviceDetail.activityLoading}
                </p>
              ) : auditEvents.length === 0 ? (
                <p className="px-5 py-6 text-center text-xs text-muted-foreground">
                  {t.deviceDetail.activityEmpty}
                </p>
              ) : (
                <div className="divide-y">
                  {auditEvents.slice(0, 5).map((event) => (
                    <div
                      key={event.id}
                      className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          <span>{event.action}</span>
                          <span aria-hidden="true" className="text-muted-foreground">·</span>
                          <span
                            className={`text-xs ${
                              event.decision === "permitted"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-destructive"
                            }`}
                          >
                            {t.statusLabels[event.decision]}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {event.toolGroup} · {t.risks[event.risk]} · {event.actor}
                        </p>
                      </div>
                      <time
                        className="shrink-0 text-xs text-muted-foreground tabular-nums"
                        dateTime={event.timestamp}
                      >
                        {formatTimestamp(event.timestamp, locale)}
                      </time>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}



      {/* SUB-PAGE: POLICY */}
      {subPage === "policy" && (
        <div className="space-y-4">
          <Card className="py-5 shadow-none">
            <CardContent className="px-5">
              <TrustSlider
                value={device.trustLevel ?? null}
                inheritedLevel={workspaceTrustLevel}
                allowInherit
                disabled={isRevoked}
                saving={savingTrust}
                title={ar ? "مستوى ثقة الذكاء الاصطناعي لهذا الجهاز" : "Device AI Trust Level"}
                description={
                  ar
                    ? "يتجاوز إعداد مساحة العمل لهذا الجهاز فقط عند اختيار مستوى مخصص."
                    : "Overrides the workspace default for this device only when a custom level is selected."
                }
                onChange={(next) => void handleSaveTrustLevel(next)}
              />
            </CardContent>
          </Card>

        <div className="grid gap-4 lg:grid-cols-2 items-stretch">
          <Card className="gap-4 py-5 shadow-none">
            <CardHeader className="px-5 pb-0">
              <CardTitle className="text-base font-semibold">{t.inspector.title}</CardTitle>
              <p className="text-xs text-muted-foreground">{t.inspector.subtitle}</p>
            </CardHeader>
            <CardContent className="space-y-4 px-5">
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
                    <Label
                      htmlFor="detail-shell-switch"
                      className="text-xs font-medium cursor-pointer"
                    >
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
                <div className="flex items-center justify-between">
                  <Label htmlFor="detail-allowed-paths" className="text-xs font-medium">
                    {t.inspector.allowedPathsLabel}
                  </Label>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={isRevoked}
                      onClick={() => {
                        const current = allowedPathsText.split("\n").map(s => s.trim()).filter(Boolean);
                        if (!current.includes("/app/applet")) {
                          setAllowedPathsText([...current, "/app/applet"].join("\n"));
                        }
                      }}
                      className="text-primary hover:underline"
                    >
                      + /app/applet
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      disabled={isRevoked}
                      onClick={() => {
                        const current = allowedPathsText.split("\n").map(s => s.trim()).filter(Boolean);
                        if (!current.includes("/")) {
                          setAllowedPathsText([...current, "/"].join("\n"));
                        }
                      }}
                      className="text-primary hover:underline"
                    >
                      + / (Allow All)
                    </button>
                  </div>
                </div>
                <textarea
                  id="detail-allowed-paths"
                  rows={4}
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
                        className={`min-h-[38px] px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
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
                onClick={() => void handleSavePolicy()}
                disabled={savingPolicy || isRevoked}
                className="min-h-[42px]"
              >
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>{t.actions.savePolicy}</span>
              </Button>
            </CardContent>
          </Card>

          <Card className="gap-4 py-5 shadow-none">
            <CardHeader className="px-5 pb-0">
              <CardTitle className="text-base font-semibold">{t.inspector.simulatorTitle}</CardTitle>
              <p className="text-xs text-muted-foreground">{t.inspector.simulatorDesc}</p>
            </CardHeader>
            <CardContent className="space-y-4 px-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="detail-sim-risk" className="text-xs font-medium">
                    {ar ? "مستوى الخطورة" : "Operation risk"}
                  </Label>
                  <Select value={simRisk} onValueChange={(v) => setSimRisk(v as OperationRisk)}>
                    <SelectTrigger id="detail-sim-risk" className="min-h-[42px] w-full">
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

                <div className="flex items-end">
                  <div className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 min-h-[42px]">
                    <Label
                      htmlFor="detail-sim-approval"
                      className="text-xs font-medium cursor-pointer"
                    >
                      {t.inspector.grantApproval}
                    </Label>
                    <Switch
                      id="detail-sim-approval"
                      checked={simApproval}
                      onCheckedChange={setSimApproval}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="detail-sim-path" className="text-xs font-medium">
                  {t.deviceDetail.activityPath}
                </Label>
                <Input
                  id="detail-sim-path"
                  dir="ltr"
                  value={simPath}
                  onChange={(e) => setSimPath(e.target.value)}
                  placeholder={t.inspector.pathPlaceholder}
                  className="min-h-[42px] font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="detail-sim-command" className="text-xs font-medium">
                  {t.deviceDetail.activityCommand}
                </Label>
                <Input
                  id="detail-sim-command"
                  dir="ltr"
                  value={simCommand}
                  onChange={(e) => setSimCommand(e.target.value)}
                  placeholder={t.inspector.commandPlaceholder}
                  className="min-h-[42px] font-mono text-xs"
                />
              </div>

              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleEvaluate()}
                disabled={evaluating}
                className="min-h-[42px]"
              >
                <Play className="size-4" aria-hidden="true" />
                <span>{t.actions.evaluateAction}</span>
              </Button>

              {simResult && (
                <div
                  role="status"
                  className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs ${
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
                    <div>
                      {reasonText(simResult.reason)} (
                      <code dir="ltr" className="font-mono">
                        {simResult.reason}
                      </code>
                      )
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
        </div>
      )}

      {/* SUB-PAGE: ACTIVITY */}
      {subPage === "activity" && (
        <Card className="gap-4 py-5 shadow-none">
          <CardHeader className="flex flex-col gap-3 px-5 pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base font-semibold">
                {t.deviceDetail.activityTitle}
              </CardTitle>
              <p className="text-xs text-muted-foreground">{t.deviceDetail.activityDescription}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={auditLoading}
              onClick={() => void fetchAudit(device.id)}
              className="min-h-[38px] shrink-0 whitespace-nowrap"
            >
              <RefreshCw
                className={`size-3.5 ${auditLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{t.actions.refresh}</span>
            </Button>
          </CardHeader>

          <CardContent className="space-y-4 px-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="relative md:col-span-2">
                <Search
                  className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder={ar ? "ابحث في الإجراءات أو الأوامر أو المسارات..." : "Search actions, commands, or paths..."}
                  className="min-h-[40px] ps-9"
                />
              </div>

              <Select
                value={auditRisk}
                onValueChange={(value) => setAuditRisk(value as typeof auditRisk)}
              >
                <SelectTrigger aria-label={t.filters.riskFilterLabel} className="min-h-[40px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.filters.all}</SelectItem>
                  {RISK_OPTIONS.map((risk) => (
                    <SelectItem key={risk} value={risk}>
                      {t.risks[risk]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={auditDecision}
                onValueChange={(value) => setAuditDecision(value as typeof auditDecision)}
              >
                <SelectTrigger aria-label={t.filters.decisionFilterLabel} className="min-h-[40px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t.filters.all}</SelectItem>
                  <SelectItem value="permitted">{t.statusLabels.permitted}</SelectItem>
                  <SelectItem value="denied">{t.statusLabels.denied}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
              <span>
                {filteredAuditEvents.length} / {auditEvents.length} {t.filters.results}
              </span>
              {(auditSearch || auditRisk !== "all" || auditDecision !== "all") && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAuditSearch("");
                    setAuditRisk("all");
                    setAuditDecision("all");
                  }}
                >
                  {t.actions.clearFilters}
                </Button>
              )}
            </div>

            {auditLoading ? (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                {t.deviceDetail.activityLoading}
              </p>
            ) : auditError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-muted-foreground"
              >
                {t.deviceDetail.activityError}
              </div>
            ) : filteredAuditEvents.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t.deviceDetail.activityEmpty}
              </p>
            ) : (
              <ol className="divide-y rounded-lg border">
                {filteredAuditEvents.map((event) => (
                  <li key={event.id} className="p-4">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          <span>{event.action}</span>
                          <span aria-hidden="true" className="text-muted-foreground font-normal">
                            ·
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              event.decision === "permitted"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-destructive"
                            }`}
                          >
                            {t.statusLabels[event.decision]}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {event.toolGroup} · {t.risks[event.risk]} · {event.actor}
                        </p>
                      </div>
                      <time
                        className="shrink-0 text-xs text-muted-foreground tabular-nums"
                        dateTime={event.timestamp}
                      >
                        {formatTimestamp(event.timestamp, locale)}
                      </time>
                    </div>
                    <details className="mt-3 border-t pt-2 text-xs">
                      <summary className="min-h-[32px] cursor-pointer py-1 font-medium">
                        {t.deviceDetail.activityDetails}
                      </summary>
                      <dl className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
                        <div>
                          <dt className="text-muted-foreground">{t.table.reason}</dt>
                          <dd className="mt-0.5 break-words">{reasonText(event.reason)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">
                            {t.deviceDetail.activityLifecycle}
                          </dt>
                          <dd className="mt-0.5">{event.lifecycleState}</dd>
                        </div>
                        {event.command && (
                          <div className="sm:col-span-2">
                            <dt className="text-muted-foreground">
                              {t.deviceDetail.activityCommand}
                            </dt>
                            <dd
                              dir="ltr"
                              className="mt-0.5 break-all rounded bg-muted p-2 font-mono"
                            >
                              {event.command}
                            </dd>
                          </div>
                        )}
                        {event.path && (
                          <div className="sm:col-span-2">
                            <dt className="text-muted-foreground">
                              {t.deviceDetail.activityPath}
                            </dt>
                            <dd
                              dir="ltr"
                              className="mt-0.5 break-all rounded bg-muted p-2 font-mono"
                            >
                              {event.path}
                            </dd>
                          </div>
                        )}
                      </dl>
                    </details>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      )}

      {/* SUB-PAGE: SETTINGS */}
      {subPage === "settings" && (
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <Card className="py-5 shadow-none">
            <CardContent className="px-5">
              <DeviceManagementActions device={device} onUpdated={onUpdated} />
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card className="gap-3 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-sm font-semibold">
                  {ar ? "هوية الجهاز والاتصال" : "Device identity & connectivity"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 px-5 text-xs">
                <dl className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground shrink-0">{ar ? "معرّف الجهاز" : "Device ID"}</dt>
                    <dd dir="ltr" className="font-mono break-all text-end">{device.id}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t.deviceDetail.hostnameLabel}</dt>
                    <dd dir="ltr" className="font-mono">{device.hostname}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t.table.platform}</dt>
                    <dd>{t.filters[device.platform]}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t.deviceDetail.agentVersionLabel}</dt>
                    <dd dir="ltr" className="font-mono tabular-nums">v{device.agentVersion || "—"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{ar ? "المنطقة" : "Region"}</dt>
                    <dd>{device.region}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{ar ? "تاريخ التسجيل" : "Enrolled"}</dt>
                    <dd className="tabular-nums">{formatTimestamp(device.enrolledAt, locale)}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2 border-t pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopyId()}
                    className="min-h-[38px]"
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "نسخ معرّف الجهاز" : "Copy device ID"}</span>
                  </Button>
                  {!isRevoked && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={heartbeating}
                        onClick={() => void handleHeartbeat()}
                        className="min-h-[38px]"
                      >
                        <Activity className="size-3.5" aria-hidden="true" />
                        <span>{t.actions.sendHeartbeat}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={checkingVersion}
                        onClick={() => void handleCheckAgentVersion()}
                        className="min-h-[38px]"
                      >
                        <RefreshCw
                          className={`size-3.5 ${checkingVersion ? "animate-spin" : ""}`}
                          aria-hidden="true"
                        />
                        <span>{ar ? "فحص الإصدار" : "Check version"}</span>
                      </Button>
                      {device.region !== "local-host" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={upgradingAgent}
                          onClick={() => void handleUpgradeAgent()}
                          className="min-h-[38px]"
                        >
                          {upgradingAgent ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{ar ? "ترقية من الويب" : "Upgrade from web"}</span>
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="gap-3 py-5 shadow-none border-destructive/30">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-sm font-semibold text-destructive">
                  {ar ? "منطقة الخطر" : "Danger zone"}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  {isRevoked
                    ? ar
                      ? "تم إلغاء اعتماد هذا الجهاز. يمكنك حذفه نهائياً من الأسطول."
                      : "This device credential is revoked. You can permanently remove it from your fleet."
                    : ar
                      ? "إلغاء الجهاز يبطل وصول الوكيل فوراً ويقطع أي جلسة نشطة."
                      : "Revoking immediately invalidates the agent credential and terminates active access."}
                </p>
              </CardHeader>
              <CardContent className="px-5">
                {!isRevoked ? (
                  !confirmingRevoke ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmingRevoke(true)}
                      className="min-h-[40px] text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span>{t.actions.revokeDevice}</span>
                    </Button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={revoking}
                        onClick={() => void handleRevoke()}
                        className="min-h-[40px]"
                      >
                        {t.actions.confirmRevoke}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmingRevoke(false)}
                        className="min-h-[40px]"
                      >
                        {t.actions.cancel}
                      </Button>
                    </div>
                  )
                ) : (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                    className="min-h-[40px]"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    <span>{t.actions.deleteDevice}</span>
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

    </section>
  );
}
