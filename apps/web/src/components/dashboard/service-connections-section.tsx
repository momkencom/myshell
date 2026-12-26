"use client";

import * as React from "react";
import type { DeviceRecord, ServiceAuthType, ServiceConnectionRecord, ServiceTransport } from "@myshell/contracts";
import { Plus, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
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
  onUpdated?: (() => Promise<void> | void) | undefined;
}

function readError(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") {
    return data.error;
  }
  return fallback;
}

function statusDotClass(status: ServiceConnectionRecord["status"]) {
  if (status === "healthy") return "bg-emerald-500";
  if (status === "error") return "bg-rose-500";
  if (status === "unreachable") return "bg-amber-500";
  return "bg-muted-foreground/50";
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
  const [deleteTarget, setDeleteTarget] = React.useState<ServiceConnectionRecord | null>(null);
  const [inspectConnectionId, setInspectConnectionId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<ServiceDraft>(EMPTY_DRAFT);
  const autoRefreshRunningRef = React.useRef(false);

  const inspectedConnection = React.useMemo(
    () => connections.find((c) => c.id === inspectConnectionId) ?? null,
    [connections, inspectConnectionId],
  );

  const loadConnections = React.useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const response = await authFetch("/v1/services?kind=mcp", { cache: "no-store" });
        const data = (await response.json()) as { connections?: ServiceConnectionRecord[]; error?: string };
        if (!response.ok) throw new Error(data.error ?? "service-list-failed");
        setConnections(Array.isArray(data.connections) ? data.connections : []);
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : ar ? "تعذر تحميل اتصالات MCP" : "Could not load MCP connections",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [ar],
  );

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
      authHeaderName:
        connection.authHeaderName ?? (connection.authType === "api-key" ? "X-API-Key" : "Authorization"),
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
      const allowedTools = [
        ...new Set(
          draft.allowedTools
            .split(/[\n,]/)
            .map((name) => name.trim())
            .filter(Boolean),
        ),
      ];
      const stdioArgs = draft.stdioArgs
        .split("\n")
        .map((arg) => arg.trim())
        .filter(Boolean);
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
              authHeaderName:
                draft.authHeaderName.trim() || (draft.authType === "api-key" ? "X-API-Key" : "Authorization"),
              ...(draft.transport === "device-tunnel" ? { deviceId: draft.deviceId } : {}),
              ...(draft.token.trim() ? { token: draft.token } : {}),
            }),
      };
      const response = await authFetch(
        editingId ? `/v1/services/${encodeURIComponent(editingId)}` : "/v1/services",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(readError(data, "service-save-failed"));
      toast.success(ar ? "تم حفظ اتصال MCP" : "MCP connection saved");
      setFormOpen(false);
      setEditingId(null);
      setDraft(EMPTY_DRAFT);
      await loadConnections(true);
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : ar ? "تعذر حفظ الاتصال" : "Could not save connection");
    } finally {
      setSaving(false);
    }
  };

  const discoverTools = React.useCallback(
    async (connection: ServiceConnectionRecord, options: { silent?: boolean; openDrawer?: boolean } = {}) => {
      setBusyId(connection.id);
      try {
        const response = await authFetch("/v1/services/" + encodeURIComponent(connection.id) + "/discover-tools", {
          method: "POST",
        });
        const data = (await response.json()) as {
          ok?: boolean;
          message?: string;
          tools?: DiscoveredTool[];
          error?: string;
        };
        if (!response.ok || !data.ok) throw new Error(data.message ?? data.error ?? "mcp-discovery-failed");
        setToolsByConnection((prev) => ({
          ...prev,
          [connection.id]: Array.isArray(data.tools) ? data.tools : [],
        }));
        if (!options.silent) {
          toast.success(
            ar ? "تم اكتشاف " + (data.tools?.length ?? 0) + " أداة" : "Discovered " + (data.tools?.length ?? 0) + " tools",
          );
        }
        if (options.openDrawer) {
          setInspectConnectionId(connection.id);
        }
        await loadConnections(true);
      } catch (error) {
        if (!options.silent) {
          toast.error(error instanceof Error ? error.message : ar ? "فشل اكتشاف الأدوات" : "Tool discovery failed");
        }
        await loadConnections(true);
      } finally {
        setBusyId(null);
      }
    },
    [ar, loadConnections],
  );

  React.useEffect(() => {
    if (connections.length === 0) return;
    const timer = window.setInterval(() => {
      if (
        document.visibilityState !== "visible" ||
        autoRefreshRunningRef.current ||
        busyId !== null ||
        formOpen ||
        saving
      ) {
        return;
      }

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
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}/test`, {
        method: "POST",
      });
      const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.message ?? data.error ?? "connection-test-failed");
      toast.success(ar ? "الاتصال يعمل" : "Connection is healthy");
      await loadConnections(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : ar ? "فشل اختبار الاتصال" : "Connection test failed");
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
      setConnections((prev) => prev.map((item) => (item.id === connection.id ? data.connection! : item)));
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : ar ? "تعذر تحديث صلاحيات الأداة" : "Could not update tool permissions",
      );
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const connection = deleteTarget;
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
      if (inspectConnectionId === connection.id) {
        setInspectConnectionId(null);
      }
      setDeleteTarget(null);
      toast.success(ar ? "تم حذف الاتصال" : "Connection deleted");
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : ar ? "تعذر حذف الاتصال" : "Could not delete connection");
    } finally {
      setBusyId(null);
    }
  };

  const statusText = (status: ServiceConnectionRecord["status"]) =>
    ({
      healthy: ar ? "سليم" : "Healthy",
      unreachable: ar ? "غير متاح" : "Unreachable",
      error: ar ? "خطأ" : "Error",
      unknown: ar ? "غير مختبر" : "Not tested",
    })[status];

  const transportLabel = (transport: ServiceTransport) =>
    ({
      "direct-http": ar ? "HTTP مباشر" : "Direct HTTP",
      "streamable-http": "Streamable HTTP",
      "device-tunnel": ar ? "نفق الجهاز" : "Device tunnel",
      stdio: ar ? "Stdio (محلي)" : "Stdio (local)",
    })[transport];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">
            {ar ? "اتصالات خوادم MCP اليدوية" : "Manual MCP service connections"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "أضف اتصال MCP عبر Streamable HTTP أو HTTP مباشر أو نفق الجهاز أو stdio، وحدد قائمة الأدوات المسموح بها."
              : "Connect MCP servers via Streamable HTTP, direct HTTP, device tunnel, or stdio and manage per-tool allow-lists."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
            disabled={refreshing || loading || autoRefreshing}
            onClick={() => {
              setRefreshing(true);
              void loadConnections(true);
            }}
          >
            <RefreshCw className={`me-1.5 size-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            {ar ? "تحديث" : "Refresh"}
          </Button>
          <Button type="button" size="sm" className="whitespace-nowrap" onClick={openCreate}>
            <Plus className="me-1.5 size-3.5" aria-hidden="true" />
            {ar ? "إضافة اتصال" : "Add connection"}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {ar ? "جارٍ تحميل الاتصالات..." : "Loading connections..."}
        </div>
      ) : connections.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-10 text-center">
          <Search className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold">{ar ? "لا توجد اتصالات MCP" : "No MCP connections yet"}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {ar
              ? "أضف اتصال MCP عبر HTTP أو stdio للبدء باكتشاف الأدوات."
              : "Add an MCP connection over HTTP, device tunnel, or stdio to discover tools."}
          </p>
          <Button type="button" className="mt-4" onClick={openCreate}>
            <Plus className="me-1.5 size-4" aria-hidden="true" />
            {ar ? "إضافة اتصال" : "Add connection"}
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {connections.map((connection) => {
            const discoveredCount = (toolsByConnection[connection.id] ?? []).length;
            const busy = busyId === connection.id || autoRefreshing;
            const displayTarget =
              connection.transport === "stdio" && connection.stdioCommand
                ? `${connection.stdioCommand}${connection.stdioArgs?.length ? ` ${connection.stdioArgs.join(" ")}` : ""}`
                : connection.endpointUrl;
            return (
              <article key={connection.id} className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span
                        className={`inline-block size-1.5 rounded-full ${statusDotClass(connection.status)}`}
                        aria-hidden="true"
                      />
                      <h3 className="truncate text-sm font-semibold">{connection.name}</h3>
                      <span className="text-xs text-muted-foreground">{statusText(connection.status)}</span>
                    </div>
                    <p className="mt-1 break-all text-xs font-mono text-muted-foreground" dir="ltr">
                      {displayTarget}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                      {transportLabel(connection.transport)}
                      {connection.deviceId
                        ? ` · ${devices.find((d) => d.id === connection.deviceId)?.name ?? connection.deviceId}`
                        : ""}
                      {" · "}
                      {ar ? `المسموح: ${connection.allowedTools.length}` : `Allowed: ${connection.allowedTools.length}`}
                      {discoveredCount > 0
                        ? ` · ${ar ? `المكتشف: ${discoveredCount}` : `Discovered: ${discoveredCount}`}`
                        : ""}
                    </p>
                  </div>
                </div>

                {connection.lastStatusMessage && (
                  <p className="text-[11px] text-muted-foreground">{connection.lastStatusMessage}</p>
                )}

                {connection.allowedTools.length === 0 && (
                  <p className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                    <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                    {ar ? "لا توجد أدوات مسموح بها حالياً." : "No tools are currently allowed."}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="whitespace-nowrap"
                    disabled={busy}
                    onClick={() => void discoverTools(connection, { openDrawer: true })}
                  >
                    <Search className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "اكتشاف الأدوات" : "Discover tools"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="whitespace-nowrap"
                    onClick={() => setInspectConnectionId(connection.id)}
                  >
                    <SlidersHorizontal className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "قائمة السماح" : "Allow-list"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="whitespace-nowrap"
                    disabled={busy}
                    onClick={() => void testConnection(connection)}
                  >
                    <RefreshCw className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "اختبار" : "Test"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="whitespace-nowrap"
                    disabled={busy}
                    onClick={() => openEdit(connection)}
                  >
                    {ar ? "تعديل" : "Edit"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ms-auto whitespace-nowrap text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    onClick={() => setDeleteTarget(connection)}
                  >
                    <Trash2 className="me-1 size-3.5" aria-hidden="true" />
                    {ar ? "حذف" : "Delete"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit MCP Connection Dialog */}
      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) {
            setEditingId(null);
            setDraft(EMPTY_DRAFT);
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? (ar ? "تعديل اتصال MCP" : "Edit MCP connection") : ar ? "اتصال MCP جديد" : "New MCP connection"}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? "اضبط طريقة الاتصال والمصادقة والأدوات المسموح بها."
                : "Configure transport, credentials, and explicit tool allow-list rules."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void saveConnection(event)} className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium">
                <span>{ar ? "اسم الاتصال" : "Connection name"}</span>
                <input
                  required
                  value={draft.name}
                  onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                  placeholder="My MCP server"
                />
              </label>
              <label className="space-y-1.5 text-xs font-medium">
                <span>{ar ? "طريقة الاتصال" : "Transport"}</span>
                <select
                  value={draft.transport}
                  onChange={(e) => setDraft((p) => ({ ...p, transport: e.target.value as ServiceTransport }))}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                >
                  <option value="direct-http">Direct HTTP (public endpoint)</option>
                  <option value="streamable-http">Streamable HTTP (MCP session + SSE)</option>
                  <option value="device-tunnel">Device tunnel (private/local endpoint)</option>
                  <option value="stdio" disabled={!user?.isAdmin}>
                    {ar ? "Stdio (عملية محلية، للمسؤول فقط)" : "Stdio (local process, Admin only)"}
                  </option>
                </select>
              </label>

              {draft.transport === "stdio" ? (
                <>
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "أمر التشغيل" : "Executable command"}</span>
                    <input
                      required
                      value={draft.stdioCommand}
                      onChange={(e) => setDraft((p) => ({ ...p, stdioCommand: e.target.value }))}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                      placeholder="npx"
                      dir="ltr"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "مجلد العمل (اختياري)" : "Working directory (optional)"}</span>
                    <input
                      value={draft.stdioCwd}
                      onChange={(e) => setDraft((p) => ({ ...p, stdioCwd: e.target.value }))}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                      placeholder="/app/workspace"
                      dir="ltr"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium md:col-span-2">
                    <span>{ar ? "وسائط الأمر (وسيط واحد في كل سطر)" : "Command arguments (one per line)"}</span>
                    <textarea
                      rows={3}
                      value={draft.stdioArgs}
                      onChange={(e) => setDraft((p) => ({ ...p, stdioArgs: e.target.value }))}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono"
                      placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/path"}
                      dir="ltr"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "عنوان MCP الكامل" : "Full MCP endpoint URL"}</span>
                    <input
                      required
                      type="url"
                      value={draft.endpointUrl}
                      onChange={(e) => setDraft((p) => ({ ...p, endpointUrl: e.target.value }))}
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono"
                      placeholder="https://example.com/mcp"
                      dir="ltr"
                    />
                  </label>
                  {draft.transport === "device-tunnel" && (
                    <label className="space-y-1.5 text-xs font-medium">
                      <span>{ar ? "الجهاز الذي يصل إلى الخادم" : "Reachable device"}</span>
                      <select
                        required
                        value={draft.deviceId}
                        onChange={(e) => setDraft((p) => ({ ...p, deviceId: e.target.value }))}
                        className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                      >
                        <option value="">{ar ? "اختر جهازاً" : "Select a device"}</option>
                        {devices
                          .filter((device) => device.status === "online")
                          .map((device) => (
                            <option key={device.id} value={device.id}>
                              {device.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <label className="space-y-1.5 text-xs font-medium">
                    <span>{ar ? "المصادقة" : "Authentication"}</span>
                    <select
                      value={draft.authType}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          authType: e.target.value as ServiceAuthType,
                          authHeaderName: e.target.value === "api-key" ? "X-API-Key" : "Authorization",
                        }))
                      }
                      className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                    >
                      <option value="none">None</option>
                      <option value="bearer">Bearer token</option>
                      <option value="api-key">API key</option>
                      <option value="basic">Basic (user:password)</option>
                    </select>
                  </label>
                  {draft.authType !== "none" && (
                    <>
                      <label className="space-y-1.5 text-xs font-medium">
                        <span>{ar ? "قيمة الاعتماد" : "Credential value"}</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={draft.token}
                          onChange={(e) => setDraft((p) => ({ ...p, token: e.target.value }))}
                          className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                          placeholder={
                            editingId
                              ? ar
                                ? "اتركه فارغاً للإبقاء على القيمة الحالية"
                                : "Leave blank to keep current credential"
                              : "Token or username:password"
                          }
                        />
                      </label>
                      {draft.authType === "api-key" && (
                        <label className="space-y-1.5 text-xs font-medium">
                          <span>{ar ? "اسم ترويسة المفتاح" : "API key header name"}</span>
                          <input
                            value={draft.authHeaderName}
                            onChange={(e) => setDraft((p) => ({ ...p, authHeaderName: e.target.value }))}
                            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                          />
                        </label>
                      )}
                    </>
                  )}
                </>
              )}

              <label className="space-y-1.5 text-xs font-medium md:col-span-2">
                <span>{ar ? "وصف (اختياري)" : "Description (optional)"}</span>
                <input
                  value={draft.description}
                  onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                />
              </label>

              <label className="space-y-1.5 text-xs font-medium md:col-span-2">
                <span>{ar ? "الأدوات المسموح بها (اسم في كل سطر)" : "Allowed tools (one name per line)"}</span>
                <textarea
                  rows={4}
                  value={draft.allowedTools}
                  onChange={(e) => setDraft((p) => ({ ...p, allowedTools: e.target.value }))}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-mono"
                  placeholder={"search\nread_file"}
                  dir="ltr"
                />
                <span className="font-normal text-muted-foreground">
                  {ar
                    ? "اترك القائمة فارغة لمنع استدعاء جميع الأدوات حتى تحدد المسموح."
                    : "Leave empty to deny all tool calls until you explicitly allow tools."}
                </span>
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ الاتصال" : "Save connection"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "حذف اتصال MCP" : "Delete MCP connection"}</DialogTitle>
            <DialogDescription>
              {ar
                ? `هل تريد حذف اتصال ${deleteTarget?.name ?? ""} نهائياً؟`
                : `Permanently delete ${deleteTarget?.name ?? ""} from your MCP connections?`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busyId === deleteTarget?.id}
              onClick={() => void confirmDelete()}
            >
              {ar ? "حذف الاتصال" : "Delete connection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discovered Tools & Allow-list Sheet */}
      <Sheet open={Boolean(inspectedConnection)} onOpenChange={(open) => !open && setInspectConnectionId(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
          {inspectedConnection && (
            <>
              <SheetHeader className="border-b border-border pb-4 pe-10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <SheetTitle className="flex items-center gap-2 text-base">
                      <span
                        className={`inline-block size-2 rounded-full ${statusDotClass(inspectedConnection.status)}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{inspectedConnection.name}</span>
                    </SheetTitle>
                    <SheetDescription className="mt-1 break-all font-mono text-xs" dir="ltr">
                      {inspectedConnection.transport === "stdio" && inspectedConnection.stdioCommand
                        ? `${inspectedConnection.stdioCommand}${inspectedConnection.stdioArgs?.length ? ` ${inspectedConnection.stdioArgs.join(" ")}` : ""}`
                        : inspectedConnection.endpointUrl}
                    </SheetDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === inspectedConnection.id || autoRefreshing}
                    onClick={() => void discoverTools(inspectedConnection)}
                  >
                    <Search className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "اكتشاف" : "Discover"}
                  </Button>
                </div>
              </SheetHeader>

              <div className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    {ar ? "قائمة الأدوات المسموح بها" : "Discovered tools & allow-list"}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {ar
                      ? `المسموح: ${inspectedConnection.allowedTools.length}`
                      : `Allowed: ${inspectedConnection.allowedTools.length}`}
                  </span>
                </div>

                {(toolsByConnection[inspectedConnection.id] ?? []).length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {ar
                        ? "اضغط «اكتشاف» لجلب الأدوات من الخادم ومراجعتها."
                        : "Click Discover to fetch tools from this endpoint and manage access."}
                    </p>
                    {inspectedConnection.allowedTools.length > 0 && (
                      <div className="pt-2 text-start">
                        <p className="mb-1.5 text-[11px] font-medium text-foreground">
                          {ar ? "الأدوات المسموح بها حالياً:" : "Currently allow-listed:"}
                        </p>
                        <div className="space-y-1">
                          {inspectedConnection.allowedTools.map((toolName) => (
                            <label
                              key={toolName}
                              className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted/60"
                            >
                              <input
                                type="checkbox"
                                checked
                                disabled={busyId === inspectedConnection.id}
                                onChange={(e) => void toggleAllowedTool(inspectedConnection, toolName, e.target.checked)}
                              />
                              <span className="font-mono font-medium">{toolName}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {(toolsByConnection[inspectedConnection.id] ?? []).map((tool) => (
                      <label
                        key={tool.name}
                        className="flex items-start gap-2.5 px-3 py-2.5 text-xs hover:bg-muted/40 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={inspectedConnection.allowedTools.includes(tool.name)}
                          disabled={busyId === inspectedConnection.id || autoRefreshing}
                          onChange={(e) =>
                            void toggleAllowedTool(inspectedConnection, tool.name, e.target.checked)
                          }
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="font-mono font-medium text-foreground">{tool.name}</span>
                          {tool.description && (
                            <span className="mt-0.5 block text-muted-foreground">{tool.description}</span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
