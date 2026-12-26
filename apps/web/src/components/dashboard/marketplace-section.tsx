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
  ExternalLink,
  FileCode2,
  FolderGit2,
  Laptop,
  Loader2,
  Plug,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type CuratedMcpServerPreview,
  McpServerConfigureSheet,
  type RegisteredMcpServerSummary,
} from "./marketplace/mcp-server-configure-sheet";

export type MarketplaceTab = "skills" | "mcp-servers";

interface MarketplaceSectionProps {
  devices: DeviceRecord[];
  initialTab?: MarketplaceTab;
  onTabChange?: (tab: MarketplaceTab) => void;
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

const MCP_SERVER_AR_DESCRIPTIONS: Record<string, string> = {
  "mcp-github":
    "ابحث في المستودعات، اقرأ الملفات، افحص الالتزامات، وأدر طلبات الدمج والمشكلات عبر مؤسسات GitHub مباشرة عبر MCP.",
  "mcp-postgres":
    "اتصل بأمان بقواعد بيانات PostgreSQL مع فحص القراءة فقط، واستعلامات SQL الآمنة، واستكشاف المخطط.",
  "mcp-brave-search":
    "بحث ويب فوري عالي الخصوصية واستعلامات الأماكن المحلية دون تتبع أو تسريب بيانات.",
  "mcp-filesystem":
    "وصول منضبط ومعزول لنظام الملفات محصور حصراً في مجلدات مساحة العمل المصرح بها.",
  "mcp-sqlite":
    "محرك استعلام SQLite مدمج مع اكتشاف المخطط للقراءة فقط وتحليل الجداول والاستعلامات التحليلية الآمنة.",
  "mcp-slack":
    "أرسل الإشعارات، واقرأ رسائل القنوات، واستعلم عن سلاسل محادثات فريق العمل بصلاحيات بوت محددة.",
};

function findRegisteredMatch(
  curated: CuratedMcpServerPreview,
  registered: RegisteredMcpServerSummary[],
): RegisteredMcpServerSummary | null {
  const pkgLower = curated.packageOrImage.toLowerCase();
  const nameLower = curated.name.toLowerCase();
  return (
    registered.find((srv) => {
      if (!srv.enabled) return false;
      if (srv.name.toLowerCase() === nameLower) return true;
      if (srv.endpoint.toLowerCase().includes(pkgLower)) return true;
      if (Array.isArray(srv.stdioArgs) && srv.stdioArgs.some((a) => a.toLowerCase().includes(pkgLower))) {
        return true;
      }
      return false;
    }) ?? null
  );
}

export function MarketplaceSection({
  devices,
  initialTab = "skills",
  onTabChange,
  onDevicesChanged,
  onNavigateToMcpConnections,
}: MarketplaceSectionProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  // Top-level tab synced with URL prop
  const [mainTab, setMainTab] = React.useState<MarketplaceTab>(initialTab);

  React.useEffect(() => {
    setMainTab(initialTab);
  }, [initialTab]);

  const handleMainTabChange = (next: string) => {
    const tab: MarketplaceTab = next === "mcp-servers" ? "mcp-servers" : "skills";
    setMainTab(tab);
    onTabChange?.(tab);
  };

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
  const [registeredMcpServers, setRegisteredMcpServers] = React.useState<RegisteredMcpServerSummary[]>([]);
  const [mcpLoading, setMcpLoading] = React.useState(true);
  const [mcpSearch, setMcpSearch] = React.useState("");
  const [mcpCategory, setMcpCategory] = React.useState<string>("all");
  const [selectedMcpServer, setSelectedMcpServer] = React.useState<CuratedMcpServerPreview | null>(null);
  const [selectedMcpTab, setSelectedMcpTab] = React.useState<"overview" | "configure">("overview");
  const [copiedPkgId, setCopiedPkgId] = React.useState<string | null>(null);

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
    }, 250);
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

  // Fetch Official MCP Servers & existing Gateway registrations eagerly
  const fetchMcpCatalogAndRegistered = React.useCallback(async () => {
    setMcpLoading(true);
    try {
      const [previewRes, registeredRes] = await Promise.all([
        authFetch("/v1/marketplace/mcp-servers/preview", { cache: "no-store" }),
        authFetch("/v1/mcp/servers", { cache: "no-store" }),
      ]);
      if (!previewRes.ok) throw new Error("Failed to fetch MCP preview");
      const previewData = (await previewRes.json()) as { servers?: CuratedMcpServerPreview[] };
      setMcpServers(Array.isArray(previewData.servers) ? previewData.servers : []);

      if (registeredRes.ok) {
        const regData = (await registeredRes.json()) as { servers?: RegisteredMcpServerSummary[] };
        setRegisteredMcpServers(Array.isArray(regData.servers) ? regData.servers : []);
      }
    } catch {
      toast.error(ar ? "تعذر جلب قائمة خوادم MCP الرسمية" : "Unable to load official MCP servers");
    } finally {
      setMcpLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void fetchMcpCatalogAndRegistered();
  }, [fetchMcpCatalogAndRegistered]);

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

  const mcpCategoryCounts = React.useMemo(() => {
    const counts: Record<string, number> = { all: mcpServers.length };
    for (const srv of mcpServers) {
      counts[srv.category] = (counts[srv.category] ?? 0) + 1;
    }
    return counts;
  }, [mcpServers]);

  const filteredMcpServers = React.useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    return mcpServers.filter((srv) => {
      const matchesSearch =
        !q ||
        srv.name.toLowerCase().includes(q) ||
        srv.description.toLowerCase().includes(q) ||
        srv.packageOrImage.toLowerCase().includes(q) ||
        srv.vendor.toLowerCase().includes(q) ||
        srv.capabilities.some((c) => c.toLowerCase().includes(q));
      const matchesCat = mcpCategory === "all" || srv.category === mcpCategory;
      return matchesSearch && matchesCat;
    });
  }, [mcpServers, mcpSearch, mcpCategory]);

  const deploySuccessCount = deployResults ? deployResults.results.filter((r) => r.ok).length : 0;

  return (
    <div className="space-y-5">
      {/* Top-level Dedicated Marketplace Tabs: Skills & Official MCP Servers */}
      <Tabs dir={dir} value={mainTab} onValueChange={handleMainTabChange} className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-px">
          <TabsList variant="line" className="h-11 w-full justify-start gap-2 sm:w-fit overflow-x-auto">
            <TabsTrigger value="skills" className="min-h-[40px] px-3.5 text-xs sm:text-sm whitespace-nowrap shrink-0">
              <FolderGit2 className="size-4" aria-hidden="true" />
              <span>{ar ? "المهارات (Skills)" : "Skills"}</span>
              {totalCatalogCount > 0 && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {totalCatalogCount.toLocaleString()}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="mcp-servers" className="min-h-[40px] px-3.5 text-xs sm:text-sm whitespace-nowrap shrink-0">
              <Server className="size-4" aria-hidden="true" />
              <span>{ar ? "خوادم MCP الرسمية" : "Official MCP Servers"}</span>
              {mcpServers.length > 0 && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {mcpServers.length}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          <div className="hidden sm:flex items-center gap-3 pb-2 text-xs text-muted-foreground">
            <span>
              <span className="font-mono tabular-nums text-foreground font-medium">
                {onlineDevices.length}
              </span>{" "}
              {ar ? "أجهزة متصلة" : "devices online"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="font-mono tabular-nums text-foreground font-medium">
                {registeredMcpServers.filter((s) => s.enabled).length}
              </span>{" "}
              {ar ? "خوادم MCP مفعّلة" : "MCP active"}
            </span>
          </div>
        </div>

        {/* ────────────────────────────────────────────────────────── */}
        {/* TAB 1: SKILLS MARKETPLACE                                  */}
        {/* ────────────────────────────────────────────────────────── */}
        <TabsContent value="skills" className="space-y-4 mt-0">
          {/* Sub-bar: Catalog vs Fleet Matrix */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1 p-1 bg-muted/70 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setSkillsSubTab("catalog")}
                className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  skillsSubTab === "catalog"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "دليل المهارات (skills.sh)" : "Browse Catalog (skills.sh)"}
              </button>
              <button
                type="button"
                onClick={() => setSkillsSubTab("fleet")}
                className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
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
                    className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={ar ? "ابحث بالاسم أو المصدر..." : "Search skills or repo..."}
                    className="h-9 w-full rounded-md border border-border bg-background ps-9 pe-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={ar ? "مسح البحث" : "Clear search"}
                      className="absolute end-1.5 top-1/2 -translate-y-1/2 size-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
                <select
                  aria-label={ar ? "ترتيب المهارات" : "Sort skills"}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value === "name" ? "name" : "installs")}
                  className="h-9 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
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
                  className="h-9 text-xs whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`size-3.5 ${checkingUpdates ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{ar ? "فحص التحديثات" : "Check for Updates"}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={updatingAll || onlineDevices.length === 0}
                  onClick={() => void handleUpdateAllFleet()}
                  className="h-9 text-xs whitespace-nowrap shrink-0"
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
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span>
                    <span className="font-mono tabular-nums">{totalCatalogCount.toLocaleString()}</span>{" "}
                    {ar ? "مهارة متاحة" : "skills discoverable"}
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
                      className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
                    >
                      {ar ? "السابق" : "Previous"}
                    </Button>
                    <span className="font-mono text-xs tabular-nums px-1.5">
                      {catalogPage + 1}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={catalogLoading || catalogItems.length === 0}
                      onClick={() => void fetchCatalog(searchQuery, catalogPage + 1, sortBy)}
                      className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
                    >
                      {ar ? "التالي" : "Next"}
                    </Button>
                  </div>
                )}
              </div>

              {catalogLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[...Array(6)].map((_, i) => (
                    <div key={i} className="rounded-lg border border-border bg-card p-4 space-y-3">
                      <div className="space-y-1.5">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-3 w-1/2" />
                      </div>
                      <Skeleton className="h-8 w-full" />
                      <div className="flex items-center justify-between pt-2">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-8 w-20" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : catalogItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-8 text-center space-y-2">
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
                      className="text-xs h-9 mt-2"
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
                        className="min-w-0 overflow-hidden flex flex-col justify-between shadow-none border border-border hover:border-primary/40 transition-colors"
                      >
                        <CardHeader className="min-w-0 p-4 pb-2 space-y-1">
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0 flex-1">
                              <CardTitle className="text-sm font-semibold truncate text-foreground">
                                {item.name}
                              </CardTitle>
                              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5 min-w-0">
                                <span dir="ltr" className="font-mono truncate">{item.source}</span>
                                <span aria-hidden="true">·</span>
                                <span className="shrink-0">
                                  <span className="font-mono tabular-nums">{item.installs.toLocaleString()}</span>{" "}
                                  {ar ? "تثبيت" : "installs"}
                                </span>
                              </div>
                            </div>
                            <FolderGit2 className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                          </div>
                        </CardHeader>

                        <CardContent className="min-w-0 p-4 pt-0 space-y-3">
                          <p className="text-xs text-muted-foreground truncate">
                            {item.isOfficial ? (ar ? "رسمي · " : "Official · ") : ""}
                            <span dir="ltr" className="font-mono">{item.skillId}</span>
                          </p>

                          <div className="flex items-center justify-between border-t border-border pt-3 text-xs">
                            <div className="text-xs text-muted-foreground">
                              {isInstalledInFleet ? (
                                <span className="text-primary font-medium flex items-center gap-1">
                                  <Check className="size-3.5" aria-hidden="true" />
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
                                className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
                              >
                                {ar ? "التفاصيل" : "Details"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => handleOpenDeploy(item)}
                                className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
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
                <span>
                  <span className="font-mono tabular-nums">{onlineDevices.length}</span>{" "}
                  {ar ? "أجهزة متصلة" : "devices online"}
                </span>
              </div>

              {fleetLoading ? (
                <div className="space-y-2">
                  {[...Array(4)].map((_, i) => (
                    <div key={i} className="h-16 rounded-lg border border-border bg-card p-4">
                      <Skeleton className="h-4 w-1/3 mb-2" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  ))}
                </div>
              ) : fleetSkills.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-8 text-center space-y-3">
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
                    className="text-xs h-9"
                  >
                    {ar ? "تصفح المتجر الآن" : "Browse Skills Catalog"}
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border bg-card">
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
                                <span dir="ltr" className="text-[11px] font-mono text-muted-foreground truncate">
                                  {row.source}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true" className="text-muted-foreground">·</span>
                            <span className="text-xs text-muted-foreground">
                              <span className="font-mono tabular-nums">{row.totalInstalls}</span>{" "}
                              {ar ? "جهاز" : "device(s)"}
                            </span>
                          </div>
                          {row.description && (
                            <p className="text-xs text-muted-foreground line-clamp-1">
                              {row.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs text-muted-foreground">
                            {row.installedDevices.map((d, idx) => (
                              <span key={d.deviceId} className="inline-flex items-center gap-1">
                                {idx > 0 && <span aria-hidden="true">·</span>}
                                <Laptop className="size-3" aria-hidden="true" />
                                <span className="font-mono" dir="ltr">{d.deviceName}</span>
                                {d.installMethod === "npx-skills" && <span className="font-mono">(cli)</span>}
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
                              className="h-9 text-xs border-amber-500/50 text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw
                                className={`size-3.5 ${actionInProgress === `update-${row.name}` ? "animate-spin" : ""}`}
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
                            className="size-9 p-0 text-xs text-muted-foreground hover:text-destructive"
                            aria-label={`Uninstall ${row.name} from fleet`}
                          >
                            {actionInProgress === `remove-${row.name}` ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="size-4" aria-hidden="true" />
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
        </TabsContent>

        {/* ────────────────────────────────────────────────────────── */}
        {/* TAB 2: OFFICIAL MCP SERVERS                                */}
        {/* ────────────────────────────────────────────────────────── */}
        <TabsContent value="mcp-servers" className="space-y-4 mt-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Boxes className="size-4 text-primary" aria-hidden="true" />
                <span>{ar ? "خوادم MCP الرسمية المعتمدة" : "Official Curated MCP Servers"}</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "استعرض المواصفات الرسمية والأدوات المكشوفة وسجّل خادم MCP مباشرة في بوابة MyShell أو انتقل إلى سجل الاتصالات."
                  : "Inspect official Model Context Protocol servers, review declared tools and secrets, and register directly into your MyShell MCP Gateway."}
              </p>
            </div>

            {onNavigateToMcpConnections && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onNavigateToMcpConnections}
                className="h-9 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <span>{ar ? "فتح سجل اتصالات MCP" : "Open MCP Connections"}</span>
                <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
              </Button>
            )}
          </div>

          {/* Filter Bar */}
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {["all", "developer", "database", "search", "system", "productivity"].map((cat) => {
                const count = mcpCategoryCounts[cat] ?? 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setMcpCategory(cat)}
                    className={`min-h-[36px] px-3 py-1.5 text-xs rounded-md border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                      mcpCategory === cat
                        ? "bg-secondary text-secondary-foreground border-secondary font-medium"
                        : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <span>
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
                    </span>
                    <span className="font-mono text-[11px] tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-72">
              <Search
                className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                value={mcpSearch}
                onChange={(e) => setMcpSearch(e.target.value)}
                placeholder={ar ? "ابحث بالاسم أو الحزمة أو الأداة..." : "Search servers, package, or tool..."}
                className="h-9 w-full rounded-md border border-border bg-background ps-9 pe-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
              {mcpSearch && (
                <button
                  type="button"
                  onClick={() => setMcpSearch("")}
                  aria-label={ar ? "مسح البحث" : "Clear search"}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 size-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* MCP Servers Grid */}
          {mcpLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="rounded-lg border border-border bg-card p-4 space-y-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
          ) : filteredMcpServers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center space-y-2.5">
              <Server className="size-8 mx-auto text-muted-foreground/60" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">
                {ar ? "لا توجد خوادم MCP مطابقة" : "No matching MCP servers found"}
              </p>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "جرّب تغيير الفئة أو مسح كلمة البحث."
                  : "Try clearing your search query or switching category."}
              </p>
              {(mcpSearch || mcpCategory !== "all") && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMcpSearch("");
                    setMcpCategory("all");
                  }}
                  className="h-9 text-xs"
                >
                  {ar ? "إعادة ضبط الفلاتر" : "Reset filters"}
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredMcpServers.map((srv) => {
                const regMatch = findRegisteredMatch(srv, registeredMcpServers);
                const localizedDesc = ar
                  ? MCP_SERVER_AR_DESCRIPTIONS[srv.id] ?? srv.description
                  : srv.description;
                return (
                  <Card
                    key={srv.id}
                    className="min-w-0 overflow-hidden flex flex-col justify-between shadow-none border border-border hover:border-primary/40 transition-colors"
                  >
                    <CardHeader className="min-w-0 p-4 pb-2 space-y-1">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          <CardTitle className="text-sm font-semibold truncate text-foreground">
                            {srv.name}
                          </CardTitle>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5 min-w-0" dir="ltr">
                            <span className="truncate font-mono">{srv.vendor}</span>
                            <span aria-hidden="true" className="shrink-0">·</span>
                            <span className="font-mono shrink-0">{srv.transport}</span>
                          </div>
                        </div>
                        <Server className="size-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                      </div>
                    </CardHeader>

                    <CardContent className="min-w-0 p-4 pt-0 space-y-3">
                      <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">
                        {localizedDesc}
                      </p>

                      <div className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-foreground/85 min-w-0" dir="ltr">
                        <code className="truncate min-w-0 flex-1">{srv.packageOrImage}</code>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(srv.packageOrImage);
                            setCopiedPkgId(srv.id);
                            setTimeout(() => setCopiedPkgId((cur) => (cur === srv.id ? null : cur)), 1600);
                          }}
                          aria-label={ar ? `نسخ حزمة ${srv.name}` : `Copy package ${srv.packageOrImage}`}
                          className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {copiedPkgId === srv.id ? (
                            <Check className="size-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
                        <span className="font-semibold shrink-0">{ar ? "الأدوات:" : "Tools:"}</span>
                        <span dir="ltr" className="font-mono truncate min-w-0">
                          {srv.capabilities.slice(0, 3).join(", ")}
                        </span>
                        {srv.capabilities.length > 3 && (
                          <span className="font-mono tabular-nums shrink-0">+{srv.capabilities.length - 3}</span>
                        )}
                      </div>

                      <div className="border-t border-border pt-3 flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground truncate">
                          {regMatch ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                              <span>{ar ? "مسجّل في البوابة" : "In Gateway"}</span>
                            </span>
                          ) : srv.status === "available-manual" ? (
                            ar ? "جاهز للربط" : "Ready to connect"
                          ) : ar ? (
                            "المرحلة الثانية"
                          ) : (
                            "Phase 2"
                          )}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedMcpServer(srv);
                              setSelectedMcpTab("overview");
                            }}
                            className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
                          >
                            {ar ? "المواصفات" : "Details"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setSelectedMcpServer(srv);
                              setSelectedMcpTab("configure");
                            }}
                            className="h-9 px-3 text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
                          >
                            <Plug className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "إعداد" : "Configure"}</span>
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ────────────────────────────────────────────────────────── */}
      {/* DRAWER: OFFICIAL MCP SERVER DETAIL & QUICK CONFIGURE       */}
      {/* ────────────────────────────────────────────────────────── */}
      <McpServerConfigureSheet
        server={selectedMcpServer}
        initialTab={selectedMcpTab}
        registeredMatch={
          selectedMcpServer ? findRegisteredMatch(selectedMcpServer, registeredMcpServers) : null
        }
        onClose={() => setSelectedMcpServer(null)}
        onRegistered={fetchMcpCatalogAndRegistered}
        onNavigateToMcpConnections={onNavigateToMcpConnections}
      />

      {/* ────────────────────────────────────────────────────────── */}
      {/* DRAWER: SKILL DETAIL & SECURITY AUDIT                      */}
      {/* ────────────────────────────────────────────────────────── */}
      <Sheet open={detailSkill !== null} onOpenChange={(open) => !open && setDetailSkill(null)}>
        <SheetContent side={ar ? "left" : "right"} className="sm:max-w-xl w-full flex flex-col p-0">
          <SheetHeader className="p-6 pb-4 border-b border-border">
            <div className="flex items-start justify-between gap-4 pe-6">
              <div className="min-w-0 space-y-1">
                <SheetTitle className="text-base font-bold text-foreground truncate">
                  {detailSkill?.name}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground flex items-center gap-2">
                  <span dir="ltr" className="font-mono truncate">{detailSkill?.source}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">
                    <span className="font-mono tabular-nums">{detailSkill?.installs.toLocaleString()}</span>{" "}
                    {ar ? "تثبيت" : "installs"}
                  </span>
                </SheetDescription>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {detailSkill?.url && (
                  <a
                    href={detailSkill.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted transition-colors whitespace-nowrap shrink-0"
                    aria-label={ar ? "فتح في skills.sh" : "Open on skills.sh"}
                  >
                    <span>skills.sh</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                )}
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
                  className="h-9 px-3 text-xs shrink-0 whitespace-nowrap"
                >
                  {ar ? "نشر على الأجهزة" : "Deploy to Fleet"}
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-1 pt-3 border-t border-border mt-3">
              <button
                type="button"
                onClick={() => setDetailTab("instructions")}
                className={`min-h-[36px] px-3 py-1.5 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                className={`min-h-[36px] px-3 py-1.5 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                  className={`min-h-[36px] px-3 py-1.5 text-xs rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                  <div className="space-y-4">
                    {detailData.description && (
                      <p dir="ltr" className="text-xs text-muted-foreground leading-relaxed">{detailData.description}</p>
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
                        className="h-8 px-2.5 text-xs"
                      >
                        {copiedInstruction ? (
                          <>
                            <Check className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "تم النسخ" : "Copied"}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "نسخ" : "Copy"}</span>
                          </>
                        )}
                      </Button>
                    </div>

                    <pre
                      dir="ltr"
                      className="max-h-[460px] overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-4 font-mono text-xs leading-relaxed text-foreground select-text"
                    >
                      {detailData.content}
                    </pre>

                    <div className="space-y-1.5 border-t border-border pt-3">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Terminal className="size-3.5 text-primary" aria-hidden="true" />
                        <span>{ar ? "أمر التثبيت المباشر عبر الطرفية:" : "CLI Terminal Command:"}</span>
                      </span>
                      <div dir="ltr" className="font-mono text-xs bg-muted/40 px-3 py-2 rounded-md truncate select-all">
                        npx skills add {detailData.source} --skill {detailData.skillId} -g -y
                      </div>
                    </div>
                  </div>
                )}

                {detailTab === "security" && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <ShieldCheck className="size-4 text-emerald-500" aria-hidden="true" />
                        <span>{ar ? "نتائج فحص أمان المهارة" : "Security & Trust Analysis"}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {ar
                          ? "يتم تدقيق الكود والروابط المضمنة عبر محركات الفحص المعتمدة من Gen Agent Trust Hub و Socket و Snyk."
                          : "Code and dependencies audited via Gen Agent Trust Hub, Socket.dev, and Snyk."}
                      </p>
                    </div>

                    <div className="divide-y divide-border border-t border-b border-border">
                      {detailData.audits.map((audit, idx) => (
                        <div key={`${audit.provider}-${audit.slug}-${idx}`} className="py-3 space-y-1">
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
                            <p className="text-[11px] font-mono text-muted-foreground tabular-nums">
                              {new Date(audit.auditedAt).toLocaleString(ar ? "ar" : "en")}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {detailTab === "files" && (
                  <div className="space-y-2">
                    <span className="text-xs text-muted-foreground">
                      {ar ? "الملفات المضمنة في حزمة المهارة:" : "Included Files in Skill Package:"}
                    </span>
                    <div className="divide-y divide-border border-t border-b border-border">
                      {detailData.files.map((file) => {
                        const sizeLabel = formatBytes(file.sizeBytes);
                        return (
                          <div
                            key={file.path}
                            className="py-2.5 font-mono text-xs flex items-center justify-between gap-2"
                          >
                            <span dir="ltr" className="truncate">{file.path}</span>
                            <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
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
                    className="text-primary hover:underline text-xs"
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

                <div className="max-h-48 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-muted/20">
                  {devices.length === 0 ? (
                    <div className="p-4 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد أجهزة مسجلة بعد." : "No devices registered yet."}
                    </div>
                  ) : (
                    devices.map((dev) => {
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
                            <span className="text-[11px] font-mono text-muted-foreground" dir="ltr">
                              ({dev.platform})
                            </span>
                          </div>
                          <span className="text-xs">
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
                    })
                  )}
                </div>
              </div>

              <div className="space-y-2 border-t border-border pt-3">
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

              <div className="divide-y divide-border rounded-lg border border-border bg-muted/20 max-h-56 overflow-y-auto">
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
                        <span className="text-xs text-muted-foreground truncate block">
                          {detailLine} · <span dir="ltr" className="font-mono">{res.durationMs}ms</span>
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

          <DialogFooter className="flex items-center justify-between gap-2 border-t border-border pt-3">
            {!deployResults ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDeploySkill(null)}
                  className="h-9 px-3 text-xs"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={deploying || selectedDeviceIds.length === 0}
                  onClick={() => void handleExecuteDeploy()}
                  className="h-9 px-3 text-xs"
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
                className="w-full h-9 text-xs"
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
