"use client";

import * as React from "react";
import {
  Activity,
  Download,
  FileJson2,
  Plus,
  Power,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LatencySparkline } from "@/components/dashboard/latency-sparkline";
import { McpExportDialog, McpImportDialog } from "./mcp/mcp-import-dialog";
import { McpServerDrawer } from "./mcp/mcp-server-drawer";
import {
  authModeSummary,
  densityRowClass,
  DENSITY_STORAGE_KEY,
  errorMessage,
  formatRelativeTime,
  serverStatusDotClass,
  type McpAuthOptions,
  type McpServer,
  type RowDensity,
} from "./mcp/mcp-types";
import { extractRateLimitInfo, RateLimitBanner, type RateLimitState } from "./mcp/rate-limit-banner";

export function McpServerRegistrySection() {
  const { locale } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";

  const [servers, setServers] = React.useState<McpServer[]>([]);
  const [authOptions, setAuthOptions] = React.useState<McpAuthOptions>({
    vaultSecrets: [],
    oauthAccounts: [],
  });
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [rateLimit, setRateLimit] = React.useState<RateLimitState | null>(null);
  const [lastRateLimitedAction, setLastRateLimitedAction] = React.useState<(() => void) | null>(null);

  // Filters & density
  const [search, setSearch] = React.useState("");
  const [transportFilter, setTransportFilter] = React.useState<string>("all");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [density, setDensity] = React.useState<RowDensity>("normal");

  // Dialogs & drawer
  const [selectedServerId, setSelectedServerId] = React.useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<McpServer | null>(null);
  const [permanentDelete, setPermanentDelete] = React.useState(false);

  // Register form state
  const [name, setName] = React.useState("");
  const [endpoint, setEndpoint] = React.useState("");
  const [transport, setTransport] = React.useState<"streamable-http" | "sse" | "stdio">("streamable-http");
  const [stdioCommand, setStdioCommand] = React.useState("");
  const [stdioArgs, setStdioArgs] = React.useState("");
  const [stdioCwd, setStdioCwd] = React.useState("");
  const [credentialRef, setCredentialRef] = React.useState("");
  const [oauthAccountId, setOauthAccountId] = React.useState("");
  const [newHeaders, setNewHeaders] = React.useState<Array<{ id: string; name: string; value: string }>>([]);
  const [pingIntervalMinutes, setPingIntervalMinutes] = React.useState(0);
  const [alertThresholdMs, setAlertThresholdMs] = React.useState(1000);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DENSITY_STORAGE_KEY);
      if (saved === "compact" || saved === "normal" || saved === "relaxed") {
        setDensity(saved);
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const changeDensity = (next: RowDensity) => {
    setDensity(next);
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
  };

  const loadServers = React.useCallback(async () => {
    try {
      const [srvRes, optRes] = await Promise.all([
        authFetch("/v1/mcp/servers", { cache: "no-store" }),
        authFetch("/v1/mcp/servers/auth-options", { cache: "no-store" }),
      ]);
      const srvData = (await srvRes.json()) as { servers?: McpServer[]; error?: string };
      if (!srvRes.ok) throw new Error(errorMessage(srvData, "mcp-server-list-failed"));
      setServers(Array.isArray(srvData.servers) ? srvData.servers : []);
      if (optRes.ok) {
        const optData = (await optRes.json()) as Partial<McpAuthOptions>;
        setAuthOptions({
          vaultSecrets: Array.isArray(optData.vaultSecrets) ? optData.vaultSecrets : [],
          oauthAccounts: Array.isArray(optData.oauthAccounts) ? optData.oauthAccounts : [],
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "mcp-server-list-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadServers();
  }, [loadServers]);

  const selectedServer = React.useMemo(
    () => servers.find((s) => s.id === selectedServerId) ?? null,
    [servers, selectedServerId],
  );

  const filteredServers = React.useMemo(() => {
    return servers.filter((s) => {
      if (transportFilter !== "all" && s.transport !== transportFilter) return false;
      if (statusFilter !== "all") {
        if (statusFilter === "disabled") {
          if (s.enabled && s.status !== "disabled") return false;
        } else if (s.status !== statusFilter) {
          return false;
        }
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.endpoint.toLowerCase().includes(q) ||
          s.transport.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [servers, transportFilter, statusFilter, search]);

  const stats = React.useMemo(() => {
    const total = servers.length;
    const ready = servers.filter((s) => s.enabled && s.status === "ready").length;
    const degraded = servers.filter((s) => s.enabled && s.status === "degraded").length;
    const latencies = servers
      .map((s) => s.lastLatencyMs)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const avgLatency =
      latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
    const enabledTools = servers.reduce((acc, s) => acc + (s.enabledToolsCount ?? 0), 0);
    return { total, ready, degraded, avgLatency, enabledTools };
  }, [servers]);

  const resetForm = () => {
    setName("");
    setEndpoint("");
    setTransport("streamable-http");
    setStdioCommand("");
    setStdioArgs("");
    setStdioCwd("");
    setCredentialRef("");
    setOauthAccountId("");
    setNewHeaders([]);
    setPingIntervalMinutes(0);
    setAlertThresholdMs(1000);
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy("register");
    try {
      const cleanHeaders = newHeaders
        .filter((h) => h.name.trim() && h.value.trim())
        .map((h) => ({ name: h.name.trim(), value: h.value.trim() }));
      const payload =
        transport === "stdio"
          ? {
              name: name.trim(),
              transport,
              stdioCommand: stdioCommand.trim(),
              stdioArgs: stdioArgs.split("\n").map((item) => item.trim()).filter(Boolean),
              ...(stdioCwd.trim() ? { stdioCwd: stdioCwd.trim() } : {}),
              pingIntervalMinutes,
              alertThresholdMs,
            }
          : {
              name: name.trim(),
              endpoint: endpoint.trim(),
              transport,
              ...(credentialRef.trim() ? { credentialRef: credentialRef.trim() } : {}),
              ...(oauthAccountId ? { oauthAccountId } : {}),
              ...(cleanHeaders.length > 0 ? { headers: cleanHeaders } : {}),
              pingIntervalMinutes,
              alertThresholdMs,
            };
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

  const refreshServerTools = async (server: McpServer) => {
    setBusy(`refresh-${server.id}`);
    try {
      const response = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/refresh`, {
        method: "POST",
        body: "{}",
      });
      const data = (await response.json()) as { error?: string; discoveredToolsCount?: number; retryAfterSeconds?: number };
      if (!response.ok) {
        const rl = extractRateLimitInfo(response, data);
        if (rl) {
          setRateLimit(rl);
          setLastRateLimitedAction(() => () => void refreshServerTools(server));
          toast.warning(
            ar
              ? `تم تجاوز حد الطلبات (RATE_LIMITED). أعد المحاولة بعد ${rl.retryAfterSeconds} ثانية.`
              : `RATE_LIMITED. Retry in ${rl.retryAfterSeconds}s.`,
          );
          return;
        }
        throw new Error(errorMessage(data, "mcp-refresh-failed"));
      }
      setRateLimit(null);
      toast.success(
        ar ? `تم اكتشاف ${data.discoveredToolsCount ?? 0} أداة` : `Discovered ${data.discoveredToolsCount ?? 0} tools`,
      );
      await loadServers();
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
      const data = (await response.json()) as {
        ok?: boolean;
        latencyMs?: number;
        thresholdExceeded?: boolean;
        retryAfterSeconds?: number;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        const rl = extractRateLimitInfo(response, data);
        if (rl) {
          setRateLimit(rl);
          setLastRateLimitedAction(() => () => void pingServer(server));
          toast.warning(
            ar
              ? `تم تجاوز حد الطلبات (RATE_LIMITED). أعد المحاولة بعد ${rl.retryAfterSeconds} ثانية.`
              : `RATE_LIMITED. Retry in ${rl.retryAfterSeconds}s.`,
          );
          await loadServers();
          return;
        }
        throw new Error(errorMessage(data, "ping-failed"));
      }
      setRateLimit(null);
      if (data.thresholdExceeded) {
        toast.warning(
          ar
            ? `استجاب "${server.name}" لكن التأخير مرتفع (${data.latencyMs ?? 0}ms)`
            : `"${server.name}" responded with high latency (${data.latencyMs ?? 0}ms)`,
        );
      } else {
        toast.success(
          ar ? `الاتصال ناجح · ${data.latencyMs ?? 0}ms` : `Healthy · ${data.latencyMs ?? 0}ms`,
        );
      }
      await loadServers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ping-failed");
      await loadServers();
    } finally {
      setBusy(null);
    }
  };

  const pingAll = async () => {
    setBusy("ping-all");
    try {
      const res = await authFetch("/v1/mcp/servers/ping-all", { method: "POST" });
      const data = (await res.json()) as {
        results?: Array<{ ok: boolean }>;
        error?: string;
      };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-ping-all-failed"));
      const results = data.results ?? [];
      const okCount = results.filter((r) => r.ok).length;
      toast.success(
        ar ? `اكتمل الفحص: ${okCount}/${results.length} جاهز` : `Checked ${results.length}: ${okCount} healthy`,
      );
      await loadServers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-ping-all-failed");
    } finally {
      setBusy(null);
    }
  };

  const toggleEnabled = async (server: McpServer) => {
    setBusy(`toggle-${server.id}`);
    try {
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !server.enabled }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-server-update-failed"));
      toast.success(
        server.enabled
          ? ar ? "تم تعطيل الخادم" : "Server disabled"
          : ar ? "تم إعادة تفعيل الخادم" : "Server re-enabled",
      );
      await loadServers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-server-update-failed");
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(`delete-${deleteTarget.id}`);
    try {
      const query = permanentDelete ? "?permanent=true" : "";
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(deleteTarget.id)}${query}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-server-delete-failed"));
      toast.success(
        permanentDelete
          ? ar ? "تم حذف الخادم نهائياً" : "Server permanently deleted"
          : ar ? "تم تعطيل الخادم" : "Server disabled",
      );
      if (permanentDelete && selectedServerId === deleteTarget.id) {
        setSelectedServerId(null);
      }
      setDeleteTarget(null);
      setPermanentDelete(false);
      await loadServers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-server-delete-failed");
    } finally {
      setBusy(null);
    }
  };

  const rowPad = densityRowClass(density);

  return (
    <div className="space-y-4">
      {/* KPI strip — hairline grid, single elevation, tabular numerals */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-5">
        <div className="bg-background px-3.5 py-2.5">
          <div className="text-[11px] text-muted-foreground">{ar ? "إجمالي الخوادم" : "Total Servers"}</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums">{stats.total}</div>
        </div>
        <div className="bg-background px-3.5 py-2.5">
          <div className="text-[11px] text-muted-foreground">{ar ? "جاهز" : "Ready"}</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.ready}
          </div>
        </div>
        <div className="bg-background px-3.5 py-2.5">
          <div className="text-[11px] text-muted-foreground">{ar ? "متدهور" : "Degraded"}</div>
          <div className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${stats.degraded > 0 ? "text-rose-600 dark:text-rose-400" : ""}`}>
            {stats.degraded}
          </div>
        </div>
        <div className="bg-background px-3.5 py-2.5">
          <div className="text-[11px] text-muted-foreground">{ar ? "متوسط التأخير" : "Avg Latency"}</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
            {stats.avgLatency !== null ? `${stats.avgLatency}ms` : "—"}
          </div>
        </div>
        <div className="col-span-2 bg-background px-3.5 py-2.5 sm:col-span-1">
          <div className="text-[11px] text-muted-foreground">{ar ? "أدوات مفعّلة" : "Enabled Tools"}</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums">{stats.enabledTools}</div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="pointer-events-none absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث بالاسم أو العنوان..." : "Search name or endpoint..."}
              className="h-9 w-full rounded-md border border-border bg-background ps-8 pe-3 text-xs outline-none focus:border-primary"
            />
          </div>

          <div className="inline-flex h-9 items-center rounded-md border border-border bg-muted/30 p-0.5 text-[11px]">
            {(["all", "streamable-http", "sse", "stdio"] as const).map((tr) => (
              <button
                key={tr}
                type="button"
                onClick={() => setTransportFilter(tr)}
                className={`h-full rounded px-2.5 font-medium transition-colors whitespace-nowrap ${
                  transportFilter === tr
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tr === "all" ? (ar ? "الكل" : "All") : tr === "streamable-http" ? "HTTP" : tr.toUpperCase()}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={ar ? "تصفية الحالة" : "Filter status"}
            className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
          >
            <option value="all">{ar ? "كل الحالات" : "All statuses"}</option>
            <option value="ready">{ar ? "جاهز (ready)" : "ready"}</option>
            <option value="degraded">{ar ? "متدهور (degraded)" : "degraded"}</option>
            <option value="registered">{ar ? "مسجّل (registered)" : "registered"}</option>
            <option value="disabled">{ar ? "معطّل (disabled)" : "disabled"}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted/30 p-0.5 text-[11px]">
            {(["compact", "normal", "relaxed"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => changeDensity(d)}
                className={`h-full rounded px-2 transition-colors ${
                  density === d
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {d === "compact" ? (ar ? "مضغوط" : "Compact") : d === "normal" ? (ar ? "عادي" : "Normal") : ar ? "مريح" : "Relaxed"}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={busy === "ping-all" || servers.length === 0}
            onClick={() => void pingAll()}
          >
            <Activity className="size-3.5" aria-hidden="true" />
            <span>{busy === "ping-all" ? (ar ? "جاري الفحص..." : "Checking...") : ar ? "فحص الكل" : "Ping All"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => setImportOpen(true)}
          >
            <FileJson2 className="size-3.5" aria-hidden="true" />
            <span>{ar ? "استيراد" : "Import"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => setExportOpen(true)}
          >
            <Download className="size-3.5" aria-hidden="true" />
            <span>{ar ? "تصدير" : "Export"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            onClick={() => setRegisterOpen(true)}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{ar ? "تسجيل خادم" : "Register Server"}</span>
          </Button>
        </div>
      </div>

      <RateLimitBanner
        state={rateLimit}
        onRetry={() => {
          const fn = lastRateLimitedAction;
          setRateLimit(null);
          setLastRateLimitedAction(null);
          if (fn) fn();
        }}
        onDismiss={() => {
          setRateLimit(null);
          setLastRateLimitedAction(null);
        }}
      />

      {/* High-density Table */}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        {loading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : filteredServers.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              {servers.length === 0
                ? ar ? "لا توجد خوادم MCP مسجّلة بعد" : "No MCP servers registered yet"
                : ar ? "لا توجد خوادم تطابق البحث أو الفلاتر" : "No servers match your filters"}
            </p>
            <p className="max-w-md text-xs text-muted-foreground">
              {servers.length === 0
                ? ar
                  ? "سجّل خادماً جديداً يدوياً أو استورد ملف mcp.json من Cursor أو Claude Desktop."
                  : "Register a new endpoint or import an existing mcp.json from Cursor or Claude Desktop."
                : ar
                  ? "جرّب تعديل مصطلح البحث أو إعادة تعيين فلاتر النقل والحالة."
                  : "Try adjusting your search query or clearing the transport and status filters."}
            </p>
            {servers.length === 0 && (
              <div className="mt-1 flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => setRegisterOpen(true)}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{ar ? "تسجيل خادم" : "Register Server"}</span>
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                  <FileJson2 className="size-3.5" aria-hidden="true" />
                  <span>{ar ? "استيراد mcp.json" : "Import mcp.json"}</span>
                </Button>
              </div>
            )}
          </div>
        ) : (
          <table className="w-full min-w-[780px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="px-3 py-2 text-start">{ar ? "الخادم" : "Server"}</th>
                <th className="px-3 py-2 text-start">{ar ? "النقل" : "Transport"}</th>
                <th className="px-3 py-2 text-start">{ar ? "المصادقة" : "Auth"}</th>
                <th className="px-3 py-2 text-start">{ar ? "الصحة والتأخير" : "Health & Latency"}</th>
                <th className="px-3 py-2 text-start">{ar ? "الأدوات" : "Tools"}</th>
                <th className="px-3 py-2 text-start">{ar ? "آخر فحص" : "Last Check"}</th>
                <th className="px-3 py-2 text-end">{ar ? "إجراءات" : "Actions"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredServers.map((server) => (
                <tr
                  key={server.id}
                  onClick={() => setSelectedServerId(server.id)}
                  className="cursor-pointer transition-colors hover:bg-muted/30"
                >
                  <td className={`px-3 ${rowPad}`}>
                    <div className="flex items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${serverStatusDotClass(server)}`} />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{server.name}</div>
                        <div className="max-w-[260px] truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                          {server.endpoint}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className={`px-3 font-mono text-[11px] text-muted-foreground ${rowPad}`}>
                    {server.transport}
                    {server.protocolVersion ? ` · v${server.protocolVersion}` : ""}
                  </td>
                  <td className={`px-3 text-[11px] text-muted-foreground ${rowPad}`}>
                    {authModeSummary(server, ar)}
                  </td>
                  <td className={`px-3 ${rowPad}`}>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] font-medium capitalize text-foreground">
                        {server.enabled ? server.status : ar ? "معطّل" : "disabled"}
                      </span>
                      <LatencySparkline
                        samples={server.latencyHistory ?? []}
                        {...(typeof server.lastLatencyMs === "number" ? { latestMs: server.lastLatencyMs } : {})}
                        live={server.enabled && server.status === "ready"}
                        width={52}
                        height={14}
                        showValue
                      />
                    </div>
                  </td>
                  <td className={`px-3 font-mono text-[11px] tabular-nums text-muted-foreground ${rowPad}`}>
                    {server.enabledToolsCount ?? 0} / {server.discoveredToolsCount ?? 0}
                  </td>
                  <td className={`px-3 text-[11px] text-muted-foreground ${rowPad}`}>
                    <div>{formatRelativeTime(server.lastHealthAt, ar)}</div>
                    {(server.pingIntervalMinutes ?? 0) > 0 && (
                      <div className="text-[10px] text-muted-foreground/80">
                        {ar ? `كل ${server.pingIntervalMinutes}د` : `every ${server.pingIntervalMinutes}m`}
                      </div>
                    )}
                  </td>
                  <td className={`px-3 text-end ${rowPad}`} onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        title={ar ? "فحص الآن" : "Ping now"}
                        disabled={busy !== null}
                        onClick={() => void pingServer(server)}
                      >
                        <Activity className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        title={ar ? "اكتشاف الأدوات" : "Refresh tools"}
                        disabled={!server.enabled || busy !== null}
                        onClick={() => void refreshServerTools(server)}
                      >
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        title={ar ? "تفاصيل وإعدادات" : "Inspect & Configure"}
                        onClick={() => setSelectedServerId(server.id)}
                      >
                        <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        title={server.enabled ? (ar ? "تعطيل" : "Disable") : ar ? "تفعيل" : "Enable"}
                        disabled={busy !== null}
                        onClick={() => void toggleEnabled(server)}
                      >
                        <Power className={`size-3.5 ${server.enabled ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`} aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        title={ar ? "حذف أو تعطيل" : "Disable or delete"}
                        disabled={busy !== null}
                        onClick={() => {
                          setPermanentDelete(false);
                          setDeleteTarget(server);
                        }}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Register Server Dialog */}
      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">{ar ? "تسجيل خادم MCP جديد" : "Register MCP Server"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "أضف خادماً عبر streamable-http أو sse أو stdio (للمدراء فقط) واربط مصادقته وإعدادات الفحص."
                : "Register a streamable-http, sse, or admin-only stdio MCP server with optional auth and health schedule."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void register(e)} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">{ar ? "الاسم" : "Name"}</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="my-mcp-server"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">{ar ? "نوع النقل" : "Transport"}</span>
                <select
                  value={transport}
                  onChange={(e) => setTransport(e.target.value as typeof transport)}
                  className="h-8 w-full rounded-md border border-border bg-background px-2"
                >
                  <option value="streamable-http">streamable-http</option>
                  <option value="sse">sse</option>
                  {user?.isAdmin && <option value="stdio">stdio (admin)</option>}
                </select>
              </label>
            </div>

            {transport === "stdio" ? (
              <>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">{ar ? "الأمر" : "Command"}</span>
                  <input
                    required
                    dir="ltr"
                    value={stdioCommand}
                    onChange={(e) => setStdioCommand(e.target.value)}
                    placeholder="npx"
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">{ar ? "المعاملات (سطر لكل معامل)" : "Args (one per line)"}</span>
                  <textarea
                    dir="ltr"
                    rows={2}
                    value={stdioArgs}
                    onChange={(e) => setStdioArgs(e.target.value)}
                    className="w-full rounded-md border border-border bg-background p-2 font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">{ar ? "مجلد العمل (اختياري)" : "CWD (optional)"}</span>
                  <input
                    dir="ltr"
                    value={stdioCwd}
                    onChange={(e) => setStdioCwd(e.target.value)}
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">{ar ? "رابط الخادم" : "Endpoint URL"}</span>
                  <input
                    required
                    dir="ltr"
                    type="url"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono"
                  />
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">{ar ? "سر Vault (Bearer)" : "Vault Secret"}</span>
                    <select
                      value={credentialRef}
                      onChange={(e) => setCredentialRef(e.target.value)}
                      className="h-8 w-full rounded-md border border-border bg-background px-2"
                    >
                      <option value="">{ar ? "— بدون —" : "— None —"}</option>
                      {authOptions.vaultSecrets.map((s) => (
                        <option key={s.id} value={s.vaultRef}>
                          {s.vaultRef} ({s.maskedHint})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">{ar ? "حساب OAuth" : "OAuth Account"}</span>
                    <select
                      value={oauthAccountId}
                      onChange={(e) => setOauthAccountId(e.target.value)}
                      className="h-8 w-full rounded-md border border-border bg-background px-2"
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

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">
                      {ar ? "رؤوس مخصصة مشفّرة" : "Encrypted Custom Headers"}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setNewHeaders((prev) => [...prev, { id: `h-${Date.now()}`, name: "", value: "" }])}
                    >
                      <Plus className="size-3" aria-hidden="true" />
                      <span>{ar ? "إضافة رأس" : "Add header"}</span>
                    </Button>
                  </div>
                  {newHeaders.map((row) => (
                    <div key={row.id} className="grid grid-cols-12 items-center gap-1.5">
                      <input
                        dir="ltr"
                        placeholder="X-API-Key"
                        value={row.name}
                        onChange={(e) =>
                          setNewHeaders((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r)),
                          )
                        }
                        className="col-span-5 h-7 rounded border border-border bg-background px-2 font-mono text-[11px]"
                      />
                      <input
                        dir="ltr"
                        type="password"
                        placeholder={ar ? "قيمة سرية" : "Secret value"}
                        value={row.value}
                        onChange={(e) =>
                          setNewHeaders((prev) =>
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
                        onClick={() => setNewHeaders((prev) => prev.filter((r) => r.id !== row.id))}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2.5 border-t border-border pt-2.5">
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">{ar ? "فترة الفحص التلقائي" : "Health check interval"}</span>
                <select
                  value={pingIntervalMinutes}
                  onChange={(e) => setPingIntervalMinutes(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-border bg-background px-2"
                >
                  <option value={0}>{ar ? "يدوي فقط" : "Manual only"}</option>
                  <option value={1}>{ar ? "كل دقيقة" : "Every 1m"}</option>
                  <option value={5}>{ar ? "كل 5 دقائق" : "Every 5m"}</option>
                  <option value={15}>{ar ? "كل 15 دقيقة" : "Every 15m"}</option>
                  <option value={60}>{ar ? "كل ساعة" : "Every 60m"}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-muted-foreground">{ar ? "حد تنبيه التأخير (ms)" : "Alert threshold (ms)"}</span>
                <input
                  type="number"
                  min={50}
                  max={60000}
                  value={alertThresholdMs}
                  onChange={(e) => setAlertThresholdMs(Number(e.target.value) || 1000)}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono tabular-nums"
                />
              </label>
            </div>

            <DialogFooter className="gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setRegisterOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" disabled={busy === "register"}>
                {busy === "register" ? (ar ? "جاري التسجيل..." : "Registering...") : ar ? "تسجيل الخادم" : "Register"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disable / Permanent Delete Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              {permanentDelete
                ? ar ? "حذف الخادم نهائياً" : "Delete MCP Server Permanently"
                : ar ? "تعطيل خادم MCP" : "Disable MCP Server"}
            </DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? ar
                  ? `اختر إجراءً للخادم "${deleteTarget.name}".`
                  : `Choose an action for "${deleteTarget.name}".`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-xs">
            <input
              type="checkbox"
              checked={permanentDelete}
              onChange={(e) => setPermanentDelete(e.target.checked)}
              className="accent-destructive"
            />
            <span>
              {ar
                ? "حذف نهائي (يزيل الخادم وأدواته وسجل فحوصاته بالكامل)"
                : "Permanent delete (removes server, tools, and health history)"}
            </span>
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant={permanentDelete ? "destructive" : "default"}
              size="sm"
              disabled={busy !== null}
              onClick={() => void confirmDelete()}
            >
              {permanentDelete ? (ar ? "حذف نهائياً" : "Delete permanently") : ar ? "تعطيل الخادم" : "Disable server"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <McpImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={loadServers} />
      <McpExportDialog open={exportOpen} onOpenChange={setExportOpen} />

      <McpServerDrawer
        server={selectedServer}
        open={Boolean(selectedServer)}
        onOpenChange={(o) => !o && setSelectedServerId(null)}
        authOptions={authOptions}
        onServerUpdated={loadServers}
        onRefreshTools={refreshServerTools}
        onPingServer={pingServer}
      />
    </div>
  );
}
