"use client";

import * as React from "react";
import type { DeviceRecord, McpClientTokenRecord } from "@myshell/contracts";
import {
  Activity,
  Archive,
  Database,
  Globe,
  KeyRound,
  Plug,
  RefreshCw,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LocalOAuthMcpClient } from "./local-oauth-mcp-client";
import { BackupsTab } from "./mcp-suite/backups-tab";
import { CatalogTab } from "./mcp-suite/catalog-tab";
import { CostsTab } from "./mcp-suite/costs-tab";
import { DatabasesTab } from "./mcp-suite/databases-tab";
import { MonitoringTab } from "./mcp-suite/monitoring-tab";
import { SessionsTab } from "./mcp-suite/sessions-tab";
import { TokensTab } from "./mcp-suite/tokens-tab";
import type {
  AlertRow,
  AlertRuleRow,
  BackupArchiveRow,
  BackupJobRow,
  CatalogResponse,
  CheckRow,
  CostRow,
  DatabaseConnectionRow,
  DesktopRow,
  HistoryRow,
  SessionRow,
  SuiteTab,
  TokenPreset,
  TunnelRow,
  UpdateScanRow,
  WebLinkRow,
} from "./mcp-suite/types";

interface McpToolSuiteSectionProps {
  devices: DeviceRecord[];
}

