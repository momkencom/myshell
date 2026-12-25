"use client";

import * as React from "react";
import { Activity, Plug, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type McpServer = {
  id: string;
  name: string;
  deviceId?: string | null;
  transport: string;
  endpoint: string;
  status: string;
  enabled: boolean;
  protocolVersion?: string | null;
  lastDiscoveredAt?: string | null;
};
type McpDevice = { id: string; name: string; status: string };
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
    ? data.error : fallback;
}

export function McpServerRegistrySection() {
  const { locale } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";
  const [servers, setServers] = React.useState<McpServer[]>([]);
  const [devices, setDevices] = React.useState<McpDevice[]>([]);
  const [tools, setTools] = React.useState<Record<string, McpTool[]>>({});
  const [executions, setExecutions] = React.useState<Record<string, McpExecution[]>>({});
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [riskSelections, setRiskSelections] = React.useState<Record<string, McpRisk>>({});
  const [name, setName] = React.useState("");
  const [endpoint, setEndpoint] = React.useState("");
  const [transport, setTransport] = React.useState("streamable-http");
  const [deviceId, setDeviceId] = React.useState("");

  const loadServers = React.useCallback(async () => {
    try {
      const response = await authFetch("/v1/mcp/servers", { cache: "no-store" });
      const data = await response.json() as { servers?: McpServer[]; error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-list-failed"));
      setServers(Array.isArray(data.servers) ? data.servers : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-list-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDevices = React.useCallback(async () => {
    try {
      const response = await authFetch("/v1/devices", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json() as { devices?: McpDevice[] };
      setDevices(Array.isArray(data.devices) ? data.devices : []);
    } catch {
      // Device linking is optional for read-only remote MCP use.
    }
  }, []);

  React.useEffect(() => { void loadServers(); void loadDevices(); }, [loadServers, loadDevices]);

  const loadDetails = async (serverId: string) => {
    const [toolResponse, executionResponse] = await Promise.all([
      authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/tools`, { cache: "no-store" }),
      authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/executions`, { cache: "no-store" }),
    ]);
    const toolData = await toolResponse.json() as { tools?: McpTool[]; error?: string };
    const executionData = await executionResponse.json() as { executions?: McpExecution[]; error?: string };
    if (!toolResponse.ok) throw new Error(errorMessage(toolData, "mcp-tool-list-failed"));
    if (!executionResponse.ok) throw new Error(errorMessage(executionData, "mcp-execution-list-failed"));
    setTools((current) => ({ ...current, [serverId]: toolData.tools ?? [] }));
    setExecutions((current) => ({ ...current, [serverId]: executionData.executions ?? [] }));
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy("register");
    try {
      const response = await authFetch("/v1/mcp/servers", {
        method: "POST", body: JSON.stringify({ name: name.trim(), endpoint: endpoint.trim(), transport, ...(deviceId ? { deviceId } : {}) }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-registration-failed"));
      setName(""); setEndpoint(""); setDeviceId("");
      toast.success(ar ? "تم تسجيل خادم MCP" : "MCP server registered");
      await loadServers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-registration-failed");
    } finally { setBusy(null); }
  };

  const refresh = async (server: McpServer) => {
    setBusy(server.id);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/refresh`, { method: "POST", body: "{}" });
      const data = await response.json() as { error?: string; discoveredToolsCount?: number };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-refresh-failed"));
      toast.success(ar ? `تم اكتشاف ${data.discoveredToolsCount ?? 0} أداة` : `Discovered ${data.discoveredToolsCount ?? 0} tools`);
      await loadServers();
      await loadDetails(server.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-refresh-failed");
      await loadServers();
    } finally { setBusy(null); }
  };

  const disable = async (server: McpServer) => {
    setBusy(server.id);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}`, { method: "DELETE" });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-server-disable-failed"));
      toast.success(ar ? "تم تعطيل الخادم" : "Server disabled");
      await loadServers();
    } catch (error) { toast.error(error instanceof Error ? error.message : "mcp-server-disable-failed"); }
    finally { setBusy(null); }
  };

  const setToolPolicy = async (serverId: string, tool: McpTool, enabled: boolean, risk: McpRisk) => {
    if (!user?.isAdmin) return;
    setBusy(tool.id);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(serverId)}/tools/${encodeURIComponent(tool.id)}/policy`, {
        method: "PATCH", body: JSON.stringify({ enabled, risk }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-tool-policy-update-failed"));
      await loadDetails(serverId);
    } catch (error) { toast.error(error instanceof Error ? error.message : "mcp-tool-policy-update-failed"); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Plug className="size-4" />{ar ? "تسجيل خادم MCP خارجي" : "Register external MCP server"}</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={(event) => void register(event)} className="grid gap-3 md:grid-cols-[1fr_2fr_160px_1fr_auto]">
            <input required value={name} onChange={(event) => setName(event.target.value)} placeholder={ar ? "اسم الخادم" : "Server name"} className="h-10 rounded-md border bg-background px-3 text-sm" />
            <input required type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://mcp.example.com/mcp" className="h-10 rounded-md border bg-background px-3 text-sm" dir="ltr" />
            <select value={transport} onChange={(event) => setTransport(event.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
              <option value="streamable-http">Streamable HTTP</option><option value="sse">SSE (refresh unavailable)</option>
            </select>
            <select value={deviceId} onChange={(event) => setDeviceId(event.target.value)} className="h-10 min-w-0 rounded-md border bg-background px-3 text-sm">
              <option value="">{ar ? "بدون جهاز مرتبط" : "No linked device"}</option>
              {devices.map((device) => <option key={device.id} value={device.id}>{device.name} · {device.status}</option>)}
            </select>
            <Button type="submit" disabled={busy === "register" || !name.trim() || !endpoint.trim()}>{ar ? "تسجيل" : "Register"}</Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">{ar ? "يتم اكتشاف الأدوات الحقيقية من الخادم. يبدأ كل وصول للأدوات معطلاً؛ اربط جهازاً لتمكين طلبات موافقة المالك لأدوات الكتابة والعمليات المدمرة." : "Discovered tools start disabled. Link a workspace device to enable owner approval requests for write/destructive tools."}</p>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{ar ? "الخوادم المسجلة" : "Registered servers"}</h3><Button variant="outline" size="sm" onClick={() => void loadServers()}><RefreshCw className="mr-2 size-4" />{ar ? "تحديث" : "Refresh"}</Button></div>
      {loading ? <p className="text-sm text-muted-foreground">{ar ? "جارٍ التحميل..." : "Loading..."}</p> : servers.length === 0 ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{ar ? "لا توجد خوادم MCP مسجلة بعد." : "No MCP servers registered yet."}</p> : (
        <div className="space-y-3">{servers.map((server) => (
          <Card key={server.id}>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="flex items-center gap-2 font-medium"><span>{server.name}</span><span className="rounded-full border px-2 py-0.5 text-[11px]">{server.status}</span><span className="text-xs text-muted-foreground">{server.transport}</span></div><p className="mt-1 break-all text-xs text-muted-foreground" dir="ltr">{server.endpoint}</p><p className="mt-1 text-[11px] text-muted-foreground">{ar ? "الجهاز المرتبط" : "Linked device"}: {devices.find((device) => device.id === server.deviceId)?.name ?? (server.deviceId ?? (ar ? "لا يوجد" : "None"))}</p><p className="mt-1 text-xs text-muted-foreground">{server.protocolVersion ? `MCP ${server.protocolVersion}` : (ar ? "لم يتم التهيئة" : "Not initialized")} · {server.lastDiscoveredAt ? new Date(server.lastDiscoveredAt).toLocaleString() : (ar ? "لم يُكتشف بعد" : "Never discovered")}</p></div>
                <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy === server.id || !server.enabled || server.transport !== "streamable-http"} onClick={() => void refresh(server)}><RefreshCw className="mr-1 size-3.5" />{ar ? "اكتشاف" : "Discover"}</Button><Button size="sm" variant="ghost" disabled={busy === server.id || !server.enabled} onClick={() => void disable(server)}><Trash2 className="mr-1 size-3.5" />{ar ? "تعطيل" : "Disable"}</Button><Button size="sm" variant="secondary" onClick={async () => { const next = expanded === server.id ? null : server.id; setExpanded(next); if (next) { try { await loadDetails(server.id); } catch (error) { toast.error(error instanceof Error ? error.message : "mcp-details-failed"); } } }}>{expanded === server.id ? (ar ? "إخفاء التفاصيل" : "Hide details") : (ar ? "الأدوات والسجل" : "Tools & history")}</Button></div>
              </div>
              {expanded === server.id && (
                <div className="space-y-3 border-t pt-3">
                  <div className="flex items-center gap-2 text-sm font-medium"><ShieldCheck className="size-4" />{ar ? "كتالوج الأدوات وسياسة الوصول" : "Tool catalog & access policy"}</div>
                  {(tools[server.id] ?? []).length === 0 ? <p className="text-xs text-muted-foreground">{ar ? "لم يتم اكتشاف أدوات." : "No tools discovered."}</p> : (tools[server.id] ?? []).map((tool) => (
                    <div key={tool.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
                      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2 text-sm font-medium"><span>{tool.name}</span><span className="rounded border px-1.5 py-0.5 text-[10px]">{tool.status}</span><span className="text-[10px] text-muted-foreground">{tool.risk} · v{tool.version}</span></div><p className="mt-1 text-xs text-muted-foreground">{tool.description}</p><p className="mt-1 text-[10px] text-muted-foreground">{ar ? "الصلاحيات" : "Permissions"}: {(tool.permissions ?? []).join(", ") || (ar ? "غير محددة" : "Not declared by provider")} · {tool.executionTimeoutMs} ms</p><p className="mt-1 text-[10px] text-muted-foreground">{ar ? "الموصل" : "Connector"}: {tool.connectorId ?? "—"} · {ar ? "الجهاز" : "Device"}: {tool.deviceId ?? "—"} · {ar ? "آخر اكتشاف" : "Last discovery"}: {new Date(tool.lastDiscoveredAt).toLocaleString()}</p><p className="mt-1 text-[10px] text-muted-foreground">{ar ? "آخر تنفيذ" : "Last execution"}: {(() => { const last = executions[server.id]?.find((entry) => entry.toolId === tool.id); return last ? `${last.status} · ${new Date(last.startedAt).toLocaleString()}` : (ar ? "لم ينفذ بعد" : "Never executed"); })()}</p><pre className="mt-2 max-h-28 overflow-auto rounded bg-muted p-2 text-[10px]">{JSON.stringify(tool.inputSchema, null, 2)}</pre></div>
                      <div className="flex flex-wrap items-center gap-2">
                        {tool.enabled ? (
                          <span className="text-xs text-emerald-600">
                            {tool.risk === "read"
                              ? (ar ? "مفعّلة للقراءة" : "Read enabled")
                              : tool.risk === "destructive"
                                ? (ar ? "مفعّلة · موافقة لمرة واحدة" : "Enabled · one-shot approval")
                                : (ar ? "مفعّلة · تتطلب موافقة المالك" : "Enabled · owner approval required")}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">{ar ? "معطلة افتراضياً" : "Disabled by default"}</span>
                        )}
                        {user?.isAdmin && !tool.enabled && (
                          <>
                            <select
                              aria-label={ar ? `مستوى مخاطر ${tool.name}` : `Risk level for ${tool.name}`}
                              className="h-8 rounded-md border bg-background px-2 text-xs"
                              value={riskSelections[tool.id] ?? (tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read")}
                              onChange={(event) => setRiskSelections((current) => ({ ...current, [tool.id]: event.target.value as McpRisk }))}
                            >
                              <option value="read">{ar ? "قراءة فقط" : "Read only"}</option>
                              <option value="write">{ar ? "كتابة · موافقة المالك" : "Write · owner approval"}</option>
                              <option value="destructive">{ar ? "مدمّر · موافقة لمرة واحدة" : "Destructive · one-shot approval"}</option>
                            </select>
                            <Button size="sm" variant="outline" disabled={busy === tool.id || tool.status !== "available"} onClick={() => void setToolPolicy(server.id, tool, true, riskSelections[tool.id] ?? (tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read"))}>
                              {ar ? "تفعيل السياسة" : "Enable policy"}
                            </Button>
                          </>
                        )}
                        {user?.isAdmin && tool.enabled && (
                          <Button size="sm" variant="outline" disabled={busy === tool.id} onClick={() => void setToolPolicy(server.id, tool, false, tool.risk === "write" || tool.risk === "destructive" ? tool.risk : "read")}>
                            {ar ? "تعطيل" : "Disable"}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 text-sm font-medium"><Activity className="size-4" />{ar ? "سجل التنفيذ" : "Execution history"}</div>
                  {(executions[server.id] ?? []).length === 0 ? <p className="text-xs text-muted-foreground">{ar ? "لا توجد عمليات تنفيذ." : "No executions yet."}</p> : <div className="space-y-1">{(executions[server.id] ?? []).slice(0, 10).map((entry) => <div key={entry.id} className="flex flex-wrap justify-between gap-2 rounded bg-muted/50 px-2 py-1.5 text-xs"><span className="font-mono">{tools[server.id]?.find((tool) => tool.id === entry.toolId)?.name ?? entry.toolId.slice(0, 8)} · {entry.status}</span><span className="text-muted-foreground">{entry.durationMs ?? "—"} ms · {new Date(entry.startedAt).toLocaleString()}</span>{entry.errorCode && <span className="text-destructive">{entry.errorCode}</span>}</div>)}</div>}
                </div>
              )}
            </CardContent>
          </Card>
        ))}</div>
      )}
    </div>
  );
}
