"use client";

import * as React from "react";
import type { DeviceRecord, McpClientTokenRecord, TrustLevel } from "@myshell/contracts";
import {
  Activity,
  Archive,
  Camera,
  Check,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Layers,
  Monitor,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { LocalOAuthMcpClient } from "./local-oauth-mcp-client";

interface CatalogTool {
  myshellName: string;
  termalinName: string;
  phase: "A" | "B" | "C" | "D";
  category: string;
  surface: string;
  effect: "read" | "change";
  risk: string;
  scope: string;
  description: string;
}

interface CatalogResponse {
  totalParityTools: number;
  scopes: string[];
  summary: {
    byPhase: Record<"A" | "B" | "C" | "D", number>;
    byEffect: Record<"read" | "change", number>;
    byCategory: Record<string, number>;
  };
  tools: CatalogTool[];
}

interface AlertRow {
  id: string;
  deviceName: string | null;
  severity: string;
  title: string;
  message: string;
  status: string;
  createdAt: string;
}

interface CheckRow {
  id: string;
  name: string;
  targetUrl: string;
  lastStatus: string;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

interface CostRow {
  id: string;
  label: string;
  provider: string;
  monthlyAmount: number;
  currency: string;
  billingCycle: string;
}

interface WebLinkRow {
  id: string;
  name: string;
  url: string;
  category: string;
  notes: string;
}

interface BackupJobRow {
  id: string;
  deviceId: string;
  deviceName: string;
  name: string;
  engine: "filesystem" | "sqlite" | "postgres" | "mysql" | string;
  connectionId: string | null;
  targetPath: string;
  scheduleExpression: string;
  retentionCount: number;
  status: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastArchiveId: string | null;
  lastError: string | null;
}

interface BackupArchiveRow {
  id: string;
  deviceName: string;
  engine: string;
  connectionId: string | null;
  targetPath: string;
  archiveName: string;
  sizeBytes: number;
  checksumSha256: string | null;
  status: string;
  verifiedAt: string | null;
  retentionExpiresAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}

interface SessionRow {
  id: string;
  deviceName: string;
  kind: string;
  program: string;
  label: string;
  status: string;
  lastActivityAt: string;
}

interface TunnelRow {
  id: string;
  deviceName: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  protocol: string;
  status: string;
  ttlMinutes: number;
  expiresAt: string | null;
  bytesForwarded: number;
  activeConnections: number;
  lastActivityAt: string | null;
  errorMessage: string | null;
}

interface DesktopRow {
  id: string;
  deviceName: string;
  label: string;
  url?: string | null;
  status: string;
  width: number;
  height: number;
  lastAction: string | null;
  lastScreenshotBase64: string | null;
  lastScreenshotAt: string | null;
}

interface DatabaseConnectionRow {
  id: string;
  name: string;
  engine: "sqlite" | "postgres" | "mysql";
  readOnly: boolean;
  builtin: boolean;
  vaultSecretPath: string | null;
  notes: string;
  createdAt: string | null;
}

interface DatabaseTableRow {
  name: string;
  type: "table" | "view" | string;
  schema?: string;
  estimatedRows?: number | null;
  sizeBytes?: number | null;
}

interface DatabaseColumnRow {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue?: string | null;
}

interface DatabaseIndexRow {
  name: string;
  unique: boolean;
  primary?: boolean;
  columns: string[];
  definition?: string | null;
}

interface DatabaseForeignKeyRow {
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate: string | null;
  onDelete: string | null;
}

interface DatabaseTestStatus {
  ok: boolean;
  engine: "sqlite" | "postgres" | "mysql";
  version: string;
  database?: string | null;
  readOnlyVerified: boolean;
  latencyMs: number;
}

interface HistoryRow {
  id: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: string;
  decision: string;
  actor: string;
  reason: string;
  command?: string | null;
  path?: string | null;
}

type SuiteTab =
  | "catalog"
  | "oauth-client"
  | "tokens"
  | "databases"
  | "monitoring"
  | "costs"
  | "backups"
  | "sessions";

const READ_ONLY_PRESET = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "connections:read",
  "connections:execute",
  "vault:metadata",
  "schedules:read",
  "monitoring:read",
  "history:read",
  "db:read",
  "files:read",
  "costs:read",
  "links:read",
  "backups:read",
  "toolkit:read",
];

const STANDARD_PRESET = [
  ...READ_ONLY_PRESET,
  "approvals:request",
  "secrets:request",
  "schedules:propose",
  "links:write",
];

interface McpToolSuiteSectionProps {
  devices: DeviceRecord[];
}

export function McpToolSuiteSection({ devices }: McpToolSuiteSectionProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [tab, setTab] = React.useState<SuiteTab>("catalog");
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    try {
      const requested = new URLSearchParams(window.location.search).get("tab");
      if (
        requested === "oauth-client" ||
        requested === "catalog" ||
        requested === "tokens" ||
        requested === "databases" ||
        requested === "monitoring" ||
        requested === "costs" ||
        requested === "backups" ||
        requested === "sessions"
      ) {
        setTab(requested);
      }
    } catch {
      // Ignore invalid URL query string
    }
  }, []);

  const [catalog, setCatalog] = React.useState<CatalogResponse | null>(null);
  const [search, setSearch] = React.useState("");
  const [phaseFilter, setPhaseFilter] = React.useState<"ALL" | "A" | "B" | "C" | "D">("ALL");
  const [effectFilter, setEffectFilter] = React.useState<"ALL" | "read" | "change">("ALL");
  const [copiedValue, setCopiedValue] = React.useState<string | null>(null);

  const [tokens, setTokens] = React.useState<McpClientTokenRecord[]>([]);
  const [tokenPresets, setTokenPresets] = React.useState<
    Array<{
      id: string;
      label: string;
      labelAr: string;
      description: string;
      descriptionAr: string;
      scopes: string[];
      defaultExpiryDays: number | null;
      defaultRateLimitPerMin: number;
    }>
  >([]);
  const [tokenName, setTokenName] = React.useState("");
  const [tokenExpiryDays, setTokenExpiryDays] = React.useState<string>("90");
  const [tokenRateLimit, setTokenRateLimit] = React.useState<string>("60");
  const [tokenTrustLevel, setTokenTrustLevel] = React.useState<string>("default");
  const [updatingTokenTrustId, setUpdatingTokenTrustId] = React.useState<string | null>(null);
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>(READ_ONLY_PRESET);
  const scopesTouchedRef = React.useRef(false);
  const [revealedToken, setRevealedToken] = React.useState<{ name: string; rawToken: string } | null>(null);
  const [issuingToken, setIssuingToken] = React.useState(false);

  const [dbConnections, setDbConnections] = React.useState<DatabaseConnectionRow[]>([]);
  const [selectedDbId, setSelectedDbId] = React.useState("workspace-sqlite-ro");
  const [dbTables, setDbTables] = React.useState<DatabaseTableRow[]>([]);
  const [dbSchemas, setDbSchemas] = React.useState<string[]>([]);
  const [activeDbSchema, setActiveDbSchema] = React.useState<string | null>(null);
  const [selectedTable, setSelectedTable] = React.useState<string | null>(null);
  const [dbColumns, setDbColumns] = React.useState<DatabaseColumnRow[]>([]);
  const [dbIndexes, setDbIndexes] = React.useState<DatabaseIndexRow[]>([]);
  const [dbForeignKeys, setDbForeignKeys] = React.useState<DatabaseForeignKeyRow[]>([]);
  const [dbTableMeta, setDbTableMeta] = React.useState<{
    estimatedRows: number | null;
    sizeBytes: number | null;
    ddl: string | null;
  } | null>(null);
  const [dbSchemaTab, setDbSchemaTab] = React.useState<"columns" | "indexes" | "foreignKeys">("columns");
  const [dbTestStatus, setDbTestStatus] = React.useState<DatabaseTestStatus | null>(null);
  const [dbTesting, setDbTesting] = React.useState(false);
  const [dbSql, setDbSql] = React.useState("SELECT id, name, platform, status FROM devices ORDER BY enrolled_at DESC LIMIT 20");
  const [dbRows, setDbRows] = React.useState<Array<Record<string, unknown>> | null>(null);
  const [dbColumnsOrder, setDbColumnsOrder] = React.useState<string[]>([]);
  const [dbTruncated, setDbTruncated] = React.useState(false);
  const [dbDurationMs, setDbDurationMs] = React.useState<number | null>(null);
  const [dbLastExplain, setDbLastExplain] = React.useState(false);
  const [dbError, setDbError] = React.useState<string | null>(null);
  const [dbRunning, setDbRunning] = React.useState(false);
  const [newDbName, setNewDbName] = React.useState("");
  const [newDbEngine, setNewDbEngine] = React.useState<"sqlite" | "postgres" | "mysql">("postgres");
  const [newDbDsn, setNewDbDsn] = React.useState("");
  const [newDbNotes, setNewDbNotes] = React.useState("");

  const [historyRows, setHistoryRows] = React.useState<HistoryRow[]>([]);

  const [alerts, setAlerts] = React.useState<AlertRow[]>([]);
  const [checks, setChecks] = React.useState<CheckRow[]>([]);
  const [alertRules, setAlertRules] = React.useState<
    Array<{
      id: string;
      name: string;
      deviceId: string | null;
      metric: "cpu" | "memory" | "disk" | "uptime_down";
      threshold: number;
      severity: "info" | "warning" | "critical";
      enabled: boolean;
      lastTriggeredAt: string | null;
    }>
  >([]);
  const [updateScans, setUpdateScans] = React.useState<
    Array<{
      id: string;
      deviceId: string;
      manager: string;
      pendingCount: number;
      securityCount: number;
      status: string;
      scannedAt: string;
      error: string | null;
    }>
  >([]);
  const [scanningDeviceId, setScanningDeviceId] = React.useState<string | null>(null);
  const [ruleName, setRuleName] = React.useState("");
  const [ruleMetric, setRuleMetric] = React.useState<"cpu" | "memory" | "disk">("cpu");
  const [ruleThreshold, setRuleThreshold] = React.useState("85");
  const [ruleSeverity, setRuleSeverity] = React.useState<"info" | "warning" | "critical">("warning");
  const [ruleDeviceId, setRuleDeviceId] = React.useState("");
  const [historyCount, setHistoryCount] = React.useState(0);
  const [costs, setCosts] = React.useState<CostRow[]>([]);
  const [totalsByCurrency, setTotalsByCurrency] = React.useState<Record<string, number>>({});
  const [links, setLinks] = React.useState<WebLinkRow[]>([]);
  const [backupJobs, setBackupJobs] = React.useState<BackupJobRow[]>([]);
  const [backupArchives, setBackupArchives] = React.useState<BackupArchiveRow[]>([]);
  const [sessions, setSessions] = React.useState<SessionRow[]>([]);
  const [tunnels, setTunnels] = React.useState<TunnelRow[]>([]);
  const [desktops, setDesktops] = React.useState<DesktopRow[]>([]);

  // Inline creation drafts
  const [checkName, setCheckName] = React.useState("");
  const [checkUrl, setCheckUrl] = React.useState("");
  const [costLabel, setCostLabel] = React.useState("");
  const [costProvider, setCostProvider] = React.useState("");
  const [costAmount, setCostAmount] = React.useState("");
  const [costCurrency, setCostCurrency] = React.useState("USD");
  const [linkName, setLinkName] = React.useState("");
  const [linkUrl, setLinkUrl] = React.useState("");
  const [backupDeviceId, setBackupDeviceId] = React.useState("");
  const [backupEngine, setBackupEngine] = React.useState<"filesystem" | "sqlite" | "postgres" | "mysql">("sqlite");
  const [backupConnectionId, setBackupConnectionId] = React.useState("workspace-sqlite-ro");
  const [backupPath, setBackupPath] = React.useState("/app/data");
  const [backupName, setBackupName] = React.useState("");
  const [backupSchedulePreset, setBackupSchedulePreset] = React.useState<string>("0 3 * * *");
  const [backupSchedule, setBackupSchedule] = React.useState("0 3 * * *");
  const [backupRetention, setBackupRetention] = React.useState("7");
  const [backupBusyId, setBackupBusyId] = React.useState<string | null>(null);
  const [creatingBackupNow, setCreatingBackupNow] = React.useState(false);

  const [sessionDeviceId, setSessionDeviceId] = React.useState("");
  const [tunnelLocalPort, setTunnelLocalPort] = React.useState("0");
  const [tunnelRemotePort, setTunnelRemotePort] = React.useState("3000");
  const [tunnelTtlMinutes, setTunnelTtlMinutes] = React.useState("15");
  const [probingTunnelId, setProbingTunnelId] = React.useState<string | null>(null);
  const [tunnelProbeResults, setTunnelProbeResults] = React.useState<
    Record<string, { reachable: boolean; latencyMs: number | null; error?: string }>
  >({});
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [desktopUrl, setDesktopUrl] = React.useState("");
  const [capturingDesktopId, setCapturingDesktopId] = React.useState<string | null>(null);

  const [mcpEndpointUrl, setMcpEndpointUrl] = React.useState("http://127.0.0.1:3000/mcp");

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      setMcpEndpointUrl(`${window.location.origin}/mcp`);
    }
  }, []);

  React.useEffect(() => {
    if (!backupDeviceId && devices[0]?.id) setBackupDeviceId(devices[0].id);
    if (!sessionDeviceId && devices[0]?.id) setSessionDeviceId(devices[0].id);
  }, [devices, backupDeviceId, sessionDeviceId]);

  React.useEffect(() => {
    if (tab !== "sessions") return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [tab]);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [
        catRes,
        tokRes,
        presetRes,
        dbRes,
        histRes,
        monRes,
        ruleRes,
        updRes,
        costRes,
        linkRes,
        bkpRes,
        sesRes,
        tunRes,
        dskRes,
      ] = await Promise.all([
        authFetch("/v1/mcp-suite/catalog", { cache: "no-store" }),
        authFetch("/v1/tokens", { cache: "no-store" }),
        authFetch("/v1/tokens/presets", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/databases", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/history", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/monitoring", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/alert-rules", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/updates", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/costs", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/web-links", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/backups", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/sessions", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/tunnels", { cache: "no-store" }),
        authFetch("/v1/mcp-suite/desktop", { cache: "no-store" }),
      ]);
      if (catRes.ok) {
        const catData = (await catRes.json()) as CatalogResponse;
        setCatalog(catData);
        if (!scopesTouchedRef.current && Array.isArray(catData.scopes) && catData.scopes.length > 0) {
          setSelectedScopes([...catData.scopes]);
        }
      }
      if (tokRes.ok) {
        const d = (await tokRes.json()) as { tokens?: McpClientTokenRecord[] };
        setTokens(d.tokens ?? []);
      }
      if (presetRes.ok) {
        const d = (await presetRes.json()) as { presets?: typeof tokenPresets };
        setTokenPresets(d.presets ?? []);
      }
      if (dbRes.ok) {
        const d = (await dbRes.json()) as { connections?: DatabaseConnectionRow[] };
        setDbConnections(d.connections ?? []);
      }
      if (histRes.ok) {
        const d = (await histRes.json()) as { history?: HistoryRow[] };
        setHistoryRows(d.history ?? []);
      }
      if (monRes.ok) {
        const d = (await monRes.json()) as { alerts?: AlertRow[]; checks?: CheckRow[]; history?: unknown[] };
        setAlerts(d.alerts ?? []);
        setChecks(d.checks ?? []);
        setHistoryCount(d.history?.length ?? 0);
      }
      if (ruleRes.ok) {
        const d = (await ruleRes.json()) as { rules?: typeof alertRules };
        setAlertRules(d.rules ?? []);
      }
      if (updRes.ok) {
        const d = (await updRes.json()) as { scans?: typeof updateScans };
        setUpdateScans(d.scans ?? []);
      }
      if (costRes.ok) {
        const d = (await costRes.json()) as { costs?: CostRow[]; totalsByCurrency?: Record<string, number> };
        setCosts(d.costs ?? []);
        setTotalsByCurrency(d.totalsByCurrency ?? {});
      }
      if (linkRes.ok) {
        const d = (await linkRes.json()) as { links?: WebLinkRow[] };
        setLinks(d.links ?? []);
      }
      if (bkpRes.ok) {
        const d = (await bkpRes.json()) as { jobs?: BackupJobRow[]; archives?: BackupArchiveRow[] };
        setBackupJobs(d.jobs ?? []);
        setBackupArchives(d.archives ?? []);
      }
      if (sesRes.ok) {
        const d = (await sesRes.json()) as { sessions?: SessionRow[] };
        setSessions(d.sessions ?? []);
      }
      if (tunRes.ok) {
        const d = (await tunRes.json()) as { tunnels?: TunnelRow[] };
        setTunnels(d.tunnels ?? []);
      }
      if (dskRes.ok) {
        const d = (await dskRes.json()) as { sessions?: DesktopRow[] };
        setDesktops(d.sessions ?? []);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل حزمة أدوات MCP" : "Could not load MCP tool suite");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadDbTables = React.useCallback(async (connectionId: string, schema?: string | null) => {
    setDbError(null);
    setSelectedTable(null);
    setDbColumns([]);
    setDbIndexes([]);
    setDbForeignKeys([]);
    setDbTableMeta(null);
    setDbSchemaTab("columns");
    try {
      const res = await authFetch(`/v1/mcp-suite/databases/${encodeURIComponent(connectionId)}/tables`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(schema ? { schema } : {}),
      });
      const data = (await res.json()) as {
        tables?: DatabaseTableRow[];
        schemas?: string[];
        activeSchema?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setDbTables([]);
        setDbSchemas([]);
        setActiveDbSchema(null);
        setDbError(data.error ?? "failed-to-load-tables");
        return;
      }
      setDbTables(data.tables ?? []);
      setDbSchemas(data.schemas ?? []);
      setActiveDbSchema(data.activeSchema ?? null);
    } catch {
      setDbError("failed-to-load-tables");
    }
  }, []);

  React.useEffect(() => {
    if (tab === "databases" && selectedDbId) {
      setDbTestStatus(null);
      void loadDbTables(selectedDbId);
    }
  }, [tab, selectedDbId, loadDbTables]);

  const filteredTools = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog?.tools ?? []).filter((tool) => {
      if (phaseFilter !== "ALL" && tool.phase !== phaseFilter) return false;
      if (effectFilter !== "ALL" && tool.effect !== effectFilter) return false;
      if (!q) return true;
      return (
        tool.myshellName.toLowerCase().includes(q) ||
        tool.termalinName.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.scope.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, search, phaseFilter, effectFilter]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      toast.success(label);
      window.setTimeout(() => setCopiedValue(null), 1500);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  };

  const postJson = async (url: string, body: unknown, successMsg: string) => {
    const res = await authFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      toast.error(data.error ?? "request-failed");
      return false;
    }
    toast.success(successMsg);
    await loadAll();
    return true;
  };

  const deleteItem = async (url: string, successMsg: string) => {
    const res = await authFetch(url, { method: "DELETE" });
    if (!res.ok) {
      toast.error(ar ? "تعذر الحذف" : "Delete failed");
      return;
    }
    toast.success(successMsg);
    await loadAll();
  };

  const toggleScope = (scope: string) => {
    scopesTouchedRef.current = true;
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedScopes.length === 0) {
      toast.error(ar ? "اختر صلاحية واحدة على الأقل" : "Select at least one scope");
      return;
    }
    setIssuingToken(true);
    try {
      const parsedExpiry = tokenExpiryDays === "never" ? null : Number(tokenExpiryDays);
      const parsedRate = Math.max(5, Math.min(600, Number(tokenRateLimit) || 60));
      const res = await authFetch("/v1/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: tokenName.trim() || "MCP Client",
          scopes: selectedScopes,
          expiresInDays: parsedExpiry,
          rateLimitPerMin: parsedRate,
          ...(tokenTrustLevel !== "default" ? { trustLevel: Number(tokenTrustLevel) as TrustLevel } : {}),
        }),
      });
      const data = (await res.json()) as {
        token?: McpClientTokenRecord;
        rawToken?: string;
        error?: string;
      };
      if (!res.ok || !data.rawToken || !data.token) {
        toast.error(data.error ?? (ar ? "تعذر إصدار الرمز" : "Could not issue token"));
        return;
      }
      setRevealedToken({ name: data.token.name, rawToken: data.rawToken });
      setTokenName("");
      setTokenTrustLevel("default");
      toast.success(ar ? "تم إصدار رمز MCP بنجاح" : "MCP client token created");
      await loadAll();
    } finally {
      setIssuingToken(false);
    }
  };

  const handleUpdateTokenTrustLevel = async (id: string, rawValue: string) => {
    const nextTrust: TrustLevel | null =
      rawValue === "default" ? null : (Number(rawValue) as TrustLevel);
    setUpdatingTokenTrustId(id);
    try {
      const res = await authFetch(`/v1/tokens/${encodeURIComponent(id)}/trust`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trustLevel: nextTrust }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تحديث مستوى الثقة" : "Failed to update trust level"));
        return;
      }
      toast.success(
        nextTrust === null
          ? ar
            ? "تمت استعادة مستوى الثقة الافتراضي للعميل"
            : "Client trust reverted to default"
          : ar
            ? `تم تحديث مستوى ثقة العميل إلى L${nextTrust}`
            : `Client trust updated to L${nextTrust}`,
      );
      await loadAll();
    } finally {
      setUpdatingTokenTrustId(null);
    }
  };

  const handleRevokeToken = async (id: string) => {
    await postJson(`/v1/tokens/${encodeURIComponent(id)}/revoke`, {}, ar ? "تم إلغاء الرمز" : "Token revoked");
  };

  const handleTestDbConnection = async (connectionId = selectedDbId) => {
    setDbTesting(true);
    setDbError(null);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/databases/${encodeURIComponent(connectionId)}/test`,
        { method: "POST" },
      );
      const data = (await res.json()) as DatabaseTestStatus & { error?: string };
      if (!res.ok || !data.ok) {
        setDbTestStatus(null);
        const msg = data.error ?? "connection-test-failed";
        setDbError(msg);
        toast.error(msg);
        return;
      }
      setDbTestStatus(data);
      toast.success(
        ar
          ? `تم التحقق من الاتصال (${data.latencyMs} مللي ثانية)`
          : `Connected (${data.engine} · ${data.latencyMs}ms)`,
      );
    } finally {
      setDbTesting(false);
    }
  };

  const handleSelectTable = async (tableName: string) => {
    setSelectedTable(tableName);
    setDbSchemaTab("columns");
    setDbError(null);
    const qualified =
      activeDbSchema && activeDbSchema !== "main" && activeDbSchema !== "public"
        ? `${activeDbSchema}.${tableName}`
        : tableName;
    setDbSql(`SELECT * FROM ${qualified} LIMIT 20`);
    const res = await authFetch(
      `/v1/mcp-suite/databases/${encodeURIComponent(selectedDbId)}/schema`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table: tableName,
          ...(activeDbSchema ? { schema: activeDbSchema } : {}),
        }),
      },
    );
    const data = (await res.json()) as {
      columns?: DatabaseColumnRow[];
      indexes?: DatabaseIndexRow[];
      foreignKeys?: DatabaseForeignKeyRow[];
      estimatedRows?: number | null;
      sizeBytes?: number | null;
      ddl?: string | null;
      error?: string;
    };
    if (!res.ok) {
      setDbColumns([]);
      setDbIndexes([]);
      setDbForeignKeys([]);
      setDbTableMeta(null);
      setDbError(data.error ?? "schema-load-failed");
      return;
    }
    setDbColumns(data.columns ?? []);
    setDbIndexes(data.indexes ?? []);
    setDbForeignKeys(data.foreignKeys ?? []);
    setDbTableMeta({
      estimatedRows: data.estimatedRows ?? null,
      sizeBytes: data.sizeBytes ?? null,
      ddl: data.ddl ?? null,
    });
  };

  const handleRunQuery = async (e?: React.FormEvent, explain = false) => {
    if (e) e.preventDefault();
    setDbRunning(true);
    setDbError(null);
    setDbLastExplain(explain);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/databases/${encodeURIComponent(selectedDbId)}/query`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql: dbSql, explain }),
        },
      );
      const data = (await res.json()) as {
        rows?: Array<Record<string, unknown>>;
        columns?: string[];
        truncated?: boolean;
        durationMs?: number;
        error?: string;
      };
      if (!res.ok) {
        setDbRows(null);
        setDbColumnsOrder([]);
        setDbDurationMs(null);
        setDbError(data.error ?? "query-failed");
        return;
      }
      const nextRows = data.rows ?? [];
      setDbRows(nextRows);
      setDbColumnsOrder(
        data.columns && data.columns.length > 0
          ? data.columns
          : Object.keys(nextRows[0] ?? {}),
      );
      setDbTruncated(Boolean(data.truncated));
      setDbDurationMs(typeof data.durationMs === "number" ? data.durationMs : null);
    } finally {
      setDbRunning(false);
    }
  };

  const handleExportResults = (format: "csv" | "json") => {
    if (!dbRows || dbRows.length === 0) return;
    const cols = dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {});
    const content =
      format === "json"
        ? JSON.stringify(dbRows, null, 2)
        : [
            cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(","),
            ...dbRows.map((row) =>
              cols
                .map((col) => {
                  const val = row[col];
                  const str =
                    val === null || val === undefined
                      ? ""
                      : typeof val === "object"
                        ? JSON.stringify(val)
                        : String(val);
                  return `"${str.replace(/"/g, '""')}"`;
                })
                .join(","),
            ),
          ].join("\n");
    const blob = new Blob([content], {
      type: format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedDbId}-${selectedTable ?? "query"}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleAddDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch("/v1/mcp-suite/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newDbName,
        engine: newDbEngine,
        connectionString: newDbDsn,
        notes: newDbNotes,
      }),
    });
    const data = (await res.json()) as { connection?: DatabaseConnectionRow; error?: string };
    if (!res.ok || !data.connection) {
      toast.error(data.error ?? (ar ? "تعذر حفظ الاتصال" : "Could not save connection"));
      return;
    }
    setNewDbName("");
    setNewDbDsn("");
    setNewDbNotes("");
    setSelectedDbId(data.connection.id);
    toast.success(ar ? "تم حفظ سلسلة الاتصال مشفّرة في الخزينة" : "Connection saved encrypted in Vault");
    await loadAll();
  };

  const handleCaptureDesktop = async (session: DesktopRow) => {
    setCapturingDesktopId(session.id);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/desktop/${encodeURIComponent(session.id)}/screenshot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(desktopUrl.trim() && !session.url ? { url: desktopUrl.trim() } : {}),
        },
      );
      const data = (await res.json()) as {
        captured?: boolean;
        captureStatus?: string;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "أدخل رابطاً صالحاً للجلسة لالتقاط لقطة" : "Provide a URL on this session to capture"));
        return;
      }
      if (data.captured) {
        toast.success(ar ? "تم التقاط لقطة شاشة حية عبر الوكيل" : "Live screenshot captured via agent");
      } else {
        toast.info(data.captureStatus ?? (ar ? "الوكيل غير متصل أو بدون لقطة" : "Agent unavailable"));
      }
      await loadAll();
    } finally {
      setCapturingDesktopId(null);
    }
  };

  const matchingDbConnections = React.useMemo(
    () => dbConnections.filter((conn) => backupEngine !== "filesystem" && conn.engine === backupEngine),
    [dbConnections, backupEngine],
  );

  React.useEffect(() => {
    if (backupEngine === "filesystem") return;
    if (
      matchingDbConnections.length > 0 &&
      !matchingDbConnections.some((c) => c.id === backupConnectionId)
    ) {
      setBackupConnectionId(matchingDbConnections[0]!.id);
    }
  }, [backupEngine, matchingDbConnections, backupConnectionId]);

  const formatArchiveSize = (bytes: number) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const formatTunnelTtlRemaining = (expiresAt: string | null) => {
    if (!expiresAt) return ar ? "بدون انتهاء" : "No expiry";
    const diffMs = Date.parse(expiresAt) - nowMs;
    if (!Number.isFinite(diffMs)) return "—";
    if (diffMs <= 0) return ar ? "منتهي" : "Expired";
    const mins = Math.ceil(diffMs / 60_000);
    return ar ? `متبقي ${mins} د` : `${mins}m left`;
  };

  const handleCreateBackupJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupDeviceId || !backupName.trim()) return;
    const isDb = backupEngine !== "filesystem";
    const payload: Record<string, unknown> = {
      deviceId: backupDeviceId,
      name: backupName.trim(),
      engine: backupEngine,
      scheduleExpression: backupSchedule.trim() || "0 3 * * *",
      retentionCount: Math.max(1, Math.min(90, Math.floor(Number(backupRetention) || 7))),
    };
    if (isDb && backupConnectionId) {
      payload.connectionId = backupConnectionId;
    } else {
      payload.targetPath = backupPath.trim();
    }
    const ok = await postJson(
      "/v1/mcp-suite/backups/jobs",
      payload,
      ar ? "تم إنشاء مهمة النسخ متوقفة بانتظار التأكيد" : "Backup job created awaiting confirmation",
    );
    if (ok) setBackupName("");
  };

  const handleCreateBackupNow = async () => {
    if (!backupDeviceId) return;
    setCreatingBackupNow(true);
    try {
      const isDb = backupEngine !== "filesystem";
      const payload: Record<string, unknown> = {
        deviceId: backupDeviceId,
        engine: backupEngine,
        retentionCount: Math.max(1, Math.min(90, Math.floor(Number(backupRetention) || 7))),
      };
      if (isDb && backupConnectionId) {
        payload.connectionId = backupConnectionId;
      } else {
        payload.targetPath = backupPath.trim();
      }
      const res = await authFetch("/v1/mcp-suite/backups/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        archive?: BackupArchiveRow;
        executedViaAgent?: boolean;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "فشل إنشاء النسخة الاحتياطية" : "Backup creation failed"));
        return;
      }
      toast.success(
        data.executedViaAgent
          ? ar
            ? `تم إنشاء أرشيف مشفّر (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
            : `Encrypted archive created (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
          : ar
            ? "الوكيل غير متصل — تمت جدولة النسخة"
            : "Agent offline — backup queued",
      );
      await loadAll();
    } finally {
      setCreatingBackupNow(false);
    }
  };

  const handleRunBackupJobNow = async (jobId: string) => {
    setBackupBusyId(jobId);
    try {
      const res = await authFetch(`/v1/mcp-suite/backups/jobs/${encodeURIComponent(jobId)}/run`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        archive?: BackupArchiveRow;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تشغيل مهمة النسخ" : "Failed to run backup job"));
        return;
      }
      toast.success(
        ar
          ? `تم تنفيذ النسخة (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
          : `Backup job completed (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`,
      );
      await loadAll();
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleVerifyArchive = async (archiveId: string) => {
    setBackupBusyId(archiveId);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/backups/archives/${encodeURIComponent(archiveId)}/verify`,
        { method: "POST" },
      );
      const data = (await res.json()) as {
        verified?: boolean;
        reason?: string;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر التحقق من الأرشيف" : "Archive verification failed"));
        return;
      }
      if (data.verified) {
        toast.success(ar ? "تم التحقق من سلامة وفك تشفير الأرشيف" : "Archive SHA-256 & AES-GCM integrity verified");
      } else {
        toast.error(data.reason ?? (ar ? "الأرشيف تالف أو مفتاح التشفير غير مطابق" : "Archive integrity check failed"));
      }
      await loadAll();
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleOpenTunnel = async () => {
    if (!sessionDeviceId) return;
    const localPort = Number(tunnelLocalPort === "" ? "0" : tunnelLocalPort);
    const remotePort = Number(tunnelRemotePort);
    const ttlMinutes = Number(tunnelTtlMinutes);
    const res = await authFetch("/v1/mcp-suite/tunnels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: sessionDeviceId,
        localPort,
        remotePort,
        ttlMinutes,
      }),
    });
    const data = (await res.json()) as {
      tunnel?: TunnelRow;
      targetReachable?: boolean;
      probeLatencyMs?: number | null;
      probeError?: string;
      error?: string;
    };
    if (!res.ok || !data.tunnel) {
      toast.error(data.error ?? (ar ? "تعذر فتح النفق المحلي" : "Could not open loopback tunnel"));
      return;
    }
    setTunnelProbeResults((prev) => ({
      ...prev,
      [data.tunnel!.id]: {
        reachable: Boolean(data.targetReachable),
        latencyMs: data.probeLatencyMs ?? null,
        ...(data.probeError ? { error: data.probeError } : {}),
      },
    }));
    toast.success(
      ar
        ? `تم فتح النفق 127.0.0.1:${data.tunnel.localPort} ← ${data.tunnel.remotePort}`
        : `Loopback tunnel 127.0.0.1:${data.tunnel.localPort} -> ${data.tunnel.remotePort} active`,
    );
    await loadAll();
  };

  const handleProbeTunnel = async (tunnelId: string) => {
    setProbingTunnelId(tunnelId);
    try {
      const res = await authFetch(`/v1/mcp-suite/tunnels/${encodeURIComponent(tunnelId)}/probe`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        reachable?: boolean;
        latencyMs?: number | null;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر فحص النفق" : "Tunnel probe failed"));
        return;
      }
      setTunnelProbeResults((prev) => ({
        ...prev,
        [tunnelId]: {
          reachable: Boolean(data.reachable),
          latencyMs: data.latencyMs ?? null,
          ...(data.error ? { error: data.error } : {}),
        },
      }));
      if (data.reachable) {
        toast.success(
          ar
            ? `المنفذ المستهدف متاح (${data.latencyMs ?? 0}ms)`
            : `Target reachable (${data.latencyMs ?? 0}ms)`,
        );
      } else {
        toast.info(data.error ?? (ar ? "المنفذ المستهدف غير مستجيب حالياً" : "Target port unreachable"));
      }
    } finally {
      setProbingTunnelId(null);
    }
  };

  const mcpClientConfigJson = React.useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            myshell: {
              url: mcpEndpointUrl,
              headers: {
                Authorization: `Bearer ${revealedToken?.rawToken ?? "msh_tok_YOUR_TOKEN"}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpointUrl, revealedToken],
  );

  const tabItems: Array<{ id: SuiteTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "catalog", label: ar ? `الأدوات (${catalog?.totalParityTools ?? 71})` : `Tools (${catalog?.totalParityTools ?? 71})`, icon: ShieldAlert },
    { id: "oauth-client", label: ar ? "عميل OAuth2 المحلي" : "Local OAuth2 Client", icon: Plug },
    { id: "tokens", label: ar ? "رموز العميل و /mcp" : "Client Tokens & /mcp", icon: KeyRound },
    { id: "databases", label: ar ? "قواعد البيانات والسجل" : "Databases & History", icon: Database },
    { id: "monitoring", label: ar ? "المراقبة والفحوصات" : "Monitoring & Checks", icon: Activity },
    { id: "costs", label: ar ? "التكاليف والروابط" : "Costs & Links", icon: Globe },
    { id: "backups", label: ar ? "النسخ الاحتياطية" : "Backups", icon: Archive },
    { id: "sessions", label: ar ? "الجلسات والأنفاق" : "Sessions & Desktop", icon: Terminal },
  ];

  const allCatalogScopes = catalog?.scopes ?? [];

  return (
    <section className="mt-6 space-y-4">
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {ar ? "حزمة أدوات MCP الشاملة" : "MCP Tool Suite"}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {ar
                ? "بدائل MyShell الكاملة لـ 71 أداة مع رموز صلاحية محددة، قواعد بيانات للقراءة فقط مشفّرة، وبوابة مستوى الثقة."
                : "All 71 parity tools over MyShell's agent tunnel with scoped client tokens, Vault-backed read-only DB explorer, and trust-gated web approvals."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span><span className="font-mono tabular-nums">{catalog?.totalParityTools ?? 71}</span> {ar ? "أداة" : "tools"}</span>
              <span>·</span>
              <span><span className="font-mono tabular-nums">{catalog?.summary.byEffect.read ?? 39}</span> {ar ? "قراءة" : "read"}</span>
              <span>·</span>
              <span><span className="font-mono tabular-nums">{catalog?.summary.byEffect.change ?? 32}</span> {ar ? "تغيير محمي" : "approval-gated"}</span>
              <span>·</span>
              <span><span className="font-mono tabular-nums">{catalog?.scopes.length ?? 25}</span> {ar ? "صلاحيات" : "scopes"}</span>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5 border-t pt-3">
          {tabItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-transparent bg-muted/60 text-foreground hover:bg-muted"
                }`}
              >
                <Icon className="size-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === "oauth-client" && <LocalOAuthMcpClient devices={devices} />}

      {tab === "catalog" && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute top-2.5 start-3 size-4 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={ar ? "ابحث باسم الأداة أو الصلاحية..." : "Search tool name, equivalent, or scope..."}
                className="h-9 w-full rounded-md border bg-background ps-9 pe-3 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(["ALL", "A", "B", "C", "D"] as const).map((phase) => (
                <button
                  key={phase}
                  type="button"
                  onClick={() => setPhaseFilter(phase)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    phaseFilter === phase ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground"
                  }`}
                >
                  {phase === "ALL" ? (ar ? "الكل" : "All") : `${ar ? "مرحلة" : "Phase"} ${phase}`}
                </button>
              ))}
              <select
                value={effectFilter}
                onChange={(e) => setEffectFilter(e.target.value as "ALL" | "read" | "change")}
                className="h-7 rounded-md border bg-background px-2 text-xs"
              >
                <option value="ALL">{ar ? "كل التأثيرات" : "All effects"}</option>
                <option value="read">{ar ? "قراءة فقط" : "Read-only"}</option>
                <option value="change">{ar ? "تغيير (محمي)" : "Change (gated)"}</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 pe-3 text-start font-medium">{ar ? "أداة MyShell" : "MyShell Tool"}</th>
                  <th className="hidden lg:table-cell py-2 pe-3 text-start font-medium">{ar ? "البديل المكافئ" : "Termalin Ref"}</th>
                  <th className="py-2 pe-3 text-start font-medium whitespace-nowrap">{ar ? "المرحلة / المخاطر" : "Phase · Risk"}</th>
                  <th className="py-2 pe-3 text-start font-medium whitespace-nowrap">{ar ? "الصلاحية" : "Scope"}</th>
                  <th className="py-2 text-end font-medium">{ar ? "نسخ" : "Copy"}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredTools.map((tool) => (
                  <tr key={tool.myshellName} className="align-top hover:bg-muted/30">
                    <td className="py-2.5 pe-3 min-w-0">
                      <div className="font-mono font-medium text-foreground">
                        <bdi dir="ltr">{tool.myshellName}</bdi>
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        <bdi dir="ltr">{tool.description}</bdi>
                      </div>
                      <div className="mt-0.5 lg:hidden font-mono text-[10px] text-muted-foreground">
                        <bdi dir="ltr">ref: {tool.termalinName}</bdi>
                      </div>
                    </td>
                    <td className="hidden lg:table-cell py-2.5 pe-3 font-mono text-muted-foreground whitespace-nowrap">
                      <bdi dir="ltr">{tool.termalinName}</bdi>
                    </td>
                    <td className="py-2.5 pe-3 whitespace-nowrap text-muted-foreground">
                      <span className="font-mono tabular-nums">P{tool.phase}</span>
                      <span className="mx-1.5">·</span>
                      <span className={tool.effect === "change" ? "text-amber-600 dark:text-amber-400" : ""}>{tool.risk}</span>
                    </td>
                    <td className="py-2.5 pe-3 font-mono text-muted-foreground whitespace-nowrap">
                      <bdi dir="ltr">{tool.scope}</bdi>
                    </td>
                    <td className="py-2.5 text-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => void copyText(tool.myshellName, ar ? "تم نسخ اسم الأداة" : "Tool name copied")}
                        aria-label={`Copy ${tool.myshellName}`}
                      >
                        {copiedValue === tool.myshellName ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredTools.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {ar ? "لا توجد أدوات مطابقة للبحث." : "No tools match your filters."}
            </p>
          )}
        </div>
      )}

      {tab === "tokens" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border bg-card p-4 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">{ar ? "إصدار رمز عميل MCP" : "Issue Scoped MCP Token"}</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {ar
                  ? "أنشئ رمز Bearer محدد الصلاحيات لعميل Claude أو Cursor. يظهر الرمز السري مرة واحدة فقط عند الإنشاء."
                  : "Mint a scoped Bearer token for Claude Desktop, Cursor, or any Streamable HTTP MCP client. Raw token is shown only once."}
              </p>
            </div>

            {revealedToken && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                  <span>{ar ? `تم إنشاء الرمز (${revealedToken.name}) — انسخه الآن:` : `Token created (${revealedToken.name}) — copy now:`}</span>
                  <button
                    type="button"
                    onClick={() => setRevealedToken(null)}
                    className="rounded p-0.5 hover:bg-emerald-500/20"
                    aria-label="Dismiss revealed token"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 overflow-x-auto rounded border bg-background px-2.5 py-1.5 font-mono text-[11px]">
                    <bdi dir="ltr">{revealedToken.rawToken}</bdi>
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(revealedToken.rawToken, ar ? "تم نسخ الرمز" : "Token copied")}
                  >
                    <Copy className="size-3.5" />
                    {ar ? "نسخ" : "Copy"}
                  </Button>
                </div>
              </div>
            )}

            <form className="space-y-3" onSubmit={handleIssueToken}>
              <div>
                <label className="mb-1 block text-xs font-medium">{ar ? "اسم العميل" : "Client label"}</label>
                <input
                  required
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder={ar ? "مثال: Claude Desktop" : "e.g. Claude Desktop"}
                  maxLength={80}
                  className="h-9 w-full rounded-md border bg-background px-3 text-xs"
                />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium">
                    {ar ? "الصلاحيات الممنوحة" : "Granted scopes"} (<span className="font-mono tabular-nums">{selectedScopes.length}/{allCatalogScopes.length || 25}</span>)
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {tokenPresets.length > 0 ? (
                      tokenPresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            scopesTouchedRef.current = true;
                            setSelectedScopes(preset.scopes);
                            setTokenExpiryDays(preset.defaultExpiryDays === null ? "never" : String(preset.defaultExpiryDays));
                            setTokenRateLimit(String(preset.defaultRateLimitPerMin));
                          }}
                          title={ar ? preset.descriptionAr : preset.description}
                          className="rounded border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                        >
                          {ar ? preset.labelAr : preset.label}
                        </button>
                      ))
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            scopesTouchedRef.current = true;
                            setSelectedScopes(READ_ONLY_PRESET.filter((s) => allCatalogScopes.length === 0 || allCatalogScopes.includes(s)));
                          }}
                          className="rounded border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                        >
                          {ar ? "قراءة فقط" : "Read-only"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            scopesTouchedRef.current = true;
                            setSelectedScopes(STANDARD_PRESET.filter((s) => allCatalogScopes.length === 0 || allCatalogScopes.includes(s)));
                          }}
                          className="rounded border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                        >
                          {ar ? "قياسي + موافقات" : "Standard"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            scopesTouchedRef.current = true;
                            setSelectedScopes(allCatalogScopes.length ? [...allCatalogScopes] : STANDARD_PRESET);
                          }}
                          className="rounded border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                        >
                          {ar ? "الحزمة الكاملة (130)" : "Full 130-tool suite"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border bg-background p-2.5 sm:grid-cols-3">
                  {(allCatalogScopes.length ? allCatalogScopes : STANDARD_PRESET).map((scope) => {
                    const checked = selectedScopes.includes(scope);
                    return (
                      <label key={scope} className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-[11px] hover:bg-muted/50">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(scope)}
                          className="size-3.5 accent-primary"
                        />
                        <span className="truncate font-mono"><bdi dir="ltr">{scope}</bdi></span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">{ar ? "تاريخ الانتهاء" : "Expiry"}</label>
                  <select
                    value={tokenExpiryDays}
                    onChange={(e) => setTokenExpiryDays(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                  >
                    <option value="7">{ar ? "7 أيام" : "7 days"}</option>
                    <option value="30">{ar ? "30 يوماً" : "30 days"}</option>
                    <option value="90">{ar ? "90 يوماً" : "90 days"}</option>
                    <option value="365">{ar ? "سنة واحدة" : "1 year"}</option>
                    <option value="never">{ar ? "بدون انتهاء" : "Never"}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{ar ? "الحد الأقصى (طلب/دقيقة)" : "Rate limit (req/min)"}</label>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={tokenRateLimit}
                    onChange={(e) => setTokenRateLimit(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2.5 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{ar ? "مستوى الثقة" : "Client Trust Level"}</label>
                  <select
                    value={tokenTrustLevel}
                    onChange={(e) => setTokenTrustLevel(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                  >
                    <option value="default">{ar ? "افتراضي الجهاز/المساحة" : "Default (Device/Workspace)"}</option>
                    <option value="1">L1 · Strict</option>
                    <option value="2">L2 · Standard</option>
                    <option value="3">L3 · Guided</option>
                    <option value="4">L4 · Trusted</option>
                    <option value="5">L5 · Autonomous</option>
                  </select>
                </div>
              </div>

              <Button type="submit" size="sm" disabled={issuingToken}>
                <KeyRound className="size-3.5" />
                {ar ? "إصدار رمز عميل" : "Issue client token"}
              </Button>
            </form>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{ar ? "نقطة اتصال Streamable HTTP (/mcp)" : "Streamable HTTP Endpoint (/mcp)"}</h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText(mcpClientConfigJson, ar ? "تم نسخ إعداد JSON" : "Config JSON copied")}
                >
                  <Copy className="size-3.5" />
                  {ar ? "نسخ الإعداد" : "Copy JSON"}
                </Button>
              </div>
              <div className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs">
                <code className="flex-1 truncate font-mono"><bdi dir="ltr">{mcpEndpointUrl}</bdi></code>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => void copyText(mcpEndpointUrl, ar ? "تم نسخ الرابط" : "URL copied")}
                  aria-label="Copy MCP endpoint URL"
                >
                  <Copy className="size-3.5" />
                </Button>
              </div>
              <pre dir="ltr" className="overflow-x-auto rounded-md border bg-background p-2.5 font-mono text-[11px] leading-relaxed">
                {mcpClientConfigJson}
              </pre>
            </div>

            <div className="rounded-xl border bg-card p-4 space-y-2.5">
              <h3 className="text-sm font-semibold">{ar ? "الرموز الصادرة" : "Issued Tokens"}</h3>
              <ul className="divide-y">
                {tokens.map((tok) => (
                  <li key={tok.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium">{tok.name}</div>
                      <div className="mt-0.5 text-muted-foreground font-mono">
                        <bdi dir="ltr">{tok.prefix}…</bdi> · {tok.status} · <span className="tabular-nums">{tok.scopes.length}</span> {ar ? "صلاحيات" : "scopes"} · <span className="tabular-nums">{tok.rateLimitPerMin ?? 60}</span>/min
                        {tok.trustLevel ? ` · L${tok.trustLevel}` : ""}
                        {tok.expiresAt ? ` · ${ar ? "ينتهي" : "exp"} ${new Date(tok.expiresAt).toLocaleDateString()}` : ""}
                      </div>
                    </div>
                    {tok.status === "active" && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={ar ? `مستوى الثقة للرمز ${tok.name}` : `Trust level for ${tok.name}`}
                          disabled={updatingTokenTrustId === tok.id}
                          value={tok.trustLevel ? String(tok.trustLevel) : "default"}
                          onChange={(e) => void handleUpdateTokenTrustLevel(tok.id, e.target.value)}
                          className="h-8 rounded-md border bg-background px-2 text-xs"
                        >
                          <option value="default">{ar ? "ثقة: افتراضي" : "Trust: Default"}</option>
                          <option value="1">L1 · Strict</option>
                          <option value="2">L2 · Standard</option>
                          <option value="3">L3 · Guided</option>
                          <option value="4">L4 · Trusted</option>
                          <option value="5">L5 · Autonomous</option>
                        </select>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleRevokeToken(tok.id)}
                        >
                          {ar ? "إلغاء" : "Revoke"}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
                {tokens.length === 0 && (
                  <li className="py-4 text-xs text-muted-foreground">
                    {ar ? "لا توجد رموز عميل مصدرة بعد." : "No client tokens issued yet."}
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}

      {tab === "databases" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="rounded-xl border bg-card p-4 space-y-4 lg:col-span-4">
              <h3 className="text-sm font-semibold">{ar ? "قواعد البيانات (للقراءة فقط)" : "Read-Only Databases"}</h3>
              <ul className="divide-y">
                {dbConnections.map((conn) => {
                  const selected = selectedDbId === conn.id;
                  return (
                    <li key={conn.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedDbId(conn.id)}
                        className={`min-w-0 flex-1 text-start ${selected ? "font-semibold text-primary" : "text-foreground hover:underline"}`}
                      >
                        <div className="truncate">{conn.name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          <bdi dir="ltr">{conn.engine} · {conn.builtin ? "built-in" : conn.vaultSecretPath ?? "vault"}</bdi>
                        </div>
                      </button>
                      {!conn.builtin && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            void deleteItem(`/v1/mcp-suite/databases/${encodeURIComponent(conn.id)}`, ar ? "تم حذف اتصال قاعدة البيانات" : "Connection removed").then(() => {
                              if (selectedDbId === conn.id) setSelectedDbId("workspace-sqlite-ro");
                            });
                          }}
                          aria-label={`Remove ${conn.name}`}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>

              <form onSubmit={handleAddDatabase} className="space-y-2 border-t pt-3">
                <div className="text-xs font-medium">{ar ? "تسجيل قاعدة بيانات مشفّرة بالخزينة" : "Register Vault-Backed Database"}</div>
                <input
                  required
                  value={newDbName}
                  onChange={(e) => setNewDbName(e.target.value)}
                  placeholder={ar ? "اسم القاعدة (مثال: Analytics PG)" : "Label (e.g. Analytics PG)"}
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                />
                <select
                  value={newDbEngine}
                  onChange={(e) => setNewDbEngine(e.target.value as "sqlite" | "postgres" | "mysql")}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="postgres">PostgreSQL (read-only transaction)</option>
                  <option value="mysql">MySQL / MariaDB (read-only transaction)</option>
                  <option value="sqlite">SQLite file path (readonly mode)</option>
                </select>
                <input
                  required
                  type="password"
                  dir="ltr"
                  value={newDbDsn}
                  onChange={(e) => setNewDbDsn(e.target.value)}
                  placeholder={
                    newDbEngine === "sqlite"
                      ? "/path/to/readonly.sqlite"
                      : newDbEngine === "mysql"
                        ? "mysql://ro_user:pass@host:3306/db"
                        : "postgresql://ro_user:pass@host:5432/db"
                  }
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs font-mono"
                />
                <input
                  value={newDbNotes}
                  onChange={(e) => setNewDbNotes(e.target.value)}
                  placeholder={ar ? "ملاحظات (اختياري)" : "Notes (optional)"}
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                />
                <Button type="submit" size="sm" className="w-full">
                  <Plus className="size-3.5" />
                  {ar ? "حفظ في الخزينة" : "Save Encrypted Connection"}
                </Button>
              </form>
            </div>

            <div className="rounded-xl border bg-card p-4 space-y-3 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">
                    {ar ? "مستكشف المخطط والاستعلامات (للقراءة فقط)" : "Schema & Read-Only SQL Explorer"}
                  </h3>
                  <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    <bdi dir="ltr">{selectedDbId}</bdi> · <span className="tabular-nums">500</span> {ar ? "صف كحد أقصى" : "max rows"}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {dbSchemas.length > 1 && (
                    <select
                      aria-label={ar ? "اختيار المخطط" : "Select schema"}
                      value={activeDbSchema ?? ""}
                      onChange={(e) => void loadDbTables(selectedDbId, e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 font-mono text-xs"
                    >
                      {dbSchemas.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={dbTesting}
                    onClick={() => void handleTestDbConnection(selectedDbId)}
                  >
                    <Activity className="size-3.5" />
                    {ar ? (dbTesting ? "جارٍ الاختبار..." : "اختبار الاتصال") : dbTesting ? "Testing..." : "Test Connection"}
                  </Button>
                </div>
              </div>

              {dbTestStatus && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Check className="size-3.5 text-emerald-500" />
                    <span className="font-medium">
                      {ar ? "اتصال قراءة فقط جاهز" : "Read-only connection verified"}
                    </span>
                  </div>
                  <div dir="ltr" className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {dbTestStatus.engine} · {dbTestStatus.version.slice(0, 48)}
                    {dbTestStatus.database ? ` · ${dbTestStatus.database}` : ""} · {dbTestStatus.latencyMs}ms
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {dbTables.map((tbl) => (
                  <button
                    key={`${tbl.schema ?? ""}:${tbl.name}`}
                    type="button"
                    onClick={() => void handleSelectTable(tbl.name)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] ${
                      selectedTable === tbl.name
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-foreground hover:bg-muted"
                    }`}
                  >
                    <bdi dir="ltr">{tbl.name}</bdi>
                    {tbl.type === "view" && (
                      <span className="text-[10px] text-muted-foreground">view</span>
                    )}
                    {typeof tbl.estimatedRows === "number" && (
                      <span className="text-[10px] text-muted-foreground tabular-nums">
                        {tbl.estimatedRows}
                      </span>
                    )}
                  </button>
                ))}
                {dbTables.length === 0 && !dbError && (
                  <span className="text-xs text-muted-foreground">{ar ? "لا توجد جداول مرئية." : "No tables found."}</span>
                )}
              </div>

              {selectedTable && (
                <div className="rounded-md border bg-background p-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono font-semibold">
                        <bdi dir="ltr">{selectedTable}</bdi>
                      </code>
                      {typeof dbTableMeta?.estimatedRows === "number" && (
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          ~{dbTableMeta.estimatedRows} {ar ? "صف" : "rows"}
                        </span>
                      )}
                      {typeof dbTableMeta?.sizeBytes === "number" && (
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {(dbTableMeta.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={dbSchemaTab === "columns" ? "secondary" : "ghost"}
                        onClick={() => setDbSchemaTab("columns")}
                      >
                        <Layers className="size-3" />
                        {ar ? `الأعمدة (${dbColumns.length})` : `Columns (${dbColumns.length})`}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={dbSchemaTab === "indexes" ? "secondary" : "ghost"}
                        onClick={() => setDbSchemaTab("indexes")}
                      >
                        <KeyRound className="size-3" />
                        {ar ? `الفهارس (${dbIndexes.length})` : `Indexes (${dbIndexes.length})`}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={dbSchemaTab === "foreignKeys" ? "secondary" : "ghost"}
                        onClick={() => setDbSchemaTab("foreignKeys")}
                      >
                        {ar ? `المفاتيح الأجنبية (${dbForeignKeys.length})` : `Foreign Keys (${dbForeignKeys.length})`}
                      </Button>
                    </div>
                  </div>

                  {dbSchemaTab === "columns" && (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-start text-[11px]">
                        <thead>
                          <tr className="border-b text-muted-foreground">
                            <th className="py-1 pe-3 text-start font-medium">{ar ? "العمود" : "Column"}</th>
                            <th className="py-1 pe-3 text-start font-medium">{ar ? "النوع" : "Type"}</th>
                            <th className="py-1 pe-3 text-start font-medium">{ar ? "المفاتيح / Null" : "Constraints"}</th>
                            <th className="py-1 text-start font-medium">{ar ? "الافتراضي" : "Default"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y font-mono">
                          {dbColumns.map((c) => (
                            <tr key={c.name}>
                              <td className="py-1 pe-3 font-medium"><bdi dir="ltr">{c.name}</bdi></td>
                              <td className="py-1 pe-3 text-muted-foreground"><bdi dir="ltr">{c.type}</bdi></td>
                              <td className="py-1 pe-3">
                                <bdi dir="ltr">
                                  {c.primaryKey
                                    ? c.nullable
                                      ? "PK · NULL"
                                      : "PK · NOT NULL"
                                    : c.nullable
                                      ? "NULL"
                                      : "NOT NULL"}
                                </bdi>
                              </td>
                              <td className="py-1 text-muted-foreground"><bdi dir="ltr">{c.defaultValue ?? "—"}</bdi></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {dbSchemaTab === "indexes" && (
                    <div className="space-y-1">
                      {dbIndexes.length === 0 ? (
                        <div className="text-[11px] text-muted-foreground">
                          {ar ? "لا توجد فهارس مسجلة." : "No indexes found on this table."}
                        </div>
                      ) : (
                        <ul className="divide-y font-mono text-[11px]">
                          {dbIndexes.map((idx) => (
                            <li key={idx.name} className="flex flex-wrap items-center justify-between gap-2 py-1">
                              <span>
                                <bdi dir="ltr">
                                  {idx.name} ({idx.columns.join(", ")})
                                </bdi>
                              </span>
                              <span className="text-muted-foreground">
                                {idx.primary ? "PRIMARY" : idx.unique ? "UNIQUE" : "INDEX"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {dbSchemaTab === "foreignKeys" && (
                    <div className="space-y-1">
                      {dbForeignKeys.length === 0 ? (
                        <div className="text-[11px] text-muted-foreground">
                          {ar ? "لا توجد علاقات مفاتيح أجنبية." : "No foreign key references on this table."}
                        </div>
                      ) : (
                        <ul className="divide-y font-mono text-[11px]">
                          {dbForeignKeys.map((fk, idx) => (
                            <li key={`${fk.column}-${fk.referencedTable}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-1">
                              <span>
                                <bdi dir="ltr">
                                  {fk.column} → {fk.referencedTable}.{fk.referencedColumn}
                                </bdi>
                              </span>
                              <span className="text-muted-foreground">
                                <bdi dir="ltr">
                                  {fk.onDelete ? `ON DELETE ${fk.onDelete}` : "NO ACTION"}
                                </bdi>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              <form onSubmit={(e) => void handleRunQuery(e, false)} className="space-y-2">
                <textarea
                  dir="ltr"
                  rows={3}
                  value={dbSql}
                  onChange={(e) => setDbSql(e.target.value)}
                  className="w-full rounded-md border bg-background p-2.5 font-mono text-xs"
                  placeholder="SELECT * FROM devices LIMIT 20"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {ar
                      ? "يُسمح باستعلامات القراءة فقط (SELECT / WITH / EXPLAIN / SHOW / DESCRIBE) وتُحجب الأعمدة السرية تلقائياً."
                      : "Only read-only SELECT / WITH / EXPLAIN / SHOW / DESCRIBE allowed; sensitive credentials & auth columns are redacted."}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={dbRunning || !dbSql.trim()}
                      onClick={() => void handleRunQuery(undefined, true)}
                    >
                      {ar ? "خطة التنفيذ (EXPLAIN)" : "Explain Plan"}
                    </Button>
                    <Button type="submit" size="sm" disabled={dbRunning || !dbSql.trim()}>
                      <Play className="size-3.5" />
                      {ar ? "تنفيذ الاستعلام" : "Run Query"}
                    </Button>
                  </div>
                </div>
              </form>

              {dbError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
                  <bdi dir="ltr">{dbError}</bdi>
                </div>
              )}

              {dbRows && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <div>
                      {dbLastExplain ? (ar ? "خطة التنفيذ:" : "Explain plan:") : (ar ? "النتائج:" : "Rows returned:")}{" "}
                      <span className="font-mono tabular-nums">{dbRows.length}</span>
                      {dbTruncated ? (ar ? " (محدود بـ 500 صف)" : " (capped at 500)") : ""}
                      {dbDurationMs !== null && (
                        <span className="ms-2 font-mono tabular-nums">· {dbDurationMs}ms</span>
                      )}
                    </div>
                    {dbRows.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleExportResults("csv")}
                        >
                          <Download className="size-3" />
                          CSV
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleExportResults("json")}
                        >
                          <Download className="size-3" />
                          JSON
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className="max-h-72 overflow-auto rounded-md border">
                    {dbRows.length === 0 ? (
                      <div className="p-3 text-xs text-muted-foreground">{ar ? "لا توجد صفوف مطابقة." : "Query returned 0 rows."}</div>
                    ) : (
                      <table className="w-full border-collapse text-start text-xs">
                        <thead className="bg-muted/50">
                          <tr className="border-b text-muted-foreground">
                            {(dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {})).map((col) => (
                              <th key={col} className="px-2.5 py-1.5 text-start font-mono font-medium whitespace-nowrap">
                                <bdi dir="ltr">{col}</bdi>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {dbRows.map((row, idx) => (
                            <tr key={idx} className="hover:bg-muted/30">
                              {(dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {})).map((col) => (
                                <td key={col} className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                                  <bdi dir="ltr">
                                    {row[col] === null || row[col] === undefined
                                      ? "NULL"
                                      : typeof row[col] === "object"
                                        ? JSON.stringify(row[col])
                                        : String(row[col])}
                                  </bdi>
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="size-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold">{ar ? "سجل استدعاءات MCP (آخر 30 يوماً، منقّح)" : "30-Day Redacted MCP Invocation History"}</h3>
              </div>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {historyRows.length} {ar ? "سجل" : "entries"}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 pe-3 text-start font-medium">{ar ? "الوقت" : "Timestamp"}</th>
                    <th className="py-2 pe-3 text-start font-medium">{ar ? "الأداة / الإجراء" : "Tool / Action"}</th>
                    <th className="py-2 pe-3 text-start font-medium">{ar ? "الجهاز" : "Device"}</th>
                    <th className="py-2 pe-3 text-start font-medium">{ar ? "القرار" : "Decision"}</th>
                    <th className="py-2 text-start font-medium">{ar ? "السبب" : "Reason"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {historyRows.slice(0, 30).map((row) => (
                    <tr key={row.id} className="hover:bg-muted/30">
                      <td className="py-2 pe-3 font-mono whitespace-nowrap text-muted-foreground">
                        <bdi dir="ltr">{row.timestamp.slice(0, 19).replace("T", " ")}</bdi>
                      </td>
                      <td className="py-2 pe-3 font-mono">
                        <bdi dir="ltr">{row.action}</bdi>
                      </td>
                      <td className="py-2 pe-3 whitespace-nowrap">{row.deviceName}</td>
                      <td className="py-2 pe-3 whitespace-nowrap font-mono"><bdi dir="ltr">{row.decision}</bdi></td>
                      <td className="py-2 text-muted-foreground">{row.reason}</td>
                    </tr>
                  ))}
                  {historyRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-muted-foreground">
                        {ar ? "لا توجد أحداث خلال آخر 30 يوماً." : "No invocation events in the last 30 days."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "monitoring" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "التنبيهات وسجل القياس" : "Alerts & Metrics History"}</h3>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {historyCount} {ar ? "لقطة" : "samples"}
              </span>
            </div>
            {alerts.length === 0 ? (
              <p className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد تنبيهات نشطة حالياً." : "No monitoring alerts recorded."}
              </p>
            ) : (
              <ul className="divide-y">
                {alerts.map((alert) => (
                  <li key={alert.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium">{alert.title}</div>
                      <div className="mt-0.5 text-muted-foreground">
                        {alert.severity} · {alert.status}
                        {alert.deviceName ? ` · ${alert.deviceName}` : ""}
                      </div>
                    </div>
                    {alert.status === "open" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void postJson(`/v1/mcp-suite/alerts/${encodeURIComponent(alert.id)}/clear`, {}, ar ? "تم إغلاق التنبيه" : "Alert cleared")}
                      >
                        {ar ? "إغلاق" : "Clear"}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <h3 className="text-sm font-semibold">{ar ? "فحوصات التوافر (HTTP)" : "Uptime Checks"}</h3>
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void postJson(
                  "/v1/mcp-suite/checks",
                  { name: checkName, targetUrl: checkUrl },
                  ar ? "تم إضافة الفحص" : "Check added",
                ).then((ok) => {
                  if (ok) {
                    setCheckName("");
                    setCheckUrl("");
                  }
                });
              }}
            >
              <input required value={checkName} onChange={(e) => setCheckName(e.target.value)} placeholder={ar ? "اسم الفحص" : "Name"} className="h-9 min-w-0 rounded-md border bg-background px-2.5 text-xs" />
              <div className="flex gap-2">
                <input required type="url" dir="ltr" value={checkUrl} onChange={(e) => setCheckUrl(e.target.value)} placeholder="https://example.com" className="h-9 flex-1 min-w-0 rounded-md border bg-background px-2.5 text-xs font-mono" />
                <Button type="submit" size="sm" className="shrink-0"><Plus className="size-3.5" />{ar ? "إضافة" : "Add"}</Button>
              </div>
            </form>
            <ul className="divide-y">
              {checks.map((chk) => (
                <li key={chk.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium">{chk.name}</div>
                    <div className="mt-0.5 text-muted-foreground font-mono">
                      <bdi dir="ltr">{chk.targetUrl}</bdi> · {chk.lastStatus}
                      {chk.lastLatencyMs !== null ? ` · ${chk.lastLatencyMs}ms` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="outline" size="icon-sm" onClick={() => void postJson(`/v1/mcp-suite/checks/${encodeURIComponent(chk.id)}/run`, {}, ar ? "تم تنفيذ الفحص" : "Check executed")} aria-label="Run check">
                      <Play className="size-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => void deleteItem(`/v1/mcp-suite/checks/${encodeURIComponent(chk.id)}`, ar ? "تم حذف الفحص" : "Check deleted")} aria-label="Delete check">
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
              {checks.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">{ar ? "لا توجد فحوصات بعد." : "No uptime checks yet."}</li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <h3 className="text-sm font-semibold">{ar ? "قواعد التنبيه التلقائية" : "Alert Rules"}</h3>
            <form
              className="grid gap-2 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void postJson(
                  "/v1/mcp-suite/alert-rules",
                  {
                    name: ruleName,
                    metric: ruleMetric,
                    threshold: Number(ruleThreshold) || 85,
                    severity: ruleSeverity,
                    deviceId: ruleDeviceId || null,
                  },
                  ar ? "تم حفظ قاعدة التنبيه" : "Alert rule created",
                ).then((ok) => {
                  if (ok) setRuleName("");
                });
              }}
            >
              <input
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder={ar ? "اسم القاعدة (مثال: ضغط المعالج)" : "Rule name (e.g. High CPU)"}
                className="h-9 rounded-md border bg-background px-2.5 text-xs"
              />
              <select
                value={ruleDeviceId}
                onChange={(e) => setRuleDeviceId(e.target.value)}
                className="h-9 rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="">{ar ? "جميع الأجهزة" : "All devices"}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <select
                  value={ruleMetric}
                  onChange={(e) => setRuleMetric(e.target.value as "cpu" | "memory" | "disk")}
                  className="h-9 flex-1 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="cpu">CPU %</option>
                  <option value="memory">RAM %</option>
                  <option value="disk">Disk %</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={ruleThreshold}
                  onChange={(e) => setRuleThreshold(e.target.value)}
                  className="h-9 w-20 rounded-md border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="flex gap-2">
                <select
                  value={ruleSeverity}
                  onChange={(e) => setRuleSeverity(e.target.value as "info" | "warning" | "critical")}
                  className="h-9 flex-1 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="warning">{ar ? "تحذير" : "warning"}</option>
                  <option value="critical">{ar ? "حرج" : "critical"}</option>
                  <option value="info">{ar ? "معلومة" : "info"}</option>
                </select>
                <Button type="submit" size="sm" className="shrink-0"><Plus className="size-3.5" />{ar ? "إضافة" : "Add"}</Button>
              </div>
            </form>
            <ul className="divide-y">
              {alertRules.map((rule) => (
                <li key={rule.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium">{rule.name}</div>
                    <div className="mt-0.5 text-muted-foreground font-mono">
                      {rule.metric.toUpperCase()} ≥ <span className="tabular-nums">{rule.threshold}%</span> · {rule.severity}
                      {rule.deviceId ? ` · ${devices.find((d) => d.id === rule.deviceId)?.name ?? rule.deviceId}` : ` · ${ar ? "كل الأجهزة" : "all devices"}`}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void deleteItem(`/v1/mcp-suite/alert-rules/${encodeURIComponent(rule.id)}`, ar ? "تم حذف القاعدة" : "Rule deleted")}
                    aria-label="Delete rule"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </li>
              ))}
              {alertRules.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">{ar ? "لا توجد قواعد تنبيه بعد." : "No alert rules yet."}</li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <h3 className="text-sm font-semibold">{ar ? "فحص تحديثات النظام (OS Updates)" : "OS Update Scans"}</h3>
            <ul className="divide-y">
              {devices.map((device) => {
                const scan = updateScans.find((s) => s.deviceId === device.id);
                const busy = scanningDeviceId === device.id;
                return (
                  <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium">{device.name}</div>
                      <div className="mt-0.5 text-muted-foreground font-mono">
                        {scan
                          ? `${scan.manager} · ${scan.pendingCount} ${ar ? "تحديث" : "pending"} · ${scan.securityCount} ${ar ? "أمني" : "security"} · ${new Date(scan.scannedAt).toLocaleString()}`
                          : device.status === "online"
                            ? ar ? "لم يتم الفحص بعد" : "Not scanned yet"
                            : ar ? "الجهاز غير متصل" : "Device offline"}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={device.status !== "online" || busy}
                      onClick={() => {
                        setScanningDeviceId(device.id);
                        void postJson(
                          `/v1/mcp-suite/updates/${encodeURIComponent(device.id)}/scan`,
                          {},
                          ar ? `تم فحص تحديثات ${device.name}` : `Scanned updates for ${device.name}`,
                        ).finally(() => setScanningDeviceId(null));
                      }}
                    >
                      <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
                      {ar ? "فحص" : "Scan"}
                    </Button>
                  </li>
                );
              })}
              {devices.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">{ar ? "لا توجد أجهزة مسجلة." : "No registered devices."}</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {tab === "costs" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "تكاليف الخوادم الشهرية" : "Monthly Server Costs"}</h3>
              <div className="font-mono text-xs tabular-nums text-muted-foreground">
                {Object.entries(totalsByCurrency).map(([cur, total]) => (
                  <bdi key={cur} dir="ltr" className="ms-2">{total.toFixed(2)} {cur}/mo</bdi>
                ))}
              </div>
            </div>
            <form
              className="grid gap-2 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void postJson(
                  "/v1/mcp-suite/costs",
                  { label: costLabel, provider: costProvider, monthlyAmount: Number(costAmount), currency: costCurrency },
                  ar ? "تم حفظ التكلفة" : "Cost saved",
                ).then((ok) => {
                  if (ok) {
                    setCostLabel("");
                    setCostProvider("");
                    setCostAmount("");
                  }
                });
              }}
            >
              <input required value={costLabel} onChange={(e) => setCostLabel(e.target.value)} placeholder={ar ? "اسم الخادم أو الخطة" : "Server / plan"} className="h-9 rounded-md border bg-background px-2.5 text-xs" />
              <input value={costProvider} onChange={(e) => setCostProvider(e.target.value)} placeholder={ar ? "المزود" : "Provider"} className="h-9 rounded-md border bg-background px-2.5 text-xs" />
              <input required type="number" step="0.01" min="0" value={costAmount} onChange={(e) => setCostAmount(e.target.value)} placeholder="12.00" className="h-9 rounded-md border bg-background px-2.5 text-xs font-mono" />
              <div className="flex gap-2">
                <input value={costCurrency} onChange={(e) => setCostCurrency(e.target.value)} maxLength={6} className="h-9 w-20 rounded-md border bg-background px-2 text-xs font-mono uppercase" />
                <Button type="submit" size="sm" className="flex-1"><Plus className="size-3.5" />{ar ? "إضافة" : "Add"}</Button>
              </div>
            </form>
            <ul className="divide-y">
              {costs.map((cost) => (
                <li key={cost.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium">{cost.label}</div>
                    <div className="text-muted-foreground">{cost.provider || "—"} · {cost.billingCycle}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums"><bdi dir="ltr">{cost.monthlyAmount.toFixed(2)} {cost.currency}</bdi></span>
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => void deleteItem(`/v1/mcp-suite/costs/${encodeURIComponent(cost.id)}`, ar ? "تم حذف التكلفة" : "Cost deleted")} aria-label="Delete cost">
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
              {costs.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">{ar ? "لم يتم تسجيل تكاليف بعد." : "No server costs tracked yet."}</li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <h3 className="text-sm font-semibold">{ar ? "خزانة الروابط الداخلية" : "Internal Web Links"}</h3>
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void postJson(
                  "/v1/mcp-suite/web-links",
                  { name: linkName, url: linkUrl },
                  ar ? "تم حفظ الرابط" : "Link saved",
                ).then((ok) => {
                  if (ok) {
                    setLinkName("");
                    setLinkUrl("");
                  }
                });
              }}
            >
              <input required value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder={ar ? "اسم الموقع" : "Site name"} className="h-9 min-w-0 rounded-md border bg-background px-2.5 text-xs" />
              <div className="flex gap-2">
                <input required type="url" dir="ltr" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://internal.example" className="h-9 flex-1 min-w-0 rounded-md border bg-background px-2.5 text-xs font-mono" />
                <Button type="submit" size="sm" className="shrink-0"><Plus className="size-3.5" />{ar ? "حفظ" : "Save"}</Button>
              </div>
            </form>
            <ul className="divide-y">
              {links.map((link) => (
                <li key={link.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <a href={link.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
                      <span>{link.name}</span>
                      <ExternalLink className="size-3 text-muted-foreground" />
                    </a>
                    <div className="truncate font-mono text-muted-foreground"><bdi dir="ltr">{link.url}</bdi></div>
                  </div>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => void deleteItem(`/v1/mcp-suite/web-links/${encodeURIComponent(link.id)}`, ar ? "تم حذف الرابط" : "Link deleted")} aria-label="Delete link">
                    <Trash2 className="size-3.5" />
                  </Button>
                </li>
              ))}
              {links.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">{ar ? "لا توجد روابط محفوظة بعد." : "No internal web links saved yet."}</li>
              )}
            </ul>
          </div>
        </div>
      )}

      {tab === "backups" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">
                {ar ? "النسخ الاحتياطي الآلي لقواعد البيانات" : "Automated Database & Filesystem Backups"}
              </h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {ar
                  ? "تبدأ المهام متوقفة بانتظار التأكيد؛ يتم التشفير بـ AES-256-GCM وتنظيف الأرشيفات الأقدم تلقائياً."
                  : "Jobs pause until confirmed; archives are AES-256-GCM encrypted on the agent and pruned by retention count."}
              </p>
            </div>
            <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => void handleCreateBackupJob(e)}>
              <div className="space-y-1">
                <label htmlFor="bkp-device" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "الجهاز المتصل" : "Device"}
                </label>
                <select
                  id="bkp-device"
                  value={backupDeviceId}
                  onChange={(e) => setBackupDeviceId(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="bkp-engine" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "المحرك" : "Engine"}
                </label>
                <select
                  id="bkp-engine"
                  value={backupEngine}
                  onChange={(e) =>
                    setBackupEngine(e.target.value as "filesystem" | "sqlite" | "postgres" | "mysql")
                  }
                  className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                >
                  <option value="sqlite">SQLite (.backup / Vault DB)</option>
                  <option value="postgres">PostgreSQL (Vault DSN)</option>
                  <option value="mysql">MySQL (Vault DSN)</option>
                  <option value="filesystem">{ar ? "مجلد ملفات (مقيّد)" : "Filesystem (Confined path)"}</option>
                </select>
              </div>

              {backupEngine !== "filesystem" ? (
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor="bkp-conn" className="block text-[11px] font-medium text-muted-foreground">
                    {ar ? "اتصال قاعدة البيانات (الخزينة)" : "Registered Database Connection"}
                  </label>
                  <select
                    id="bkp-conn"
                    value={backupConnectionId}
                    onChange={(e) => setBackupConnectionId(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    {matchingDbConnections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.engine})
                      </option>
                    ))}
                    {matchingDbConnections.length === 0 && (
                      <option value="">
                        {ar
                          ? "لا توجد اتصالات مسجلة لهذا المحرك (أضف واحداً في تبويب قواعد البيانات)"
                          : "No connections for this engine — register one in Databases tab"}
                      </option>
                    )}
                  </select>
                </div>
              ) : (
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor="bkp-path" className="block text-[11px] font-medium text-muted-foreground">
                    {ar ? "المسار المسموح على الجهاز" : "Confined target path"}
                  </label>
                  <input
                    id="bkp-path"
                    required
                    dir="ltr"
                    value={backupPath}
                    onChange={(e) => setBackupPath(e.target.value)}
                    placeholder="/app/data"
                    className="h-9 w-full rounded-md border bg-background px-2.5 text-xs font-mono"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="bkp-name" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "اسم المهمة" : "Job name"}
                </label>
                <input
                  id="bkp-name"
                  required
                  value={backupName}
                  onChange={(e) => setBackupName(e.target.value)}
                  placeholder={ar ? "نسخ يومي للقاعدة" : "Nightly DB Snapshot"}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="space-y-1">
                  <label htmlFor="bkp-preset" className="block text-[11px] font-medium text-muted-foreground">
                    {ar ? "الجدول" : "Cadence"}
                  </label>
                  <select
                    id="bkp-preset"
                    value={backupSchedulePreset}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBackupSchedulePreset(val);
                      if (val !== "custom") setBackupSchedule(val);
                    }}
                    className="h-9 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="0 * * * *">{ar ? "كل ساعة" : "Hourly"}</option>
                    <option value="0 */6 * * *">{ar ? "كل 6 ساعات" : "Every 6h"}</option>
                    <option value="0 3 * * *">{ar ? "يومياً 03:00 UTC" : "Daily 03:00"}</option>
                    <option value="0 3 * * 0">{ar ? "أسبوعياً" : "Weekly"}</option>
                    <option value="custom">{ar ? "مخصص" : "Custom Cron"}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="bkp-retention" className="block text-[11px] font-medium text-muted-foreground">
                    {ar ? "الاحتفاظ" : "Retain"}
                  </label>
                  <input
                    id="bkp-retention"
                    type="number"
                    min={1}
                    max={90}
                    value={backupRetention}
                    onChange={(e) => setBackupRetention(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-2 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              {backupSchedulePreset === "custom" && (
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor="bkp-cron" className="block text-[11px] font-medium text-muted-foreground">
                    {ar ? "تعبير Cron (UTC)" : "Cron expression (UTC)"}
                  </label>
                  <input
                    id="bkp-cron"
                    dir="ltr"
                    value={backupSchedule}
                    onChange={(e) => setBackupSchedule(e.target.value)}
                    placeholder="0 3 * * *"
                    className="h-9 w-full rounded-md border bg-background px-2.5 text-xs font-mono"
                  />
                </div>
              )}

              <div className="flex gap-2 pt-1 sm:col-span-2">
                <Button
                  type="submit"
                  size="sm"
                  className="flex-1"
                  disabled={!backupDeviceId || (backupEngine !== "filesystem" && !backupConnectionId)}
                >
                  {ar ? "إنشاء مسودة مهمة" : "Draft scheduled job"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    !backupDeviceId ||
                    creatingBackupNow ||
                    (backupEngine !== "filesystem" && !backupConnectionId)
                  }
                  onClick={() => void handleCreateBackupNow()}
                >
                  <HardDrive className="size-3.5" />
                  {creatingBackupNow
                    ? ar
                      ? "جارٍ النسخ..."
                      : "Backing up..."
                    : ar
                      ? "نسخ فوري الآن"
                      : "Backup now"}
                </Button>
              </div>
            </form>

            <ul className="divide-y border-t pt-2">
              {backupJobs.map((job) => (
                <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{job.name}</span>
                      <span className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px]">
                        <bdi dir="ltr">{job.engine || "filesystem"}</bdi>
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          job.status === "active"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                      {job.deviceName} · <bdi dir="ltr">{job.targetPath}</bdi> ·{" "}
                      <bdi dir="ltr">{job.scheduleExpression}</bdi> · keep {job.retentionCount}
                    </div>
                    {job.nextRunAt && job.status === "active" && (
                      <div className="mt-0.5 text-[10px] text-muted-foreground font-mono">
                        {ar ? "التشغيل القادم:" : "Next run:"}{" "}
                        <bdi dir="ltr">{job.nextRunAt.slice(0, 16).replace("T", " ")} UTC</bdi>
                      </div>
                    )}
                    {job.lastError && (
                      <div className="mt-0.5 text-[10px] text-destructive font-mono">
                        <bdi dir="ltr">{job.lastError}</bdi>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {job.status === "awaiting_confirmation" && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          void postJson(
                            `/v1/mcp-suite/backups/jobs/${encodeURIComponent(job.id)}/confirm`,
                            {},
                            ar ? "تم تأكيد المهمة وتفعيل الجدولة" : "Backup job confirmed and activated",
                          )
                        }
                      >
                        {ar ? "تأكيد" : "Confirm"}
                      </Button>
                    )}
                    {job.status === "active" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={backupBusyId === job.id}
                        onClick={() => void handleRunBackupJobNow(job.id)}
                      >
                        <Play className="size-3" />
                        {backupBusyId === job.id
                          ? ar
                            ? "جارٍ..."
                            : "Running..."
                          : ar
                            ? "تشغيل الآن"
                            : "Run now"}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
              {backupJobs.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">
                  {ar ? "لا توجد مهام نسخ احتياطي." : "No backup jobs configured."}
                </li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "الأرشيفات المشفرة (AES-256-GCM)" : "Encrypted Archives (AES-256-GCM)"}</h3>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {backupArchives.length}
              </span>
            </div>
            <ul className="divide-y">
              {backupArchives.map((arc) => (
                <li key={arc.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium break-all">
                        <bdi dir="ltr">{arc.archiveName}</bdi>
                      </span>
                      <span className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px]">
                        <bdi dir="ltr">{arc.engine || "filesystem"}</bdi>
                      </span>
                      {arc.verifiedAt && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          <Check className="size-2.5" />
                          {ar ? "موثّق" : "Verified"}
                        </span>
                      )}
                    </div>
                    <div className="text-muted-foreground font-mono text-[11px]">
                      {arc.deviceName} · <bdi dir="ltr">{arc.targetPath}</bdi> ·{" "}
                      <span className="tabular-nums">{formatArchiveSize(arc.sizeBytes)}</span> · {arc.status}
                    </div>
                    {arc.checksumSha256 && (
                      <div className="font-mono text-[10px] text-muted-foreground">
                        SHA-256: <bdi dir="ltr">{arc.checksumSha256.slice(0, 16)}…</bdi>
                      </div>
                    )}
                    {arc.errorMessage && (
                      <div className="font-mono text-[10px] text-destructive">
                        <bdi dir="ltr">{arc.errorMessage}</bdi>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {arc.status === "completed" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={backupBusyId === arc.id}
                        onClick={() => void handleVerifyArchive(arc.id)}
                        aria-label={`Verify ${arc.archiveName}`}
                      >
                        <ShieldCheck className="size-3.5" />
                        {backupBusyId === arc.id
                          ? ar
                            ? "جارٍ..."
                            : "Verifying..."
                          : ar
                            ? "تحقق"
                            : "Verify"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() =>
                        void deleteItem(
                          `/v1/mcp-suite/backups/archives/${encodeURIComponent(arc.id)}`,
                          ar ? "تم حذف الأرشيف" : "Archive deleted",
                        )
                      }
                      aria-label={`Delete ${arc.archiveName}`}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
              {backupArchives.length === 0 && (
                <li className="py-4 text-xs text-muted-foreground">
                  {ar ? "لا توجد أرشيفات بعد." : "No backup archives yet."}
                </li>
              )}
            </ul>
          </div>
        </div>
      )}

      {tab === "sessions" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "الجلسات النشطة" : "Sessions"}</h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!sessionDeviceId}
                onClick={() => void postJson("/v1/mcp-suite/sessions", { deviceId: sessionDeviceId, kind: "persistent" }, ar ? "تم فتح الجلسة" : "Session opened")}
              >
                <Plus className="size-3.5" />
                {ar ? "فتح" : "Open"}
              </Button>
            </div>
            <ul className="divide-y">
              {sessions.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{s.label}</div>
                    <div className="text-muted-foreground">{s.kind} · {s.status}</div>
                  </div>
                  {s.status === "open" && (
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => void postJson(`/v1/mcp-suite/sessions/${encodeURIComponent(s.id)}/close`, {}, ar ? "تم إغلاق الجلسة" : "Session closed")} aria-label={`Close session ${s.label}`}>
                      <X className="size-3.5" />
                    </Button>
                  )}
                </li>
              ))}
              {sessions.length === 0 && <li className="py-3 text-xs text-muted-foreground">{ar ? "لا توجد جلسات." : "No sessions."}</li>}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">{ar ? "الأنفاق المؤقتة الآمنة (Loopback)" : "Ephemeral Loopback Tunnels"}</h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {ar
                  ? "ربط 127.0.0.1 فقط مع إغلاق تلقائي عند انتهاء المهلة."
                  : "127.0.0.1 loopback-only forwarding with automatic TTL expiry (0 = auto local port)."}
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="tun-device" className="block text-[10px] font-medium text-muted-foreground">
                {ar ? "الجهاز المستهدف" : "Target device"}
              </label>
              <select
                id="tun-device"
                value={sessionDeviceId}
                onChange={(e) => setSessionDeviceId(e.target.value)}
                className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label htmlFor="tun-local" className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {ar ? "المنفذ المحلي" : "Local (0=auto)"}
                </label>
                <input
                  id="tun-local"
                  type="number"
                  min={0}
                  max={65535}
                  dir="ltr"
                  value={tunnelLocalPort}
                  onChange={(e) => setTunnelLocalPort(e.target.value)}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tun-remote" className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {ar ? "منفذ الجهاز" : "Remote Port"}
                </label>
                <input
                  id="tun-remote"
                  type="number"
                  min={1024}
                  max={65535}
                  dir="ltr"
                  value={tunnelRemotePort}
                  onChange={(e) => setTunnelRemotePort(e.target.value)}
                  className="h-8 w-full rounded-md border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="tun-ttl" className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {ar ? "المدة (TTL)" : "TTL"}
                </label>
                <select
                  id="tun-ttl"
                  value={tunnelTtlMinutes}
                  onChange={(e) => setTunnelTtlMinutes(e.target.value)}
                  className="h-8 w-full rounded-md border bg-background px-1.5 text-xs"
                >
                  <option value="5">5m</option>
                  <option value="15">15m</option>
                  <option value="60">60m</option>
                  <option value="240">240m</option>
                </select>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              disabled={!sessionDeviceId}
              onClick={() => void handleOpenTunnel()}
            >
              <Plus className="size-3.5" />
              {ar ? "فتح نفق محلي مؤقت" : "Open Ephemeral Loopback Tunnel"}
            </Button>
            <ul className="divide-y">
              {tunnels.map((t) => {
                const probe = tunnelProbeResults[t.id];
                return (
                  <li key={t.id} className="space-y-1 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 font-mono">
                        <bdi dir="ltr">127.0.0.1:{t.localPort} → {t.remotePort}</bdi>
                        <div className="text-[11px] font-sans text-muted-foreground">
                          {t.deviceName} · <span className="font-medium">{t.status}</span>
                          {t.status === "active" && (
                            <span className="ms-1.5 inline-flex items-center gap-0.5 font-mono">
                              <Clock className="size-2.5" />
                              {formatTunnelTtlRemaining(t.expiresAt)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {t.status === "active" && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={probingTunnelId === t.id}
                              onClick={() => void handleProbeTunnel(t.id)}
                              aria-label={`Probe tunnel ${t.localPort}`}
                            >
                              {probingTunnelId === t.id ? "…" : ar ? "فحص" : "Probe"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() =>
                                void postJson(
                                  `/v1/mcp-suite/tunnels/${encodeURIComponent(t.id)}/close`,
                                  {},
                                  ar ? "تم إغلاق النفق" : "Tunnel closed",
                                )
                              }
                              aria-label={`Close tunnel ${t.localPort}`}
                            >
                              <X className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
                      <span>{t.activeConnections} conn</span>
                      <span>·</span>
                      <span>{formatArchiveSize(t.bytesForwarded)} forwarded</span>
                      {probe && (
                        <>
                          <span>·</span>
                          <span className={probe.reachable ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}>
                            {probe.reachable ? `target up (${probe.latencyMs ?? 0}ms)` : probe.error ?? "target unreachable"}
                          </span>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
              {tunnels.length === 0 && <li className="py-3 text-xs text-muted-foreground">{ar ? "لا توجد أنفاق." : "No tunnels."}</li>}
            </ul>
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "سطح المكتب عن بُعد" : "Remote Desktop"}</h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!sessionDeviceId}
                onClick={() =>
                  void postJson(
                    "/v1/mcp-suite/desktop",
                    { deviceId: sessionDeviceId, ...(desktopUrl.trim() ? { url: desktopUrl.trim() } : {}) },
                    ar ? "تم فتح جلسة سطح المكتب" : "Desktop session opened",
                  ).then((ok) => {
                    if (ok) setDesktopUrl("");
                  })
                }
              >
                <Monitor className="size-3.5" />
                {ar ? "فتح" : "Open"}
              </Button>
            </div>
            <input
              type="url"
              dir="ltr"
              value={desktopUrl}
              onChange={(e) => setDesktopUrl(e.target.value)}
              placeholder={ar ? "رابط واجهة الويب للالتقاط الحي (اختياري)" : "Target URL for live capture (optional)"}
              className="h-8 w-full rounded-md border bg-background px-2.5 font-mono text-xs"
            />
            <ul className="divide-y">
              {desktops.map((d) => (
                <li key={d.id} className="space-y-1.5 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{d.label}</div>
                      {d.url && (
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          <bdi dir="ltr">{d.url}</bdi>
                        </div>
                      )}
                      <div className="text-muted-foreground font-mono"><bdi dir="ltr">{d.width}×{d.height}</bdi> · {d.status}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      {d.status !== "closed" && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            disabled={capturingDesktopId === d.id}
                            onClick={() => void handleCaptureDesktop(d)}
                            aria-label="Capture screenshot"
                          >
                            <Camera className="size-3.5" />
                          </Button>
                          <Button type="button" variant="ghost" size="icon-sm" onClick={() => void postJson(`/v1/mcp-suite/desktop/${encodeURIComponent(d.id)}/close`, {}, ar ? "تم إغلاق الجلسة" : "Desktop session closed")} aria-label="Close desktop session">
                            <X className="size-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {d.lastScreenshotBase64 && (
                    <img
                      src={`data:image/png;base64,${d.lastScreenshotBase64}`}
                      alt={d.label}
                      className="w-full rounded border object-cover"
                    />
                  )}
                </li>
              ))}
              {desktops.length === 0 && <li className="py-3 text-xs text-muted-foreground">{ar ? "لا توجد جلسات سطح مكتب." : "No desktop sessions."}</li>}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
