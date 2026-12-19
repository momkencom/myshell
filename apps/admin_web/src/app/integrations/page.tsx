"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  Network,
  PlugZap,
  Plus,
  Webhook,
  X,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminIntegrationsResponse,
  type AdminMcpGatewayRecord,
  type AdminMcpGatewaysResponse,
  type AdminOAuthProviderConfigView,
} from "@/lib/admin-types";
import { formatRelativeTime } from "@/lib/utils";

type IntegrationTab = "oauth" | "accounts" | "triggers" | "services" | "gateways";

export default function AdminIntegrationsPage() {
  const { ar, refreshNonce } = useAdmin();
  const [data, setData] = useState<AdminIntegrationsResponse | null>(null);
  const [oauthProviders, setOauthProviders] = useState<AdminOAuthProviderConfigView[]>([]);
  const [mcpGateways, setMcpGateways] = useState<AdminMcpGatewayRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<IntegrationTab>("oauth");
  const [busyId, setBusyId] = useState<string | null>(null);

  // OAuth editor state
  const [editingProvider, setEditingProvider] = useState<AdminOAuthProviderConfigView | null>(null);
  const [isNewOAuthProvider, setIsNewOAuthProvider] = useState(false);
  const [newProviderSlug, setNewProviderSlug] = useState("");
  const [providerNameInput, setProviderNameInput] = useState("");
  const [authStrategyInput, setAuthStrategyInput] = useState<"oauth2" | "github-app">("oauth2");
  const [authorizeUrlInput, setAuthorizeUrlInput] = useState("");
  const [tokenUrlInput, setTokenUrlInput] = useState("");
  const [profileUrlInput, setProfileUrlInput] = useState("");
  const [apiBaseUrlInput, setApiBaseUrlInput] = useState("");
  const [scopeSeparatorInput, setScopeSeparatorInput] = useState(" ");
  const [tokenAuthStyleInput, setTokenAuthStyleInput] = useState<"body" | "basic">("body");
  const [usePkceInput, setUsePkceInput] = useState(false);
  const [githubAppSlugInput, setGithubAppSlugInput] = useState("");
  const [githubAppIdInput, setGithubAppIdInput] = useState("");
  const [privateKeyInput, setPrivateKeyInput] = useState("");
  const [clientIdInput, setClientIdInput] = useState("");
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [scopesInput, setScopesInput] = useState("");
  const [providerEnabled, setProviderEnabled] = useState(true);
  const [savingOAuth, setSavingOAuth] = useState(false);
  const [copiedUri, setCopiedUri] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    const [intRes, oauthRes, gwRes] = await Promise.all([
      adminFetch<AdminIntegrationsResponse>("/v1/admin/integrations"),
      adminFetch<{ providers: AdminOAuthProviderConfigView[] }>("/v1/admin/oauth-providers"),
      adminFetch<AdminMcpGatewaysResponse>("/v1/admin/mcp-gateways"),
    ]);
    if (intRes.ok) setData(intRes.data);
    else toast.error(intRes.error);
    if (oauthRes.ok) setOauthProviders(oauthRes.data.providers ?? []);
    else toast.error(oauthRes.error);
    if (gwRes.ok) setMcpGateways(gwRes.data.gateways ?? []);
    else toast.error(gwRes.error);
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, [refreshNonce]);

  const openProviderEditor = (p: AdminOAuthProviderConfigView) => {
    setIsNewOAuthProvider(false);
    setNewProviderSlug(p.appId);
    setEditingProvider(p);
    setProviderNameInput(p.name);
    setAuthStrategyInput(p.authStrategy === "github-app" ? "github-app" : "oauth2");
    setAuthorizeUrlInput(p.authorizeUrl ?? "");
    setTokenUrlInput(p.tokenUrl ?? "");
    setProfileUrlInput(p.profileUrl ?? "");
    setApiBaseUrlInput(p.apiBaseUrl ?? "");
    setScopeSeparatorInput(p.scopeSeparator || " ");
    setTokenAuthStyleInput(p.tokenAuthStyle === "basic" ? "basic" : "body");
    setUsePkceInput(Boolean(p.usePkce));
    setGithubAppSlugInput(p.githubAppSlug ?? "");
    setGithubAppIdInput(p.githubAppId ?? "");
    setPrivateKeyInput("");
    setClientIdInput("");
    setClientSecretInput("");
    setScopesInput(p.scopesOverride ?? "");
    setProviderEnabled(p.source === "missing" ? true : p.enabled);
  };

  const openNewDynamicProvider = () => {
    const defaultRedirect = oauthProviders[0]?.redirectUri ?? "/auth/callback";
    setIsNewOAuthProvider(true);
    setNewProviderSlug("");
    setProviderNameInput("");
    setAuthStrategyInput("oauth2");
    setAuthorizeUrlInput("");
    setTokenUrlInput("");
    setProfileUrlInput("");
    setApiBaseUrlInput("");
    setScopeSeparatorInput(" ");
    setTokenAuthStyleInput("body");
    setUsePkceInput(true);
    setGithubAppSlugInput("");
    setGithubAppIdInput("");
    setPrivateKeyInput("");
    setClientIdInput("");
    setClientSecretInput("");
    setScopesInput("");
    setProviderEnabled(true);
    setEditingProvider({
      appId: "",
      name: "New OAuth Provider",
      authStrategy: "oauth2",
      isDynamic: true,
      configured: false,
      source: "missing",
      enabled: true,
      clientIdMasked: null,
      clientSecretMasked: null,
      authorizeUrl: null,
      tokenUrl: null,
      profileUrl: null,
      apiBaseUrl: null,
      scopeSeparator: " ",
      tokenAuthStyle: "body",
      usePkce: true,
      githubAppSlug: null,
      githubAppId: null,
      privateKeyMasked: null,
      defaultScopes: [],
      scopesOverride: null,
      clientIdEnvVar: "",
      clientSecretEnvVar: "",
      redirectUri: defaultRedirect,
      setupUrl: "",
      updatedAt: null,
    });
  };

  const handleSaveOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    const targetAppId = isNewOAuthProvider
      ? newProviderSlug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-")
      : editingProvider.appId;
    if (!targetAppId) {
      toast.error(ar ? "معرّف المزود (Slug) مطلوب" : "Provider slug is required");
      return;
    }

    setSavingOAuth(true);
    const bodyPayload: Record<string, unknown> = {
      providerName: providerNameInput.trim() || targetAppId,
      authStrategy: targetAppId === "github" ? authStrategyInput : "oauth2",
      scopesOverride: scopesInput.trim(),
      enabled: providerEnabled,
      ...(authorizeUrlInput.trim() ? { authorizeUrl: authorizeUrlInput.trim() } : {}),
      ...(tokenUrlInput.trim() ? { tokenUrl: tokenUrlInput.trim() } : {}),
      ...(profileUrlInput.trim() ? { profileUrl: profileUrlInput.trim() } : {}),
      ...(apiBaseUrlInput.trim() ? { apiBaseUrl: apiBaseUrlInput.trim() } : {}),
      scopeSeparator: scopeSeparatorInput || " ",
      tokenAuthStyle: tokenAuthStyleInput,
      usePkce: usePkceInput,
    };

    if (targetAppId === "github" && authStrategyInput === "github-app") {
      bodyPayload["githubAppSlug"] = githubAppSlugInput.trim();
      bodyPayload["githubAppId"] = githubAppIdInput.trim();
      if (privateKeyInput.trim()) bodyPayload["privateKeyPem"] = privateKeyInput.trim();
    } else {
      if (clientIdInput.trim()) bodyPayload["clientId"] = clientIdInput.trim();
      if (clientSecretInput.trim()) bodyPayload["clientSecret"] = clientSecretInput.trim();
    }

    const res = await adminFetch<{ ok: boolean; error?: string }>(
      `/v1/admin/oauth-providers/${encodeURIComponent(targetAppId)}`,
      {
        method: "PUT",
        body: JSON.stringify(bodyPayload),
      },
    );
    setSavingOAuth(false);
    if (!res.ok) {
      const errorMap: Record<string, string> = {
        "oauth-client-id-required": ar ? "Client ID مطلوب عند الإعداد لأول مرة" : "Client ID is required",
        "oauth-client-secret-required": ar ? "Client Secret مطلوب عند الإعداد لأول مرة" : "Client Secret is required",
        "oauth-authorize-url-required": ar ? "Authorize URL مطلوب للمزود الديناميكي" : "Authorize URL is required",
        "oauth-token-url-required": ar ? "Token URL مطلوب للمزود الديناميكي" : "Token URL is required",
        "invalid-github-app-slug": ar ? "معرف GitHub App Slug غير صالح" : "Invalid GitHub App slug",
        "invalid-github-app-id": ar ? "معرف GitHub App ID يجب أن يكون رقمياً" : "GitHub App ID must be numeric",
        "github-app-private-key-required": ar ? "المفتاح الخاص PEM مطلوب لـ GitHub App" : "Private Key PEM is required",
        "invalid-github-app-private-key": ar ? "تنسيق المفتاح الخاص PEM غير صالح" : "Invalid PEM private key format",
      };
      toast.error(errorMap[res.error] ?? res.error);
      return;
    }
    toast.success(
      ar
        ? `تم حفظ إعدادات ${providerNameInput.trim() || targetAppId}`
        : `Saved credentials for ${providerNameInput.trim() || targetAppId}`,
    );
    setEditingProvider(null);
    setIsNewOAuthProvider(false);
    void loadData();
  };

  const handleClearDbOAuth = async (p: AdminOAuthProviderConfigView) => {
    setBusyId(p.appId);
    const res = await adminFetch(`/v1/admin/oauth-providers/${encodeURIComponent(p.appId)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم مسح بيانات OAuth المحفوظة لـ ${p.name}`
        : `Cleared stored DB OAuth config for ${p.name}`,
    );
    void loadData();
  };

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(uri);
      window.setTimeout(() => setCopiedUri(null), 1500);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  };

  // Emergency Kill-Switches
  const handleToggleAccountMcp = async (acc: AdminIntegrationsResponse["appAccounts"][number]) => {
    setBusyId(acc.id);
    const res = await adminFetch(`/v1/admin/app-accounts/${encodeURIComponent(acc.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ mcpEnabled: !acc.mcpEnabled }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      ar
        ? !acc.mcpEnabled
          ? "تم تفعيل MCP للحساب"
          : "تم إيقاف MCP للحساب"
        : !acc.mcpEnabled
          ? "Enabled MCP access"
          : "Disabled MCP access",
    );
    void loadData();
  };

  const handleToggleAccountDisabled = async (acc: AdminIntegrationsResponse["appAccounts"][number]) => {
    const nextStatus = acc.status === "disabled" ? "healthy" : "disabled";
    setBusyId(acc.id);
    const res = await adminFetch(`/v1/admin/app-accounts/${encodeURIComponent(acc.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus, ...(nextStatus === "disabled" ? { mcpEnabled: false } : {}) }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      nextStatus === "disabled"
        ? ar
          ? `تم تعطيل الحساب ${acc.accountLabel}`
          : `Disabled account ${acc.accountLabel}`
        : ar
          ? `تم إعادة تفعيل ${acc.accountLabel}`
          : `Re-enabled account ${acc.accountLabel}`,
    );
    void loadData();
  };

  const handleRevokeAccount = async (acc: AdminIntegrationsResponse["appAccounts"][number]) => {
    setBusyId(acc.id);
    const res = await adminFetch(`/v1/admin/app-accounts/${encodeURIComponent(acc.id)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(ar ? `تم حذف الحساب ${acc.accountLabel}` : `Revoked ${acc.accountLabel}`);
    void loadData();
  };

  const handleToggleTrigger = async (t: AdminIntegrationsResponse["triggers"][number]) => {
    setBusyId(t.id);
    const res = await adminFetch(`/v1/admin/triggers/${encodeURIComponent(t.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !t.enabled }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      !t.enabled
        ? ar
          ? `تم تفعيل المشغل ${t.name}`
          : `Enabled trigger ${t.name}`
        : ar
          ? `تم إيقاف المشغل ${t.name}`
          : `Paused trigger ${t.name}`,
    );
    void loadData();
  };

  const handleDeleteTrigger = async (t: AdminIntegrationsResponse["triggers"][number]) => {
    setBusyId(t.id);
    const res = await adminFetch(`/v1/admin/triggers/${encodeURIComponent(t.id)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(ar ? `تم حذف المشغل ${t.name}` : `Deleted trigger ${t.name}`);
    void loadData();
  };

  const handleToggleServiceAi = async (s: AdminIntegrationsResponse["services"][number]) => {
    setBusyId(s.id);
    const res = await adminFetch(`/v1/admin/services/${encodeURIComponent(s.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ aiEnabled: !s.aiEnabled }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      !s.aiEnabled
        ? ar
          ? `تم تفعيل AI لـ ${s.name}`
          : `Enabled AI access for ${s.name}`
        : ar
          ? `تم تعطيل AI لـ ${s.name}`
          : `Disabled AI access for ${s.name}`,
    );
    void loadData();
  };

  const handleToggleServiceDisabled = async (s: AdminIntegrationsResponse["services"][number]) => {
    const nextStatus = s.status === "disabled" ? "unknown" : "disabled";
    setBusyId(s.id);
    const res = await adminFetch(`/v1/admin/services/${encodeURIComponent(s.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: nextStatus,
        ...(nextStatus === "disabled" ? { aiEnabled: false } : {}),
      }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      nextStatus === "disabled"
        ? ar
          ? `تم إيقاف خدمة ${s.name}`
          : `Disabled service ${s.name}`
        : ar
          ? `تم إعادة تفعيل خدمة ${s.name}`
          : `Re-enabled service ${s.name}`,
    );
    void loadData();
  };

  const handleDeleteService = async (s: AdminIntegrationsResponse["services"][number]) => {
    setBusyId(s.id);
    const res = await adminFetch(`/v1/admin/services/${encodeURIComponent(s.id)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(ar ? `تم حذف الخدمة ${s.name}` : `Deleted service ${s.name}`);
    void loadData();
  };

  const handleToggleGatewayKillSwitch = async (gw: AdminMcpGatewayRecord) => {
    setBusyId(gw.id);
    const res = await adminFetch(`/v1/admin/mcp-gateways/${encodeURIComponent(gw.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !gw.enabled }),
    });
    setBusyId(null);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      !gw.enabled
        ? ar
          ? `تم تفعيل بوابة ${gw.name}`
          : `Enabled MCP gateway ${gw.name}`
        : ar
          ? `تم إيقاف بوابة ${gw.name} طارئاً`
          : `Disabled MCP gateway ${gw.name}`,
    );
    void loadData();
  };

  const accounts = data?.appAccounts ?? [];
  const triggers = data?.triggers ?? [];
  const services = data?.services ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "التكاملات والموصلات" : "Integrations & Kill-Switches"}
        title={ar ? "إعدادات OAuth والتطبيقات ومفاتيح الإيقاف الطارئ" : "OAuth Setup, Apps & Proxy Hub"}
        description={
          ar
            ? "ضبط مفاتيح OAuth مباشرة مع تشفير AES-256-GCM، ومراقبة حسابات التطبيقات ومشغلات الويب هوك مع مفاتيح الإيقاف الفوري."
            : "Configure encrypted OAuth app credentials directly from the control plane and enforce emergency kill-switches across all tenants."
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-3">
        {(
          [
            {
              key: "oauth",
              label: ar
                ? `مزودو OAuth (${oauthProviders.filter((p) => p.configured).length}/${oauthProviders.length})`
                : `OAuth Providers (${oauthProviders.filter((p) => p.configured).length}/${oauthProviders.length})`,
              icon: KeyRound,
            },
            {
              key: "accounts",
              label: ar ? `حسابات التطبيقات (${accounts.length})` : `App Accounts (${accounts.length})`,
              icon: PlugZap,
            },
            {
              key: "triggers",
              label: ar ? `مشغلات الويب هوك (${triggers.length})` : `Webhook Triggers (${triggers.length})`,
              icon: Webhook,
            },
            {
              key: "services",
              label: ar ? `خدمات البروكسي (${services.length})` : `Proxy Hub Services (${services.length})`,
              icon: Layers,
            },
            {
              key: "gateways",
              label: ar ? `بوابات MCP (${mcpGateways.length})` : `MCP Gateways (${mcpGateways.length})`,
              icon: Network,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "border-primary bg-primary/12 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === "oauth" && !editingProvider ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={openNewDynamicProvider}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{ar ? "إضافة مزود OAuth ديناميكي" : "Add Dynamic OAuth Provider"}</span>
          </button>
        </div>
      ) : null}

      {tab === "oauth" && editingProvider ? (
        <SurfaceCard
          title={
            isNewOAuthProvider
              ? ar
                ? "إضافة مزود OAuth ديناميكي جديد"
                : "Add Dynamic OAuth Provider"
              : ar
                ? `إعداد بيانات المصادقة — ${editingProvider.name}`
                : `Configure Auth Credentials — ${editingProvider.name}`
          }
          description={
            ar
              ? "تُشفّر الأسرار والمفاتيح الخاصة بواسطة AES-256-GCM وتبقى للكتابة فقط ولا تُعرض مجدداً."
              : "Secrets and GitHub App private keys are encrypted with AES-256-GCM and remain write-only."
          }
          actions={
            <button
              type="button"
              onClick={() => {
                setEditingProvider(null);
                setIsNewOAuthProvider(false);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          }
        >
          <form onSubmit={handleSaveOAuth} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs">
              <div className="min-w-0">
                <span className="text-muted-foreground">{ar ? "رابط Callback:" : "Redirect / Setup URI:"} </span>
                <code dir="ltr" className="font-mono text-foreground">{editingProvider.redirectUri}</code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyUri(editingProvider.redirectUri)}
                className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
              >
                {copiedUri === editingProvider.redirectUri ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{ar ? "نسخ" : "Copy"}</span>
              </button>
            </div>

            {isNewOAuthProvider && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "معرف التطبيق (App Slug)" : "App Slug"}
                  </label>
                  <input
                    type="text"
                    required
                    value={newProviderSlug}
                    onChange={(e) => setNewProviderSlug(e.target.value)}
                    placeholder="jira"
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "اسم المزود" : "Provider Display Name"}
                  </label>
                  <input
                    type="text"
                    required
                    value={providerNameInput}
                    onChange={(e) => setProviderNameInput(e.target.value)}
                    placeholder="Jira Cloud"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  />
                </div>
              </div>
            )}

            {!isNewOAuthProvider && editingProvider.appId === "github" && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/20 p-2.5">
                <span className="text-xs font-medium text-muted-foreground me-2">
                  {ar ? "نوع ربط GitHub:" : "GitHub Strategy:"}
                </span>
                {(
                  [
                    { key: "oauth2", label: ar ? "OAuth 2.0 App" : "OAuth 2.0 App" },
                    { key: "github-app", label: ar ? "GitHub App (Installation)" : "GitHub App (Installation)" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setAuthStrategyInput(item.key)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      authStrategyInput === item.key
                        ? "border-primary bg-primary/12 text-primary"
                        : "border-border bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {!isNewOAuthProvider && editingProvider.appId === "github" && authStrategyInput === "github-app" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    GitHub App Slug
                  </label>
                  <input
                    type="text"
                    value={githubAppSlugInput}
                    onChange={(e) => setGithubAppSlugInput(e.target.value)}
                    placeholder="my-platform-app"
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground">
                    GitHub App ID
                  </label>
                  <input
                    type="text"
                    value={githubAppIdInput}
                    onChange={(e) => setGithubAppIdInput(e.target.value)}
                    placeholder="123456"
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-foreground">
                    Private Key PEM ({ar ? "للكتابة فقط ومشفّر" : "write-only, encrypted"})
                  </label>
                  <textarea
                    rows={4}
                    value={privateKeyInput}
                    onChange={(e) => setPrivateKeyInput(e.target.value)}
                    placeholder={
                      editingProvider.privateKeyMasked
                        ? `${editingProvider.privateKeyMasked} (${ar ? "اتركه فارغاً للإبقاء" : "leave blank to keep"})`
                        : "-----BEGIN RSA PRIVATE KEY-----"
                    }
                    dir="ltr"
                    className="mt-1 w-full rounded-md border border-input bg-background p-2.5 font-mono text-[11px] text-foreground"
                  />
                </div>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="oauth-client-id" className="block text-xs font-medium text-foreground">
                    Client ID
                  </label>
                  <input
                    id="oauth-client-id"
                    type="text"
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder={
                      editingProvider.source === "database" && editingProvider.clientIdMasked
                        ? `${editingProvider.clientIdMasked} (${ar ? "اتركه فارغاً للإبقاء" : "leave blank to keep"})`
                        : editingProvider.clientIdEnvVar || "client_id"
                    }
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="oauth-client-secret" className="block text-xs font-medium text-foreground">
                    Client Secret ({ar ? "للكتابة فقط" : "write-only"})
                  </label>
                  <input
                    id="oauth-client-secret"
                    type="password"
                    value={clientSecretInput}
                    onChange={(e) => setClientSecretInput(e.target.value)}
                    placeholder={
                      editingProvider.source === "database" && editingProvider.clientSecretMasked
                        ? `${editingProvider.clientSecretMasked} (${ar ? "اتركه فارغاً للإبقاء" : "leave blank to keep"})`
                        : editingProvider.clientSecretEnvVar || "client_secret"
                    }
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="oauth-scopes" className="block text-xs font-medium text-foreground">
                    {ar ? "النطاقات (Scopes - اختياري)" : "Scopes Override (optional)"}
                  </label>
                  <input
                    id="oauth-scopes"
                    type="text"
                    value={scopesInput}
                    onChange={(e) => setScopesInput(e.target.value)}
                    placeholder={editingProvider.defaultScopes.join(" ") || "read:user"}
                    dir="ltr"
                    className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-foreground">
                    {ar ? "مصادقة نقطة Token" : "Token Endpoint Auth Style"}
                  </label>
                  <div className="mt-1 flex items-center gap-3">
                    <select
                      value={tokenAuthStyleInput}
                      onChange={(e) => setTokenAuthStyleInput(e.target.value === "basic" ? "basic" : "body")}
                      className="h-8.5 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="body">Client Body</option>
                      <option value="basic">HTTP Basic Header</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-xs text-foreground whitespace-nowrap shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usePkceInput}
                        onChange={(e) => setUsePkceInput(e.target.checked)}
                        className="h-4 w-4 rounded border-input accent-primary"
                      />
                      <span>PKCE</span>
                    </label>
                  </div>
                </div>

                {(editingProvider.isDynamic || isNewOAuthProvider) && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        Authorize URL (HTTPS)
                      </label>
                      <input
                        type="url"
                        required={isNewOAuthProvider}
                        value={authorizeUrlInput}
                        onChange={(e) => setAuthorizeUrlInput(e.target.value)}
                        placeholder="https://provider.com/oauth/authorize"
                        dir="ltr"
                        className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        Token URL (HTTPS)
                      </label>
                      <input
                        type="url"
                        required={isNewOAuthProvider}
                        value={tokenUrlInput}
                        onChange={(e) => setTokenUrlInput(e.target.value)}
                        placeholder="https://provider.com/oauth/token"
                        dir="ltr"
                        className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        Profile URL ({ar ? "اختياري" : "optional"})
                      </label>
                      <input
                        type="url"
                        value={profileUrlInput}
                        onChange={(e) => setProfileUrlInput(e.target.value)}
                        placeholder="https://api.provider.com/v1/me"
                        dir="ltr"
                        className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-foreground">
                        API Base URL ({ar ? "اختياري" : "optional"})
                      </label>
                      <input
                        type="url"
                        value={apiBaseUrlInput}
                        onChange={(e) => setApiBaseUrlInput(e.target.value)}
                        placeholder="https://api.provider.com/v1"
                        dir="ltr"
                        className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={providerEnabled}
                  onChange={(e) => setProviderEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                <span>{ar ? "تفعيل هذا المزود للمستخدمين" : "Enable this provider for tenants"}</span>
              </label>

              <button
                type="submit"
                disabled={savingOAuth}
                className="h-8.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {savingOAuth ? "..." : ar ? "حفظ الإعدادات" : "Save Credentials"}
              </button>
            </div>
          </form>
        </SurfaceCard>
      ) : null}

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={5} />
        ) : tab === "oauth" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المزود" : "Provider"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المصدر" : "Source"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "البيانات المقنعة" : "Masked Credentials"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إدارة" : "Manage"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {oauthProviders.map((p) => (
                  <tr key={p.appId} className="hover:bg-accent/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{p.name}</span>
                        {p.setupUrl ? (
                          <a
                            href={p.setupUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={ar ? "فتح بوابة المطورين" : "Open developer portal"}
                            className="text-muted-foreground hover:text-primary"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                      </div>
                      <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                        {p.authStrategy === "github-app"
                          ? `github-app · ${p.githubAppSlug ?? p.appId}`
                          : p.isDynamic
                            ? `dynamic · /${p.appId}`
                            : p.clientIdEnvVar}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                      {p.source === "database"
                        ? ar
                          ? "قاعدة البيانات (مشفر)"
                          : "database (encrypted)"
                        : p.source === "env"
                          ? ar
                            ? "متغيرات البيئة"
                            : "env"
                          : ar
                            ? "غير مضبوط"
                            : "unconfigured"}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                      {p.authStrategy === "github-app" && p.githubAppId ? (
                        <div dir="ltr" className="rtl:text-right">
                          <p>APP: #{p.githubAppId}</p>
                          <p>KEY: {p.privateKeyMasked ?? "••••"}</p>
                        </div>
                      ) : p.clientIdMasked ? (
                        <div dir="ltr" className="rtl:text-right">
                          <p>ID: {p.clientIdMasked}</p>
                          <p>SEC: {p.clientSecretMasked ?? "••••"}</p>
                        </div>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusDot
                        tone={p.configured ? "positive" : p.source === "database" && !p.enabled ? "warning" : "neutral"}
                        label={
                          p.configured
                            ? ar
                              ? "جاهز"
                              : "Ready"
                            : p.source === "database" && !p.enabled
                              ? ar
                                ? "معطّل"
                                : "Disabled"
                              : ar
                                ? "غير مُعدّ"
                                : "Missing"
                        }
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openProviderEditor(p)}
                          className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
                        >
                          {p.source === "database"
                            ? ar
                              ? "تعديل"
                              : "Edit"
                            : ar
                              ? "إعداد الآن"
                              : "Configure"}
                        </button>
                        {p.source === "database" ? (
                          <InlineConfirmButton
                            disabled={busyId === p.appId}
                            label={ar ? "مسح" : "Clear"}
                            confirmLabel={ar ? "تأكيد" : "Confirm"}
                            onConfirm={() => handleClearDbOAuth(p)}
                          />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === "accounts" ? (
          accounts.length === 0 ? (
            <EmptyState
              icon={<PlugZap className="h-6 w-6" />}
              title={ar ? "لا توجد حسابات تطبيقات متصلة بعد" : "No connected app accounts yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التطبيق" : "Toolkit"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحساب" : "Account"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">MCP</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر تحديث" : "Updated"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "إيقاف طارئ" : "Kill-Switch"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {accounts.map((acc) => {
                    const isBusy = busyId === acc.id;
                    return (
                      <tr key={acc.id} className="hover:bg-accent/40">
                        <td className="px-4 py-3 font-mono font-semibold text-foreground">{acc.appId}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{acc.accountLabel}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {acc.authMethod} · {acc.tokenMasked ?? "••••"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{acc.ownerEmail}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleAccountMcp(acc)}
                            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              acc.mcpEnabled
                                ? "border-primary/40 bg-primary/10 text-primary"
                                : "border-border bg-background text-muted-foreground"
                            }`}
                          >
                            {acc.mcpEnabled ? (ar ? "MCP مفعّل" : "MCP On") : ar ? "MCP معطّل" : "MCP Off"}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <StatusDot
                            tone={
                              acc.status === "healthy"
                                ? "positive"
                                : acc.status === "disabled" || acc.status === "expired" || acc.status === "error"
                                  ? "danger"
                                  : "warning"
                            }
                            label={acc.status}
                          />
                        </td>
                        <td className="px-4 py-3 tabular-nums text-muted-foreground">
                          {formatRelativeTime(acc.updatedAt, ar)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleAccountDisabled(acc)}
                              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                            >
                              {acc.status === "disabled"
                                ? ar
                                  ? "تفعيل"
                                  : "Enable"
                                : ar
                                  ? "تعطيل"
                                  : "Disable"}
                            </button>
                            <InlineConfirmButton
                              disabled={isBusy}
                              label={ar ? "إلغاء" : "Revoke"}
                              confirmLabel={ar ? "تأكيد" : "Confirm"}
                              onConfirm={() => handleRevokeAccount(acc)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "triggers" ? (
          triggers.length === 0 ? (
            <EmptyState
              icon={<Webhook className="h-6 w-6" />}
              title={ar ? "لا توجد مشغلات ويب هوك بعد" : "No webhook triggers registered yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الاسم" : "Trigger"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التطبيق والحدث" : "App / Event"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "State"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التنفيذات" : "Events"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراء" : "Controls"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {triggers.map((t) => (
                    <tr key={t.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{t.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{t.secretMasked ?? "••••"}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-foreground">
                        {t.appId} / {t.eventType}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{t.ownerEmail}</td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={t.enabled ? "positive" : "warning"}
                          label={t.enabled ? (ar ? "نشط" : "Active") : ar ? "متوقف" : "Paused"}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">{t.triggerCount}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => void handleToggleTrigger(t)}
                            className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                          >
                            {t.enabled ? (ar ? "إيقاف" : "Pause") : ar ? "تشغيل" : "Resume"}
                          </button>
                          <InlineConfirmButton
                            disabled={busyId === t.id}
                            label={ar ? "حذف" : "Delete"}
                            confirmLabel={ar ? "تأكيد" : "Confirm"}
                            onConfirm={() => handleDeleteTrigger(t)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "gateways" ? (
          mcpGateways.length === 0 ? (
            <EmptyState
              icon={<Network className="h-6 w-6" />}
              title={ar ? "لا توجد بوابات MCP مسجلة بعد" : "No MCP Gateways registered yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "البوابة" : "Gateway"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "السياسة" : "Policy"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الخوادم" : "Servers"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "إيقاف طارئ" : "Kill-Switch"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {mcpGateways.map((gw) => (
                    <tr key={gw.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{gw.name}</p>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                          {gw.slug === "default" ? "/mcp" : `/mcp/gw/${gw.slug}`}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{gw.ownerEmail}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {gw.defaultDecision} · max={gw.maxRisk} · {gw.rateLimitPerMin}/min
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">{gw.serversCount}</td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={gw.enabled ? "positive" : "danger"}
                          label={gw.enabled ? (ar ? "مفعّلة" : "Active") : ar ? "معطّلة" : "Disabled"}
                        />
                      </td>
                      <td className="px-4 py-3 text-end">
                        <button
                          type="button"
                          disabled={busyId === gw.id}
                          onClick={() => void handleToggleGatewayKillSwitch(gw)}
                          className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {gw.enabled ? (ar ? "تعطيل فوري" : "Kill-Switch Off") : ar ? "إعادة تفعيل" : "Enable"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : services.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title={ar ? "لا توجد خدمات بروكسي مسجلة بعد" : "No Proxy Hub services registered yet"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الخدمة" : "Service"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "نقطة النهاية" : "Endpoint"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">AI</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إيقاف طارئ" : "Kill-Switch"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {services.map((s) => (
                  <tr key={s.id} className="hover:bg-accent/40">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{s.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {s.kind} · {s.transport}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{s.ownerEmail}</td>
                    <td dir="ltr" className="max-w-[220px] truncate px-4 py-3 font-mono text-[11px] text-muted-foreground rtl:text-right">
                      {s.endpointUrl}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={busyId === s.id}
                        onClick={() => void handleToggleServiceAi(s)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          s.aiEnabled
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground"
                        }`}
                      >
                        {s.aiEnabled ? (ar ? "AI مسموح" : "AI On") : ar ? "AI معطّل" : "AI Off"}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <StatusDot
                        tone={
                          s.status === "healthy"
                            ? "positive"
                            : s.status === "disabled" || s.status === "error" || s.status === "unreachable"
                              ? "danger"
                              : "warning"
                        }
                        label={s.status}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busyId === s.id}
                          onClick={() => void handleToggleServiceDisabled(s)}
                          className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                        >
                          {s.status === "disabled"
                            ? ar
                              ? "تفعيل"
                              : "Enable"
                            : ar
                              ? "تعطيل"
                              : "Disable"}
                        </button>
                        <InlineConfirmButton
                          disabled={busyId === s.id}
                          label={ar ? "حذف" : "Delete"}
                          confirmLabel={ar ? "تأكيد" : "Confirm"}
                          onConfirm={() => handleDeleteService(s)}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
