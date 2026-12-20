"use client";

import * as React from "react";
import type {
  AppProtocol,
  DeviceRecord,
  OperationRisk,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceTransport,
} from "@myshell/contracts";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileJson,
  KeyRound,
  Lock,
  Plus,
  SearchCode,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  PrivateToolBuilder,
  serializePrivateTools,
  toPrivateToolDraft,
  type PrivateToolDraft,
} from "@/components/dashboard/private-tool-builder";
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

export interface PrivateCustomAppRecord {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  docsUrl: string | null;
  recommendedTransport: "direct-http" | "device-tunnel";
  authType: string;
  authHeaderName: string | null;
  baseUrl: string;
  iconUrl: string | null;
  protocols: AppProtocol[];
  createdAt: string;
  updatedAt: string;
  tools: Array<{
    id: string;
    appId: string;
    actionKey: string | null;
    name: string;
    labelAr: string | null;
    description: string;
    descriptionAr: string | null;
    method: string;
    path: string;
    parametersSchemaJson: Record<string, unknown>;
    riskLevel: string;
  }>;
  account: {
    id: string;
    accountLabel: string;
    endpointUrl: string;
    hasToken: boolean;
    tokenMasked: string | null;
    mcpEnabled: boolean;
    allowedRisks: OperationRisk[];
    requireApprovalFor: OperationRisk[];
    status: string;
  } | null;
}

interface ProbeFeedback {
  reachable: boolean;
  httpStatus: number | null;
  latencyMs: number;
  error?: string;
  checkedAt: string;
}

interface CustomAppsPanelProps {
  onPrivateAppsChanged?: (apps: PrivateCustomAppRecord[]) => void;
  onOpenPrivateApp?: (app: PrivateCustomAppRecord) => void;
}

const RISK_OPTIONS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

function slugifyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

