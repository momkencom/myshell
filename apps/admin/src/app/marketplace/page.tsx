"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  Edit,
  Globe,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Wrench,
  X,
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
import {
  MarketplaceToolBuilder,
  serializeVisualTools,
  toVisualToolDraft,
  type VisualToolDraft,
} from "@/components/marketplace-tool-builder";
import { adminFetch } from "@/lib/admin-types";
import { formatDateTime } from "@/lib/utils";

interface MarketplaceToolRecord {
  id: string;
  actionKey?: string | null;
  name: string;
  labelAr?: string | null;
  description: string;
  descriptionAr?: string | null;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson?: Record<string, unknown>;
}

interface MarketplaceAppRecord {
  id: string;
  slug: string;
  name: string;
  publisher?: string;
  category: string;
  description: string;
  docsUrl?: string | null;
  protocolsJson?: string[];
  authMethodsJson?: string[];
  capabilitiesJson?: string[];
  featured?: boolean;
  recommendedTransport?: string;
  authType: string;
  authHeaderName?: string | null;
  baseUrl: string;
  isPublished: boolean;
  oauthReady?: boolean;
  requiresOAuthReady?: boolean;
  iconUrl?: string;
  itemType?: "agent" | "mcp-server" | "skill" | "extension";
  installMode?: "local-device" | "remote-mcp" | "agent-bundle" | "skill-bundle";
  localConfigJson?: Record<string, unknown> | null;
  instructionsMarkdown?: string | null;
  promptsJson?: unknown[];
  resourcesJson?: unknown[];
  createdAt: string;
  updatedAt: string;
  tools: MarketplaceToolRecord[];
}

interface ProbeResponsePayload {
  appId: string;
  targetBaseUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number;
  contentType?: string;
  error?: string;
  toolsCount: number;
  authType: string;
  checkedAt: string;
}

const AUTH_METHOD_OPTIONS = [
  { id: "oauth2", en: "OAuth 2.0", ar: "OAuth 2.0" },
  { id: "token", en: "Bearer / Token", ar: "رمز الوصول" },
  { id: "api_key", en: "API Key Header", ar: "مفتاح API" },
  { id: "basic", en: "HTTP Basic", ar: "مصادقة Basic" },
  { id: "none", en: "Public / None", ar: "عام بدون مفتاح" },
];

