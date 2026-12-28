"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  Plug,
  RefreshCw,
  Search,
  Server,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { STORAGE_KEYS, useLocalStorageState } from "@/lib/local-storage";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LatencySparkline } from "@/components/dashboard/latency-sparkline";
import { McpServerDrawer } from "./mcp-server-drawer";
import {
  densityRowClass,
  DENSITY_STORAGE_KEY,
  errorMessage,
  formatRelativeTime,
  type McpAuthOptions,
  type McpServer,
  type RowDensity,
} from "./mcp-types";

interface ServiceConnectionItem {
  id: string;
  name: string;
  kind: string;
  transport: string;
  endpointUrl: string;
  status: string;
  aiEnabled?: boolean;
  lastCheckedAt?: string | null;
}

interface UnifiedRow {
  uid: string;
  source: "mcp" | "service";
  id: string;
  name: string;
  kind: string;
  transport: string;
  endpoint: string;
  status: string;
  enabled: boolean;
  latencyMs?: number | null | undefined;
  latencyHistory?: number[] | undefined;
  lastCheckedAt?: string | null | undefined;
  rawMcp?: McpServer;
}

export function UnifiedConnectionsTable() {
  const { locale } = useLocale();
  const router = useRouter();
  const ar = locale === "ar";

  const [mcpServers, setMcpServers] = React.useState<McpServer[]>([]);
  const [services, setServices] = React.useState<ServiceConnectionItem[]>([]);
  const [authOptions, setAuthOptions] = React.useState<McpAuthOptions>({
    vaultSecrets: [],
    oauthAccounts: [],
  });
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const [search, setSearch] = React.useState("");
  const [filters, setFilters] = useLocalStorageState<{
    kind: string;
    transport: string;
    status: string;
  }>(STORAGE_KEYS.mcpHubFilters, { kind: "all", transport: "all", status: "all" });
  const kindFilter = filters.kind;
  const transportFilter = filters.transport;
  const statusFilter = filters.status;
  const setKindFilter = (kind: string) => setFilters((prev) => ({ ...prev, kind }));
  const setTransportFilter = (transport: string) => setFilters((prev) => ({ ...prev, transport }));
  const setStatusFilter = (status: string) => setFilters((prev) => ({ ...prev, status }));
  const [density] = useLocalStorageState<RowDensity>(DENSITY_STORAGE_KEY, "normal", {
    serialize: (v) => v,
    deserialize: (raw) =>
      raw === "compact" || raw === "normal" || raw === "relaxed" ? raw : undefined,
  });
  const [selectedMcpId, setSelectedMcpId] = React.useState<string | null>(null);

  const loadAll = React.useCallback(async () => {
    try {
      const [mcpRes, svcRes, optRes] = await Promise.all([
        authFetch("/v1/mcp/servers", { cache: "no-store" }),
        authFetch("/v1/services", { cache: "no-store" }),
        authFetch("/v1/mcp/servers/auth-options", { cache: "no-store" }),
      ]);
      if (mcpRes.ok) {
        const d = (await mcpRes.json()) as { servers?: McpServer[] };
        setMcpServers(Array.isArray(d.servers) ? d.servers : []);
      }
      if (svcRes.ok) {
        const d = (await svcRes.json()) as { connections?: ServiceConnectionItem[] };
        setServices(Array.isArray(d.connections) ? d.connections : []);
      }
      if (optRes.ok) {
        const d = (await optRes.json()) as Partial<McpAuthOptions>;
        setAuthOptions({
          vaultSecrets: Array.isArray(d.vaultSecrets) ? d.vaultSecrets : [],
          oauthAccounts: Array.isArray(d.oauthAccounts) ? d.oauthAccounts : [],
        });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "unified-connections-load-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const rows = React.useMemo<UnifiedRow[]>(() => {
    const mcpRows: UnifiedRow[] = mcpServers.map((s) => ({
      uid: `mcp:${s.id}`,
      source: "mcp",
      id: s.id,
      name: s.name,
      kind: "mcp",
      transport: s.transport,
      endpoint: s.endpoint,
      status: s.enabled ? s.status : "disabled",
      enabled: s.enabled,
      latencyMs: s.lastLatencyMs,
      latencyHistory: s.latencyHistory,
      lastCheckedAt: s.lastHealthAt,
      rawMcp: s,
    }));
    const svcRows: UnifiedRow[] = services.map((c) => ({
      uid: `svc:${c.id}`,
      source: "service",
      id: c.id,
      name: c.name,
      kind: c.kind,
      transport: c.transport,
      endpoint: c.endpointUrl,
      status: c.status,
      enabled: c.aiEnabled !== false,
      lastCheckedAt: c.lastCheckedAt,
    }));
    return [...mcpRows, ...svcRows];
  }, [mcpServers, services]);

  const filtered = React.useMemo(() => {
    return rows.filter((row) => {
      if (kindFilter !== "all" && row.kind !== kindFilter) return false;
      if (transportFilter !== "all" && row.transport !== transportFilter) return false;
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          row.name.toLowerCase().includes(q) ||
          row.endpoint.toLowerCase().includes(q) ||
          row.kind.toLowerCase().includes(q) ||
          row.transport.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [rows, kindFilter, transportFilter, statusFilter, search]);

  const pingMcp = async (server: McpServer) => {
    setBusyId(`mcp:${server.id}`);
    try {
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/ping`, { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; latencyMs?: number; error?: string };
      if (!res.ok || !data.ok) throw new Error(errorMessage(data, "ping-failed"));
      toast.success(ar ? `جاهز · ${data.latencyMs ?? 0}ms` : `Healthy · ${data.latencyMs ?? 0}ms`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "ping-failed");
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const refreshMcp = async (server: McpServer) => {
    setBusyId(`refresh:${server.id}`);
    try {
      const res = await authFetch(`/v1/mcp/servers/${encodeURIComponent(server.id)}/refresh`, { method: "POST", body: "{}" });
      const data = (await res.json()) as { discoveredToolsCount?: number; error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "mcp-refresh-failed"));
      toast.success(ar ? `تم اكتشاف ${data.discoveredToolsCount ?? 0} أداة` : `Discovered ${data.discoveredToolsCount ?? 0} tools`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-refresh-failed");
    } finally {
      setBusyId(null);
    }
  };

  const testService = async (id: string) => {
    setBusyId(`svc:${id}`);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(id)}/test`, { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; status?: string; error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "service-test-failed"));
      toast.success(ar ? `تم اختبار الاتصال (${data.status ?? "ok"})` : `Tested (${data.status ?? "ok"})`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "service-test-failed");
    } finally {
      setBusyId(null);
    }
  };

  const selectedMcp = React.useMemo(
    () => mcpServers.find((s) => s.id === selectedMcpId) ?? null,
    [mcpServers, selectedMcpId],
  );

  const rowPad = densityRowClass(density);

  return (
    <div className="space-y-4">
      {/* Quick links to dedicated standalone pages */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => router.push("/mcp-servers")}
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-3 text-start transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center gap-3">
            <Server className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-foreground">
                {ar ? "إدارة خوادم MCP المستقلة" : "Dedicated MCP Servers"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {ar
                  ? `${mcpServers.length} خادم · استيراد mcp.json ومختبر الأدوات والتنبيهات`
                  : `${mcpServers.length} servers · mcp.json import, live tester & alerts`}
              </div>
            </div>
          </div>
          <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => router.push("/connections")}
          className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-4 py-3 text-start transition-colors hover:bg-muted/40"
        >
          <div className="flex items-center gap-3">
            <Plug className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-foreground">
                {ar ? "اتصالات الخدمات والـ Proxy" : "Service Connections & Proxy"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {ar
                  ? `${services.length} اتصال · OpenAPI وDocker وCoolify وقواعد البيانات`
                  : `${services.length} connections · OpenAPI, Docker, Coolify & DBs`}
              </div>
            </div>
          </div>
          <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>

      {/* Unified Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] max-w-xs flex-1">
            <Search className="pointer-events-none absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث موحد في جميع الخوادم والاتصالات..." : "Search all servers & connections..."}
              className="h-9 w-full rounded-md border border-border bg-background ps-8 pe-3 text-xs outline-none focus:border-primary"
            />
          </div>
          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            aria-label={ar ? "النوع" : "Type"}
            className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
          >
            <option value="all">{ar ? "كل الأنواع" : "All types"}</option>
            <option value="mcp">mcp</option>
            <option value="api">api</option>
            <option value="docker">docker</option>
            <option value="coolify">coolify</option>
            <option value="database">database</option>
            <option value="nginx">nginx</option>
            <option value="other">other</option>
          </select>
          <select
            value={transportFilter}
            onChange={(e) => setTransportFilter(e.target.value)}
            aria-label={ar ? "النقل" : "Transport"}
            className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
          >
            <option value="all">{ar ? "كل وسائل النقل" : "All transports"}</option>
            <option value="streamable-http">streamable-http</option>
            <option value="sse">sse</option>
            <option value="stdio">stdio</option>
            <option value="device-tunnel">device-tunnel</option>
            <option value="direct-http">direct-http</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={ar ? "الحالة" : "Status"}
            className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
          >
            <option value="all">{ar ? "كل الحالات" : "All statuses"}</option>
            <option value="ready">ready</option>
            <option value="degraded">degraded</option>
            <option value="registered">registered</option>
            <option value="disabled">disabled</option>
            <option value="unknown">unknown</option>
          </select>
        </div>
        <Button type="button" variant="outline" size="sm" className="h-9 text-xs" onClick={() => void loadAll()}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          <span>{ar ? "تحديث" : "Refresh"}</span>
        </Button>
      </div>

      {/* Unified Table */}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        {loading ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            {ar ? "لا توجد عناصر تطابق الفلاتر المختارة." : "No servers or connections match the selected filters."}
          </div>
        ) : (
          <table className="w-full min-w-[720px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="px-3 py-2 text-start">{ar ? "الاسم والنقطة الطرفية" : "Name & Endpoint"}</th>
                <th className="px-3 py-2 text-start">{ar ? "النوع" : "Type"}</th>
                <th className="px-3 py-2 text-start">{ar ? "النقل" : "Transport"}</th>
                <th className="px-3 py-2 text-start">{ar ? "الحالة" : "Status"}</th>
                <th className="px-3 py-2 text-start">{ar ? "آخر فحص" : "Last Check"}</th>
                <th className="px-3 py-2 text-end">{ar ? "إجراء" : "Action"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((row) => {
                const dotClass =
                  row.status === "ready" || row.status === "healthy" || row.status === "connected"
                    ? "bg-emerald-500"
                    : row.status === "degraded" || row.status === "error"
                      ? "bg-rose-500"
                      : row.status === "disabled"
                        ? "bg-muted-foreground/45"
                        : "bg-amber-500";
                return (
                  <tr
                    key={row.uid}
                    onClick={() => {
                      if (row.source === "mcp") setSelectedMcpId(row.id);
                      else router.push("/connections");
                    }}
                    className="cursor-pointer transition-colors hover:bg-muted/30"
                  >
                    <td className={`px-3 ${rowPad}`}>
                      <div className="flex items-center gap-2">
                        <span className={`size-2 shrink-0 rounded-full ${dotClass}`} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{row.name}</div>
                          <div className="max-w-[280px] truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                            {row.endpoint}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 font-mono text-[11px] text-muted-foreground ${rowPad}`}>{row.kind}</td>
                    <td className={`px-3 font-mono text-[11px] text-muted-foreground ${rowPad}`}>{row.transport}</td>
                    <td className={`px-3 ${rowPad}`}>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] capitalize">{row.status}</span>
                        {row.source === "mcp" && (
                          <LatencySparkline
                            samples={row.latencyHistory ?? []}
                            {...(typeof row.latencyMs === "number" ? { latestMs: row.latencyMs } : {})}
                            live={row.enabled && row.status === "ready"}
                            width={44}
                            height={12}
                            showValue
                          />
                        )}
                      </div>
                    </td>
                    <td className={`px-3 text-[11px] text-muted-foreground ${rowPad}`}>
                      {formatRelativeTime(row.lastCheckedAt, ar)}
                    </td>
                    <td className={`px-3 text-end ${rowPad}`} onClick={(e) => e.stopPropagation()}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        disabled={busyId === row.uid}
                        onClick={() => {
                          if (row.rawMcp) void pingMcp(row.rawMcp);
                          else void testService(row.id);
                        }}
                      >
                        <Activity className="size-3" aria-hidden="true" />
                        <span>{ar ? "فحص" : "Ping"}</span>
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <McpServerDrawer
        server={selectedMcp}
        open={Boolean(selectedMcp)}
        onOpenChange={(o) => !o && setSelectedMcpId(null)}
        authOptions={authOptions}
        onServerUpdated={loadAll}
        onRefreshTools={refreshMcp}
        onPingServer={pingMcp}
      />
    </div>
  );
}
