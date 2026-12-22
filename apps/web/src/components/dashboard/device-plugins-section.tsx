"use client";

import * as React from "react";
import Link from "next/link";
import type {
  ApprovalRequestRecord,
  DeviceLocalDiscoveryReport,
  DevicePluginAuthMode,
  DevicePluginInstallStep,
  DevicePluginPrerequisiteReport,
  DevicePluginRecipe,
  DevicePluginRecord,
  DevicePluginSourceType,
  DevicePluginStatus,
  DevicePluginToolRecord,
  DevicePluginTransport,
  DeviceRecord,
  DiscoveredLocalService,
  OperationRisk,
  SecretVaultRecord,
} from "@myshell/contracts";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FolderOpen,
  KeyRound,
  Play,
  Plug,
  Plus,
  Radar,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface DevicePluginsSectionProps {
  device: DeviceRecord;
}

interface CustomHeaderDraft {
  name: string;
  value: string;
  vaultSecretId: string;
  keepExisting: boolean;
  maskedHint?: string;
}

interface EnvDraft {
  key: string;
  value: string;
  isSecret: boolean;
  vaultSecretId: string;
  keepExisting: boolean;
  maskedHint?: string;
}

interface PluginFormState {
  editingId: string | null;
  recipeId?: string;
  name: string;
  slug: string;
  description: string;
  sourceType: DevicePluginSourceType;
  sourceUrl: string;
  sourceRef: string;
  packageSpec: string;
  localPath: string;
  transport: DevicePluginTransport;
  installSteps: DevicePluginInstallStep[];
  command: string;
  argsText: string;
  workingSubdir: string;
  httpHost: string;
  httpPort: string;
  healthPath: string;
  mcpCommand: string;
  mcpArgsText: string;
  mcpEndpointPath: string;
  defaultRisk: OperationRisk;
  exposeViaMcp: boolean;
  authMode: DevicePluginAuthMode;
  bearerToken: string;
  bearerVaultSecretId: string;
  apiKeyName: string;
  apiKeyIn: "header" | "query";
  apiKey: string;
  apiKeyVaultSecretId: string;
  basicUsername: string;
  basicPassword: string;
  basicVaultSecretId: string;
  customHeaders: CustomHeaderDraft[];
  envEntries: EnvDraft[];
}

function emptyFormState(): PluginFormState {
  return {
    editingId: null,
    name: "",
    slug: "",
    description: "",
    sourceType: "local",
    sourceUrl: "",
    sourceRef: "main",
    packageSpec: "",
    localPath: "",
    transport: "stdio-mcp",
    installSteps: [],
    command: "",
    argsText: "",
    workingSubdir: "",
    httpHost: "127.0.0.1",
    httpPort: "",
    healthPath: "/health",
    mcpCommand: "",
    mcpArgsText: "",
    mcpEndpointPath: "/mcp",
    defaultRisk: "write",
    exposeViaMcp: true,
    authMode: "none",
    bearerToken: "",
    bearerVaultSecretId: "",
    apiKeyName: "X-API-Key",
    apiKeyIn: "header",
    apiKey: "",
    apiKeyVaultSecretId: "",
    basicUsername: "",
    basicPassword: "",
    basicVaultSecretId: "",
    customHeaders: [],
    envEntries: [],
  };
}

function formFromRecipe(recipe: DevicePluginRecipe): PluginFormState {
  return {
    editingId: null,
    recipeId: recipe.id,
    name: recipe.name,
    slug: recipe.id,
    description: recipe.descriptionEn,
    sourceType: recipe.sourceType,
    sourceUrl: recipe.repoUrl ?? "",
    sourceRef: recipe.defaultBranch ?? "main",
    packageSpec: "",
    localPath: "",
    transport: recipe.transport,
    installSteps: recipe.installSteps.map((s) => ({ ...s, args: [...s.args] })),
    command: recipe.command ?? "",
    argsText: recipe.args.join("\n"),
    workingSubdir: recipe.workingSubdir ?? "",
    httpHost: recipe.httpHost || "127.0.0.1",
    httpPort: recipe.httpPort ? String(recipe.httpPort) : "",
    healthPath: recipe.healthPath || "/health",
    mcpCommand: recipe.mcpCommand ?? "",
    mcpArgsText: recipe.mcpArgs.join("\n"),
    mcpEndpointPath: recipe.mcpEndpointPath || "/mcp",
    defaultRisk: recipe.defaultRisk,
    exposeViaMcp: true,
    authMode: recipe.defaultAuthMode,
    bearerToken: "",
    bearerVaultSecretId: "",
    apiKeyName: "X-API-Key",
    apiKeyIn: "header",
    apiKey: "",
    apiKeyVaultSecretId: "",
    basicUsername: "",
    basicPassword: "",
    basicVaultSecretId: "",
    customHeaders: [],
    envEntries: recipe.suggestedEnvKeys.map((key) => ({
      key,
      value: "",
      isSecret: /key|token|secret|pass/i.test(key),
      vaultSecretId: "",
      keepExisting: false,
    })),
  };
}

function formFromDiscoveredService(item: DiscoveredLocalService): PluginFormState {
  const customHeaders: CustomHeaderDraft[] = item.headerNames
    .filter((name) => {
      const lower = name.toLowerCase();
      if (item.detectedAuthMode === "bearer" && lower === "authorization") return false;
      if (item.detectedAuthMode === "api-key" && (lower === "x-api-key" || lower === "api-key")) return false;
      return true;
    })
    .map((name) => ({
      name,
      value: "",
      vaultSecretId: "",
      keepExisting: false,
    }));

  return {
    editingId: null,
    ...(item.matchedRecipeId ? { recipeId: item.matchedRecipeId } : {}),
    name: item.name,
    slug: item.slug,
    description: item.summary ?? `Auto-discovered from ${item.sourceLabel}`,
    sourceType: "local",
    sourceUrl: "",
    sourceRef: "main",
    packageSpec: "",
    localPath: item.localPath ?? "",
    transport: item.transport,
    installSteps: [],
    command: item.command ?? "",
    argsText: item.args.join("\n"),
    workingSubdir: "",
    httpHost: item.httpHost || "127.0.0.1",
    httpPort: item.httpPort ? String(item.httpPort) : "",
    healthPath: item.healthPath || "/health",
    mcpCommand: item.mcpCommand ?? "",
    mcpArgsText: (item.mcpArgs ?? []).join("\n"),
    mcpEndpointPath: item.mcpEndpointPath || "/mcp",
    defaultRisk: item.matchedRecipeId === "hexstrike-ai" ? "privileged" : "read",
    exposeViaMcp: true,
    authMode: item.detectedAuthMode,
    bearerToken: "",
    bearerVaultSecretId: "",
    apiKeyName: "X-API-Key",
    apiKeyIn: "header",
    apiKey: "",
    apiKeyVaultSecretId: "",
    basicUsername: "",
    basicPassword: "",
    basicVaultSecretId: "",
    customHeaders,
    envEntries: item.suggestedEnvKeys.map((key) => ({
      key,
      value: "",
      isSecret: /key|token|secret|pass/i.test(key),
      vaultSecretId: "",
      keepExisting: false,
    })),
  };
}

function formFromPlugin(plugin: DevicePluginRecord): PluginFormState {
  return {
    editingId: plugin.id,
    ...(plugin.recipeId ? { recipeId: plugin.recipeId } : {}),
    name: plugin.name,
    slug: plugin.slug,
    description: plugin.description,
    sourceType: plugin.sourceType,
    sourceUrl: plugin.sourceUrl ?? "",
    sourceRef: plugin.sourceRef ?? "main",
    packageSpec: plugin.packageSpec ?? "",
    localPath: plugin.localPath ?? "",
    transport: plugin.transport,
    installSteps: plugin.installSteps.map((s) => ({ ...s, args: [...s.args] })),
    command: plugin.command ?? "",
    argsText: plugin.args.join("\n"),
    workingSubdir: plugin.workingSubdir ?? "",
    httpHost: plugin.httpHost || "127.0.0.1",
    httpPort: plugin.httpPort ? String(plugin.httpPort) : "",
    healthPath: plugin.healthPath || "/health",
    mcpCommand: plugin.mcpCommand ?? "",
    mcpArgsText: plugin.mcpArgs.join("\n"),
    mcpEndpointPath: plugin.mcpEndpointPath || "/mcp",
    defaultRisk: plugin.defaultRisk,
    exposeViaMcp: plugin.exposeViaMcp,
    authMode: plugin.auth.mode,
    bearerToken: "",
    bearerVaultSecretId: plugin.auth.tokenVaultSecretId ?? "",
    apiKeyName: plugin.auth.apiKeyName ?? "X-API-Key",
    apiKeyIn: plugin.auth.apiKeyIn ?? "header",
    apiKey: "",
    apiKeyVaultSecretId: plugin.auth.apiKeyVaultSecretId ?? "",
    basicUsername: plugin.auth.basicUsername ?? "",
    basicPassword: "",
    basicVaultSecretId: plugin.auth.basicPasswordVaultSecretId ?? "",
    customHeaders: (plugin.auth.customHeaders ?? []).map((h) => ({
      name: h.name,
      value: "",
      vaultSecretId: h.vaultSecretId ?? "",
      keepExisting: h.hasValue,
      ...(h.maskedHint ? { maskedHint: h.maskedHint } : {}),
    })),
    envEntries: plugin.env.map((e) => ({
      key: e.key,
      value: e.isSecret ? "" : (e.value ?? ""),
      isSecret: e.isSecret,
      vaultSecretId: e.vaultSecretId ?? "",
      keepExisting: e.isSecret && e.hasValue,
      ...(e.maskedHint ? { maskedHint: e.maskedHint } : {}),
    })),
  };
}

function splitArgsLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function StatusDisplay({ status, ar }: { status: DevicePluginStatus; ar: boolean }) {
  switch (status) {
    case "running":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
          <span className="relative flex size-2.5 shrink-0 items-center justify-center" aria-hidden="true">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/75 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2 rounded-full bg-success" />
          </span>
          <span>{ar ? "يعمل" : "Running"}</span>
        </span>
      );
    case "installed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-info">
          <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{ar ? "مثبّت" : "Installed"}</span>
        </span>
      );
    case "pending-approval":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning">
          <Clock className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{ar ? "بانتظار الموافقة" : "Pending approval"}</span>
        </span>
      );
    case "installing":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-info">
          <RefreshCw className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>{ar ? "جارٍ التثبيت" : "Installing"}</span>
        </span>
      );
    case "error":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{ar ? "خطأ" : "Error"}</span>
        </span>
      );
    case "stopped":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Square className="size-3 shrink-0" aria-hidden="true" />
          <span>{ar ? "متوقف" : "Stopped"}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Plug className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{ar ? "غير مثبّت" : "Not installed"}</span>
        </span>
      );
  }
}

export function DevicePluginsSection({ device }: DevicePluginsSectionProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [plugins, setPlugins] = React.useState<DevicePluginRecord[]>([]);
  const [recipes, setRecipes] = React.useState<DevicePluginRecipe[]>([]);
  const [vaultSecrets, setVaultSecrets] = React.useState<SecretVaultRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = React.useState<ApprovalRequestRecord[]>([]);
  const [prereqReports, setPrereqReports] = React.useState<Record<string, DevicePluginPrerequisiteReport>>({});
  const [liveTunnel, setLiveTunnel] = React.useState<boolean>(Boolean(device.liveTunnelConnected));
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");

  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "running" | "stopped" | "attention">("all");

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [showRecipes, setShowRecipes] = React.useState(false);
  const [showDiscovery, setShowDiscovery] = React.useState(false);
  const [discovering, setDiscovering] = React.useState(false);
  const [discoveryReport, setDiscoveryReport] = React.useState<DeviceLocalDiscoveryReport | null>(null);
  const [discoveryError, setDiscoveryError] = React.useState("");
  const [showJsonImport, setShowJsonImport] = React.useState(false);
  const [importJsonText, setImportJsonText] = React.useState("");
  const [importingJson, setImportingJson] = React.useState(false);
  const [showEditor, setShowEditor] = React.useState(false);
  const [form, setForm] = React.useState<PluginFormState>(emptyFormState);
  const [saving, setSaving] = React.useState(false);
  const [actionBusy, setActionBusy] = React.useState<string | null>(null);

  const [testingTool, setTestingTool] = React.useState<DevicePluginToolRecord | null>(null);
  const [testArgsJson, setTestArgsJson] = React.useState("{}");
  const [testOutput, setTestOutput] = React.useState<string | null>(null);
  const [testError, setTestError] = React.useState<string | null>(null);
  const [testingBusy, setTestingBusy] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [pluginsRes, recipesRes, vaultRes, approvalsRes] = await Promise.all([
        authFetch(`/v1/devices/${encodeURIComponent(device.id)}/plugins`, { cache: "no-store" }),
        authFetch("/v1/plugin-recipes", { cache: "no-store" }),
        authFetch("/v1/vault", { cache: "no-store" }),
        authFetch("/v1/approvals?status=pending", { cache: "no-store" }),
      ]);
      if (!pluginsRes.ok) throw new Error(ar ? "تعذر تحميل الإضافات." : "Failed to load device plugins.");
      const pData = (await pluginsRes.json()) as {
        plugins?: DevicePluginRecord[];
        liveTunnelConnected?: boolean;
      };
      const list = Array.isArray(pData.plugins) ? pData.plugins : [];
      setPlugins(list);
      setLiveTunnel(Boolean(pData.liveTunnelConnected));
      setSelectedId((prev) => (prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? null)));

      if (recipesRes.ok) {
        const rData = (await recipesRes.json()) as { recipes?: DevicePluginRecipe[] };
        setRecipes(Array.isArray(rData.recipes) ? rData.recipes : []);
      }
      if (vaultRes.ok) {
        const vData = (await vaultRes.json()) as { secrets?: SecretVaultRecord[] };
        setVaultSecrets(Array.isArray(vData.secrets) ? vData.secrets : []);
      }
      if (approvalsRes.ok) {
        const aData = (await approvalsRes.json()) as { approvals?: ApprovalRequestRecord[] };
        setPendingApprovals(Array.isArray(aData.approvals) ? aData.approvals : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "تعذر تحميل الإضافات." : "Failed to load plugins.");
    } finally {
      setLoading(false);
    }
  }, [device.id, ar]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredPlugins = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return plugins.filter((p) => {
      if (statusFilter === "running" && p.status !== "running") return false;
      if (statusFilter === "stopped" && p.status !== "stopped" && p.status !== "installed" && p.status !== "not-installed") {
        return false;
      }
      if (statusFilter === "attention" && p.status !== "error" && p.status !== "pending-approval") {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.transport.toLowerCase().includes(q) ||
        (p.recipeId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [plugins, search, statusFilter]);

  const selectedPlugin = React.useMemo(
    () => plugins.find((p) => p.id === selectedId) ?? null,
    [plugins, selectedId],
  );

  const openRecipe = (recipe: DevicePluginRecipe) => {
    setForm(formFromRecipe(recipe));
    setShowRecipes(false);
    setShowEditor(true);
  };

  const openCustomEditor = () => {
    setForm(emptyFormState());
    setShowRecipes(false);
    setShowEditor(true);
  };

  const openEditPlugin = (plugin: DevicePluginRecord) => {
    setForm(formFromPlugin(plugin));
    setShowEditor(true);
  };

  const handleDiscoverLocal = async () => {
    setShowDiscovery(true);
    setDiscovering(true);
    setDiscoveryError("");
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/discover`,
        { method: "POST" },
      );
      const data = (await res.json()) as {
        allowed?: boolean;
        reason?: string;
        report?: DeviceLocalDiscoveryReport;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || (ar ? "تعذر فحص الجهاز المحلي." : "Failed to scan local device."));
      }
      if (!data.allowed || !data.report) {
        const msg =
          data.reason === "device-offline" || data.reason === "live-tunnel-required"
            ? ar
              ? "الجهاز غير متصل حالياً عبر نفق الوكيل. شغّل موصل الجهاز أولاً ثم أعد المحاولة."
              : "Device agent tunnel is offline. Start the connector agent on the device, then rescan."
            : data.reason || (ar ? "تعذر إكمال الاكتشاف." : "Discovery could not complete.");
        setDiscoveryError(msg);
        setDiscoveryReport(null);
        return;
      }
      setDiscoveryReport(data.report);
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : ar ? "تعذر فحص الجهاز المحلي." : "Local discovery failed.",
      );
    } finally {
      setDiscovering(false);
    }
  };

  const handleImportDiscoveryJson = async () => {
    const trimmed = importJsonText.trim();
    if (!trimmed) {
      setDiscoveryError(ar ? "ألصق إعدادات mcpServers بصيغة JSON أولاً." : "Paste a valid mcpServers JSON config first.");
      return;
    }
    setImportingJson(true);
    setDiscoveryError("");
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/discover`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mcpConfigJson: trimmed }),
        },
      );
      const data = (await res.json()) as {
        allowed?: boolean;
        reason?: string;
        report?: DeviceLocalDiscoveryReport;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || (ar ? "تعذر قراءة ملف JSON." : "Failed to parse local MCP JSON."));
      }
      if (!data.allowed || !data.report) {
        throw new Error(data.reason || (ar ? "تعذر تحليل JSON." : "Could not import MCP config JSON."));
      }
      const imported = data.report;
      setDiscoveryReport((prev) => {
        if (!prev) return imported;
        const merged = [...imported.discovered];
        const seenKeys = new Set(
          merged.map((entry) =>
            entry.httpPort
              ? `${entry.matchedRecipeId || entry.slug}:port:${entry.httpPort}`
              : `${entry.slug}:cmd:${entry.command ?? ""}:${entry.args.join(" ")}`,
          ),
        );
        for (const existing of prev.discovered) {
          const key = existing.httpPort
            ? `${existing.matchedRecipeId || existing.slug}:port:${existing.httpPort}`
            : `${existing.slug}:cmd:${existing.command ?? ""}:${existing.args.join(" ")}`;
          if (!seenKeys.has(key)) {
            merged.push(existing);
            seenKeys.add(key);
          }
        }
        return {
          scannedAt: imported.scannedAt,
          discovered: merged,
          runtimes: prev.runtimes.length > 0 ? prev.runtimes : imported.runtimes,
          configSourcesChecked: [
            ...imported.configSourcesChecked,
            ...prev.configSourcesChecked.filter((c) => c.path !== "pasted-mcp-config.json"),
          ],
          warnings: imported.warnings,
        };
      });
      if (imported.discovered.length > 0) {
        setShowJsonImport(false);
        toast.success(
          ar
            ? `تم تحميل ${imported.discovered.length} خادم MCP من إعدادات JSON.`
            : `Loaded ${imported.discovered.length} MCP server(s) from JSON config.`,
        );
      }
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : ar ? "تعذر قراءة إعدادات JSON." : "Failed to import JSON.",
      );
    } finally {
      setImportingJson(false);
    }
  };

  const openDiscoveredSetup = (item: DiscoveredLocalService) => {
    setForm(formFromDiscoveredService(item));
    setShowDiscovery(false);
    setShowEditor(true);
    if (item.detectedAuthMode !== "none" || item.suggestedEnvKeys.length > 0 || item.headerNames.length > 0) {
      toast.info(
        ar
          ? "تمت تعبئة الإعدادات المكتشفة — أدخل مفاتيح أو رموز المصادقة المطلوبة ثم احفظ."
          : "Pre-filled discovered settings — enter any required auth tokens or env values and save.",
      );
    }
  };

  const handleQuickAttachDiscovered = async (item: DiscoveredLocalService) => {
    const needsSecret =
      item.detectedAuthMode !== "none" ||
      item.suggestedEnvKeys.some((k) => /key|token|secret|pass/i.test(k));
    if (needsSecret) {
      openDiscoveredSetup(item);
      return;
    }
    const hasLocalDetails = Boolean(
      item.command || item.mcpCommand || item.localPath || item.httpPort,
    );
    if (item.matchedRecipeId === "hexstrike-ai" && !hasLocalDetails) {
      setShowDiscovery(false);
      await handleOneClickInstallRecipe("hexstrike-ai", "HexStrike-AI");
      return;
    }
    setActionBusy(`attach:${item.id}`);
    try {
      const payload = {
        ...(item.matchedRecipeId ? { recipeId: item.matchedRecipeId } : {}),
        name: item.name,
        slug: item.slug,
        description: item.summary ?? `Auto-discovered from ${item.sourceLabel}`,
        sourceType: "local" as const,
        ...(item.localPath ? { localPath: item.localPath } : {}),
        transport: item.transport,
        ...(item.command ? { command: item.command } : {}),
        args: item.args,
        ...(item.mcpCommand ? { mcpCommand: item.mcpCommand } : {}),
        ...(item.mcpArgs && item.mcpArgs.length > 0 ? { mcpArgs: item.mcpArgs } : {}),
        httpHost: item.httpHost || "127.0.0.1",
        ...(item.httpPort ? { httpPort: item.httpPort } : {}),
        healthPath: item.healthPath || "/health",
        mcpEndpointPath: item.mcpEndpointPath || "/mcp",
        defaultRisk: item.matchedRecipeId === "hexstrike-ai" ? ("privileged" as const) : ("read" as const),
        exposeViaMcp: true,
        auth: { mode: "none" as const },
        env: item.suggestedEnvKeys.map((key) => ({
          key,
          isSecret: /key|token|secret|pass/i.test(key),
          keepExisting: false,
        })),
      };
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/plugins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { plugin?: DevicePluginRecord; error?: string };
      if (!res.ok || !data.plugin) {
        throw new Error(data.error || (ar ? "تعذر ربط الخدمة." : "Failed to attach service."));
      }
      toast.success(
        ar
          ? `تم ربط ${data.plugin.name} وتجهيز أدوات MCP.`
          : `Attached ${data.plugin.name} with MCP gateway exposure enabled.`,
      );
      setDiscoveryReport((prev) =>
        prev
          ? {
              ...prev,
              discovered: prev.discovered.map((entry) =>
                entry.id === item.id ? { ...entry, alreadyConfigured: true } : entry,
              ),
            }
          : prev,
      );
      await loadData();
      setSelectedId(data.plugin.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر ربط الخدمة." : "Attach failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const hasHexStrikeInstalled = React.useMemo(
    () => plugins.some((p) => p.recipeId === "hexstrike-ai" || p.slug === "hexstrike-ai"),
    [plugins],
  );

  const handleOneClickInstallRecipe = async (recipeId: string, label?: string) => {
    setActionBusy(`recipe:${recipeId}`);
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/install-recipe`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recipeId, autoInstall: true }),
        },
      );
      const data = (await res.json()) as {
        plugin?: DevicePluginRecord;
        install?: {
          status?: string;
          approvalRequired?: boolean;
          approvalRequestId?: string;
          reason?: string;
        };
        error?: string;
      };
      if (!res.ok || !data.plugin) {
        throw new Error(
          data.error || (ar ? "تعذر تثبيت الوصفة." : "Failed to install plugin recipe."),
        );
      }
      const pluginName = label || data.plugin.name;
      if (data.install?.approvalRequired) {
        toast.info(
          ar
            ? `تمت إضافة ${pluginName} مع الأدوات المسبقة — بانتظار موافقة التثبيت أدناه.`
            : `${pluginName} added with preset tools — approve installation inline below.`,
        );
      } else if (data.install?.status === "error" || data.install?.reason === "device-offline") {
        toast.info(
          ar
            ? `تمت إضافة ${pluginName} وتسمية أدواته. شغّل موصل الجهاز لإكمال التثبيت.`
            : `${pluginName} configured with namespaced tools. Bring the device online to finish installing.`,
        );
      } else {
        toast.success(
          ar
            ? `تم تثبيت ${pluginName} وتفعيل أدواته في بوابة MCP.`
            : `${pluginName} installed with namespaced MCP tools.`,
        );
      }
      setShowRecipes(false);
      await loadData();
      setSelectedId(data.plugin.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر تثبيت الوصفة." : "Install failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      toast.error(ar ? "اسم الإضافة مطلوب." : "Plugin name is required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
        description: form.description.trim(),
        ...(form.recipeId ? { recipeId: form.recipeId } : {}),
        sourceType: form.sourceType,
        ...(form.sourceUrl.trim() ? { sourceUrl: form.sourceUrl.trim() } : {}),
        ...(form.sourceRef.trim() ? { sourceRef: form.sourceRef.trim() } : {}),
        ...(form.packageSpec.trim() ? { packageSpec: form.packageSpec.trim() } : {}),
        ...(form.localPath.trim() ? { localPath: form.localPath.trim() } : {}),
        transport: form.transport,
        installSteps: form.installSteps,
        ...(form.command.trim() ? { command: form.command.trim() } : {}),
        args: splitArgsLines(form.argsText),
        workingSubdir: form.workingSubdir.trim(),
        httpHost: form.httpHost.trim() || "127.0.0.1",
        ...(form.httpPort.trim() ? { httpPort: Number(form.httpPort.trim()) } : {}),
        healthPath: form.healthPath.trim() || "/health",
        ...(form.mcpCommand.trim() ? { mcpCommand: form.mcpCommand.trim() } : {}),
        mcpArgs: splitArgsLines(form.mcpArgsText),
        mcpEndpointPath: form.mcpEndpointPath.trim() || "/mcp",
        defaultRisk: form.defaultRisk,
        exposeViaMcp: form.exposeViaMcp,
        auth: {
          mode: form.authMode,
          ...(form.authMode === "bearer"
            ? {
                ...(form.bearerToken.trim() ? { bearerToken: form.bearerToken.trim() } : {}),
                ...(form.bearerVaultSecretId ? { tokenVaultSecretId: form.bearerVaultSecretId } : {}),
              }
            : {}),
          ...(form.authMode === "api-key"
            ? {
                apiKeyName: form.apiKeyName.trim() || "X-API-Key",
                apiKeyIn: form.apiKeyIn,
                ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
                ...(form.apiKeyVaultSecretId ? { apiKeyVaultSecretId: form.apiKeyVaultSecretId } : {}),
              }
            : {}),
          ...(form.authMode === "basic"
            ? {
                basicUsername: form.basicUsername.trim(),
                ...(form.basicPassword ? { basicPassword: form.basicPassword } : {}),
                ...(form.basicVaultSecretId ? { basicPasswordVaultSecretId: form.basicVaultSecretId } : {}),
              }
            : {}),
          customHeaders: form.customHeaders
            .filter((h) => h.name.trim())
            .map((h) => ({
              name: h.name.trim(),
              ...(h.value ? { value: h.value } : {}),
              ...(h.vaultSecretId ? { vaultSecretId: h.vaultSecretId } : {}),
              keepExisting: h.keepExisting && !h.value && !h.vaultSecretId,
            })),
        },
        env: form.envEntries
          .filter((e) => e.key.trim())
          .map((e) => ({
            key: e.key.trim(),
            isSecret: e.isSecret,
            ...(e.value ? { value: e.value } : {}),
            ...(e.vaultSecretId ? { vaultSecretId: e.vaultSecretId } : {}),
            keepExisting: e.keepExisting && !e.value && !e.vaultSecretId,
          })),
      };

      const url = form.editingId
        ? `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(form.editingId)}`
        : `/v1/devices/${encodeURIComponent(device.id)}/plugins`;
      const res = await authFetch(url, {
        method: form.editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { plugin?: DevicePluginRecord; error?: string };
      if (!res.ok || !data.plugin) {
        throw new Error(data.error || (ar ? "تعذر حفظ الإضافة." : "Failed to save plugin."));
      }
      toast.success(
        form.editingId
          ? ar ? "تم تحديث الإضافة بنجاح." : "Plugin updated."
          : ar ? "تمت إضافة الإضافة بنجاح." : "Plugin created.",
      );
      setShowEditor(false);
      await loadData();
      setSelectedId(data.plugin.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر حفظ الإضافة." : "Failed to save plugin.");
    } finally {
      setSaving(false);
    }
  };

  const refreshApprovals = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/approvals?status=pending", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { approvals?: ApprovalRequestRecord[] };
        setPendingApprovals(Array.isArray(data.approvals) ? data.approvals : []);
      }
    } catch {
      // Non-blocking refresh.
    }
  }, []);

  const handleResolveApproval = async (approvalId: string, decision: "approve" | "reject") => {
    setActionBusy(`approval:${approvalId}:${decision}`);
    try {
      const res = await authFetch(
        `/v1/approvals/${encodeURIComponent(approvalId)}/${decision}`,
        { method: "POST" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? (ar ? "تعذر تحديث الموافقة." : "Failed to resolve approval."));
      }
      toast.success(
        decision === "approve"
          ? ar
            ? "تمت الموافقة وإرسال أمر التنفيذ الموقّع للجهاز."
            : "Approved and dispatched with a short-lived signed token."
          : ar
            ? "تم رفض الطلب."
            : "Approval request rejected.",
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر تحديث الموافقة." : "Request failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleAction = async (
    plugin: DevicePluginRecord,
    action:
      | "install"
      | "start"
      | "stop"
      | "restart"
      | "health"
      | "check-prereqs"
      | "discover"
      | "logs"
      | "uninstall",
  ) => {
    setActionBusy(`${plugin.id}:${action}`);
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(plugin.id)}/actions/${action}`,
        { method: "POST" },
      );
      const data = (await res.json()) as {
        allowed?: boolean;
        reason?: string;
        approvalRequired?: boolean;
        approvalRequestId?: string;
        plugin?: DevicePluginRecord;
        prerequisites?: DevicePluginPrerequisiteReport;
        toolsDiscovered?: number;
        error?: string;
      };
      if (data.plugin) {
        setPlugins((prev) => prev.map((p) => (p.id === data.plugin!.id ? data.plugin! : p)));
      }
      if (data.prerequisites) {
        setPrereqReports((prev) => ({ ...prev, [plugin.id]: data.prerequisites! }));
      }
      if (data.approvalRequired) {
        await refreshApprovals();
        toast.info(
          ar
            ? `يتطلب الأمر موافقة أمنية (${data.approvalRequestId ?? "قيد الانتظار"}). يمكنك الموافقة أدناه.`
            : `Approval required (${data.approvalRequestId ?? "pending"}). Approve or deny below.`,
        );
      } else if (data.allowed) {
        toast.success(
          action === "discover"
            ? ar
              ? `تم اكتشاف ${data.toolsDiscovered ?? 0} أداة.`
              : `Discovered ${data.toolsDiscovered ?? 0} tools.`
            : action === "check-prereqs" && data.prerequisites
              ? data.prerequisites.allFound
                ? ar
                  ? "جميع المتطلبات متوفرة على الجهاز."
                  : "All prerequisite binaries found on device."
                : ar
                  ? "توجد متطلبات مفقودة — راجع القائمة أدناه."
                  : "Some prerequisites are missing — review below."
              : ar
                ? "اكتمل الإجراء بنجاح."
                : `Action ${action} completed.`,
        );
      } else {
        toast.error(
          ar
            ? `تعذر تنفيذ ${action}: ${data.reason ?? data.error ?? "غير متاح"}`
            : `Could not run ${action}: ${data.reason ?? data.error ?? "unavailable"}`,
        );
      }
    } catch {
      toast.error(ar ? "تعذر الاتصال بالخادم." : "Request failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleDelete = async (plugin: DevicePluginRecord) => {
    setActionBusy(`${plugin.id}:delete`);
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(plugin.id)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("delete-failed");
      toast.success(ar ? "تم حذف الإضافة." : "Plugin removed.");
      setSelectedId((prev) => (prev === plugin.id ? null : prev));
      await loadData();
    } catch {
      toast.error(ar ? "تعذر حذف الإضافة." : "Failed to remove plugin.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleMcp = async (plugin: DevicePluginRecord, checked: boolean) => {
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(plugin.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exposeViaMcp: checked }),
        },
      );
      const data = (await res.json()) as { plugin?: DevicePluginRecord };
      if (!res.ok || !data.plugin) throw new Error("update-failed");
      setPlugins((prev) => prev.map((p) => (p.id === data.plugin!.id ? data.plugin! : p)));
    } catch {
      toast.error(ar ? "تعذر تحديث إعداد MCP." : "Failed to update MCP exposure.");
    }
  };

  const handleToolUpdate = async (
    plugin: DevicePluginRecord,
    tool: DevicePluginToolRecord,
    patch: { enabled?: boolean; risk?: OperationRisk },
  ) => {
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(plugin.id)}/tools/${encodeURIComponent(tool.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      const data = (await res.json()) as { tool?: DevicePluginToolRecord };
      if (!res.ok || !data.tool) throw new Error("tool-update-failed");
      setPlugins((prev) =>
        prev.map((p) =>
          p.id !== plugin.id
            ? p
            : { ...p, tools: p.tools.map((t) => (t.id === tool.id ? data.tool! : t)) },
        ),
      );
    } catch {
      toast.error(ar ? "تعذر تحديث الأداة." : "Failed to update tool.");
    }
  };

  const handleInvokeTool = async () => {
    if (!selectedPlugin || !testingTool) return;
    setTestingBusy(true);
    setTestError(null);
    setTestOutput(null);
    try {
      const parsed = testArgsJson.trim() ? (JSON.parse(testArgsJson) as Record<string, unknown>) : {};
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/plugins/${encodeURIComponent(selectedPlugin.id)}/tools/${encodeURIComponent(testingTool.id)}/invoke`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ arguments: parsed }),
        },
      );
      const data = (await res.json()) as {
        allowed?: boolean;
        reason?: string;
        output?: string;
        approvalRequired?: boolean;
        approvalRequestId?: string;
      };
      if (data.approvalRequired) {
        setTestError(
          ar
            ? `يتطلب تنفيذ الأداة موافقة أمنية (${data.approvalRequestId ?? "pending"}).`
            : `Approval required (${data.approvalRequestId ?? "pending"}). Approve in Approvals queue.`,
        );
      } else if (data.allowed) {
        setTestOutput(data.output ?? "OK");
      } else {
        setTestError(data.reason ?? "Invocation failed");
      }
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Invalid JSON arguments");
    } finally {
      setTestingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Honest offline / tunnel warning */}
      {!liveTunnel && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-sm">
          <div className="flex items-start gap-2.5 text-warning">
            <ShieldAlert className="size-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              {ar
                ? "نفق الوكيل المحلي غير متصل حالياً. يمكنك حفظ الإعدادات والمصادقة الآن، لكن التثبيت والتشغيل واكتشاف الأدوات تتطلب اتصال الجهاز."
                : "The live agent tunnel is currently offline. You can configure plugins and authentication now, but install, start, health checks, and tool discovery require the device to be connected."}
            </span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadData()} className="shrink-0">
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </Button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "ابحث في الإضافات..." : "Search plugins..."}
              className="ps-9 h-9"
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-surface-sunken p-1 border border-border/70">
            {(
              [
                { id: "all", label: ar ? "الكل" : "All" },
                { id: "running", label: ar ? "يعمل" : "Running" },
                { id: "stopped", label: ar ? "متوقف / جاهز" : "Stopped" },
                { id: "attention", label: ar ? "يتطلب انتباهاً" : "Attention" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === tab.id
                    ? "bg-card text-foreground border border-border/80"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={discovering}
            onClick={() => void handleDiscoverLocal()}
          >
            <Radar className={`size-4 ${discovering ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{ar ? "اكتشاف محلي" : "Discover local"}</span>
          </Button>
          {!hasHexStrikeInstalled && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={actionBusy === "recipe:hexstrike-ai"}
              onClick={() => void handleOneClickInstallRecipe("hexstrike-ai", "HexStrike-AI")}
            >
              <Download className="size-4" aria-hidden="true" />
              <span>
                {actionBusy === "recipe:hexstrike-ai"
                  ? ar ? "جارٍ التثبيت..." : "Installing..."
                  : ar ? "تثبيت HexStrike-AI" : "Install HexStrike-AI"}
              </span>
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => setShowRecipes(true)}>
            <Server className="size-4" aria-hidden="true" />
            <span>{ar ? "تصفح الوصفات" : "Browse recipes"}</span>
          </Button>
          <Button type="button" size="sm" onClick={openCustomEditor}>
            <Plus className="size-4" aria-hidden="true" />
            <span>{ar ? "إضافة مخصصة" : "Add custom"}</span>
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Loading skeleton */}
      {loading ? (
        <div className="rounded-xl border border-border bg-card divide-y divide-border/80">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between px-5 py-4 animate-pulse">
              <div className="space-y-2">
                <div className="h-4 w-44 rounded bg-muted" />
                <div className="h-3 w-72 rounded bg-muted/70" />
              </div>
              <div className="h-8 w-24 rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : plugins.length === 0 ? (
        /* Empty State */
        <div className="rounded-xl border border-border bg-card px-6 py-14 text-center space-y-4">
          <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-surface-sunken border border-border/80 text-primary">
            <Plug className="size-5" aria-hidden="true" />
          </div>
          <div className="mx-auto max-w-md space-y-1.5">
            <h3 className="text-base font-semibold text-foreground">
              {ar ? "لا توجد إضافات محلية على هذا الجهاز بعد" : "No local plugins on this device yet"}
            </h3>
            <p className="text-sm leading-6 text-muted-foreground">
              {ar
                ? "ثبّت أو اربط خدمات محلية وخوادم MCP مثل HexStrike-AI مباشرة عبر نفق الجهاز الآمن بأي طريقة مصادقة."
                : "Install or attach local HTTP services and MCP servers like HexStrike-AI directly over the device tunnel with any authentication method."}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button
              type="button"
              disabled={discovering}
              onClick={() => void handleDiscoverLocal()}
            >
              <Radar className={`size-4 ${discovering ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{ar ? "اكتشاف الخدمات و MCP تلقائياً" : "Auto-discover local services & MCP"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={actionBusy === "recipe:hexstrike-ai"}
              onClick={() => void handleOneClickInstallRecipe("hexstrike-ai", "HexStrike-AI")}
            >
              <Download className="size-4" aria-hidden="true" />
              <span>
                {actionBusy === "recipe:hexstrike-ai"
                  ? ar ? "جارٍ التثبيت..." : "Installing..."
                  : ar ? "تثبيت HexStrike-AI بنقرة واحدة" : "One-click install HexStrike-AI"}
              </span>
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowRecipes(true)}>
              <Server className="size-4" aria-hidden="true" />
              <span>{ar ? "تصفح الوصفات" : "Browse recipes"}</span>
            </Button>
            <Button type="button" variant="outline" onClick={openCustomEditor}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{ar ? "إضافة خدمة مخصصة" : "Add custom plugin"}</span>
            </Button>
          </div>
        </div>
      ) : (
        /* Split List + Detail Workspace */
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="xl:col-span-5 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border/80 bg-surface-sunken/70 px-4 py-3 text-xs font-medium text-muted-foreground">
              <span>{ar ? "الإضافات المسجلة" : "Configured plugins"}</span>
              <span className="font-mono tabular-nums">{filteredPlugins.length}</span>
            </div>
            <div className="divide-y divide-border/80">
              {filteredPlugins.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {ar ? "لا توجد نتائج مطابقة للبحث." : "No plugins match the current filter."}
                </div>
              ) : (
                filteredPlugins.map((plugin) => {
                  const active = selectedId === plugin.id;
                  return (
                    <button
                      key={plugin.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(plugin.id);
                        setTestingTool(null);
                        setTestOutput(null);
                        setTestError(null);
                      }}
                      className={`w-full text-start px-4 py-3.5 transition-colors hover:bg-accent/50 ${
                        active ? "bg-accent/70" : ""
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-sm text-foreground truncate">{plugin.name}</span>
                        <StatusDisplay status={plugin.status} ar={ar} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground font-mono" dir="ltr">
                        <span>{plugin.transport}</span>
                        <span aria-hidden="true">·</span>
                        <span>{plugin.httpPort ? `${plugin.httpHost}:${plugin.httpPort}` : plugin.sourceType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{plugin.tools.length} tools</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="xl:col-span-7">
            {selectedPlugin ? (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                {/* Header */}
                <div className="flex flex-col gap-3 border-b border-border/80 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-lg font-bold tracking-tight text-foreground">{selectedPlugin.name}</h3>
                      <StatusDisplay status={selectedPlugin.status} ar={ar} />
                    </div>
                    <p className="text-xs text-muted-foreground font-mono" dir="ltr">
                      {selectedPlugin.slug} · {selectedPlugin.sourceType} · {selectedPlugin.transport} · auth: {selectedPlugin.auth.mode}
                    </p>
                    {selectedPlugin.description && (
                      <p className="text-sm text-muted-foreground pt-1">{selectedPlugin.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button type="button" variant="outline" size="sm" onClick={() => openEditPlugin(selectedPlugin)}>
                      <Wrench className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "تعديل" : "Edit"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={actionBusy === `${selectedPlugin.id}:delete`}
                      onClick={() => void handleDelete(selectedPlugin)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "حذف" : "Remove"}</span>
                    </Button>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center gap-2 border-b border-border/80 bg-surface-sunken/50 px-5 py-3">
                  <Button
                    type="button"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "install")}
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "تثبيت / تحديث" : "Install"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "start")}
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "تشغيل" : "Start"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "stop")}
                  >
                    <Square className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "إيقاف" : "Stop"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "restart")}
                  >
                    <RotateCw className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "إعادة تشغيل" : "Restart"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "health")}
                  >
                    <Activity className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "فحص الحالة" : "Health"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "check-prereqs")}
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "فحص المتطلبات" : "Check prereqs"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleAction(selectedPlugin, "discover")}
                  >
                    <Search className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "اكتشاف الأدوات" : "Discover tools"}</span>
                  </Button>
                </div>

                {/* Notices: Inline Pending Approvals / Prerequisites / Last error */}
                <div className="space-y-4 p-5">
                  {(() => {
                    const pluginApprovals = pendingApprovals.filter(
                      (a) =>
                        a.deviceId === device.id &&
                        a.payload?.pluginId === selectedPlugin.id &&
                        a.status === "pending",
                    );
                    if (pluginApprovals.length > 0) {
                      return (
                        <div className="space-y-2">
                          {pluginApprovals.map((apr) => (
                            <div
                              key={apr.id}
                              className="flex flex-col gap-2.5 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2 font-medium text-warning">
                                  <Clock className="size-3.5" aria-hidden="true" />
                                  <span dir="ltr" className="font-mono">{apr.toolName}</span>
                                  <span>·</span>
                                  <span>{apr.risk}</span>
                                </div>
                                <p className="text-foreground/85">{apr.reason}</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={Boolean(actionBusy)}
                                  onClick={() => void handleResolveApproval(apr.id, "approve")}
                                >
                                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                  <span>{ar ? "موافقة وتنفيذ" : "Approve"}</span>
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={Boolean(actionBusy)}
                                  onClick={() => void handleResolveApproval(apr.id, "reject")}
                                >
                                  <X className="size-3.5" aria-hidden="true" />
                                  <span>{ar ? "رفض" : "Deny"}</span>
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    }
                    if (selectedPlugin.status === "pending-approval") {
                      return (
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/35 bg-warning/10 px-4 py-2.5 text-xs text-warning">
                          <span>
                            {ar
                              ? "هذا الإجراء بانتظار موافقتك قبل التنفيذ على الجهاز."
                              : "Waiting for approval before executing on the device."}
                          </span>
                          <Link href="/audit" className="font-semibold underline underline-offset-4 whitespace-nowrap">
                            {ar ? "فتح الموافقات" : "Open approvals"}
                          </Link>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {prereqReports[selectedPlugin.id] && (
                    <div className="rounded-lg border border-border bg-surface-sunken/40 p-3.5">
                      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-foreground">
                          {ar ? "نتيجة فحص المتطلبات الثنائية على الجهاز" : "Device prerequisite check"}
                        </span>
                        <span
                          className={
                            prereqReports[selectedPlugin.id]!.allFound
                              ? "text-success font-medium"
                              : "text-warning font-medium"
                          }
                        >
                          {prereqReports[selectedPlugin.id]!.allFound
                            ? ar
                              ? "الكل متوفر"
                              : "All found"
                            : ar
                              ? "توجد أدوات مفقودة"
                              : "Missing binaries"}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2" dir="ltr">
                        {prereqReports[selectedPlugin.id]!.items.map((item) => (
                          <div
                            key={item.name}
                            title={item.path ?? (item.found ? "found" : "not found in PATH")}
                            className={
                              item.found
                                ? "inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success/10 px-2.5 py-1 font-mono text-xs text-success"
                                : "inline-flex items-center gap-1.5 rounded-md border border-warning/35 bg-warning/10 px-2.5 py-1 font-mono text-xs text-warning"
                            }
                          >
                            {item.found ? (
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="size-3" aria-hidden="true" />
                            )}
                            <span>{item.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedPlugin.lastError && (
                    <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive font-mono" dir="ltr">
                      {selectedPlugin.lastError}
                    </div>
                  )}

                  {/* MCP Exposure row */}
                  <div className="flex items-center justify-between gap-4 border-b border-border/80 pb-4">
                    <div>
                      <div className="text-sm font-medium text-foreground">
                        {ar ? "إتاحة الأدوات عبر بوابة MCP" : "Expose tools via MCP gateway"}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {ar
                          ? "تُنشر الأدوات المفعّلة تلقائياً بنطاق فريد للجهاز والإضافة وتخضع للسياسة المحلية."
                          : "Enabled tools are federated under a device- and plugin-scoped namespace and obey local policy."}
                      </p>
                    </div>
                    <Switch
                      checked={selectedPlugin.exposeViaMcp}
                      onCheckedChange={(checked) => void handleToggleMcp(selectedPlugin, checked)}
                    />
                  </div>

                  {/* Discovered tools */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-semibold text-foreground">
                        {ar ? "الأدوات المكتشفة" : "Discovered tools"}
                        <span className="ms-2 font-mono text-xs text-muted-foreground tabular-nums">
                          ({selectedPlugin.tools.length})
                        </span>
                      </h4>
                    </div>

                    {selectedPlugin.tools.length === 0 ? (
                      <div className="rounded-lg bg-surface-sunken/70 border border-border/70 px-4 py-6 text-center text-xs text-muted-foreground">
                        {ar
                          ? "لم تُكتشف أدوات بعد. شغّل الإضافة واضغط \"اكتشاف الأدوات\" لقراءة مخطط MCP الفعلي."
                          : "No tools discovered yet. Start the plugin and click Discover tools to pull live schemas."}
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-border/80 rounded-lg">
                        <table className="w-full text-xs">
                          <thead className="bg-surface-sunken/70 border-b border-border/80 text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 text-start font-medium">{ar ? "الأداة" : "Tool"}</th>
                              <th className="px-3 py-2 text-start font-medium">{ar ? "المخاطرة" : "Risk"}</th>
                              <th className="px-3 py-2 text-start font-medium">{ar ? "مفعّلة" : "Enabled"}</th>
                              <th className="px-3 py-2 text-end font-medium">{ar ? "اختبار" : "Test"}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/80">
                            {selectedPlugin.tools.map((tool) => (
                              <tr key={tool.id} className="hover:bg-accent/30">
                                <td className="px-3 py-2.5">
                                  <div className="font-mono font-medium text-foreground" dir="ltr">
                                    {tool.toolName}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground font-mono truncate max-w-[260px]" dir="ltr">
                                    {tool.namespacedName}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <select
                                    value={tool.risk}
                                    onChange={(e) =>
                                      void handleToolUpdate(selectedPlugin, tool, {
                                        risk: e.target.value as OperationRisk,
                                      })
                                    }
                                    className="h-7 rounded border border-input bg-background px-2 text-xs"
                                  >
                                    <option value="read">read</option>
                                    <option value="write">write</option>
                                    <option value="destructive">destructive</option>
                                    <option value="privileged">privileged</option>
                                  </select>
                                </td>
                                <td className="px-3 py-2.5">
                                  <Switch
                                    checked={tool.enabled}
                                    onCheckedChange={(checked) =>
                                      void handleToolUpdate(selectedPlugin, tool, { enabled: checked })
                                    }
                                  />
                                </td>
                                <td className="px-3 py-2.5 text-end">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={() => {
                                      setTestingTool(tool);
                                      setTestArgsJson("{}");
                                      setTestOutput(null);
                                      setTestError(null);
                                    }}
                                  >
                                    {ar ? "تشغيل" : "Run"}
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Inline tool test runner */}
                  {testingTool && (
                    <div className="space-y-3 border-t border-border/80 pt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground font-mono" dir="ltr">
                          Test · {testingTool.toolName}
                        </span>
                        <button
                          type="button"
                          onClick={() => setTestingTool(null)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        value={testArgsJson}
                        onChange={(e) => setTestArgsJson(e.target.value)}
                        className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs"
                        dir="ltr"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={testingBusy}
                        onClick={() => void handleInvokeTool()}
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>{testingBusy ? (ar ? "جارٍ التنفيذ..." : "Running...") : (ar ? "تنفيذ الأداة" : "Execute tool")}</span>
                      </Button>
                      {testError && (
                        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive font-mono" dir="ltr">
                          {testError}
                        </div>
                      )}
                      {testOutput !== null && (
                        <pre className="max-h-56 overflow-auto rounded-lg bg-[oklch(0.14_0.018_258)] p-3 text-xs text-sky-100 font-mono" dir="ltr">
                          {testOutput}
                        </pre>
                      )}
                    </div>
                  )}

                  {/* Bounded logs */}
                  <div className="space-y-2 border-t border-border/80 pt-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Terminal className="size-4 text-primary" aria-hidden="true" />
                        <span>{ar ? "السجلات" : "Runtime logs"}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          disabled={Boolean(actionBusy)}
                          onClick={() => void handleAction(selectedPlugin, "logs")}
                        >
                          <RefreshCw className="size-3" aria-hidden="true" />
                          <span>{ar ? "تحديث" : "Refresh"}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            void navigator.clipboard.writeText(selectedPlugin.lastLogs.join("\n"));
                            toast.success(ar ? "تم نسخ السجلات." : "Logs copied.");
                          }}
                        >
                          <Copy className="size-3" aria-hidden="true" />
                          <span>{ar ? "نسخ" : "Copy"}</span>
                        </Button>
                      </div>
                    </div>
                    <pre
                      dir="ltr"
                      className="max-h-52 overflow-auto rounded-lg bg-[oklch(0.14_0.018_258)] p-3 font-mono text-[11px] leading-5 text-slate-200"
                    >
                      {selectedPlugin.lastLogs.length > 0
                        ? selectedPlugin.lastLogs.join("\n")
                        : "No logs captured yet. Start the plugin and click Refresh."}
                    </pre>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Local MCP & Service Auto-Discovery Modal */}
      {showDiscovery && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-xl border border-border bg-card">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border/80 bg-card px-6 py-4">
              <div>
                <h3 className="text-lg font-bold tracking-tight flex items-center gap-2">
                  <Radar className="size-5 text-primary" aria-hidden="true" />
                  <span>{ar ? "الاكتشاف التلقائي للخدمات وخوادم MCP" : "Local MCP & service discovery"}</span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {ar
                    ? "يفحص إعدادات عملاء MCP المحلية والمنافذ الداخلية (127.0.0.1 فقط) دون قراءة قيم الأسرار."
                    : "Scans local MCP client configs and loopback ports (127.0.0.1 only) without exposing secret values."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={showJsonImport ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => setShowJsonImport((prev) => !prev)}
                >
                  <FileJson className="size-3.5" aria-hidden="true" />
                  <span>{ar ? "استيراد JSON" : "Import JSON"}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={discovering}
                  onClick={() => void handleDiscoverLocal()}
                >
                  <RefreshCw className={`size-3.5 ${discovering ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{ar ? "إعادة الفحص" : "Rescan"}</span>
                </Button>
                <button
                  type="button"
                  onClick={() => setShowDiscovery(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {showJsonImport && (
                <div className="rounded-xl border border-border bg-surface-sunken/40 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                        <FileJson className="size-4 text-primary" aria-hidden="true" />
                        <span>{ar ? "استيراد إعدادات MCP المحلية (JSON)" : "Import local MCP config JSON"}</span>
                      </h4>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {ar
                          ? "ألصق محتوى mcpServers لاستخراج المسار المحلي والأمر ورابط الخادم الداخلي تلقائياً دون تسريب قيم الأسرار."
                          : "Paste your mcpServers JSON to extract local path, command, args, and loopback endpoint without exposing secrets."}
                      </p>
                    </div>
                  </div>
                  <textarea
                    dir="ltr"
                    rows={7}
                    value={importJsonText}
                    onChange={(e) => setImportJsonText(e.target.value)}
                    placeholder={`{\n  "mcpServers": {\n    "hexstrike-ai": {\n      "command": "/opt/HexStrike-AI/hexstrike-env/bin/python",\n      "args": [\n        "/opt/HexStrike-AI/hexstrike_mcp.py",\n        "--server",\n        "http://127.0.0.1:8888"\n      ]\n    }\n  }\n}`}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowJsonImport(false)}
                    >
                      {ar ? "إلغاء" : "Cancel"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={importingJson || !importJsonText.trim()}
                      onClick={() => void handleImportDiscoveryJson()}
                    >
                      {importingJson
                        ? ar ? "جارٍ التحليل..." : "Parsing..."
                        : ar ? "تحليل وتحميل" : "Parse & Load"}
                    </Button>
                  </div>
                </div>
              )}

              {discovering && (
                <div className="flex items-center justify-center gap-2.5 py-10 text-sm text-muted-foreground">
                  <RefreshCw className="size-4 animate-spin text-primary" aria-hidden="true" />
                  <span>{ar ? "جارٍ فحص الجهاز المحلي..." : "Scanning local MCP configs, install paths, loopback ports, and runtimes..."}</span>
                </div>
              )}

              {!discovering && discoveryError && (
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-foreground space-y-2">
                  <p className="font-medium flex items-center gap-2 text-warning">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                    <span>{discoveryError}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ar
                      ? "يمكنك أيضاً لصق إعدادات mcpServers بصيغة JSON مباشرة أو إضافة إضافة مخصصة يدوياً."
                      : "You can also paste your local mcpServers JSON directly above, or add a plugin manually."}
                  </p>
                  {!showJsonImport && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowJsonImport(true)}
                    >
                      <FileJson className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "لصق إعدادات JSON" : "Paste local mcpServers JSON"}</span>
                    </Button>
                  )}
                </div>
              )}

              {!discovering && discoveryReport && (
                <>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {ar ? "الخدمات والخوادم المكتشفة" : "Discovered services & MCP servers"}
                      </h4>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {discoveryReport.discovered.length}
                      </span>
                    </div>

                    {discoveryReport.discovered.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-border bg-surface-sunken/50 px-4 py-8 text-center text-sm text-muted-foreground space-y-3">
                        <p>
                          {ar
                            ? "لم يُعثر على خوادم MCP محلية أو خدمات تعمل على 127.0.0.1 في هذا الفحص."
                            : "No local MCP config entries, install folders, or responding loopback services were found on this scan."}
                        </p>
                        {!showJsonImport && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setShowJsonImport(true)}
                          >
                            <FileJson className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "استيراد ملف mcpServers JSON" : "Import mcpServers JSON"}</span>
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-border/80 rounded-xl border border-border overflow-hidden">
                        {discoveryReport.discovered.map((item) => {
                          const cmdLine = `${item.command ?? ""} ${item.args.join(" ")}`.trim();
                          const mcpLine = `${item.mcpCommand ?? ""} ${(item.mcpArgs ?? []).join(" ")}`.trim();
                          const showMcpLine = Boolean(mcpLine && mcpLine !== cmdLine);
                          const sourceBadge =
                            item.source === "loopback-port"
                              ? "running"
                              : item.source === "local-install"
                                ? ar ? "تثبيت محلي" : "local install"
                                : item.sourceLabel;
                          return (
                          <div key={item.id} className="p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between bg-card">
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                {item.statusHint === "running" && (
                                  <span className="relative flex size-2.5 shrink-0 items-center justify-center" aria-hidden="true">
                                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/75 motion-reduce:animate-none" />
                                    <span className="relative inline-flex size-2 rounded-full bg-success" />
                                  </span>
                                )}
                                <span className="font-semibold text-sm text-foreground">{item.name}</span>
                                <span className="text-[11px] font-mono text-muted-foreground" dir="ltr">
                                  {sourceBadge} · {item.transport}
                                </span>
                                {item.alreadyConfigured && (
                                  <span className="rounded bg-success/10 border border-success/30 px-1.5 py-0.5 text-[10px] font-medium text-success">
                                    {ar ? "مُضاف" : "Added"}
                                  </span>
                                )}
                              </div>
                              {item.httpPort && (
                                <p className="text-xs text-muted-foreground font-mono break-all" dir="ltr">
                                  {`http://${item.httpHost || "127.0.0.1"}:${item.httpPort}${item.mcpEndpointPath || item.healthPath || ""}`}
                                </p>
                              )}
                              {item.localPath && (
                                <p className="text-[11px] text-muted-foreground font-mono break-all flex items-center gap-1" dir="ltr">
                                  <FolderOpen className="size-3 shrink-0" aria-hidden="true" />
                                  <span>{item.localPath}</span>
                                </p>
                              )}
                              {cmdLine && (
                                <p className="text-[11px] text-muted-foreground font-mono break-all" dir="ltr">
                                  {showMcpLine ? `Server: ${cmdLine}` : cmdLine}
                                </p>
                              )}
                              {showMcpLine && (
                                <p className="text-[11px] text-muted-foreground font-mono break-all" dir="ltr">
                                  {`MCP: ${mcpLine}`}
                                </p>
                              )}
                              {(item.detectedAuthMode !== "none" || item.suggestedEnvKeys.length > 0 || item.headerNames.length > 0) && (
                                <p className="text-[11px] text-muted-foreground" dir="ltr">
                                  {item.detectedAuthMode !== "none" ? `Auth: ${item.detectedAuthMode}` : "Auth: env/optional"}
                                  {item.headerNames.length > 0 ? ` · headers: ${item.headerNames.join(", ")}` : ""}
                                  {item.suggestedEnvKeys.length > 0 ? ` · env keys: ${item.suggestedEnvKeys.join(", ")}` : ""}
                                </p>
                              )}
                              {item.sourcePath && item.sourcePath !== item.localPath && (
                                <p className="text-[10px] text-muted-foreground/80 font-mono break-all" dir="ltr">
                                  {item.sourcePath}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                disabled={item.alreadyConfigured || actionBusy === `attach:${item.id}`}
                                onClick={() => void handleQuickAttachDiscovered(item)}
                              >
                                {actionBusy === `attach:${item.id}`
                                  ? ar ? "جارٍ الربط..." : "Attaching..."
                                  : item.alreadyConfigured
                                    ? ar ? "متصل" : "Configured"
                                    : item.detectedAuthMode !== "none" ||
                                        item.suggestedEnvKeys.some((k) => /key|token|secret|pass/i.test(k))
                                      ? ar ? "إكمال الاتصال" : "Set up auth"
                                      : ar ? "ربط سريع" : "Quick attach"}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openDiscoveredSetup(item)}
                              >
                                {ar ? "تخصيص" : "Set up connection"}
                              </Button>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Detected Runtimes & Tools */}
                  <div className="space-y-2 border-t border-border/80 pt-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {ar ? "الأدوات وبيئات التشغيل المثبتة" : "Detected runtimes & binaries"}
                    </h4>
                    <div className="flex flex-wrap gap-1.5" dir="ltr">
                      {discoveryReport.runtimes
                        .filter((r) => r.found)
                        .map((r) => (
                          <span
                            key={r.name}
                            title={r.path ?? r.name}
                            className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[11px] text-success"
                          >
                            <CheckCircle2 className="size-3" aria-hidden="true" />
                            <span>{r.name}</span>
                          </span>
                        ))}
                      {discoveryReport.runtimes.every((r) => !r.found) && (
                        <span className="text-xs text-muted-foreground">
                          {ar ? "لا توجد بيئات معروفة في PATH." : "No known runtimes detected on PATH."}
                        </span>
                      )}
                    </div>
                  </div>

                  {discoveryReport.warnings.length > 0 && (
                    <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-warning space-y-1">
                      {discoveryReport.warnings.map((w, i) => (
                        <p key={i} dir="ltr">{w}</p>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 border-t border-border/80 pt-3 text-[11px] text-muted-foreground">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {ar
                          ? `تم فحص ${discoveryReport.configSourcesChecked.length} مسارات إعداد MCP محلية (${discoveryReport.configSourcesChecked.filter((c) => c.exists).length} موجودة).`
                          : `Checked ${discoveryReport.configSourcesChecked.length} local MCP config paths (${discoveryReport.configSourcesChecked.filter((c) => c.exists).length} found).`}
                      </span>
                      <span className="font-mono" dir="ltr">
                        {new Date(discoveryReport.scannedAt).toLocaleTimeString()}
                      </span>
                    </div>
                    {discoveryReport.configSourcesChecked.some((c) => c.exists) && (
                      <div className="flex flex-wrap gap-1.5" dir="ltr">
                        {discoveryReport.configSourcesChecked
                          .filter((c) => c.exists)
                          .map((c) => (
                            <span
                              key={c.path}
                              title={c.path}
                              className="inline-flex items-center gap-1 rounded border border-border bg-surface-sunken/60 px-2 py-0.5 font-mono text-[10px]"
                            >
                              <span>{c.label}</span>
                              <span className="text-foreground">({c.serverCount})</span>
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Recipe Picker Overlay */}
      {showRecipes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border/80 px-6 py-4">
              <div>
                <h3 className="text-lg font-bold tracking-tight">{ar ? "وصفات الإضافات الجاهزة" : "Plugin recipes"}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {ar
                    ? "اختر وصفة مهيأة مسبقاً مثل HexStrike-AI أو ابدأ بإضافة مخصصة."
                    : "Start from a pre-configured recipe like HexStrike-AI or build a custom plugin."}
                </p>
              </div>
              <button type="button" onClick={() => setShowRecipes(false)} className="text-muted-foreground hover:text-foreground">
                <X className="size-5" />
              </button>
            </div>
            <div className="divide-y divide-border/80">
              {recipes.map((recipe) => (
                <div key={recipe.id} className="p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-foreground">{recipe.name}</span>
                      <span className="text-xs text-muted-foreground font-mono" dir="ltr">
                        · {recipe.transport} · {recipe.httpPort ? `:${recipe.httpPort}` : "stdio"}
                      </span>
                    </div>
                    <p className="text-xs leading-6 text-muted-foreground">
                      {ar ? recipe.descriptionAr : recipe.descriptionEn}
                    </p>
                    {recipe.prerequisites.length > 0 && (
                      <p className="text-[11px] text-muted-foreground font-mono" dir="ltr">
                        Prerequisites: {recipe.prerequisites.join(", ")}
                      </p>
                    )}
                    {(ar ? recipe.warningAr : recipe.warningEn) && (
                      <p className="text-[11px] text-warning">{ar ? recipe.warningAr : recipe.warningEn}</p>
                    )}
                    {recipe.presetTools && recipe.presetTools.length > 0 && (
                      <p className="text-[11px] text-muted-foreground font-mono" dir="ltr">
                        Preset MCP tools: {recipe.presetTools.length} ({recipe.presetTools.slice(0, 4).map((t) => t.toolName).join(", ")}
                        {recipe.presetTools.length > 4 ? ", ..." : ""})
                      </p>
                    )}
                    {recipe.docsUrl && (
                      <a
                        href={recipe.docsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <span>GitHub</span>
                        <ExternalLink className="size-3 rtl:-scale-x-100" />
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      disabled={actionBusy === `recipe:${recipe.id}`}
                      onClick={() => void handleOneClickInstallRecipe(recipe.id, recipe.name)}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>
                        {actionBusy === `recipe:${recipe.id}`
                          ? ar ? "جارٍ التثبيت..." : "Installing..."
                          : ar ? "تثبيت سريع" : "One-click install"}
                      </span>
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => openRecipe(recipe)}>
                      {ar ? "تخصيص" : "Customize"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Plugin Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSave}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border/80 bg-card px-6 py-4">
              <div>
                <h3 className="text-lg font-bold tracking-tight">
                  {form.editingId
                    ? ar ? "تعديل الإضافة" : "Edit plugin"
                    : ar ? "إضافة خدمة محلية أو خادم MCP" : "Add local service or MCP plugin"}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {ar
                    ? "تُشفّر جميع الأسرار وتُخزّن بشكل آمن للكتابة فقط ولا تعود للمتصفح بنص صريح."
                    : "All secrets are encrypted at rest, write-only, and resolved solely inside the device tunnel."}
                </p>
              </div>
              <button type="button" onClick={() => setShowEditor(false)} className="text-muted-foreground hover:text-foreground">
                <X className="size-5" />
              </button>
            </div>

            <div className="space-y-6 p-6">
              {/* Basics */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="plg-name">{ar ? "الاسم" : "Display name"}</Label>
                  <Input
                    id="plg-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="HexStrike-AI"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plg-slug">{ar ? "المعرّف المختصر" : "Slug"}</Label>
                  <Input
                    id="plg-slug"
                    dir="ltr"
                    disabled={Boolean(form.editingId)}
                    value={form.slug}
                    onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                    placeholder="hexstrike-ai"
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="plg-desc">{ar ? "الوصف" : "Description"}</Label>
                  <Input
                    id="plg-desc"
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plg-source">{ar ? "المصدر" : "Source type"}</Label>
                  <select
                    id="plg-source"
                    value={form.sourceType}
                    onChange={(e) => setForm((f) => ({ ...f, sourceType: e.target.value as DevicePluginSourceType }))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="recipe">{ar ? "وصفة جاهزة" : "Recipe"}</option>
                    <option value="github">GitHub</option>
                    <option value="package">{ar ? "حزمة (npm / pip)" : "Package"}</option>
                    <option value="local">{ar ? "مسار محلي على الجهاز" : "Local path"}</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plg-transport">{ar ? "نمط الاتصال" : "Transport"}</Label>
                  <select
                    id="plg-transport"
                    value={form.transport}
                    onChange={(e) => setForm((f) => ({ ...f, transport: e.target.value as DevicePluginTransport }))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="dual-http-mcp">Dual HTTP + MCP (HexStrike-AI)</option>
                    <option value="stdio-mcp">MCP (stdio)</option>
                    <option value="http-mcp">MCP (HTTP)</option>
                    <option value="local-http">Local HTTP Service</option>
                  </select>
                </div>
              </div>

              {/* Source-specific */}
              <div className="grid gap-4 sm:grid-cols-2 border-t border-border/80 pt-5">
                {(form.sourceType === "github" || form.sourceType === "recipe") && (
                  <>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="plg-repo">GitHub URL (HTTPS)</Label>
                      <Input
                        id="plg-repo"
                        dir="ltr"
                        className="font-mono"
                        value={form.sourceUrl}
                        onChange={(e) => setForm((f) => ({ ...f, sourceUrl: e.target.value }))}
                        placeholder="https://github.com/0x4m4/hexstrike-ai.git"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-ref">{ar ? "الفرع أو الوسم" : "Branch / ref"}</Label>
                      <Input
                        id="plg-ref"
                        dir="ltr"
                        className="font-mono"
                        value={form.sourceRef}
                        onChange={(e) => setForm((f) => ({ ...f, sourceRef: e.target.value }))}
                      />
                    </div>
                  </>
                )}
                {form.sourceType === "package" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="plg-pkg">{ar ? "اسم الحزمة" : "Package spec"}</Label>
                    <Input
                      id="plg-pkg"
                      dir="ltr"
                      className="font-mono"
                      value={form.packageSpec}
                      onChange={(e) => setForm((f) => ({ ...f, packageSpec: e.target.value }))}
                      placeholder="@modelcontextprotocol/server-filesystem"
                    />
                  </div>
                )}
                {form.sourceType === "local" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="plg-local">{ar ? "المسار المحلي على الجهاز" : "Local directory path"}</Label>
                    <Input
                      id="plg-local"
                      dir="ltr"
                      className="font-mono"
                      value={form.localPath}
                      onChange={(e) => setForm((f) => ({ ...f, localPath: e.target.value }))}
                      placeholder="/opt/hexstrike-ai"
                    />
                  </div>
                )}
              </div>

              {/* Runtime & Endpoint */}
              <div className="grid gap-4 sm:grid-cols-2 border-t border-border/80 pt-5">
                <div className="space-y-1.5">
                  <Label htmlFor="plg-cmd">{ar ? "أمر التشغيل" : "Start command"}</Label>
                  <Input
                    id="plg-cmd"
                    dir="ltr"
                    className="font-mono"
                    value={form.command}
                    onChange={(e) => setForm((f) => ({ ...f, command: e.target.value }))}
                    placeholder="./hexstrike-env/bin/python"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plg-args">{ar ? "المعاملات (سطر لكل معامل)" : "Args (one per line)"}</Label>
                  <textarea
                    id="plg-args"
                    rows={2}
                    dir="ltr"
                    value={form.argsText}
                    onChange={(e) => setForm((f) => ({ ...f, argsText: e.target.value }))}
                    className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs"
                  />
                </div>
                {(form.transport === "local-http" || form.transport === "http-mcp" || form.transport === "dual-http-mcp") && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-host">{ar ? "المضيف المحلي" : "Loopback host"}</Label>
                      <Input
                        id="plg-host"
                        dir="ltr"
                        className="font-mono"
                        value={form.httpHost}
                        onChange={(e) => setForm((f) => ({ ...f, httpHost: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-port">{ar ? "المنفذ" : "Port"}</Label>
                      <Input
                        id="plg-port"
                        dir="ltr"
                        type="number"
                        className="font-mono"
                        value={form.httpPort}
                        onChange={(e) => setForm((f) => ({ ...f, httpPort: e.target.value }))}
                        placeholder="8888"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-health">{ar ? "مسار فحص الحالة" : "Health path"}</Label>
                      <Input
                        id="plg-health"
                        dir="ltr"
                        className="font-mono"
                        value={form.healthPath}
                        onChange={(e) => setForm((f) => ({ ...f, healthPath: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-mcp-path">{ar ? "مسار MCP HTTP" : "MCP endpoint path"}</Label>
                      <Input
                        id="plg-mcp-path"
                        dir="ltr"
                        className="font-mono"
                        value={form.mcpEndpointPath}
                        onChange={(e) => setForm((f) => ({ ...f, mcpEndpointPath: e.target.value }))}
                      />
                    </div>
                  </>
                )}
                {(form.transport === "stdio-mcp" || form.transport === "dual-http-mcp") && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-mcp-cmd">{ar ? "أمر جسر MCP" : "MCP bridge command"}</Label>
                      <Input
                        id="plg-mcp-cmd"
                        dir="ltr"
                        className="font-mono"
                        value={form.mcpCommand}
                        onChange={(e) => setForm((f) => ({ ...f, mcpCommand: e.target.value }))}
                        placeholder="./hexstrike-env/bin/python"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plg-mcp-args">{ar ? "معاملات MCP" : "MCP args (one per line)"}</Label>
                      <textarea
                        id="plg-mcp-args"
                        rows={2}
                        dir="ltr"
                        value={form.mcpArgsText}
                        onChange={(e) => setForm((f) => ({ ...f, mcpArgsText: e.target.value }))}
                        className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Authentication */}
              <div className="space-y-4 border-t border-border/80 pt-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <KeyRound className="size-4 text-primary" aria-hidden="true" />
                  <span>{ar ? "المصادقة والاعتمادات" : "Authentication & credentials"}</span>
                </div>
                <div className="flex flex-wrap gap-1 rounded-lg bg-surface-sunken p-1 border border-border/70 w-fit">
                  {(["none", "bearer", "api-key", "basic", "custom-headers"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, authMode: mode }))}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        form.authMode === mode
                          ? "bg-card text-foreground border border-border/80"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                {form.authMode === "bearer" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Bearer token</Label>
                      <Input
                        type="password"
                        dir="ltr"
                        className="font-mono"
                        value={form.bearerToken}
                        onChange={(e) => setForm((f) => ({ ...f, bearerToken: e.target.value }))}
                        placeholder={form.editingId ? "Leave blank to keep existing" : "tok_..."}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{ar ? "أو ربط من الخزنة" : "Or link Vault secret"}</Label>
                      <select
                        value={form.bearerVaultSecretId}
                        onChange={(e) => setForm((f) => ({ ...f, bearerVaultSecretId: e.target.value }))}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="">{ar ? "— بدون —" : "— None —"}</option>
                        {vaultSecrets.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {form.authMode === "api-key" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>{ar ? "اسم المفتاح" : "Key name"}</Label>
                      <Input
                        dir="ltr"
                        className="font-mono"
                        value={form.apiKeyName}
                        onChange={(e) => setForm((f) => ({ ...f, apiKeyName: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{ar ? "الموضع" : "Location"}</Label>
                      <select
                        value={form.apiKeyIn}
                        onChange={(e) => setForm((f) => ({ ...f, apiKeyIn: e.target.value as "header" | "query" }))}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="header">Header</option>
                        <option value="query">Query param</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>API Key value</Label>
                      <Input
                        type="password"
                        dir="ltr"
                        className="font-mono"
                        value={form.apiKey}
                        onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{ar ? "أو ربط من الخزنة" : "Or link Vault secret"}</Label>
                      <select
                        value={form.apiKeyVaultSecretId}
                        onChange={(e) => setForm((f) => ({ ...f, apiKeyVaultSecretId: e.target.value }))}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="">{ar ? "— بدون —" : "— None —"}</option>
                        {vaultSecrets.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {form.authMode === "basic" && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>Username</Label>
                      <Input
                        dir="ltr"
                        value={form.basicUsername}
                        onChange={(e) => setForm((f) => ({ ...f, basicUsername: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Password</Label>
                      <Input
                        type="password"
                        dir="ltr"
                        value={form.basicPassword}
                        onChange={(e) => setForm((f) => ({ ...f, basicPassword: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Vault secret</Label>
                      <select
                        value={form.basicVaultSecretId}
                        onChange={(e) => setForm((f) => ({ ...f, basicVaultSecretId: e.target.value }))}
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="">—</option>
                        {vaultSecrets.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5 border-t border-border/60 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Label className="text-xs font-medium">
                        {form.authMode === "custom-headers"
                          ? ar ? "ترويسات HTTP المخصصة" : "Custom HTTP headers"
                          : ar ? "ترويسات مخصصة إضافية (اختياري)" : "Additional custom headers (optional)"}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {ar
                          ? "تُحقن الترويسات المخصصة مع أي وضع مصادقة مثل Bearer token أو API key."
                          : "Custom headers are injected alongside any primary auth mode (including Bearer token)."}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          customHeaders: [
                            ...f.customHeaders,
                            { name: "", value: "", vaultSecretId: "", keepExisting: false },
                          ],
                        }))
                      }
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "إضافة ترويسة" : "Add header"}</span>
                    </Button>
                  </div>
                  {form.customHeaders.length > 0 && (
                    <div className="space-y-2">
                      {form.customHeaders.map((h, idx) => (
                        <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1fr_180px_auto]">
                          <Input
                            dir="ltr"
                            className="font-mono"
                            placeholder="X-Custom-Auth"
                            value={h.name}
                            onChange={(e) =>
                              setForm((f) => ({
                                ...f,
                                customHeaders: f.customHeaders.map((item, i) =>
                                  i === idx ? { ...item, name: e.target.value } : item,
                                ),
                              }))
                            }
                          />
                          <Input
                            type="password"
                            dir="ltr"
                            className="font-mono"
                            placeholder={h.maskedHint || "Header value"}
                            value={h.value}
                            onChange={(e) =>
                              setForm((f) => ({
                                ...f,
                                customHeaders: f.customHeaders.map((item, i) =>
                                  i === idx ? { ...item, value: e.target.value, keepExisting: false } : item,
                                ),
                              }))
                            }
                          />
                          <select
                            value={h.vaultSecretId}
                            onChange={(e) =>
                              setForm((f) => ({
                                ...f,
                                customHeaders: f.customHeaders.map((item, i) =>
                                  i === idx ? { ...item, vaultSecretId: e.target.value, keepExisting: false } : item,
                                ),
                              }))
                            }
                            className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                          >
                            <option value="">{ar ? "— من الخزنة —" : "— Vault secret —"}</option>
                            {vaultSecrets.map((s) => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                customHeaders: f.customHeaders.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Environment variables */}
              <div className="space-y-3 border-t border-border/80 pt-5">
                <div className="flex items-center justify-between">
                  <Label>{ar ? "متغيرات البيئة" : "Environment variables"}</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        envEntries: [
                          ...f.envEntries,
                          { key: "", value: "", isSecret: true, vaultSecretId: "", keepExisting: false },
                        ],
                      }))
                    }
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "إضافة متغير" : "Add variable"}</span>
                  </Button>
                </div>
                {form.envEntries.map((entry, idx) => (
                  <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] items-center">
                    <Input
                      dir="ltr"
                      className="font-mono"
                      placeholder="HEXSTRIKE_API_KEY"
                      value={entry.key}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          envEntries: f.envEntries.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        }))
                      }
                    />
                    <Input
                      type={entry.isSecret ? "password" : "text"}
                      dir="ltr"
                      className="font-mono"
                      placeholder={entry.maskedHint || "Value"}
                      value={entry.value}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          envEntries: f.envEntries.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value, keepExisting: false } : item,
                          ),
                        }))
                      }
                    />
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={entry.isSecret}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            envEntries: f.envEntries.map((item, i) =>
                              i === idx ? { ...item, isSecret: e.target.checked } : item,
                            ),
                          }))
                        }
                      />
                      <span>{ar ? "سري" : "Secret"}</span>
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          envEntries: f.envEntries.filter((_, i) => i !== idx),
                        }))
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>

              {/* Policy & MCP exposure */}
              <div className="grid gap-4 sm:grid-cols-2 border-t border-border/80 pt-5 items-center">
                <div className="space-y-1.5">
                  <Label htmlFor="plg-risk">{ar ? "مستوى المخاطرة الافتراضي" : "Default risk level"}</Label>
                  <select
                    id="plg-risk"
                    value={form.defaultRisk}
                    onChange={(e) => setForm((f) => ({ ...f, defaultRisk: e.target.value as OperationRisk }))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="read">read</option>
                    <option value="write">write</option>
                    <option value="destructive">destructive</option>
                    <option value="privileged">privileged</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-3 pt-4 sm:pt-0">
                  <span className="text-sm font-medium">{ar ? "إتاحة عبر بوابة MCP" : "Expose via MCP"}</span>
                  <Switch
                    checked={form.exposeViaMcp}
                    onCheckedChange={(checked) => setForm((f) => ({ ...f, exposeViaMcp: checked }))}
                  />
                </div>
              </div>
            </div>

            <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-border/80 bg-card px-6 py-4">
              <Button type="button" variant="outline" onClick={() => setShowEditor(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving
                  ? ar ? "جارٍ الحفظ..." : "Saving..."
                  : form.editingId
                    ? ar ? "حفظ التغييرات" : "Save changes"
                    : ar ? "إضافة الإضافة" : "Create plugin"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
