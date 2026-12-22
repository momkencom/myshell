"use client";

import * as React from "react";
import type {
  AppAccountRecord,
  AppActionDefinition,
  AppManifestRecord,
  OperationRisk,
} from "@myshell/contracts";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Check,
  Cloud,
  Code2,
  Copy,
  Database,
  ExternalLink,
  GitBranch,
  KeyRound,
  Layers,
  LineChart,
  MessageSquare,
  Network,
  Package,
  Play,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Triangle,
  Unplug,
  Wrench,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AppLogo } from "@/components/dashboard/app-logo";
import { authFetch, useLocale } from "@/components/providers";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export type MarketplaceApp = AppManifestRecord & {
  installed: boolean;
  actionsCount?: number;
  actionIds?: string[];
  accountsCount?: number;
  oauthSupported?: boolean;
  oauthConfigured?: boolean;
  isOfficialOAuth?: boolean;
  oauthReady?: boolean;
  authStrategy?: "oauth2" | "github-app" | "token" | "api-key" | "basic" | "none";
  githubAppSlug?: string;
  isDynamic?: boolean;
  isPublished?: boolean;
  authType?: string;
  isPrivate?: boolean;
};

export interface LinkedConnection {
  id: string;
  name: string;
  kind: string;
  status: string;
  endpointUrl: string;
}

interface ActionRunResult {
  ok: boolean;
  allowed: boolean;
  reason: string;
  executionMode?: string;
  httpStatus?: number;
  output?: string;
  redactedCount: number;
}

interface EndpointProbeResult {
  appId: string;
  targetBaseUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
  contentType?: string;
  toolsCount: number;
  authType: string;
  checkedAt: string;
}

export type ToolkitTab = "overview" | "tools" | "accounts" | "mcp" | "settings";

const RISK_OPTIONS: Array<{ id: OperationRisk; en: string; ar: string }> = [
  { id: "read", en: "Read", ar: "قراءة" },
  { id: "write", en: "Write", ar: "كتابة" },
  { id: "destructive", en: "Destructive", ar: "حذف/خطر" },
  { id: "privileged", en: "Privileged", ar: "صلاحيات عليا" },
];

export const APP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  github: Code2,
  coolify: Cloud,
  docker: Boxes,
  gitlab: GitBranch,
  slack: MessageSquare,
  linear: Layers,
  notion: BookOpen,
  vercel: Triangle,
  cloudflare: Zap,
  sentry: ShieldAlert,
  discord: MessageSquare,
  grafana: LineChart,
  postgres: Database,
  "generic-rest": Network,
  "generic-mcp": Package,
};

export function formatAuthMethod(method: string): string {
  if (method === "bearer-token") return "Bearer Token";
  if (method === "api-key") return "API Key";
  if (method === "oauth2") return "OAuth 2.0";
  if (method === "basic") return "Basic Auth";
  return "No Auth";
}

