"use client";

import * as React from "react";
import {
  Activity,
  Ban,
  Check,
  ChevronRight,
  Radar,
  RefreshCw,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type {
  DeviceTaskRunRecord,
  DiscoveredAssetKind,
  DiscoveredAssetRecord,
  DiscoveredAssetStatus,
} from "@myshell/contracts";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,

  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type DeviceLite = {
  id: string;
  name: string;
  status: string;
};

type DiscoverySummary = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  mcpHttp: number;
  mcpStdio: number;
  skills: number;
  clis: number;
};

const EMPTY_SUMMARY: DiscoverySummary = {
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
  mcpHttp: 0,
  mcpStdio: 0,
  skills: 0,
  clis: 0,
};

function statusLabel(status: DiscoveredAssetStatus, ar: boolean) {
  if (status === "pending") return ar ? "قيد المراجعة" : "Pending review";
  if (status === "approved") return ar ? "معتمد" : "Approved";
  if (status === "rejected") return ar ? "مرفوض" : "Rejected";
  return ar ? "معطّل" : "Disabled";
}

function statusDotClass(status: DiscoveredAssetStatus) {
  if (status === "approved") return "bg-emerald-500";
  if (status === "pending") return "bg-amber-500";
  if (status === "rejected") return "bg-rose-500";
  return "bg-muted-foreground/50";
}

function kindLabel(kind: DiscoveredAssetKind, ar: boolean) {
  if (kind === "mcp_http") return "MCP HTTP";
  if (kind === "mcp_stdio") return "MCP stdio";
  if (kind === "skill") return ar ? "مهارة SKILL.md" : "Skill";
  return ar ? "أداة CLI" : "CLI";
}

