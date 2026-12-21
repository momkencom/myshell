"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/admin-providers";
import { EmptyState, PageHeader, StatusDot } from "@/components/admin-ui";

interface InstallStep {
  label: string;
  command: string;
  args: string[];
  workingSubdir?: string;
}

interface PluginRecipeItem {
  id: string;
  name: string;
  category: string;
  descriptionEn: string;
  descriptionAr: string;
  repoUrl?: string;
  defaultBranch?: string;
  sourceType: "recipe" | "github" | "package" | "local";
  transport: "stdio-mcp" | "http-mcp" | "local-http" | "dual-http-mcp";
  prerequisites: string[];
  installSteps: InstallStep[];
  command?: string;
  args: string[];
  workingSubdir?: string;
  httpHost: string;
  httpPort?: number;
  healthPath: string;
  mcpCommand?: string;
  mcpArgs: string[];
  mcpEndpointPath: string;
  defaultRisk: "read" | "write" | "destructive" | "privileged";
  defaultAuthMode: "none" | "bearer" | "api-key" | "basic" | "custom-headers";
  suggestedEnvKeys: string[];
  docsUrl?: string;
  warningEn?: string;
  warningAr?: string;
  enabled?: boolean;
  isBuiltin?: boolean;
  updatedAt?: string;
}

interface RecipeFormState {
  isEditing: boolean;
  isBuiltin: boolean;
  id: string;
  name: string;
  category: string;
  descriptionEn: string;
  descriptionAr: string;
  repoUrl: string;
  defaultBranch: string;
  sourceType: PluginRecipeItem["sourceType"];
  transport: PluginRecipeItem["transport"];
  prerequisitesText: string;
  installStepsJson: string;
  command: string;
  argsText: string;
  workingSubdir: string;
  httpHost: string;
  httpPort: string;
  healthPath: string;
  mcpCommand: string;
  mcpArgsText: string;
  mcpEndpointPath: string;
  defaultRisk: PluginRecipeItem["defaultRisk"];
  defaultAuthMode: PluginRecipeItem["defaultAuthMode"];
  suggestedEnvKeysText: string;
  docsUrl: string;
  warningEn: string;
  warningAr: string;
  enabled: boolean;
}

function emptyForm(): RecipeFormState {
  return {
    isEditing: false,
    isBuiltin: false,
    id: "",
    name: "",
    category: "mcp",
    descriptionEn: "",
    descriptionAr: "",
    repoUrl: "",
    defaultBranch: "main",
    sourceType: "recipe",
    transport: "stdio-mcp",
    prerequisitesText: "",
    installStepsJson: "[]",
    command: "",
    argsText: "",
    workingSubdir: "",
    httpHost: "127.0.0.1",
    httpPort: "",
    healthPath: "/health",
    mcpCommand: "",
    mcpArgsText: "",
    mcpEndpointPath: "/mcp",
    defaultRisk: "write",
    defaultAuthMode: "none",
    suggestedEnvKeysText: "",
    docsUrl: "",
    warningEn: "",
    warningAr: "",
    enabled: true,
  };
}

