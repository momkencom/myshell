"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Edit, Globe, Plus, Sparkles, Trash2, Wrench, X } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { adminFetch } from "@/lib/admin-types";
import { formatDateTime } from "@/lib/utils";

interface MarketplaceToolRecord {
  id: string;
  name: string;
  description: string;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson?: Record<string, unknown>;
}

interface MarketplaceAppRecord {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  authType: string;
  baseUrl: string;
  isPublished: boolean;
  oauthReady?: boolean;
  iconUrl?: string;
  createdAt: string;
  updatedAt: string;
  tools: MarketplaceToolRecord[];
}

export default function AdminMarketplacePage() {
  const { ar, refreshNonce } = useAdmin();
  const [apps, setApps] = useState<MarketplaceAppRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Editor modal state
  const [editingApp, setEditingApp] = useState<MarketplaceAppRecord | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("AI & Developer Tools");
  const [description, setDescription] = useState("");
  const [authType, setAuthType] = useState("bearer_token");
  const [baseUrl, setBaseUrl] = useState("");
  const [isPublished, setIsPublished] = useState(false);
  const [iconUrl, setIconUrl] = useState("");
  const [toolsJson, setToolsJson] = useState("[]");
  const [saving, setSaving] = useState(false);

  // Sandbox testing modal state
  const [testingApp, setTestingApp] = useState<MarketplaceAppRecord | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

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

  const openCreateModal = () => {
    setIsCreating(true);
    setEditingApp(null);
    setSlug("");
    setName("");
    setCategory("AI & Developer Tools");
    setDescription("");
    setAuthType("bearer_token");
    setBaseUrl("https://api.example.com");
    setIsPublished(false);
    setIconUrl("");
    setToolsJson(
      JSON.stringify(
        [
          {
            name: "execute_action",
            description: "Execute action on upstream service",
            method: "POST",
            path: "/v1/execute",
            riskLevel: "write",
            parametersSchemaJson: { type: "object", properties: { prompt: { type: "string" } } },
          },
        ],
        null,
        2,
      ),
    );
  };

  const openEditModal = (app: MarketplaceAppRecord) => {
    setIsCreating(false);
    setEditingApp(app);
    setSlug(app.slug);
    setName(app.name);
    setCategory(app.category);
    setDescription(app.description);
    setAuthType(app.authType);
    setBaseUrl(app.baseUrl);
    setIsPublished(app.isPublished);
    setIconUrl(app.iconUrl ?? "");
    setToolsJson(JSON.stringify(app.tools, null, 2));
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
    setToolsJson(JSON.stringify(spec.tools, null, 2));
    setShowOpenApiImport(false);
    toast.success(
      ar
        ? `تم استيراد ${spec.tools.length} أداة من OpenAPI ${spec.sourceSpecVersion}${spec.truncatedTools ? " (الحد الأقصى 50)" : ""}`
        : `Imported ${spec.tools.length} tools from OpenAPI ${spec.sourceSpecVersion}${spec.truncatedTools ? " (capped at 50)" : ""}`,
    );
  };

  const handleSaveApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    let parsedTools = [];
    try {
      parsedTools = JSON.parse(toolsJson);
    } catch {
      setSaving(false);
      return void toast.error(ar ? "صيغة JSON للأدوات غير صحيحة" : "Invalid JSON format for tools");
    }

    const payload = {
      slug: slug.trim(),
      name: name.trim(),
      category: category.trim(),
      description: description.trim(),
      authType,
      baseUrl: baseUrl.trim(),
      isPublished,
      iconUrl: iconUrl.trim() || undefined,
      tools: parsedTools,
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

  const handleRunHealthSandbox = async (app: MarketplaceAppRecord) => {
    setTestingApp(app);
    setTesting(true);
    setTestResult(null);
    const res = await adminFetch<{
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
    }>(`/v1/admin/marketplace-catalog/${encodeURIComponent(app.id)}/probe`, {
      method: "POST",
    });
    if (res.ok) {
      setTestResult(JSON.stringify(res.data, null, 2));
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
      setTestResult(JSON.stringify({ reachable: false, error: res.error }, null, 2));
      toast.error(res.error);
    }
    setTesting(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "سوق التطبيقات والربط" : "Dynamic App Marketplace"}
        title={ar ? "إدارة كتالوج تطبيقات المتجر والنشر" : "Marketplace Catalog & Publishing Control"}
        description={
          ar
            ? "إنشاء وتعديل ونشر التطبيقات الديناميكية ومجموعات أدوات MCP لتتصل الحسابات الفردية بالمنصة بسهولة."
            : "Author, test sandbox endpoints, and publish dynamic apps to the platform marketplace with universal authentication."
        }
        actions={
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <Plus className="h-4 w-4" />
            <span>{ar ? "إضافة تطبيق جديد" : "Create Marketplace App"}</span>
          </button>
        }
      />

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
              ? "عرّف مسارات التطبيق والأدوات ومصادقة الاستدعاء."
              : "Define app metadata, base endpoint URL, risk levels, and discovered tool definitions."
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
          <form onSubmit={handleSaveApp} className="space-y-4 p-4">
            <div className="grid gap-4 sm:grid-cols-3">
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
                  {ar ? "التصنيف" : "Category"}
                </label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Developer Tools"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "طريقة المصادقة" : "Auth Type"}
                </label>
                <select
                  value={authType}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setAuthType(nextType);
                    if (isCreating && (nextType === "oauth2" || nextType === "github_app")) {
                      setIsPublished(false);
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

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "رابط نقطة النهاية الأساسي (Base URL)" : "Base Endpoint URL"}
                </label>
                <input
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.github.com"
                  className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                />
              </div>
            </div>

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

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "تعريفات أدوات MCP (JSON)" : "MCP Tool Definitions (JSON Array)"}
                </label>
                <button
                  type="button"
                  onClick={() => setShowOpenApiImport((v) => !v)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
                >
                  <Wrench className="h-3 w-3 text-primary" />
                  <span>
                    {showOpenApiImport
                      ? ar
                        ? "إخفاء الاستيراد"
                        : "Hide Importer"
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

              <textarea
                rows={6}
                dir="ltr"
                value={toolsJson}
                onChange={(e) => setToolsJson(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPublished}
                  onChange={(e) => setIsPublished(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                <span>{ar ? "نشر فوري في المتجر العام" : "Publish immediately to marketplace"}</span>
              </label>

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

      {testingApp && (
        <SurfaceCard
          title={ar ? `اختبار الاتصال — ${testingApp.name}` : `Health Sandbox Test — ${testingApp.name}`}
          description={ar ? "فحص نقطة النهاية والتحقق من الاستجابة واكتشاف الأدوات." : "Live endpoint reachability test and schema discovery verification."}
          actions={
            <button
              type="button"
              onClick={() => setTestingApp(null)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          }
        >
          <div className="space-y-4 p-4">
            {testing ? (
              <LoadingBlock rows={3} />
            ) : (
              <pre dir="ltr" className="max-h-64 overflow-auto rounded border bg-background p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-all">
                {testResult}
              </pre>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setTestingApp(null)}
                className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                {ar ? "إغلاق" : "Close"}
              </button>
            </div>
          </div>
        </SurfaceCard>
      )}

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={6} />
        ) : apps.length === 0 ? (
          <EmptyState
            icon={<Globe className="h-6 w-6" />}
            title={ar ? "لا توجد تطبيقات في الكتالوج حالياً" : "No marketplace apps in catalog yet"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-start text-xs">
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
                {apps.map((app) => {
                  const isBusy = busyId === app.id;
                  const requiresOAuth = app.authType === "oauth2" || app.authType === "github_app";
                  const oauthReady = Boolean(app.oauthReady);
                  return (
                    <tr key={app.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-foreground">{app.name}</p>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                          /{app.slug} · {app.baseUrl}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-foreground">{app.category}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{app.authType}</p>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">
                        {app.tools.length} {ar ? "أداة" : "tools"}
                      </td>
                      <td className="px-4 py-3">
                        {requiresOAuth ? (
                          oauthReady ? (
                            <StatusDot tone="positive" label={ar ? "OAuth جاهز" : "OAuth Ready"} />
                          ) : (
                            <a
                              href="/admin/integrations"
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600 underline-offset-2 hover:underline dark:text-amber-400"
                            >
                              <StatusDot
                                tone="warning"
                                label={ar ? "إعداد OAuth مطلوب" : "Needs OAuth Setup"}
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
                            onClick={() => void handleRunHealthSandbox(app)}
                            title={ar ? "اختبار الصحة" : "Test endpoint health"}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-primary" />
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
                            className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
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
