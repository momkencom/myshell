"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDriveDownload,
  Layers,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Terminal,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  KpiTile,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { MarketplaceItemDrawer } from "@/components/marketplace-item-drawer";
import {
  adminFetch,
  type AdminMarketplaceCatalogItemView,
  type AdminMarketplaceInstallationView,
  type AdminMarketplaceOverviewResponse,
  type AdminSkillTestDeployResponse,
  type MarketplaceRiskLevel,
} from "@/lib/admin-types";
import { cn, formatRelativeTime } from "@/lib/utils";

type MarketplaceTab = "catalog" | "official-mcp" | "installations" | "skills-feed";
type CatalogFilter =
  | "all"
  | "published"
  | "draft"
  | "featured"
  | "mcp-server"
  | "skill"
  | "agent"
  | "private";

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

export default function AdminMarketplacePage() {
  const { ar, refreshNonce } = useAdmin();
  const [data, setData] = useState<AdminMarketplaceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<MarketplaceTab>("catalog");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const [query, setQuery] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [selectedItem, setSelectedItem] = useState<AdminMarketplaceCatalogItemView | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [testOperation, setTestOperation] = useState<"check" | "install" | "update" | "remove">(
    "check",
  );
  const [testSkillName, setTestSkillName] = useState("docker");
  const [testSource, setTestSource] = useState("modelcontextprotocol/servers");
  const [testSourceUrl, setTestSourceUrl] = useState("");
  const [testContent, setTestContent] = useState(
    "---\nname: docker\ndescription: Docker Engine Operations verification skill\n---\n\n# Docker\n",
  );
  const [testOverwrite, setTestOverwrite] = useState(true);
  const [testUseCli, setTestUseCli] = useState(true);
  const [testDeviceIds, setTestDeviceIds] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<AdminSkillTestDeployResponse | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminFetch<AdminMarketplaceOverviewResponse>("/v1/admin/marketplace");
    if (!res.ok) {
      setError(res.error);
    } else {
      setData(res.data);
      const list = res.data.devices ?? [];
      setTestDeviceIds((prev) => {
        const validPrev = prev.filter((id) => list.some((d) => d.id === id));
        if (validPrev.length > 0) return validPrev;
        const firstLive = list.find((d) => d.status === "online" && d.liveTunnelConnected);
        if (firstLive) return [firstLive.id];
        return list[0] ? [list[0].id] : [];
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshNonce]);

  const catalogBySlug = useMemo(() => {
    const map = new Map<string, AdminMarketplaceCatalogItemView>();
    for (const item of data?.catalog ?? []) {
      if (item.visibility === "global") {
        map.set(item.slug, item);
      }
    }
    return map;
  }, [data?.catalog]);

  const filteredCatalog = useMemo(() => {
    const list = data?.catalog ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((item) => {
      if (filter === "published" && !item.isPublished) return false;
      if (filter === "draft" && item.isPublished) return false;
      if (filter === "featured" && !item.featured) return false;
      if (filter === "mcp-server" && item.itemType !== "mcp-server") return false;
      if (filter === "skill" && item.itemType !== "skill") return false;
      if (filter === "agent" && item.itemType !== "agent") return false;
      if (filter === "private" && item.visibility !== "private") return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q) ||
        item.publisher.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.ownerEmail?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [data?.catalog, filter, query]);

  const filteredInstallations = useMemo(() => {
    const list = data?.installations ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (inst) =>
        inst.appId.toLowerCase().includes(q) ||
        inst.ownerEmail.toLowerCase().includes(q) ||
        inst.deviceName.toLowerCase().includes(q) ||
        inst.status.toLowerCase().includes(q),
    );
  }, [data?.installations, query]);

  const handleToggleItemStatus = async (
    item: AdminMarketplaceCatalogItemView,
    patch: { isPublished?: boolean; featured?: boolean },
  ) => {
    setBusyKey(`status:${item.id}`);
    const res = await adminFetch<{ ok: boolean; item: AdminMarketplaceCatalogItemView }>(
      `/v1/admin/marketplace/catalog/${encodeURIComponent(item.id)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar ? `تم تحديث حالة "${item.name}".` : `Updated status for "${item.name}".`,
    );
    await loadData();
  };

  const handleDeleteItem = async (item: AdminMarketplaceCatalogItemView) => {
    setBusyKey(`delete:${item.id}`);
    const res = await adminFetch<{ ok: boolean }>(
      `/v1/admin/marketplace/catalog/${encodeURIComponent(item.id)}`,
      { method: "DELETE" },
    );
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar ? `تم حذف "${item.name}" من الكتالوج.` : `Deleted "${item.name}" from catalog.`,
    );
    await loadData();
  };

  const handleSeedOfficialMcp = async () => {
    setBusyKey("seed-official");
    const res = await adminFetch<{
      ok: boolean;
      created: number;
      existing: number;
      total: number;
    }>("/v1/admin/marketplace/official-mcp/seed", { method: "POST" });
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تمت مزامنة خوادم MCP الرسمية: ${res.data.created} جديدة، ${res.data.existing} موجودة مسبقاً.`
        : `Official MCP presets synced: ${res.data.created} added, ${res.data.existing} already present.`,
    );
    await loadData();
  };

  const handleUpdateInstallation = async (
    inst: AdminMarketplaceInstallationView,
    patch: { enabled?: boolean; exposeViaMcp?: boolean; defaultRisk?: MarketplaceRiskLevel },
  ) => {
    setBusyKey(`inst:${inst.id}`);
    const res = await adminFetch<{
      ok: boolean;
      installation: AdminMarketplaceInstallationView;
    }>(`/v1/admin/marketplace/installations/${encodeURIComponent(inst.id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم تحديث تثبيت "${inst.appId}" على ${inst.deviceName}.`
        : `Updated installation "${inst.appId}" on ${inst.deviceName}.`,
    );
    await loadData();
  };

  const handleDeleteInstallation = async (inst: AdminMarketplaceInstallationView) => {
    setBusyKey(`del-inst:${inst.id}`);
    const res = await adminFetch<{ ok: boolean }>(
      `/v1/admin/marketplace/installations/${encodeURIComponent(inst.id)}`,
      { method: "DELETE" },
    );
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تمت إزالة تثبيت "${inst.appId}".`
        : `Removed installation "${inst.appId}".`,
    );
    await loadData();
  };

  const handleClearSkillsCache = async () => {
    setBusyKey("clear-cache");
    const res = await adminFetch<{
      ok: boolean;
      clearedCatalogEntries: number;
      clearedDetailEntries: number;
    }>("/v1/admin/marketplace/skills-cache/clear", { method: "POST" });
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم مسح ذاكرة المهارات (${res.data.clearedCatalogEntries} بحث، ${res.data.clearedDetailEntries} تفاصيل).`
        : `Cleared skills cache (${res.data.clearedCatalogEntries} catalog queries, ${res.data.clearedDetailEntries} details).`,
    );
    await loadData();
  };

  const toggleTestDevice = (deviceId: string) => {
    setTestDeviceIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId],
    );
  };

  const handleRunSkillDeployTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (testDeviceIds.length === 0) {
      toast.error(ar ? "اختر جهازاً واحداً على الأقل." : "Select at least one target device.");
      return;
    }
    setBusyKey("test-skill-deploy");
    const res = await adminFetch<AdminSkillTestDeployResponse>(
      "/v1/admin/marketplace/skills/test-deploy",
      {
        method: "POST",
        body: JSON.stringify({
          operation: testOperation,
          skillName: testSkillName.trim(),
          ...(testSource.trim() ? { source: testSource.trim() } : {}),
          ...(testSourceUrl.trim() ? { sourceUrl: testSourceUrl.trim() } : {}),
          ...(testContent.trim() ? { content: testContent } : {}),
          deviceIds: testDeviceIds,
          overwrite: testOverwrite,
          useCli: testUseCli,
        }),
      },
    );
    setBusyKey(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setTestResult(res.data);
    const okCount = res.data.results.filter((r) => r.ok).length;
    if (okCount === res.data.results.length) {
      toast.success(
        ar
          ? `نجح اختبار نشر المهارة على ${okCount} جهاز.`
          : `Skill deploy test succeeded on ${okCount} device(s).`,
      );
    } else {
      toast.warning(
        ar
          ? `اكتمل الاختبار: ${okCount} ناجح من أصل ${res.data.results.length}.`
          : `Test finished: ${okCount} succeeded of ${res.data.results.length}.`,
      );
    }
  };

  const openCreateDrawer = () => {
    setDrawerMode("create");
    setSelectedItem(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (item: AdminMarketplaceCatalogItemView) => {
    setDrawerMode("edit");
    setSelectedItem(item);
    setDrawerOpen(true);
  };

  const filterButtons: Array<{ id: CatalogFilter; labelEn: string; labelAr: string }> = [
    { id: "all", labelEn: "All", labelAr: "الكل" },
    { id: "published", labelEn: "Published", labelAr: "منشور" },
    { id: "draft", labelEn: "Drafts", labelAr: "مسودة" },
    { id: "featured", labelEn: "Featured", labelAr: "مميز" },
    { id: "mcp-server", labelEn: "MCP Servers", labelAr: "خوادم MCP" },
    { id: "skill", labelEn: "Skills", labelAr: "المهارات" },
    { id: "agent", labelEn: "Agents", labelAr: "الوكلاء" },
    { id: "private", labelEn: "Private", labelAr: "خاص" },
  ];

  const tabs: Array<{ id: MarketplaceTab; labelEn: string; labelAr: string; count?: number | undefined }> = [
    {
      id: "catalog",
      labelEn: "Catalog Items",
      labelAr: "كتالوج المتجر",
      ...(typeof data?.summary.catalogTotal === "number" ? { count: data.summary.catalogTotal } : {}),
    },
    {
      id: "official-mcp",
      labelEn: "Official MCP Servers",
      labelAr: "خوادم MCP الرسمية",
      ...(typeof data?.summary.officialMcpCount === "number" ? { count: data.summary.officialMcpCount } : {}),
    },
    {
      id: "installations",
      labelEn: "Tenant Installations",
      labelAr: "تثبيتات المستأجرين",
      ...(typeof data?.summary.installationsTotal === "number" ? { count: data.summary.installationsTotal } : {}),
    },
    {
      id: "skills-feed",
      labelEn: "Skills & Deploy Test",
      labelAr: "المهارات واختبار النشر",
      ...(typeof data?.devices?.length === "number" ? { count: data.devices.length } : {}),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "إدارة المتجر والتكاملات" : "Marketplace Control Plane"}
        title={ar ? "إدارة المتجر الكاملة" : "Marketplace Management"}
        description={
          ar
            ? "إدارة عناصر الكتالوج العالمية والخاصة، تعريفات الأدوات، خوادم MCP الرسمية، التثبيتات عبر الأجهزة، وذاكرة سجل المهارات."
            : "Control global and tenant catalog items, tool definitions, official MCP server previews, cross-tenant installations, and the skills.sh cache."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSeedOfficialMcp()}
              disabled={busyKey === "seed-official"}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Database
                className={cn(
                  "h-3.5 w-3.5 text-muted-foreground",
                  busyKey === "seed-official" && "animate-spin",
                )}
              />
              <span>{ar ? "مزامنة خوادم MCP الرسمية" : "Sync Official MCP Presets"}</span>
            </button>
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{ar ? "عنصر كتالوج جديد" : "New Catalog Item"}</span>
            </button>
          </div>
        }
      />

      {error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-lg border border-border bg-card" />
            ))}
          </div>
          <SurfaceCard title={ar ? "جارٍ تحميل المتجر..." : "Loading marketplace..."}>
            <LoadingBlock rows={5} />
          </SurfaceCard>
        </div>
      ) : data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile
              label={ar ? "إجمالي عناصر الكتالوج" : "Catalog Items"}
              value={data.summary.catalogTotal}
              meta={
                ar
                  ? `${data.summary.globalCount} عام · ${data.summary.privateCount} خاص`
                  : `${data.summary.globalCount} global · ${data.summary.privateCount} private`
              }
              icon={<Store className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "العناصر المنشورة" : "Published Items"}
              value={data.summary.publishedCount}
              meta={
                ar
                  ? `${data.summary.featuredCount} مميز · ${data.summary.catalogTotal - data.summary.publishedCount} مسودة`
                  : `${data.summary.featuredCount} featured · ${data.summary.catalogTotal - data.summary.publishedCount} draft`
              }
              tone={data.summary.publishedCount > 0 ? "positive" : "neutral"}
              icon={<Sparkles className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "خوادم MCP الرسمية" : "Official MCP Servers"}
              value={data.summary.officialMcpCount}
              meta={
                ar
                  ? "تُعرض مباشرة في متجر المستخدم"
                  : "Active entries served in marketplace preview"
              }
              icon={<Server className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "تثبيتات المستأجرين" : "Tenant Installations"}
              value={data.summary.installationsTotal}
              meta={
                ar
                  ? `${data.summary.activeInstallationsCount} نشط عبر جميع الأجهزة`
                  : `${data.summary.activeInstallationsCount} enabled across devices`
              }
              tone={data.summary.activeInstallationsCount > 0 ? "positive" : "neutral"}
              icon={<HardDriveDownload className="h-4 w-4" />}
            />
          </div>

          {/* Section Tabs + Search Toolbar */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1">
              {tabs.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <span>{ar ? item.labelAr : item.labelEn}</span>
                    {typeof item.count === "number" ? (
                      <span
                        className={cn(
                          "font-mono text-[11px] tabular-nums",
                          active ? "opacity-90" : "text-muted-foreground",
                        )}
                      >
                        {item.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {tab === "catalog" || tab === "installations" ? (
              <div className="relative w-full lg:w-72">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    tab === "catalog"
                      ? ar
                        ? "بحث في الكتالوج (الاسم، المعرّف، الناشر)..."
                        : "Search catalog by name, slug, publisher..."
                      : ar
                        ? "بحث بالتطبيق أو البريد أو الجهاز..."
                        : "Filter by app, owner email, or device..."
                  }
                  className="h-9 w-full rounded-md border border-input bg-card ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
                />
              </div>
            ) : null}
          </div>

          {tab === "catalog" ? (
            <SurfaceCard
              title={ar ? "عناصر كتالوج المتجر" : "Marketplace Catalog Items"}
              description={
                ar
                  ? `${filteredCatalog.length} عنصر مطابق · تحكم بالنشر والتمييز وتعريفات الأدوات`
                  : `${filteredCatalog.length} matching items · control visibility, publishing, featured status, and tool definitions`
              }
              actions={
                <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-background p-0.5">
                  {filterButtons.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => setFilter(btn.id)}
                      className={cn(
                        "rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0",
                        filter === btn.id
                          ? "bg-card text-foreground fluent-shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {ar ? btn.labelAr : btn.labelEn}
                    </button>
                  ))}
                </div>
              }
            >
              {filteredCatalog.length === 0 ? (
                <div>
                  <EmptyState
                    icon={<Store className="h-5 w-5" />}
                    title={
                      data.catalog.length === 0
                        ? ar
                          ? "لا توجد عناصر في كتالوج المتجر بعد"
                          : "No marketplace catalog items yet"
                        : ar
                          ? "لا توجد عناصر مطابقة للبحث"
                          : "No catalog items match your filter"
                    }
                    {...(data.catalog.length === 0
                      ? {
                          description: ar
                            ? "أضف عنصراً جديداً أو قم بمزامنة خوادم MCP الرسمية لإتاحتها للتحرير والنشر."
                            : "Create your first catalog entry or sync official MCP presets into the database.",
                        }
                      : {})}
                  />
                  {data.catalog.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 pb-8">
                      <button
                        type="button"
                        onClick={() => void handleSeedOfficialMcp()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                      >
                        <Database className="h-3.5 w-3.5" />
                        <span>{ar ? "مزامنة خوادم MCP الرسمية" : "Sync Official MCP Presets"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={openCreateDrawer}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{ar ? "إضافة عنصر" : "New Catalog Item"}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="border-b border-border/70 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "العنصر والناشر" : "Item & Publisher"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "النوع والنقل" : "Type & Transport"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-medium">
                          {ar ? "الأدوات / التثبيتات" : "Tools / Installs"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "الحالة" : "Status"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-medium">
                          {ar ? "إجراءات" : "Actions"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {filteredCatalog.map((item) => {
                        const rowBusy =
                          busyKey === `status:${item.id}` || busyKey === `delete:${item.id}`;
                        return (
                          <tr
                            key={item.id}
                            className="transition-colors hover:bg-accent/40"
                          >
                            <td className="px-4 py-3 align-top">
                              <div className="min-w-0 max-w-md space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-foreground">
                                    {item.name}
                                  </span>
                                  {item.featured ? (
                                    <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500 shrink-0" />
                                  ) : null}
                                  {isSafeHttpsUrl(item.docsUrl) ? (
                                    <a
                                      href={item.docsUrl!}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-muted-foreground hover:text-primary"
                                      title={ar ? "فتح التوثيق" : "Open docs"}
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  ) : null}
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                  <span dir="ltr" className="font-mono">
                                    {item.slug}
                                  </span>
                                  {" · "}
                                  <span>{item.publisher}</span>
                                  {" · "}
                                  <span>{item.category}</span>
                                  {item.visibility === "private" && item.ownerEmail ? (
                                    <>
                                      {" · "}
                                      <span>
                                        {ar ? "خاص: " : "private: "}
                                        {item.ownerEmail}
                                      </span>
                                    </>
                                  ) : null}
                                </p>
                                <p className="line-clamp-2 text-[11px] text-muted-foreground/90">
                                  {item.description}
                                </p>
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <p className="font-medium text-foreground">{item.itemType}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {item.installMode} · {item.recommendedTransport} · {item.authType}
                              </p>
                              {item.localConfig?.packageSpec ? (
                                <p
                                  dir="ltr"
                                  className="mt-0.5 max-w-[220px] truncate font-mono text-[11px] text-muted-foreground"
                                >
                                  {item.localConfig.packageSpec}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 text-end align-top tabular-nums whitespace-nowrap">
                              <p className="font-mono font-medium text-foreground">
                                {item.tools.length}{" "}
                                <span className="font-sans text-[11px] font-normal text-muted-foreground">
                                  {ar ? "أداة" : "tools"}
                                </span>
                              </p>
                              <p className="font-mono text-[11px] text-muted-foreground">
                                {item.installationCount} {ar ? "تثبيت" : "installs"}
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <StatusDot
                                tone={item.isPublished ? "positive" : "neutral"}
                                label={
                                  item.isPublished
                                    ? ar
                                      ? "منشور"
                                      : "Published"
                                    : ar
                                      ? "مسودة"
                                      : "Draft"
                                }
                              />
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {formatRelativeTime(item.updatedAt, ar)}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-end align-top whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleToggleItemStatus(item, {
                                      isPublished: !item.isPublished,
                                    })
                                  }
                                  title={
                                    item.isPublished
                                      ? ar
                                        ? "إلغاء النشر"
                                        : "Unpublish"
                                      : ar
                                        ? "نشر في المتجر"
                                        : "Publish"
                                  }
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-60"
                                >
                                  {item.isPublished ? (
                                    <EyeOff className="h-3 w-3 text-muted-foreground" />
                                  ) : (
                                    <Eye className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                  )}
                                  <span>
                                    {item.isPublished
                                      ? ar
                                        ? "إخفاء"
                                        : "Unpublish"
                                      : ar
                                        ? "نشر"
                                        : "Publish"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleToggleItemStatus(item, { featured: !item.featured })
                                  }
                                  title={ar ? "تبديل التمييز" : "Toggle featured"}
                                  className={cn(
                                    "inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-card hover:bg-accent disabled:opacity-60",
                                    item.featured
                                      ? "text-amber-500"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  <Star
                                    className={cn("h-3.5 w-3.5", item.featured && "fill-amber-500")}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditDrawer(item)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>{ar ? "تعديل" : "Edit"}</span>
                                </button>
                                <InlineConfirmButton
                                  label={ar ? "حذف" : "Delete"}
                                  confirmLabel={ar ? "تأكيد الحذف" : "Confirm"}
                                  destructive
                                  disabled={rowBusy}
                                  onConfirm={() => void handleDeleteItem(item)}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          ) : null}

          {tab === "official-mcp" ? (
            <SurfaceCard
              title={ar ? "معاينة خوادم MCP الرسمية" : "Curated Official MCP Servers"}
              description={
                ar
                  ? "العناصر المعروضة للمستخدمين عبر المسار /v1/marketplace/mcp-servers/preview. أي عنصر مخزن في الكتالوج العام يتحكم بالبيانات والحالة."
                  : "Live servers served to tenant workspaces via /v1/marketplace/mcp-servers/preview. Seeded or custom global mcp-server entries override built-in defaults."
              }
              actions={
                <button
                  type="button"
                  onClick={() => void handleSeedOfficialMcp()}
                  disabled={busyKey === "seed-official"}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-60"
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>{ar ? "استيراد الافتراضيات للكتالوج" : "Seed Built-in Presets"}</span>
                </button>
              }
            >
              {data.officialMcpServers.length === 0 ? (
                <EmptyState
                  icon={<Server className="h-5 w-5" />}
                  title={ar ? "لا توجد خوادم MCP منشورة" : "No published official MCP servers"}
                />
              ) : (
                <div className="divide-y divide-border/60">
                  {data.officialMcpServers.map((server) => {
                    const catalogOverride = catalogBySlug.get(server.id);
                    return (
                      <div
                        key={server.id}
                        className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-foreground">
                              {server.name}
                            </span>
                            {isSafeHttpsUrl(server.docUrl) ? (
                              <a
                                href={server.docUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                              >
                                <span>{ar ? "التوثيق" : "Docs"}</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : null}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            <span dir="ltr" className="font-mono">
                              {server.id}
                            </span>
                            {" · "}
                            <span>{server.vendor}</span>
                            {" · "}
                            <span>{server.category}</span>
                            {" · "}
                            <span>{server.transport}</span>
                            {" · "}
                            <span>
                              {catalogOverride
                                ? ar
                                  ? "مُدار عبر قاعدة البيانات"
                                  : "Managed in DB catalog"
                                : ar
                                  ? "إعداد مدمج افتراضي"
                                  : "Built-in preset"}
                            </span>
                          </p>
                          <p className="text-xs text-muted-foreground">{server.description}</p>
                          <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                            {server.packageOrImage}
                            {server.recommendedEnv.length > 0
                              ? ` · env: ${server.recommendedEnv.join(", ")}`
                              : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusDot
                            tone={server.status === "available-manual" ? "positive" : "warning"}
                            label={
                              server.status === "available-manual"
                                ? ar
                                  ? "متاح"
                                  : "Available"
                                : ar
                                  ? "مرحلة 2"
                                  : "Phase 2"
                            }
                          />
                          {catalogOverride ? (
                            <button
                              type="button"
                              onClick={() => openEditDrawer(catalogOverride)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>{ar ? "تحرير" : "Edit"}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleSeedOfficialMcp()}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>{ar ? "تخصيص بالكتالوج" : "Customize in DB"}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SurfaceCard>
          ) : null}

          {tab === "installations" ? (
            <SurfaceCard
              title={ar ? "تثبيتات التطبيقات وMCP عبر المستأجرين" : "Cross-Tenant Installations"}
              description={
                ar
                  ? "مراقبة التثبيتات وإيقاف التثبيتات المعطوبة أو تقييد مخاطرها. يتم إخفاء جميع الأسرار المشفرة تلقائياً."
                  : "Audit tenant app & MCP installations, toggle runtime or MCP exposure, or remove broken installs. Encrypted secrets are never exposed."
              }
            >
              {filteredInstallations.length === 0 ? (
                <EmptyState
                  icon={<HardDriveDownload className="h-5 w-5" />}
                  title={ar ? "لا توجد تثبيتات حالياً" : "No tenant installations found"}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="border-b border-border/70 text-muted-foreground">
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "التطبيق والمستأجر" : "App & Tenant"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "الجهاز والوضع" : "Device & Mode"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "الأمان والأسرار" : "Policy & Secrets"}
                        </th>
                        <th className="px-4 py-2.5 text-start font-medium">
                          {ar ? "الحالة" : "Health"}
                        </th>
                        <th className="px-4 py-2.5 text-end font-medium">
                          {ar ? "التحكم" : "Controls"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {filteredInstallations.map((inst) => {
                        const rowBusy =
                          busyKey === `inst:${inst.id}` || busyKey === `del-inst:${inst.id}`;
                        return (
                          <tr key={inst.id} className="transition-colors hover:bg-accent/40">
                            <td className="px-4 py-3 align-top">
                              <p dir="ltr" className="font-mono font-semibold text-foreground rtl:text-right">
                                {inst.appId}
                              </p>
                              <p className="text-[11px] text-muted-foreground">{inst.ownerEmail}</p>
                              {inst.endpointUrl ? (
                                <p
                                  dir="ltr"
                                  className="mt-0.5 max-w-[220px] truncate font-mono text-[11px] text-muted-foreground"
                                >
                                  {inst.endpointUrl}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <p className="font-medium text-foreground">{inst.deviceName}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {inst.deviceStatus} · {inst.installMode} ·{" "}
                                <span className="tabular-nums">
                                  {inst.discoveredToolCount} {ar ? "أداة" : "tools"}
                                </span>
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={ar ? "مستوى المخاطرة" : "Default risk"}
                                  disabled={rowBusy}
                                  value={inst.defaultRisk}
                                  onChange={(e) =>
                                    void handleUpdateInstallation(inst, {
                                      defaultRisk: e.target.value as MarketplaceRiskLevel,
                                    })
                                  }
                                  className="h-7 rounded border border-input bg-card px-2 text-[11px] text-foreground focus:border-ring focus:outline-none"
                                >
                                  <option value="read">read</option>
                                  <option value="write">write</option>
                                  <option value="destructive">destructive</option>
                                  <option value="privileged">privileged</option>
                                </select>
                              </div>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {inst.authMode}
                                {inst.hasAuthSecrets ? " · auth-secret" : ""}
                                {inst.hasEnvSecrets ? " · env-secret" : ""}
                                {inst.envKeysCount > 0 ? ` · ${inst.envKeysCount} env` : ""}
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <StatusDot
                                tone={
                                  !inst.enabled
                                    ? "neutral"
                                    : inst.lastError
                                      ? "danger"
                                      : "positive"
                                }
                                label={
                                  inst.enabled ? inst.status : ar ? "معطّل" : "disabled"
                                }
                              />
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {formatRelativeTime(inst.updatedAt, ar)}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-end align-top whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleUpdateInstallation(inst, {
                                      enabled: !inst.enabled,
                                    })
                                  }
                                  className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-60"
                                >
                                  {inst.enabled
                                    ? ar
                                      ? "تعطيل"
                                      : "Disable"
                                    : ar
                                      ? "تفعيل"
                                      : "Enable"}
                                </button>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleUpdateInstallation(inst, {
                                      exposeViaMcp: !inst.exposeViaMcp,
                                    })
                                  }
                                  className={cn(
                                    "inline-flex h-7 items-center rounded-md border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-60",
                                    inst.exposeViaMcp
                                      ? "border-primary/40 bg-primary/10 text-primary"
                                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {inst.exposeViaMcp ? "MCP On" : "MCP Off"}
                                </button>
                                <InlineConfirmButton
                                  label={ar ? "إزالة" : "Remove"}
                                  confirmLabel={ar ? "تأكيد" : "Confirm"}
                                  destructive
                                  disabled={rowBusy}
                                  onConfirm={() => void handleDeleteInstallation(inst)}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          ) : null}

          {tab === "skills-feed" ? (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <SurfaceCard
                  title={ar ? "ذاكرة فهرس skills.sh" : "skills.sh Registry Cache"}
                  description={
                    ar
                      ? "تخزين مؤقت للبحث وتفاصيل SKILL.md لمدة 10 دقائق لتقليل الضغط على واجهة skills.sh."
                      : "In-memory 10-minute cache for skills.sh search queries and SKILL.md security details."
                  }
                  actions={
                    <button
                      type="button"
                      disabled={busyKey === "clear-cache"}
                      onClick={() => void handleClearSkillsCache()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-60"
                    >
                      <RefreshCw
                        className={cn(
                          "h-3.5 w-3.5",
                          busyKey === "clear-cache" && "animate-spin",
                        )}
                      />
                      <span>{ar ? "مسح الذاكرة المؤقتة" : "Clear Registry Cache"}</span>
                    </button>
                  }
                >
                  <dl className="divide-y divide-border/60 text-xs">
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="flex items-center gap-2 text-muted-foreground">
                        <Layers className="h-3.5 w-3.5" />
                        <span>{ar ? "استعلامات الكتالوج المخزنة" : "Cached Catalog Queries"}</span>
                      </dt>
                      <dd className="font-mono font-semibold tabular-nums text-foreground">
                        {data.skillsFeed.catalogEntries}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="flex items-center gap-2 text-muted-foreground">
                        <Globe className="h-3.5 w-3.5" />
                        <span>{ar ? "تفاصيل المهارات المخزنة" : "Cached Skill Details"}</span>
                      </dt>
                      <dd className="font-mono font-semibold tabular-nums text-foreground">
                        {data.skillsFeed.detailEntries}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="text-muted-foreground">
                        {ar ? "آخر مسح يدوي" : "Last Manual Cache Clear"}
                      </dt>
                      <dd className="text-foreground">
                        {data.skillsFeed.lastClearedAt
                          ? formatRelativeTime(data.skillsFeed.lastClearedAt, ar)
                          : ar
                            ? "لم يُمسح بعد"
                            : "Never cleared"}
                      </dd>
                    </div>
                  </dl>
                </SurfaceCard>

                <SurfaceCard
                  title={ar ? "اعتماد السجل الخارجي والأمان" : "Upstream Credentials & Safeguards"}
                  description={
                    ar
                      ? "حالة متغيرات الاعتماد الخاصة بمزود skills.sh وضوابط التحقق من الروابط."
                      : "Credential presence for skills.sh upstream requests and active SSRF/HTTPS enforcement."
                  }
                >
                  <dl className="divide-y divide-border/60 text-xs">
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="font-mono text-muted-foreground">SKILLS_SH_API_TOKEN</dt>
                      <dd>
                        <StatusDot
                          tone={data.skillsFeed.skillsApiTokenConfigured ? "positive" : "neutral"}
                          label={
                            data.skillsFeed.skillsApiTokenConfigured
                              ? ar
                                ? "مُعدّ"
                                : "Configured"
                              : ar
                                ? "اختياري (عام)"
                                : "Optional (Public)"
                          }
                        />
                      </dd>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="font-mono text-muted-foreground">VERCEL_OIDC_TOKEN</dt>
                      <dd>
                        <StatusDot
                          tone={data.skillsFeed.vercelOidcConfigured ? "positive" : "neutral"}
                          label={
                            data.skillsFeed.vercelOidcConfigured
                              ? ar
                                ? "مُعدّ"
                                : "Configured"
                              : ar
                                ? "غير مضبوط"
                                : "Unset"
                          }
                        />
                      </dd>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3">
                      <dt className="flex items-center gap-2 text-muted-foreground">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>{ar ? "حماية SSRF و HTTPS للروابط" : "HTTPS & SSRF URL Validation"}</span>
                      </dt>
                      <dd className="font-medium text-emerald-700 dark:text-emerald-300">
                        {ar ? "مفعّلة" : "Enforced"}
                      </dd>
                    </div>
                  </dl>
                </SurfaceCard>
              </div>

              <SurfaceCard
                title={ar ? "اختبار نشر المهارات من المتجر إلى الجهاز" : "Test Skill Deploy to Device"}
                description={
                  ar
                    ? "تشغيل دورة النشر الحقيقية عبر نفق MCP من المتجر إلى الأجهزة المتصلة والتحقق من استجابة الوكيل."
                    : "Run live marketplace skill check, install, update, or removal across target fleet devices and inspect agent dispatch output."
                }
                actions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { name: "docker", source: "modelcontextprotocol/servers" },
                      { name: "computer-use", source: "anthropics/anthropic-quickstarts" },
                      { name: "git-workflows", source: "github/copilot-skills" },
                    ].map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setTestSkillName(preset.name);
                          setTestSource(preset.source);
                        }}
                        className="rounded border border-border bg-card px-2 py-1 font-mono text-[11px] text-foreground hover:bg-accent"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                }
              >
                <form onSubmit={handleRunSkillDeployTest} className="p-4 space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        {ar ? "العملية" : "Operation"}
                      </label>
                      <select
                        value={testOperation}
                        onChange={(e) =>
                          setTestOperation(
                            e.target.value as "check" | "install" | "update" | "remove",
                          )
                        }
                        className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                      >
                        <option value="check">check (skills.check · read)</option>
                        <option value="install">install (skills.install · write)</option>
                        <option value="update">update (skills.update · write)</option>
                        <option value="remove">remove (skills.uninstall · destructive)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        {ar ? "اسم المهارة *" : "Skill Name *"}
                      </label>
                      <input
                        type="text"
                        required={testOperation !== "check"}
                        dir="ltr"
                        value={testSkillName}
                        onChange={(e) => setTestSkillName(e.target.value)}
                        placeholder="docker"
                        className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        {ar ? "المصدر (owner/repo)" : "Source (owner/repo)"}
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={testSource}
                        onChange={(e) => setTestSource(e.target.value)}
                        placeholder="modelcontextprotocol/servers"
                        className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        {ar ? "رابط SKILL.md (اختياري HTTPS)" : "Source HTTPS URL (optional)"}
                      </label>
                      <input
                        type="url"
                        dir="ltr"
                        value={testSourceUrl}
                        onChange={(e) => setTestSourceUrl(e.target.value)}
                        placeholder="https://raw.githubusercontent.com/..."
                        className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-foreground">
                      {ar ? "محتوى SKILL.md للاختبار المباشر" : "Inline SKILL.md Payload (optional)"}
                    </label>
                    <textarea
                      rows={3}
                      dir="ltr"
                      value={testContent}
                      onChange={(e) => setTestContent(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">
                        {ar
                          ? `الأجهزة المستهدفة (${testDeviceIds.length} محدد)`
                          : `Target Devices (${testDeviceIds.length} selected)`}
                      </span>
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={testUseCli}
                            onChange={(e) => setTestUseCli(e.target.checked)}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          <span>{ar ? "استخدام npx skills CLI" : "Prefer npx skills CLI"}</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={testOverwrite}
                            onChange={(e) => setTestOverwrite(e.target.checked)}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          <span>{ar ? "استبدال الموجود" : "Overwrite existing"}</span>
                        </label>
                      </div>
                    </div>

                    {(data.devices ?? []).length === 0 ? (
                      <div className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                        {ar
                          ? "لا توجد أجهزة مسجلة في المنصة بعد."
                          : "No enrolled devices found in the platform yet."}
                      </div>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {(data.devices ?? []).map((dev) => {
                          const checked = testDeviceIds.includes(dev.id);
                          const ready = dev.status === "online" && dev.liveTunnelConnected;
                          return (
                            <label
                              key={dev.id}
                              className={cn(
                                "flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 text-xs transition-colors",
                                checked
                                  ? "border-primary bg-primary/5"
                                  : "border-border bg-card hover:bg-accent/50",
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTestDevice(dev.id)}
                                className="mt-0.5 h-3.5 w-3.5 accent-primary"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-semibold text-foreground">
                                    {dev.name}
                                  </span>
                                  <StatusDot
                                    tone={ready ? "positive" : "neutral"}
                                    label={
                                      ready
                                        ? ar
                                          ? "نفق حي"
                                          : "Live"
                                        : dev.status === "online"
                                          ? ar
                                            ? "بلا نفق"
                                            : "No WS"
                                          : dev.status
                                    }
                                  />
                                </div>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {dev.ownerEmail} · {dev.platform} · {dev.policyMode}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-[11px] text-muted-foreground">
                      {ar
                        ? "يستخدم نقطة النهاية /v1/admin/marketplace/skills/test-deploy عبر منسق النفق."
                        : "Dispatches via /v1/admin/marketplace/skills/test-deploy through the device relay."}
                    </span>
                    <button
                      type="submit"
                      disabled={busyKey === "test-skill-deploy" || (data.devices ?? []).length === 0}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {busyKey === "test-skill-deploy" ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {busyKey === "test-skill-deploy"
                          ? ar
                            ? "جارٍ تنفيذ الاختبار..."
                            : "Running Test..."
                          : ar
                            ? "تنفيذ اختبار النشر"
                            : "Run Skill Deploy Test"}
                      </span>
                    </button>
                  </div>
                </form>

                {testResult ? (
                  <div className="border-t border-border/70 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 font-semibold text-foreground">
                        <Terminal className="h-3.5 w-3.5 text-primary" />
                        <span>
                          {ar ? "نتائج الاختبار" : "Execution Results"} ·{" "}
                          <span className="font-mono">{testResult.operation}</span> ·{" "}
                          <span className="font-mono">{testResult.skillName || "(all)"}</span>
                        </span>
                      </div>
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatRelativeTime(testResult.testedAt, ar)}
                      </span>
                    </div>
                    <div className="divide-y divide-border/60 rounded-md border border-border bg-card">
                      {testResult.results.map((item) => (
                        <div key={item.deviceId} className="p-3 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-foreground">
                                {item.deviceName}
                              </span>
                              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                {item.deviceId}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 tabular-nums">
                              {item.methodUsed ? (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {item.methodUsed}
                                </span>
                              ) : null}
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {item.durationMs}ms
                              </span>
                              <StatusDot
                                tone={
                                  item.ok
                                    ? "positive"
                                    : item.status === "offline"
                                      ? "warning"
                                      : "danger"
                                }
                                label={item.status}
                              />
                            </div>
                          </div>
                          {item.error ? (
                            <p dir="ltr" className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                              error: {item.error}
                            </p>
                          ) : null}
                          {item.output ? (
                            <pre
                              dir="ltr"
                              className="max-h-36 overflow-auto rounded bg-background p-2 font-mono text-[11px] text-foreground"
                            >
                              {JSON.stringify(item.output, null, 2)}
                            </pre>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </SurfaceCard>
            </div>
          ) : null}
        </>
      ) : null}

      <MarketplaceItemDrawer
        open={drawerOpen}
        ar={ar}
        mode={drawerMode}
        item={selectedItem}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => void loadData()}
      />
    </div>
  );
}
