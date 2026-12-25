"use client";

import * as React from "react";
import type { DeviceRecord, ServiceAuthType, ServiceConnectionRecord, ServiceTransport } from "@myshell/contracts";
import { Check, Copy, Globe, Plus, RefreshCw, Search, ShieldCheck, Terminal, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";

type DiscoveredTool = { name: string; description?: string };

type ServiceDraft = {
  name: string;
  endpointUrl: string;
  transport: ServiceTransport;
  deviceId: string;
  authType: ServiceAuthType;
  authHeaderName: string;
  token: string;
  stdioCommand: string;
  stdioArgs: string;
  stdioCwd: string;
  allowedTools: string;
  description: string;
};

const TOOL_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

const EMPTY_DRAFT: ServiceDraft = {
  name: "",
  endpointUrl: "",
  transport: "direct-http",
  deviceId: "",
  authType: "none",
  authHeaderName: "Authorization",
  token: "",
  stdioCommand: "",
  stdioArgs: "",
  stdioCwd: "",
  allowedTools: "",
  description: "",
};

interface ServiceConnectionsSectionProps {
  devices: DeviceRecord[];
  onUpdated?: () => Promise<void> | void;
}

function readError(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") {
    return data.error;
  }
  return fallback;
}

export function ServiceConnectionsSection({ devices, onUpdated }: ServiceConnectionsSectionProps) {
  const { locale } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";
  const [connections, setConnections] = React.useState<ServiceConnectionRecord[]>([]);
  const [toolsByConnection, setToolsByConnection] = React.useState<Record<string, DiscoveredTool[]>>({});
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoRefreshing, setAutoRefreshing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<ServiceDraft>(EMPTY_DRAFT);
  const [snippetTab, setSnippetTab] = React.useState<"http" | "stdio">("http");
  const [snippetReadOnly, setSnippetReadOnly] = React.useState(false);
  const [copiedSnippet, setCopiedSnippet] = React.useState(false);
  const [origin, setOrigin] = React.useState("http://localhost:3000");
  const autoRefreshRunningRef = React.useRef(false);

  React.useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const loadConnections = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await authFetch("/v1/services?kind=mcp", { cache: "no-store" });
      const data = (await response.json()) as { connections?: ServiceConnectionRecord[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "service-list-failed");
      setConnections(Array.isArray(data.connections) ? data.connections : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (ar ? "تعذر تحميل اتصالات MCP" : "Could not load MCP connections"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const openCreate = () => {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setFormOpen(true);
  };

  const openEdit = (connection: ServiceConnectionRecord) => {
    setEditingId(connection.id);
    setDraft({
      name: connection.name,
      endpointUrl: connection.endpointUrl,
      transport: connection.transport,
      deviceId: connection.deviceId ?? "",
      authType: connection.authType,
      authHeaderName: connection.authHeaderName ?? (connection.authType === "api-key" ? "X-API-Key" : "Authorization"),
      token: "",
      stdioCommand: connection.stdioCommand ?? "",
      stdioArgs: (connection.stdioArgs ?? []).join("\n"),
      stdioCwd: connection.stdioCwd ?? "",
      allowedTools: connection.allowedTools.join("\n"),
      description: connection.description ?? "",
    });
    setFormOpen(true);
  };

  const saveConnection = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    if (draft.transport === "stdio") {
      if (!draft.stdioCommand.trim()) {
        toast.error(ar ? "أدخل أمر التشغيل لوضع stdio." : "Enter the executable command for stdio transport.");
        return;
      }
    } else if (!draft.endpointUrl.trim()) {
      return;
    }
    if (draft.transport === "device-tunnel" && !draft.deviceId) {
      toast.error(ar ? "اختر الجهاز الذي يصل إلى خادم MCP." : "Choose the device that can reach this MCP server.");
      return;
    }
    setSaving(true);
    try {
      const allowedTools = [...new Set(draft.allowedTools.split(/[\n,]/).map((name) => name.trim()).filter(Boolean))];
      const stdioArgs = draft.stdioArgs.split("\n").map((arg) => arg.trim()).filter(Boolean);
      const payload: Record<string, unknown> = {
        name: draft.name.trim(),
        kind: "mcp",
        transport: draft.transport,
        allowedTools,
        aiEnabled: true,
        description: draft.description.trim(),
        ...(draft.transport === "stdio"
          ? {
              authType: "none",
              stdioCommand: draft.stdioCommand.trim(),
              stdioArgs,
              ...(draft.stdioCwd.trim() ? { stdioCwd: draft.stdioCwd.trim() } : {}),
            }
          : {
              endpointUrl: draft.endpointUrl.trim(),
              authType: draft.authType,
              authHeaderName: draft.authHeaderName.trim() || (draft.authType === "api-key" ? "X-API-Key" : "Authorization"),
              ...(draft.transport === "device-tunnel" ? { deviceId: draft.deviceId } : {}),
              ...(draft.token.trim() ? { token: draft.token } : {}),
            }),
      };
      const response = await authFetch(editingId ? `/v1/services/${encodeURIComponent(editingId)}` : "/v1/services", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(readError(data, "service-save-failed"));
      toast.success(ar ? "تم حفظ اتصال MCP" : "MCP connection saved");
      setFormOpen(false);
      setEditingId(null);
      setDraft(EMPTY_DRAFT);
      await loadConnections(true);
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (ar ? "تعذر حفظ الاتصال" : "Could not save connection"));
    } finally {
      setSaving(false);
    }
  };

  const discoverTools = React.useCallback(async (
    connection: ServiceConnectionRecord,
    options: { silent?: boolean } = {},
  ) => {
    setBusyId(connection.id);
    try {
      const response = await authFetch("/v1/services/" + encodeURIComponent(connection.id) + "/discover-tools", { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; message?: string; tools?: DiscoveredTool[]; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.message ?? data.error ?? "mcp-discovery-failed");
      setToolsByConnection((prev) => ({ ...prev, [connection.id]: Array.isArray(data.tools) ? data.tools : [] }));
      if (!options.silent) {
        toast.success(ar ? "تم اكتشاف " + (data.tools?.length ?? 0) + " أداة" : "Discovered " + (data.tools?.length ?? 0) + " tools");
      }
      await loadConnections(true);
    } catch (error) {
      if (!options.silent) {
        toast.error(error instanceof Error ? error.message : (ar ? "فشل اكتشاف الأدوات" : "Tool discovery failed"));
      }
      await loadConnections(true);
    } finally {
      setBusyId(null);
    }
  }, [ar, loadConnections]);

  React.useEffect(() => {
    if (connections.length === 0) return;
    const timer = window.setInterval(() => {
      if (
        document.visibilityState !== "visible" ||
        autoRefreshRunningRef.current ||
        busyId !== null ||
        formOpen ||
        saving
      ) return;

      const targets = connections.filter((connection) => connection.status === "healthy");
      if (targets.length === 0) return;

      autoRefreshRunningRef.current = true;
      setAutoRefreshing(true);
      void (async () => {
        try {
          for (const connection of targets) {
            await discoverTools(connection, { silent: true });
          }
        } finally {
          autoRefreshRunningRef.current = false;
          setAutoRefreshing(false);
        }
      })();
    }, TOOL_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [connections, busyId, formOpen, saving, discoverTools]);

  const testConnection = async (connection: ServiceConnectionRecord) => {
    setBusyId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}/test`, { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.message ?? data.error ?? "connection-test-failed");
      toast.success(ar ? "الاتصال يعمل" : "Connection is healthy");
      await loadConnections(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (ar ? "فشل اختبار الاتصال" : "Connection test failed"));
      await loadConnections(true);
    } finally {
      setBusyId(null);
    }
  };

  const toggleAllowedTool = async (connection: ServiceConnectionRecord, toolName: string, enabled: boolean) => {
    const allowedTools = enabled
      ? [...new Set([...connection.allowedTools, toolName])]
      : connection.allowedTools.filter((name) => name !== toolName);
    setBusyId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowedTools }),
      });
      const data = (await response.json()) as { connection?: ServiceConnectionRecord; error?: string };
      if (!response.ok || !data.connection) throw new Error(data.error ?? "tool-policy-update-failed");
      setConnections((prev) => prev.map((item) => item.id === connection.id ? data.connection! : item));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (ar ? "تعذر تحديث صلاحيات الأداة" : "Could not update tool permissions"));
    } finally {
      setBusyId(null);
    }
  };

  const deleteConnection = async (connection: ServiceConnectionRecord) => {
    const confirmed = window.confirm(ar ? `حذف اتصال ${connection.name}؟` : `Delete ${connection.name}?`);
    if (!confirmed) return;
    setBusyId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "service-delete-failed");
      setConnections((prev) => prev.filter((item) => item.id !== connection.id));
      setToolsByConnection((prev) => {
        const next = { ...prev };
        delete next[connection.id];
        return next;
      });
      toast.success(ar ? "تم حذف الاتصال" : "Connection deleted");
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (ar ? "تعذر حذف الاتصال" : "Could not delete connection"));
    } finally {
      setBusyId(null);
    }
  };

  const statusText = (status: ServiceConnectionRecord["status"]) => ({
    healthy: ar ? "سليم" : "Healthy",
    unreachable: ar ? "غير متاح" : "Unreachable",
    error: ar ? "خطأ" : "Error",
    unknown: ar ? "غير مختبر" : "Not tested",
  })[status];

  const transportLabel = (transport: ServiceTransport) => ({
    "direct-http": ar ? "HTTP مباشر" : "Direct HTTP",
    "streamable-http": ar ? "Streamable HTTP" : "Streamable HTTP",
    "device-tunnel": ar ? "نفق الجهاز" : "Device tunnel",
    stdio: ar ? "Stdio (محلي)" : "Stdio (local)",
  })[transport];

  const httpSnippet = JSON.stringify({
    mcpServers: {
      myshell: {
        url: `${origin}/mcp`,
        headers: {
          Authorization: "Bearer <YOUR_MYSHELL_MCP_TOKEN>",
        },
      },
    },
  }, null, 2);

  const stdioArgsList = [
    "tsx",
    "apps/mcp-toolkit/src/server.ts",
    "--transport=stdio",
    ...(snippetReadOnly ? ["--readonly"] : []),
  ];
  const stdioSnippet = JSON.stringify({
    mcpServers: {
      "myshell-toolkit": {
        command: "npx",
        args: stdioArgsList,
      },
    },
  }, null, 2);

  const activeSnippet = snippetTab === "http" ? httpSnippet : stdioSnippet;

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(activeSnippet);
      setCopiedSnippet(true);
      toast.success(ar ? "تم نسخ الإعداد" : "Configuration copied");
      window.setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      toast.error(ar ? "تعذر النسخ إلى الحافظة" : "Could not copy to clipboard");
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{ar ? "اتصالات خوادم MCP اليدوية" : "Manual MCP service connections"}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "أضف اتصال MCP عبر Streamable HTTP أو HTTP مباشر أو نفق الجهاز أو stdio، اكتشف الأدوات، ثم اسمح فقط بالأدوات المطلوبة."
              : "Add an MCP connection over Streamable HTTP, direct HTTP, device tunnel, or stdio, discover its tools, and allow only the tools you need."}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {ar ? "يتم تحديث الأدوات تلقائياً كل 10 دقائق أثناء فتح هذه الصفحة." : "Tools refresh automatically every 10 minutes while this page is open."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={refreshing || loading || autoRefreshing} onClick={() => { setRefreshing(true); void loadConnections(true); }}>
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="size-4" />
            {ar ? "إضافة اتصال" : "Add connection"}
          </Button>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{ar ? "إعدادات اتصال العملاء (HTTP و stdio)" : "Client connection snippets (HTTP & stdio)"}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ar
                ? "استخدم هذه الإعدادات الجاهزة لربط Claude Desktop أو Cursor أو VS Code بخادم MyShell MCP."
                : "Use these ready-to-copy configs to connect Claude Desktop, Cursor, or VS Code to MyShell MCP."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setSnippetTab("http")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${snippetTab === "http" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                <Globe className="size-3.5" />
                Streamable HTTP
              </button>
              <button
                type="button"
                onClick={() => setSnippetTab("stdio")}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${snippetTab === "stdio" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                <Terminal className="size-3.5" />
                stdio
              </button>
            </div>
            {snippetTab === "stdio" && (
              <label className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={snippetReadOnly}
                  onChange={(e) => setSnippetReadOnly(e.target.checked)}
                />
                <span className="font-mono">--readonly</span>
              </label>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => void copySnippet()}>
              {copiedSnippet ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copiedSnippet ? (ar ? "تم النسخ" : "Copied") : (ar ? "نسخ" : "Copy")}
            </Button>
          </div>
        </div>
        <pre className="max-h-56 overflow-x-auto rounded-lg border bg-muted/40 p-3 text-xs font-mono leading-relaxed" dir="ltr">
          {activeSnippet}
        </pre>
      </div>

      {formOpen && (
        <form onSubmit={(event) => void saveConnection(event)} className="space-y-4 rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{editingId ? (ar ? "تعديل اتصال MCP" : "Edit MCP connection") : (ar ? "اتصال MCP جديد" : "New MCP connection")}</h3>
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => setFormOpen(false)} aria-label={ar ? "إغلاق" : "Close"}><X className="size-4" /></Button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium">
              <span>{ar ? "اسم الاتصال" : "Connection name"}</span>
              <input required value={draft.name} onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm" placeholder="My MCP server" />
            </label>
            <label className="space-y-1.5 text-xs font-medium">
              <span>{ar ? "طريقة الاتصال" : "Transport"}</span>
              <select value={draft.transport} onChange={(e) => setDraft((p) => ({ ...p, transport: e.target.value as ServiceTransport }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                <option value="direct-http">Direct HTTP (public endpoint)</option>
                <option value="streamable-http">Streamable HTTP (MCP session + SSE)</option>
                <option value="device-tunnel">Device tunnel (private/local endpoint)</option>
                <option value="stdio" disabled={!user?.isAdmin}>{ar ? "Stdio (عملية محلية، للمسؤول فقط)" : "Stdio (local process, Admin only)"}</option>
              </select>
            </label>
            {draft.transport === "stdio" ? (
              <>
                <label className="space-y-1.5 text-xs font-medium">
                  <span>{ar ? "أمر التشغيل" : "Executable command"}</span>
                  <input required value={draft.stdioCommand} onChange={(e) => setDraft((p) => ({ ...p, stdioCommand: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm font-mono" placeholder="npx" dir="ltr" />
                </label>
                <label className="space-y-1.5 text-xs font-medium">
                  <span>{ar ? "مجلد العمل (اختياري)" : "Working directory (optional)"}</span>
                  <input value={draft.stdioCwd} onChange={(e) => setDraft((p) => ({ ...p, stdioCwd: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm font-mono" placeholder="/app/workspace" dir="ltr" />
                </label>
                <label className="space-y-1.5 text-xs font-medium md:col-span-2">
                  <span>{ar ? "وسائط الأمر (وسيط واحد في كل سطر)" : "Command arguments (one per line)"}</span>
                  <textarea rows={3} value={draft.stdioArgs} onChange={(e) => setDraft((p) => ({ ...p, stdioArgs: e.target.value }))} className="w-full rounded-md border bg-background px-3 py-2 text-sm font-mono" placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/path"} dir="ltr" />
                  <span className="font-normal text-muted-foreground">{ar ? "يعمل بدون غلاف الأوامر مع بيئة معقّمة وقائمة أوامر مسموحة للمسؤولين فقط." : "Runs without a shell using a sanitized environment and allowlisted commands (admin only)."}</span>
                </label>
              </>
            ) : (
              <>
                <label className="space-y-1.5 text-xs font-medium">
                  <span>{ar ? "عنوان MCP الكامل" : "Full MCP endpoint URL"}</span>
                  <input required type="url" value={draft.endpointUrl} onChange={(e) => setDraft((p) => ({ ...p, endpointUrl: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm font-mono" placeholder="https://example.com/mcp" dir="ltr" />
                </label>
                {draft.transport === "device-tunnel" && (
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "الجهاز الذي يصل إلى الخادم" : "Reachable device"}</span>
                    <select required value={draft.deviceId} onChange={(e) => setDraft((p) => ({ ...p, deviceId: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                      <option value="">{ar ? "اختر جهازاً" : "Select a device"}</option>
                      {devices.filter((device) => device.status === "online").map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="space-y-1.5 text-xs font-medium">
                  <span>{ar ? "المصادقة" : "Authentication"}</span>
                  <select value={draft.authType} onChange={(e) => setDraft((p) => ({ ...p, authType: e.target.value as ServiceAuthType, authHeaderName: e.target.value === "api-key" ? "X-API-Key" : "Authorization" }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="none">None</option><option value="bearer">Bearer token</option><option value="api-key">API key</option><option value="basic">Basic (user:password)</option>
                  </select>
                </label>
                {draft.authType !== "none" && (
                  <>
                    <label className="space-y-1.5 text-xs font-medium">
                      <span>{ar ? "قيمة الاعتماد" : "Credential value"}</span>
                      <input type="password" autoComplete="new-password" value={draft.token} onChange={(e) => setDraft((p) => ({ ...p, token: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm" placeholder={editingId ? (ar ? "اتركه فارغاً للإبقاء على القيمة الحالية" : "Leave blank to keep current credential") : "Token or username:password"} />
                    </label>
                    {draft.authType === "api-key" && (
                      <label className="space-y-1.5 text-xs font-medium">
                        <span>{ar ? "اسم ترويسة المفتاح" : "API key header name"}</span>
                        <input value={draft.authHeaderName} onChange={(e) => setDraft((p) => ({ ...p, authHeaderName: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm" />
                      </label>
                    )}
                  </>
                )}
              </>
            )}
            <label className="space-y-1.5 text-xs font-medium md:col-span-2">
              <span>{ar ? "وصف (اختياري)" : "Description (optional)"}</span>
              <input value={draft.description} onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))} className="h-10 w-full rounded-md border bg-background px-3 text-sm" />
            </label>
            <label className="space-y-1.5 text-xs font-medium md:col-span-2">
              <span>{ar ? "الأدوات المسموح بها (اسم في كل سطر)" : "Allowed tools (one name per line)"}</span>
              <textarea rows={4} value={draft.allowedTools} onChange={(e) => setDraft((p) => ({ ...p, allowedTools: e.target.value }))} className="w-full rounded-md border bg-background px-3 py-2 text-sm font-mono" placeholder={"search\nread_file"} dir="ltr" />
              <span className="font-normal text-muted-foreground">{ar ? "اترك القائمة فارغة لمنع استدعاء جميع الأدوات حتى تحدد المسموح." : "Leave empty to deny all tool calls until you explicitly allow tools."}</span>
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>{ar ? "إلغاء" : "Cancel"}</Button>
            <Button type="submit" disabled={saving}>{saving ? (ar ? "جارٍ الحفظ..." : "Saving…") : (ar ? "حفظ الاتصال" : "Save connection")}</Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">{ar ? "جارٍ تحميل الاتصالات..." : "Loading connections…"}</div>
      ) : connections.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card/60 p-10 text-center">
          <Search className="mx-auto size-7 text-muted-foreground" />
          <h3 className="mt-3 text-sm font-semibold">{ar ? "لا توجد اتصالات MCP" : "No MCP connections yet"}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{ar ? "أضف اتصال MCP عبر HTTP أو stdio للبدء باكتشاف الأدوات." : "Add an MCP connection over HTTP or stdio to start discovering tools."}</p>
          <Button type="button" className="mt-4" onClick={openCreate}><Plus className="size-4" />{ar ? "إضافة اتصال" : "Add connection"}</Button>
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {connections.map((connection) => {
            const tools = toolsByConnection[connection.id] ?? [];
            const busy = busyId === connection.id || autoRefreshing;
            const displayTarget = connection.transport === "stdio" && connection.stdioCommand
              ? `${connection.stdioCommand}${connection.stdioArgs?.length ? ` ${connection.stdioArgs.join(" ")}` : ""}`
              : connection.endpointUrl;
            return (
              <article key={connection.id} className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold">{connection.name}</h3>
                    <p className="mt-1 break-all text-xs font-mono text-muted-foreground" dir="ltr">{displayTarget}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{transportLabel(connection.transport)}{connection.deviceId ? ` · ${devices.find((d) => d.id === connection.deviceId)?.name ?? connection.deviceId}` : ""}</p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-1 text-[11px] ${connection.status === "healthy" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : connection.status === "error" ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300" : "border-border bg-muted text-muted-foreground"}`}>{statusText(connection.status)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void discoverTools(connection)}><Search className="size-3.5" />{ar ? "اكتشاف الأدوات" : "Discover tools"}</Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void testConnection(connection)}><RefreshCw className="size-3.5" />{ar ? "اختبار" : "Test"}</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => openEdit(connection)}>{ar ? "تعديل" : "Edit"}</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void deleteConnection(connection)}><Trash2 className="size-3.5 text-destructive" />{ar ? "حذف" : "Delete"}</Button>
                </div>
                {connection.lastStatusMessage && <p className="text-[11px] text-muted-foreground">{connection.lastStatusMessage}</p>}
                {tools.length > 0 && (
                  <div className="space-y-2 border-t pt-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold">{ar ? `الأدوات المكتشفة (${tools.length})` : `Discovered tools (${tools.length})`}</span>
                      <span className="text-muted-foreground">{ar ? `المسموح: ${connection.allowedTools.length}` : `Allowed: ${connection.allowedTools.length}`}</span>
                    </div>
                    <div className="max-h-52 space-y-1 overflow-y-auto">
                      {tools.map((tool) => (
                        <label key={tool.name} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted/60">
                          <input type="checkbox" checked={connection.allowedTools.includes(tool.name)} disabled={busy} onChange={(e) => void toggleAllowedTool(connection, tool.name, e.target.checked)} className="mt-0.5" />
                          <span className="min-w-0"><span className="font-mono font-medium">{tool.name}</span>{tool.description && <span className="mt-0.5 block text-muted-foreground">{tool.description}</span>}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {tools.length === 0 && <p className="border-t pt-3 text-[11px] text-muted-foreground">{ar ? "اكتشف الأدوات لعرضها وإدارة قائمة السماح." : "Discover tools to review them and manage the allow-list."}</p>}
                {connection.allowedTools.length === 0 && <p className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300"><ShieldCheck className="size-3.5" />{ar ? "لا توجد أدوات مسموح بها حالياً." : "No tools are currently allowed."}</p>}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
