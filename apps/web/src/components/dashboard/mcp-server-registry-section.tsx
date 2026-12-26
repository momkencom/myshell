"use client";

import * as React from "react";
import { Activity, Plus, RefreshCw, ShieldCheck, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { LatencySparkline } from "@/components/dashboard/latency-sparkline";
import {
  Dialog,
  DialogContent,

  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type McpServer = {
  id: string;
  name: string;
  transport: string;
  endpoint: string;
  stdioCommand?: string | null;
  stdioArgs?: string[];
  stdioCwd?: string | null;
  status: string;
  enabled: boolean;
  protocolVersion?: string | null;
  lastDiscoveredAt?: string | null;
  latencyHistory?: number[];
};

type McpRisk = "read" | "write" | "destructive";

type McpTool = {
  id: string;
  connectorId?: string | null;
  deviceId?: string | null;
  name: string;
  description: string;
  status: string;
  enabled: boolean;
  risk: string;
  version: string;
  permissions: string[];
  executionTimeoutMs: number;
  inputSchema: Record<string, unknown>;
  lastDiscoveredAt: string;
};

type McpExecution = {
  id: string;
  toolId: string;
  status: string;
  errorCode?: string | null;
  durationMs?: number | null;
  startedAt: string;
};

function errorMessage(data: unknown, fallback: string) {
  return data && typeof data === "object" && "error" in data && typeof data.error === "string"
    ? data.error
    : fallback;
}

function serverDotClass(server: McpServer) {
  if (!server.enabled) return "bg-muted-foreground/50";
  if (server.status === "healthy" || server.status === "connected" || server.status === "ready") {
    return "bg-emerald-500";
  }
  if (server.status === "error" || server.status === "unreachable") {
    return "bg-rose-500";
  }
  return "bg-amber-500";
}

export function McpServerRegistrySection() {
  const { locale } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";
  const [servers, setServers] = React.useState<McpServer[]>([]);
  const [tools, setTools] = React.useState<Record<string, McpTool[]>>({});
  const [executions, setExecutions] = React.useState<Record<string, McpExecution[]>>({});
  const [selectedServerId, setSelectedServerId] = React.useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = React.useState(false);
  const [disableTarget, setDisableTarget] = React.useState<McpServer | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [detailsLoading, setDetailsLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [riskSelections, setRiskSelections] = React.useState<Record<string, McpRisk>>({});
  const [pingIntervalMinutes, setPingIntervalMinutes] = React.useState<number>(0);
  const [alertThresholdMs, setAlertThresholdMs] = React.useState<number>(500);

  const [name, setName] = React.useState("");
  const [endpoint, setEndpoint] = React.useState("");
  const [transport, setTransport] = React.useState("streamable-http");
  const [stdioCommand, setStdioCommand] = React.useState("");
  const [stdioArgs, setStdioArgs] = React.useState("");
  const [stdioCwd, setStdioCwd] = React.useState("");

  const selectedServer = React.useMemo(
    () => servers.find((s) => s.id === selectedServerId) ?? null,
    [servers, selectedServerId],
  );

  const loadServers = React.useCallback(async () => {
    try {
      const response = await authFetch("/v1/mcp/servers", { cache: "no-store" });
      const data = (await response.json()) as { servers?: McpServer[]; error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-list-failed"));
      setServers(Array.isArray(data.servers) ? data.servers : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-list-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadServers();
  }, [loadServers]);

  React.useEffect(() => {
    if (pingIntervalMinutes <= 0) return;
    const intervalMs = pingIntervalMinutes * 60 * 1000;
    const timer = setInterval(() => {
      servers
        .filter((s) => s.enabled && ["streamable-http", "sse", "stdio"].includes(s.transport))
        .forEach((server) => {
          void (async () => {
            try {
              const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/ping`, {
                method: "POST",
              });
              const data = (await response.json()) as { ok?: boolean; latencyMs?: number };
              const latencyMs = data.latencyMs ?? 0;
              if (response.ok && data.ok) {
                setServers((prev) =>
                  prev.map((s) =>
                    s.id === server.id
                      ? {
                          ...s,
                          status: "ready",
                          latencyHistory: [...(s.latencyHistory ?? []).slice(-19), latencyMs],
                        }
                      : s,
                  ),
                );
                if (latencyMs > alertThresholdMs) {
                  toast.warning(
                    ar
                      ? `تنبيه تلقائي: تأخير مرتفع في "${server.name}" (${latencyMs}ms)`
                      : `Alert: High latency on "${server.name}" (${latencyMs}ms)`,
                  );
                }
              } else {
                setServers((prev) =>
                  prev.map((s) => (s.id === server.id ? { ...s, status: "degraded" } : s)),
                );
                toast.error(
                  ar
                    ? `تنبيه: خادم MCP غير متجيب "${server.name}"`
                    : `Alert: MCP server unreachable "${server.name}"`,
                );
              }
            } catch {
              setServers((prev) =>
                prev.map((s) => (s.id === server.id ? { ...s, status: "degraded" } : s)),
              );
            }
          })();
        });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [pingIntervalMinutes, servers, alertThresholdMs, ar]);

  const loadDetails = async (serverId: string) => {
    setDetailsLoading(true);
    try {
      const [toolResponse, executionResponse] = await Promise.all([
        authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/tools`, { cache: "no-store" }),
        authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/executions`, { cache: "no-store" }),
      ]);
      const toolData = (await toolResponse.json()) as { tools?: McpTool[]; error?: string };
      const executionData = (await executionResponse.json()) as { executions?: McpExecution[]; error?: string };
      if (!toolResponse.ok) throw new Error(errorMessage(toolData, "mcp-tool-list-failed"));
      if (!executionResponse.ok) throw new Error(errorMessage(executionData, "mcp-execution-list-failed"));
      setTools((current) => ({ ...current, [serverId]: toolData.tools ?? [] }));
      setExecutions((current) => ({ ...current, [serverId]: executionData.executions ?? [] }));
    } finally {
      setDetailsLoading(false);
    }
  };

  const resetForm = () => {
    setName("");
    setEndpoint("");
    setTransport("streamable-http");
    setStdioCommand("");
    setStdioArgs("");
    setStdioCwd("");
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy("register");
    try {
      const payload =
        transport === "stdio"
          ? {
              name: name.trim(),
              transport,
              stdioCommand: stdioCommand.trim(),
              stdioArgs: stdioArgs
                .split("\n")
                .map((item) => item.trim())
                .filter(Boolean),
              ...(stdioCwd.trim() ? { stdioCwd: stdioCwd.trim() } : {}),
            }
          : { name: name.trim(), endpoint: endpoint.trim(), transport };
      const response = await authFetch("/v1/mcp/servers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-registration-failed"));
      resetForm();
      setRegisterOpen(false);
      toast.success(ar ? "تم تسجيل خادم MCP" : "MCP server registered");
      await loadServers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-registration-failed");
    } finally {
      setBusy(null);
    }
  };

  const refresh = async (server: McpServer) => {
    setBusy(server.id);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/refresh`, {
        method: "POST",
        body: "{}",
      });
      const data = (await response.json()) as { error?: string; discoveredToolsCount?: number };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-refresh-failed"));
      toast.success(
        ar ? `تم اكتشاف ${data.discoveredToolsCount ?? 0} أداة` : `Discovered ${data.discoveredToolsCount ?? 0} tools`,
      );
      await loadServers();
      await loadDetails(server.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-refresh-failed");
      await loadServers();
    } finally {
      setBusy(null);
    }
  };

  const pingServer = async (server: McpServer) => {
    setBusy(`ping-${server.id}`);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/ping`, {
        method: "POST",
      });
      const data = (await response.json()) as { ok?: boolean; latencyMs?: number; error?: string };
      if (!response.ok || !data.ok) {
        throw new Error(errorMessage(data, "ping-failed"));
      }
      const latencyMs = data.latencyMs ?? 0;
      setServers((prev) =>
        prev.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: "ready",
                latencyHistory: [...(s.latencyHistory ?? []).slice(-19), latencyMs],
              }
            : s,
        ),
      );
      toast.success(
        ar
          ? `الاتصال ناجح · ${latencyMs} مللي ثانية`
          : `Ping successful · ${latencyMs}ms`,
      );
      if (latencyMs > alertThresholdMs) {
        toast.warning(
          ar
            ? `تنبيه: تجاوزت تأخيرات الخادم "${server.name}" الحد (${latencyMs}ms > ${alertThresholdMs}ms)`
            : `Alert: Server "${server.name}" latency exceeded threshold (${latencyMs}ms > ${alertThresholdMs}ms)`,
        );
      }
      await loadServers();
    } catch (error) {
      setServers((prev) =>
        prev.map((s) =>
          s.id === server.id
            ? {
                ...s,
                status: "degraded",
              }
            : s,
        ),
      );
      toast.error(error instanceof Error ? error.message : "ping-failed");
      await loadServers();
    } finally {
      setBusy(null);
    }
  };


  const confirmDisable = async () => {
    if (!disableTarget) return;
    const target = disableTarget;
    setBusy(target.id);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-disable-failed"));
      toast.success(ar ? "تم تعطيل الخادم" : "Server disabled");
      setDisableTarget(null);
      await loadServers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-disable-failed");
    } finally {
      setBusy(null);
    }
  };

  const setToolPolicy = async (serverId: string, tool: McpTool, enabled: boolean, risk: McpRisk) => {
    if (!user?.isAdmin) return;
    setBusy(tool.id);
    try {
      const response = await authFetch(
        `/v1/mcp/servers/${encodeURIComponent(serverId)}/tools/${encodeURIComponent(tool.id)}/policy`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled, risk }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-tool-policy-update-failed"));
      await loadDetails(serverId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-tool-policy-update-failed");
    } finally {
      setBusy(null);
    }
  };

  const openInspector = async (server: McpServer) => {
    setSelectedServerId(server.id);
    try {
      await loadDetails(server.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-details-failed");
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">
            {ar ? "سجل خوادم MCP المعتمدة" : "Gateway MCP server registry"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "تبدأ الأدوات المكتشفة معطّلة. يصنّف المسؤول مخاطر القراءة والكتابة والتدمير؛ وتتطلب الكتابة موافقة المالك والتنفيذ التدميري موافقة لمرة واحدة."
              : "Discovered tools start disabled. Administrators classify read, write, or destructive risk; write calls require owner approval and destructive calls are one-shot."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>{ar ? "جدول الفحص:" : "Ping Schedule:"}</span>
            <select
              value={pingIntervalMinutes}
              onChange={(e) => setPingIntervalMinutes(Number(e.target.value))}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground"
            >
              <option value={0}>{ar ? "معطّل" : "Disabled"}</option>
              <option value={1}>{ar ? "كل دقيقة (1م)" : "Every 1m"}</option>
              <option value={5}>{ar ? "كل 5 دقائق (5م)" : "Every 5m"}</option>
              <option value={15}>{ar ? "كل 15 دقيقة (15م)" : "Every 15m"}</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>{ar ? "تنبيه التأخير:" : "Alert Threshold:"}</span>
            <select
              value={alertThresholdMs}
              onChange={(e) => setAlertThresholdMs(Number(e.target.value))}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground"
            >
              <option value={200}>200ms</option>
              <option value={350}>350ms</option>
              <option value={500}>500ms</option>
              <option value={1000}>1000ms</option>
            </select>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => void loadServers()}
          >
            <RefreshCw className="me-1.5 size-3.5" aria-hidden="true" />
            {ar ? "تحديث" : "Refresh"}
          </Button>
          <Button
            type="button"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => {
              resetForm();
              setRegisterOpen(true);
            }}
          >
            <Plus className="me-1.5 size-3.5" aria-hidden="true" />
            {ar ? "تسجيل خادم MCP" : "Register MCP server"}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i}>
              <CardContent className="space-y-3 p-4">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-64" />
                  <Skeleton className="h-3 w-32" />
                </div>
                <div className="flex items-center gap-2 border-t border-border pt-3">
                  <Skeleton className="h-8 w-16" />
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-8 w-24" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : servers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-5 py-10 text-center space-y-2">
          <p className="text-sm font-medium text-foreground">
            {ar ? "لا توجد خوادم MCP مسجلة بعد." : "No MCP servers registered yet."}
          </p>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "سجّل خادماً جديداً أو وافق على خادم مكتشف من تبويب الاكتشاف والفحوصات."
              : "Register an endpoint manually or approve a local discovery from the Discovery & Health tab."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {servers.map((server) => (
            <Card key={server.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className={`inline-block size-1.5 rounded-full ${serverDotClass(server)}`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-semibold text-foreground">{server.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {server.status} · {server.transport}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-xs font-mono text-muted-foreground" dir="ltr">
                      {server.transport === "stdio" && server.stdioCommand
                        ? `${server.stdioCommand}${server.stdioArgs?.length ? ` ${server.stdioArgs.join(" ")}` : ""}`
                        : server.endpoint}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                      {server.protocolVersion
                        ? `MCP ${server.protocolVersion}`
                        : ar
                          ? "لم يتم التهيئة"
                          : "Not initialized"}{" "}
                      ·{" "}
                      {server.lastDiscoveredAt
                        ? new Date(server.lastDiscoveredAt).toLocaleString()
                        : ar
                          ? "لم يُكتشف بعد"
                          : "Never discovered"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <LatencySparkline
                      samples={server.latencyHistory ?? []}
                      width={68}
                      height={20}
                      showValue={true}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    className="whitespace-nowrap"
                    disabled={
                      busy === `ping-${server.id}` ||
                      !server.enabled ||
                      !["streamable-http", "sse", "stdio"].includes(server.transport)
                    }
                    onClick={() => void pingServer(server)}
                  >
                    <Activity className={`me-1.5 size-3.5 ${busy === `ping-${server.id}` ? "animate-pulse" : ""}`} aria-hidden="true" />
                    {ar ? "فحص الاتصال" : "Ping"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="whitespace-nowrap"
                    disabled={
                      busy === server.id ||
                      !server.enabled ||
                      !["streamable-http", "sse", "stdio"].includes(server.transport)
                    }
                    onClick={() => void refresh(server)}
                  >
                    <RefreshCw className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "اكتشاف الأدوات" : "Discover"}
                  </Button>

                  <Button
                    size="sm"
                    variant="secondary"
                    className="whitespace-nowrap"
                    onClick={() => void openInspector(server)}
                  >
                    <SlidersHorizontal className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "الأدوات والسجل" : "Tools & history"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ms-auto whitespace-nowrap text-muted-foreground hover:text-destructive"
                    disabled={busy === server.id || !server.enabled}
                    onClick={() => setDisableTarget(server)}
                  >
                    <Trash2 className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "تعطيل" : "Disable"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Register external MCP server Modal */}
      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{ar ? "تسجيل خادم MCP خارجي" : "Register external MCP server"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "أدخل عنوان Streamable HTTP أو SSE أو أمر stdio محلي. تبقى الأدوات المكتشفة معطّلة حتى اعتمادها."
                : "Configure a Streamable HTTP, SSE, or local stdio provider. Discovered tools stay disabled until reviewed."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void register(event)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium">
                <span>{ar ? "اسم الخادم" : "Server name"}</span>
                <input
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={ar ? "مثال: GitHub Docs" : "GitHub Docs"}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                />
              </label>

              <label className="space-y-1.5 text-xs font-medium">
                <span>{ar ? "بروتوكول النقل" : "Transport"}</span>
                <select
                  value={transport}
                  onChange={(event) => setTransport(event.target.value)}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                >
                  <option value="streamable-http">Streamable HTTP</option>
                  <option value="sse">SSE</option>
                  <option value="stdio" disabled={!user?.isAdmin}>
                    {ar ? "Stdio (للمسؤول فقط)" : "Stdio (Admin only)"}
                  </option>
                </select>
              </label>
            </div>

            {transport === "stdio" ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "أمر التشغيل" : "Executable command"}</span>
                    <input
                      required
                      value={stdioCommand}
                      onChange={(event) => setStdioCommand(event.target.value)}
                      placeholder="npx"
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                      dir="ltr"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "مجلد العمل (اختياري)" : "Working directory (optional)"}</span>
                    <input
                      value={stdioCwd}
                      onChange={(event) => setStdioCwd(event.target.value)}
                      placeholder="/app/workspace"
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                      dir="ltr"
                    />
                  </label>
                </div>
                <label className="block space-y-1.5 text-xs font-medium">
                  <span>{ar ? "وسائط الأمر (وسيط واحد في كل سطر)" : "Command arguments (one per line)"}</span>
                  <textarea
                    rows={3}
                    value={stdioArgs}
                    onChange={(event) => setStdioArgs(event.target.value)}
                    placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/path"}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono"
                    dir="ltr"
                  />
                </label>
              </div>
            ) : (
              <label className="block space-y-1.5 text-xs font-medium">
                <span>{ar ? "عنوان نقطة نهاية MCP" : "MCP endpoint URL"}</span>
                <input
                  required
                  type="url"
                  value={endpoint}
                  onChange={(event) => setEndpoint(event.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                  dir="ltr"
                />
              </label>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRegisterOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="submit"
                disabled={
                  busy === "register" ||
                  !name.trim() ||
                  (transport === "stdio" ? !stdioCommand.trim() : !endpoint.trim())
                }
              >
                {busy === "register"
                  ? ar
                    ? "جارٍ التسجيل..."
                    : "Registering..."
                  : ar
                    ? "تسجيل الخادم"
                    : "Register server"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disable confirmation Dialog */}
      <Dialog open={Boolean(disableTarget)} onOpenChange={(open) => !open && setDisableTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "تعطيل خادم MCP" : "Disable MCP server"}</DialogTitle>
            <DialogDescription>
              {ar
                ? `سيتم إيقاف توجيه الأدوات لـ ${disableTarget?.name ?? ""} في بوابة MCP.`
                : `Tool routing for ${disableTarget?.name ?? ""} will be disabled across the MCP gateway.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDisableTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy === disableTarget?.id}
              onClick={() => void confirmDisable()}
            >
              {ar ? "تأكيد التعطيل" : "Disable server"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Server Tools & Execution History Sheet */}
      <Sheet open={Boolean(selectedServer)} onOpenChange={(open) => !open && setSelectedServerId(null)}>
        <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
          {selectedServer && (
            <>
              <SheetHeader className="border-b border-border pb-4 pe-10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <SheetTitle className="flex items-center gap-2 text-base">
                      <span
                        className={`inline-block size-2 rounded-full ${serverDotClass(selectedServer)}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{selectedServer.name}</span>
                    </SheetTitle>
                    <SheetDescription className="mt-1 break-all font-mono text-xs" dir="ltr">
                      {selectedServer.transport === "stdio" && selectedServer.stdioCommand
                        ? `${selectedServer.stdioCommand}${selectedServer.stdioArgs?.length ? ` ${selectedServer.stdioArgs.join(" ")}` : ""}`
                        : selectedServer.endpoint}
                    </SheetDescription>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      busy === selectedServer.id ||
                      !selectedServer.enabled ||
                      !["streamable-http", "sse", "stdio"].includes(selectedServer.transport)
                    }
                    onClick={() => void refresh(selectedServer)}
                  >
                    <RefreshCw className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "اكتشاف" : "Discover"}
                  </Button>
                </div>
              </SheetHeader>

              <div className="space-y-6 p-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-2 text-sm font-semibold">
                      <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                      {ar ? "كتالوج الأدوات وسياسة الوصول" : "Tool catalog & access policy"}
                    </h4>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {(tools[selectedServer.id] ?? []).length} {ar ? "أداة" : "tools"}
                    </span>
                  </div>

                  {detailsLoading && !(tools[selectedServer.id] ?? []).length ? (
                    <p className="text-xs text-muted-foreground">{ar ? "جارٍ تحميل التفاصيل..." : "Loading tools..."}</p>
                  ) : (tools[selectedServer.id] ?? []).length === 0 ? (
                    <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      {ar ? "لم يتم اكتشاف أدوات بعد." : "No tools discovered yet."}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {(tools[selectedServer.id] ?? []).map((tool) => (
                        <div key={tool.id} className="rounded-lg border border-border bg-card p-3 space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                <span className="font-mono">{tool.name}</span>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {tool.status} · {tool.risk} · v{tool.version}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">{tool.description}</p>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                              {tool.enabled ? (
                                <span className="text-xs text-emerald-600 dark:text-emerald-400">
                                  {tool.risk === "read"
                                    ? (ar ? "مفعّلة للقراءة" : "Read enabled")
                                    : tool.risk === "destructive"
                                      ? (ar ? "مفعّلة · موافقة لمرة واحدة" : "Enabled · one-shot approval")
                                      : (ar ? "مفعّلة · تتطلب موافقة المالك" : "Enabled · owner approval required")}
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">{ar ? "معطّلة افتراضياً" : "Disabled by default"}</span>
                              )}
                              {user?.isAdmin && !tool.enabled && (
                                <>
                                  <select
                                    aria-label={ar ? `مستوى مخاطر ${tool.name}` : `Risk level for ${tool.name}`}
                                    className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                                    value={riskSelections[tool.id] ?? (tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read")}
                                    onChange={(event) => setRiskSelections((current) => ({ ...current, [tool.id]: event.target.value as McpRisk }))}
                                  >
                                    <option value="read">{ar ? "قراءة فقط" : "Read only"}</option>
                                    <option value="write">{ar ? "كتابة · موافقة المالك" : "Write · owner approval"}</option>
                                    <option value="destructive">{ar ? "مدمّر · موافقة لمرة واحدة" : "Destructive · one-shot approval"}</option>
                                  </select>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy === tool.id || tool.status !== "available"}
                                    onClick={() => void setToolPolicy(selectedServer.id, tool, true, riskSelections[tool.id] ?? (tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read"))}
                                  >
                                    {ar ? "تفعيل السياسة" : "Enable policy"}
                                  </Button>
                                </>
                              )}
                              {user?.isAdmin && tool.enabled && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy === tool.id}
                                  onClick={() => void setToolPolicy(selectedServer.id, tool, false, tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read")}
                                >
                                  {ar ? "تعطيل" : "Disable"}
                                </Button>
                              )}
                            </div>
                          </div>

                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            {ar ? "الصلاحيات" : "Permissions"}:{" "}
                            {(tool.permissions ?? []).join(", ") || (ar ? "غير محددة" : "None declared")} ·{" "}
                            {tool.executionTimeoutMs} ms
                          </p>
                          <pre className="max-h-28 overflow-auto rounded bg-muted/60 p-2 text-[10px] font-mono" dir="ltr">
                            {JSON.stringify(tool.inputSchema, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3 border-t border-border pt-4">
                  <h4 className="flex items-center gap-2 text-sm font-semibold">
                    <Activity className="size-4 text-primary" aria-hidden="true" />
                    {ar ? "سجل التنفيذ" : "Execution history"}
                  </h4>
                  {(executions[selectedServer.id] ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {ar ? "لا توجد عمليات تنفيذ بعد." : "No executions recorded yet."}
                    </p>
                  ) : (
                    <div className="divide-y divide-border rounded-lg border border-border">
                      {(executions[selectedServer.id] ?? []).slice(0, 15).map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <span className="font-mono font-medium">
                            {tools[selectedServer.id]?.find((t) => t.id === entry.toolId)?.name ?? entry.toolId.slice(0, 8)}
                          </span>
                          <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
                            <span>{entry.status}</span>
                            <span>·</span>
                            <span>{entry.durationMs ?? "—"} ms</span>
                            <span>·</span>
                            <span>{new Date(entry.startedAt).toLocaleString()}</span>
                            {entry.errorCode && <span className="text-destructive">· {entry.errorCode}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
