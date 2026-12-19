"use client";

import * as React from "react";
import type {
  DeviceRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceTransport,
} from "@myshell/contracts";
import { Activity, FileJson, KeyRound, Plus, SearchCode, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function CustomAppsPanel() {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const [services, setServices] = React.useState<ServiceConnectionRecord[]>([]);
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [showForm, setShowForm] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);

  // Create form state
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState<ServiceConnectionKind>("api");
  const [transport, setTransport] = React.useState<ServiceTransport>("direct-http");
  const [deviceId, setDeviceId] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("");
  const [authType, setAuthType] = React.useState<ServiceAuthType>("bearer");
  const [authHeaderName, setAuthHeaderName] = React.useState("X-API-Key");
  const [token, setToken] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [aiEnabled, setAiEnabled] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  // OpenAPI import & MCP discovery state
  const [showOpenApi, setShowOpenApi] = React.useState(false);
  const [openApiMode, setOpenApiMode] = React.useState<"url" | "json">("url");
  const [openApiUrl, setOpenApiUrl] = React.useState("");
  const [openApiJson, setOpenApiJson] = React.useState("");
  const [importingSpec, setImportingSpec] = React.useState(false);
  const [importedToolsPreview, setImportedToolsPreview] = React.useState<
    Array<{ name: string; method: string; path: string; riskLevel: string }>
  >([]);
  const [discoveredByService, setDiscoveredByService] = React.useState<
    Record<string, Array<{ name: string; description?: string }>>
  >({});

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [servicesRes, devicesRes] = await Promise.all([
        authFetch("/v1/services", { cache: "no-store" }),
        authFetch("/v1/devices", { cache: "no-store" }),
      ]);
      if (servicesRes.ok) {
        const data = (await servicesRes.json()) as { connections?: ServiceConnectionRecord[] };
        setServices(Array.isArray(data.connections) ? data.connections : []);
      }
      if (devicesRes.ok) {
        const data = (await devicesRes.json()) as { devices?: DeviceRecord[] };
        setDevices(Array.isArray(data.devices) ? data.devices : []);
      }
    } catch {
      toast.error(isAr ? "تعذر تحميل التطبيقات المخصصة." : "Unable to load custom apps.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setName("");
    setKind("api");
    setTransport("direct-http");
    setDeviceId("");
    setEndpointUrl("");
    setAuthType("bearer");
    setAuthHeaderName("X-API-Key");
    setToken("");
    setDescription("");
    setAiEnabled(true);
    setShowOpenApi(false);
    setOpenApiUrl("");
    setOpenApiJson("");
    setImportedToolsPreview([]);
  };

  const handleImportOpenApi = async () => {
    const body =
      openApiMode === "url" ? { url: openApiUrl.trim() } : { spec: openApiJson.trim() };
    if (openApiMode === "url" && !openApiUrl.trim()) {
      toast.error(isAr ? "أدخل رابط OpenAPI بصيغة HTTPS." : "Enter an HTTPS OpenAPI URL.");
      return;
    }
    if (openApiMode === "json" && !openApiJson.trim()) {
      toast.error(isAr ? "الصق مواصفة OpenAPI بصيغة JSON." : "Paste an OpenAPI JSON spec.");
      return;
    }
    setImportingSpec(true);
    try {
      const res = await authFetch("/v1/services/import-openapi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {
        error?: string;
        spec?: {
          name: string;
          description: string;
          baseUrl: string;
          sourceSpecVersion: string;
          tools: Array<{ name: string; method: string; path: string; riskLevel: string }>;
        };
      };
      if (!res.ok || !data.spec) {
        toast.error(data.error ?? (isAr ? "تعذر استيراد المواصفة." : "Failed to import OpenAPI spec."));
        return;
      }
      if (data.spec.name && !name.trim()) setName(data.spec.name);
      if (data.spec.baseUrl) setEndpointUrl(data.spec.baseUrl);
      if (data.spec.description && !description.trim()) setDescription(data.spec.description);
      setKind("api");
      setImportedToolsPreview(data.spec.tools);
      setShowOpenApi(false);
      toast.success(
        isAr
          ? `تم تحليل OpenAPI ${data.spec.sourceSpecVersion} (${data.spec.tools.length} أداة).`
          : `Parsed OpenAPI ${data.spec.sourceSpecVersion} (${data.spec.tools.length} operations).`,
      );
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setImportingSpec(false);
    }
  };

  const handleDiscoverTools = async (svc: ServiceConnectionRecord) => {
    setBusyId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}/discover-tools`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        tools?: Array<{ name: string; description?: string }>;
      };
      if (!res.ok || !Array.isArray(data.tools)) {
        toast.error(data.error ?? data.message ?? (isAr ? "تعذر اكتشاف الأدوات." : "Could not discover MCP tools."));
        return;
      }
      setDiscoveredByService((prev) => ({ ...prev, [svc.id]: data.tools ?? [] }));
      toast.success(
        isAr
          ? `تم اكتشاف ${data.tools.length} أداة في ${svc.name}.`
          : `Discovered ${data.tools.length} tools from ${svc.name}.`,
      );
      await load();
    } catch {
      toast.error(isAr ? "تعذر اكتشاف الأدوات." : "Unable to discover MCP tools.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim()) {
      toast.error(isAr ? "أدخل الاسم وعنوان نقطة النهاية." : "Enter a name and endpoint URL.");
      return;
    }
    if (transport === "device-tunnel" && !deviceId) {
      toast.error(isAr ? "اختر الجهاز لنفق الاتصال." : "Select a device for tunnel transport.");
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch("/v1/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          kind,
          transport,
          endpointUrl: endpointUrl.trim(),
          authType,
          aiEnabled,
          ...(transport === "device-tunnel" && deviceId ? { deviceId } : {}),
          ...(authType === "api-key" && authHeaderName.trim()
            ? { authHeaderName: authHeaderName.trim() }
            : {}),
          ...(authType !== "none" && token.trim() ? { token: token.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (isAr ? "تعذرت إضافة التطبيق المخصص." : "Could not add custom app."));
        return;
      }
      toast.success(isAr ? "تمت إضافة التطبيق المخصص وتشفير بياناته." : "Custom app added and encrypted.");
      resetForm();
      setShowForm(false);
      await load();
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (svc: ServiceConnectionRecord) => {
    setBusyId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}/test`, {
        method: "POST",
      });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (data.ok) {
        toast.success(`${svc.name}: ${data.message ?? (isAr ? "متصل" : "Healthy")}`);
      } else {
        toast.error(`${svc.name}: ${data.message ?? (isAr ? "فشل الاتصال" : "Failed")}`);
      }
      await load();
    } catch {
      toast.error(isAr ? "تعذر اختبار الاتصال." : "Unable to test connection.");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMcp = async (svc: ServiceConnectionRecord) => {
    setBusyId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiEnabled: !svc.aiEnabled }),
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر تحديث إعداد MCP." : "Could not update MCP setting.");
        return;
      }
      toast.success(
        !svc.aiEnabled
          ? isAr ? "تم تفعيل ظهور التطبيق في MCP." : "Enabled in MCP gateway."
          : isAr ? "تم إيقاف ظهور التطبيق في MCP." : "Disabled in MCP gateway.",
      );
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (svc: ServiceConnectionRecord) => {
    setBusyId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر حذف التطبيق." : "Could not delete custom app.");
        return;
      }
      setConfirmDeleteId(null);
      toast.success(isAr ? "تم حذف التطبيق المخصص." : "Custom app removed.");
      await load();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5" dir={dir}>
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm font-semibold text-foreground">
            {isAr ? "التطبيقات المخصصة (مفتاحك الخاص)" : "Custom Apps (Bring Your Own API / Token)"}
          </h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {isAr
              ? "أضف واجهات REST خاصة بك، أو خوادم MCP مخصصة، أو نسخاً ذاتية الاستضافة (مثل GitLab/GitHub Enterprise أو Coolify أو Docker). تُشفّر الرموز بالكامل على الخادم."
              : "Connect your own REST APIs, private MCP servers, or self-hosted instances (GitHub/GitLab Enterprise, Coolify, Docker Engine) using encrypted Bearer, API Key, or Basic credentials."}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => setShowForm((v) => !v)}
          className="h-9 shrink-0 whitespace-nowrap"
        >
          {showForm ? <X className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
          <span>
            {showForm
              ? isAr ? "إغلاق النموذج" : "Close Form"
              : isAr ? "إضافة تطبيق مخصص" : "Add Custom App"}
          </span>
        </Button>
      </div>

      {showForm && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="space-y-4 rounded-xl border bg-card p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <span className="text-xs font-semibold text-foreground">
              {isAr ? "إعداد التطبيق المخصص" : "Custom App Configuration"}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowOpenApi((v) => !v)}
              className="h-8 gap-1.5 text-xs whitespace-nowrap shrink-0"
            >
              <FileJson className="size-3.5 text-primary" aria-hidden="true" />
              <span>{isAr ? "استيراد OpenAPI" : "Import OpenAPI"}</span>
            </Button>
          </div>

          {showOpenApi && (
            <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3">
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
                  {isAr ? "رابط HTTPS" : "HTTPS URL"}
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
                  {isAr ? "لصق JSON" : "Paste JSON"}
                </button>
              </div>
              {openApiMode === "url" ? (
                <Input
                  type="url"
                  dir="ltr"
                  value={openApiUrl}
                  onChange={(e) => setOpenApiUrl(e.target.value)}
                  placeholder="https://api.example.com/openapi.json"
                  className="min-h-9 font-mono text-xs"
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
                <Button
                  type="button"
                  size="sm"
                  disabled={importingSpec}
                  onClick={() => void handleImportOpenApi()}
                  className="h-8 text-xs"
                >
                  {importingSpec
                    ? isAr ? "جارٍ الاستيراد..." : "Importing..."
                    : isAr ? "تعبئة الحقول تلقائياً" : "Auto-Fill From Spec"}
                </Button>
              </div>
            </div>
          )}

          {importedToolsPreview.length > 0 && (
            <div className="rounded-lg border bg-muted/20 p-3 space-y-1.5">
              <p className="text-[11px] font-medium text-foreground tabular-nums">
                {isAr
                  ? `تم اكتشاف ${importedToolsPreview.length} عملية من OpenAPI:`
                  : `Detected ${importedToolsPreview.length} operations from OpenAPI:`}
              </p>
              <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto" dir="ltr">
                {importedToolsPreview.slice(0, 12).map((tool) => (
                  <span
                    key={`${tool.method}:${tool.path}`}
                    className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {tool.method} {tool.path}
                  </span>
                ))}
                {importedToolsPreview.length > 12 && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    +{importedToolsPreview.length - 12}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="custom-app-name" className="text-xs">
                {isAr ? "اسم التطبيق" : "App Name"}
              </Label>
              <Input
                id="custom-app-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isAr ? "مثال: Internal CRM API" : "e.g. Internal CRM API"}
                required
                className="min-h-10"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{isAr ? "النوع" : "Service Type"}</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as ServiceConnectionKind)}>
                <SelectTrigger className="min-h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="api">REST API</SelectItem>
                  <SelectItem value="mcp">Custom MCP Server</SelectItem>
                  <SelectItem value="coolify">Self-Hosted Coolify</SelectItem>
                  <SelectItem value="docker">Docker Engine</SelectItem>
                  <SelectItem value="database">Database Gateway</SelectItem>
                  <SelectItem value="nginx">Nginx / Reverse Proxy</SelectItem>
                  <SelectItem value="other">{isAr ? "أخرى" : "Other"}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">{isAr ? "طريقة الوصول" : "Transport"}</Label>
              <Select value={transport} onValueChange={(v) => setTransport(v as ServiceTransport)}>
                <SelectTrigger className="min-h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="direct-http">
                    {isAr ? "اتصال مباشر (HTTPS)" : "Direct HTTP(S)"}
                  </SelectItem>
                  <SelectItem value="device-tunnel">
                    {isAr ? "عبر نفق جهاز" : "Device Tunnel"}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="custom-app-url" className="text-xs">
                {isAr ? "عنوان نقطة النهاية (Endpoint URL)" : "Endpoint URL"}
              </Label>
              <Input
                id="custom-app-url"
                dir="ltr"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://api.internal.example.com"
                required
                className="min-h-10 font-mono text-xs"
              />
            </div>

            {transport === "device-tunnel" ? (
              <div className="space-y-1.5">
                <Label className="text-xs">{isAr ? "الجهاز المستهدف" : "Target Device"}</Label>
                <Select value={deviceId} onValueChange={setDeviceId}>
                  <SelectTrigger className="min-h-10">
                    <SelectValue placeholder={isAr ? "اختر جهازاً" : "Select device"} />
                  </SelectTrigger>
                  <SelectContent>
                    {devices.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name} ({d.hostname})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="custom-app-desc" className="text-xs">
                  {isAr ? "وصف مختصر (اختياري)" : "Description (optional)"}
                </Label>
                <Input
                  id="custom-app-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={isAr ? "استخدام هذا الربط..." : "Used for internal deployments..."}
                  className="min-h-10"
                />
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{isAr ? "نوع المصادقة" : "Authentication"}</Label>
              <Select value={authType} onValueChange={(v) => setAuthType(v as ServiceAuthType)}>
                <SelectTrigger className="min-h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bearer">Bearer Token</SelectItem>
                  <SelectItem value="api-key">API Key Header</SelectItem>
                  <SelectItem value="basic">HTTP Basic</SelectItem>
                  <SelectItem value="none">{isAr ? "بدون مصادقة" : "None / Public"}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {authType === "api-key" && (
              <div className="space-y-1.5">
                <Label htmlFor="custom-app-header" className="text-xs">
                  {isAr ? "اسم الترويسة (Header)" : "Header Name"}
                </Label>
                <Input
                  id="custom-app-header"
                  dir="ltr"
                  value={authHeaderName}
                  onChange={(e) => setAuthHeaderName(e.target.value)}
                  placeholder="X-API-Key"
                  className="min-h-10 font-mono text-xs"
                />
              </div>
            )}

            {authType !== "none" && (
              <div className={`space-y-1.5 ${authType === "api-key" ? "" : "sm:col-span-2"}`}>
                <Label htmlFor="custom-app-token" className="text-xs">
                  {isAr ? "الرمز / المفتاح (مشفّر AES-256-GCM)" : "Secret Token / API Key (encrypted)"}
                </Label>
                <Input
                  id="custom-app-token"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={authType === "basic" ? "user:password" : "sk_... / pat_..."}
                  className="min-h-10 font-mono text-xs"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              <span>{isAr ? "إتاحة الأدوات عبر بوابة /mcp" : "Expose tools through /mcp gateway"}</span>
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  resetForm();
                  setShowForm(false);
                }}
                className="h-9"
              >
                {isAr ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" disabled={saving} className="h-9">
                {saving
                  ? isAr ? "جارٍ الحفظ..." : "Saving..."
                  : isAr ? "حفظ التطبيق المخصص" : "Save Custom App"}
              </Button>
            </div>
          </div>
        </form>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-36 animate-pulse rounded-xl border bg-muted/30" />
          ))}
        </div>
      ) : services.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-10 text-center">
          <KeyRound className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            {isAr
              ? "لا توجد تطبيقات مخصصة بعد. استخدم هذا القسم لربط واجهات API الخاصة أو النسخ ذاتية الاستضافة."
              : "No custom apps added yet. Add private APIs, self-hosted services, or custom MCP servers here."}
          </p>
          {!showForm && (
            <Button type="button" size="sm" variant="outline" onClick={() => setShowForm(true)}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{isAr ? "إضافة أول تطبيق مخصص" : "Add First Custom App"}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {services.map((svc) => {
            const isBusy = busyId === svc.id;
            const confirming = confirmDeleteId === svc.id;
            const isMcp = svc.kind === "mcp" || /\/mcp(?:\/|$)/i.test(svc.endpointUrl);
            const discoveredTools = discoveredByService[svc.id];
            return (
              <div
                key={svc.id}
                className="space-y-2.5 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-sm font-semibold text-foreground">{svc.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {svc.kind} · {svc.authType} · {svc.transport}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          svc.status === "healthy"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : svc.status === "error" || svc.status === "unreachable"
                              ? "text-destructive"
                              : "text-muted-foreground"
                        }`}
                      >
                        {svc.status}
                      </span>
                    </div>
                    <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                      {svc.endpointUrl}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleMcp(svc)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                        svc.aiEnabled
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground"
                      }`}
                    >
                      {svc.aiEnabled ? (isAr ? "MCP مفعّل" : "MCP On") : isAr ? "MCP معطّل" : "MCP Off"}
                    </button>

                    {isMcp && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleDiscoverTools(svc)}
                        className="h-8 gap-1.5 whitespace-nowrap"
                      >
                        <SearchCode className="size-3.5" aria-hidden="true" />
                        <span>{isAr ? "اكتشاف الأدوات" : "Discover Tools"}</span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleTest(svc)}
                      className="h-8 whitespace-nowrap"
                    >
                      <Activity className="size-3.5" aria-hidden="true" />
                      <span>{isAr ? "اختبار" : "Test"}</span>
                    </Button>

                  {confirming ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={isBusy}
                        onClick={() => void handleDelete(svc)}
                        className="h-8 text-xs"
                      >
                        {isAr ? "تأكيد" : "Confirm"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-8 text-xs"
                      >
                        {isAr ? "إلغاء" : "Cancel"}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      aria-label={isAr ? `حذف ${svc.name}` : `Delete ${svc.name}`}
                      onClick={() => setConfirmDeleteId(svc.id)}
                      className="h-8 px-2 text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                </div>

                {discoveredTools && discoveredTools.length > 0 && (
                  <div className="rounded-lg border bg-muted/20 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-medium text-foreground tabular-nums">
                      {isAr
                        ? `الأدوات المكتشفة (${discoveredTools.length}):`
                        : `Discovered MCP Tools (${discoveredTools.length}):`}
                    </p>
                    <div className="flex flex-wrap gap-1.5" dir="ltr">
                      {discoveredTools.map((tool) => (
                        <span
                          key={tool.name}
                          title={tool.description ?? tool.name}
                          className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                        >
                          {tool.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