function formFromRecipe(recipe: PluginRecipeItem): RecipeFormState {
  return {
    isEditing: true,
    isBuiltin: Boolean(recipe.isBuiltin),
    id: recipe.id,
    name: recipe.name,
    category: recipe.category,
    descriptionEn: recipe.descriptionEn,
    descriptionAr: recipe.descriptionAr,
    repoUrl: recipe.repoUrl ?? "",
    defaultBranch: recipe.defaultBranch ?? "main",
    sourceType: recipe.sourceType,
    transport: recipe.transport,
    prerequisitesText: recipe.prerequisites.join(", "),
    installStepsJson: JSON.stringify(recipe.installSteps, null, 2),
    command: recipe.command ?? "",
    argsText: recipe.args.join(" "),
    workingSubdir: recipe.workingSubdir ?? "",
    httpHost: recipe.httpHost || "127.0.0.1",
    httpPort: recipe.httpPort ? String(recipe.httpPort) : "",
    healthPath: recipe.healthPath || "/health",
    mcpCommand: recipe.mcpCommand ?? "",
    mcpArgsText: recipe.mcpArgs.join(" "),
    mcpEndpointPath: recipe.mcpEndpointPath || "/mcp",
    defaultRisk: recipe.defaultRisk,
    defaultAuthMode: recipe.defaultAuthMode,
    suggestedEnvKeysText: recipe.suggestedEnvKeys.join(", "),
    docsUrl: recipe.docsUrl ?? "",
    warningEn: recipe.warningEn ?? "",
    warningAr: recipe.warningAr ?? "",
    enabled: recipe.enabled !== false,
  };
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitArgs(raw: string): string[] {
  return raw
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export default function AdminPluginRecipesPage() {
  const { ar } = useAdmin();
  const [recipes, setRecipes] = useState<PluginRecipeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState<RecipeFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadRecipes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/v1/admin/plugin-recipes", {
        cache: "no-store",
        credentials: "include",
      });
      if (!res.ok) throw new Error(ar ? "تعذر تحميل وصفات الإضافات" : "Failed to load plugin recipes");
      const data = (await res.json()) as { recipes?: PluginRecipeItem[] };
      setRecipes(Array.isArray(data.recipes) ? data.recipes : []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر تحميل الوصفات" : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    void loadRecipes();
  }, [loadRecipes]);

  const categories = useMemo(() => {
    const set = new Set<string>(recipes.map((r) => r.category));
    return ["all", ...Array.from(set).sort()];
  }, [recipes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipes.filter((r) => {
      if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.descriptionEn.toLowerCase().includes(q) ||
        r.descriptionAr.toLowerCase().includes(q) ||
        r.transport.toLowerCase().includes(q)
      );
    });
  }, [recipes, search, categoryFilter]);

  const openCreate = () => {
    setForm(emptyForm());
    setShowModal(true);
  };

  const openEdit = (recipe: PluginRecipeItem) => {
    setForm(formFromRecipe(recipe));
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    let installSteps: InstallStep[] = [];
    try {
      const parsed = JSON.parse(form.installStepsJson || "[]") as unknown;
      if (!Array.isArray(parsed)) throw new Error("installSteps must be a JSON array");
      installSteps = parsed as InstallStep[];
    } catch {
      toast.error(ar ? "صيغة JSON لخطوات التثبيت غير صالحة" : "Install steps must be a valid JSON array");
      return;
    }

    const payload = {
      id: form.id.trim(),
      name: form.name.trim(),
      category: form.category.trim() || "mcp",
      descriptionEn: form.descriptionEn.trim(),
      descriptionAr: form.descriptionAr.trim() || form.descriptionEn.trim(),
      repoUrl: form.repoUrl.trim() || null,
      defaultBranch: form.defaultBranch.trim() || null,
      sourceType: form.sourceType,
      transport: form.transport,
      prerequisites: splitCsv(form.prerequisitesText),
      installSteps,
      command: form.command.trim() || null,
      args: splitArgs(form.argsText),
      workingSubdir: form.workingSubdir.trim() || null,
      httpHost: form.httpHost.trim() || "127.0.0.1",
      httpPort: form.httpPort.trim() ? Number(form.httpPort.trim()) : null,
      healthPath: form.healthPath.trim() || "/health",
      mcpCommand: form.mcpCommand.trim() || null,
      mcpArgs: splitArgs(form.mcpArgsText),
      mcpEndpointPath: form.mcpEndpointPath.trim() || "/mcp",
      defaultRisk: form.defaultRisk,
      defaultAuthMode: form.defaultAuthMode,
      suggestedEnvKeys: splitCsv(form.suggestedEnvKeysText),
      docsUrl: form.docsUrl.trim() || null,
      warningEn: form.warningEn.trim() || null,
      warningAr: form.warningAr.trim() || null,
      enabled: form.enabled,
    };

    setSaving(true);
    try {
      const url = form.isEditing
        ? `/v1/admin/plugin-recipes/${encodeURIComponent(payload.id)}`
        : "/v1/admin/plugin-recipes";
      const res = await fetch(url, {
        method: form.isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? (ar ? "تعذر حفظ الوصفة" : "Failed to save recipe"));
      toast.success(ar ? "تم حفظ وصفة الإضافة بنجاح" : "Plugin recipe saved");
      setShowModal(false);
      await loadRecipes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر حفظ الوصفة" : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (recipe: PluginRecipeItem) => {
    setBusyId(recipe.id);
    try {
      const res = await fetch(`/v1/admin/plugin-recipes/${encodeURIComponent(recipe.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...recipe,
          enabled: recipe.enabled === false,
        }),
      });
      if (!res.ok) throw new Error(ar ? "تعذر تحديث الحالة" : "Failed to update status");
      toast.success(
        recipe.enabled === false
          ? ar
            ? "تم تفعيل الوصفة"
            : "Recipe enabled"
          : ar
            ? "تم تعطيل الوصفة"
            : "Recipe disabled",
      );
      await loadRecipes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل التحديث" : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (recipe: PluginRecipeItem) => {
    setBusyId(recipe.id);
    try {
      const res = await fetch(`/v1/admin/plugin-recipes/${encodeURIComponent(recipe.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = (await res.json().catch(() => ({}))) as { resetToBuiltin?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? (ar ? "تعذر الحذف" : "Delete failed"));
      toast.success(
        data.resetToBuiltin
          ? ar
            ? "تمت إعادة الوصفة إلى الإعداد الافتراضي"
            : "Reset recipe back to built-in default"
          : ar
            ? "تم حذف الوصفة"
            : "Recipe deleted",
      );
      await loadRecipes();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر الحذف" : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "إدارة الإضافات" : "Device Extensions"}
        title={ar ? "وصفات إضافات الأجهزة" : "Device Plugin Recipes"}
        description={
          ar
            ? "إدارة وصفات الخدمات المحلية وخوادم MCP المشتركة (مثل HexStrike-AI) التي تظهر لجميع المستخدمين عند تثبيت الإضافات على أجهزتهم."
            : "Curate shared local service and MCP recipes (such as HexStrike-AI) offered to users inside their paired device Plugins tab."
        }
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRecipes()}
              disabled={loading}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{ar ? "تحديث" : "Refresh"}</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{ar ? "وصفة جديدة" : "New Recipe"}</span>
            </button>
          </div>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute start-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "بحث بالاسم، المعرف، أو البروتوكول..." : "Filter by name, id, or transport..."}
            className="h-8.5 w-full rounded-md border border-input bg-card pe-3 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`h-7.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                categoryFilter === cat
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {cat === "all" ? (ar ? "الكل" : "All") : cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-border bg-card/60" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={<Plug className="h-8 w-8" />}
            title={ar ? "لا توجد وصفات مطابقة" : "No matching plugin recipes"}
            description={
              ar
                ? "أضف وصفة جديدة أو عدّل معايير البحث لعرض الوصفات المتاحة."
                : "Create a new recipe or adjust filters to view available templates."
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((recipe) => {
            const isEnabled = recipe.enabled !== false;
            return (
              <div
                key={recipe.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-card p-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-sm font-semibold text-foreground">{recipe.name}</h3>
                        <StatusDot
                          tone={isEnabled ? "positive" : "neutral"}
                          label={isEnabled ? (ar ? "مفعّلة" : "Enabled") : ar ? "معطّلة" : "Disabled"}
                        />
                        {recipe.isBuiltin && (
                          <span className="text-[11px] font-medium text-primary">
                            {ar ? "مدمجة" : "Built-in"}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {recipe.id} · {recipe.transport}
                        {recipe.httpPort ? ` · :${recipe.httpPort}` : ""}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        recipe.defaultRisk === "privileged" || recipe.defaultRisk === "destructive"
                          ? "text-warning"
                          : "text-muted-foreground"
                      }`}
                    >
                      {recipe.defaultRisk}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {ar ? recipe.descriptionAr : recipe.descriptionEn}
                  </p>

                  {recipe.prerequisites.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground" dir="ltr">
                      <span className="font-medium text-foreground/80">prereqs:</span>
                      {recipe.prerequisites.map((bin) => (
                        <span
                          key={bin}
                          className="rounded border border-border bg-background px-1.5 py-0.5 font-mono"
                        >
                          {bin}
                        </span>
                      ))}
                    </div>
                  )}

                  {(recipe.warningEn || recipe.warningAr) && (
                    <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{ar ? recipe.warningAr ?? recipe.warningEn : recipe.warningEn ?? recipe.warningAr}</span>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    {recipe.docsUrl && (
                      <a
                        href={recipe.docsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>{ar ? "التوثيق" : "Docs"}</span>
                      </a>
                    )}
                    {recipe.updatedAt && (
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3 text-success" />
                        <span>{ar ? "مخصّصة في DB" : "DB override"}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === recipe.id}
                      onClick={() => void handleToggleEnabled(recipe)}
                      className="h-7 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      {isEnabled ? (ar ? "تعطيل" : "Disable") : ar ? "تفعيل" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(recipe)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-muted"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{ar ? "تعديل" : "Edit"}</span>
                    </button>
                    {recipe.updatedAt && (
                      <button
                        type="button"
                        disabled={busyId === recipe.id}
                        onClick={() => void handleDelete(recipe)}
                        title={
                          recipe.isBuiltin
                            ? ar
                              ? "إعادة للافتراضي"
                              : "Reset to built-in"
                            : ar
                              ? "حذف الوصفة"
                              : "Delete recipe"
                        }
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 text-[11px] font-medium text-destructive hover:bg-destructive/15 disabled:opacity-50"
                      >
                        {recipe.isBuiltin ? (
                          <RotateCcw className="h-3 w-3" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        <span>{recipe.isBuiltin ? (ar ? "افتراضي" : "Reset") : ar ? "حذف" : "Delete"}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  {form.isEditing
                    ? ar
                      ? "تعديل وصفة الإضافة"
                      : "Edit Plugin Recipe"
                    : ar
                      ? "إضافة وصفة جديدة"
                      : "Create Plugin Recipe"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {ar
                    ? "تُتحقق من جميع الروابط والأوامر والمنافذ المحلية تلقائياً."
                    : "Repository URLs, commands, and loopback hosts are validated server-side."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المعرف (slug)" : "Recipe ID (slug)"}</span>
                  <input
                    required
                    disabled={form.isEditing}
                    value={form.id}
                    onChange={(e) => setForm({ ...form, id: e.target.value })}
                    placeholder="custom-mcp-tool"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs disabled:opacity-60"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "الاسم" : "Display Name"}</span>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="My MCP Tool"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "التصنيف" : "Category"}</span>
                  <input
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    placeholder="mcp"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "نوع المصدر" : "Source Type"}</span>
                  <select
                    value={form.sourceType}
                    onChange={(e) =>
                      setForm({ ...form, sourceType: e.target.value as PluginRecipeItem["sourceType"] })
                    }
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="recipe">recipe</option>
                    <option value="github">github</option>
                    <option value="package">package</option>
                    <option value="local">local</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "البروتوكول" : "Transport"}</span>
                  <select
                    value={form.transport}
                    onChange={(e) =>
                      setForm({ ...form, transport: e.target.value as PluginRecipeItem["transport"] })
                    }
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="stdio-mcp">stdio-mcp</option>
                    <option value="http-mcp">http-mcp</option>
                    <option value="local-http">local-http</option>
                    <option value="dual-http-mcp">dual-http-mcp</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المخاطر الافتراضية" : "Default Risk"}</span>
                  <select
                    value={form.defaultRisk}
                    onChange={(e) =>
                      setForm({ ...form, defaultRisk: e.target.value as PluginRecipeItem["defaultRisk"] })
                    }
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="read">read</option>
                    <option value="write">write</option>
                    <option value="destructive">destructive</option>
                    <option value="privileged">privileged</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "الوصف (EN)" : "Description (EN)"}</span>
                  <textarea
                    required
                    rows={2}
                    value={form.descriptionEn}
                    onChange={(e) => setForm({ ...form, descriptionEn: e.target.value })}
                    dir="ltr"
                    className="w-full rounded-md border border-input bg-background p-2 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "الوصف (AR)" : "Description (AR)"}</span>
                  <textarea
                    rows={2}
                    value={form.descriptionAr}
                    onChange={(e) => setForm({ ...form, descriptionAr: e.target.value })}
                    dir="rtl"
                    className="w-full rounded-md border border-input bg-background p-2 text-xs"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs sm:col-span-2">
                  <span className="font-medium text-foreground">{ar ? "رابط مستودع Git (HTTPS)" : "Git Repository URL (HTTPS)"}</span>
                  <input
                    value={form.repoUrl}
                    onChange={(e) => setForm({ ...form, repoUrl: e.target.value })}
                    placeholder="https://github.com/org/repo.git"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "الفرع" : "Branch"}</span>
                  <input
                    value={form.defaultBranch}
                    onChange={(e) => setForm({ ...form, defaultBranch: e.target.value })}
                    placeholder="main"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المضيف المحلي" : "Loopback Host"}</span>
                  <input
                    value={form.httpHost}
                    onChange={(e) => setForm({ ...form, httpHost: e.target.value })}
                    placeholder="127.0.0.1"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المنفذ" : "HTTP Port"}</span>
                  <input
                    value={form.httpPort}
                    onChange={(e) => setForm({ ...form, httpPort: e.target.value })}
                    placeholder="8888"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المصادقة الافتراضية" : "Default Auth"}</span>
                  <select
                    value={form.defaultAuthMode}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        defaultAuthMode: e.target.value as PluginRecipeItem["defaultAuthMode"],
                      })
                    }
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="none">none</option>
                    <option value="bearer">bearer</option>
                    <option value="api-key">api-key</option>
                    <option value="basic">basic</option>
                    <option value="custom-headers">custom-headers</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "أمر التشغيل" : "Start Command"}</span>
                  <input
                    value={form.command}
                    onChange={(e) => setForm({ ...form, command: e.target.value })}
                    placeholder="python3"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "المعاملات (مفصولة بمسافة)" : "Start Args"}</span>
                  <input
                    value={form.argsText}
                    onChange={(e) => setForm({ ...form, argsText: e.target.value })}
                    placeholder="server.py --port 8888"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "أمر MCP" : "MCP Command"}</span>
                  <input
                    value={form.mcpCommand}
                    onChange={(e) => setForm({ ...form, mcpCommand: e.target.value })}
                    placeholder="python3"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "معاملات MCP" : "MCP Args"}</span>
                  <input
                    value={form.mcpArgsText}
                    onChange={(e) => setForm({ ...form, mcpArgsText: e.target.value })}
                    placeholder="mcp.py --server http://127.0.0.1:8888"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">
                    {ar ? "المتطلبات الثنائية (مفصولة بفاصلة)" : "Prerequisite Binaries (comma-separated)"}
                  </span>
                  <input
                    value={form.prerequisitesText}
                    onChange={(e) => setForm({ ...form, prerequisitesText: e.target.value })}
                    placeholder="git, python3, pip3"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">
                    {ar ? "متغيرات البيئة المقترحة" : "Suggested Env Keys"}
                  </span>
                  <input
                    value={form.suggestedEnvKeysText}
                    onChange={(e) => setForm({ ...form, suggestedEnvKeysText: e.target.value })}
                    placeholder="API_KEY, PORT"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-foreground">
                  {ar ? "خطوات التثبيت (JSON)" : "Install Steps (JSON array)"}
                </span>
                <textarea
                  rows={4}
                  value={form.installStepsJson}
                  onChange={(e) => setForm({ ...form, installStepsJson: e.target.value })}
                  dir="ltr"
                  className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "تحذير أمني (EN)" : "Security Notice (EN)"}</span>
                  <input
                    value={form.warningEn}
                    onChange={(e) => setForm({ ...form, warningEn: e.target.value })}
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">{ar ? "رابط التوثيق (HTTPS)" : "Docs URL (HTTPS)"}</span>
                  <input
                    value={form.docsUrl}
                    onChange={(e) => setForm({ ...form, docsUrl: e.target.value })}
                    placeholder="https://github.com/org/repo"
                    dir="ltr"
                    className="h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
                <span>{ar ? "إتاحة الوصفة للمستخدمين" : "Enable recipe for end users"}</span>
              </label>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="h-8.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-8.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ الوصفة" : "Save Recipe"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
