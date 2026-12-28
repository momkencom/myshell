"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  ExternalLink,
  Plus,
  RefreshCw,
  ShieldAlert,
  Store,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  adminFetch,
  type AdminMarketplaceCatalogItemView,
  type AdminMarketplaceToolView,
  type MarketplaceAuthType,
  type MarketplaceInstallMode,
  type MarketplaceItemType,
  type MarketplaceRiskLevel,
  type MarketplaceTransport,
} from "@/lib/admin-types";

interface EditableToolRow {
  localKey: string;
  id?: string;
  actionKey: string;
  name: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  method: string;
  path: string;
  riskLevel: MarketplaceRiskLevel;
}

function normalizeSlugInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

function splitCsvOrLines(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function mapMarketplaceError(code: string, ar: boolean): string {
  if (code.startsWith("marketplace-url-must-be-https:")) {
    const field = code.split(":")[1] ?? "url";
    return ar
      ? `يجب أن يستخدم الرابط (${field}) بروتوكول HTTPS.`
      : `URL (${field}) must use HTTPS.`;
  }
  if (code.startsWith("marketplace-url-blocked:")) {
    const field = code.split(":")[1] ?? "url";
    return ar
      ? `تم حظر الرابط (${field}) لأنه يشير إلى عنوان داخلي أو محجوز.`
      : `URL (${field}) is blocked (private or loopback hosts are not allowed).`;
  }
  if (code.startsWith("invalid-marketplace-url:")) {
    const field = code.split(":")[1] ?? "url";
    return ar ? `صيغة الرابط غير صالحة (${field}).` : `Invalid URL format (${field}).`;
  }
  switch (code) {
    case "invalid-marketplace-slug":
      return ar
        ? "المعرف (Slug) يجب أن يحتوي على حرفين أو أكثر بأحرف صغيرة وأرقام وشرطات."
        : "Slug must be at least 2 characters (lowercase letters, digits, hyphens).";
    case "marketplace-slug-already-exists":
      return ar
        ? "يوجد عنصر آخر بنفس المعرف (Slug) في نفس النطاق."
        : "Another catalog item already uses this slug in the same scope.";
    case "marketplace-name-required":
      return ar ? "اسم الإضافة مطلوب." : "Item name is required.";
    case "marketplace-description-required":
      return ar ? "الوصف مطلوب." : "Description is required.";
    case "marketplace-owner-required-for-private":
      return ar
        ? "يجب تحديد معرف المستخدم المالك للعناصر الخاصة."
        : "Owner User UID is required for private items.";
    case "marketplace-owner-not-found":
      return ar ? "المستخدم المالك غير موجود." : "Selected owner user UID was not found.";
    case "invalid-marketplace-tool-fields":
      return ar
        ? "تأكد من ملء الاسم والمسار والوصف لجميع الأدوات المضافة."
        : "All tools must include a name, path, and description.";
    default:
      return code;
  }
}

export function MarketplaceItemDrawer({
  open,
  ar,
  mode,
  item,
  onClose,
  onSaved,
}: {
  open: boolean;
  ar: boolean;
  mode: "create" | "edit";
  item: AdminMarketplaceCatalogItemView | null;
  onClose: () => void;
  onSaved: (saved: AdminMarketplaceCatalogItemView) => void;
}) {
  const [slug, setSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [name, setName] = useState("");
  const [publisher, setPublisher] = useState("MyShell");
  const [category, setCategory] = useState("developer");
  const [visibility, setVisibility] = useState<"global" | "private">("global");
  const [ownerUid, setOwnerUid] = useState("");
  const [itemType, setItemType] = useState<MarketplaceItemType>("mcp-server");
  const [installMode, setInstallMode] = useState<MarketplaceInstallMode>("remote-mcp");
  const [recommendedTransport, setRecommendedTransport] =
    useState<MarketplaceTransport>("streamable-http");
  const [authType, setAuthType] = useState<MarketplaceAuthType>("bearer_token");
  const [authHeaderName, setAuthHeaderName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [docsUrl, setDocsUrl] = useState("");
  const [sourceRepo, setSourceRepo] = useState("");
  const [iconUrl, setIconUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [description, setDescription] = useState("");
  const [protocolsText, setProtocolsText] = useState("mcp, rest");
  const [capabilitiesText, setCapabilitiesText] = useState("");
  const [packageSpec, setPackageSpec] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [suggestedEnvText, setSuggestedEnvText] = useState("");
  const [instructionsMarkdown, setInstructionsMarkdown] = useState("");
  const [isPublished, setIsPublished] = useState(true);
  const [featured, setFeatured] = useState(false);
  const [tools, setTools] = useState<EditableToolRow[]>([]);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (mode === "edit" && item) {
      setSlug(item.slug);
      setSlugManuallyEdited(true);
      setName(item.name);
      setPublisher(item.publisher);
      setCategory(item.category);
      setVisibility(item.visibility);
      setOwnerUid(item.ownerUid ?? "");
      setItemType(item.itemType);
      setInstallMode(item.installMode);
      setRecommendedTransport(item.recommendedTransport);
      setAuthType(item.authType);
      setAuthHeaderName(item.authHeaderName ?? "");
      setBaseUrl(item.baseUrl);
      setDocsUrl(item.docsUrl ?? "");
      setSourceRepo(item.sourceRepo ?? "");
      setIconUrl(item.iconUrl ?? "");
      setLogoUrl(item.logoUrl ?? "");
      setDescription(item.description);
      setProtocolsText(item.protocols.join(", "));
      setCapabilitiesText(item.capabilities.join(", "));
      setPackageSpec(item.localConfig?.packageSpec ?? "");
      setCommand(item.localConfig?.command ?? "");
      setArgsText((item.localConfig?.args ?? []).join(", "));
      setSuggestedEnvText((item.localConfig?.suggestedEnvKeys ?? []).join(", "));
      setInstructionsMarkdown(item.instructionsMarkdown ?? "");
      setIsPublished(item.isPublished);
      setFeatured(item.featured);
      setTools(
        item.tools.map((tool: AdminMarketplaceToolView) => ({
          localKey: tool.id,
          id: tool.id,
          actionKey: tool.actionKey ?? "",
          name: tool.name,
          labelAr: tool.labelAr ?? "",
          description: tool.description,
          descriptionAr: tool.descriptionAr ?? "",
          method: tool.method,
          path: tool.path,
          riskLevel: tool.riskLevel,
        })),
      );
    } else {
      setSlug("");
      setSlugManuallyEdited(false);
      setName("");
      setPublisher("MyShell");
      setCategory("developer");
      setVisibility("global");
      setOwnerUid("");
      setItemType("mcp-server");
      setInstallMode("remote-mcp");
      setRecommendedTransport("streamable-http");
      setAuthType("bearer_token");
      setAuthHeaderName("");
      setBaseUrl("");
      setDocsUrl("");
      setSourceRepo("");
      setIconUrl("");
      setLogoUrl("");
      setDescription("");
      setProtocolsText("mcp, streamable-http");
      setCapabilitiesText("");
      setPackageSpec("");
      setCommand("");
      setArgsText("");
      setSuggestedEnvText("");
      setInstructionsMarkdown("");
      setIsPublished(true);
      setFeatured(false);
      setTools([]);
    }
  }, [open, mode, item]);

  if (!open) return null;

  const isLocalOrStdio =
    installMode === "local-mcp" ||
    installMode === "npx-skills" ||
    recommendedTransport === "stdio" ||
    recommendedTransport === "device-tunnel";

  const addEmptyTool = () => {
    setTools((prev) => [
      ...prev,
      {
        localKey: `new-${Date.now()}-${prev.length}`,
        actionKey: "",
        name: "",
        labelAr: "",
        description: "",
        descriptionAr: "",
        method: "POST",
        path: "/mcp/tools/action",
        riskLevel: "read",
      },
    ]);
  };

  const updateToolRow = (localKey: string, patch: Partial<EditableToolRow>) => {
    setTools((prev) => prev.map((row) => (row.localKey === localKey ? { ...row, ...patch } : row)));
  };

  const removeToolRow = (localKey: string) => {
    setTools((prev) => prev.filter((row) => row.localKey !== localKey));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const normalizedSlug = normalizeSlugInput(slug || name);
    if (normalizedSlug.length < 2) {
      setErrorMsg(mapMarketplaceError("invalid-marketplace-slug", ar));
      return;
    }

    const protocols = splitCsvOrLines(protocolsText);
    const capabilities = splitCsvOrLines(capabilitiesText);
    const args = splitCsvOrLines(argsText);
    const suggestedEnvKeys = splitCsvOrLines(suggestedEnvText);

    const hasLocalConfigData = Boolean(
      packageSpec.trim() ||
        command.trim() ||
        args.length > 0 ||
        suggestedEnvKeys.length > 0 ||
        installMode === "local-mcp",
    );

    const payload = {
      visibility,
      ...(visibility === "private" ? { ownerUid: ownerUid.trim() } : { ownerUid: null }),
      slug: normalizedSlug,
      name: name.trim(),
      publisher: publisher.trim() || "MyShell",
      category: category.trim() || "developer",
      description: description.trim(),
      docsUrl: docsUrl.trim() || null,
      protocols: protocols.length > 0 ? protocols : ["mcp"],
      capabilities: capabilities.length > 0 ? capabilities : ["http.request"],
      featured,
      recommendedTransport,
      authType,
      authHeaderName: authHeaderName.trim() || null,
      baseUrl: baseUrl.trim(),
      isPublished,
      iconUrl: iconUrl.trim() || null,
      logoUrl: logoUrl.trim() || null,
      sourceRepo: sourceRepo.trim() || null,
      itemType,
      installMode,
      localConfig: hasLocalConfigData
        ? {
            sourceType: packageSpec.trim() ? ("package" as const) : ("catalog" as const),
            transport:
              recommendedTransport === "stdio" ? ("stdio-mcp" as const) : ("http-mcp" as const),
            ...(packageSpec.trim() ? { packageSpec: packageSpec.trim() } : {}),
            ...(command.trim() ? { command: command.trim() } : {}),
            ...(args.length > 0 ? { args } : {}),
            ...(suggestedEnvKeys.length > 0 ? { suggestedEnvKeys } : {}),
          }
        : null,
      instructionsMarkdown: instructionsMarkdown.trim() || null,
      tools: tools.map((tool) => ({
        ...(tool.id ? { id: tool.id } : {}),
        actionKey: tool.actionKey.trim() || null,
        name: tool.name.trim(),
        labelAr: tool.labelAr.trim() || null,
        description: tool.description.trim(),
        descriptionAr: tool.descriptionAr.trim() || null,
        method: tool.method,
        path: tool.path.trim(),
        riskLevel: tool.riskLevel,
      })),
    };

    setSaving(true);
    const endpoint =
      mode === "edit" && item
        ? `/v1/admin/marketplace/catalog/${encodeURIComponent(item.id)}`
        : "/v1/admin/marketplace/catalog";
    const res = await adminFetch<{ ok: boolean; item: AdminMarketplaceCatalogItemView }>(endpoint, {
      method: mode === "edit" ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    setSaving(false);

    if (!res.ok) {
      setErrorMsg(mapMarketplaceError(res.error, ar));
      return;
    }

    toast.success(
      mode === "edit"
        ? ar
          ? `تم تحديث "${res.data.item.name}" في المتجر.`
          : `Updated "${res.data.item.name}" in marketplace catalog.`
        : ar
          ? `تمت إضافة "${res.data.item.name}" إلى المتجر.`
          : `Added "${res.data.item.name}" to marketplace catalog.`,
    );
    onSaved(res.data.item);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="marketplace-drawer-title"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-s border-border bg-background shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
              <Store className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="marketplace-drawer-title"
                className="truncate text-sm font-semibold text-foreground"
              >
                {mode === "create"
                  ? ar
                    ? "إضافة عنصر جديد للمتجر"
                    : "New Marketplace Catalog Item"
                  : ar
                    ? `تعديل: ${item?.name ?? ""}`
                    : `Edit: ${item?.name ?? ""}`}
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                {ar
                  ? "خوادم MCP والمهارات والوكلاء والإضافات مع تعريفات الأدوات وسياسات الأمان."
                  : "Manage MCP servers, skills, agents, extensions, runtime config, and tool definitions."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={ar ? "إغلاق" : "Close"}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {errorMsg ? (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {/* Core Identity */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-foreground">
              {ar ? "الهوية الأساسية والتصنيف" : "Identity & Classification"}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الاسم *" : "Display Name *"}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setName(nextName);
                    if (mode === "create" && !slugManuallyEdited) {
                      setSlug(normalizeSlugInput(nextName));
                    }
                  }}
                  placeholder={ar ? "مثال: Supabase MCP Server" : "e.g. Supabase MCP Server"}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "المعرّف (Slug) *" : "Slug *"}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={slug}
                  onChange={(e) => {
                    setSlugManuallyEdited(true);
                    setSlug(normalizeSlugInput(e.target.value));
                  }}
                  placeholder="supabase-mcp"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الناشر" : "Publisher / Vendor"}
                </label>
                <input
                  type="text"
                  value={publisher}
                  onChange={(e) => setPublisher(e.target.value)}
                  placeholder="MyShell / Model Context Protocol"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الفئة" : "Category"}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="developer">developer</option>
                  <option value="database">database</option>
                  <option value="cloud">cloud</option>
                  <option value="productivity">productivity</option>
                  <option value="search">search</option>
                  <option value="system">system</option>
                  <option value="ai">ai</option>
                  <option value="automation">automation</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "نوع العنصر" : "Item Type"}
                </label>
                <select
                  value={itemType}
                  onChange={(e) => setItemType(e.target.value as MarketplaceItemType)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="mcp-server">MCP Server</option>
                  <option value="skill">Agent Skill</option>
                  <option value="agent">Autonomous Agent</option>
                  <option value="extension">Extension / App</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "وضع التثبيت" : "Install Mode"}
                </label>
                <select
                  value={installMode}
                  onChange={(e) => setInstallMode(e.target.value as MarketplaceInstallMode)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="remote-mcp">remote-mcp</option>
                  <option value="local-mcp">local-mcp</option>
                  <option value="npx-skills">npx-skills</option>
                  <option value="custom">custom</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "نطاق الظهور" : "Visibility Scope"}
                </label>
                <select
                  value={visibility}
                  onChange={(e) =>
                    setVisibility(e.target.value === "private" ? "private" : "global")
                  }
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="global">{ar ? "عام لجميع المستخدمين" : "Global (All Users)"}</option>
                  <option value="private">{ar ? "خاص بمستخدم محدد" : "Private (Owner UID)"}</option>
                </select>
              </div>

              {visibility === "private" ? (
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "معرّف المستخدم المالك (UID) *" : "Owner User UID *"}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={ownerUid}
                    onChange={(e) => setOwnerUid(e.target.value)}
                    placeholder="user-uid-..."
                    className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                  />
                </div>
              ) : null}
            </div>

            <div>
              <label className="block text-xs font-medium text-foreground">
                {ar ? "الوصف *" : "Description *"}
              </label>
              <textarea
                required
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  ar
                    ? "وصف واضح للقدرات ونطاق العمل في المتجر..."
                    : "Concise capability summary shown in the Marketplace catalog..."
                }
                className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-6 rounded-md border border-border bg-card px-3.5 py-2.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={isPublished}
                  onChange={(e) => setIsPublished(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                <span>{ar ? "منشور للمستخدمين" : "Published in Marketplace"}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={featured}
                  onChange={(e) => setFeatured(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                <span>{ar ? "عنصر مميز (Featured)" : "Featured Highlight"}</span>
              </label>
            </div>
          </section>

          {/* Transport, Endpoint & Auth */}
          <section className="space-y-3 border-t border-border/70 pt-5">
            <h3 className="text-xs font-semibold text-foreground">
              {ar ? "النقل والمصادقة والروابط الآمنة (HTTPS)" : "Transport, Authentication & Safe URLs"}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "البروتوكول الموصى به" : "Recommended Transport"}
                </label>
                <select
                  value={recommendedTransport}
                  onChange={(e) =>
                    setRecommendedTransport(e.target.value as MarketplaceTransport)
                  }
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="streamable-http">streamable-http</option>
                  <option value="stdio">stdio</option>
                  <option value="direct-http">direct-http</option>
                  <option value="sse">sse</option>
                  <option value="device-tunnel">device-tunnel</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "نوع المصادقة" : "Authentication Type"}
                </label>
                <select
                  value={authType}
                  onChange={(e) => setAuthType(e.target.value as MarketplaceAuthType)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus:border-ring focus:outline-none"
                >
                  <option value="none">none</option>
                  <option value="bearer_token">bearer_token</option>
                  <option value="api_key">api_key</option>
                  <option value="oauth2">oauth2</option>
                  <option value="github_app">github_app</option>
                  <option value="basic">basic</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground">
                  {isLocalOrStdio
                    ? ar
                      ? "الرابط الأساسي (اختياري لوضع stdio / المحلي — HTTPS فقط عند الإدخال)"
                      : "Base / Remote Endpoint URL (Optional for local/stdio — HTTPS enforced if set)"
                    : ar
                      ? "الرابط الأساسي HTTPS *"
                      : "Base / Endpoint HTTPS URL *"}
                </label>
                <input
                  type="url"
                  required={!isLocalOrStdio}
                  dir="ltr"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://mcp.example.com/v1"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "ترويسة المصادقة (Header)" : "Auth Header Name"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                  placeholder="Authorization or X-API-Key"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الأيقونة (اسم أو رابط HTTPS)" : "Icon (token or HTTPS URL)"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={iconUrl}
                  onChange={(e) => setIconUrl(e.target.value)}
                  placeholder="github, database, globe or https://..."
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-medium text-foreground">
                  <span>{ar ? "رابط التوثيق" : "Documentation URL"}</span>
                  {isSafeHttpsUrl(docsUrl) ? (
                    <a
                      href={docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-normal text-primary hover:underline"
                    >
                      <span>{ar ? "فتح" : "Open"}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={docsUrl}
                  onChange={(e) => setDocsUrl(e.target.value)}
                  placeholder="https://docs.example.com/mcp"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "مستودع المصدر" : "Source Repository URL"}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={sourceRepo}
                  onChange={(e) => setSourceRepo(e.target.value)}
                  placeholder="https://github.com/org/repo"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "رابط الشعار (HTTPS)" : "Logo Image HTTPS URL"}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://cdn.example.com/logo.png"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Local Runner & Capabilities */}
          <section className="space-y-3 border-t border-border/70 pt-5">
            <h3 className="text-xs font-semibold text-foreground">
              {ar ? "التشغيل والحزمة والقدرات" : "Package Config & Capabilities"}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الحزمة أو صورة الحاوية" : "Package or Container Image"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={packageSpec}
                  onChange={(e) => setPackageSpec(e.target.value)}
                  placeholder="@modelcontextprotocol/server-postgres"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "متغيرات البيئة المقترحة" : "Suggested Env Keys"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={suggestedEnvText}
                  onChange={(e) => setSuggestedEnvText(e.target.value)}
                  placeholder="API_KEY, WORKSPACE_ID"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "الأمر (Command)" : "Runner Command (optional)"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="npx"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "المعطيات (Args CSV)" : "Command Args (CSV)"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder="-y, @modelcontextprotocol/server-filesystem"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "البروتوكولات (CSV)" : "Protocols (CSV)"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={protocolsText}
                  onChange={(e) => setProtocolsText(e.target.value)}
                  placeholder="mcp, streamable-http, rest"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground">
                  {ar ? "القدرات (Capabilities CSV)" : "Capabilities (CSV)"}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={capabilitiesText}
                  onChange={(e) => setCapabilitiesText(e.target.value)}
                  placeholder="search_repos, read_file, query"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-foreground">
                {ar ? "تعليمات التشغيل (Markdown)" : "Instructions Markdown (optional)"}
              </label>
              <textarea
                rows={3}
                dir="ltr"
                value={instructionsMarkdown}
                onChange={(e) => setInstructionsMarkdown(e.target.value)}
                placeholder="Setup prerequisites and safety guidance for operators..."
                className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>
          </section>

          {/* Tool Definitions */}
          <section className="space-y-3 border-t border-border/70 pt-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" />
                <h3 className="text-xs font-semibold text-foreground">
                  {ar
                    ? `تعريفات الأدوات (${tools.length})`
                    : `Tool Definitions (${tools.length})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={addEmptyTool}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{ar ? "إضافة أداة" : "Add Tool"}</span>
              </button>
            </div>

            {tools.length === 0 ? (
              <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                {ar
                  ? "لا توجد تعريفات أدوات مخصصة بعد. يمكنك إضافة أدوات REST أو MCP لهذا العنصر."
                  : "No custom tool definitions added yet. Click Add Tool to declare REST or MCP operations."}
              </p>
            ) : (
              <div className="space-y-3">
                {tools.map((tool, index) => (
                  <div
                    key={tool.localKey}
                    className="rounded-md border border-border bg-card p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground tabular-nums">
                        {ar ? `أداة #${index + 1}` : `Tool #${index + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeToolRow(tool.localKey)}
                        className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{ar ? "حذف" : "Remove"}</span>
                      </button>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={tool.name}
                        onChange={(e) => updateToolRow(tool.localKey, { name: e.target.value })}
                        placeholder={ar ? "اسم الأداة (مثال: query_db)" : "Tool name (e.g. query_db)"}
                        className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={tool.actionKey}
                        onChange={(e) =>
                          updateToolRow(tool.localKey, { actionKey: e.target.value })
                        }
                        placeholder="action_key (optional)"
                        className="h-8 rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <select
                          value={tool.method}
                          onChange={(e) => updateToolRow(tool.localKey, { method: e.target.value })}
                          className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                        >
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                          <option value="PUT">PUT</option>
                          <option value="PATCH">PATCH</option>
                          <option value="DELETE">DELETE</option>
                        </select>
                        <input
                          type="text"
                          required
                          dir="ltr"
                          value={tool.path}
                          onChange={(e) => updateToolRow(tool.localKey, { path: e.target.value })}
                          placeholder="/mcp/tools/query"
                          className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                        />
                      </div>
                      <select
                        value={tool.riskLevel}
                        onChange={(e) =>
                          updateToolRow(tool.localKey, {
                            riskLevel: e.target.value as MarketplaceRiskLevel,
                          })
                        }
                        className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
                      >
                        <option value="read">read</option>
                        <option value="write">write</option>
                        <option value="destructive">destructive</option>
                        <option value="privileged">privileged</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      required
                      value={tool.description}
                      onChange={(e) =>
                        updateToolRow(tool.localKey, { description: e.target.value })
                      }
                      placeholder={
                        ar
                          ? "وصف الأداة ووظيفتها للوكيل *"
                          : "Tool description exposed to agents *"
                      }
                      className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-border bg-background py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center rounded-md border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-accent"
            >
              {ar ? "إلغاء" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {saving ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>
                {saving
                  ? ar
                    ? "جارٍ الحفظ..."
                    : "Saving..."
                  : mode === "create"
                    ? ar
                      ? "إنشاء العنصر"
                      : "Create Catalog Item"
                    : ar
                      ? "حفظ التعديلات"
                      : "Save Changes"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