export function McpToolSuiteSection({ devices }: McpToolSuiteSectionProps) {
  const { locale, dir } = useLocale();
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
  const [copiedValue, setCopiedValue] = React.useState<string | null>(null);
  const [tokens, setTokens] = React.useState<McpClientTokenRecord[]>([]);
  const [tokenPresets, setTokenPresets] = React.useState<TokenPreset[]>([]);
  const [dbConnections, setDbConnections] = React.useState<DatabaseConnectionRow[]>([]);
  const [selectedDbId, setSelectedDbId] = React.useState("workspace-sqlite-ro");
  const [historyRows, setHistoryRows] = React.useState<HistoryRow[]>([]);
  const [alerts, setAlerts] = React.useState<AlertRow[]>([]);
  const [checks, setChecks] = React.useState<CheckRow[]>([]);
  const [alertRules, setAlertRules] = React.useState<AlertRuleRow[]>([]);
  const [updateScans, setUpdateScans] = React.useState<UpdateScanRow[]>([]);
  const [historyCount, setHistoryCount] = React.useState(0);
  const [costs, setCosts] = React.useState<CostRow[]>([]);
  const [totalsByCurrency, setTotalsByCurrency] = React.useState<Record<string, number>>({});
  const [links, setLinks] = React.useState<WebLinkRow[]>([]);
  const [backupJobs, setBackupJobs] = React.useState<BackupJobRow[]>([]);
  const [backupArchives, setBackupArchives] = React.useState<BackupArchiveRow[]>([]);
  const [sessions, setSessions] = React.useState<SessionRow[]>([]);
  const [tunnels, setTunnels] = React.useState<TunnelRow[]>([]);
  const [desktops, setDesktops] = React.useState<DesktopRow[]>([]);
  const [mcpEndpointUrl, setMcpEndpointUrl] = React.useState("http://127.0.0.1:3000/mcp");

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      setMcpEndpointUrl(`${window.location.origin}/mcp`);
    }
  }, []);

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
      if (catRes.ok) setCatalog((await catRes.json()) as CatalogResponse);
      if (tokRes.ok) setTokens(((await tokRes.json()) as { tokens?: McpClientTokenRecord[] }).tokens ?? []);
      if (presetRes.ok) setTokenPresets(((await presetRes.json()) as { presets?: TokenPreset[] }).presets ?? []);
      if (dbRes.ok) setDbConnections(((await dbRes.json()) as { connections?: DatabaseConnectionRow[] }).connections ?? []);
      if (histRes.ok) setHistoryRows(((await histRes.json()) as { history?: HistoryRow[] }).history ?? []);
      if (monRes.ok) {
        const d = (await monRes.json()) as { alerts?: AlertRow[]; checks?: CheckRow[]; history?: unknown[] };
        setAlerts(d.alerts ?? []);
        setChecks(d.checks ?? []);
        setHistoryCount(d.history?.length ?? 0);
      }
      if (ruleRes.ok) setAlertRules(((await ruleRes.json()) as { rules?: AlertRuleRow[] }).rules ?? []);
      if (updRes.ok) setUpdateScans(((await updRes.json()) as { scans?: UpdateScanRow[] }).scans ?? []);
      if (costRes.ok) {
        const d = (await costRes.json()) as { costs?: CostRow[]; totalsByCurrency?: Record<string, number> };
        setCosts(d.costs ?? []);
        setTotalsByCurrency(d.totalsByCurrency ?? {});
      }
      if (linkRes.ok) setLinks(((await linkRes.json()) as { links?: WebLinkRow[] }).links ?? []);
      if (bkpRes.ok) {
        const d = (await bkpRes.json()) as { jobs?: BackupJobRow[]; archives?: BackupArchiveRow[] };
        setBackupJobs(d.jobs ?? []);
        setBackupArchives(d.archives ?? []);
      }
      if (sesRes.ok) setSessions(((await sesRes.json()) as { sessions?: SessionRow[] }).sessions ?? []);
      if (tunRes.ok) setTunnels(((await tunRes.json()) as { tunnels?: TunnelRow[] }).tunnels ?? []);
      if (dskRes.ok) setDesktops(((await dskRes.json()) as { sessions?: DesktopRow[] }).sessions ?? []);
    } catch {
      toast.error(ar ? "تعذر تحميل حزمة أدوات MCP" : "Could not load MCP tool suite");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const allCatalogScopes = catalog?.scopes ?? [];

  return (
    <section className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {ar ? "حزمة أدوات MCP الشاملة" : "MCP Tool Suite"}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {ar
                ? "بدائل MyShell الكاملة لـ 71 أداة مع رموز صلاحية محددة، قواعد بيانات للقراءة فقط مشفّرة، وبوابة مستوى الثقة."
                : "All parity tools over MyShell's agent tunnel with scoped client tokens, Vault-backed read-only DB explorer, and trust-gated web approvals."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>
                <span className="font-mono tabular-nums">{catalog?.totalParityTools ?? 71}</span>{" "}
                {ar ? "أداة" : "tools"}
              </span>
              <span>·</span>
              <span>
                <span className="font-mono tabular-nums">{catalog?.summary.byEffect.read ?? 39}</span>{" "}
                {ar ? "قراءة" : "read"}
              </span>
              <span>·</span>
              <span>
                <span className="font-mono tabular-nums">{catalog?.summary.byEffect.change ?? 32}</span>{" "}
                {ar ? "تغيير محمي" : "approval-gated"}
              </span>
              <span>·</span>
              <span>
                <span className="font-mono tabular-nums">{catalog?.scopes.length ?? 25}</span>{" "}
                {ar ? "صلاحيات" : "scopes"}
              </span>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            disabled={loading}
            onClick={() => void loadAll()}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {ar ? "تحديث" : "Refresh"}
          </Button>
        </div>

        <Tabs dir={dir} value={tab} onValueChange={(v) => setTab(v as SuiteTab)} className="mt-4">
          <div className="overflow-x-auto border-t border-border pt-2">
            <TabsList variant="line" className="h-10 w-max">
              <TabsTrigger value="catalog" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <ShieldAlert className="size-3.5" />
                {ar ? `الأدوات (${catalog?.totalParityTools ?? 71})` : `Tools (${catalog?.totalParityTools ?? 71})`}
              </TabsTrigger>
              <TabsTrigger value="oauth-client" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Plug className="size-3.5" />
                {ar ? "عميل OAuth2" : "Local OAuth2 Client"}
              </TabsTrigger>
              <TabsTrigger value="tokens" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <KeyRound className="size-3.5" />
                {ar ? "رموز العميل و /mcp" : "Client Tokens & /mcp"}
              </TabsTrigger>
              <TabsTrigger value="databases" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Database className="size-3.5" />
                {ar ? "قواعد البيانات والسجل" : "Databases & History"}
              </TabsTrigger>
              <TabsTrigger value="monitoring" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Activity className="size-3.5" />
                {ar ? "المراقبة والفحوصات" : "Monitoring & Checks"}
              </TabsTrigger>
              <TabsTrigger value="costs" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Globe className="size-3.5" />
                {ar ? "التكاليف والروابط" : "Costs & Links"}
              </TabsTrigger>
              <TabsTrigger value="backups" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Archive className="size-3.5" />
                {ar ? "النسخ الاحتياطية" : "Backups"}
              </TabsTrigger>
              <TabsTrigger value="sessions" className="min-h-[36px] text-xs whitespace-nowrap shrink-0">
                <Terminal className="size-3.5" />
                {ar ? "الجلسات والأنفاق" : "Sessions & Desktop"}
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="catalog" className="mt-4">
            <CatalogTab
              ar={ar}
              catalog={catalog}
              copiedValue={copiedValue}
              onCopy={copyText}
            />
          </TabsContent>

          <TabsContent value="oauth-client" className="mt-4">
            <LocalOAuthMcpClient devices={devices} />
          </TabsContent>

          <TabsContent value="tokens" className="mt-4">
            <TokensTab
              ar={ar}
              tokens={tokens}
              tokenPresets={tokenPresets}
              allCatalogScopes={allCatalogScopes}
              mcpEndpointUrl={mcpEndpointUrl}
              onCopy={copyText}
              onPostJson={postJson}
              onReload={loadAll}
            />
          </TabsContent>

          <TabsContent value="databases" className="mt-4">
            <DatabasesTab
              ar={ar}
              dbConnections={dbConnections}
              selectedDbId={selectedDbId}
              onSelectDbId={setSelectedDbId}
              historyRows={historyRows}
              onDeleteItem={deleteItem}
              onReload={loadAll}
            />
          </TabsContent>

          <TabsContent value="monitoring" className="mt-4">
            <MonitoringTab
              ar={ar}
              devices={devices}
              alerts={alerts}
              checks={checks}
              alertRules={alertRules}
              updateScans={updateScans}
              historyCount={historyCount}
              onPostJson={postJson}
              onDeleteItem={deleteItem}
            />
          </TabsContent>

          <TabsContent value="costs" className="mt-4">
            <CostsTab
              ar={ar}
              costs={costs}
              totalsByCurrency={totalsByCurrency}
              links={links}
              onPostJson={postJson}
              onDeleteItem={deleteItem}
            />
          </TabsContent>

          <TabsContent value="backups" className="mt-4">
            <BackupsTab
              ar={ar}
              devices={devices}
              dbConnections={dbConnections}
              backupJobs={backupJobs}
              backupArchives={backupArchives}
              onPostJson={postJson}
              onDeleteItem={deleteItem}
              onReload={loadAll}
            />
          </TabsContent>

          <TabsContent value="sessions" className="mt-4">
            <SessionsTab
              ar={ar}
              devices={devices}
              sessions={sessions}
              tunnels={tunnels}
              desktops={desktops}
              onPostJson={postJson}
              onReload={loadAll}
            />
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