export function CustomAppsPanel({
  onPrivateAppsChanged,
  onOpenPrivateApp,
}: CustomAppsPanelProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  // Private Custom Apps state (/v1/apps/custom)
  const [privateApps, setPrivateApps] = React.useState<PrivateCustomAppRecord[]>([]);
  const [loadingPrivate, setLoadingPrivate] = React.useState(true);
  const [showPrivateForm, setShowPrivateForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [busyPrivateId, setBusyPrivateId] = React.useState<string | null>(null);
  const [confirmDeletePrivateId, setConfirmDeletePrivateId] = React.useState<string | null>(null);
  const [probeById, setProbeById] = React.useState<Record<string, ProbeFeedback>>({});

  // Private app form fields
  const [privName, setPrivName] = React.useState("");
  const [privSlug, setPrivSlug] = React.useState("");
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [privCategory, setPrivCategory] = React.useState("custom");
  const [privDescription, setPrivDescription] = React.useState("");
  const [privBaseUrl, setPrivBaseUrl] = React.useState("");
  const [privDocsUrl, setPrivDocsUrl] = React.useState("");
  const [privAuthType, setPrivAuthType] = React.useState<"bearer_token" | "api_key" | "basic" | "none">(
    "bearer_token",
  );
  const [privAuthHeader, setPrivAuthHeader] = React.useState("X-API-Key");
  const [privAccountLabel, setPrivAccountLabel] = React.useState("");
  const [privToken, setPrivToken] = React.useState("");
  const [privMcpEnabled, setPrivMcpEnabled] = React.useState(true);
  const [privAllowedRisks, setPrivAllowedRisks] = React.useState<OperationRisk[]>(["read"]);
  const [privApprovalRisks, setPrivApprovalRisks] = React.useState<OperationRisk[]>([
    "write",
    "destructive",
    "privileged",
  ]);
  const [privTools, setPrivTools] = React.useState<PrivateToolDraft[]>([]);
  const [savingPrivate, setSavingPrivate] = React.useState(false);

  // OpenAPI importer state for private apps
  const [showOpenApi, setShowOpenApi] = React.useState(false);
  const [openApiMode, setOpenApiMode] = React.useState<"url" | "json">("url");
  const [openApiUrl, setOpenApiUrl] = React.useState("");
  const [openApiJson, setOpenApiJson] = React.useState("");
  const [importingSpec, setImportingSpec] = React.useState(false);

  // Legacy Proxy Hub & Device Tunnel Bridges (/v1/services)
  const [showBridgesSection, setShowBridgesSection] = React.useState(false);
  const [services, setServices] = React.useState<ServiceConnectionRecord[]>([]);
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [showBridgeForm, setShowBridgeForm] = React.useState(false);
  const [busyServiceId, setBusyServiceId] = React.useState<string | null>(null);
  const [confirmDeleteServiceId, setConfirmDeleteServiceId] = React.useState<string | null>(null);
  const [discoveredByService, setDiscoveredByService] = React.useState<
    Record<string, Array<{ name: string; description?: string }>>
  >({});

  // Bridge form state
  const [svcName, setSvcName] = React.useState("");
  const [svcKind, setSvcKind] = React.useState<ServiceConnectionKind>("mcp");
  const [svcTransport, setSvcTransport] = React.useState<ServiceTransport>("device-tunnel");
  const [svcDeviceId, setSvcDeviceId] = React.useState("");
  const [svcEndpointUrl, setSvcEndpointUrl] = React.useState("");
  const [svcAuthType, setSvcAuthType] = React.useState<ServiceAuthType>("bearer");
  const [svcAuthHeaderName, setSvcAuthHeaderName] = React.useState("X-API-Key");
  const [svcToken, setSvcToken] = React.useState("");
  const [svcDescription, setSvcDescription] = React.useState("");
  const [svcAiEnabled, setSvcAiEnabled] = React.useState(true);
  const [savingBridge, setSavingBridge] = React.useState(false);

  const onPrivateAppsChangedRef = React.useRef(onPrivateAppsChanged);
  onPrivateAppsChangedRef.current = onPrivateAppsChanged;

  const loadAll = React.useCallback(async () => {
    setLoadingPrivate(true);
    try {
      const [customRes, servicesRes, devicesRes] = await Promise.all([
        authFetch("/v1/apps/custom", { cache: "no-store" }),
        authFetch("/v1/services", { cache: "no-store" }),
        authFetch("/v1/devices", { cache: "no-store" }),
      ]);
      if (customRes.ok) {
        const customData = (await customRes.json()) as { apps?: PrivateCustomAppRecord[] };
        const list = Array.isArray(customData.apps) ? customData.apps : [];
        setPrivateApps(list);
        onPrivateAppsChangedRef.current?.(list);
      }
      if (servicesRes.ok) {
        const svcData = (await servicesRes.json()) as { connections?: ServiceConnectionRecord[] };
        const list = Array.isArray(svcData.connections) ? svcData.connections : [];
        setServices(list);
        if (list.length > 0) setShowBridgesSection(true);
      }
      if (devicesRes.ok) {
        const devData = (await devicesRes.json()) as { devices?: DeviceRecord[] };
        setDevices(Array.isArray(devData.devices) ? devData.devices : []);
      }
    } catch {
      toast.error(isAr ? "تعذر تحميل تطبيقاتك الخاصة." : "Unable to load private apps.");
    } finally {
      setLoadingPrivate(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resetPrivateForm = () => {
    setEditingId(null);
    setPrivName("");
    setPrivSlug("");
    setSlugTouched(false);
    setPrivCategory("custom");
    setPrivDescription("");
    setPrivBaseUrl("");
    setPrivDocsUrl("");
    setPrivAuthType("bearer_token");
    setPrivAuthHeader("X-API-Key");
    setPrivAccountLabel("");
    setPrivToken("");
    setPrivMcpEnabled(true);
    setPrivAllowedRisks(["read"]);
    setPrivApprovalRisks(["write", "destructive", "privileged"]);
    setPrivTools([]);
    setShowOpenApi(false);
    setOpenApiUrl("");
    setOpenApiJson("");
  };

  const openCreatePrivate = () => {
    resetPrivateForm();
    setShowPrivateForm(true);
  };

  const openEditPrivate = (app: PrivateCustomAppRecord) => {
    setEditingId(app.id);
    setPrivName(app.name);
    setPrivSlug(app.slug);
    setSlugTouched(true);
    setPrivCategory(app.category || "custom");
    setPrivDescription(app.description || "");
    setPrivBaseUrl(app.baseUrl);
    setPrivDocsUrl(app.docsUrl || "");
    const normalizedAuth = (
      ["bearer_token", "api_key", "basic", "none"].includes(app.authType)
        ? app.authType
        : "bearer_token"
    ) as "bearer_token" | "api_key" | "basic" | "none";
    setPrivAuthType(normalizedAuth);
    setPrivAuthHeader(app.authHeaderName || "X-API-Key");
    setPrivAccountLabel(app.account?.accountLabel || "");
    setPrivToken("");
    setPrivMcpEnabled(app.account?.mcpEnabled ?? true);
    setPrivAllowedRisks(app.account?.allowedRisks ?? ["read"]);
    setPrivApprovalRisks(
      app.account?.requireApprovalFor ?? ["write", "destructive", "privileged"],
    );
    setPrivTools(
      app.tools.map((t) =>
        toPrivateToolDraft({
          id: t.id,
          name: t.name,
          labelAr: t.labelAr,
          description: t.description,
          descriptionAr: t.descriptionAr,
          method: t.method,
          path: t.path,
          riskLevel: t.riskLevel,
          parametersSchemaJson: t.parametersSchemaJson,
        }),
      ),
    );
    setShowOpenApi(false);
    setShowPrivateForm(true);
  };

  const handleImportOpenApiForPrivate = async () => {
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
      const res = await authFetch("/v1/apps/custom/import-openapi", {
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
          tools: Array<{
            name: string;
            description: string;
            method: string;
            path: string;
            riskLevel: string;
            parametersSchemaJson?: Record<string, unknown>;
          }>;
        };
      };
      if (!res.ok || !data.spec) {
        toast.error(data.error ?? (isAr ? "تعذر استيراد المواصفة." : "Failed to import OpenAPI spec."));
        return;
      }
      if (data.spec.name && !privName.trim()) {
        setPrivName(data.spec.name);
        if (!slugTouched) setPrivSlug(slugifyName(data.spec.name));
      }
      if (data.spec.baseUrl) setPrivBaseUrl(data.spec.baseUrl);
      if (data.spec.description && !privDescription.trim()) setPrivDescription(data.spec.description);
      const importedDrafts = data.spec.tools.map((t) => toPrivateToolDraft(t));
      setPrivTools(importedDrafts);
      setShowOpenApi(false);
      toast.success(
        isAr
          ? `تم استيراد ${importedDrafts.length} أداة من OpenAPI ${data.spec.sourceSpecVersion}.`
          : `Imported ${importedDrafts.length} tools from OpenAPI ${data.spec.sourceSpecVersion}.`,
      );
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setImportingSpec(false);
    }
  };

  const handleSavePrivateApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSlug = slugifyName(privSlug || privName);
    if (!privName.trim() || !resolvedSlug || !privBaseUrl.trim()) {
      toast.error(
        isAr
          ? "أدخل الاسم والمعرّف وعنوان API الأساسي."
          : "Enter app name, slug, and base URL.",
      );
      return;
    }

    setSavingPrivate(true);
    try {
      const payload = {
        slug: resolvedSlug,
        name: privName.trim(),
        category: privCategory.trim() || "custom",
        description: privDescription.trim() || "Private custom integration",
        baseUrl: privBaseUrl.trim(),
        ...(privDocsUrl.trim() ? { docsUrl: privDocsUrl.trim() } : {}),
        recommendedTransport: "direct-http" as const,
        authType: privAuthType,
        ...(privAuthType === "api_key" && privAuthHeader.trim()
          ? { authHeaderName: privAuthHeader.trim() }
          : {}),
        ...(privAccountLabel.trim() ? { accountLabel: privAccountLabel.trim() } : {}),
        ...(privAuthType !== "none" && privToken.trim() ? { token: privToken.trim() } : {}),
        mcpEnabled: privMcpEnabled,
        allowedRisks: privAllowedRisks.length > 0 ? privAllowedRisks : ["read"],
        requireApprovalFor: privApprovalRisks,
        tools: serializePrivateTools(privTools),
      };

      const res = await authFetch(
        editingId ? `/v1/apps/custom/${encodeURIComponent(editingId)}` : "/v1/apps/custom",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await res.json()) as { error?: string; app?: PrivateCustomAppRecord };
      if (!res.ok) {
        const msg =
          data.error === "app-slug-conflicts-with-marketplace"
            ? isAr
              ? "هذا المعرّف محجوز في المتجر الرسمي. اختر معرّفاً مختلفاً."
              : "This slug conflicts with a Marketplace app. Choose a different slug."
            : data.error === "app-slug-already-exists"
              ? isAr
                ? "لديك تطبيق خاص بنفس المعرّف بالفعل."
                : "You already have a private app with this slug."
              : data.error ?? (isAr ? "تعذر حفظ التطبيق الخاص." : "Failed to save private app.");
        toast.error(msg);
        return;
      }

      toast.success(
        editingId
          ? isAr
            ? "تم تحديث التطبيق الخاص."
            : "Private app updated."
          : isAr
            ? "تم إنشاء التطبيق الخاص وتشفير بياناته."
            : "Private app created and encrypted.",
      );
      resetPrivateForm();
      setShowPrivateForm(false);
      await loadAll();
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setSavingPrivate(false);
    }
  };

  const handleProbePrivate = async (app: PrivateCustomAppRecord) => {
    setBusyPrivateId(app.id);
    try {
      const res = await authFetch(`/v1/apps/custom/${encodeURIComponent(app.id)}/probe`, {
        method: "POST",
      });
      const data = (await res.json()) as ProbeFeedback & { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (isAr ? "فشل فحص الخادم." : "Endpoint probe failed."));
        return;
      }
      setProbeById((prev) => ({ ...prev, [app.id]: data }));
      if (data.reachable) {
        toast.success(
          `${app.name}: HTTP ${data.httpStatus ?? "OK"} · ${data.latencyMs}ms`,
        );
      } else {
        toast.error(`${app.name}: ${data.error ?? (isAr ? "غير قابل للوصول" : "Unreachable")}`);
      }
    } catch {
      toast.error(isAr ? "تعذر فحص نقطة النهاية." : "Unable to probe endpoint.");
    } finally {
      setBusyPrivateId(null);
    }
  };

  const handleDeletePrivate = async (app: PrivateCustomAppRecord) => {
    setBusyPrivateId(app.id);
    try {
      const res = await authFetch(`/v1/apps/custom/${encodeURIComponent(app.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر حذف التطبيق الخاص." : "Could not delete private app.");
        return;
      }
      setConfirmDeletePrivateId(null);
      if (editingId === app.id) {
        resetPrivateForm();
        setShowPrivateForm(false);
      }
      toast.success(isAr ? "تم حذف التطبيق الخاص." : "Private app deleted.");
      await loadAll();
    } finally {
      setBusyPrivateId(null);
    }
  };

  // --- Legacy Proxy Hub / Tunnel Bridge handlers ---
  const handleCreateBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!svcName.trim() || !svcEndpointUrl.trim()) {
      toast.error(isAr ? "أدخل الاسم وعنوان نقطة النهاية." : "Enter a name and endpoint URL.");
      return;
    }
    if (svcTransport === "device-tunnel" && !svcDeviceId) {
      toast.error(isAr ? "اختر الجهاز لنفق الاتصال." : "Select a device for tunnel transport.");
      return;
    }
    setSavingBridge(true);
    try {
      const res = await authFetch("/v1/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: svcName.trim(),
          kind: svcKind,
          transport: svcTransport,
          endpointUrl: svcEndpointUrl.trim(),
          authType: svcAuthType,
          aiEnabled: svcAiEnabled,
          ...(svcTransport === "device-tunnel" && svcDeviceId ? { deviceId: svcDeviceId } : {}),
          ...(svcAuthType === "api-key" && svcAuthHeaderName.trim()
            ? { authHeaderName: svcAuthHeaderName.trim() }
            : {}),
          ...(svcAuthType !== "none" && svcToken.trim() ? { token: svcToken.trim() } : {}),
          ...(svcDescription.trim() ? { description: svcDescription.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (isAr ? "تعذرت إضافة الجسر." : "Could not add bridge."));
        return;
      }
      toast.success(isAr ? "تمت إضافة جسر الخدمة." : "Bridge connection saved.");
      setSvcName("");
      setSvcEndpointUrl("");
      setSvcToken("");
      setSvcDescription("");
      setShowBridgeForm(false);
      await loadAll();
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setSavingBridge(false);
    }
  };

  const handleDiscoverBridgeTools = async (svc: ServiceConnectionRecord) => {
    setBusyServiceId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}/discover-tools`, {
        method: "POST",
      });
      const data = (await res.json()) as {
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
      await loadAll();
    } finally {
      setBusyServiceId(null);
    }
  };

  const handleTestBridge = async (svc: ServiceConnectionRecord) => {
    setBusyServiceId(svc.id);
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
      await loadAll();
    } finally {
      setBusyServiceId(null);
    }
  };

  const handleDeleteBridge = async (svc: ServiceConnectionRecord) => {
    setBusyServiceId(svc.id);
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(svc.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر حذف الجسر." : "Could not remove bridge.");
        return;
      }
      setConfirmDeleteServiceId(null);
      toast.success(isAr ? "تمت إزالة الجسر." : "Bridge removed.");
      await loadAll();
    } finally {
      setBusyServiceId(null);
    }
  };

  const toggleRisk = (list: OperationRisk[], setList: (next: OperationRisk[]) => void, risk: OperationRisk) => {
    setList(list.includes(risk) ? list.filter((item) => item !== risk) : [...list, risk]);
  };

  return (
    <div className="space-y-6" dir={dir}>
      {/* Private Custom Apps Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-5">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2">
            <Lock className="size-4 text-primary shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">
              {isAr
                ? "تطبيقاتي الخاصة (مرئية ومشغّلة لك وحدك)"
                : "Private Custom Apps (Scoped Exclusively to Your Account)"}
            </h2>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {isAr
              ? "أنشئ تطبيقات غير موجودة في المتجر العام واستورد مواصفات OpenAPI أو ابنِ أدواتك بصرياً. تظل التعريفات والرموز المشفّرة خاصة بحسابك فقط ولا تظهر لأي مستخدم آخر."
              : "Build private APIs and toolkits not listed in the public Marketplace. Every tool schema, base URL, and encrypted token belongs strictly to your account and is never visible to other users."}
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => (showPrivateForm ? setShowPrivateForm(false) : openCreatePrivate())}
          className="h-9 shrink-0 whitespace-nowrap"
        >
          {showPrivateForm ? (
            <X className="size-4" aria-hidden="true" />
          ) : (
            <Plus className="size-4" aria-hidden="true" />
          )}
          <span>
            {showPrivateForm
              ? isAr
                ? "إغلاق النموذج"
                : "Close Form"
              : isAr
                ? "إنشاء تطبيق خاص"
                : "New Private App"}
          </span>
        </Button>
      </div>

      {/* Create / Edit Private Custom App Form */}
      {showPrivateForm && (
        <form onSubmit={(e) => void handleSavePrivateApp(e)} className="space-y-4 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <span className="text-xs font-semibold text-foreground">
              {editingId
                ? isAr
                  ? `تعديل التطبيق الخاص: ${privName}`
                  : `Edit Private App: ${privName}`
                : isAr
                  ? "إنشاء تطبيق خاص جديد"
                  : "Create Private Custom App"}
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
            <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3.5">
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
                  rows={5}
                  dir="ltr"
                  value={openApiJson}
                  onChange={(e) => setOpenApiJson(e.target.value)}
                  placeholder='{"openapi":"3.0.3","info":{"title":"Internal Orders"},"servers":[{"url":"https://orders.example.com"}],"paths":{...}}'
                  className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground"
                />
              )}
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={importingSpec}
                  onClick={() => void handleImportOpenApiForPrivate()}
                  className="h-8 text-xs"
                >
                  {importingSpec
                    ? isAr
                      ? "جارٍ الاستيراد..."
                      : "Importing..."
                    : isAr
                      ? "استيراد وتعبئة الأدوات"
                      : "Parse & Populate Tools"}
                </Button>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="priv-app-name" className="text-xs">
                {isAr ? "اسم التطبيق" : "App Name"}
              </Label>
              <Input
                id="priv-app-name"
                value={privName}
                onChange={(e) => {
                  setPrivName(e.target.value);
                  if (!slugTouched) setPrivSlug(slugifyName(e.target.value));
                }}
                placeholder={isAr ? "مثال: Internal Billing API" : "e.g. Internal Billing API"}
                required
                className="min-h-10"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="priv-app-slug" className="text-xs">
                {isAr ? "المعرّف (Slug)" : "Unique Slug"}
              </Label>
              <Input
                id="priv-app-slug"
                dir="ltr"
                value={privSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setPrivSlug(e.target.value);
                }}
                placeholder="internal-billing"
                required
                className="min-h-10 font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="priv-app-cat" className="text-xs">
                {isAr ? "التصنيف" : "Category"}
              </Label>
              <Input
                id="priv-app-cat"
                value={privCategory}
                onChange={(e) => setPrivCategory(e.target.value)}
                placeholder="custom"
                className="min-h-10"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="priv-app-url" className="text-xs">
                {isAr ? "عنوان API الأساسي (HTTPS)" : "Base API URL (HTTPS)"}
              </Label>
              <Input
                id="priv-app-url"
                dir="ltr"
                value={privBaseUrl}
                onChange={(e) => setPrivBaseUrl(e.target.value)}
                placeholder="https://api.internal.example.com"
                required
                className="min-h-10 font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="priv-app-desc" className="text-xs">
                {isAr ? "الوصف" : "Description"}
              </Label>
              <Input
                id="priv-app-desc"
                value={privDescription}
                onChange={(e) => setPrivDescription(e.target.value)}
                placeholder={isAr ? "وصف مختصر لوظيفة التطبيق..." : "Internal operations API for my workspace"}
                className="min-h-10"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{isAr ? "نوع المصادقة" : "Authentication"}</Label>
              <Select
                value={privAuthType}
                onValueChange={(v) =>
                  setPrivAuthType(v as "bearer_token" | "api_key" | "basic" | "none")
                }
              >
                <SelectTrigger className="min-h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bearer_token">Bearer Token</SelectItem>
                  <SelectItem value="api_key">API Key Header</SelectItem>
                  <SelectItem value="basic">HTTP Basic</SelectItem>
                  <SelectItem value="none">{isAr ? "بدون مصادقة" : "None"}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {privAuthType === "api_key" && (
              <div className="space-y-1.5">
                <Label htmlFor="priv-app-header" className="text-xs">
                  {isAr ? "اسم الترويسة (Header)" : "API Key Header"}
                </Label>
                <Input
                  id="priv-app-header"
                  dir="ltr"
                  value={privAuthHeader}
                  onChange={(e) => setPrivAuthHeader(e.target.value)}
                  placeholder="X-API-Key"
                  className="min-h-10 font-mono text-xs"
                />
              </div>
            )}

            {privAuthType !== "none" && (
              <div className={`space-y-1.5 ${privAuthType === "api_key" ? "" : "sm:col-span-2"}`}>
                <Label htmlFor="priv-app-token" className="text-xs">
                  {editingId
                    ? isAr
                      ? "تحديث الرمز السري (اتركه فارغاً للإبقاء على الحالي)"
                      : "Replace Secret Token (leave blank to keep existing)"
                    : isAr
                      ? "الرمز / المفتاح السري (مشفّر AES-256-GCM)"
                      : "Secret Token / API Key (encrypted AES-256-GCM)"}
                </Label>
                <Input
                  id="priv-app-token"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={privToken}
                  onChange={(e) => setPrivToken(e.target.value)}
                  placeholder={privAuthType === "basic" ? "user:password" : "sk_... / pat_..."}
                  className="min-h-10 font-mono text-xs"
                />
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="priv-app-acct" className="text-xs">
                {isAr ? "تسمية الحساب" : "Account Label"}
              </Label>
              <Input
                id="priv-app-acct"
                value={privAccountLabel}
                onChange={(e) => setPrivAccountLabel(e.target.value)}
                placeholder={isAr ? "مثال: الإنتاج" : "e.g. Production Account"}
                className="min-h-10"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="priv-app-docs" className="text-xs">
                {isAr ? "رابط الوثائق (اختياري)" : "Docs URL (optional)"}
              </Label>
              <Input
                id="priv-app-docs"
                dir="ltr"
                value={privDocsUrl}
                onChange={(e) => setPrivDocsUrl(e.target.value)}
                placeholder="https://docs.example.com"
                className="min-h-10 font-mono text-xs"
              />
            </div>
          </div>

          {/* Visual Tool Builder */}
          <PrivateToolBuilder
            isAr={isAr}
            tools={privTools}
            onChange={setPrivTools}
            onInvalidJson={(msg) => toast.error(msg)}
          />

          {/* MCP Governance */}
          <div className="grid gap-3 rounded-lg border bg-muted/15 p-3.5 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={privMcpEnabled}
                onChange={(e) => setPrivMcpEnabled(e.target.checked)}
                className="size-4 accent-primary"
              />
              <span>{isAr ? "إتاحة في بوابة /mcp" : "Expose via /mcp gateway"}</span>
            </label>

            <div className="space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isAr ? "المستويات المسموحة:" : "Allowed risks:"}
              </p>
              <div className="flex flex-wrap gap-2">
                {RISK_OPTIONS.map((risk) => (
                  <label key={risk} className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={privAllowedRisks.includes(risk)}
                      onChange={() => toggleRisk(privAllowedRisks, setPrivAllowedRisks, risk)}
                      className="size-3.5 accent-primary"
                    />
                    <span className="font-mono">{risk}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                {isAr ? "يتطلب موافقة مسبقة:" : "Approval required:"}
              </p>
              <div className="flex flex-wrap gap-2">
                {(["write", "destructive", "privileged"] as OperationRisk[]).map((risk) => (
                  <label key={risk} className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={privApprovalRisks.includes(risk)}
                      onChange={() => toggleRisk(privApprovalRisks, setPrivApprovalRisks, risk)}
                      className="size-3.5 accent-primary"
                    />
                    <span className="font-mono">{risk}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                resetPrivateForm();
                setShowPrivateForm(false);
              }}
              className="h-9"
            >
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="submit" size="sm" disabled={savingPrivate} className="h-9">
              {savingPrivate
                ? isAr
                  ? "جارٍ الحفظ..."
                  : "Saving..."
                : editingId
                  ? isAr
                    ? "تحديث التطبيق الخاص"
                    : "Update Private App"
                  : isAr
                    ? "حفظ وإنشاء التطبيق الخاص"
                    : "Save Private App"}
            </Button>
          </div>
        </form>
      )}

      {/* Private Custom Apps List */}
      {loadingPrivate ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted/30" />
          ))}
        </div>
      ) : privateApps.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-10 text-center">
          <KeyRound className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              {isAr ? "لا توجد تطبيقات خاصة بك بعد" : "No private custom apps yet"}
            </p>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "أضف أي واجهة API داخلية أو خارجية خاصة بك مع تعريف أدواتها وتشغيلها مباشرة عبر المنصة وMCP."
                : "Create an app exclusive to your account using OpenAPI or the visual tool builder, then run its tools immediately."}
            </p>
          </div>
          {!showPrivateForm && (
            <Button type="button" size="sm" variant="outline" onClick={openCreatePrivate}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{isAr ? "إنشاء أول تطبيق خاص" : "Create First Private App"}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {privateApps.map((app) => {
            const busy = busyPrivateId === app.id;
            const confirming = confirmDeletePrivateId === app.id;
            const probe = probeById[app.id];

            return (
              <div key={app.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-sm font-semibold text-foreground">{app.name}</span>
                      <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                        /{app.slug}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        · {app.tools.length} {isAr ? "أداة" : "tools"} · {app.authType}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          app.account?.mcpEnabled ? "text-primary" : "text-muted-foreground"
                        }`}
                      >
                        · {app.account?.mcpEnabled ? "MCP On" : "MCP Off"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{app.description}</p>
                    <p
                      dir="ltr"
                      className="truncate font-mono text-[11px] text-muted-foreground rtl:text-right ltr:text-left"
                    >
                      {app.baseUrl}
                      {app.account?.tokenMasked ? ` · ${app.account.tokenMasked}` : ""}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {onOpenPrivateApp && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => onOpenPrivateApp(app)}
                        className="h-8 gap-1.5 whitespace-nowrap"
                      >
                        <Wrench className="size-3.5" aria-hidden="true" />
                        <span>{isAr ? "تشغيل الأدوات" : "Run Tools"}</span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleProbePrivate(app)}
                      className="h-8 gap-1.5 whitespace-nowrap"
                    >
                      <Activity className="size-3.5" aria-hidden="true" />
                      <span>{isAr ? "فحص" : "Probe"}</span>
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => openEditPrivate(app)}
                      className="h-8 gap-1.5 whitespace-nowrap"
                    >
                      <Edit3 className="size-3.5" aria-hidden="true" />
                      <span>{isAr ? "تعديل" : "Edit"}</span>
                    </Button>

                    {confirming ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void handleDeletePrivate(app)}
                          className="h-8 text-xs"
                        >
                          {isAr ? "تأكيد" : "Confirm"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeletePrivateId(null)}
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
                        disabled={busy}
                        aria-label={isAr ? `حذف ${app.name}` : `Delete ${app.name}`}
                        onClick={() => setConfirmDeletePrivateId(app.id)}
                        className="h-8 px-2 text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>

                {probe && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                      probe.reachable
                        ? "border-emerald-500/30 bg-emerald-500/5 text-foreground"
                        : "border-destructive/30 bg-destructive/5 text-foreground"
                    }`}
                  >
                    <span className="font-mono text-[11px] tabular-nums">
                      {probe.reachable
                        ? `Reachable · HTTP ${probe.httpStatus ?? "200"} · ${probe.latencyMs}ms`
                        : `Unreachable${probe.error ? ` · ${probe.error}` : ""}`}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {new Date(probe.checkedAt).toLocaleTimeString()}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Secondary Collapsible Section: Proxy Hub & Device Tunnel Bridges (/v1/services) */}
      <div className="rounded-xl border bg-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <button
            type="button"
            onClick={() => setShowBridgesSection((v) => !v)}
            className="flex items-center gap-2 text-start text-xs font-semibold text-foreground"
          >
            {showBridgesSection ? (
              <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            )}
            <Terminal className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>
              {isAr
                ? `جسور الأجهزة وخوادم MCP المحلية (${services.length})`
                : `Device Tunnel & External MCP Bridges (${services.length})`}
            </span>
          </button>

          {showBridgesSection && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowBridgeForm((v) => !v)}
              className="h-8 gap-1 text-xs"
            >
              {showBridgeForm ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
              <span>{showBridgeForm ? (isAr ? "إغلاق" : "Close") : isAr ? "إضافة جسر" : "Add Bridge"}</span>
            </Button>
          )}
        </div>

        {showBridgesSection && (
          <div className="space-y-4 border-t p-4">
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "اربط خدمات داخلية تعمل عبر نفق الجهاز (مثل Coolify أو Docker أو خوادم MCP الخاصة على جهازك)."
                : "Connect local-network services through a paired Device Tunnel or discover tools from an external MCP server."}
            </p>

            {showBridgeForm && (
              <form onSubmit={(e) => void handleCreateBridge(e)} className="space-y-3 rounded-lg border bg-muted/20 p-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">{isAr ? "الاسم" : "Bridge Name"}</Label>
                    <Input
                      value={svcName}
                      onChange={(e) => setSvcName(e.target.value)}
                      placeholder="Local MCP Server"
                      required
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{isAr ? "النوع" : "Kind"}</Label>
                    <Select value={svcKind} onValueChange={(v) => setSvcKind(v as ServiceConnectionKind)}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mcp">External MCP Server</SelectItem>
                        <SelectItem value="api">REST API</SelectItem>
                        <SelectItem value="coolify">Coolify</SelectItem>
                        <SelectItem value="docker">Docker Engine</SelectItem>
                        <SelectItem value="database">Database Gateway</SelectItem>
                        <SelectItem value="other">{isAr ? "أخرى" : "Other"}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{isAr ? "النقل" : "Transport"}</Label>
                    <Select
                      value={svcTransport}
                      onValueChange={(v) => setSvcTransport(v as ServiceTransport)}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="device-tunnel">
                          {isAr ? "عبر نفق جهاز" : "Device Tunnel"}
                        </SelectItem>
                        <SelectItem value="direct-http">
                          {isAr ? "مباشر HTTPS" : "Direct HTTP(S)"}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">{isAr ? "عنوان الخدمة" : "Endpoint URL"}</Label>
                    <Input
                      dir="ltr"
                      value={svcEndpointUrl}
                      onChange={(e) => setSvcEndpointUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8080/mcp"
                      required
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  {svcTransport === "device-tunnel" ? (
                    <div className="space-y-1">
                      <Label className="text-xs">{isAr ? "الجهاز المستهدف" : "Target Device"}</Label>
                      <Select value={svcDeviceId} onValueChange={setSvcDeviceId}>
                        <SelectTrigger className="h-9 text-xs">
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
                    <div className="space-y-1">
                      <Label className="text-xs">{isAr ? "وصف" : "Description"}</Label>
                      <Input
                        value={svcDescription}
                        onChange={(e) => setSvcDescription(e.target.value)}
                        className="h-9 text-xs"
                      />
                    </div>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">{isAr ? "المصادقة" : "Auth"}</Label>
                    <Select value={svcAuthType} onValueChange={(v) => setSvcAuthType(v as ServiceAuthType)}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bearer">Bearer</SelectItem>
                        <SelectItem value="api-key">API Key</SelectItem>
                        <SelectItem value="basic">Basic</SelectItem>
                        <SelectItem value="none">None</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {svcAuthType === "api-key" && (
                    <div className="space-y-1">
                      <Label className="text-xs">{isAr ? "اسم الترويسة" : "Header Name"}</Label>
                      <Input
                        dir="ltr"
                        value={svcAuthHeaderName}
                        onChange={(e) => setSvcAuthHeaderName(e.target.value)}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  )}
                  {svcAuthType !== "none" && (
                    <div className={`space-y-1 ${svcAuthType === "api-key" ? "" : "sm:col-span-2"}`}>
                      <Label className="text-xs">{isAr ? "الرمز السري" : "Secret"}</Label>
                      <Input
                        type="password"
                        dir="ltr"
                        autoComplete="new-password"
                        value={svcToken}
                        onChange={(e) => setSvcToken(e.target.value)}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={svcAiEnabled}
                      onChange={(e) => setSvcAiEnabled(e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    <span>{isAr ? "إتاحة عبر /mcp" : "Expose via /mcp"}</span>
                  </label>
                  <Button type="submit" size="sm" disabled={savingBridge} className="h-8 text-xs">
                    {savingBridge ? (isAr ? "جارٍ الحفظ..." : "Saving...") : isAr ? "حفظ الجسر" : "Save Bridge"}
                  </Button>
                </div>
              </form>
            )}

            {services.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {isAr
                  ? "لا توجد جسور أجهزة مضافة حالياً."
                  : "No device-tunnel or external MCP bridges configured."}
              </p>
            ) : (
              <div className="divide-y rounded-lg border">
                {services.map((svc) => {
                  const isBusy = busyServiceId === svc.id;
                  const confirming = confirmDeleteServiceId === svc.id;
                  const isMcp = svc.kind === "mcp" || /\/mcp(?:\/|$)/i.test(svc.endpointUrl);
                  const discovered = discoveredByService[svc.id];
                  return (
                    <div key={svc.id} className="space-y-2 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2">
                            <span className="text-xs font-semibold text-foreground">{svc.name}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {svc.kind} · {svc.transport}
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
                          <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground">
                            {svc.endpointUrl}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isMcp && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void handleDiscoverBridgeTools(svc)}
                              className="h-7.5 gap-1 text-xs"
                            >
                              <SearchCode className="size-3.5" aria-hidden="true" />
                              <span>{isAr ? "اكتشاف" : "Discover"}</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => void handleTestBridge(svc)}
                            className="h-7.5 gap-1 text-xs"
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
                                onClick={() => void handleDeleteBridge(svc)}
                                className="h-7.5 text-xs"
                              >
                                {isAr ? "تأكيد" : "Confirm"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmDeleteServiceId(null)}
                                className="h-7.5 text-xs"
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
                              onClick={() => setConfirmDeleteServiceId(svc.id)}
                              className="h-7.5 px-2 text-destructive hover:text-destructive"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>
                      {discovered && discovered.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 rounded border bg-muted/20 p-2" dir="ltr">
                          {discovered.map((t) => (
                            <span
                              key={t.name}
                              className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                            >
                              {t.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