function formatJsonIfPossible(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

interface AppDetailSheetProps {
  app: MarketplaceApp | null;
  initialTab: ToolkitTab;
  installed: boolean;
  busy: boolean;
  accounts: AppAccountRecord[];
  legacyConnections: LinkedConnection[];
  testingId: string | null;
  connectingOAuth: boolean;
  onClose: () => void;
  onRefreshData: () => Promise<void>;
  onConnectClick: (app: MarketplaceApp) => void;
  onToggleInstall: (app: MarketplaceApp, currentlyInstalled: boolean) => Promise<void>;
  onRequestUninstallApp: (app: MarketplaceApp) => void;
  onTestAccount: (appId: string, account: AppAccountRecord) => Promise<void>;
  onRequestDeleteAccount: (account: AppAccountRecord) => void;
  onTestLegacyConnection: (connection: LinkedConnection) => Promise<void>;
  onRequestDeleteLegacyConnection: (connection: LinkedConnection) => void;
}

export function AppDetailSheet({
  app,
  initialTab,
  installed,
  busy,
  accounts,
  legacyConnections,
  testingId,
  connectingOAuth,
  onClose,
  onRefreshData,
  onConnectClick,
  onToggleInstall,
  onRequestUninstallApp,
  onTestAccount,
  onRequestDeleteAccount,
  onTestLegacyConnection,
  onRequestDeleteLegacyConnection,
}: AppDetailSheetProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const router = useRouter();

  const [tab, setTab] = React.useState<ToolkitTab>(initialTab);
  const [actions, setActions] = React.useState<AppActionDefinition[]>([]);
  const [actionsLoading, setActionsLoading] = React.useState(false);
  const [toolSearch, setToolSearch] = React.useState("");

  // Interactive Action Runner state
  const [selectedActionId, setSelectedActionId] = React.useState<string>("");
  const [selectedConnectionId, setSelectedConnectionId] = React.useState<string>("");
  const [actionParams, setActionParams] = React.useState<Record<string, string>>({});
  const [runningAction, setRunningAction] = React.useState(false);
  const [actionResult, setActionResult] = React.useState<ActionRunResult | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  // Endpoint Reachability Probe state
  const [probingEndpoint, setProbingEndpoint] = React.useState(false);
  const [probeResult, setProbeResult] = React.useState<EndpointProbeResult | null>(null);

  // Account & MCP Settings tab state
  const [settingsAccountId, setSettingsAccountId] = React.useState<string>("");
  const [editLabel, setEditLabel] = React.useState("");
  const [editEndpoint, setEditEndpoint] = React.useState("");
  const [editToken, setEditToken] = React.useState("");
  const [editMcpEnabled, setEditMcpEnabled] = React.useState(true);
  const [editAllowedRisks, setEditAllowedRisks] = React.useState<OperationRisk[]>(["read"]);
  const [editApprovalRisks, setEditApprovalRisks] = React.useState<OperationRisk[]>([
    "write",
    "destructive",
    "privileged",
  ]);
  const [savingSettings, setSavingSettings] = React.useState(false);

  const appId = app?.id ?? "";

  // Combine native app_accounts first, then any optional Proxy Hub connections
  const runnableTargets = React.useMemo(
    () => [
      ...accounts.map((acc) => ({
        id: acc.id,
        label: `${acc.accountLabel} (${acc.authMethod === "oauth2" ? "OAuth" : "Token"} · ${acc.status})`,
      })),
      ...legacyConnections.map((conn) => ({
        id: conn.id,
        label: `${conn.name} (Proxy Hub · ${conn.status})`,
      })),
    ],
    [accounts, legacyConnections],
  );

  const selectedSettingsAccount = React.useMemo(
    () => accounts.find((a) => a.id === settingsAccountId) ?? accounts[0] ?? null,
    [accounts, settingsAccountId],
  );

  React.useEffect(() => {
    if (!app) return;
    setTab(initialTab);
    setToolSearch("");
    setActionParams({});
    setActionResult(null);
    setProbeResult(null);
  }, [app, initialTab]);

  React.useEffect(() => {
    if (!selectedConnectionId || !runnableTargets.some((t) => t.id === selectedConnectionId)) {
      setSelectedConnectionId(runnableTargets[0]?.id ?? "");
    }
  }, [runnableTargets, selectedConnectionId]);

  React.useEffect(() => {
    if (accounts.length === 0) {
      setSettingsAccountId("");
      return;
    }
    const match = accounts.find((a) => a.id === settingsAccountId) ?? accounts[0];
    if (match && match.id !== settingsAccountId) {
      setSettingsAccountId(match.id);
    }
    if (match) {
      setEditLabel(match.accountLabel);
      setEditEndpoint(match.endpointUrl ?? app?.defaultBaseUrl ?? "");
      setEditToken("");
      setEditMcpEnabled(match.mcpEnabled ?? true);
      setEditAllowedRisks(match.allowedRisks ?? ["read"]);
      setEditApprovalRisks(match.requireApprovalFor ?? ["write", "destructive", "privileged"]);
    }
  }, [accounts, settingsAccountId, app?.defaultBaseUrl]);

  React.useEffect(() => {
    if (!appId) {
      setActions([]);
      setSelectedActionId("");
      return;
    }
    let active = true;
    setActionsLoading(true);
    authFetch(`/v1/apps/${encodeURIComponent(appId)}/actions`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("actions-load-failed");
        const data = (await res.json()) as { actions?: AppActionDefinition[] };
        if (!active) return;
        const list = Array.isArray(data.actions) ? data.actions : [];
        setActions(list);
        setSelectedActionId(list[0]?.id ?? "");
      })
      .catch(() => {
        if (!active) return;
        setActions([]);
        setSelectedActionId("");
      })
      .finally(() => {
        if (active) setActionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appId]);

  const filteredActions = React.useMemo(() => {
    const needle = toolSearch.trim().toLowerCase();
    if (!needle) return actions;
    return actions.filter((action) =>
      [
        action.id,
        action.labelEn,
        action.labelAr,
        action.descriptionEn,
        action.descriptionAr,
        action.method,
        action.defaultPath,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [actions, toolSearch]);

  const activeAction = React.useMemo(
    () => actions.find((item) => item.id === selectedActionId) ?? null,
    [actions, selectedActionId],
  );

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(isAr ? "تم النسخ إلى الحافظة." : "Copied to clipboard.");
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1600);
    } catch {
      toast.error(isAr ? "تعذر النسخ." : "Unable to copy.");
    }
  };

  const runSelectedAction = async () => {
    if (!app || !activeAction) return;
    if (!selectedConnectionId) {
      toast.error(
        isAr
          ? "اربط حساباً أولاً لتنفيذ هذا الإجراء."
          : "Connect an account first to run this action.",
      );
      return;
    }
    setRunningAction(true);
    setActionResult(null);
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(app.id)}/actions/${encodeURIComponent(activeAction.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            connectionId: selectedConnectionId,
            params: actionParams,
          }),
        },
      );
      const data = (await res.json()) as ActionRunResult & { error?: string };
      if (!res.ok) {
        setActionResult({
          ok: false,
          allowed: false,
          reason: data.error ?? `HTTP ${res.status}`,
          redactedCount: 0,
        });
        toast.error(data.error ?? (isAr ? "تعذر تنفيذ الإجراء." : "Action failed."));
        return;
      }
      setActionResult(data);
      if (data.ok) {
        toast.success(
          isAr
            ? `اكتمل الإجراء (${data.executionMode ?? "direct"}).`
            : `Action completed (${data.executionMode ?? "direct"}).`,
        );
      } else {
        toast.error(data.reason || (isAr ? "فشل الإجراء." : "Action returned an error."));
      }
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setRunningAction(false);
    }
  };

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://your-myshell-host";

  const mcpClientConfig = React.useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            myshell: {
              url: `${origin}/mcp`,
              transport: "streamable-http",
              headers: {
                Authorization: "Bearer <YOUR_MYSHELL_MCP_TOKEN>",
              },
            },
          },
        },
        null,
        2,
      ),
    [origin],
  );

  const sampleParams = React.useMemo(() => {
    const obj: Record<string, string> = {};
    for (const p of activeAction?.params ?? []) {
      if (p.required) obj[p.key] = actionParams[p.key] || p.placeholder || `<${p.key}>`;
    }
    return obj;
  }, [activeAction, actionParams]);

  const mcpInvokeSnippet = React.useMemo(
    () =>
      JSON.stringify(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "app_action_invoke",
            arguments: {
              appId: app?.id ?? "github",
              actionId: activeAction?.id ?? actions[0]?.id ?? "action.id",
              connectionId: selectedConnectionId || "<ACCOUNT_ID>",
              params: sampleParams,
            },
          },
        },
        null,
        2,
      ),
    [app?.id, activeAction?.id, actions, selectedConnectionId, sampleParams],
  );

  const mcpListSnippet = React.useMemo(
    () =>
      JSON.stringify(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "app_actions_list",
            arguments: {
              appId: app?.id ?? "github",
            },
          },
        },
        null,
        2,
      ),
    [app?.id],
  );

  const probeEndpoint = async () => {
    if (!app) return;
    setProbingEndpoint(true);
    try {
      const endpoint = app.isPrivate
        ? `/v1/apps/custom/${encodeURIComponent(app.id)}/probe`
        : `/v1/apps/${encodeURIComponent(app.id)}/probe`;
      const res = await authFetch(endpoint, { method: "POST" });
      const data = (await res.json()) as EndpointProbeResult & { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (isAr ? "تعذر فحص نقطة النهاية." : "Endpoint probe failed."));
        return;
      }
      setProbeResult(data);
      if (data.reachable) {
        toast.success(
          isAr
            ? `نقطة النهاية متاحة (HTTP ${data.httpStatus ?? 200} · ${data.latencyMs}ms)`
            : `Endpoint reachable (HTTP ${data.httpStatus ?? 200} · ${data.latencyMs}ms)`,
        );
      } else {
        toast.warning(data.error ?? (isAr ? "نقطة النهاية غير متاحة حالياً." : "Endpoint is currently unreachable."));
      }
    } catch {
      toast.error(isAr ? "تعذر فحص نقطة النهاية." : "Unable to probe endpoint.");
    } finally {
      setProbingEndpoint(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!app || !selectedSettingsAccount) return;
    setSavingSettings(true);
    try {
      if (selectedSettingsAccount.authMethod !== "oauth2" || editLabel.trim() !== selectedSettingsAccount.accountLabel) {
        const updateRes = await authFetch(
          `/v1/apps/${encodeURIComponent(app.id)}/accounts/${encodeURIComponent(selectedSettingsAccount.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              accountLabel: editLabel.trim() || selectedSettingsAccount.accountLabel,
              ...(selectedSettingsAccount.authMethod !== "oauth2" && editEndpoint.trim()
                ? { endpointUrl: editEndpoint.trim() }
                : {}),
              ...(selectedSettingsAccount.authMethod !== "oauth2" && editToken.trim()
                ? { token: editToken.trim() }
                : {}),
            }),
          },
        );
        if (!updateRes.ok) {
          const err = (await updateRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? "account-settings-update-failed");
        }
      }

      const permRes = await authFetch(
        `/v1/apps/${encodeURIComponent(app.id)}/accounts/${encodeURIComponent(selectedSettingsAccount.id)}/permissions`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mcpEnabled: editMcpEnabled,
            allowedRisks: editAllowedRisks.length > 0 ? editAllowedRisks : ["read"],
            requireApprovalFor: editApprovalRisks,
          }),
        },
      );
      if (!permRes.ok) {
        throw new Error("permissions-update-failed");
      }

      setEditToken("");
      toast.success(isAr ? "تم حفظ إعدادات الحساب وصلاحيات MCP." : "Account settings & MCP policy saved.");
      await onRefreshData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : isAr ? "تعذر حفظ الإعدادات." : "Unable to save settings.",
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const toggleSettingRisk = (
    current: OperationRisk[],
    setter: React.Dispatch<React.SetStateAction<OperationRisk[]>>,
    risk: OperationRisk,
  ) => {
    setter(current.includes(risk) ? current.filter((item) => item !== risk) : [...current, risk]);
  };

  const totalAccountsCount = accounts.length + legacyConnections.length;

  return (
    <Sheet open={Boolean(app)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side={dir === "rtl" ? "left" : "right"}
        dir={dir}
        className="w-full gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {app && (
          <div className="flex h-full min-h-0 flex-col">
            <SheetHeader className="border-b px-5 pt-5 pb-4 pe-12">
              <div className="flex items-start gap-3.5">
                <AppLogo
                  id={app.id}
                  name={app.name}
                  icon={app.icon}
                  logoUrl={app.logoUrl}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <SheetTitle className="text-lg font-semibold leading-tight">
                      {app.name}
                    </SheetTitle>
                    {accounts.length > 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <Check className="size-3.5" aria-hidden="true" />
                        {isAr ? "متصل" : "Connected"}
                      </span>
                    ) : installed ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                        {isAr ? "مثبّت" : "Installed"}
                      </span>
                    ) : null}
                  </div>
                  <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{app.publisher}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-medium uppercase">
                      {app.protocols.join(" / ")}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{app.category}</span>
                    {(app.actionsCount ?? actions.length) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span dir={dir} className="inline-block tabular-nums">
                          {actionsLoading ? app.actionsCount ?? 0 : actions.length}{" "}
                          {isAr ? "إجراءات" : "tools"}
                        </span>
                      </>
                    )}
                  </p>
                  <SheetDescription
                    dir="ltr"
                    className="text-xs leading-5 rtl:text-right ltr:text-left"
                  >
                    {app.description}
                  </SheetDescription>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {!app.isPrivate && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10"
                      disabled={connectingOAuth}
                      onClick={() => onConnectClick(app)}
                    >
                      {app.oauthSupported ? (
                        <ShieldCheck className="size-4" aria-hidden="true" />
                      ) : (
                        <Plus className="size-4" aria-hidden="true" />
                      )}
                      <span>
                        {connectingOAuth
                          ? isAr ? "بانتظار الموافقة..." : "Authorizing..."
                          : accounts.length > 0
                            ? isAr ? "إضافة حساب آخر" : "Add Account"
                            : isAr ? `ربط ${app.name}` : `Connect ${app.name}`}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10"
                      variant={installed ? "outline" : "secondary"}
                      disabled={busy}
                      onClick={() => {
                        if (installed) {
                          onRequestUninstallApp(app);
                        } else {
                          void onToggleInstall(app, false);
                        }
                      }}
                    >
                      {busy ? (
                        isAr ? "جارٍ..." : "Working..."
                      ) : installed ? (
                        <>
                          <Unplug className="size-4" aria-hidden="true" />
                          <span>{isAr ? "إزالة التثبيت" : "Uninstall"}</span>
                        </>
                      ) : (
                        <>
                          <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
                          <span>{isAr ? "تثبيت فقط" : "Install Only"}</span>
                        </>
                      )}
                    </Button>
                  </>
                )}
                {app.sourceRepo && (
                  <Button asChild type="button" size="sm" variant="ghost" className="min-h-10">
                    <a
                      href={`https://github.com/${app.sourceRepo}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                    >
                      <GitBranch className="size-4" aria-hidden="true" />
                      <span>{app.sourceRepo}</span>
                    </a>
                  </Button>
                )}
                {app.docsUrl && (
                  <Button asChild type="button" size="sm" variant="ghost" className="min-h-10">
                    <a href={app.docsUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="size-4" aria-hidden="true" />
                      <span>{isAr ? "الوثائق" : "Docs"}</span>
                    </a>
                  </Button>
                )}
              </div>
            </SheetHeader>

            {/* Underline Navigation Tabs */}
            <div
              role="tablist"
              aria-label={isAr ? "أقسام تفاصيل الأداة" : "Toolkit detail tabs"}
              className="flex items-center justify-between gap-0.5 overflow-x-auto border-b px-3 sm:justify-start sm:gap-1 sm:px-5"
            >
              {([
                ["overview", isAr ? "نظرة عامة" : "Overview", null, Package],
                [
                  "tools",
                  isAr
                    ? `الأدوات (${actionsLoading ? app.actionsCount ?? 0 : actions.length})`
                    : `Tools (${actionsLoading ? app.actionsCount ?? 0 : actions.length})`,
                  null,
                  Wrench,
                ],
                [
                  "accounts",
                  isAr
                    ? `الحسابات (${totalAccountsCount})`
                    : `Accounts (${totalAccountsCount})`,
                  null,
                  KeyRound,
                ],
                ["mcp", isAr ? "إعداد MCP" : "MCP Setup", "MCP", Terminal],
                ["settings", isAr ? "الإعدادات" : "Settings", null, Settings],
              ] as const).map(([value, label, mobileLabel, TabIcon]) => {
                const active = tab === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(value)}
                    className={`flex min-h-11 shrink-0 items-center gap-1 border-b-2 px-2 text-[11px] font-medium transition-colors whitespace-nowrap sm:gap-1.5 sm:px-3 sm:text-xs ${
                      active
                        ? "border-primary text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <TabIcon className="size-3.5 shrink-0" aria-hidden="true" />
                    {mobileLabel ? (
                      <>
                        <span className="sm:hidden">{mobileLabel}</span>
                        <span className="hidden sm:inline">{label}</span>
                      </>
                    ) : (
                      <span>{label}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {tab === "overview" && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-4 border-b pb-5 sm:grid-cols-4">
                    <div className="space-y-1">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {isAr ? "نوع العنصر" : "Item Type"}
                      </p>
                      <p className="text-sm font-medium">
                        {(app.itemType ?? "mcp-server") === "agent"
                          ? isAr ? "وكيل ذكي" : "Agent"
                          : (app.itemType ?? "mcp-server") === "skill"
                            ? isAr ? "مهارة" : "Skill"
                            : (app.itemType ?? "mcp-server") === "extension"
                              ? isAr ? "إضافة" : "Extension"
                              : isAr ? "خادم MCP" : "MCP Server"}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {isAr ? "وضع التثبيت" : "Install Mode"}
                      </p>
                      <p className="text-sm font-medium">
                        {(app.installMode ?? "remote-mcp") === "local-device"
                          ? isAr ? "محلي على الجهاز" : "Local Device"
                          : (app.installMode ?? "remote-mcp") === "agent-bundle"
                            ? isAr ? "حزمة وكيل" : "Agent Bundle"
                            : (app.installMode ?? "remote-mcp") === "skill-bundle"
                              ? isAr ? "حزمة مهارة" : "Skill Bundle"
                              : isAr ? "خدمة MCP بعيدة" : "Remote MCP"}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {isAr ? "البروتوكولات" : "Protocols"}
                      </p>
                      <p dir="ltr" className="text-sm font-medium uppercase rtl:text-right ltr:text-left">
                        {app.protocols.join(" · ")}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {isAr ? "المصادقة" : "Auth"}
                      </p>
                      <p dir="ltr" className="text-sm font-medium rtl:text-right ltr:text-left">
                        {app.authMethods.map(formatAuthMethod).join(", ")}
                      </p>
                    </div>
                  </div>

                  {app.instructionsMarkdown && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-foreground">
                        {isAr ? "التعليمات (مورد MCP)" : "Instructions (exposed as MCP resource)"}
                      </p>
                      <pre
                        dir="ltr"
                        className="max-h-52 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                      >
                        {app.instructionsMarkdown}
                      </pre>
                    </div>
                  )}

                  {app.prompts && app.prompts.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-foreground">
                        {isAr
                          ? `قوالب الأوامر (${app.prompts.length}) — prompts/list`
                          : `MCP Prompts (${app.prompts.length})`}
                      </p>
                      <div className="divide-y rounded-lg border">
                        {app.prompts.map((prompt) => (
                          <div key={prompt.name} className="space-y-1 p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground">{prompt.title || prompt.name}</span>
                              <code dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                {prompt.name}
                              </code>
                            </div>
                            <p className="text-muted-foreground">{prompt.description}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {app.resources && app.resources.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-foreground">
                        {isAr
                          ? `الموارد (${app.resources.length}) — resources/list`
                          : `MCP Resources (${app.resources.length})`}
                      </p>
                      <div className="divide-y rounded-lg border">
                        {app.resources.map((res) => (
                          <div key={res.uri} className="space-y-1 p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground">{res.name}</span>
                              <code dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                {res.mimeType}
                              </code>
                            </div>
                            <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground">
                              {res.uri}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {app.defaultBaseUrl && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-foreground">
                          {isAr ? "نقطة النهاية الافتراضية والفحص الحي" : "Default Endpoint & Reachability"}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={probingEndpoint}
                          onClick={() => void probeEndpoint()}
                          className="h-7 px-2.5 text-xs"
                        >
                          <Activity className="size-3.5" aria-hidden="true" />
                          <span>
                            {probingEndpoint
                              ? isAr ? "جارٍ الفحص..." : "Probing..."
                              : isAr ? "فحص الاتصال الحي" : "Test Endpoint"}
                          </span>
                        </Button>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
                        <code dir="ltr" className="min-w-0 truncate font-mono text-xs">
                          {app.defaultBaseUrl}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 shrink-0 px-2"
                          onClick={() => void copyText("baseUrl", app.defaultBaseUrl ?? "")}
                        >
                          {copiedKey === "baseUrl" ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                      {probeResult && (
                        <div
                          dir="ltr"
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                            probeResult.reachable
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                              : "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300"
                          }`}
                        >
                          <span className="font-mono">
                            {probeResult.reachable
                              ? `Reachable · HTTP ${probeResult.httpStatus ?? 200} · ${probeResult.latencyMs}ms`
                              : `Unreachable · ${probeResult.error ?? "probe failed"}`}
                          </span>
                          <span className="font-mono text-[11px] opacity-80">
                            {probeResult.toolsCount} tools
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-foreground">
                      {isAr ? "القدرات المسجلة" : "Capabilities"}
                    </p>
                    <ul className="grid gap-1.5 sm:grid-cols-2">
                      {app.capabilities.map((cap) => (
                        <li
                          key={cap}
                          className="flex items-center gap-2 border-b border-border/60 py-1.5 font-mono text-xs text-muted-foreground"
                        >
                          <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          <span dir="ltr">{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {app.plannedTriggers && app.plannedTriggers.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-foreground">
                          {isAr ? "الأحداث والمحفزات (مخططة)" : "Event Triggers (Planned)"}
                        </p>
                        <span className="text-[11px] text-muted-foreground">
                          {isAr ? "بيانات تعريفية" : "Metadata preview"}
                        </span>
                      </div>
                      <ul className="divide-y rounded-lg border">
                        {app.plannedTriggers.map((trigger) => (
                          <li
                            key={trigger}
                            className="flex items-center justify-between px-3 py-2 text-xs"
                          >
                            <span dir="ltr" className="font-mono text-foreground">
                              {trigger}
                            </span>
                            <span className="text-muted-foreground">
                              {isAr ? "قريباً" : "Planned"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {tab === "tools" && (
                <div className="space-y-5">
                  {actionsLoading ? (
                    <div className="space-y-2">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="h-14 animate-pulse rounded-lg border bg-muted/30" />
                      ))}
                    </div>
                  ) : actions.length === 0 ? (
                    <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                      <p>
                        {isAr
                          ? "هذا التكامل جاهز للربط المباشر واستدعاء نقاط API أو أدوات MCP."
                          : "Connect this integration directly to invoke custom API paths or MCP tools."}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        className="mt-4 min-h-10"
                        onClick={() => onConnectClick(app)}
                      >
                        {isAr ? `ربط ${app.name}` : `Connect ${app.name}`}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="relative">
                        <Search
                          className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          value={toolSearch}
                          onChange={(e) => setToolSearch(e.target.value)}
                          placeholder={isAr ? "ابحث في الأدوات..." : "Filter actions by name or path..."}
                          className="min-h-10 ps-9"
                        />
                      </div>

                      <div className="divide-y rounded-lg border">
                        {filteredActions.map((action) => {
                          const isSelected = action.id === selectedActionId;
                          return (
                            <button
                              key={action.id}
                              type="button"
                              onClick={() => {
                                setSelectedActionId(action.id);
                                setActionParams({});
                                setActionResult(null);
                              }}
                              className={`flex w-full items-start justify-between gap-3 px-3.5 py-3 text-start transition-colors ${
                                isSelected ? "bg-muted/60" : "hover:bg-muted/30"
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="text-sm font-medium text-foreground">
                                    {isAr ? action.labelAr : action.labelEn}
                                  </span>
                                  <span
                                    dir="ltr"
                                    className={`font-mono text-[11px] font-semibold ${
                                      action.method === "GET"
                                        ? "text-emerald-700 dark:text-emerald-400"
                                        : "text-amber-700 dark:text-amber-400"
                                    }`}
                                  >
                                    {action.method}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {action.risk}
                                  </span>
                                </div>
                                <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                                  {action.defaultPath}
                                </p>
                              </div>
                              <span className="shrink-0 pt-0.5 text-xs font-medium text-primary">
                                {isSelected
                                  ? isAr ? "محدد" : "Selected"
                                  : isAr ? "تجربة" : "Try"}
                              </span>
                            </button>
                          );
                        })}
                        {filteredActions.length === 0 && (
                          <p className="p-4 text-center text-xs text-muted-foreground">
                            {isAr ? "لا توجد أدوات مطابقة." : "No actions match your filter."}
                          </p>
                        )}
                      </div>

                      {activeAction && (
                        <div className="space-y-4 rounded-lg border bg-muted/15 p-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h3 className="text-sm font-semibold">
                                {isAr ? activeAction.labelAr : activeAction.labelEn}
                              </h3>
                              <code dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                {activeAction.id}
                              </code>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {isAr ? activeAction.descriptionAr : activeAction.descriptionEn}
                            </p>
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="detail-connection" className="text-xs">
                              {isAr ? "الحساب المتصل" : "Connected Account"}
                            </Label>
                            {runnableTargets.length === 0 ? (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2.5 text-xs text-muted-foreground">
                                <span>
                                  {isAr
                                    ? `اربط حساب ${app.name} لتنفيذ هذا الإجراء.`
                                    : `Connect a ${app.name} account to execute this action.`}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => onConnectClick(app)}
                                >
                                  {isAr ? `ربط ${app.name}` : `Connect ${app.name}`}
                                </Button>
                              </div>
                            ) : (
                              <Select
                                value={selectedConnectionId}
                                onValueChange={(value) => setSelectedConnectionId(value)}
                              >
                                <SelectTrigger id="detail-connection" className="min-h-10">
                                  <SelectValue
                                    placeholder={isAr ? "اختر حساباً" : "Select account"}
                                  />
                                </SelectTrigger>
                                <SelectContent>
                                  {runnableTargets.map((target) => (
                                    <SelectItem key={target.id} value={target.id}>
                                      {target.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </div>

                          {activeAction.params.length > 0 && (
                            <div className="grid gap-3 sm:grid-cols-2">
                              {activeAction.params.map((param) => (
                                <div
                                  key={param.key}
                                  className={param.multiline ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}
                                >
                                  <Label htmlFor={`sheet-param-${param.key}`} className="text-xs">
                                    {isAr ? param.labelAr : param.labelEn}
                                    {param.required ? " *" : ""}
                                  </Label>
                                  {param.multiline ? (
                                    <textarea
                                      id={`sheet-param-${param.key}`}
                                      value={actionParams[param.key] ?? ""}
                                      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                                        setActionParams((prev) => ({
                                          ...prev,
                                          [param.key]: e.target.value,
                                        }))
                                      }
                                      placeholder={param.placeholder}
                                      rows={3}
                                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                                    />
                                  ) : (
                                    <Input
                                      id={`sheet-param-${param.key}`}
                                      dir="ltr"
                                      value={actionParams[param.key] ?? ""}
                                      onChange={(e) =>
                                        setActionParams((prev) => ({
                                          ...prev,
                                          [param.key]: e.target.value,
                                        }))
                                      }
                                      placeholder={param.placeholder}
                                      className="min-h-10 bg-background"
                                    />
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-muted-foreground">
                              {isAr
                                ? "يتم حقن الاعتمادات وتنقيح الأسرار من الخادم."
                                : "Credentials are injected server-side and output is redacted."}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              className="min-h-10"
                              disabled={runningAction || !selectedConnectionId}
                              onClick={() => void runSelectedAction()}
                            >
                              <Play className="size-3.5" aria-hidden="true" />
                              <span>
                                {runningAction
                                  ? isAr ? "جارٍ التنفيذ..." : "Running..."
                                  : isAr ? "تنفيذ الإجراء" : "Execute Action"}
                              </span>
                            </Button>
                          </div>

                          {actionResult && (
                            <div className="space-y-2 border-t pt-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                  <span
                                    className={
                                      actionResult.ok
                                        ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                        : "font-semibold text-destructive"
                                    }
                                  >
                                    {actionResult.ok
                                      ? isAr ? "نجح" : "Success"
                                      : isAr ? "فشل" : "Failed"}
                                  </span>
                                  {actionResult.httpStatus !== undefined && (
                                    <span dir="ltr" className="font-mono text-muted-foreground tabular-nums">
                                      HTTP {actionResult.httpStatus}
                                    </span>
                                  )}
                                  {actionResult.redactedCount > 0 && (
                                    <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                                      {actionResult.redactedCount}{" "}
                                      {isAr ? "أسرار منقّحة" : "redacted"}
                                    </span>
                                  )}
                                </div>
                                {actionResult.output && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs"
                                    onClick={() =>
                                      void copyText("actionOutput", actionResult.output ?? "")
                                    }
                                  >
                                    {copiedKey === "actionOutput" ? (
                                      <Check className="size-3.5" aria-hidden="true" />
                                    ) : (
                                      <Copy className="size-3.5" aria-hidden="true" />
                                    )}
                                    <span className="ms-1">
                                      {copiedKey === "actionOutput"
                                        ? isAr ? "نُسخ" : "Copied"
                                        : isAr ? "نسخ" : "Copy"}
                                    </span>
                                  </Button>
                                )}
                              </div>
                              <pre
                                dir="ltr"
                                className="max-h-64 overflow-auto rounded-md border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words"
                              >
                                {actionResult.output
                                  ? formatJsonIfPossible(actionResult.output)
                                  : actionResult.reason}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {tab === "accounts" && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {app.oauthSupported
                        ? isAr
                          ? "حسابات المنصة المرتبطة مباشرة عبر OAuth 2.0 أو رمز الوصول."
                          : "First-party platform accounts authorized directly via OAuth 2.0 or access token."
                        : isAr
                          ? "حسابات مربوطة مباشرة داخل سوق التطبيقات."
                          : "Connected accounts stored securely inside the Apps Marketplace."}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10 shrink-0"
                      disabled={connectingOAuth}
                      onClick={() => onConnectClick(app)}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>
                        {connectingOAuth
                          ? isAr ? "بانتظار الموافقة..." : "Authorizing..."
                          : isAr ? "ربط حساب" : "Connect Account"}
                      </span>
                    </Button>
                  </div>

                  {accounts.length === 0 ? (
                    <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                      {isAr
                        ? `لا توجد حسابات ${app.name} متصلة بعد. اضغط على "ربط حساب" للموافقة مباشرة.`
                        : `No ${app.name} accounts connected yet. Click "Connect Account" to authorize directly.`}
                    </div>
                  ) : (
                    <div className="divide-y rounded-lg border">
                      {accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-3.5"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            {acc.avatarUrl && acc.avatarUrl.startsWith("http") ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={acc.avatarUrl}
                                alt={acc.accountLabel}
                                referrerPolicy="no-referrer"
                                className="size-9 shrink-0 rounded-full border object-cover"
                              />
                            ) : (
                              <div className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-muted/40">
                                <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-x-2">
                                <p className="truncate text-sm font-medium">{acc.accountLabel}</p>
                                <span
                                  className={`text-[11px] font-medium ${
                                    acc.status === "healthy" && !acc.needsReconnect
                                      ? "text-emerald-700 dark:text-emerald-400"
                                      : acc.status === "error" || acc.status === "expired" || acc.needsReconnect
                                        ? "text-destructive"
                                        : "text-muted-foreground"
                                  }`}
                                >
                                  {acc.needsReconnect
                                    ? isAr ? "يحتاج إعادة ربط" : "Needs Reconnect"
                                    : acc.status}
                                </span>
                              </div>
                              <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                                {acc.installationId
                                  ? `GitHub App · #${acc.installationId}`
                                  : acc.authMethod === "oauth2"
                                    ? "OAuth 2.0"
                                    : "Token"}
                                {acc.tokenMasked ? ` · ${acc.tokenMasked}` : ""}
                                {acc.selectedRepos && acc.selectedRepos.length > 0
                                  ? ` · ${acc.selectedRepos.length} repos`
                                  : ""}
                              </p>
                              {acc.selectedRepos && acc.selectedRepos.length > 0 && (
                                <p dir="ltr" className="truncate text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                                  {acc.selectedRepos.slice(0, 3).join(", ")}
                                  {acc.selectedRepos.length > 3 ? ` +${acc.selectedRepos.length - 3}` : ""}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="min-h-9 px-2.5"
                              aria-label={isAr ? `إعدادات ${acc.accountLabel}` : `Settings for ${acc.accountLabel}`}
                              onClick={() => {
                                setSettingsAccountId(acc.id);
                                setTab("settings");
                              }}
                            >
                              <Settings className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="min-h-9 px-2.5"
                              disabled={testingId === acc.id}
                              onClick={() => void onTestAccount(app.id, acc)}
                            >
                              <Activity className="size-3.5" aria-hidden="true" />
                              <span className="ms-1">
                                {testingId === acc.id
                                  ? isAr ? "فحص..." : "Testing"
                                  : isAr ? "فحص" : "Test"}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="min-h-9 px-2 text-destructive hover:text-destructive"
                              aria-label={isAr ? `فصل ${acc.accountLabel}` : `Disconnect ${acc.accountLabel}`}
                              onClick={() => onRequestDeleteAccount(acc)}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {legacyConnections.length > 0 && (
                    <div className="space-y-2 border-t pt-4">
                      <p className="text-xs font-medium text-muted-foreground">
                        {isAr ? "اتصالات مركز الخدمات المخصص (اختياري)" : "Custom Proxy Hub Links (Optional)"}
                      </p>
                      <div className="divide-y rounded-lg border">
                        {legacyConnections.map((conn) => (
                          <div
                            key={conn.id}
                            className="flex flex-wrap items-center justify-between gap-3 p-3"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="truncate text-sm font-medium">{conn.name}</p>
                              <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                                {conn.endpointUrl}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="min-h-8 px-2"
                                disabled={testingId === conn.id}
                                onClick={() => void onTestLegacyConnection(conn)}
                              >
                                <Activity className="size-3.5" aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="min-h-8 px-2 text-destructive hover:text-destructive"
                                onClick={() => onRequestDeleteLegacyConnection(conn)}
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "mcp" && (
                <div className="space-y-5">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {isAr
                      ? "اربط أي عميل MCP متوافق ببوابة MyShell لتشغيل أدوات هذه المجموعة عبر الحسابات المصرح لها."
                      : "Connect any MCP-compatible AI client (Claude Desktop, Cursor, or custom agents) to invoke these toolkit actions through your authorized accounts."}
                  </p>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-foreground">
                        {isAr ? "1. إعداد خادم MCP" : "1. MCP Client Configuration"}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => void copyText("mcpConfig", mcpClientConfig)}
                      >
                        {copiedKey === "mcpConfig" ? (
                          <Check className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3.5" aria-hidden="true" />
                        )}
                        <span className="ms-1">
                          {copiedKey === "mcpConfig" ? (isAr ? "نُسخ" : "Copied") : (isAr ? "نسخ" : "Copy")}
                        </span>
                      </Button>
                    </div>
                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
                    >
                      {mcpClientConfig}
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-foreground">
                        {isAr ? "2. استعراض الأدوات المتاحة" : "2. Discover Actions (app_actions_list)"}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => void copyText("mcpList", mcpListSnippet)}
                      >
                        {copiedKey === "mcpList" ? (
                          <Check className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3.5" aria-hidden="true" />
                        )}
                        <span className="ms-1">
                          {copiedKey === "mcpList" ? (isAr ? "نُسخ" : "Copied") : (isAr ? "نسخ" : "Copy")}
                        </span>
                      </Button>
                    </div>
                    <pre
                      dir="ltr"
                      className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
                    >
                      {mcpListSnippet}
                    </pre>
                  </div>

                  {actions.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-foreground">
                          {isAr ? "3. تنفيذ إجراء محدد" : "3. Invoke Action (app_action_invoke)"}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => void copyText("mcpInvoke", mcpInvokeSnippet)}
                        >
                          {copiedKey === "mcpInvoke" ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          <span className="ms-1">
                            {copiedKey === "mcpInvoke" ? (isAr ? "نُسخ" : "Copied") : (isAr ? "نسخ" : "Copy")}
                          </span>
                        </Button>
                      </div>
                      <pre
                        dir="ltr"
                        className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
                      >
                        {mcpInvokeSnippet}
                      </pre>
                    </div>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-10 w-full"
                    onClick={() => {
                      onClose();
                      router.push("/documentation/mcp");
                    }}
                  >
                    <Terminal className="size-4" aria-hidden="true" />
                    <span>{isAr ? "عرض دليل MCP الكامل" : "Open Full MCP Documentation"}</span>
                  </Button>
                </div>
              )}

              {tab === "settings" && (
                <div className="space-y-6">
                  {accounts.length === 0 ? (
                    <div className="space-y-4 rounded-xl border border-dashed p-6 text-center">
                      <p className="text-sm text-muted-foreground">
                        {isAr
                          ? `لا توجد حسابات ${app.name} متصلة لتعديل إعداداتها بعد.`
                          : `No connected ${app.name} accounts yet. Connect an account first to customize endpoints, tokens, and MCP guardrails.`}
                      </p>
                      {!app.isPrivate && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={connectingOAuth}
                          onClick={() => onConnectClick(app)}
                          className="min-h-10"
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          <span>{isAr ? `ربط ${app.name}` : `Connect ${app.name}`}</span>
                        </Button>
                      )}
                    </div>
                  ) : (
                    selectedSettingsAccount && (
                      <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5">
                        {accounts.length > 1 && (
                          <div className="space-y-1.5">
                            <Label htmlFor="settings-account-select" className="text-xs">
                              {isAr ? "اختر الحساب لتعديله" : "Account to Configure"}
                            </Label>
                            <Select
                              value={selectedSettingsAccount.id}
                              onValueChange={(value) => setSettingsAccountId(value)}
                            >
                              <SelectTrigger id="settings-account-select" className="min-h-10">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {accounts.map((acc) => (
                                  <SelectItem key={acc.id} value={acc.id}>
                                    {acc.accountLabel}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                        <div className="space-y-3.5 rounded-xl border p-4">
                          <h3 className="text-sm font-semibold">
                            {isAr ? "بيانات الاتصال والاعتماد" : "Account Connection & Credentials"}
                          </h3>

                          <div className="space-y-1.5">
                            <Label htmlFor="settings-account-label" className="text-xs">
                              {isAr ? "تسمية الحساب" : "Account Label"}
                            </Label>
                            <Input
                              id="settings-account-label"
                              value={editLabel}
                              onChange={(e) => setEditLabel(e.target.value)}
                              className="min-h-10"
                            />
                          </div>

                          {selectedSettingsAccount.authMethod !== "oauth2" && (
                            <>
                              <div className="space-y-1.5">
                                <Label htmlFor="settings-endpoint-url" className="text-xs">
                                  {isAr ? "نقطة نهاية API / MCP" : "Endpoint Base URL"}
                                </Label>
                                <Input
                                  id="settings-endpoint-url"
                                  dir="ltr"
                                  value={editEndpoint}
                                  onChange={(e) => setEditEndpoint(e.target.value)}
                                  placeholder="https://api.example.com"
                                  className="min-h-10 font-mono text-xs"
                                />
                              </div>

                              <div className="space-y-1.5">
                                <Label htmlFor="settings-rotate-token" className="text-xs">
                                  {isAr
                                    ? "تحديث الرمز / مفتاح API (اتركه فارغاً للإبقاء على الحالي)"
                                    : "Rotate Token / API Key (leave blank to keep current)"}
                                </Label>
                                <Input
                                  id="settings-rotate-token"
                                  type="password"
                                  dir="ltr"
                                  value={editToken}
                                  onChange={(e) => setEditToken(e.target.value)}
                                  placeholder={selectedSettingsAccount.tokenMasked || "••••••••••••"}
                                  className="min-h-10 font-mono text-xs"
                                />
                              </div>
                            </>
                          )}
                        </div>

                        <div className="space-y-4 rounded-xl border p-4">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold">
                                {isAr ? "حوكمة بوابة MCP" : "MCP Gateway Permissions"}
                              </h3>
                              <p className="text-xs text-muted-foreground">
                                {isAr
                                  ? "تحكم بمستويات المخاطر والموافقات قبل تنفيذ الأدوات."
                                  : "Control which risk tiers AI agents can invoke and which require approval."}
                              </p>
                            </div>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                              <input
                                type="checkbox"
                                checked={editMcpEnabled}
                                onChange={(e) => setEditMcpEnabled(e.target.checked)}
                                className="size-4 rounded border-input accent-primary"
                              />
                              <span>{isAr ? "تفعيل MCP" : "MCP Enabled"}</span>
                            </label>
                          </div>

                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <p className="text-xs font-medium text-muted-foreground">
                                {isAr ? "المخاطر المسموح بها" : "Allowed Risk Tiers"}
                              </p>
                              <div className="space-y-1.5">
                                {RISK_OPTIONS.map((risk) => (
                                  <label
                                    key={`allow-${risk.id}`}
                                    className="flex cursor-pointer items-center gap-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={editAllowedRisks.includes(risk.id)}
                                      onChange={() =>
                                        toggleSettingRisk(editAllowedRisks, setEditAllowedRisks, risk.id)
                                      }
                                      className="size-3.5 rounded border-input accent-primary"
                                    />
                                    <span>{isAr ? risk.ar : risk.en}</span>
                                  </label>
                                ))}
                              </div>
                            </div>

                            <div className="space-y-2">
                              <p className="text-xs font-medium text-muted-foreground">
                                {isAr ? "تتطلب موافقة مسبقة" : "Require Explicit Approval"}
                              </p>
                              <div className="space-y-1.5">
                                {RISK_OPTIONS.map((risk) => (
                                  <label
                                    key={`appr-${risk.id}`}
                                    className="flex cursor-pointer items-center gap-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={editApprovalRisks.includes(risk.id)}
                                      onChange={() =>
                                        toggleSettingRisk(editApprovalRisks, setEditApprovalRisks, risk.id)
                                      }
                                      className="size-3.5 rounded border-input accent-primary"
                                    />
                                    <span>{isAr ? risk.ar : risk.en}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={savingSettings}
                            className="min-h-10"
                          >
                            {savingSettings
                              ? isAr ? "جارٍ الحفظ..." : "Saving..."
                              : isAr ? "حفظ الإعدادات" : "Save Settings"}
                          </Button>
                        </div>
                      </form>
                    )
                  )}

                  {/* Danger Zone */}
                  {(selectedSettingsAccount || (installed && !app.isPrivate)) && (
                    <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4">
                      <div className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-400">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                        <span>{isAr ? "منطقة الخطر" : "Danger Zone"}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedSettingsAccount && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => onRequestDeleteAccount(selectedSettingsAccount)}
                            className="min-h-9 border-rose-500/40 text-rose-700 hover:bg-rose-500/10 dark:text-rose-400"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>
                              {isAr
                                ? `فصل ${selectedSettingsAccount.accountLabel}`
                                : `Disconnect ${selectedSettingsAccount.accountLabel}`}
                            </span>
                          </Button>
                        )}
                        {installed && !app.isPrivate && (
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => onRequestUninstallApp(app)}
                            className="min-h-9"
                          >
                            <Unplug className="size-3.5" aria-hidden="true" />
                            <span>{isAr ? `إزالة تثبيت ${app.name}` : `Uninstall ${app.name}`}</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
