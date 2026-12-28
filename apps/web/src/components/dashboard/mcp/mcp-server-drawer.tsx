"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { LatencySparkline } from "@/components/dashboard/latency-sparkline";
import {
  errorMessage,
  formatRelativeTime,
  serverStatusDotClass,
  type McpAuthMode,
  type McpAuthOptions,
  type McpExecution,
  type McpHealthSummary,
  type McpRisk,
  type McpServer,
  type McpTool,
} from "./mcp-types";
import { extractRateLimitInfo, RateLimitBanner, type RateLimitState } from "./rate-limit-banner";

interface McpServerDrawerProps {
  server: McpServer | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authOptions: McpAuthOptions;
  onServerUpdated: () => Promise<void> | void;
  onRefreshTools: (server: McpServer) => Promise<void>;
  onPingServer: (server: McpServer) => Promise<void>;
}

interface EditableHeaderRow {
  id: string;
  name: string;
  value: string;
  keepExisting: boolean;
  masked?: string;
}

function buildInitialJsonFromSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const props = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
    ? (schema.properties as Record<string, Record<string, unknown>>)
    : {};
  const required = Array.isArray(schema.required) ? new Set(schema.required.filter((x): x is string => typeof x === "string")) : new Set<string>();
  const sample: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(props)) {
    if (!required.has(key)) continue;
    if (rule.default !== undefined) sample[key] = rule.default;
    else if (rule.type === "string") sample[key] = Array.isArray(rule.enum) ? rule.enum[0] : "";
    else if (rule.type === "number" || rule.type === "integer") sample[key] = 0;
    else if (rule.type === "boolean") sample[key] = false;
    else if (rule.type === "array") sample[key] = [];
    else if (rule.type === "object") sample[key] = {};
  }
  return sample;
}

