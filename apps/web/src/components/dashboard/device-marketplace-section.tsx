"use client";

import * as React from "react";
import Link from "next/link";
import type {
  AppInstallationRecord,
  DeviceLocalDiscoveryReport,
  DeviceRecord,
  DiscoveredLocalService,
  MarketplaceInstallMode,
  MarketplaceItemType,
} from "@myshell/contracts";
import {
  Activity,
  Bot,
  Boxes,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileJson,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  ScanSearch,
  Search,
  Server,
  Sparkles,
  Square,
  Store,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import type { MarketplaceApp } from "@/components/dashboard/app-detail-sheet";
import { LocalMcpWizardDialog } from "@/components/dashboard/local-mcp-wizard-dialog";
import { MarketplaceInstallDialog } from "@/components/dashboard/marketplace-install-dialog";
import { SemanticStatus } from "@/components/dashboard/status-label";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface DeviceMarketplaceSectionProps {
  device: DeviceRecord;
}

const SAMPLE_MCP_SERVERS_JSON = `{
  "mcpServers": {
    "hexstrike-ai": {
      "command": "/opt/HexStrike-AI/hexstrike-env/bin/python",
      "args": [
        "/opt/HexStrike-AI/hexstrike_mcp.py",
        "--server",
        "http://127.0.0.1:8888"
      ]
    }
  }
}`;

const TYPE_META: Record<
  MarketplaceItemType,
  { en: string; ar: string; icon: typeof Server }
> = {
  agent: { en: "Agent", ar: "وكيل", icon: Bot },
  "mcp-server": { en: "MCP Server", ar: "خادم MCP", icon: Server },
  skill: { en: "Skill", ar: "مهارة", icon: Sparkles },
  extension: { en: "Extension", ar: "إضافة", icon: Boxes },
};

const MODE_LABEL: Record<MarketplaceInstallMode, { en: string; ar: string }> = {
  "local-device": { en: "Local Device", ar: "محلي" },
  "remote-mcp": { en: "Remote MCP", ar: "بعيد" },
  "agent-bundle": { en: "Agent Bundle", ar: "حزمة وكيل" },
  "skill-bundle": { en: "Skill Bundle", ar: "حزمة مهارة" },
};

export function DeviceMarketplaceSection({ device }: DeviceMarketplaceSectionProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [installations, setInstallations] = React.useState<AppInstallationRecord[]>([]);
  const [catalog, setCatalog] = React.useState<MarketplaceApp[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<{ id: string; action: string } | null>(null);
  const [recentlyAttachedAppId, setRecentlyAttachedAppId] = React.useState<string | null>(null);
  const highlightTimerRef = React.useRef<number | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [confirmDetachId, setConfirmDetachId] = React.useState<string | null>(null);

  // Filter attached items
  const [typeFilter, setTypeFilter] = React.useState<"all" | MarketplaceItemType>("all");
  const [search, setSearch] = React.useState("");

  // Attach from Marketplace picker modal
  const [showPicker, setShowPicker] = React.useState(false);
  const [pickerSearch, setPickerSearch] = React.useState("");
  const [pickerType, setPickerType] = React.useState<"all" | MarketplaceItemType>("all");
  const [installTargetApp, setInstallTargetApp] = React.useState<MarketplaceApp | null>(null);

  // Local MCP auto-discovery + mcpServers JSON import
  const [showDiscovery, setShowDiscovery] = React.useState(false);
  const [discoveryMode, setDiscoveryMode] = React.useState<"scan" | "json">("scan");
  const [configJson, setConfigJson] = React.useState(SAMPLE_MCP_SERVERS_JSON);
  const [scanning, setScanning] = React.useState(false);
  const [attachingSlug, setAttachingSlug] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<DeviceLocalDiscoveryReport | null>(null);
  const [showWizard, setShowWizard] = React.useState(false);

  // Tool invocation preview inside expanded card
  const [invokeTool, setInvokeTool] = React.useState<Record<string, string>>({});
  const [invokeArgs, setInvokeArgs] = React.useState<Record<string, string>>({});
  const [invokeOutput, setInvokeOutput] = React.useState<Record<string, string>>({});

  const isRevoked = device.status === "revoked";

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [instRes, mktRes] = await Promise.all([
        authFetch(`/v1/apps/installed?deviceId=${encodeURIComponent(device.id)}`, {
          cache: "no-store",
        }),
        authFetch("/v1/apps/marketplace", { cache: "no-store" }),
      ]);
      if (instRes.ok) {
        const data = (await instRes.json()) as { installations?: AppInstallationRecord[] };
        setInstallations(Array.isArray(data.installations) ? data.installations : []);
      }
      if (mktRes.ok) {
        const data = (await mktRes.json()) as { apps?: MarketplaceApp[] };
        setCatalog(Array.isArray(data.apps) ? data.apps : []);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل عناصر السوق لهذا الجهاز." : "Unable to load device Marketplace items.");
    } finally {
      setLoading(false);
    }
  }, [device.id, ar]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  React.useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const flashAttachedItem = React.useCallback((appId?: string) => {
    if (!appId) return;
    setRecentlyAttachedAppId(appId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setRecentlyAttachedAppId(null);
      highlightTimerRef.current = null;
    }, 2800);
  }, []);

  const filteredInstallations = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return installations.filter((item) => {
      if (typeFilter !== "all" && (item.itemType ?? "mcp-server") !== typeFilter) return false;
      if (!q) return true;
      const hay = `${item.itemName ?? ""} ${item.itemSlug ?? ""} ${item.appId} ${item.endpointUrl ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [installations, typeFilter, search]);

  const pickerItems = React.useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return catalog.filter((item) => {
      const t = item.itemType ?? "mcp-server";
      if (pickerType !== "all" && t !== pickerType) return false;
      if (!q) return true;
      return `${item.name} ${item.id} ${item.description} ${item.category}`.toLowerCase().includes(q);
    });
  }, [catalog, pickerSearch, pickerType]);

  const stats = React.useMemo(() => {
    const active = installations.filter((i) => i.enabled).length;
    const exposed = installations.filter((i) => i.enabled && i.exposeViaMcp).length;
    const tools = installations.reduce((acc, i) => acc + (i.discoveredTools?.length ?? 0), 0);
    const prompts = installations.reduce((acc, i) => acc + (i.promptsCount ?? 0), 0);
    const resources = installations.reduce((acc, i) => acc + (i.resourcesCount ?? 0), 0);
    return { total: installations.length, active, exposed, tools, prompts, resources };
  }, [installations]);

  const handleToggleField = async (
    inst: AppInstallationRecord,
    patch: { enabled?: boolean; exposeViaMcp?: boolean },
  ) => {
    setBusyId(inst.id);
    try {
      const res = await authFetch(`/v1/apps/installations/${encodeURIComponent(inst.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error("patch-failed");
      await loadData();
    } catch {
      toast.error(ar ? "تعذر تحديث الإعداد." : "Could not update installation.");
    } finally {
      setBusyId(null);
    }
  };

  const handleLifecycleAction = async (
    inst: AppInstallationRecord,
    action: "install" | "start" | "stop" | "restart" | "health" | "discover" | "logs",
  ) => {
    const labelName = inst.itemName ?? inst.appId;
    const toastId = toast.loading(
      ar
        ? `جارٍ تنفيذ "${action}" لـ "${labelName}"...`
        : `Running "${action}" on ${labelName}...`,
    );
    setBusyId(inst.id);
    setBusyAction({ id: inst.id, action });
    try {
      const res = await authFetch(
        `/v1/apps/installations/${encodeURIComponent(inst.id)}/action`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        reason?: string;
        output?: string;
      };
      if (!res.ok || !data.allowed) {
        toast.error(
          data.reason === "device-agent-offline"
            ? ar
              ? "وكيل الجهاز غير متصل حالياً."
              : "Device agent tunnel is offline."
            : data.reason ?? (ar ? "تعذر تنفيذ الإجراء." : "Action failed."),
          { id: toastId },
        );
      } else {
        toast.success(
          ar ? `تم تنفيذ "${action}" بنجاح على ${device.name}` : `"${action}" completed on ${device.name}`,
          {
            id: toastId,
            description: ar ? labelName : `${labelName} updated.`,
          },
        );
        if (action === "install") {
          flashAttachedItem(inst.appId);
        }
        if (action === "logs" || action === "discover") {
          setExpandedId(inst.id);
        }
      }
      await loadData();
    } catch {
      toast.error(
        ar ? "تعذر الاتصال بالخادم." : "Unable to reach the server.",
        { id: toastId },
      );
    } finally {
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleInvokeTool = async (inst: AppInstallationRecord) => {
    const toolName = (invokeTool[inst.id] ?? inst.discoveredTools?.[0]?.toolName ?? "").trim();
    if (!toolName) {
      toast.error(ar ? "اختر أداة أولاً." : "Select a tool first.");
      return;
    }
    let parsedArgs: Record<string, unknown> = {};
    const rawArgs = (invokeArgs[inst.id] ?? "{}").trim();
    if (rawArgs) {
      try {
        parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
      } catch {
        toast.error(ar ? "صيغة JSON للمعاملات غير صحيحة." : "Invalid JSON arguments.");
        return;
      }
    }
    setBusyId(inst.id);
    try {
      const res = await authFetch(
        `/v1/apps/installations/${encodeURIComponent(inst.id)}/invoke`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toolName, arguments: parsedArgs }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        reason?: string;
        output?: string;
      };
      setInvokeOutput((prev) => ({
        ...prev,
        [inst.id]: data.output ?? data.reason ?? (res.ok ? "ok" : "failed"),
      }));
      if (res.ok && data.allowed) {
        toast.success(ar ? "تم تنفيذ الأداة." : "Tool invoked.");
      } else {
        toast.error(data.reason ?? (ar ? "فشل تنفيذ الأداة." : "Tool invocation failed."));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDetach = async (installationId: string) => {
    setBusyId(installationId);
    try {
      const res = await authFetch(
        `/v1/apps/installations/${encodeURIComponent(installationId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("delete-failed");
      setConfirmDetachId(null);
      toast.success(ar ? "تمت إزالة العنصر من الجهاز." : "Detached item from device.");
      await loadData();
    } catch {
      toast.error(ar ? "تعذر إزالة العنصر." : "Could not detach item.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRunDiscovery = async (mode: "scan" | "json") => {
    setScanning(true);
    setDiscoveryMode(mode);
    setShowDiscovery(true);
    try {
      const res = await authFetch(
        `/v1/apps/devices/${encodeURIComponent(device.id)}/discover-local`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mode === "json" ? { configJson } : {}),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        reason?: string;
        report?: DeviceLocalDiscoveryReport;
      };
      if (!res.ok || !data.allowed || !data.report) {
        setReport(null);
        toast.error(
          data.reason === "device-agent-offline"
            ? ar
              ? "وكيل الجهاز غير متصل. استخدم استيراد mcpServers JSON."
              : "Device agent tunnel is offline. Use mcpServers JSON import instead."
            : data.reason ?? (ar ? "تعذر فحص الجهاز." : "Discovery failed."),
        );
        return;
      }
      setReport(data.report);
      toast.success(
        ar
          ? `تم اكتشاف ${data.report.discovered.length} خادم MCP محلي.`
          : `Found ${data.report.discovered.length} local MCP server${data.report.discovered.length === 1 ? "" : "s"}.`,
      );
    } catch {
      toast.error(ar ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setScanning(false);
    }
  };

  const handleAttachDiscovered = async (svc: DiscoveredLocalService) => {
    const toastId = toast.loading(
      ar
        ? `جارٍ إرفاق "${svc.name}" بالجهاز "${device.name}"...`
        : `Attaching "${svc.name}" to ${device.name}...`,
      {
        description: ar
          ? "يتم حفظ إعدادات خادم MCP المحلي وتفعيل إتاحته."
          : "Saving local MCP server configuration and exposing via MyShell MCP.",
      },
    );
    setAttachingSlug(svc.slug);
    try {
      const res = await authFetch(
        `/v1/apps/devices/${encodeURIComponent(device.id)}/attach-local`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug: svc.slug,
            name: svc.name,
            description: svc.summary || `Local MCP server discovered from ${svc.sourceLabel}`,
            localConfig: {
              sourceType: "local",
              transport: svc.transport,
              ...(svc.localPath ? { localPath: svc.localPath } : {}),
              ...(svc.command ? { command: svc.command } : {}),
              ...(svc.args?.length ? { args: svc.args } : {}),
              ...(svc.mcpCommand ? { mcpCommand: svc.mcpCommand } : {}),
              ...(svc.mcpArgs?.length ? { mcpArgs: svc.mcpArgs } : {}),
              ...(svc.httpHost ? { httpHost: svc.httpHost } : {}),
              ...(svc.httpPort ? { httpPort: svc.httpPort } : {}),
              ...(svc.healthPath ? { healthPath: svc.healthPath } : {}),
              ...(svc.mcpEndpointPath ? { mcpEndpointPath: svc.mcpEndpointPath } : {}),
              ...(svc.suggestedEnvKeys?.length ? { suggestedEnvKeys: svc.suggestedEnvKeys } : {}),
            },
            exposeViaMcp: true,
            defaultRisk: "write",
          }),
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? "attach-failed");
      }
      const data = (await res.json().catch(() => ({}))) as { appId?: string };
      toast.success(
        ar
          ? `تم إرفاق "${svc.name}" بالجهاز "${device.name}"`
          : `Attached "${svc.name}" to ${device.name}`,
        {
          id: toastId,
          duration: 4500,
          description: ar
            ? "متاح الآن للنماذج عبر خادم MyShell MCP."
            : "Now available to connected AI models via MyShell MCP.",
        },
      );
      setReport((prev) =>
        prev
          ? {
              ...prev,
              discovered: prev.discovered.map((d) =>
                d.slug === svc.slug ? { ...d, alreadyConfigured: true } : d,
              ),
            }
          : prev,
      );
      flashAttachedItem(data.appId ?? svc.slug);
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : ar ? "تعذر إرفاق الخادم." : "Could not attach server.",
        { id: toastId },
      );
    } finally {
      setAttachingSlug(null);
    }
  };

  const statusTone = (status: AppInstallationRecord["status"]) => {
    if (status === "running" || status === "installed") return "success" as const;
    if (status === "error") return "danger" as const;
    if (status === "pending-approval" || status === "installing") return "warning" as const;
    return "neutral" as const;
  };

  return (
    <div className="space-y-6" dir={dir}>
      {/* Flat KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-xl border bg-card sm:grid-cols-4 sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse">
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "العناصر المرفقة" : "Attached Items"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.total}</p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "نشط" : "Enabled"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.active}</p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "متاح عبر MyShell MCP" : "Exposed via MCP"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.exposed}</p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {ar ? "أدوات · أوامر · موارد" : "Tools · Prompts · Res"}
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums">
            {stats.tools} · {stats.prompts} · {stats.resources}
          </p>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={isRevoked}
            onClick={() => setShowPicker(true)}
            className="min-h-9 gap-1.5"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{ar ? "إرفاق من السوق" : "Attach from Marketplace"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRevoked}
            onClick={() => setShowWizard(true)}
            className="min-h-9 gap-1.5"
          >
            <Terminal className="size-4" aria-hidden="true" />
            <span>{ar ? "ربط ملف تنفيذي MCP" : "Link Local Binary"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRevoked || scanning}
            onClick={() => void handleRunDiscovery("scan")}
            className="min-h-9 gap-1.5"
          >
            <ScanSearch className="size-4" aria-hidden="true" />
            <span>{ar ? "فحص MCP المحلي" : "Scan Local MCP"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isRevoked}
            onClick={() => {
              setDiscoveryMode("json");
              setShowDiscovery((prev) => (discoveryMode === "json" ? !prev : true));
            }}
            className="min-h-9 gap-1.5"
          >
            <FileJson className="size-4" aria-hidden="true" />
            <span>{ar ? "استيراد mcpServers JSON" : "Import mcpServers JSON"}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void loadData()}
            className="min-h-9 gap-1.5"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </Button>
          <Button asChild type="button" size="sm" variant="ghost" className="min-h-9 gap-1.5">
            <Link href="/apps">
              <Store className="size-3.5" aria-hidden="true" />
              <span>{ar ? "فتح السوق الكامل" : "Full Marketplace"}</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* Discovery / mcpServers JSON Import Panel */}
      {showDiscovery && (
        <Card className="shadow-none">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold">
                {discoveryMode === "json"
                  ? ar
                    ? "استيراد إعداد mcpServers JSON (مثل HexStrike-AI)"
                    : "Import Local mcpServers JSON (e.g., HexStrike-AI)"
                  : ar
                    ? "اكتشاف خوادم MCP المحلية على هذا الجهاز"
                    : "Local MCP Discovery on This Device"}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "الصق إعداد mcpServers بصيغة JSON أو افحص ملفات الإعداد والمنافذ المحلية تلقائياً."
                  : "Paste any mcpServers stdio/HTTP JSON block or scan local configs and loopback ports."}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={discoveryMode === "scan" ? "secondary" : "ghost"}
                onClick={() => setDiscoveryMode("scan")}
                className="h-8 text-xs"
              >
                {ar ? "فحص الجهاز" : "Live Scan"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={discoveryMode === "json" ? "secondary" : "ghost"}
                onClick={() => setDiscoveryMode("json")}
                className="h-8 text-xs"
              >
                {ar ? "لصق JSON" : "Paste JSON"}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {discoveryMode === "json" && (
              <div className="space-y-2">
                <Label htmlFor="mcp-servers-json-input" className="text-xs">
                  mcpServers JSON
                </Label>
                <textarea
                  id="mcp-servers-json-input"
                  dir="ltr"
                  rows={8}
                  value={configJson}
                  onChange={(e) => setConfigJson(e.target.value)}
                  className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs outline-none focus-visible:border-ring"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowDiscovery(false)}
                  >
                    {ar ? "إغلاق" : "Close"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={scanning || !configJson.trim()}
                    onClick={() => void handleRunDiscovery("json")}
                  >
                    {scanning && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                    <span>{ar ? "تحليل واكتشاف" : "Parse Servers"}</span>
                  </Button>
                </div>
              </div>
            )}

            {scanning && (
              <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3.5" role="status" aria-live="polite">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
                  <span>{ar ? "جارٍ تحليل خوادم MCP المحلية..." : "Scanning local MCP configurations..."}</span>
                </div>
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
                  <motion.div
                    className="absolute inset-y-0 w-1/3 rounded-full bg-primary"
                    initial={{ x: "-100%" }}
                    animate={{ x: "300%" }}
                    transition={{ repeat: Number.POSITIVE_INFINITY, duration: 1.15, ease: "easeInOut" }}
                  />
                </div>
              </div>
            )}

            {report && !scanning && (
              <div className="space-y-3 border-t pt-3">
                {report.discovered.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {ar
                      ? "لم يتم العثور على خوادم MCP محلية مطابقة."
                      : "No local MCP servers were discovered."}
                  </p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {report.discovered.map((svc) => (
                      <div
                        key={svc.id}
                        className={`relative flex flex-col gap-3 overflow-hidden p-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                          attachingSlug === svc.slug
                            ? "bg-primary/5"
                            : svc.alreadyConfigured
                              ? "bg-emerald-500/5"
                              : ""
                        }`}
                      >
                        {attachingSlug === svc.slug && (
                          <motion.div
                            className="absolute inset-x-0 bottom-0 h-0.5 bg-primary"
                            initial={{ scaleX: 0, transformOrigin: "left" }}
                            animate={{ scaleX: [0, 0.7, 1], opacity: [0.6, 1, 0.6] }}
                            transition={{ repeat: Number.POSITIVE_INFINITY, duration: 1.2, ease: "easeInOut" }}
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                            <span>{svc.name}</span>
                            <span className="text-xs text-muted-foreground font-mono">
                              · {svc.transport}
                              {svc.httpPort ? ` · :${svc.httpPort}` : ""}
                            </span>
                          </div>
                          <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right">
                            {[svc.command, ...(svc.args ?? [])].filter(Boolean).join(" ") ||
                              svc.localPath ||
                              svc.sourceLabel}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={svc.alreadyConfigured ? "outline" : "default"}
                          disabled={svc.alreadyConfigured || attachingSlug === svc.slug}
                          onClick={() => void handleAttachDiscovered(svc)}
                          className={`shrink-0 ${
                            svc.alreadyConfigured
                              ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                              : ""
                          }`}
                        >
                          {attachingSlug === svc.slug ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : svc.alreadyConfigured ? (
                            <motion.span
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={{ type: "spring", stiffness: 400, damping: 20 }}
                              className="inline-flex"
                            >
                              <Check className="size-3.5" aria-hidden="true" />
                            </motion.span>
                          ) : (
                            <Plus className="size-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {attachingSlug === svc.slug
                              ? ar
                                ? "جارٍ الإرفاق..."
                                : "Attaching..."
                              : svc.alreadyConfigured
                                ? ar
                                  ? "مرفق مسبقاً"
                                  : "Attached"
                                : ar
                                  ? "إرفاق بالجهاز"
                                  : "Attach to Device"}
                          </span>
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Filter Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={ar ? "تصفية النوع" : "Filter by item type"}>
          {(
            [
              ["all", ar ? "الكل" : "All"],
              ["agent", ar ? "الوكلاء" : "Agents"],
              ["mcp-server", ar ? "خوادم MCP" : "MCP Servers"],
              ["skill", ar ? "المهارات" : "Skills"],
              ["extension", ar ? "الإضافات" : "Extensions"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTypeFilter(id)}
              className={`min-h-8 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                typeFilter === id
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث في العناصر المرفقة..." : "Filter attached items..."}
            className="min-h-9 ps-8 text-xs"
          />
        </div>
      </div>

      {/* Attached Items List */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="h-24 animate-pulse rounded-xl border bg-muted/30" />
          ))}
        </div>
      ) : filteredInstallations.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-10 text-center">
          <Store className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              {installations.length === 0
                ? ar
                  ? "لا توجد عناصر من السوق مرفقة بهذا الجهاز بعد"
                  : "No Marketplace items attached to this device yet"
                : ar
                  ? "لا توجد عناصر مطابقة للبحث"
                  : "No attached items match your filters"}
            </p>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "أرفق وكلاء، خوادم MCP محلية أو بعيدة، أو مهارات ليصل إليها النموذج عبر خادم MyShell MCP."
                : "Attach agents, local or remote MCP servers, or skills so connected models can access them via MyShell MCP."}
            </p>
          </div>
          {!isRevoked && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button type="button" size="sm" onClick={() => setShowPicker(true)}>
                <Plus className="size-4" aria-hidden="true" />
                <span>{ar ? "إرفاق من السوق" : "Attach from Marketplace"}</span>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setShowWizard(true)}>
                <Terminal className="size-4" aria-hidden="true" />
                <span>{ar ? "ربط ملف تنفيذي MCP" : "Link Local Binary"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setDiscoveryMode("json");
                  setShowDiscovery(true);
                }}
              >
                <FileJson className="size-4" aria-hidden="true" />
                <span>{ar ? "استيراد mcpServers JSON" : "Import JSON"}</span>
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          <AnimatePresence initial={false}>
            {filteredInstallations.map((inst) => {
              const itemType = inst.itemType ?? "mcp-server";
              const meta = TYPE_META[itemType];
              const Icon = meta.icon;
              const isLocal = inst.installMode === "local-device";
              const busy = busyId === inst.id;
              const expanded = expandedId === inst.id;
              const tools = inst.discoveredTools ?? [];
              const isRecentlyAttached =
                recentlyAttachedAppId !== null &&
                (inst.appId === recentlyAttachedAppId || inst.itemSlug === recentlyAttachedAppId);

              return (
                <motion.div
                  key={inst.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: "easeOut" }}
                  className={`p-4 space-y-3 transition-colors duration-500 ${
                    isRecentlyAttached ? "bg-emerald-500/8 ring-1 ring-inset ring-emerald-500/35" : ""
                  }`}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/30 text-primary">
                        <Icon className="size-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {inst.itemName ?? inst.appId}
                        </span>
                        <SemanticStatus
                          tone={statusTone(inst.status)}
                          icon={
                            inst.status === "running" || inst.status === "installed"
                              ? "check"
                              : inst.status === "error"
                                ? "alert"
                                : "offline"
                          }
                          label={inst.status}
                        />
                      </div>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
                        <span>{ar ? meta.ar : meta.en}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ar ? MODE_LABEL[inst.installMode].ar : MODE_LABEL[inst.installMode].en}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {tools.length} {ar ? "أداة" : "tools"}
                        </span>
                        {(inst.promptsCount ?? 0) > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {inst.promptsCount} {ar ? "أمر" : "prompts"}
                            </span>
                          </>
                        )}
                        {(inst.resourcesCount ?? 0) > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {inst.resourcesCount} {ar ? "مورد" : "resources"}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{inst.defaultRisk}</span>
                      </p>
                      {(inst.endpointUrl || inst.localConfig?.command) && (
                        <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right">
                          {inst.localConfig?.command
                            ? [inst.localConfig.command, ...(inst.localConfig.args ?? [])].join(" ")
                            : inst.endpointUrl}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                      <Switch
                        checked={inst.enabled}
                        disabled={busy}
                        onCheckedChange={(checked) => void handleToggleField(inst, { enabled: checked })}
                      />
                      <span>{ar ? "مفعّل" : "On"}</span>
                    </label>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                      <Switch
                        checked={inst.exposeViaMcp}
                        disabled={busy}
                        onCheckedChange={(checked) => void handleToggleField(inst, { exposeViaMcp: checked })}
                      />
                      <span>MCP</span>
                    </label>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setExpandedId(expanded ? null : inst.id)}
                      className="h-8 gap-1 text-xs"
                    >
                      {expanded ? (
                        <ChevronUp className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{ar ? "تفاصيل" : "Manage"}</span>
                    </Button>

                    {confirmDetachId === inst.id ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void handleDetach(inst.id)}
                          className="h-8 text-xs"
                        >
                          {ar ? "تأكيد" : "Confirm"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDetachId(null)}
                          className="h-8 text-xs"
                        >
                          {ar ? "إلغاء" : "Cancel"}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        aria-label={ar ? "إزالة من الجهاز" : "Detach from device"}
                        onClick={() => setConfirmDetachId(inst.id)}
                        className="h-8 px-2 text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>

                {inst.lastError && (
                  <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-1.5 font-mono text-[11px] text-destructive">
                    {inst.lastError}
                  </p>
                )}

                {expanded && (
                  <div className="space-y-4 border-t pt-4">
                    {/* Local MCP Lifecycle Controls */}
                    {isLocal && (
                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            ["install", ar ? "تثبيت" : "Install", Plus],
                            ["start", ar ? "تشغيل" : "Start", Play],
                            ["stop", ar ? "إيقاف" : "Stop", Square],
                            ["restart", ar ? "إعادة تشغيل" : "Restart", RotateCw],
                            ["health", ar ? "فحص الصحة" : "Health", Activity],
                            ["discover", ar ? "اكتشاف الأدوات" : "Discover Tools", Wrench],
                            ["logs", ar ? "السجلات" : "Logs", Terminal],
                          ] as const
                        ).map(([action, label, ActIcon]) => {
                          const actionRunning =
                            busyAction?.id === inst.id && busyAction.action === action;
                          return (
                            <Button
                              key={action}
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy || isRevoked}
                              onClick={() => void handleLifecycleAction(inst, action)}
                              className="h-8 gap-1.5 text-xs"
                            >
                              {actionRunning ? (
                                <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                              ) : (
                                <ActIcon className="size-3.5" aria-hidden="true" />
                              )}
                              <span>{actionRunning ? (ar ? "جارٍ التنفيذ..." : `${label}...`) : label}</span>
                            </Button>
                          );
                        })}
                      </div>
                    )}

                    {/* Quick Tool Invocation */}
                    {tools.length > 0 && (
                      <div className="space-y-2.5 rounded-lg border bg-muted/15 p-3.5">
                        <p className="text-xs font-medium text-foreground">
                          {ar ? "أدوات MCP المكتشفة وتجربة الاستدعاء" : "Discovered MCP Tools"}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <select
                            value={invokeTool[inst.id] ?? tools[0]?.toolName ?? ""}
                            onChange={(e) =>
                              setInvokeTool((prev) => ({ ...prev, [inst.id]: e.target.value }))
                            }
                            className="h-9 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                          >
                            {tools.map((tool) => (
                              <option key={tool.namespacedName} value={tool.toolName}>
                                {tool.toolName} ({tool.risk})
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy || isRevoked}
                            onClick={() => void handleInvokeTool(inst)}
                            className="h-9"
                          >
                            <Play className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "تشغيل الأداة" : "Invoke Tool"}</span>
                          </Button>
                        </div>
                        <textarea
                          dir="ltr"
                          rows={2}
                          value={invokeArgs[inst.id] ?? "{}"}
                          onChange={(e) =>
                            setInvokeArgs((prev) => ({ ...prev, [inst.id]: e.target.value }))
                          }
                          className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
                        />
                        {invokeOutput[inst.id] && (
                          <pre dir="ltr" className="max-h-40 overflow-auto rounded-md border bg-background p-2.5 font-mono text-[11px] whitespace-pre-wrap">
                            {invokeOutput[inst.id]}
                          </pre>
                        )}
                      </div>
                    )}

                    {/* Logs */}
                    {Array.isArray(inst.lastLogs) && inst.lastLogs.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">
                          {ar ? "أحدث السجلات" : "Recent Logs"}
                        </p>
                        <pre dir="ltr" className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2.5 font-mono text-[11px] whitespace-pre-wrap">
                          {inst.lastLogs.join("\n")}
                        </pre>
                      </div>
                    )}

                    <div className="flex items-center justify-end">
                      <Link
                        href={`/apps?toolkit=${encodeURIComponent(inst.appId)}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <span>{ar ? "فتح تفاصيل العنصر في السوق" : "Open item in Marketplace"}</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Attach from Marketplace Picker Dialog */}
      <Dialog open={showPicker} onOpenChange={setShowPicker}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" dir={dir}>
          <DialogHeader>
            <DialogTitle className="text-base">
              {ar ? `إرفاق عنصر من السوق إلى ${device.name}` : `Attach Marketplace Item to ${device.name}`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {ar
                ? "اختر وكيلاً أو خادم MCP محلي/بعيد أو مهارة أو إضافة لإرفاقها بهذا الجهاز."
                : "Choose an agent, local/remote MCP server, skill, or extension to install on this device."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["all", ar ? "الكل" : "All"],
                  ["agent", ar ? "وكلاء" : "Agents"],
                  ["mcp-server", ar ? "MCP" : "MCP Servers"],
                  ["skill", ar ? "مهارات" : "Skills"],
                  ["extension", ar ? "إضافات" : "Extensions"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPickerType(id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    pickerType === id
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder={ar ? "ابحث في السوق الموحد..." : "Search agents, MCP servers, skills..."}
                className="min-h-9 ps-9 text-xs"
              />
            </div>

            <div className="max-h-80 divide-y overflow-y-auto rounded-lg border">
              {pickerItems.slice(0, 40).map((item) => {
                const t = item.itemType ?? "mcp-server";
                const m = item.installMode ?? "remote-mcp";
                const alreadyAttached = installations.some((inst) => inst.appId === item.id);
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 p-3 hover:bg-muted/30"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {ar ? TYPE_META[t].ar : TYPE_META[t].en} · {ar ? MODE_LABEL[m].ar : MODE_LABEL[m].en}
                        {(item.actionsCount ?? 0) > 0 ? ` · ${item.actionsCount} tools` : ""}
                        {(item.promptsCount ?? 0) > 0 ? ` · ${item.promptsCount} prompts` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={alreadyAttached ? "outline" : "default"}
                      onClick={() => {
                        setShowPicker(false);
                        setInstallTargetApp(item);
                      }}
                      className="shrink-0 h-8 text-xs"
                    >
                      {alreadyAttached ? (ar ? "تحديث" : "Configure") : (ar ? "إرفاق" : "Attach")}
                    </Button>
                  </div>
                );
              })}
              {pickerItems.length === 0 && (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  {ar ? "لا توجد عناصر مطابقة." : "No matching Marketplace items."}
                </p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowPicker(false)}>
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Install Dialog locked to this device */}
      <MarketplaceInstallDialog
        app={installTargetApp}
        devices={[device]}
        defaultDeviceId={device.id}
        lockDevice
        onClose={() => setInstallTargetApp(null)}
        onInstalled={async (_devId, appId) => {
          flashAttachedItem(appId);
          await loadData();
        }}
      />

      {/* Local MCP Binary & Arguments Wizard */}
      <LocalMcpWizardDialog
        open={showWizard}
        device={device}
        onClose={() => setShowWizard(false)}
        onLinked={async (appId) => {
          flashAttachedItem(appId);
          await loadData();
        }}
      />
    </div>
  );
}