export default function AdminMarketplacePage() {
  const { ar, refreshNonce } = useAdmin();
  const [apps, setApps] = useState<MarketplaceAppRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncingOfficial, setSyncingOfficial] = useState(false);

  // Filters
  const [search, setSearch] = useState("");
  const [itemTypeFilter, setItemTypeFilter] = useState<"all" | "agent" | "mcp-server" | "skill" | "extension">("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "draft">("all");

  // Editor state
  const [editingApp, setEditingApp] = useState<MarketplaceAppRecord | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [publisher, setPublisher] = useState("MyShell");
  const [category, setCategory] = useState("AI & Developer Tools");
  const [description, setDescription] = useState("");
  const [docsUrl, setDocsUrl] = useState("");
  const [itemType, setItemType] = useState<"agent" | "mcp-server" | "skill" | "extension">("mcp-server");
  const [installMode, setInstallMode] = useState<"local-device" | "remote-mcp" | "agent-bundle" | "skill-bundle">("remote-mcp");
  const [localConfigText, setLocalConfigText] = useState("");
  const [instructionsMarkdown, setInstructionsMarkdown] = useState("");
  const [promptsJsonText, setPromptsJsonText] = useState("[]");
  const [resourcesJsonText, setResourcesJsonText] = useState("[]");
  const [authType, setAuthType] = useState("bearer_token");
  const [authHeaderName, setAuthHeaderName] = useState("X-API-Key");
  const [authMethods, setAuthMethods] = useState<string[]>(["token"]);
  const [protocols, setProtocols] = useState<string[]>(["rest", "mcp"]);
  const [recommendedTransport, setRecommendedTransport] = useState("direct-http");
  const [featured, setFeatured] = useState(true);
  const [baseUrl, setBaseUrl] = useState("");
  const [isPublished, setIsPublished] = useState(false);
  const [iconUrl, setIconUrl] = useState("");
  const [visualTools, setVisualTools] = useState<VisualToolDraft[]>([]);
  const [saving, setSaving] = useState(false);

  // Live probe state
  const [probingApp, setProbingApp] = useState<MarketplaceAppRecord | null>(null);
  const [probeData, setProbeData] = useState<ProbeResponsePayload | null>(null);
  const [probing, setProbing] = useState(false);

  // OpenAPI import state
  const [showOpenApiImport, setShowOpenApiImport] = useState(false);
  const [openApiMode, setOpenApiMode] = useState<"url" | "json">("url");
  const [openApiUrl, setOpenApiUrl] = useState("");
  const [openApiJson, setOpenApiJson] = useState("");
  const [importingOpenApi, setImportingOpenApi] = useState(false);

  const loadApps = async () => {
    setLoading(true);
    const res = await adminFetch<{ apps: MarketplaceAppRecord[] }>("/v1/admin/marketplace-catalog");
    if (res.ok) setApps(res.data.apps ?? []);
    else toast.error(res.error);
    setLoading(false);
  };

  useEffect(() => {
    void loadApps();
  }, [refreshNonce]);

  const categories = useMemo(() => {
    const set = new Set(apps.map((a) => a.category).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [apps]);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      const appType = app.itemType ?? "mcp-server";
      if (itemTypeFilter !== "all" && appType !== itemTypeFilter) return false;
      if (categoryFilter !== "all" && app.category !== categoryFilter) return false;
      if (statusFilter === "published" && !app.isPublished) return false;
      if (statusFilter === "draft" && app.isPublished) return false;
      if (!q) return true;
      const haystack = [
        app.name,
        app.slug,
        app.category,
        app.publisher ?? "",
        app.baseUrl,
        appType,
        app.installMode ?? "remote-mcp",
        ...app.tools.map((t) => t.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [apps, search, itemTypeFilter, categoryFilter, statusFilter]);

  const totalToolsCount = useMemo(
    () => apps.reduce((sum, app) => sum + app.tools.length, 0),
    [apps],
  );
  const publishedCount = useMemo(
    () => apps.filter((app) => app.isPublished).length,
    [apps],
  );

  const handleSyncOfficialCatalog = async () => {
    setSyncingOfficial(true);
    const res = await adminFetch<{ ok: boolean; appsAdded: number; toolsAdded: number }>(
      "/v1/admin/marketplace-catalog/sync-official",
      { method: "POST" },
    );
    setSyncingOfficial(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تمت مزامنة الكتالوج الرسمي (+${res.data.appsAdded} تطبيق، +${res.data.toolsAdded} أداة)`
        : `Official catalog synced (+${res.data.appsAdded} apps, +${res.data.toolsAdded} tools)`,
    );
    void loadApps();
  };

  const openCreateModal = () => {
    setIsCreating(true);
    setEditingApp(null);
    setSlug("");
    setName("");
    setPublisher("MyShell");
    setCategory("developer-tools");
    setDescription("");
    setDocsUrl("");
    setAuthType("bearer_token");
    setAuthHeaderName("X-API-Key");
    setAuthMethods(["token"]);
    setProtocols(["rest", "mcp"]);
    setRecommendedTransport("direct-http");
    setFeatured(true);
    setBaseUrl("https://api.example.com");
    setItemType("mcp-server");
    setInstallMode("remote-mcp");
    setLocalConfigText("");
    setInstructionsMarkdown("");
    setPromptsJsonText("[]");
    setResourcesJsonText("[]");
    setIsPublished(false);
    setIconUrl("");
    setShowOpenApiImport(false);
    setVisualTools([
      {
        name: "execute_action",
        labelAr: "تنفيذ إجراء",
        description: "Execute action on upstream service",
        descriptionAr: "تنفيذ إجراء على الخدمة المرتبطة",
        method: "POST",
        path: "/v1/execute",
        riskLevel: "write",
        parameters: [
          {
            key: "prompt",
            type: "string",
            required: true,
            description: "Input payload or command parameter",
          },
        ],
      },
    ]);
  };

  const openEditModal = (app: MarketplaceAppRecord) => {
    setIsCreating(false);
    setEditingApp(app);
    setSlug(app.slug);
    setName(app.name);
    setPublisher(app.publisher || "MyShell");
    setCategory(app.category);
    setDescription(app.description);
    setDocsUrl(app.docsUrl ?? "");
    setItemType(app.itemType ?? "mcp-server");
    setInstallMode(app.installMode ?? "remote-mcp");
    setLocalConfigText(app.localConfigJson ? JSON.stringify(app.localConfigJson, null, 2) : "");
    setInstructionsMarkdown(app.instructionsMarkdown ?? "");
    setPromptsJsonText(JSON.stringify(Array.isArray(app.promptsJson) ? app.promptsJson : [], null, 2));
    setResourcesJsonText(JSON.stringify(Array.isArray(app.resourcesJson) ? app.resourcesJson : [], null, 2));
    setAuthType(app.authType);
    setAuthHeaderName(app.authHeaderName || "X-API-Key");
    setAuthMethods(
      Array.isArray(app.authMethodsJson) && app.authMethodsJson.length > 0
        ? app.authMethodsJson
        : [app.authType === "oauth2" || app.authType === "github_app" ? "oauth2" : "token"],
    );
    setProtocols(
      Array.isArray(app.protocolsJson) && app.protocolsJson.length > 0
        ? app.protocolsJson
        : ["rest", "mcp"],
    );
    setRecommendedTransport(app.recommendedTransport || "direct-http");
    setFeatured(Boolean(app.featured));
    setBaseUrl(app.baseUrl);
    setIsPublished(app.isPublished);
    setIconUrl(app.iconUrl ?? "");
    setVisualTools(app.tools.map((t) => toVisualToolDraft(t)));
    setShowOpenApiImport(false);
  };

  const handleImportOpenApi = async () => {
    const payload =
      openApiMode === "url" ? { url: openApiUrl.trim() } : { spec: openApiJson.trim() };
    if (openApiMode === "url" && !openApiUrl.trim()) {
      toast.error(ar ? "أدخل رابط OpenAPI بصيغة HTTPS" : "Enter an HTTPS OpenAPI URL");
      return;
    }
    if (openApiMode === "json" && !openApiJson.trim()) {
      toast.error(ar ? "الصق مواصفة OpenAPI بصيغة JSON" : "Paste an OpenAPI JSON specification");
      return;
    }
    setImportingOpenApi(true);
    const res = await adminFetch<{
      ok: boolean;
      spec?: {
        name: string;
        description: string;
        baseUrl: string;
        sourceSpecVersion: string;
        truncatedTools: boolean;
        tools: Array<{
          name: string;
          description: string;
          method: string;
          path: string;
          riskLevel: string;
          parametersSchemaJson: Record<string, unknown>;
        }>;
      };
    }>("/v1/admin/marketplace-catalog/import-openapi", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setImportingOpenApi(false);
    if (!res.ok || !res.data.spec) {
      toast.error(res.ok ? "OpenAPI import failed" : res.error);
      return;
    }
    const spec = res.data.spec;
    if (spec.name && (!name.trim() || isCreating)) setName(spec.name);
    if (spec.name && isCreating && !slug.trim()) {
      const derivedSlug = spec.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 48);
      if (derivedSlug) setSlug(derivedSlug);
    }
    if (spec.baseUrl) setBaseUrl(spec.baseUrl);
    if (spec.description && !description.trim()) setDescription(spec.description);
    setVisualTools(spec.tools.map((t) => toVisualToolDraft(t)));
    setShowOpenApiImport(false);
    toast.success(
      ar
        ? `تم استيراد ${spec.tools.length} أداة من OpenAPI ${spec.sourceSpecVersion}${spec.truncatedTools ? " (الحد الأقصى 50)" : ""}`
        : `Imported ${spec.tools.length} tools from OpenAPI ${spec.sourceSpecVersion}${spec.truncatedTools ? " (capped at 50)" : ""}`,
    );
  };

  const toggleAuthMethod = (methodId: string) => {
    setAuthMethods((prev) =>
      prev.includes(methodId)
        ? prev.length > 1
          ? prev.filter((item) => item !== methodId)
          : prev
        : [...prev, methodId],
    );
  };

  const toggleProtocol = (proto: string) => {
    setProtocols((prev) =>
      prev.includes(proto)
        ? prev.length > 1
          ? prev.filter((item) => item !== proto)
          : prev
        : [...prev, proto],
    );
  };

  const handleSaveApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug.trim() || !name.trim() || !baseUrl.trim()) {
      toast.error(ar ? "المعرف والاسم والرابط الأساسي حقول مطلوبة" : "Slug, name, and base URL are required");
      return;
    }

    let parsedLocalConfig: Record<string, unknown> | null = null;
    if (localConfigText.trim()) {
      try {
        parsedLocalConfig = JSON.parse(localConfigText) as Record<string, unknown>;
      } catch {
        toast.error(ar ? "صيغة JSON لإعداد الخادم المحلي غير صالحة" : "Invalid Local Config JSON");
        return;
      }
    }
    let parsedPrompts: unknown[] = [];
    if (promptsJsonText.trim()) {
      try {
        const val = JSON.parse(promptsJsonText);
        if (!Array.isArray(val)) throw new Error("not-array");
        parsedPrompts = val;
      } catch {
        toast.error(ar ? "يجب أن تكون الأوامر مصفوفة JSON صالحة" : "Prompts must be a valid JSON array");
        return;
      }
    }
    let parsedResources: unknown[] = [];
    if (resourcesJsonText.trim()) {
      try {
        const val = JSON.parse(resourcesJsonText);
        if (!Array.isArray(val)) throw new Error("not-array");
        parsedResources = val;
      } catch {
        toast.error(ar ? "يجب أن تكون الموارد مصفوفة JSON صالحة" : "Resources must be a valid JSON array");
        return;
      }
    }

    setSaving(true);
    const serializedTools = serializeVisualTools(visualTools);
    const payload = {
      slug: slug.trim(),
      name: name.trim(),
      publisher: publisher.trim() || "MyShell",
      category: category.trim(),
      description: description.trim(),
      docsUrl: docsUrl.trim() || null,
      itemType,
      installMode,
      localConfig: parsedLocalConfig,
      instructionsMarkdown: instructionsMarkdown.trim() || null,
      prompts: parsedPrompts,
      resources: parsedResources,
      protocols,
      authMethods,
      featured,
      recommendedTransport,
      authType,
      authHeaderName: authType === "api_key" ? authHeaderName.trim() || "X-API-Key" : null,
      baseUrl: baseUrl.trim(),
      isPublished,
      iconUrl: iconUrl.trim() || undefined,
      tools: serializedTools,
    };

    const endpoint = isCreating
      ? "/v1/admin/marketplace-catalog"
      : `/v1/admin/marketplace-catalog/${editingApp?.id}`;
    const method = isCreating ? "POST" : "PUT";

    const res = await adminFetch<{ ok: boolean; error?: string }>(endpoint, {
      method,
      body: JSON.stringify(payload),
    });
    setSaving(false);
    if (!res.ok) {
      toast.error(
        res.error === "oauth-not-configured-before-publish"
          ? ar
            ? "لا يمكن نشر تطبيق OAuth / GitHub App قبل إعداد بياناته في صفحة التكاملات ← مزودو OAuth"
            : "Configure OAuth / GitHub App credentials in Integrations → OAuth Providers before publishing"
          : res.error,
      );
      return;
    }
    toast.success(
      isCreating
        ? isPublished
          ? ar
            ? "تم إنشاء التطبيق ونشره في المتجر بنجاح"
            : "Successfully created and published app"
          : ar
            ? "تم حفظ التطبيق كمسودة بنجاح"
            : "Saved app as draft"
        : ar
          ? "تم تحديث التطبيق بنجاح"
          : "Successfully updated app",
    );
    setEditingApp(null);
    setIsCreating(false);
    void loadApps();
  };

  const handleTogglePublish = async (app: MarketplaceAppRecord) => {
    setBusyId(app.id);
    const nextPublished = !app.isPublished;
    const res = await adminFetch(`/v1/admin/marketplace-catalog/${encodeURIComponent(app.id)}/publish`, {
      method: "PATCH",
      body: JSON.stringify({ isPublished: nextPublished }),
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(
        res.error === "oauth-not-configured-before-publish"
          ? ar
            ? "لا يمكن النشر قبل إعداد بيانات OAuth / GitHub App في صفحة التكاملات"
            : "Configure OAuth / GitHub App credentials in Integrations first"
          : res.error,
      );
      return;
    }
    toast.success(
      nextPublished
        ? ar
          ? `تم نشر التطبيق ${app.name}`
          : `Published ${app.name} to marketplace`
        : ar
          ? `تم إلغاء نشر التطبيق ${app.name}`
          : `Unpublished ${app.name}`,
    );
    void loadApps();
  };

  const handleDeleteApp = async (app: MarketplaceAppRecord) => {
    setBusyId(app.id);
    const res = await adminFetch(`/v1/admin/marketplace-catalog/${encodeURIComponent(app.id)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(ar ? `تم حذف التطبيق ${app.name}` : `Deleted ${app.name}`);
    void loadApps();
  };

  const handleProbeEndpoint = async (app: MarketplaceAppRecord) => {
    setProbingApp(app);
    setProbing(true);
    setProbeData(null);
    const res = await adminFetch<ProbeResponsePayload>(
      `/v1/admin/marketplace-catalog/${encodeURIComponent(app.id)}/probe`,
      { method: "POST" },
    );
    if (res.ok) {
      setProbeData(res.data);
      if (res.data.reachable) {
        toast.success(
          ar
            ? `الاتصال ناجح (${res.data.httpStatus ?? "OK"} · ${res.data.latencyMs}ms)`
            : `Reachable (HTTP ${res.data.httpStatus ?? "OK"} · ${res.data.latencyMs}ms)`,
        );
      } else {
        toast.error(
          ar
            ? `فشل الاتصال: ${res.data.error ?? res.data.httpStatus ?? "unreachable"}`
            : `Probe failed: ${res.data.error ?? res.data.httpStatus ?? "unreachable"}`,
        );
      }
    } else {
      setProbeData({
        appId: app.id,
        targetBaseUrl: app.baseUrl,
        reachable: false,
        httpStatus: null,
        latencyMs: 0,
        error: res.error,
        toolsCount: app.tools.length,
        authType: app.authType,
        checkedAt: new Date().toISOString(),
      });
      toast.error(res.error);
    }
    setProbing(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "سوق التطبيقات والربط" : "Dynamic App Marketplace"}
        title={ar ? "إدارة كتالوج تطبيقات المتجر والنشر" : "Marketplace Catalog & Publishing Control"}
        description={
          ar
            ? "إدارة التطبيقات الرسمية والمخصصة، وبناء أدوات MCP مرئياً، واستيراد OpenAPI وفحص نقاط النهاية مباشرة من قاعدة البيانات."
            : "Author marketplace integrations visually, import OpenAPI schemas, probe live endpoints, and govern publication from SQLite."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingOfficial}
              onClick={() => void handleSyncOfficialCatalog()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingOfficial ? "animate-spin" : ""}`} />
              <span>{ar ? "مزامنة الكتالوج الرسمي" : "Sync Official Catalog"}</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>{ar ? "إضافة تطبيق جديد" : "Create Marketplace App"}</span>
            </button>
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <KpiTile
          label={ar ? "تطبيقات الكتالوج" : "Catalog Applications"}
          value={apps.length}
          meta={ar ? "مخزنة بالكامل في SQLite" : "Database-backed catalog"}
          icon={<Layers className="h-4 w-4" />}
        />
        <KpiTile
          label={ar ? "التطبيقات المنشورة" : "Published"}
          value={publishedCount}
          meta={ar ? `${apps.length - publishedCount} مسودة` : `${apps.length - publishedCount} drafts`}
          tone="positive"
          icon={<Globe className="h-4 w-4" />}
        />
        <KpiTile
          label={ar ? "إجمالي الأدوات" : "Registered Tools"}
          value={totalToolsCount}
          meta={ar ? "مكتشفة عبر بوابات MCP" : "Exposed to MCP gateways"}
          icon={<Wrench className="h-4 w-4" />}
        />
      </div>

      {(isCreating || editingApp) && (
        <SurfaceCard
          title={
            isCreating
              ? ar
                ? "إنشاء تطبيق جديد في المتجر"
                : "Create New Marketplace App"
              : ar
                ? `تعديل التطبيق — ${editingApp?.name}`
                : `Edit App — ${editingApp?.name}`
          }
          description={
            ar
              ? "اضبط بيانات التطبيق والمصادقة ثم أنشئ الأدوات مرئياً أو عبر OpenAPI."
              : "Configure app metadata, authentication methods, and visual MCP tool definitions."
          }
          actions={
            <button
              type="button"
              onClick={() => {
                setIsCreating(false);
                setEditingApp(null);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          }
        >
          <form onSubmit={handleSaveApp} className="space-y-5 p-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "معرف الرابط (Slug)" : "Slug (URL identifier)"}
                </label>
                <input
                  type="text"
                  required
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="github"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "اسم التطبيق" : "App Name"}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="GitHub Integration"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الناشر" : "Publisher"}
                </label>
                <input
                  type="text"
                  value={publisher}
                  onChange={(e) => setPublisher(e.target.value)}
                  placeholder="MyShell"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "التصنيف" : "Category"}
                </label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="developer-tools"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "المصادقة الأساسية" : "Primary Auth Type"}
                </label>
                <select
                  value={authType}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setAuthType(nextType);
                    if (nextType === "oauth2" || nextType === "github_app") {
                      if (!authMethods.includes("oauth2")) {
                        setAuthMethods((prev) => ["oauth2", ...prev]);
                      }
                    }
                  }}
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="oauth2">OAuth 2.0 (Official Managed)</option>
                  <option value="github_app">GitHub App (Installation)</option>
                  <option value="bearer_token">Bearer Token</option>
                  <option value="api_key">API Key Header</option>
                  <option value="basic">HTTP Basic</option>
                  <option value="none">None / Public</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "النقل الموصى به" : "Recommended Transport"}
                </label>
                <select
                  value={recommendedTransport}
                  onChange={(e) => setRecommendedTransport(e.target.value)}
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="direct-http">{ar ? "اتصال HTTP مباشر" : "Direct HTTP"}</option>
                  <option value="device-tunnel">{ar ? "عبر نفق الجهاز" : "Device Agent Tunnel"}</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "رابط نقطة النهاية الأساسي (Base URL)" : "Base Endpoint URL"}
                </label>
                <input
                  type="url"
                  required
                  dir="ltr"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.github.com"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {authType === "api_key" && (
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "اسم ترويسة المفتاح" : "API Key Header Name"}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={authHeaderName}
                    onChange={(e) => setAuthHeaderName(e.target.value)}
                    placeholder="X-API-Key"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                  />
                </div>
              )}

              <div className={authType === "api_key" ? "" : "sm:col-span-2"}>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "رابط التوثيق (اختياري)" : "Documentation URL (optional)"}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={docsUrl}
                  onChange={(e) => setDocsUrl(e.target.value)}
                  placeholder="https://docs.example.com"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "البروتوكولات المدعومة" : "Supported Protocols"}
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  {["rest", "mcp"].map((proto) => {
                    const active = protocols.includes(proto);
                    return (
                      <button
                        key={proto}
                        type="button"
                        onClick={() => toggleProtocol(proto)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium uppercase whitespace-nowrap shrink-0 ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {proto}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الوصف" : "Description"}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Connect repositories, issues, and pull requests..."
                  className="mt-1 w-full rounded-md border border-input bg-background p-2.5 text-xs text-foreground"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "طرق الربط المتاحة للمستخدمين" : "Allowed User Connect Methods"}
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {AUTH_METHOD_OPTIONS.map((opt) => {
                    const active = authMethods.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleAuthMethod(opt.id)}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {ar ? opt.ar : opt.en}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Unified Marketplace Type, Install Mode, Instructions, Prompts & Resources */}
            <div className="space-y-4 border-t border-border/70 pt-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "نوع العنصر في السوق" : "Marketplace Item Type"}
                  </label>
                  <select
                    value={itemType}
                    onChange={(e) => setItemType(e.target.value as typeof itemType)}
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="mcp-server">{ar ? "خادم MCP" : "MCP Server"}</option>
                    <option value="agent">{ar ? "وكيل ذكي" : "Agent"}</option>
                    <option value="skill">{ar ? "مهارة" : "Skill"}</option>
                    <option value="extension">{ar ? "إضافة" : "Extension"}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "وضع التثبيت" : "Install Mode"}
                  </label>
                  <select
                    value={installMode}
                    onChange={(e) => setInstallMode(e.target.value as typeof installMode)}
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="remote-mcp">{ar ? "خدمة MCP بعيدة" : "Remote MCP"}</option>
                    <option value="local-device">{ar ? "محلي على الجهاز" : "Local Device"}</option>
                    <option value="agent-bundle">{ar ? "حزمة وكيل" : "Agent Bundle"}</option>
                    <option value="skill-bundle">{ar ? "حزمة مهارة" : "Skill Bundle"}</option>
                  </select>
                </div>
              </div>

              {installMode === "local-device" && (
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "إعداد الخادم المحلي (JSON)" : "Local Device Config (JSON)"}
                  </label>
                  <textarea
                    rows={4}
                    dir="ltr"
                    value={localConfigText}
                    onChange={(e) => setLocalConfigText(e.target.value)}
                    placeholder='{"transport":"stdio-mcp","command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/workspace"]}'
                    className="mt-1 w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "التعليمات (Markdown — تُعرض كمورد MCP)" : "Instructions Markdown (exposed as MCP resource)"}
                </label>
                <textarea
                  rows={3}
                  dir="ltr"
                  value={instructionsMarkdown}
                  onChange={(e) => setInstructionsMarkdown(e.target.value)}
                  placeholder="# Agent / Skill instructions..."
                  className="mt-1 w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "قوالب الأوامر (Prompts JSON)" : "MCP Prompts (JSON Array)"}
                  </label>
                  <textarea
                    rows={3}
                    dir="ltr"
                    value={promptsJsonText}
                    onChange={(e) => setPromptsJsonText(e.target.value)}
                    className="mt-1 w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "الموارد (Resources JSON)" : "MCP Resources (JSON Array)"}
                  </label>
                  <textarea
                    rows={3}
                    dir="ltr"
                    value={resourcesJsonText}
                    onChange={(e) => setResourcesJsonText(e.target.value)}
                    className="mt-1 w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                  />
                </div>
              </div>
            </div>

            {/* OpenAPI Import + Visual Tool Builder */}
            <div className="space-y-3 border-t border-border/70 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {ar
                    ? "استورد أدوات تلقائياً من OpenAPI أو صمّم كل أداة ومعاملاتها مباشرة أدناه."
                    : "Auto-import endpoints from an OpenAPI spec or construct tools and input parameters visually below."}
                </span>
                <button
                  type="button"
                  onClick={() => setShowOpenApiImport((v) => !v)}
                  className="inline-flex h-7.5 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
                >
                  <Wrench className="h-3 w-3 text-primary" />
                  <span>
                    {showOpenApiImport
                      ? ar
                        ? "إخفاء مستورد OpenAPI"
                        : "Hide OpenAPI Importer"
                      : ar
                        ? "استيراد OpenAPI"
                        : "Import OpenAPI"}
                  </span>
                </button>
              </div>

              {showOpenApiImport && (
                <div className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOpenApiMode("url")}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                        openApiMode === "url"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground"
                      }`}
                    >
                      {ar ? "رابط HTTPS" : "HTTPS URL"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenApiMode("json")}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                        openApiMode === "json"
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground"
                      }`}
                    >
                      {ar ? "لصق JSON" : "Paste JSON"}
                    </button>
                    <span className="text-[11px] text-muted-foreground">
                      {ar ? "يدعم OpenAPI 3.x و Swagger 2.0" : "Supports OpenAPI 3.x & Swagger 2.0 JSON"}
                    </span>
                  </div>
                  {openApiMode === "url" ? (
                    <input
                      type="url"
                      dir="ltr"
                      value={openApiUrl}
                      onChange={(e) => setOpenApiUrl(e.target.value)}
                      placeholder="https://api.example.com/openapi.json"
                      className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                    />
                  ) : (
                    <textarea
                      rows={4}
                      dir="ltr"
                      value={openApiJson}
                      onChange={(e) => setOpenApiJson(e.target.value)}
                      placeholder='{"openapi":"3.0.3","info":{"title":"My API"},"servers":[{"url":"https://api.example.com"}],"paths":{...}}'
                      className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                    />
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={importingOpenApi}
                      onClick={() => void handleImportOpenApi()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                    >
                      {importingOpenApi
                        ? ar
                          ? "جارٍ الاستيراد..."
                          : "Importing..."
                        : ar
                          ? "تحليل واستيراد الأدوات"
                          : "Parse & Import Tools"}
                    </button>
                  </div>
                </div>
              )}

              <MarketplaceToolBuilder
                ar={ar}
                tools={visualTools}
                onChange={setVisualTools}
                onInvalidJsonError={(msg) => toast.error(msg)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPublished}
                    onChange={(e) => setIsPublished(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span>{ar ? "نشر في المتجر العام" : "Publish to marketplace"}</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={featured}
                    onChange={(e) => setFeatured(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span>{ar ? "تطبيق مميز" : "Featured app"}</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreating(false);
                    setEditingApp(null);
                  }}
                  className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {saving
                    ? "..."
                    : isPublished
                      ? ar
                        ? "حفظ ونشر"
                        : "Save & Publish"
                      : ar
                        ? "حفظ كمسودة"
                        : "Save Draft"}
                </button>
              </div>
            </div>
          </form>
        </SurfaceCard>
      )}

      {probingApp && (
        <SurfaceCard
          title={ar ? `فحص نقطة النهاية الحية — ${probingApp.name}` : `Live Endpoint Probe — ${probingApp.name}`}
          description={ar ? "تحقق مباشر من استجابة الخادم وزمن الوصول." : "Direct HTTP reachability verification and response latency."}
          actions={
            <button
              type="button"
              onClick={() => setProbingApp(null)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          }
        >
          <div className="space-y-4 p-4">
            {probing ? (
              <LoadingBlock rows={3} />
            ) : probeData ? (
              <>
                <div className="grid gap-3 sm:grid-cols-4 text-xs">
                  <div className="rounded-md border border-border/80 bg-background p-3">
                    <p className="text-muted-foreground">{ar ? "الحالة" : "Reachability"}</p>
                    <div className="mt-1">
                      <StatusDot
                        tone={probeData.reachable ? "positive" : "danger"}
                        label={probeData.reachable ? (ar ? "متاح" : "Reachable") : (ar ? "غير متاح" : "Unreachable")}
                      />
                    </div>
                  </div>
                  <div className="rounded-md border border-border/80 bg-background p-3">
                    <p className="text-muted-foreground">HTTP Status</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-foreground">
                      {probeData.httpStatus ?? "—"}
                    </p>
                  </div>
                  <div className="rounded-md border border-border/80 bg-background p-3">
                    <p className="text-muted-foreground">{ar ? "زمن الاستجابة" : "Latency"}</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-foreground">
                      {probeData.latencyMs} ms
                    </p>
                  </div>
                  <div className="rounded-md border border-border/80 bg-background p-3">
                    <p className="text-muted-foreground">{ar ? "الأدوات" : "Tools"}</p>
                    <p className="mt-1 font-mono font-semibold tabular-nums text-foreground">
                      {probeData.toolsCount}
                    </p>
                  </div>
                </div>
                <pre dir="ltr" className="max-h-56 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-all">
                  {JSON.stringify(probeData, null, 2)}
                </pre>
              </>
            ) : null}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setProbingApp(null)}
                className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                {ar ? "إغلاق" : "Close"}
              </button>
            </div>
          </div>
        </SurfaceCard>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 rounded-lg border border-border/80 bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث بالاسم، المعرف، الرابط، أو اسم الأداة..." : "Filter by name, slug, URL, or tool..."}
            className="h-8.5 w-full rounded-md border border-input bg-background ps-8 pe-3 text-xs text-foreground"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            {(
              [
                { id: "all", en: "All", ar: "الكل" },
                { id: "agent", en: "Agents", ar: "وكلاء" },
                { id: "mcp-server", en: "MCP", ar: "MCP" },
                { id: "skill", en: "Skills", ar: "مهارات" },
                { id: "extension", en: "Extensions", ar: "إضافات" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setItemTypeFilter(tab.id)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  itemTypeFilter === tab.id
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? tab.ar : tab.en}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-8.5 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
          >
            <option value="all">{ar ? "جميع التصنيفات" : "All categories"}</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            {(
              [
                { id: "all", en: "All", ar: "الكل" },
                { id: "published", en: "Published", ar: "منشور" },
                { id: "draft", en: "Draft", ar: "مسودة" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  statusFilter === tab.id
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? tab.ar : tab.en}
              </button>
            ))}
          </div>
        </div>
      </div>

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={6} />
        ) : filteredApps.length === 0 ? (
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            title={
              apps.length === 0
                ? ar
                  ? "لا توجد تطبيقات في الكتالوج حالياً"
                  : "No marketplace apps in catalog yet"
                : ar
                  ? "لا توجد تطبيقات مطابقة للتصفية الحالية"
                  : "No marketplace apps match current filters"
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التطبيق" : "App"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التصنيف والربط" : "Category & Auth"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الأدوات" : "Tools"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "جاهزية المصادقة" : "Auth Readiness"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "حالة النشر" : "Publication"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التحديث" : "Updated"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredApps.map((app) => {
                  const isBusy = busyId === app.id;
                  const isOAuth = app.authType === "oauth2" || app.authType === "github_app";
                  const oauthReady = Boolean(app.oauthReady);
                  const blocksPublish = Boolean(app.requiresOAuthReady) && !oauthReady;
                  return (
                    <tr key={app.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 text-foreground">
                          <p className="font-semibold">{app.name}</p>
                          <span className="text-[11px] text-muted-foreground">
                            · {app.publisher || "MyShell"}
                          </span>
                        </div>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                          /{app.slug} · {app.baseUrl}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-foreground">
                          {app.itemType ?? "mcp-server"} · {app.installMode ?? "remote-mcp"}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {app.category} · {app.authType}
                        </p>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">
                        {app.tools.length} {ar ? "أداة" : "tools"}
                      </td>
                      <td className="px-4 py-3">
                        {isOAuth ? (
                          oauthReady ? (
                            <StatusDot tone="positive" label={ar ? "OAuth جاهز" : "OAuth Ready"} />
                          ) : (
                            <a
                              href="/admin/integrations"
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600 underline-offset-2 hover:underline dark:text-amber-400"
                            >
                              <StatusDot
                                tone="warning"
                                label={
                                  blocksPublish
                                    ? ar
                                      ? "إعداد OAuth مطلوب"
                                      : "Needs OAuth Setup"
                                    : ar
                                      ? "OAuth اختياري (Token متاح)"
                                      : "Token ready · OAuth optional"
                                }
                              />
                            </a>
                          )
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            {ar ? "مصادقة مباشرة" : "Direct Auth"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={app.isPublished ? "positive" : "warning"}
                          label={app.isPublished ? (ar ? "منشور" : "Published") : ar ? "مسودة" : "Draft"}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatDateTime(app.updatedAt, ar)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleProbeEndpoint(app)}
                            title={ar ? "فحص نقطة النهاية" : "Probe live endpoint"}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                          >
                            <Activity className="h-3.5 w-3.5 text-primary" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(app)}
                            title={ar ? "تعديل" : "Edit app"}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTogglePublish(app)}
                            className={`rounded border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                              app.isPublished
                                ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {app.isPublished ? (ar ? "إلغاء النشر" : "Unpublish") : ar ? "نشر الآن" : "Publish"}
                          </button>
                          <InlineConfirmButton
                            disabled={isBusy}
                            label={ar ? "حذف" : "Delete"}
                            confirmLabel={ar ? "تأكيد" : "Confirm"}
                            onConfirm={() => handleDeleteApp(app)}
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
    </div>
  );
}
