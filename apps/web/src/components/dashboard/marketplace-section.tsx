"use client";

import * as React from "react";
import type {
  DeviceRecord,
  MarketplaceDeviceSkillBatchResult,
  SkillsCatalogDetail,
  SkillsCatalogItem,
} from "@myshell/contracts";
import {
  ArrowUpRight,
  Boxes,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  FolderGit2,
  Laptop,
  Loader2,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Store,
  Terminal,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";

interface MarketplaceSectionProps {
  devices: DeviceRecord[];
  onDevicesChanged?: () => void;
  onNavigateToMcpConnections?: () => void;
}

interface FleetSkillEntry {
  name: string;
  description?: string;
  source?: string;
  installedDevices: Array<{
    deviceId: string;
    deviceName: string;
    installMethod?: string;
    hasScripts: boolean;
    updateAvailable?: boolean;
  }>;
  totalInstalls: number;
}

interface CuratedMcpServerPreview {
  id: string;
  name: string;
  vendor: string;
  category: string;
  description: string;
  transport: string;
  isOfficial: boolean;
  packageOrImage: string;
  docUrl: string;
  recommendedEnv: string[];
  capabilities: string[];
  status: "available-manual" | "roadmap-phase-2";
}

function formatResultOutput(output: unknown): string | null {
  if (typeof output === "string") return output.trim() || null;
  if (output && typeof output === "object") {
    const record = output as Record<string, unknown>;
    if (typeof record["message"] === "string" && record["message"].trim()) {
      return record["message"].trim();
    }
    if (typeof record["methodUsed"] === "string") {
      return `method: ${record["methodUsed"]}`;
    }
    if (typeof record["raw"] === "string" && record["raw"].trim()) {
      return record["raw"].trim();
    }
  }
  return null;
}

function formatBytes(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function MarketplaceSection({
  devices,
  onDevicesChanged,
  onNavigateToMcpConnections,
}: MarketplaceSectionProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";

  // Top-level tab: skills vs mcp-servers
  const [mainTab, setMainTab] = React.useState<"skills" | "mcp-servers">("skills");

  // AI Skills sub-view: catalog vs fleet
  const [skillsSubTab, setSkillsSubTab] = React.useState<"catalog" | "fleet">("catalog");

  // Search & Catalog state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [sortBy, setSortBy] = React.useState<"installs" | "name">("installs");
  const [catalogItems, setCatalogItems] = React.useState<SkillsCatalogItem[]>([]);
  const [catalogSource, setCatalogSource] = React.useState<"live" | "cache" | "fallback" | null>(null);
  const [catalogLoading, setCatalogLoading] = React.useState(true);
  const [catalogPage, setCatalogPage] = React.useState(0);
  const [totalCatalogCount, setTotalCatalogCount] = React.useState(0);

  // Skill Detail Sheet
  const [detailSkill, setDetailSkill] = React.useState<SkillsCatalogItem | null>(null);
  const [detailData, setDetailData] = React.useState<SkillsCatalogDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailTab, setDetailTab] = React.useState<"instructions" | "security" | "files">("instructions");
  const [copiedInstruction, setCopiedInstruction] = React.useState(false);

  // Batch Deployment Modal
  const [deploySkill, setDeploySkill] = React.useState<SkillsCatalogItem | null>(null);
  const [selectedDeviceIds, setSelectedDeviceIds] = React.useState<string[]>([]);
  const [deployUseCli, setDeployUseCli] = React.useState(true);
  const [deployOverwrite, setDeployOverwrite] = React.useState(true);
  const [deploying, setDeploying] = React.useState(false);
  const [deployResults, setDeployResults] = React.useState<MarketplaceDeviceSkillBatchResult | null>(null);

  // Fleet Skills State
  const [fleetSkills, setFleetSkills] = React.useState<FleetSkillEntry[]>([]);
  const [fleetLoading, setFleetLoading] = React.useState(false);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [updatingAll, setUpdatingAll] = React.useState(false);
  const [actionInProgress, setActionInProgress] = React.useState<string | null>(null);

  // Official MCP Servers state
  const [mcpServers, setMcpServers] = React.useState<CuratedMcpServerPreview[]>([]);
  const [mcpLoading, setMcpLoading] = React.useState(false);
  const [mcpSearch, setMcpSearch] = React.useState("");
  const [mcpCategory, setMcpCategory] = React.useState<string>("all");

  const onlineDevices = React.useMemo(
    () => devices.filter((d) => d.liveTunnelConnected && d.status !== "revoked"),
    [devices],
  );

  // Fetch catalog from backend API
  const fetchCatalog = React.useCallback(
    async (q: string, page = 0, sort: "installs" | "name" = "installs") => {
      setCatalogLoading(true);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        if (page > 0) params.set("page", String(page));
        params.set("sortBy", sort);
        const res = await authFetch(`/v1/marketplace/skills?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Failed to fetch skills catalog");
        const data = (await res.json()) as {
          items?: SkillsCatalogItem[];
          skills?: SkillsCatalogItem[];
          total?: number;
          source?: "live" | "cache" | "fallback";
        };
        const items = Array.isArray(data.items)
          ? data.items
          : Array.isArray(data.skills)
            ? data.skills
            : [];
        setCatalogItems(items);
        setTotalCatalogCount(typeof data.total === "number" ? data.total : items.length);
        setCatalogSource(data.source ?? null);
        setCatalogPage(page);
      } catch {
        toast.error(ar ? "تعذر جلب مهارات الذكاء الاصطناعي من المتجر" : "Unable to load skills catalog");
      } finally {
        setCatalogLoading(false);
      }
    },
    [ar],
  );

  // Debounced search & sort
  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchCatalog(searchQuery, 0, sortBy);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, sortBy, fetchCatalog]);

  // Fetch Fleet cross-device matrix
  const fetchFleetSkills = React.useCallback(
    async (refresh = false) => {
      setFleetLoading(true);
      try {
        const suffix = refresh ? "?refresh=1" : "";
        const res = await authFetch(`/v1/marketplace/skills/fleet${suffix}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load fleet skills");
        const data = (await res.json()) as {
          skills?: FleetSkillEntry[];
        };
        setFleetSkills(Array.isArray(data.skills) ? data.skills : []);
      } catch {
        toast.error(ar ? "تعذر قراءة مهارات أسطول الأجهزة" : "Unable to load fleet skills");
      } finally {
        setFleetLoading(false);
      }
    },
    [ar],
  );

  React.useEffect(() => {
    if (skillsSubTab === "fleet") {
      void fetchFleetSkills(false);
    }
  }, [skillsSubTab, fetchFleetSkills]);

  // Fetch Official MCP Servers preview from backend
  const fetchMcpPreview = React.useCallback(async () => {
    setMcpLoading(true);
    try {
      const res = await authFetch("/v1/marketplace/mcp-servers/preview", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to fetch MCP preview");
      const data = (await res.json()) as { servers?: CuratedMcpServerPreview[] };
      setMcpServers(Array.isArray(data.servers) ? data.servers : []);
    } catch {
      toast.error(ar ? "تعذر جلب قائمة خوادم MCP الرسمية" : "Unable to load official MCP servers");
    } finally {
      setMcpLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    if (mainTab === "mcp-servers" && mcpServers.length === 0) {
      void fetchMcpPreview();
    }
  }, [mainTab, mcpServers.length, fetchMcpPreview]);

  // Open Skill Detail Drawer
  const handleOpenDetail = async (item: SkillsCatalogItem) => {
    setDetailSkill(item);
    setDetailData(null);
    setDetailLoading(true);
    setDetailTab("instructions");
    try {
      const res = await authFetch(
        `/v1/marketplace/skills/detail?source=${encodeURIComponent(item.source)}&skillId=${encodeURIComponent(item.skillId)}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("Failed to fetch detail");
      const data = (await res.json()) as SkillsCatalogDetail;
      setDetailData(data);
    } catch {
      toast.error(ar ? "تعذر جلب تفاصيل المهارة" : "Unable to load skill details");
    } finally {
      setDetailLoading(false);
    }
  };

  // Open Deploy Modal
  const handleOpenDeploy = (item: SkillsCatalogItem) => {
    setDeploySkill(item);
    setSelectedDeviceIds(onlineDevices.map((d) => d.id));
    setDeployResults(null);
  };

  // Execute Batch Deployment
  const handleExecuteDeploy = async () => {
    if (!deploySkill || selectedDeviceIds.length === 0) {
      toast.error(ar ? "حدد جهازاً واحداً على الأقل للتثبيت" : "Select at least one target device");
      return;
    }
    setDeploying(true);
    try {
      const res = await authFetch("/v1/marketplace/skills/deploy", {
        method: "POST",
        body: JSON.stringify({
          operation: "install",
          skillName: deploySkill.skillId,
          source: deploySkill.source,
          deviceIds: selectedDeviceIds,
          useCli: deployUseCli,
          overwrite: deployOverwrite,
        }),
      });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error ?? "Batch deployment failed");
      }
      const data = (await res.json()) as MarketplaceDeviceSkillBatchResult;
      setDeployResults(data);
      const successCount = data.results.filter((r) => r.ok).length;
      const failedCount = data.results.length - successCount;

      if (failedCount === 0) {
        toast.success(
          ar
            ? `تم تثبيت ${deploySkill.name} بنجاح على ${successCount} جهاز`
            : `Deployed ${deploySkill.name} to ${successCount} device(s)`,
        );
      } else {
        toast.warning(
          ar
            ? `اكتمل النشر مع أخطاء: نجح ${successCount}، فشل ${failedCount}`
            : `Deployment completed: ${successCount} succeeded, ${failedCount} failed`,
        );
      }
      onDevicesChanged?.();
      if (skillsSubTab === "fleet") void fetchFleetSkills(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : ar
            ? "تعذر تنفيذ النشر الجماعي"
            : "Batch deployment failed",
      );
    } finally {
      setDeploying(false);
    }
  };

  // Check Updates on All Devices
  const handleCheckFleetUpdates = async () => {
    setCheckingUpdates(true);
    try {
      await fetchFleetSkills(true);
      toast.success(
        ar
          ? `تم فحص التحديثات عبر ${onlineDevices.length} جهاز متصل`
          : `Checked updates across ${onlineDevices.length} online device(s)`,
      );
    } catch {
      toast.error(ar ? "تعذر التحقق من التحديثات" : "Failed to check updates");
    } finally {
      setCheckingUpdates(false);
    }
  };

  // Update All Skills Across Devices
  const handleUpdateAllFleet = async () => {
    setUpdatingAll(true);
    let updatedCount = 0;
    try {
      for (const dev of onlineDevices) {
        try {
          const res = await authFetch(`/v1/devices/${encodeURIComponent(dev.id)}/skills/update`, {
            method: "POST",
            body: JSON.stringify({}),
          });
          if (res.ok) updatedCount++;
        } catch {
          // continue updating other devices
        }
      }
      toast.success(
        ar
          ? `تم تحديث المهارات على ${updatedCount} جهاز`
          : `Triggered skill updates on ${updatedCount} device(s)`,
      );
      await fetchFleetSkills(false);
    } catch {
      toast.error(ar ? "تعذر تحديث المهارات" : "Failed to update skills");
    } finally {
      setUpdatingAll(false);
    }
  };

  // Update Single Skill Across Selected Devices
  const handleUpdateSkillInFleet = async (row: FleetSkillEntry) => {
    const targets = row.installedDevices
      .filter((d) => d.updateAvailable)
      .map((d) => d.deviceId);
    if (targets.length === 0) return;

    setActionInProgress(`update-${row.name}`);
    try {
      const res = await authFetch("/v1/marketplace/skills/deploy", {
        method: "POST",
        body: JSON.stringify({
          operation: "update",
          skillName: row.name,
          ...(row.source ? { source: row.source } : {}),
          deviceIds: targets,
        }),
      });
      if (!res.ok) throw new Error("Update failed");
      const data = (await res.json()) as MarketplaceDeviceSkillBatchResult;
      const okCount = data.results.filter((r) => r.ok).length;
      toast.success(
        ar
          ? `تم تحديث ${row.name} على ${okCount} جهاز`
          : `Updated ${row.name} on ${okCount} device(s)`,
      );
      await fetchFleetSkills(false);
    } catch {
      toast.error(ar ? "تعذر تحديث المهارة" : "Failed to update skill");
    } finally {
      setActionInProgress(null);
    }
  };

  // Uninstall Skill From All Devices Having It
  const handleUninstallSkillFromFleet = async (row: FleetSkillEntry) => {
    const targetIds = row.installedDevices.map((d) => d.deviceId);
    if (targetIds.length === 0) return;

    setActionInProgress(`remove-${row.name}`);
    try {
      const res = await authFetch("/v1/marketplace/skills/deploy", {
        method: "POST",
        body: JSON.stringify({
          operation: "remove",
          skillName: row.name,
          deviceIds: targetIds,
        }),
      });
      if (!res.ok) throw new Error("Uninstall failed");
      const data = (await res.json()) as MarketplaceDeviceSkillBatchResult;
      const okCount = data.results.filter((r) => r.ok).length;
      toast.success(
        ar
          ? `تمت إزالة ${row.name} من ${okCount} جهاز`
          : `Removed ${row.name} from ${okCount} device(s)`,
      );
      await fetchFleetSkills(false);
    } catch {
      toast.error(ar ? "تعذر إزالة المهارة" : "Failed to uninstall skill");
    } finally {
      setActionInProgress(null);
    }
  };

  const filteredMcpServers = React.useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    return mcpServers.filter((srv) => {
      const matchesSearch =
        !q ||
        srv.name.toLowerCase().includes(q) ||
        srv.description.toLowerCase().includes(q) ||
        srv.packageOrImage.toLowerCase().includes(q) ||
        srv.vendor.toLowerCase().includes(q);
      const matchesCat = mcpCategory === "all" || srv.category === mcpCategory;
      return matchesSearch && matchesCat;
    });
  }, [mcpServers, mcpSearch, mcpCategory]);

  const deploySuccessCount = deployResults ? deployResults.results.filter((r) => r.ok).length : 0;

  return (
    <div className="space-y-6">
      {/* Top Header / Mode Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground flex items-center gap-2">
            <Store className="size-5 text-primary" aria-hidden="true" />
            <span>
              {ar ? "سوق مهارات الوكيل وخوادم MCP" : "AI Skills & Official MCP Marketplace"}
            </span>
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {ar
              ? "استكشف وثبت مهارات الوكيل (~/.agents/skills) وتحديثاتها عبر npx skills وخوادم MCP الرسمية عبر أجهزتك."
              : "Discover, audit, and batch deploy agent skills (~/.agents/skills) and official MCP servers across your fleet."}
          </p>
        </div>

        {/* Phase 1 vs Phase 2 Tabs */}
        <div className="flex items-center gap-1 p-1 bg-muted rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setMainTab("skills")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              mainTab === "skills"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FolderGit2 className="size-3.5" aria-hidden="true" />
            <span>{ar ? "مهارات الذكاء الاصطناعي" : "AI Skills"}</span>
          </button>
          <button
            type="button"
            onClick={() => setMainTab("mcp-servers")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              mainTab === "mcp-servers"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Server className="size-3.5" aria-hidden="true" />
            <span>{ar ? "خوادم MCP الرسمية" : "Official MCP Servers"}</span>
          </button>
        </div>
      </div>

      {/* ────────────────────────────────────────────────────────── */}
      {/* TAB 1: AI SKILLS MARKETPLACE                               */}
      {/* ────────────────────────────────────────────────────────── */}
      {mainTab === "skills" && (
        <div className="space-y-4">
          {/* Sub-bar: Catalog vs Fleet Matrix */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1 p-1 bg-muted/60 rounded-lg">
              <button
                type="button"
                onClick={() => setSkillsSubTab("catalog")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  skillsSubTab === "catalog"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "استعراض المتجر (skills.sh)" : "Browse Catalog (skills.sh)"}
              </button>
              <button
                type="button"
                onClick={() => setSkillsSubTab("fleet")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  skillsSubTab === "fleet"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{ar ? "أسطول المهارات المثبتة" : "Fleet Inventory"}</span>
                {fleetSkills.length > 0 && (
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    ({fleetSkills.length})
                  </span>
                )}
              </button>
            </div>

            {skillsSubTab === "catalog" ? (
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-72">
                  <Search
                    className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={ar ? "ابحث بالاسم أو المصدر..." : "Search skills or repo..."}
                    className="h-8 w-full rounded-md border bg-background ps-8 pe-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={ar ? "مسح البحث" : "Clear search"}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
                <select
                  aria-label={ar ? "ترتيب المهارات" : "Sort skills"}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value === "name" ? "name" : "installs")}
                  className="h-8 rounded-md border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="installs">{ar ? "الأكثر تثبيتاً" : "Most installed"}</option>
                  <option value="name">{ar ? "الاسم (أ-ي)" : "Name (A-Z)"}</option>
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={checkingUpdates || onlineDevices.length === 0}
                  onClick={() => void handleCheckFleetUpdates()}
                  className="h-8 text-xs whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`size-3.5 ${checkingUpdates ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{ar ? "فحص التحديثات" : "Check for Updates"}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={updatingAll || onlineDevices.length === 0}
                  onClick={() => void handleUpdateAllFleet()}
                  className="h-8 text-xs whitespace-nowrap shrink-0"
                >
                  {updatingAll ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <UploadCloud className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{ar ? "تحديث الكل" : "Update All"}</span>
                </Button>
              </div>
            )}
          </div>

          {/* Sub-view: Catalog View */}
          {skillsSubTab === "catalog" && (
            <div className="space-y-4">
              {/* Quiet metadata summary line */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {totalCatalogCount.toLocaleString()} {ar ? "مهارة متاحة" : "skills discoverable"}
                  </span>
                  {catalogSource && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {catalogSource === "live"
                          ? ar
                            ? "بيانات مباشرة من skills.sh"
                            : "Live from skills.sh"
                          : catalogSource === "cache"
                            ? ar
                              ? "نسخة مخزنة مؤقتاً"
                              : "Cached catalog"
                            : ar
                              ? "دليل احتياطي محلي"
                              : "Offline curated fallback"}
                      </span>
                    </>
                  )}
                </div>
                {!searchQuery.trim() && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={catalogLoading || catalogPage === 0}
                      onClick={() => void fetchCatalog(searchQuery, Math.max(0, catalogPage - 1), sortBy)}
                      className="h-7 px-2.5 text-xs"
                    >
                      {ar ? "السابق" : "Previous"}
                    </Button>
                    <span className="font-mono text-[11px] tabular-nums px-1">
                      {catalogPage + 1}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={catalogLoading || catalogItems.length === 0}
                      onClick={() => void fetchCatalog(searchQuery, catalogPage + 1, sortBy)}
                      className="h-7 px-2.5 text-xs"
                    >
                      {ar ? "التالي" : "Next"}
                    </Button>
                  </div>
                )}
              </div>

              {/* Catalog Grid */}
              {catalogLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[...Array(6)].map((_, i) => (
                    <div key={i} className="rounded-lg border bg-card p-4 space-y-3">
                      <div className="space-y-1.5">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-3 w-1/2" />
                      </div>
                      <Skeleton className="h-8 w-full" />
                      <div className="flex items-center justify-between pt-2">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-7 w-20" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : catalogItems.length === 0 ? (
                <div className="rounded-lg border border-dashed p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-foreground">
                    {ar ? "لم يتم العثور على مهارات مطابقة" : "No matching skills found"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ar
                      ? "جرب البحث بكلمات عامة مثل docker أو git أو linux"
                      : "Try broader keywords like docker, git, systemctl, or python"}
                  </p>
                  {searchQuery && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSearchQuery("")}
                      className="text-xs h-8 mt-2"
                    >
                      {ar ? "مسح البحث" : "Clear Search"}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {catalogItems.map((item) => {
                    const isInstalledInFleet = fleetSkills.some(
                      (f) => f.name === item.skillId || f.source === item.source,
                    );
                    return (
                      <Card
                        key={item.id}
                        className="flex flex-col justify-between shadow-none border hover:border-primary/40 transition-colors"
                      >
                        <CardHeader className="p-4 pb-2 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <CardTitle className="text-sm font-semibold truncate text-foreground">
                                {item.name}
                              </CardTitle>
                              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mt-0.5 truncate font-mono">
                                <span className="truncate">{item.source}</span>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums shrink-0">
                                  {item.installs.toLocaleString()} {ar ? "تثبيت" : "installs"}
                                </span>
                              </div>
                            </div>
                            <FolderGit2 className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                          </div>
                        </CardHeader>

                        <CardContent className="p-4 pt-0 space-y-3">
                          <p className="text-xs text-muted-foreground font-mono truncate">
                            {item.isOfficial ? (ar ? "رسمي · " : "Official · ") : ""}
                            {item.skillId}
                          </p>

                          <div className="flex items-center justify-between border-t pt-3 text-xs">
                            <div className="text-[11px] text-muted-foreground">
                              {isInstalledInFleet ? (
                                <span className="text-primary font-medium flex items-center gap-1">
                                  <Check className="size-3" aria-hidden="true" />
                                  <span>{ar ? "مثبت بالأسطول" : "In Fleet"}</span>
                                </span>
                              ) : (
                                <span>{ar ? "جاهز للنشر" : "Ready to deploy"}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleOpenDetail(item)}
                                className="h-7 px-2.5 text-xs whitespace-nowrap shrink-0"
                              >
                                {ar ? "التفاصيل" : "Details"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => handleOpenDeploy(item)}
                                className="h-7 px-2.5 text-xs whitespace-nowrap shrink-0"
                              >
                                {ar ? "نشر" : "Deploy"}
                              </Button>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Sub-view: Fleet Inventory View */}
          {skillsSubTab === "fleet" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
                <span>
                  {ar
                    ? "المهارات المثبتة حالياً عبر أجهزة أسطولك المدارة:"
                    : "Currently installed Agent Skills across your managed devices:"}
                </span>
                <span className="font-mono tabular-nums">
                  {onlineDevices.length} {ar ? "أجهزة متصلة" : "devices online"}
                </span>
              </div>

              {fleetLoading ? (
                <div className="space-y-2">
                  {[...Array(4)].map((_, i) => (
                    <div key={i} className="h-16 rounded-lg border bg-card p-4">
                      <Skeleton className="h-4 w-1/3 mb-2" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  ))}
                </div>
              ) : fleetSkills.length === 0 ? (
                <div className="rounded-lg border border-dashed p-8 text-center space-y-3">
                  <FileCode2 className="size-8 mx-auto text-muted-foreground/60" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">
                    {ar ? "لم يتم تثبيت أي مهارات على أجهزتك بعد" : "No agent skills installed in your fleet yet"}
                  </p>
                  <p className="text-xs text-muted-foreground max-w-md mx-auto">
                    {ar
                      ? "تصفح متجر المهارات العام وثبت مهارات مثل docker أو git-workflows بضغطة زر واحدة."
                      : "Explore the public catalog to deploy standardized skills into ~/.agents/skills across your fleet."}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setSkillsSubTab("catalog")}
                    className="text-xs h-8"
                  >
                    {ar ? "تصفح المتجر الآن" : "Browse Skills Catalog"}
                  </Button>
                </div>
              ) : (
                <div className="divide-y rounded-lg border bg-card">
                  {fleetSkills.map((row) => {
                    const hasUpdate = row.installedDevices.some((d) => d.updateAvailable);
                    return (
                      <div
                        key={row.name}
                        className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between hover:bg-muted/30 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <code dir="ltr" className="font-mono font-semibold text-foreground">
                              {row.name}
                            </code>
                            {row.source && (
                              <>
                                <span aria-hidden="true" className="text-muted-foreground">·</span>
                                <span className="text-[11px] font-mono text-muted-foreground truncate">
                                  {row.source}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true" className="text-muted-foreground">·</span>
                            <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                              {row.totalInstalls} {ar ? "جهاز" : "device(s)"}
                            </span>
                          </div>
                          {row.description && (
                            <p className="text-xs text-muted-foreground line-clamp-1">
                              {row.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[11px] text-muted-foreground font-mono">
                            {row.installedDevices.map((d, idx) => (
                              <span key={d.deviceId} className="inline-flex items-center gap-1">
                                {idx > 0 && <span aria-hidden="true">·</span>}
                                <Laptop className="size-3" aria-hidden="true" />
                                <span>{d.deviceName}</span>
                                {d.installMethod === "npx-skills" && <span>(cli)</span>}
                                {d.updateAvailable && (
                                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                    {ar ? "[تحديث]" : "[update]"}
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {hasUpdate && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actionInProgress !== null}
                              onClick={() => void handleUpdateSkillInFleet(row)}
                              className="h-7 text-xs border-amber-500/50 text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw
                                className={`size-3 ${actionInProgress === `update-${row.name}` ? "animate-spin" : ""}`}
                                aria-hidden="true"
                              />
                              <span>{ar ? "تحديث" : "Update"}</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={actionInProgress !== null}
                            onClick={() => void handleUninstallSkillFromFleet(row)}
                            className="h-7 text-xs text-muted-foreground hover:text-destructive"
                            aria-label={`Uninstall ${row.name} from fleet`}
                          >
                            {actionInProgress === `remove-${row.name}` ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            )}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ────────────────────────────────────────────────────────── */}
      {/* TAB 2: OFFICIAL MCP SERVERS (PHASE 2 PREVIEW)              */}
      {/* ────────────────────────────────────────────────────────── */}
      {mainTab === "mcp-servers" && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Boxes className="size-4 text-primary" aria-hidden="true" />
                <span>{ar ? "خوادم MCP الرسمية المعتمدة" : "Official Curated MCP Servers"}</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "معاينة المرحلة الثانية: خوادم معتمدة من Anthropic ومجتمع Model Context Protocol جاهزة للربط عبر سجل اتصالات MCP."
                  : "Phase 2 preview: verified servers from Anthropic and the MCP community ready to configure."}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onNavigateToMcpConnections}
              className="h-8 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <span>{ar ? "فتح سجل اتصالات MCP" : "Open MCP Connections"}</span>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {["all", "developer", "database", "search", "system", "productivity"].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMcpCategory(cat)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    mcpCategory === cat
                      ? "bg-secondary text-secondary-foreground border-secondary font-medium"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {cat === "all"
                    ? ar
                      ? "الكل"
                      : "All Servers"
                    : cat === "developer"
                      ? ar
                        ? "تطوير وبرمجة"
                        : "Developer"
                      : cat === "database"
                        ? ar
                          ? "قواعد بيانات"
                          : "Databases"
                        : cat === "search"
                          ? ar
                            ? "بحث ويب"
                            : "Search"
                          : cat === "system"
                            ? ar
                              ? "نظام وملفات"
                              : "System"
                            : ar
                              ? "إنتاجية وتواصل"
                              : "Productivity"}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                value={mcpSearch}
                onChange={(e) => setMcpSearch(e.target.value)}
                placeholder={ar ? "ابحث بالاسم أو الحزمة..." : "Search servers or package..."}
                className="h-8 w-full rounded-md border bg-background ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>

          {/* MCP Servers Grid */}
          {mcpLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="rounded-lg border bg-card p-4 space-y-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredMcpServers.map((srv) => (
                <Card
                  key={srv.id}
                  className="flex flex-col justify-between shadow-none border hover:border-primary/40 transition-colors"
                >
                  <CardHeader className="p-4 pb-2 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <CardTitle className="text-sm font-semibold truncate text-foreground">
                          {srv.name}
                        </CardTitle>
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mt-0.5 truncate font-mono">
                          <span className="truncate">{srv.vendor}</span>
                          <span aria-hidden="true">·</span>
                          <span>{srv.transport}</span>
                        </div>
                      </div>
                      <Server className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                    </div>
                  </CardHeader>

                  <CardContent className="p-4 pt-0 space-y-3">
                    <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">
                      {srv.description}
                    </p>

                    <div className="rounded border bg-muted/30 p-2 font-mono text-[10px] text-foreground/80 truncate">
                      <code dir="ltr">{srv.packageOrImage}</code>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                      <span className="font-semibold">{ar ? "الأدوات:" : "Tools:"}</span>
                      <span className="font-mono">{srv.capabilities.slice(0, 3).join(", ")}</span>
                      {srv.capabilities.length > 3 && (
                        <span className="tabular-nums">+{srv.capabilities.length - 3}</span>
                      )}
                    </div>

                    <div className="border-t pt-3 flex items-center justify-between">
                      <span className="text-[11px] text-muted-foreground">
                        {srv.status === "available-manual"
                          ? ar
                            ? "متاح للربط اليدوي"
                            : "Manual setup ready"
                          : ar
                            ? "قادم في المرحلة الثانية"
                            : "Planned for Phase 2"}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={onNavigateToMcpConnections}
                        className="h-7 text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <span>{ar ? "إضافة الاتصال" : "Configure"}</span>
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ────────────────────────────────────────────────────────── */}
      {/* DRAWER: SKILL DETAIL & SECURITY AUDIT                      */}
      {/* ────────────────────────────────────────────────────────── */}
      <Sheet open={detailSkill !== null} onOpenChange={(open) => !open && setDetailSkill(null)}>
        <SheetContent side={ar ? "left" : "right"} className="sm:max-w-xl w-full flex flex-col p-0">
          <SheetHeader className="p-6 pb-4 border-b">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <SheetTitle className="text-base font-bold text-foreground truncate">
                  {detailSkill?.name}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2 font-mono">
                  <span className="truncate">{detailSkill?.source}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums shrink-0">
                    {detailSkill?.installs.toLocaleString()} {ar ? "تثبيت" : "installs"}
                  </span>
                </SheetDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (detailSkill) {
                    const target = detailSkill;
                    setDetailSkill(null);
                    handleOpenDeploy(target);
                  }
                }}
                className="h-8 text-xs shrink-0 whitespace-nowrap"
              >
                {ar ? "نشر على الأجهزة" : "Deploy to Fleet"}
              </Button>
            </div>

            <div className="flex items-center gap-1 pt-3 border-t mt-3">
              <button
                type="button"
                onClick={() => setDetailTab("instructions")}
                className={`px-3 py-1 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === "instructions"
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "تعليمات SKILL.md" : "SKILL.md Instructions"}
              </button>
              <button
                type="button"
                onClick={() => setDetailTab("security")}
                className={`px-3 py-1 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === "security"
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "تدقيق الأمان" : "Security Audits"}
              </button>
              {detailData && detailData.files.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDetailTab("files")}
                  className={`px-3 py-1 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                    detailTab === "files"
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {ar ? "ملفات المهارة" : "Skill Files"}
                </button>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {detailLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-6 w-1/3" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-48 w-full" />
              </div>
            ) : detailData ? (
              <>
                {detailTab === "instructions" && (
                  <div className="space-y-3">
                    {detailData.description && (
                      <p className="text-xs text-muted-foreground">{detailData.description}</p>
                    )}
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{ar ? "تعليمات التشغيل للوكيل الذكي:" : "Prompt Instructions for LLM & Agent:"}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(detailData.content);
                          setCopiedInstruction(true);
                          setTimeout(() => setCopiedInstruction(false), 2000);
                        }}
                        className="h-6 px-2 text-[11px]"
                      >
                        {copiedInstruction ? (
                          <>
                            <Check className="size-3" aria-hidden="true" />
                            <span>{ar ? "تم النسخ" : "Copied"}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" aria-hidden="true" />
                            <span>{ar ? "نسخ" : "Copy"}</span>
                          </>
                        )}
                      </Button>
                    </div>

                    <pre
                      dir="ltr"
                      className="max-h-[500px] overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground select-text"
                    >
                      {detailData.content}
                    </pre>

                    <div className="rounded-lg border bg-card p-3 space-y-1.5">
                      <span className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                        <Terminal className="size-3.5 text-primary" aria-hidden="true" />
                        <span>{ar ? "أمر التثبيت المباشر عبر الطرفية:" : "CLI Terminal Command:"}</span>
                      </span>
                      <div dir="ltr" className="font-mono text-[11px] bg-muted/40 p-2 rounded border truncate select-all">
                        npx skills add {detailData.source} --skill {detailData.skillId} -g -y
                      </div>
                    </div>
                  </div>
                )}

                {detailTab === "security" && (
                  <div className="space-y-4">
                    <div className="rounded-lg border bg-card p-4 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <ShieldCheck className="size-4 text-emerald-500" aria-hidden="true" />
                        <span>{ar ? "نتائج فحص أمان المهارة" : "Security & Trust Analysis"}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {ar
                          ? "يتم تدقيق الكود والروابط المضمنة عبر محركات الفحص المعتمدة من Gen Agent Trust Hub و Socket و Snyk."
                          : "Code and dependencies audited via Gen Agent Trust Hub, Socket.dev, and Snyk."}
                      </p>

                      <div className="divide-y border rounded-lg bg-background">
                        {detailData.audits.map((audit, idx) => (
                          <div key={`${audit.provider}-${audit.slug}-${idx}`} className="p-3 space-y-1">
                            <div className="flex items-center justify-between text-xs font-semibold">
                              <span>{audit.provider}</span>
                              <span
                                className={
                                  audit.status.toLowerCase() === "safe" ||
                                  audit.status.toLowerCase() === "passed"
                                    ? "text-emerald-600 dark:text-emerald-400 font-medium"
                                    : "text-amber-600 dark:text-amber-400 font-medium"
                                }
                              >
                                {audit.status}
                                {audit.riskLevel ? ` · ${audit.riskLevel}` : ""}
                              </span>
                            </div>
                            {audit.summary && (
                              <p className="text-xs text-muted-foreground">{audit.summary}</p>
                            )}
                            {audit.auditedAt && (
                              <p className="text-[10px] font-mono text-muted-foreground tabular-nums">
                                {new Date(audit.auditedAt).toLocaleString(ar ? "ar" : "en")}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {detailTab === "files" && (
                  <div className="space-y-2">
                    <span className="text-xs text-muted-foreground">
                      {ar ? "الملفات المضمنة في حزمة المهارة:" : "Included Files in Skill Package:"}
                    </span>
                    <div className="divide-y border rounded-lg bg-card">
                      {detailData.files.map((file) => {
                        const sizeLabel = formatBytes(file.sizeBytes);
                        return (
                          <div
                            key={file.path}
                            className="p-2.5 font-mono text-xs flex items-center justify-between gap-2"
                          >
                            <span dir="ltr" className="truncate">{file.path}</span>
                            <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                              {file.path.endsWith(".md") ? "Markdown" : "Asset / Script"}
                              {sizeLabel ? ` · ${sizeLabel}` : ""}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {ar ? "لا توجد تفاصيل متاحة." : "No details available."}
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* ────────────────────────────────────────────────────────── */}
      {/* MODAL: BATCH FLEET DEPLOYMENT DIALOG                       */}
      {/* ────────────────────────────────────────────────────────── */}
      <Dialog open={deploySkill !== null} onOpenChange={(open) => !open && setDeploySkill(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <UploadCloud className="size-4 text-primary" aria-hidden="true" />
              <span>
                {ar ? `نشر ${deploySkill?.name}` : `Deploy ${deploySkill?.name}`}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {ar
                ? "اختر الأجهزة المستهدفة وطريقة التنفيذ لتثبيت المهارة في ~/.agents/skills."
                : "Select target devices and deployment method to install into ~/.agents/skills."}
            </DialogDescription>
          </DialogHeader>

          {!deployResults ? (
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">
                    {ar ? "الأجهزة المستهدفة:" : "Target Devices:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedDeviceIds.length === onlineDevices.length) {
                        setSelectedDeviceIds([]);
                      } else {
                        setSelectedDeviceIds(onlineDevices.map((d) => d.id));
                      }
                    }}
                    className="text-primary hover:underline text-[11px]"
                  >
                    {selectedDeviceIds.length === onlineDevices.length
                      ? ar
                        ? "إلغاء تحديد الكل"
                        : "Deselect All"
                      : ar
                        ? "تحديد جميع المتصلين"
                        : "Select All Online"}
                  </button>
                </div>

                <div className="max-h-48 overflow-y-auto divide-y rounded-lg border bg-muted/20">
                  {devices.map((dev) => {
                    const isOnline = dev.liveTunnelConnected && dev.status !== "revoked";
                    const isSelected = selectedDeviceIds.includes(dev.id);
                    return (
                      <label
                        key={dev.id}
                        className={`flex items-center justify-between p-2.5 text-xs hover:bg-muted/40 transition-colors ${
                          !isOnline ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={!isOnline}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDeviceIds((prev) => [...prev, dev.id]);
                              } else {
                                setSelectedDeviceIds((prev) => prev.filter((id) => id !== dev.id));
                              }
                            }}
                            className="size-3.5 accent-primary"
                          />
                          <span className="font-medium truncate">{dev.name}</span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            ({dev.platform})
                          </span>
                        </div>
                        <span className="text-[10px] font-mono">
                          {isOnline ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              {ar ? "متصل" : "online"}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              {ar ? "غير متصل" : "offline"}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 border-t pt-3">
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deployUseCli}
                    onChange={(e) => setDeployUseCli(e.target.checked)}
                    className="size-3.5 accent-primary"
                  />
                  <span>
                    {ar
                      ? "استخدام أداة npx skills CLI مع الدعم التلقائي البديل (موصى به)"
                      : "Use npx skills CLI with native SKILL.md fallback (recommended)"}
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deployOverwrite}
                    onChange={(e) => setDeployOverwrite(e.target.checked)}
                    className="size-3.5 accent-primary"
                  />
                  <span>
                    {ar ? "استبدال المهارة إن كانت موجودة مسبقاً" : "Overwrite existing files if already present"}
                  </span>
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>{ar ? "تقرير نتائج النشر:" : "Deployment Report:"}</span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {deploySuccessCount} / {deployResults.results.length} {ar ? "نجح" : "succeeded"}
                </span>
              </div>

              <div className="divide-y rounded-lg border bg-muted/20 max-h-56 overflow-y-auto">
                {deployResults.results.map((res) => {
                  const detailLine =
                    res.error ||
                    formatResultOutput(res.output) ||
                    (res.status === "fallback-succeeded"
                      ? ar
                        ? "تم التثبيت عبر الوضع البديل"
                        : "Installed via native fallback"
                      : res.ok
                        ? ar
                          ? "تم التثبيت بنجاح"
                          : "Installed"
                        : ar
                          ? "فشل التثبيت"
                          : "Failed");
                  return (
                    <div key={res.deviceId} className="p-2.5 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-semibold text-foreground truncate block">
                          {res.deviceName}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono truncate block">
                          {detailLine} · {res.durationMs}ms
                        </span>
                      </div>
                      <span className="shrink-0">
                        {res.status === "succeeded" ? (
                          <CheckCircle2 className="size-4 text-emerald-500" aria-label="Succeeded" />
                        ) : res.status === "fallback-succeeded" ? (
                          <CheckCircle2 className="size-4 text-amber-500" aria-label="Fallback succeeded" />
                        ) : (
                          <XCircle className="size-4 text-destructive" aria-label="Failed" />
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <DialogFooter className="flex items-center justify-between gap-2 border-t pt-3">
            {!deployResults ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDeploySkill(null)}
                  className="h-8 text-xs"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={deploying || selectedDeviceIds.length === 0}
                  onClick={() => void handleExecuteDeploy()}
                  className="h-8 text-xs"
                >
                  {deploying && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                  <span>
                    {ar
                      ? `نشر على ${selectedDeviceIds.length} أجهزة`
                      : `Deploy to ${selectedDeviceIds.length} device(s)`}
                  </span>
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setDeploySkill(null);
                  setDeployResults(null);
                }}
                className="w-full h-8 text-xs"
              >
                {ar ? "تم وإغلاق" : "Done"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