function taskStatusClass(status: DeviceTaskRunRecord["status"]) {
  if (status === "ok") return "text-emerald-600 dark:text-emerald-400";
  if (status === "warn") return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

function errorMessage(data: unknown, fallback: string) {
  return data && typeof data === "object" && "error" in data && typeof data.error === "string"
    ? data.error
    : fallback;
}

export function DiscoveredAssetsPanel({
  onGatewayChanged,
}: {
  onGatewayChanged?: (() => Promise<void> | void) | undefined;
}) {
  const { locale } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";

  const [tab, setTab] = React.useState<"assets" | "health">("assets");
  const [assets, setAssets] = React.useState<DiscoveredAssetRecord[]>([]);
  const [summary, setSummary] = React.useState<DiscoverySummary>(EMPTY_SUMMARY);
  const [taskRuns, setTaskRuns] = React.useState<DeviceTaskRunRecord[]>([]);
  const [devices, setDevices] = React.useState<DeviceLite[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | DiscoveredAssetStatus>("all");
  const [kindFilter, setKindFilter] = React.useState<"all" | DiscoveredAssetKind>("all");
  const [query, setQuery] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [scanning, setScanning] = React.useState(false);
  const [busyAssetId, setBusyAssetId] = React.useState<string | null>(null);
  const [inspectedAssetId, setInspectedAssetId] = React.useState<string | null>(null);
  const [inspectedRun, setInspectedRun] = React.useState<DeviceTaskRunRecord | null>(null);

  const inspectedAsset = React.useMemo(
    () => assets.find((a) => a.id === inspectedAssetId) ?? null,
    [assets, inspectedAssetId],
  );

  const loadAll = React.useCallback(async () => {
    try {
      const [assetsRes, runsRes, devicesRes] = await Promise.all([
        authFetch("/v1/discovery/assets", { cache: "no-store" }),
        authFetch("/v1/discovery/task-runs?limit=50", { cache: "no-store" }),
        authFetch("/v1/devices", { cache: "no-store" }),
      ]);
      const assetsJson = (await assetsRes.json()) as {
        assets?: DiscoveredAssetRecord[];
        summary?: DiscoverySummary;
        error?: string;
      };
      if (!assetsRes.ok) throw new Error(errorMessage(assetsJson, "discovery-load-failed"));
      setAssets(Array.isArray(assetsJson.assets) ? assetsJson.assets : []);
      setSummary(assetsJson.summary ?? EMPTY_SUMMARY);

      if (runsRes.ok) {
        const runsJson = (await runsRes.json()) as { taskRuns?: DeviceTaskRunRecord[] };
        setTaskRuns(Array.isArray(runsJson.taskRuns) ? runsJson.taskRuns : []);
      }

      if (devicesRes.ok) {
        const devicesJson = (await devicesRes.json()) as { devices?: DeviceLite[] };
        const list = Array.isArray(devicesJson.devices) ? devicesJson.devices : [];
        setDevices(list);
        setSelectedDeviceId((current) =>
          current || list.find((d) => d.status === "online")?.id || list[0]?.id || "",
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "discovery-load-failed");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleScan = async () => {
    if (!selectedDeviceId) {
      toast.error(ar ? "اختر جهازاً متصلاً أولاً" : "Select a paired device first");
      return;
    }
    setScanning(true);
    try {
      const res = await authFetch(
        `/v1/discovery/devices/${encodeURIComponent(selectedDeviceId)}/scan`,
        { method: "POST", body: "{}" },
      );
      const data = (await res.json()) as {
        created?: number;
        updated?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(errorMessage(data, "device-scan-failed"));
      toast.success(
        ar
          ? `اكتمل الفحص: ${data.created ?? 0} جديد، ${data.updated ?? 0} محدّث`
          : `Scan complete: ${data.created ?? 0} new, ${data.updated ?? 0} updated`,
      );
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "device-scan-failed");
    } finally {
      setScanning(false);
    }
  };

  const handleReview = async (asset: DiscoveredAssetRecord, nextStatus: "approved" | "rejected" | "disabled") => {
    setBusyAssetId(asset.id);
    try {
      const res = await authFetch(`/v1/discovery/assets/${encodeURIComponent(asset.id)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, registerInGateway: nextStatus === "approved" }),
      });
      const data = (await res.json()) as { asset?: DiscoveredAssetRecord; error?: string };
      if (!res.ok) throw new Error(errorMessage(data, "asset-review-failed"));
      toast.success(
        nextStatus === "approved"
          ? ar
            ? "تمت الموافقة على العنصر"
            : asset.kind === "mcp_http" || (asset.kind === "mcp_stdio" && user?.isAdmin)
              ? "Approved and synced to gateway registry"
              : "Asset approved"
          : nextStatus === "rejected"
            ? ar
              ? "تم رفض العنصر"
              : "Asset rejected"
            : ar
              ? "تم تعطيل العنصر"
              : "Asset disabled",
      );
      await loadAll();
      if (nextStatus === "approved") onGatewayChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "asset-review-failed");
    } finally {
      setBusyAssetId(null);
    }
  };

  const deviceNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) map.set(d.id, d.name);
    return map;
  }, [devices]);

  const filteredAssets = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sourceLabel.toLowerCase().includes(q) ||
        item.sourcePath.toLowerCase().includes(q) ||
        (item.endpointUrl ?? "").toLowerCase().includes(q) ||
        (item.command ?? "").toLowerCase().includes(q)
      );
    });
  }, [assets, kindFilter, query, statusFilter]);

  return (
    <section className="rounded-lg border border-border bg-card">
      <div className="flex flex-col gap-4 border-b border-border px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radar className="size-4 text-primary" aria-hidden="true" />
            <h3 className="text-base font-semibold tracking-tight">
              {ar ? "الاكتشاف المحلي وفحوصات الأجهزة" : "Local discovery & scheduled health checks"}
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "يتم اكتشاف خوادم MCP والمهارات وأدوات CLI بشكل سلبي بدون قيم أسرار، وتبقى بانتظار موافقتك قبل التفعيل."
              : "Discovered MCP servers, SKILL.md modules, and CLIs arrive redacted and stay pending until you approve them."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {devices.length > 0 && (
            <select
              aria-label={ar ? "اختر الجهاز للفحص" : "Device to scan"}
              value={selectedDeviceId}
              onChange={(event) => setSelectedDeviceId(event.target.value)}
              className="h-9 rounded-md border border-border bg-background px-3 text-xs text-foreground"
            >
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name} ({device.status})
                </option>
              ))}
            </select>
          )}
          <Button
            size="sm"
            variant="outline"
            className="whitespace-nowrap"
            disabled={scanning || !selectedDeviceId}
            onClick={() => void handleScan()}
          >
            <Radar className="me-1.5 size-3.5" aria-hidden="true" />
            {scanning ? (ar ? "جارٍ الفحص..." : "Scanning...") : ar ? "فحص الآن" : "Scan now"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => void loadAll()}
            aria-label={ar ? "تحديث البيانات" : "Refresh discovery"}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Summary strip + view switcher */}
      <div className="flex flex-col gap-3 border-b border-border bg-muted/25 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>
            <strong className="font-semibold text-foreground">{summary.pending}</strong>{" "}
            {ar ? "بانتظار الموافقة" : "pending"}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="font-semibold text-foreground">{summary.approved}</strong>{" "}
            {ar ? "معتمد" : "approved"}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {summary.mcpHttp + summary.mcpStdio} MCP · {summary.skills}{" "}
            {ar ? "مهارات" : "skills"} · {summary.clis} CLI
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {taskRuns.length} {ar ? "تشغيل فحص" : "health runs"}
          </span>
        </div>

        <div className="inline-flex items-center gap-1 self-start rounded-md bg-muted p-1 sm:self-auto">
          <button
            type="button"
            onClick={() => setTab("assets")}
            className={`min-h-[34px] rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === "assets"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? "العناصر المكتشفة" : "Discovered assets"}
          </button>
          <button
            type="button"
            onClick={() => setTab("health")}
            className={`min-h-[34px] rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === "health"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {ar ? "الفحوصات المجدولة" : "Health checks"}
          </button>
        </div>
      </div>

      {tab === "assets" ? (
        <div>
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
            <div className="relative min-w-[180px] flex-1 max-w-xs">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={ar ? "ابحث بالاسم أو المسار..." : "Search name or path..."}
                className="h-9 w-full rounded-md border border-border bg-background ps-9 pe-3 text-xs"
              />
            </div>

            <select
              aria-label={ar ? "تصفية حسب الحالة" : "Filter by status"}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as "all" | DiscoveredAssetStatus)}
              className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
            >
              <option value="all">{ar ? "كل الحالات" : "All statuses"}</option>
              <option value="pending">{ar ? "قيد المراجعة" : "Pending"}</option>
              <option value="approved">{ar ? "معتمد" : "Approved"}</option>
              <option value="rejected">{ar ? "مرفوض" : "Rejected"}</option>
              <option value="disabled">{ar ? "معطّل" : "Disabled"}</option>
            </select>

            <select
              aria-label={ar ? "تصفية حسب النوع" : "Filter by kind"}
              value={kindFilter}
              onChange={(event) => setKindFilter(event.target.value as "all" | DiscoveredAssetKind)}
              className="h-9 rounded-md border border-border bg-background px-2.5 text-xs"
            >
              <option value="all">{ar ? "كل الأنواع" : "All kinds"}</option>
              <option value="mcp_http">MCP HTTP</option>
              <option value="mcp_stdio">MCP stdio</option>
              <option value="skill">{ar ? "مهارات SKILL.md" : "Skills"}</option>
              <option value="cli">{ar ? "أدوات CLI" : "CLI tools"}</option>
            </select>
          </div>

          {loading ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              {ar ? "جارٍ التحميل..." : "Loading discovered assets..."}
            </p>
          ) : filteredAssets.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-foreground">
                {assets.length === 0
                  ? ar
                    ? "لا توجد عناصر مكتشفة بعد."
                    : "No discovered assets yet."
                  : ar
                    ? "لا توجد عناصر تطابق عوامل التصفية."
                    : "No assets match the current filters."}
              </p>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "اضغط «فحص الآن» لجلب خوادم MCP والمهارات وأدوات CLI من وكيل Go المتصل."
                  : "Click Scan now or wait for agent-go's scheduled discovery sync."}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {filteredAssets.map((asset) => {
                const detail =
                  asset.endpointUrl ||
                  (asset.command
                    ? `${asset.command}${asset.args?.length ? ` ${asset.args.join(" ")}` : ""}`
                    : asset.sourcePath);
                const keyNames = [...(asset.envKeyNames ?? []), ...(asset.headerNames ?? [])];
                return (
                  <li
                    key={asset.id}
                    onClick={() => setInspectedAssetId(asset.id)}
                    className="flex cursor-pointer flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between hover:bg-muted/20 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                          <span
                            className={`inline-block size-1.5 rounded-full ${statusDotClass(asset.status)}`}
                            aria-hidden="true"
                          />
                          {asset.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {kindLabel(asset.kind, ar)} · {statusLabel(asset.status, ar)}
                        </span>
                        {asset.version && (
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            v{asset.version}
                          </span>
                        )}
                      </div>

                      <p className="break-all font-mono text-xs text-muted-foreground" dir="ltr">
                        {detail}
                      </p>

                      <p className="text-[11px] text-muted-foreground">
                        {deviceNameById.get(asset.deviceId) ?? asset.deviceId} · {asset.sourceLabel}
                        {keyNames.length > 0 && (
                          <>
                            {" "}
                            · {ar ? "أسماء المفاتيح فقط" : "Redacted keys"}:{" "}
                            <span className="font-mono" dir="ltr">
                              {keyNames.join(", ")}
                            </span>
                          </>
                        )}
                        {asset.linkedServerId && <> · {ar ? "مسجّل في البوابة" : "Registered in gateway"}</>}
                      </p>

                      {asset.kind === "mcp_stdio" && !user?.isAdmin && asset.status === "pending" && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400">
                          {ar
                            ? "تشغيل خوادم stdio في البوابة يتطلب صلاحية مسؤول."
                            : "Gateway promotion for stdio servers requires an administrator."}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex shrink-0 flex-wrap items-center gap-1.5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {asset.status !== "approved" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyAssetId === asset.id}
                          onClick={() => void handleReview(asset, "approved")}
                        >
                          <Check className="me-1 size-3.5" aria-hidden="true" />
                          {ar ? "موافقة" : "Approve"}
                        </Button>
                      )}
                      {asset.status === "pending" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyAssetId === asset.id}
                          onClick={() => void handleReview(asset, "rejected")}
                        >
                          <X className="me-1 size-3.5" aria-hidden="true" />
                          {ar ? "رفض" : "Reject"}
                        </Button>
                      )}
                      {asset.status === "approved" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyAssetId === asset.id}
                          onClick={() => void handleReview(asset, "disabled")}
                        >
                          <Ban className="me-1 size-3.5" aria-hidden="true" />
                          {ar ? "تعطيل" : "Disable"}
                        </Button>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={ar ? "عرض التفاصيل" : "Inspect asset"}
                        onClick={() => setInspectedAssetId(asset.id)}
                      >
                        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : taskRuns.length === 0 ? (
        <div className="px-5 py-10 text-center space-y-1.5">
          <p className="text-sm font-medium text-foreground">
            {ar ? "لا توجد نتائج فحوصات مجدولة بعد." : "No scheduled health runs synced yet."}
          </p>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "بعد الاقتران ينشئ agent-go قاعدة بيانات SQLite محلية ويفحص الأدوات وإعدادات MCP والمساحة وصحة الوكيل تلقائياً."
              : "After pairing, agent-go automatically schedules toolchain, MCP config, disk, and agent health checks into its embedded SQLite store."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/20 text-muted-foreground">
                <th className="px-5 py-2.5 text-start font-medium">{ar ? "الفحص" : "Check"}</th>
                <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجهاز" : "Device"}</th>
                <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                <th className="px-4 py-2.5 text-start font-medium">{ar ? "الملخص" : "Summary"}</th>
                <th className="px-4 py-2.5 text-end font-medium">{ar ? "المدة" : "Duration"}</th>
                <th className="px-5 py-2.5 text-end font-medium">{ar ? "الوقت" : "Completed"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {taskRuns.map((run) => (
                <tr
                  key={run.id}
                  onClick={() => setInspectedRun(run)}
                  className="cursor-pointer hover:bg-muted/20 transition-colors"
                >
                  <td className="px-5 py-2.5 font-medium text-foreground whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      {run.kind === "toolchain" ? (
                        <Wrench className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      ) : run.kind === "mcp_configs" ? (
                        <Terminal className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      )}
                      {run.scheduleName}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground whitespace-nowrap">
                    {deviceNameById.get(run.deviceId) ?? run.deviceId}
                  </td>
                  <td className={`px-4 py-2.5 font-medium uppercase whitespace-nowrap ${taskStatusClass(run.status)}`}>
                    {run.status}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground max-w-md truncate">{run.summary}</td>
                  <td className="px-4 py-2.5 text-end font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {run.durationMs} ms
                  </td>
                  <td className="px-5 py-2.5 text-end font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {new Date(run.finishedAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Discovered Asset Detail Sheet */}
      <Sheet open={Boolean(inspectedAsset)} onOpenChange={(open) => !open && setInspectedAssetId(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
          {inspectedAsset && (
            <>
              <SheetHeader className="border-b border-border pb-4 pe-10">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <span
                    className={`inline-block size-2 rounded-full ${statusDotClass(inspectedAsset.status)}`}
                    aria-hidden="true"
                  />
                  <span>{inspectedAsset.name}</span>
                </SheetTitle>
                <SheetDescription>
                  {kindLabel(inspectedAsset.kind, ar)} · {statusLabel(inspectedAsset.status, ar)}
                  {inspectedAsset.version ? ` · v${inspectedAsset.version}` : ""}
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-4 p-4 text-xs">
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">{ar ? "الجهاز" : "Device"}</dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {deviceNameById.get(inspectedAsset.deviceId) ?? inspectedAsset.deviceId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{ar ? "مصدر الاكتشاف" : "Source"}</dt>
                    <dd className="mt-0.5 font-medium text-foreground">{inspectedAsset.sourceLabel}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">{ar ? "المسار المصدري" : "Source path"}</dt>
                    <dd className="mt-0.5 break-all rounded bg-muted/50 px-2.5 py-1.5 font-mono" dir="ltr">
                      {inspectedAsset.sourcePath}
                    </dd>
                  </div>
                  {inspectedAsset.endpointUrl && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">{ar ? "نقطة النهاية" : "Endpoint URL"}</dt>
                      <dd className="mt-0.5 break-all rounded bg-muted/50 px-2.5 py-1.5 font-mono" dir="ltr">
                        {inspectedAsset.endpointUrl}
                      </dd>
                    </div>
                  )}
                  {inspectedAsset.command && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">{ar ? "أمر التشغيل" : "Command"}</dt>
                      <dd className="mt-0.5 break-all rounded bg-muted/50 px-2.5 py-1.5 font-mono" dir="ltr">
                        {inspectedAsset.command}
                        {inspectedAsset.args?.length ? ` ${inspectedAsset.args.join(" ")}` : ""}
                      </dd>
                    </div>
                  )}
                  {(inspectedAsset.envKeyNames?.length || inspectedAsset.headerNames?.length) ? (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">
                        {ar ? "أسماء المفاتيح والترويسات (القيم مخفية محلياً)" : "Redacted env / header keys (secret values never uploaded)"}
                      </dt>
                      <dd className="mt-0.5 font-mono text-foreground" dir="ltr">
                        {[...(inspectedAsset.envKeyNames ?? []), ...(inspectedAsset.headerNames ?? [])].join(", ")}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-muted-foreground">{ar ? "آخر رصد" : "Last seen"}</dt>
                    <dd className="mt-0.5 font-mono tabular-nums">
                      {new Date(inspectedAsset.lastSeenAt).toLocaleString()}
                    </dd>
                  </div>
                  {inspectedAsset.linkedServerId && (
                    <div>
                      <dt className="text-muted-foreground">{ar ? "معرّف البوابة المرتبط" : "Linked gateway server"}</dt>
                      <dd className="mt-0.5 font-mono">{inspectedAsset.linkedServerId}</dd>
                    </div>
                  )}
                </dl>
              </div>

              <SheetFooter className="border-t border-border sm:flex-row sm:justify-end">
                {inspectedAsset.status !== "approved" && (
                  <Button
                    size="sm"
                    disabled={busyAssetId === inspectedAsset.id}
                    onClick={() => void handleReview(inspectedAsset, "approved")}
                  >
                    <Check className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "موافقة وتفعيل" : "Approve"}
                  </Button>
                )}
                {inspectedAsset.status === "pending" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAssetId === inspectedAsset.id}
                    onClick={() => void handleReview(inspectedAsset, "rejected")}
                  >
                    <X className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "رفض" : "Reject"}
                  </Button>
                )}
                {inspectedAsset.status === "approved" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAssetId === inspectedAsset.id}
                    onClick={() => void handleReview(inspectedAsset, "disabled")}
                  >
                    <Ban className="me-1.5 size-3.5" aria-hidden="true" />
                    {ar ? "تعطيل" : "Disable"}
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Scheduled Task Run Detail Sheet */}
      <Sheet open={Boolean(inspectedRun)} onOpenChange={(open) => !open && setInspectedRun(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto">
          {inspectedRun && (
            <>
              <SheetHeader className="border-b border-border pb-4 pe-10">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <span>{inspectedRun.scheduleName}</span>
                </SheetTitle>
                <SheetDescription>
                  {deviceNameById.get(inspectedRun.deviceId) ?? inspectedRun.deviceId} ·{" "}
                  <span className={`font-semibold uppercase ${taskStatusClass(inspectedRun.status)}`}>
                    {inspectedRun.status}
                  </span>{" "}
                  · {inspectedRun.durationMs} ms
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-4 p-4 text-xs">
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                  <p className="font-medium text-foreground">{inspectedRun.summary}</p>
                  <p className="text-[11px] font-mono text-muted-foreground tabular-nums">
                    {new Date(inspectedRun.startedAt).toLocaleString()} →{" "}
                    {new Date(inspectedRun.finishedAt).toLocaleString()}
                  </p>
                </div>

                <div className="space-y-2">
                  <h4 className="font-semibold text-foreground">
                    {ar ? "تفاصيل الفحص" : "Check findings"}
                  </h4>
                  {(inspectedRun.findings ?? []).length === 0 ? (
                    <p className="text-muted-foreground">
                      {ar ? "لا توجد نتائج فرعية مسجلة." : "No individual finding rows recorded for this run."}
                    </p>
                  ) : (
                    <div className="divide-y divide-border rounded-lg border border-border">
                      {(inspectedRun.findings ?? []).map((f, index) => (
                        <div key={`${f.label}-${index}`} className="flex items-start justify-between gap-3 px-3 py-2.5">
                          <div className="min-w-0">
                            <p className="font-mono font-medium text-foreground">{f.label}</p>
                            {f.detail && <p className="mt-0.5 break-all text-muted-foreground">{f.detail}</p>}
                          </div>
                          <span className={`shrink-0 font-semibold uppercase ${taskStatusClass(f.status)}`}>
                            {f.status}
                          </span>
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