export function McpServerDrawer({
  server,
  open,
  onOpenChange,
  authOptions,
  onServerUpdated,
  onRefreshTools,
  onPingServer,
}: McpServerDrawerProps) {
  const { locale, dir } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";

  const [tab, setTab] = React.useState<"tools" | "tester" | "health" | "settings">("tools");
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);

  const [tools, setTools] = React.useState<McpTool[]>([]);
  const [executions, setExecutions] = React.useState<McpExecution[]>([]);
  const [health, setHealth] = React.useState<McpHealthSummary | null>(null);

  // Tools filter state
  const [toolSearch, setToolSearch] = React.useState("");
  const [toolRiskFilter, setToolRiskFilter] = React.useState<string>("all");
  const [riskDrafts, setRiskDrafts] = React.useState<Record<string, McpRisk>>({});
  const [timeoutDrafts, setTimeoutDrafts] = React.useState<Record<string, number>>({});
  const [permDrafts, setPermDrafts] = React.useState<Record<string, string>>({});

  // Live tool tester state
  const [selectedToolId, setSelectedToolId] = React.useState<string>("");
  const [testJson, setTestJson] = React.useState("{}");
  const [testResult, setTestResult] = React.useState<{
    kind: "result" | "approval" | "error";
    durationMs?: number | undefined;
    approvalUrl?: string | undefined;
    approvalId?: string | undefined;
    payload: string;
  } | null>(null);
  const [rateLimit, setRateLimit] = React.useState<RateLimitState | null>(null);

  // Health & alerts edit state
  const [pingInterval, setPingInterval] = React.useState<number>(0);
  const [alertThreshold, setAlertThreshold] = React.useState<number>(1000);

  // Settings / Auth edit state
  const [editName, setEditName] = React.useState("");
  const [editEndpoint, setEditEndpoint] = React.useState("");
  const [editStdioCmd, setEditStdioCmd] = React.useState("");
  const [editStdioArgs, setEditStdioArgs] = React.useState("");
  const [editStdioCwd, setEditStdioCwd] = React.useState("");
  const [editCredentialRef, setEditCredentialRef] = React.useState("");
  const [editOauthAccountId, setEditOauthAccountId] = React.useState("");
  const [headerRows, setHeaderRows] = React.useState<EditableHeaderRow[]>([]);
  const [logStatusFilter, setLogStatusFilter] = React.useState("all");

  const loadDrawerData = React.useCallback(async (serverId: string) => {
    setLoading(true);
    try {
      const [toolRes, execRes, healthRes] = await Promise.all([
        authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/tools`, { cache: "no-store" }),
        authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/executions`, { cache: "no-store" }),
        authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/health`, { cache: "no-store" }),
      ]);
      const toolData = (await toolRes.json()) as { tools?: McpTool[] };
      const execData = (await execRes.json()) as { executions?: McpExecution[] };
      const healthData = (await healthRes.json()) as McpHealthSummary;
      if (toolRes.ok) setTools(toolData.tools ?? []);
      if (execRes.ok) setExecutions(execData.executions ?? []);
      if (healthRes.ok) setHealth(healthData);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-details-load-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open || !server) return;
    setEditName(server.name);
    setEditEndpoint(server.endpoint);
    setEditStdioCmd(server.stdioCommand ?? "");
    setEditStdioArgs((server.stdioArgs ?? []).join("\n"));
    setEditStdioCwd(server.stdioCwd ?? "");
    setEditCredentialRef(
      server.credentialRefPath ?? (server.hasCredentialRef ? "__keep__" : ""),
    );
    setEditOauthAccountId(server.oauthAccountId ?? "");
    setPingInterval(server.pingIntervalMinutes ?? 0);
    setAlertThreshold(server.alertThresholdMs ?? 1000);
    setHeaderRows(
      (server.headers ?? []).map((h, idx) => ({
        id: `existing-${idx}-${h.name}`,
        name: h.name,
        value: "",
        keepExisting: true,
        masked: h.masked,
      })),
    );
    setTestResult(null);
    void loadDrawerData(server.id);
  }, [open, server, loadDrawerData]);

  const activeTool = React.useMemo(
    () => tools.find((t) => t.id === selectedToolId) ?? tools.find((t) => t.enabled) ?? tools[0] ?? null,
    [tools, selectedToolId],
  );

  React.useEffect(() => {
    if (!activeTool) return;
    if (selectedToolId !== activeTool.id) {
      setSelectedToolId(activeTool.id);
    }
    setTestJson(JSON.stringify(buildInitialJsonFromSchema(activeTool.inputSchema ?? {}), null, 2));
  }, [activeTool, selectedToolId]);

  if (!server) return null;

  const filteredTools = tools.filter((tool) => {
    if (toolRiskFilter !== "all" && tool.risk !== toolRiskFilter) return false;
    if (toolSearch.trim()) {
      const q = toolSearch.trim().toLowerCase();
      return tool.name.toLowerCase().includes(q) || tool.description.toLowerCase().includes(q);
    }
    return true;
  });

  const filteredExecutions = executions.filter(
    (ex) => logStatusFilter === "all" || ex.status === logStatusFilter,
  );

  const saveToolPolicy = async (tool: McpTool, nextEnabled: boolean, nextRisk?: McpRisk) => {
    if (!user?.isAdmin) return;
    setBusy(`policy-${tool.id}`);
    try {
      const risk = nextRisk ?? riskDrafts[tool.id] ?? tool.risk;
      const executionTimeoutMs = timeoutDrafts[tool.id] ?? tool.executionTimeoutMs;
      const permStr = permDrafts[tool.id];
      const permissions =
        permStr !== undefined
          ? permStr.split(",").map((s) => s.trim()).filter(Boolean)
          : tool.permissions;
      const res = await authFetch(
        `/v1/mcp/servers/${encodeURIComponent(server.id)}/tools/${encodeURIComponent(tool.id)}/policy`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: nextEnabled, risk, permissions, executionTimeoutMs }),
        },
      );
      const data = (await res.json()) as { tool?: McpTool; error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-tool-policy-update-failed"));
      toast.success(ar ? `تم تحديث سياسة ${tool.name}` : `Updated policy for ${tool.name}`);
      await loadDrawerData(server.id);
      await onServerUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-tool-policy-update-failed");
    } finally {
      setBusy(null);
    }
  };

  const runLiveToolTest = async () => {
    if (!activeTool) return;
    let parsedArgs: Record<string, unknown>;
    try {
      const raw = JSON.parse(testJson || "{}") as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error(ar ? "يجب أن تكون المعاملات كائن JSON" : "Arguments must be a JSON object");
      }
      parsedArgs = raw as Record<string, unknown>;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid JSON");
      return;
    }

    setBusy("test-tool");
    setTestResult(null);
    try {
      const res = await authFetch(
        `/v1/mcp/servers/${encodeURIComponent(server.id)}/tools/${encodeURIComponent(activeTool.id)}/call`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ arguments: parsedArgs }),
        },
      );
      const data = (await res.json()) as {
        requiresApproval?: boolean;
        approvalId?: string;
        approvalUrl?: string;
        durationMs?: number;
        result?: unknown;
        error?: string;
      };
      if (!res.ok) {
        const rl = extractRateLimitInfo(res, data);
        if (rl) {
          setRateLimit(rl);
          toast.warning(
            ar
              ? `تم تجاوز حد الطلبات (RATE_LIMITED). أعد المحاولة بعد ${rl.retryAfterSeconds} ثانية.`
              : `RATE_LIMITED. Retry in ${rl.retryAfterSeconds}s.`,
          );
          return;
        }
        setTestResult({
          kind: "error",
          payload: errorMessage(data, "mcp-tool-execution-failed"),
        });
        return;
      }
      setRateLimit(null);
      if (data.requiresApproval) {
        setTestResult({
          kind: "approval",
          approvalId: data.approvalId,
          approvalUrl: data.approvalUrl,
          payload: JSON.stringify(data, null, 2),
        });
        toast.info(ar ? "يتطلب التنفيذ موافقة المالك" : "Owner approval required before execution");
      } else {
        setTestResult({
          kind: "result",
          durationMs: data.durationMs,
          payload: JSON.stringify(data.result ?? data, null, 2),
        });
        toast.success(
          ar
            ? `تم التنفيذ بنجاح (${data.durationMs ?? 0}ms)`
            : `Executed successfully (${data.durationMs ?? 0}ms)`,
        );
      }
      await loadDrawerData(server.id);
    } catch (err) {
      setTestResult({
        kind: "error",
        payload: err instanceof Error ? err.message : "mcp-tool-execution-failed",
      });
    } finally {
      setBusy(null);
    }
  };

  const saveHealthSettings = async () => {
    setBusy("save-health");
    try {
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pingIntervalMinutes: pingInterval,
          alertThresholdMs: alertThreshold,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-health-update-failed"));
      toast.success(ar ? "تم حفظ إعدادات المراقبة والتنبيهات" : "Health monitoring settings saved");
      await onServerUpdated();
      await loadDrawerData(server.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-health-update-failed");
    } finally {
      setBusy(null);
    }
  };

  const saveServerSettings = async () => {
    setBusy("save-settings");
    try {
      const headersPayload = headerRows
        .filter((h) => h.name.trim())
        .map((h) => ({
          name: h.name.trim(),
          ...(h.value.trim() ? { value: h.value.trim() } : {}),
          keepExisting: h.keepExisting && !h.value.trim(),
        }));
      const keepingExistingCredential = editCredentialRef === "__keep__";
      const hasCredential = keepingExistingCredential || Boolean(editCredentialRef.trim());
      const authMode: McpAuthMode =
        [hasCredential, Boolean(editOauthAccountId), headersPayload.length > 0].filter(Boolean).length > 1
          ? "mixed"
          : editOauthAccountId
            ? "oauth-account"
            : hasCredential
              ? "vault-bearer"
              : headersPayload.length > 0
                ? "custom-headers"
                : "none";

      const payload: Record<string, unknown> = {
        name: editName.trim(),
        authMode,
        ...(keepingExistingCredential ? {} : { credentialRef: editCredentialRef.trim() || null }),
        oauthAccountId: editOauthAccountId || null,
        headers: headersPayload,
        replaceHeaders: true,
      };
      if (server.transport === "stdio") {
        payload.stdioCommand = editStdioCmd.trim();
        payload.stdioArgs = editStdioArgs.split("\n").map((s) => s.trim()).filter(Boolean);
        payload.stdioCwd = editStdioCwd.trim() || null;
      } else {
        payload.endpoint = editEndpoint.trim();
      }
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-server-update-failed"));
      toast.success(ar ? "تم تحديث إعدادات الخادم والمصادقة" : "Server settings and auth updated");
      await onServerUpdated();
      await loadDrawerData(server.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-server-update-failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={dir === "rtl" ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2 pe-6">
            <div className="min-w-0">
              <SheetTitle className="flex items-center gap-2 text-base">
                <span className={`size-2 shrink-0 rounded-full ${serverStatusDotClass(server)}`} />
                <span className="truncate">{server.name}</span>
              </SheetTitle>
              <SheetDescription className="mt-0.5 truncate font-mono text-[11px]" dir="ltr">
                {server.transport} · {server.endpoint}
                {server.protocolVersion ? ` · v${server.protocolVersion}` : ""}
              </SheetDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={busy !== null}
                onClick={() => void onPingServer(server).then(() => loadDrawerData(server.id))}
              >
                <Activity className="size-3" aria-hidden="true" />
                <span>{ar ? "فحص" : "Ping"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={!server.enabled || busy !== null}
                onClick={() => void onRefreshTools(server).then(() => loadDrawerData(server.id))}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                <span>{ar ? "اكتشاف الأدوات" : "Refresh"}</span>
              </Button>
            </div>
          </div>
        </SheetHeader>

        <Tabs dir={dir} value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mt-3 space-y-4">
          <div className="overflow-x-auto border-b border-border pb-px">
            <TabsList variant="line" className="h-9 w-full justify-start gap-1 sm:w-fit">
              <TabsTrigger value="tools" className="h-8 px-2.5 text-xs whitespace-nowrap">
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>{ar ? `الأدوات (${tools.length})` : `Tools (${tools.length})`}</span>
              </TabsTrigger>
              <TabsTrigger value="tester" className="h-8 px-2.5 text-xs whitespace-nowrap">
                <Terminal className="size-3.5" aria-hidden="true" />
                <span>{ar ? "مختبر الأدوات" : "Live Tester"}</span>
              </TabsTrigger>
              <TabsTrigger value="health" className="h-8 px-2.5 text-xs whitespace-nowrap">
                <Activity className="size-3.5" aria-hidden="true" />
                <span>{ar ? "الصحة والتنبيهات" : "Health & Alerts"}</span>
              </TabsTrigger>
              <TabsTrigger value="settings" className="h-8 px-2.5 text-xs whitespace-nowrap">
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>{ar ? "المصادقة والسجل" : "Auth & Logs"}</span>
              </TabsTrigger>
            </TabsList>
          </div>

          {loading ? (
            <div className="space-y-2 py-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <>
              <TabsContent value="tools" className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[180px] flex-1">
                    <Search className="pointer-events-none absolute start-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                    <input
                      value={toolSearch}
                      onChange={(e) => setToolSearch(e.target.value)}
                      placeholder={ar ? "بحث في الأدوات..." : "Filter tools..."}
                      className="h-8 w-full rounded-md border border-border bg-background ps-8 pe-2.5 text-xs outline-none focus:border-primary"
                    />
                  </div>
                  <select
                    value={toolRiskFilter}
                    onChange={(e) => setToolRiskFilter(e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  >
                    <option value="all">{ar ? "كل المخاطر" : "All risks"}</option>
                    <option value="unknown">unknown</option>
                    <option value="read">read</option>
                    <option value="write">write</option>
                    <option value="destructive">destructive</option>
                  </select>
                </div>

                {filteredTools.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    {tools.length === 0
                      ? ar
                        ? "لم يتم اكتشاف أي أدوات بعد. اضغط «اكتشاف الأدوات»."
                        : "No tools discovered yet. Click Refresh to discover tools."
                      : ar
                        ? "لا توجد أدوات تطابق الفلتر الحالي."
                        : "No tools match the current filter."}
                  </div>
                ) : (
                  <div className="divide-y divide-border rounded-md border border-border">
                    {filteredTools.map((tool) => {
                      const draftRisk = riskDrafts[tool.id] ?? tool.risk;
                      const draftTimeout = timeoutDrafts[tool.id] ?? tool.executionTimeoutMs;
                      const draftPerms = permDrafts[tool.id] ?? tool.permissions.join(", ");
                      const riskTone =
                        draftRisk === "destructive"
                          ? "text-destructive"
                          : draftRisk === "write"
                            ? "text-amber-600 dark:text-amber-400"
                            : draftRisk === "read"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-muted-foreground";
                      return (
                        <div key={tool.id} className="space-y-2 p-3 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 font-mono">
                                <span className="font-medium text-foreground">{tool.name}</span>
                                <span className={`text-[11px] ${riskTone}`}>· {tool.risk}</span>
                                <span className="text-[11px] text-muted-foreground">· v{tool.version.slice(0, 8)}</span>
                                {tool.status !== "available" && (
                                  <span className="text-[11px] text-destructive">· {tool.status}</span>
                                )}
                              </div>
                              {tool.description && (
                                <p className="mt-1 text-[11px] text-muted-foreground">{tool.description}</p>
                              )}
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => {
                                setSelectedToolId(tool.id);
                                setTab("tester");
                              }}
                            >
                              <Play className="size-3" aria-hidden="true" />
                              <span>{ar ? "اختبار" : "Test"}</span>
                            </Button>
                          </div>

                          {user?.isAdmin ? (
                            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-12 sm:items-end">
                              <label className="space-y-1 sm:col-span-3">
                                <span className="text-[10px] text-muted-foreground">{ar ? "الخطر" : "Risk"}</span>
                                <select
                                  value={draftRisk}
                                  onChange={(e) =>
                                    setRiskDrafts((prev) => ({ ...prev, [tool.id]: e.target.value as McpRisk }))
                                  }
                                  className="h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]"
                                >
                                  <option value="unknown">unknown</option>
                                  <option value="read">read</option>
                                  <option value="write">write</option>
                                  <option value="destructive">destructive</option>
                                </select>
                              </label>
                              <label className="space-y-1 sm:col-span-2">
                                <span className="text-[10px] text-muted-foreground">{ar ? "المهلة (ms)" : "Timeout"}</span>
                                <input
                                  type="number"
                                  min={100}
                                  max={300000}
                                  value={draftTimeout}
                                  onChange={(e) =>
                                    setTimeoutDrafts((prev) => ({
                                      ...prev,
                                      [tool.id]: Number(e.target.value) || 30000,
                                    }))
                                  }
                                  className="h-7 w-full rounded border border-border bg-background px-1.5 font-mono text-[11px] tabular-nums"
                                />
                              </label>
                              <label className="space-y-1 sm:col-span-4">
                                <span className="text-[10px] text-muted-foreground">{ar ? "الصلاحيات (مفصولة بفاصلة)" : "Permissions"}</span>
                                <input
                                  value={draftPerms}
                                  onChange={(e) =>
                                    setPermDrafts((prev) => ({ ...prev, [tool.id]: e.target.value }))
                                  }
                                  placeholder="repo:read, issues:write"
                                  className="h-7 w-full rounded border border-border bg-background px-1.5 font-mono text-[11px]"
                                  dir="ltr"
                                />
                              </label>
                              <div className="flex items-center gap-1.5 sm:col-span-3 sm:justify-end">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={busy === `policy-${tool.id}`}
                                  onClick={() => void saveToolPolicy(tool, tool.enabled)}
                                >
                                  <Save className="size-3" aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant={tool.enabled ? "outline" : "default"}
                                  size="sm"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={busy === `policy-${tool.id}` || (!tool.enabled && draftRisk === "unknown")}
                                  onClick={() => void saveToolPolicy(tool, !tool.enabled)}
                                >
                                  {tool.enabled ? (ar ? "تعطيل" : "Disable") : ar ? "تفعيل" : "Enable"}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="text-[11px] text-muted-foreground">
                              {tool.enabled ? (ar ? "مفعّلة" : "Enabled") : ar ? "معطّلة" : "Disabled"} ·{" "}
                              {tool.executionTimeoutMs}ms ·{" "}
                              {tool.permissions.length > 0 ? tool.permissions.join(", ") : ar ? "بدون صلاحيات محددة" : "no scoped perms"}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="tester" className="space-y-3">
                {tools.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                    {ar ? "اكتشف الأدوات أولاً لتشغيل المختبر الحي." : "Discover tools first to use the live tester."}
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        {ar ? "اختر الأداة" : "Select tool"}
                      </label>
                      <select
                        value={activeTool?.id ?? ""}
                        onChange={(e) => {
                          setSelectedToolId(e.target.value);
                          setTestResult(null);
                        }}
                        className="h-9 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs"
                      >
                        {tools.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.risk}{t.enabled ? "" : " · disabled"})
                          </option>
                        ))}
                      </select>
                      {activeTool && !activeTool.enabled && (
                        <p className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                          <span>
                            {ar
                              ? "هذه الأداة معطّلة حالياً. يجب تفعيلها وتصنيف خطرها قبل التنفيذ."
                              : "This tool is disabled. Enable and classify its risk in the Tools tab before executing."}
                          </span>
                        </p>
                      )}
                      {activeTool && (activeTool.risk === "write" || activeTool.risk === "destructive") && (
                        <p className="text-[11px] text-muted-foreground">
                          {ar
                            ? "الأدوات من نوع write / destructive تتطلب موافقة المالك الصريحة قبل التنفيذ."
                            : "Write/destructive tools require explicit owner approval before execution."}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        {ar ? "معاملات الاستدعاء (JSON)" : "Arguments (JSON)"}
                      </label>
                      <textarea
                        dir="ltr"
                        rows={8}
                        value={testJson}
                        onChange={(e) => setTestJson(e.target.value)}
                        className="w-full rounded-md border border-border bg-muted/20 p-2.5 font-mono text-xs leading-relaxed outline-none focus:border-primary"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={!activeTool || !activeTool.enabled || busy === "test-tool" || (rateLimit !== null && rateLimit.resetAtMs > Date.now())}
                        onClick={() => void runLiveToolTest()}
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>{busy === "test-tool" ? (ar ? "جاري التشغيل..." : "Running...") : ar ? "تشغيل الأداة الآن" : "Run tool"}</span>
                      </Button>
                    </div>

                    <RateLimitBanner
                      state={rateLimit}
                      onRetry={() => {
                        setRateLimit(null);
                        void runLiveToolTest();
                      }}
                      onDismiss={() => setRateLimit(null)}
                    />

                    {testResult && (
                      <div
                        className={`space-y-1.5 rounded-md border p-3 text-xs ${
                          testResult.kind === "error"
                            ? "border-destructive/40 bg-destructive/5"
                            : testResult.kind === "approval"
                              ? "border-amber-500/40 bg-amber-500/5"
                              : "border-emerald-500/40 bg-emerald-500/5"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <span>
                            {testResult.kind === "error"
                              ? ar ? "فشل التنفيذ" : "Execution failed"
                              : testResult.kind === "approval"
                                ? ar ? "بانتظار موافقة المالك" : "Pending owner approval"
                                : ar ? "نتيجة التنفيذ (مقنّعة)" : "Result (redacted)"}
                          </span>
                          {testResult.durationMs !== undefined && (
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {testResult.durationMs}ms
                            </span>
                          )}
                        </div>
                        {testResult.approvalUrl && (
                          <a
                            href={testResult.approvalUrl}
                            className="inline-block text-[11px] font-medium text-primary underline"
                          >
                            {ar ? "فتح طلب الموافقة في سجل التدقيق" : "Open approval request in Audit"}
                          </a>
                        )}
                        <pre dir="ltr" className="max-h-60 overflow-auto rounded bg-background/80 p-2 font-mono text-[11px]">
                          {testResult.payload}
                        </pre>
                      </div>
                    )}
                  </>
                )}
              </TabsContent>

              <TabsContent value="health" className="space-y-4">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-4">
                  <div className="bg-background p-2.5">
                    <div className="text-[10px] text-muted-foreground">{ar ? "نسبة التوفر" : "Uptime"}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {health?.uptimePercent !== null && health?.uptimePercent !== undefined ? `${health.uptimePercent}%` : "—"}
                    </div>
                  </div>
                  <div className="bg-background p-2.5">
                    <div className="text-[10px] text-muted-foreground">{ar ? "متوسط التأخير" : "Avg Latency"}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {health?.avgLatencyMs !== null && health?.avgLatencyMs !== undefined ? `${health.avgLatencyMs}ms` : "—"}
                    </div>
                  </div>
                  <div className="bg-background p-2.5">
                    <div className="text-[10px] text-muted-foreground">P95</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {health?.p95LatencyMs !== null && health?.p95LatencyMs !== undefined ? `${health.p95LatencyMs}ms` : "—"}
                    </div>
                  </div>
                  <div className="bg-background p-2.5">
                    <div className="text-[10px] text-muted-foreground">{ar ? "إجمالي الفحوصات" : "Checks"}</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {health?.totalChecks ?? 0}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium">{ar ? "إعدادات الفحص التلقائي والتنبيهات" : "Automated Health & Alerts"}</span>
                    <LatencySparkline
                      samples={(health?.checks ?? []).slice(0, 20).reverse().map((c) => c.latencyMs ?? 0)}
                      {...(typeof server.lastLatencyMs === "number" ? { latestMs: server.lastLatencyMs } : {})}
                      live={server.enabled && server.status === "ready"}
                      width={96}
                      height={20}
                      showValue
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
                    <label className="space-y-1 text-xs">
                      <span className="text-[11px] text-muted-foreground">{ar ? "فترة الفحص" : "Check interval"}</span>
                      <select
                        value={pingInterval}
                        onChange={(e) => setPingInterval(Number(e.target.value))}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                      >
                        <option value={0}>{ar ? "معطّل (يدوي)" : "Off (manual)"}</option>
                        <option value={1}>{ar ? "كل دقيقة" : "Every 1m"}</option>
                        <option value={5}>{ar ? "كل 5 دقائق" : "Every 5m"}</option>
                        <option value={15}>{ar ? "كل 15 دقيقة" : "Every 15m"}</option>
                        <option value={60}>{ar ? "كل ساعة" : "Every 60m"}</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-[11px] text-muted-foreground">{ar ? "حد تنبيه التأخير (ms)" : "Alert threshold (ms)"}</span>
                      <input
                        type="number"
                        min={50}
                        max={60000}
                        value={alertThreshold}
                        onChange={(e) => setAlertThreshold(Number(e.target.value) || 1000)}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs tabular-nums"
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8"
                      disabled={busy === "save-health"}
                      onClick={() => void saveHealthSettings()}
                    >
                      <Save className="size-3.5" aria-hidden="true" />
                      <span>{busy === "save-health" ? (ar ? "جاري الحفظ..." : "Saving...") : ar ? "حفظ الإعدادات" : "Save"}</span>
                    </Button>
                  </div>
                </div>

                {health && health.alerts.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium">{ar ? "التنبيهات المسجّلة" : "Recorded Alerts"}</div>
                    <div className="divide-y divide-border rounded-md border border-border">
                      {health.alerts.slice(0, 8).map((alert) => (
                        <div key={alert.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-foreground">{alert.title}</div>
                            <div className="text-[11px] text-muted-foreground">{alert.message}</div>
                          </div>
                          <span className={`shrink-0 text-[11px] ${alert.status === "open" ? "text-destructive" : "text-muted-foreground"}`}>
                            {alert.status} · {formatRelativeTime(alert.createdAt, ar)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-medium">{ar ? "آخر الفحوصات" : "Recent Checks"}</div>
                  {(!health || health.checks.length === 0) ? (
                    <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد فحوصات محفوظة بعد." : "No health checks recorded yet."}
                    </div>
                  ) : (
                    <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
                      {health.checks.slice(0, 30).map((chk) => (
                        <div key={chk.id} className="flex items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]">
                          <div className="flex items-center gap-2">
                            <span className={`size-1.5 rounded-full ${chk.status === "ok" ? "bg-emerald-500" : "bg-rose-500"}`} />
                            <span>{chk.status}</span>
                            <span className="text-muted-foreground">· {chk.source}</span>
                            {chk.errorCode && <span className="text-destructive">· {chk.errorCode}</span>}
                          </div>
                          <div className="flex items-center gap-3 tabular-nums text-muted-foreground">
                            <span>{chk.latencyMs !== null ? `${chk.latencyMs}ms` : "—"}</span>
                            <span>{formatRelativeTime(chk.checkedAt, ar)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="settings" className="space-y-4">
                <div className="space-y-3 rounded-md border border-border p-3 text-xs">
                  <div className="font-medium">{ar ? "الاتصال والمصادقة" : "Endpoint & Authentication"}</div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-muted-foreground">{ar ? "اسم الخادم" : "Name"}</span>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                      />
                    </label>
                    {server.transport === "stdio" ? (
                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">{ar ? "الأمر (command)" : "Command"}</span>
                        <input
                          dir="ltr"
                          value={editStdioCmd}
                          onChange={(e) => setEditStdioCmd(e.target.value)}
                          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs"
                        />
                      </label>
                    ) : (
                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">{ar ? "عنوان الخادم" : "Endpoint URL"}</span>
                        <input
                          dir="ltr"
                          value={editEndpoint}
                          onChange={(e) => setEditEndpoint(e.target.value)}
                          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs"
                        />
                      </label>
                    )}
                  </div>

                  {server.transport === "stdio" && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">{ar ? "المعاملات (سطر لكل معامل)" : "Args (one per line)"}</span>
                        <textarea
                          dir="ltr"
                          rows={3}
                          value={editStdioArgs}
                          onChange={(e) => setEditStdioArgs(e.target.value)}
                          className="w-full rounded-md border border-border bg-background p-2 font-mono text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">{ar ? "مجلد العمل (CWD)" : "Working directory"}</span>
                        <input
                          dir="ltr"
                          value={editStdioCwd}
                          onChange={(e) => setEditStdioCwd(e.target.value)}
                          className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs"
                        />
                      </label>
                    </div>
                  )}

                  {server.transport !== "stdio" && (
                    <>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="text-[11px] text-muted-foreground">
                            {ar ? "مرجع خزنة الأسرار (Vault Bearer)" : "Vault Secret (Bearer)"}
                          </span>
                          <select
                            value={editCredentialRef}
                            onChange={(e) => setEditCredentialRef(e.target.value)}
                            className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                          >
                            <option value="">{ar ? "— بدون —" : "— None —"}</option>
                            {server.hasCredentialRef && !server.credentialRefPath && (
                              <option value="__keep__">
                                {ar ? "— الإبقاء على السر الحالي —" : "— Keep existing vault secret —"}
                              </option>
                            )}
                            {authOptions.vaultSecrets.map((s) => (
                              <option key={s.id} value={s.vaultRef}>
                                {s.vaultRef} ({s.maskedHint})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] text-muted-foreground">
                            {ar ? "ربط حساب OAuth" : "Linked OAuth Account"}
                          </span>
                          <select
                            value={editOauthAccountId}
                            onChange={(e) => setEditOauthAccountId(e.target.value)}
                            className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                          >
                            <option value="">{ar ? "— بدون —" : "— None —"}</option>
                            {authOptions.oauthAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.accountLabel} · {a.appId}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-muted-foreground">
                            {ar ? "الرؤوس المخصصة المشفّرة (Custom Headers)" : "Encrypted Custom Headers"}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              setHeaderRows((prev) => [
                                ...prev,
                                { id: `new-${Date.now()}`, name: "", value: "", keepExisting: false },
                              ])
                            }
                          >
                            <Plus className="size-3" aria-hidden="true" />
                            <span>{ar ? "رأس" : "Header"}</span>
                          </Button>
                        </div>
                        {headerRows.map((row) => (
                          <div key={row.id} className="grid grid-cols-12 items-center gap-1.5">
                            <input
                              dir="ltr"
                              placeholder="X-API-Key"
                              value={row.name}
                              onChange={(e) =>
                                setHeaderRows((prev) =>
                                  prev.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r)),
                                )
                              }
                              className="col-span-5 h-7 rounded border border-border bg-background px-2 font-mono text-[11px]"
                            />
                            <input
                              dir="ltr"
                              type="password"
                              placeholder={row.keepExisting && row.masked ? row.masked : ar ? "قيمة جديدة" : "Value"}
                              value={row.value}
                              onChange={(e) =>
                                setHeaderRows((prev) =>
                                  prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                                )
                              }
                              className="col-span-6 h-7 rounded border border-border bg-background px-2 font-mono text-[11px]"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="col-span-1 h-7 px-0 text-muted-foreground hover:text-destructive"
                              onClick={() => setHeaderRows((prev) => prev.filter((r) => r.id !== row.id))}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="flex justify-end pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy === "save-settings"}
                      onClick={() => void saveServerSettings()}
                    >
                      <Save className="size-3.5" aria-hidden="true" />
                      <span>{busy === "save-settings" ? (ar ? "جاري الحفظ..." : "Saving...") : ar ? "حفظ التغييرات" : "Save changes"}</span>
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">{ar ? "سجل تنفيذ الأدوات" : "Tool Execution Logs"}</span>
                    <select
                      value={logStatusFilter}
                      onChange={(e) => setLogStatusFilter(e.target.value)}
                      className="h-7 rounded border border-border bg-background px-2 text-[11px]"
                    >
                      <option value="all">{ar ? "الكل" : "All"}</option>
                      <option value="completed">completed</option>
                      <option value="failed">failed</option>
                      <option value="running">running</option>
                    </select>
                  </div>
                  {filteredExecutions.length === 0 ? (
                    <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد سجلات تنفيذ بعد." : "No execution logs yet."}
                    </div>
                  ) : (
                    <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
                      {filteredExecutions.map((ex) => (
                        <div key={ex.id} className="flex items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]">
                          <div className="min-w-0 truncate">
                            <span className={ex.status === "completed" ? "text-emerald-600 dark:text-emerald-400" : ex.status === "failed" ? "text-destructive" : "text-amber-600 dark:text-amber-400"}>
                              {ex.status}
                            </span>
                            <span className="text-muted-foreground"> · {ex.toolId.slice(0, 8)}</span>
                            {ex.errorCode && <span className="text-destructive"> · {ex.errorCode}</span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-3 tabular-nums text-muted-foreground">
                            <span>{ex.durationMs !== null && ex.durationMs !== undefined ? `${ex.durationMs}ms` : "—"}</span>
                            <span>{formatRelativeTime(ex.startedAt, ar)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>
            </>
          )}
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
