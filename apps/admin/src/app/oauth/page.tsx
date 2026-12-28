"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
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
import { OAuthProviderDrawer } from "@/components/oauth-provider-drawer";
import {
  adminFetch,
  type AdminOAuthProviderConfigView,
  type AdminOAuthVerificationResult,
} from "@/lib/admin-types";
import { formatRelativeTime } from "@/lib/utils";

type ProviderFilter = "all" | "configured" | "missing" | "database" | "env" | "custom";

function isSafeHttpsUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

export default function AdminOAuthProvidersPage() {
  const { ar, refreshNonce } = useAdmin();
  const [providers, setProviders] = useState<AdminOAuthProviderConfigView[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ProviderFilter>("all");
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState<string | null>(null);
  const [browserOrigin, setBrowserOrigin] = useState<string | null>(null);
  const [verification, setVerification] = useState<AdminOAuthVerificationResult | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("edit");
  const [editingProvider, setEditingProvider] = useState<AdminOAuthProviderConfigView | null>(null);

  useEffect(() => {
    setBrowserOrigin(window.location.origin);
  }, []);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    const res = await adminFetch<{ providers: AdminOAuthProviderConfigView[] }>("/v1/admin/oauth-providers");
    if (res.ok) {
      setProviders(res.data.providers ?? []);
    } else {
      toast.error(res.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders, refreshNonce]);

  const serverRedirectUri =
    providers[0]?.redirectUri || (browserOrigin ? `${browserOrigin}/auth/callback` : "/auth/callback");
  const serverSocialRedirectUri =
    providers.find((p) => p.socialRedirectUri)?.socialRedirectUri ||
    (browserOrigin ? `${browserOrigin}/auth/social/callback` : "/auth/social/callback");

  const originMismatch = useMemo(() => {
    if (!browserOrigin) return false;
    try {
      return new URL(serverRedirectUri).origin !== browserOrigin;
    } catch {
      return false;
    }
  }, [browserOrigin, serverRedirectUri]);

  const stats = useMemo(() => {
    const total = providers.length;
    const configured = providers.filter((p) => p.configured && p.enabled).length;
    const dbCount = providers.filter((p) => p.source === "database").length;
    const envCount = providers.filter((p) => p.source === "env").length;
    const socialReady = providers.filter((p) => p.socialLoginSupported && p.configured && p.enabled).length;
    const socialTotal = providers.filter((p) => p.socialLoginSupported).length;
    return { total, configured, dbCount, envCount, socialReady, socialTotal };
  }, [providers]);

  const filteredProviders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return providers.filter((p) => {
      if (filter === "configured" && !(p.configured && p.enabled)) return false;
      if (filter === "missing" && p.configured) return false;
      if (filter === "database" && p.source !== "database") return false;
      if (filter === "env" && p.source !== "env") return false;
      if (filter === "custom" && !p.isDynamic) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.appId.toLowerCase().includes(q) ||
        p.clientIdEnvVar.toLowerCase().includes(q)
      );
    });
  }, [providers, search, filter]);

  const copyText = async (tag: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUri(tag);
      window.setTimeout(() => setCopiedUri(null), 1800);
    } catch {
      toast.error(ar ? "تعذر النسخ إلى الحافظة" : "Clipboard copy failed");
    }
  };

  const handleToggleEnabled = async (provider: AdminOAuthProviderConfigView) => {
    setBusyAppId(provider.appId);
    const res = await adminFetch<{ ok: boolean; provider: AdminOAuthProviderConfigView }>(
      `/v1/admin/oauth-providers/${encodeURIComponent(provider.appId)}`,
      {
        method: "PUT",
        body: JSON.stringify({ enabled: !provider.enabled }),
      },
    );
    setBusyAppId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      res.data.provider.enabled
        ? ar
          ? `تم تفعيل ${provider.name}`
          : `Enabled ${provider.name}`
        : ar
          ? `تم تعطيل ${provider.name}`
          : `Disabled ${provider.name}`,
    );
    void loadProviders();
  };

  const handleVerify = async (provider: AdminOAuthProviderConfigView) => {
    setBusyAppId(provider.appId);
    const res = await adminFetch<{ verification: AdminOAuthVerificationResult }>(
      `/v1/admin/oauth-providers/${encodeURIComponent(provider.appId)}/verify`,
      { method: "POST" },
    );
    setBusyAppId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setVerification(res.data.verification);
    if (res.data.verification.valid) {
      toast.success(
        ar ? `${provider.name}: الإعدادات صالحة ومُحققة` : `${provider.name}: Configuration verified`,
      );
    } else {
      toast.warning(
        ar ? `${provider.name}: يلزم استكمال بعض المتطلبات` : `${provider.name}: Verification found incomplete items`,
      );
    }
  };

  const handleDeleteOverride = async (appId: string) => {
    setBusyAppId(appId);
    const res = await adminFetch(`/v1/admin/oauth-providers/${encodeURIComponent(appId)}`, {
      method: "DELETE",
    });
    setBusyAppId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    if (verification?.appId === appId) setVerification(null);
    toast.success(
      ar ? "تمت إزالة تخصيص قاعدة البيانات والعودة للإعداد الافتراضي" : "Removed database override",
    );
    void loadProviders();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "إدارة الهوية والتكاملات" : "Identity & App Integrations"}
        title={ar ? "إعداد وتهيئة مزودي OAuth" : "OAuth Providers Setup & Configuration"}
        description={
          ar
            ? "تهيئة مفاتيح OAuth 2.0 وتطبيقات GitHub وتخزينها مشفرة في قاعدة البيانات أو مراجعة متغيرات البيئة."
            : "Configure built-in and custom OAuth 2.0 providers, GitHub Apps, encrypted credentials, PKCE, and callback URLs."
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadProviders()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{ar ? "تحديث" : "Refresh"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawerMode("create");
                setEditingProvider(null);
                setDrawerOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{ar ? "إضافة مزود مخصص" : "Add Custom Provider"}</span>
            </button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label={ar ? "إجمالي المزودين" : "OAuth Providers"}
          value={stats.total}
          meta={ar ? `${stats.configured} جاهز للاستخدام` : `${stats.configured} ready for users`}
          icon={<KeyRound className="h-4 w-4" />}
        />
        <KpiTile
          label={ar ? "المعدّة والفعّالة" : "Active Configured"}
          value={`${stats.configured} / ${stats.total}`}
          meta={
            stats.configured > 0
              ? ar
                ? "جاهز لربط التطبيقات"
                : "Ready for token exchange"
              : ar
                ? "أضف بيانات مزود واحد على الأقل"
                : "Configure at least one provider"
          }
          tone={stats.configured > 0 ? "positive" : "warning"}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <KpiTile
          label={ar ? "تخزين قاعدة البيانات المشفر" : "Encrypted DB Configs"}
          value={stats.dbCount}
          meta={ar ? `${stats.envCount} عبر متغيرات البيئة` : `${stats.envCount} from server env`}
          icon={<Lock className="h-4 w-4" />}
        />
        <KpiTile
          label={ar ? "تسجيل الدخول الاجتماعي" : "Social Sign-In"}
          value={`${stats.socialReady} / ${stats.socialTotal}`}
          meta="GitHub · Google"
          tone={stats.socialReady > 0 ? "positive" : "neutral"}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      {/* Callback URIs Reference */}
      <SurfaceCard
        title={ar ? "عناوين الاستدعاء المطلوبة لدى مزودي الخدمة" : "Registered OAuth Callback URLs"}
        description={
          ar
            ? "انسخ هذه الروابط وأضفها في لوحة مطوري كل مزود OAuth لضمان عمل الربط وتسجيل الدخول."
            : "Register these exact APP_URL-derived callback URLs in your OAuth provider developer consoles."
        }
      >
        <div className="grid gap-3 p-4 lg:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {ar ? "رابط ربط التطبيقات (Connected Apps)" : "Connected Apps OAuth Callback"}
              </p>
              <p dir="ltr" className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                {serverRedirectUri}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText("server-app", serverRedirectUri)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              {copiedUri === "server-app" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedUri === "server-app" ? (ar ? "تم النسخ" : "Copied") : ar ? "نسخ" : "Copy"}</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                {ar ? "رابط تسجيل الدخول (GitHub & Google)" : "Social Sign-In Callback (GitHub & Google)"}
              </p>
              <p dir="ltr" className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                {serverSocialRedirectUri}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText("server-social", serverSocialRedirectUri)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              {copiedUri === "server-social" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedUri === "server-social" ? (ar ? "تم النسخ" : "Copied") : ar ? "نسخ" : "Copy"}</span>
            </button>
          </div>
        </div>

        {originMismatch && browserOrigin ? (
          <div className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                {ar
                  ? `تنبيه: نطاق المتصفح الحالي (${browserOrigin}) يختلف عن APP_URL على الخادم (${new URL(serverRedirectUri).origin}). تأكد من تطابق APP_URL عند النشر.`
                  : `Browser origin (${browserOrigin}) differs from server APP_URL (${new URL(serverRedirectUri).origin}). Ensure APP_URL matches your public app URL before testing OAuth popups.`}
              </span>
            </span>
          </div>
        ) : null}
      </SurfaceCard>

      {/* Verification Diagnostics Banner */}
      {verification ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusDot
                  tone={verification.valid ? "positive" : "warning"}
                  label={
                    verification.valid
                      ? ar
                        ? `${verification.name}: تم التحقق بنجاح`
                        : `${verification.name}: Verification Passed`
                      : ar
                        ? `${verification.name}: غير مكتمل`
                        : `${verification.name}: Incomplete Configuration`
                  }
                />
                <span className="text-xs text-muted-foreground" dir="ltr">
                  {verification.source} · {verification.authStrategy}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {ar ? "فك تشفير الخزنة:" : "Vault decryption:"}{" "}
                <span className="font-medium text-foreground">
                  {verification.vaultDecryptOk ? "OK" : "Failed"}
                </span>{" "}
                · {ar ? "روابط HTTPS:" : "HTTPS & SSRF check:"}{" "}
                <span className="font-medium text-foreground">
                  {verification.endpointsValid ? "OK" : verification.endpointErrors.join(", ")}
                </span>{" "}
                · {ar ? "الاعتمادات:" : "Credentials:"}{" "}
                <span className="font-medium text-foreground">
                  {verification.configured ? (ar ? "موجودة" : "Present") : ar ? "مفقودة" : "Missing"}
                </span>
                {verification.authStrategy === "github-app" || verification.webhookSecretConfigured ? (
                  <>
                    {" "}
                    · {ar ? "سر Webhook:" : "Webhook Secret:"}{" "}
                    <span className="font-medium text-foreground">
                      {verification.webhookSecretConfigured
                        ? verification.webhookSecretDecryptOk !== false
                          ? ar
                            ? "مهيّأ ومشفر"
                            : "Encrypted & OK"
                          : ar
                            ? "تعذر فك التشفير"
                            : "Decrypt failed"
                        : ar
                          ? "غير مضبوط"
                          : "Not set"}
                    </span>
                  </>
                ) : null}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setVerification(null)}
              aria-label="Dismiss verification"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Providers Directory */}
      <SurfaceCard>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 px-4 py-3">
          <div className="relative flex-1 min-w-[220px] max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث بالاسم أو المعرّف أو المتغير..." : "Filter by provider, slug, or env var..."}
              className="h-8 w-full rounded-md border border-input bg-background ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-1">
            {(
              [
                { key: "all", label: ar ? "الكل" : "All" },
                { key: "configured", label: ar ? "المهيّأة" : "Configured" },
                { key: "missing", label: ar ? "غير مهيّأة" : "Missing" },
                { key: "database", label: ar ? "قاعدة البيانات" : "Encrypted DB" },
                { key: "env", label: ar ? "البيئة" : "Env" },
                { key: "custom", label: ar ? "مخصصة" : "Custom" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setFilter(opt.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === opt.key
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {loading && providers.length === 0 ? (
          <LoadingBlock rows={6} />
        ) : filteredProviders.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-6 w-6" />}
            title={ar ? "لا يوجد مزودو OAuth مطابقون" : "No matching OAuth providers"}
            description={
              ar
                ? "جرّب تغيير البحث أو أضف مزود OAuth مخصصاً جديداً."
                : "Adjust your search filter or add a new custom OAuth 2.0 provider."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المزود" : "Provider"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المصدر والاعتمادات" : "Source & Credentials"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "النطاقات والبروتوكول" : "Scopes & Protocol"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "الإجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredProviders.map((provider) => {
                  const busy = busyAppId === provider.appId;
                  const activeScopes = provider.scopesOverride
                    ? provider.scopesOverride
                    : provider.defaultScopes.join(provider.scopeSeparator || " ");
                  return (
                    <tr key={provider.appId} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">{provider.name}</span>
                          <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                            {provider.appId}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {provider.authStrategy === "github-app" ? "GitHub App" : "OAuth 2.0"}
                          {provider.isDynamic ? (ar ? " · مخصص" : " · Custom") : ""}
                          {provider.socialLoginSupported
                            ? ar
                              ? " · يدعم تسجيل الدخول"
                              : " · Social Sign-In"
                            : ""}
                        </p>
                      </td>

                      <td className="px-4 py-3">
                        {provider.configured && provider.enabled ? (
                          <StatusDot tone="positive" label={ar ? "نشط ومُعدّ" : "Ready"} />
                        ) : provider.source === "database" && !provider.enabled ? (
                          <StatusDot tone="warning" label={ar ? "معطّل" : "Disabled"} />
                        ) : (
                          <StatusDot tone="neutral" label={ar ? "غير مُعدّ" : "Not configured"} />
                        )}
                        {provider.updatedAt ? (
                          <p className="mt-0.5 tabular-nums text-[11px] text-muted-foreground">
                            {formatRelativeTime(provider.updatedAt, ar)}
                          </p>
                        ) : null}
                      </td>

                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">
                          {provider.source === "database"
                            ? ar
                              ? "قاعدة البيانات (مشفر)"
                              : "Encrypted DB"
                            : provider.source === "env"
                              ? ar
                                ? "متغيرات البيئة"
                                : "Server Env"
                              : ar
                                ? "بانتظار التهيئة"
                                : "Missing"}
                        </p>
                        <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {provider.authStrategy === "github-app"
                            ? [
                                `App #${provider.githubAppId ?? "—"}`,
                                provider.clientIdMasked ? `ID ${provider.clientIdMasked}` : null,
                                provider.clientSecretMasked ? `Sec ${provider.clientSecretMasked}` : null,
                                provider.webhookSecretMasked ? `WH ${provider.webhookSecretMasked}` : null,
                                provider.privateKeyMasked ?? "PEM",
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : provider.clientIdMasked
                              ? `${provider.clientIdMasked} / ${provider.clientSecretMasked ?? "••••"}`
                              : `${provider.clientIdEnvVar}`}
                        </p>
                      </td>

                      <td className="px-4 py-3">
                        <p dir="ltr" className="max-w-[220px] truncate font-mono text-[11px] text-foreground">
                          {activeScopes || "—"}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {provider.usePkce ? "PKCE S256" : ar ? "قياسي" : "Standard"} ·{" "}
                          {provider.tokenAuthStyle === "basic" ? "Basic Auth" : "Form Body"}
                        </p>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setDrawerMode("edit");
                              setEditingProvider(provider);
                              setDrawerOpen(true);
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Settings2 className="h-3 w-3" />
                            <span>
                              {provider.configured || provider.source === "database"
                                ? ar
                                  ? "تعديل"
                                  : "Edit"
                                : ar
                                  ? "تهيئة"
                                  : "Configure"}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleVerify(provider)}
                            className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {ar ? "فحص" : "Verify"}
                          </button>

                          {provider.source === "database" ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleEnabled(provider)}
                                className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                {provider.enabled ? (ar ? "تعطيل" : "Disable") : ar ? "تفعيل" : "Enable"}
                              </button>
                              <InlineConfirmButton
                                disabled={busy}
                                label={ar ? "حذف التخصيص" : "Remove"}
                                confirmLabel={ar ? "تأكيد" : "Confirm"}
                                onConfirm={() => handleDeleteOverride(provider.appId)}
                                className="h-7 px-2.5 py-0 text-[11px]"
                              />
                            </>
                          ) : null}

                          {isSafeHttpsUrl(provider.setupUrl) ? (
                            <a
                              href={provider.setupUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={ar ? "فتح بوابة المطورين" : "Open developer portal"}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground shrink-0"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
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

      <OAuthProviderDrawer
        open={drawerOpen}
        ar={ar}
        mode={drawerMode}
        provider={editingProvider}
        defaultRedirectUri={serverRedirectUri}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => {
          setDrawerOpen(false);
          void loadProviders();
        }}
      />
    </div>
  );
}
