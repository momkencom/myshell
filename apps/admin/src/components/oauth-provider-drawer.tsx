"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import type { AdminOAuthProviderConfigView } from "@/lib/admin-types";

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

function mapOAuthSaveError(code: string, ar: boolean): string {
  if (code.startsWith("oauth-url-must-be-https:")) {
    const field = code.split(":")[1] ?? "url";
    return ar
      ? `يجب أن يستخدم الرابط (${field}) بروتوكول HTTPS.`
      : `Endpoint URL (${field}) must use HTTPS.`;
  }
  if (code.startsWith("oauth-url-blocked:")) {
    const field = code.split(":")[1] ?? "url";
    return ar
      ? `تم حظر الرابط (${field}) لأنه يشير إلى شبكة محلية أو عنوان محجوز.`
      : `Endpoint URL (${field}) is blocked (private or loopback host not allowed).`;
  }
  if (code.startsWith("invalid-")) {
    return ar ? `قيمة غير صالحة: ${code}` : `Invalid input: ${code}`;
  }
  switch (code) {
    case "oauth-authorize-url-required":
      return ar ? "رابط التفويض (Authorize URL) مطلوب." : "Authorize URL is required.";
    case "oauth-token-url-required":
      return ar ? "رابط التبديل (Token URL) مطلوب." : "Token URL is required.";
    case "oauth-client-id-required":
      return ar ? "معرّف العميل (Client ID) مطلوب." : "Client ID is required.";
    case "oauth-client-secret-required":
      return ar ? "السر الخاص بالعميل (Client Secret) مطلوب عند الإعداد الأول." : "Client Secret is required for initial database setup.";
    case "invalid-github-app-slug":
      return ar ? "اسم GitHub App Slug غير صالح." : "Invalid GitHub App slug.";
    case "invalid-github-app-id":
      return ar ? "معرّف GitHub App ID يجب أن يكون أرقاماً فقط." : "GitHub App ID must be numeric.";
    case "invalid-github-app-private-key":
    case "github-app-private-key-required":
      return ar ? "مفتاح PEM الخاص بـ GitHub App مطلوب بصيغة صحيحة." : "Valid GitHub App PEM private key is required.";
    case "invalid-github-webhook-secret":
      return ar
        ? "يجب أن يتكون سر Webhook من 8 أحرف على الأقل (حتى 512 حرفاً)."
        : "GitHub App Webhook Secret must be between 8 and 512 characters.";
    default:
      return code;
  }
}

export function OAuthProviderDrawer({
  open,
  ar,
  mode,
  provider,
  defaultRedirectUri,
  onClose,
  onSaved,
}: {
  open: boolean;
  ar: boolean;
  mode: "create" | "edit";
  provider: AdminOAuthProviderConfigView | null;
  defaultRedirectUri: string;
  onClose: () => void;
  onSaved: (saved: AdminOAuthProviderConfigView) => void;
}) {
  const isGithub = mode === "edit" && provider?.appId === "github";

  const [appId, setAppId] = useState("");
  const [providerName, setProviderName] = useState("");
  const [authStrategy, setAuthStrategy] = useState<"oauth2" | "github-app">("oauth2");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);

  const [authorizeUrl, setAuthorizeUrl] = useState("");
  const [tokenUrl, setTokenUrl] = useState("");
  const [profileUrl, setProfileUrl] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [scopesOverride, setScopesOverride] = useState("");
  const [scopeSeparator, setScopeSeparator] = useState<" " | ",">(" ");
  const [tokenAuthStyle, setTokenAuthStyle] = useState<"body" | "basic">("body");
  const [usePkce, setUsePkce] = useState(false);
  const [enabled, setEnabled] = useState(true);

  // GitHub App fields
  const [githubAppSlug, setGithubAppSlug] = useState("");
  const [githubAppId, setGithubAppId] = useState("");
  const [privateKeyPem, setPrivateKeyPem] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [showGithubClientSecret, setShowGithubClientSecret] = useState(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setShowSecret(false);
    setShowGithubClientSecret(false);
    setShowWebhookSecret(false);
    setClientId("");
    setClientSecret("");
    setPrivateKeyPem("");
    setWebhookSecret("");

    if (mode === "create" || !provider) {
      setAppId("");
      setProviderName("");
      setAuthStrategy("oauth2");
      setAuthorizeUrl("");
      setTokenUrl("");
      setProfileUrl("");
      setApiBaseUrl("");
      setScopesOverride("");
      setScopeSeparator(" ");
      setTokenAuthStyle("body");
      setUsePkce(true);
      setEnabled(true);
      setGithubAppSlug("");
      setGithubAppId("");
      return;
    }

    setAppId(provider.appId);
    setProviderName(provider.name);
    setAuthStrategy(provider.authStrategy === "github-app" ? "github-app" : "oauth2");
    setAuthorizeUrl(provider.authorizeUrl ?? "");
    setTokenUrl(provider.tokenUrl ?? "");
    setProfileUrl(provider.profileUrl ?? "");
    setApiBaseUrl(provider.apiBaseUrl ?? "");
    setScopesOverride(provider.scopesOverride ?? "");
    setScopeSeparator(provider.scopeSeparator === "," ? "," : " ");
    setTokenAuthStyle(provider.tokenAuthStyle === "basic" ? "basic" : "body");
    setUsePkce(Boolean(provider.usePkce));
    setEnabled(provider.source === "missing" ? true : Boolean(provider.enabled));
    setGithubAppSlug(provider.githubAppSlug ?? "");
    setGithubAppId(provider.githubAppId ?? "");
  }, [open, mode, provider]);

  if (!open) return null;

  const activeRedirectUri = provider?.redirectUri || defaultRedirectUri;
  const activeSocialUri = provider?.socialRedirectUri ?? null;
  const hasExistingDbRow = mode === "edit" && provider?.source === "database";

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error(ar ? "تعذر النسخ إلى الحافظة" : "Clipboard copy failed");
    }
  };

  const handlePemFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 64 * 1024) {
      toast.error(ar ? "حجم الملف كبير جداً (الحد 64KB)" : "PEM file is too large (max 64KB)");
      return;
    }
    const content = await file.text();
    setPrivateKeyPem(content.trim());
  };

  const generateWebhookSecret = () => {
    if (typeof window === "undefined" || !window.crypto?.getRandomValues) return;
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    setWebhookSecret(hex);
    setShowWebhookSecret(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const slug = mode === "create" ? normalizeSlugInput(appId) : provider?.appId ?? "";
    if (!slug) {
      setErrorMsg(ar ? "معرّف المزود (App ID Slug) مطلوب." : "Provider slug is required.");
      return;
    }

    if (authStrategy === "oauth2") {
      if (!authorizeUrl.trim() || !tokenUrl.trim()) {
        setErrorMsg(
          ar ? "رابطا Authorize و Token مطلوبان لـ OAuth 2.0." : "Authorize URL and Token URL are required.",
        );
        return;
      }
      if (!hasExistingDbRow && (!clientId.trim() || !clientSecret.trim())) {
        setErrorMsg(
          ar
            ? "معرّف العميل والسر الخاص به مطلوبان عند الحفظ لأول مرة في قاعدة البيانات."
            : "Both Client ID and Client Secret are required when saving credentials to the encrypted store.",
        );
        return;
      }
    } else {
      if (!githubAppSlug.trim() || !githubAppId.trim()) {
        setErrorMsg(ar ? "بيانات GitHub App Slug و ID مطلوبة." : "GitHub App Slug and App ID are required.");
        return;
      }
      if (!hasExistingDbRow && !privateKeyPem.trim()) {
        setErrorMsg(ar ? "مفتاح PEM الخاص مطلوب." : "GitHub App private key PEM is required.");
        return;
      }
      if (webhookSecret.trim() && (webhookSecret.trim().length < 8 || webhookSecret.trim().length > 512)) {
        setErrorMsg(
          ar
            ? "يجب أن يتكون سر Webhook من 8 أحرف على الأقل (حتى 512 حرفاً)."
            : "Webhook Secret must be between 8 and 512 characters.",
        );
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        providerName: providerName.trim() || slug,
        authStrategy,
        authorizeUrl: authorizeUrl.trim(),
        tokenUrl: tokenUrl.trim(),
        profileUrl: profileUrl.trim(),
        apiBaseUrl: apiBaseUrl.trim(),
        scopesOverride: scopesOverride.trim(),
        scopeSeparator,
        tokenAuthStyle,
        usePkce,
        enabled,
      };
      if (clientId.trim()) payload["clientId"] = clientId.trim();
      if (clientSecret.trim()) payload["clientSecret"] = clientSecret.trim();
      if (authStrategy === "github-app") {
        payload["githubAppSlug"] = githubAppSlug.trim();
        payload["githubAppId"] = githubAppId.trim();
        if (privateKeyPem.trim()) payload["privateKeyPem"] = privateKeyPem.trim();
        if (webhookSecret.trim()) payload["webhookSecret"] = webhookSecret.trim();
      }

      const res = await fetch(`/v1/admin/oauth-providers/${encodeURIComponent(slug)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        provider?: AdminOAuthProviderConfigView;
        error?: string;
      };
      if (!res.ok || !json.provider) {
        setErrorMsg(mapOAuthSaveError(json.error ?? `HTTP ${res.status}`, ar));
        setSaving(false);
        return;
      }

      toast.success(
        ar
          ? `تم حفظ إعدادات OAuth للمزود ${json.provider.name}`
          : `Saved OAuth configuration for ${json.provider.name}`,
      );
      setSaving(false);
      onSaved(json.provider);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save failed");
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="oauth-drawer-title"
        className="flex h-full w-full max-w-xl flex-col border-s border-border bg-card text-foreground shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="oauth-drawer-title" className="truncate text-base font-semibold text-foreground">
              {mode === "create"
                ? ar
                  ? "إضافة مزود OAuth مخصص"
                  : "Add Custom OAuth Provider"
                : ar
                  ? `إعداد ${provider?.name ?? ""}`
                  : `Configure ${provider?.name ?? ""}`}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ar
                ? "تُشفَّر الأسرار بمعيار AES-256-GCM داخل قاعدة البيانات قبل الحفظ."
                : "Client secrets and private keys are AES-256-GCM encrypted in SQLite before storage."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={ar ? "إغلاق" : "Close"}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {/* Callback URLs reference */}
            <div className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>{ar ? "روابط الاستدعاء (Redirect URIs)" : "Callback Redirect URIs"}</span>
                </span>
                {provider && isSafeHttpsUrl(provider.setupUrl) ? (
                  <a
                    href={provider.setupUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>{ar ? "بوابة المطورين" : "Developer Portal"}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5">
                <div className="min-w-0">
                  <span className="text-[11px] text-muted-foreground">
                    {ar ? "ربط التطبيقات:" : "App Connect:"}
                  </span>
                  <p dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                    {activeRedirectUri}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void copyValue("app", activeRedirectUri)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium hover:bg-accent"
                >
                  {copiedKey === "app" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedKey === "app" ? (ar ? "نُسخ" : "Copied") : ar ? "نسخ" : "Copy"}</span>
                </button>
              </div>

              {activeSocialUri ? (
                <div className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="text-[11px] text-muted-foreground">
                      {ar ? "تسجيل الدخول الاجتماعي:" : "Social Sign-In:"}
                    </span>
                    <p dir="ltr" className="truncate font-mono text-[11px] text-foreground">
                      {activeSocialUri}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue("social", activeSocialUri)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-border px-2 text-[11px] font-medium hover:bg-accent"
                  >
                    {copiedKey === "social" ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedKey === "social" ? (ar ? "نُسخ" : "Copied") : ar ? "نسخ" : "Copy"}</span>
                  </button>
                </div>
              ) : null}

              {provider ? (
                <p className="text-[11px] text-muted-foreground" dir="ltr">
                  {authStrategy === "github-app" ? (
                    <>
                      Env fallback:{" "}
                      <span className="font-mono">
                        GITHUB_APP_ID / GITHUB_APP_SLUG / GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET /
                        GITHUB_APP_WEBHOOK_SECRET / GITHUB_APP_PRIVATE_KEY
                      </span>
                    </>
                  ) : (
                    <>
                      Env fallback: <span className="font-mono">{provider.clientIdEnvVar}</span> /{" "}
                      <span className="font-mono">{provider.clientSecretEnvVar}</span>
                    </>
                  )}
                </p>
              ) : null}
            </div>

            {/* Identity */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="oauth-app-id" className="block text-xs font-medium text-foreground">
                  {ar ? "معرّف المزود (Slug)" : "Provider Slug (appId)"}
                </label>
                <input
                  id="oauth-app-id"
                  type="text"
                  dir="ltr"
                  required
                  disabled={mode === "edit"}
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="e.g. jira, figma, spotify"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground disabled:opacity-60"
                />
              </div>
              <div>
                <label htmlFor="oauth-name" className="block text-xs font-medium text-foreground">
                  {ar ? "اسم العرض" : "Display Name"}
                </label>
                <input
                  id="oauth-name"
                  type="text"
                  required
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                  placeholder="e.g. Atlassian Jira"
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-xs text-foreground"
                />
              </div>
            </div>

            {/* Strategy switch (GitHub supports OAuth App + GitHub App) */}
            {isGithub ? (
              <div>
                <span className="block text-xs font-medium text-foreground">
                  {ar ? "آلية المصادقة" : "Authentication Strategy"}
                </span>
                <div className="mt-1.5 inline-flex rounded-lg border border-border bg-muted/40 p-1">
                  {(
                    [
                      { value: "oauth2", label: ar ? "تطبيق OAuth 2.0" : "OAuth App (OAuth 2.0)" },
                      { value: "github-app", label: "GitHub App" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setAuthStrategy(opt.value)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        authStrategy === opt.value
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Credentials */}
            {authStrategy === "oauth2" ? (
              <div className="space-y-3 rounded-lg border border-border p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <KeyRound className="h-3.5 w-3.5 text-primary" />
                    <span>{ar ? "بيانات اعتماد العميل" : "Client Credentials"}</span>
                  </span>
                  {hasExistingDbRow ? (
                    <span className="text-[11px] text-muted-foreground">
                      {ar ? "اتركه فارغاً للإبقاء على المحفوظ" : "Leave blank to keep saved"}
                    </span>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="oauth-client-id" className="block text-xs font-medium text-foreground">
                    Client ID
                  </label>
                  <input
                    id="oauth-client-id"
                    type="text"
                    dir="ltr"
                    required={!hasExistingDbRow}
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder={
                      hasExistingDbRow && provider?.clientIdMasked
                        ? `${provider.clientIdMasked} (${ar ? "محفوظ — اتركه فارغاً للإبقاء" : "saved — blank keeps current"})`
                        : "Enter OAuth Client ID"
                    }
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
                <div>
                  <label htmlFor="oauth-client-secret" className="block text-xs font-medium text-foreground">
                    Client Secret
                  </label>
                  <div className="relative mt-1">
                    <input
                      id="oauth-client-secret"
                      type={showSecret ? "text" : "password"}
                      dir="ltr"
                      autoComplete="new-password"
                      required={!hasExistingDbRow}
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      placeholder={
                        hasExistingDbRow && provider?.clientSecretMasked
                          ? `${provider.clientSecretMasked} (${ar ? "مشفر — اتركه فارغاً للإبقاء" : "encrypted — blank keeps current"})`
                          : "Enter OAuth Client Secret"
                      }
                      className="h-9 w-full rounded-md border border-input bg-background pe-9 ps-3 font-mono text-xs text-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((prev) => !prev)}
                      aria-label={showSecret ? "Hide secret" : "Show secret"}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-lg border border-border p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Lock className="h-3.5 w-3.5 text-primary" />
                    <span>{ar ? "إعدادات GitHub App المشفرة" : "GitHub App Configuration"}</span>
                  </span>
                  {provider?.privateKeyMasked ? (
                    <span className="font-mono text-[11px] text-muted-foreground">{provider.privateKeyMasked}</span>
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="gh-app-slug" className="block text-xs font-medium text-foreground">
                      GitHub App Slug
                    </label>
                    <input
                      id="gh-app-slug"
                      type="text"
                      dir="ltr"
                      required
                      value={githubAppSlug}
                      onChange={(e) => setGithubAppSlug(e.target.value)}
                      placeholder="myshell-bot"
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <div>
                    <label htmlFor="gh-app-id" className="block text-xs font-medium text-foreground">
                      GitHub App ID
                    </label>
                    <input
                      id="gh-app-id"
                      type="text"
                      dir="ltr"
                      required
                      value={githubAppId}
                      onChange={(e) => setGithubAppId(e.target.value)}
                      placeholder="123456"
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                </div>

                {/* GitHub App Client ID & Client Secret */}
                <div className="space-y-3 rounded-md border border-border/80 bg-muted/20 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <KeyRound className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span>
                        {ar
                          ? "بيانات عميل GitHub App (OAuth & Sign-In)"
                          : "GitHub App Client Credentials"}
                      </span>
                    </span>
                    {hasExistingDbRow ? (
                      <span className="text-[11px] text-muted-foreground">
                        {ar ? "اتركه فارغاً للإبقاء على المحفوظ" : "Blank keeps saved"}
                      </span>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="gh-opt-cid" className="block text-xs font-medium text-foreground">
                        Client ID
                      </label>
                      <input
                        id="gh-opt-cid"
                        type="text"
                        dir="ltr"
                        autoComplete="off"
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                        placeholder={
                          hasExistingDbRow && provider?.clientIdMasked
                            ? `${provider.clientIdMasked} (${ar ? "محفوظ" : "saved"})`
                            : "Iv1.8a61f9b3a7c241e0"
                        }
                        className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label htmlFor="gh-opt-csec" className="block text-xs font-medium text-foreground">
                        Client Secret
                      </label>
                      <div className="relative mt-1">
                        <input
                          id="gh-opt-csec"
                          type={showGithubClientSecret ? "text" : "password"}
                          dir="ltr"
                          autoComplete="new-password"
                          value={clientSecret}
                          onChange={(e) => setClientSecret(e.target.value)}
                          placeholder={
                            hasExistingDbRow && provider?.clientSecretMasked
                              ? `${provider.clientSecretMasked} (${ar ? "مشفر" : "encrypted"})`
                              : ar
                                ? "أدخل سر العميل (AES-256-GCM)"
                                : "Enter Client Secret (encrypted)"
                          }
                          className="h-9 w-full rounded-md border border-input bg-background pe-9 ps-3 font-mono text-xs text-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGithubClientSecret((prev) => !prev)}
                          aria-label={
                            showGithubClientSecret
                              ? ar
                                ? "إخفاء Client Secret"
                                : "Hide Client Secret"
                              : ar
                                ? "إظهار Client Secret"
                                : "Show Client Secret"
                          }
                          className="absolute end-1 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                        >
                          {showGithubClientSecret ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {ar
                      ? "تُستخدم بيانات Client ID و Client Secret لتفويض المستخدم وتسجيل الدخول عبر GitHub وتُشفَّر بمعيار AES-256-GCM."
                      : "Used for user-to-server OAuth and GitHub Sign-In. Secrets are AES-256-GCM encrypted and never returned in plaintext."}
                  </p>
                </div>

                {/* GitHub App Webhook Secret */}
                <div className="space-y-2 rounded-md border border-border/80 bg-muted/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="gh-webhook-secret" className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span>{ar ? "سر Webhook (Webhook Secret)" : "Webhook Secret"}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      {provider?.webhookSecretMasked ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {provider.webhookSecretMasked}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={generateWebhookSecret}
                        className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{ar ? "توليد عشوائي" : "Generate"}</span>
                      </button>
                      {webhookSecret ? (
                        <button
                          type="button"
                          onClick={() => void copyValue("webhook-secret", webhookSecret)}
                          className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-accent"
                        >
                          {copiedKey === "webhook-secret" ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedKey === "webhook-secret" ? (ar ? "نُسخ" : "Copied") : ar ? "نسخ" : "Copy"}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      id="gh-webhook-secret"
                      type={showWebhookSecret ? "text" : "password"}
                      dir="ltr"
                      autoComplete="new-password"
                      value={webhookSecret}
                      onChange={(e) => setWebhookSecret(e.target.value)}
                      placeholder={
                        hasExistingDbRow && provider?.webhookSecretMasked
                          ? `${provider.webhookSecretMasked} (${ar ? "مشفر — اتركه فارغاً للإبقاء" : "encrypted — blank keeps current"})`
                          : ar
                            ? "أدخل أو ولّد سر التحقق من توقيع Webhook (HMAC-SHA256)"
                            : "Enter or generate a webhook signing secret (min 8 chars)"
                      }
                      className="h-9 w-full rounded-md border border-input bg-background pe-9 ps-3 font-mono text-xs text-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWebhookSecret((prev) => !prev)}
                      aria-label={
                        showWebhookSecret
                          ? ar
                            ? "إخفاء Webhook Secret"
                            : "Hide Webhook Secret"
                          : ar
                            ? "إظهار Webhook Secret"
                            : "Show Webhook Secret"
                      }
                      className="absolute end-1 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                    >
                      {showWebhookSecret ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {ar
                      ? "يُستخدم للتحقق من ترويسة X-Hub-Signature-256 الواردة من GitHub ويُخزّن مشفراً بمعيار AES-256-GCM."
                      : "Verifies X-Hub-Signature-256 payloads from GitHub App webhooks. Stored encrypted with AES-256-GCM."}
                  </p>
                </div>

                {/* Private Key PEM */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="gh-pem" className="block text-xs font-medium text-foreground">
                      Private Key (PEM)
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-primary hover:underline">
                      <Upload className="h-3 w-3" />
                      <span>{ar ? "رفع ملف .pem" : "Upload .pem"}</span>
                      <input type="file" accept=".pem,.key" className="sr-only" onChange={handlePemFile} />
                    </label>
                  </div>
                  <textarea
                    id="gh-pem"
                    rows={4}
                    dir="ltr"
                    value={privateKeyPem}
                    onChange={(e) => setPrivateKeyPem(e.target.value)}
                    placeholder={
                      hasExistingDbRow && provider?.privateKeyMasked
                        ? "Leave blank to keep existing encrypted PEM key"
                        : "-----BEGIN RSA PRIVATE KEY-----\n..."
                    }
                    className="mt-1 w-full rounded-md border border-input bg-background p-2.5 font-mono text-[11px] text-foreground"
                  />
                </div>
              </div>
            )}

            {/* Endpoints & Scopes */}
            <div className="space-y-3 rounded-lg border border-border p-3.5">
              <p className="text-xs font-medium text-foreground">
                {ar ? "نقاط النهاية والصلاحيات (HTTPS)" : "OAuth Endpoints & Protocol (HTTPS)"}
              </p>
              <div className="grid gap-3">
                <div>
                  <label htmlFor="oauth-auth-url" className="block text-xs font-medium text-foreground">
                    Authorize URL
                  </label>
                  <input
                    id="oauth-auth-url"
                    type="url"
                    dir="ltr"
                    required={authStrategy === "oauth2"}
                    value={authorizeUrl}
                    onChange={(e) => setAuthorizeUrl(e.target.value)}
                    placeholder="https://provider.example.com/oauth/authorize"
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
                <div>
                  <label htmlFor="oauth-token-url" className="block text-xs font-medium text-foreground">
                    Token URL
                  </label>
                  <input
                    id="oauth-token-url"
                    type="url"
                    dir="ltr"
                    required={authStrategy === "oauth2"}
                    value={tokenUrl}
                    onChange={(e) => setTokenUrl(e.target.value)}
                    placeholder="https://provider.example.com/oauth/token"
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="oauth-profile-url" className="block text-xs font-medium text-foreground">
                      {ar ? "رابط الملف الشخصي (اختياري)" : "Profile URL (Optional)"}
                    </label>
                    <input
                      id="oauth-profile-url"
                      type="url"
                      dir="ltr"
                      value={profileUrl}
                      onChange={(e) => setProfileUrl(e.target.value)}
                      placeholder="https://api.example.com/user"
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <div>
                    <label htmlFor="oauth-api-url" className="block text-xs font-medium text-foreground">
                      {ar ? "أساس API (اختياري)" : "API Base URL (Optional)"}
                    </label>
                    <input
                      id="oauth-api-url"
                      type="url"
                      dir="ltr"
                      value={apiBaseUrl}
                      onChange={(e) => setApiBaseUrl(e.target.value)}
                      placeholder="https://api.example.com"
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="oauth-scopes" className="block text-xs font-medium text-foreground">
                    {ar ? "تخصيص النطاقات (Scopes Override)" : "Scopes Override"}
                  </label>
                  <input
                    id="oauth-scopes"
                    type="text"
                    dir="ltr"
                    value={scopesOverride}
                    onChange={(e) => setScopesOverride(e.target.value)}
                    placeholder={
                      provider && provider.defaultScopes.length > 0
                        ? `Default: ${provider.defaultScopes.join(" ")}`
                        : "openid email profile"
                    }
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="oauth-scope-sep" className="block text-xs font-medium text-foreground">
                      {ar ? "فاصل النطاقات" : "Scope Separator"}
                    </label>
                    <select
                      id="oauth-scope-sep"
                      value={scopeSeparator}
                      onChange={(e) => setScopeSeparator(e.target.value === "," ? "," : " ")}
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value=" ">{ar ? 'مسافة (" ")' : 'Space (" ")'}</option>
                      <option value=",">{ar ? 'فاصلة (",")' : 'Comma (",")'}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="oauth-token-auth" className="block text-xs font-medium text-foreground">
                      {ar ? "أسلوب مصادقة التبديل" : "Token Auth Style"}
                    </label>
                    <select
                      id="oauth-token-auth"
                      value={tokenAuthStyle}
                      onChange={(e) => setTokenAuthStyle(e.target.value === "basic" ? "basic" : "body")}
                      className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="body">{ar ? "Form Body" : "Form Body (client_secret)"}</option>
                      <option value="basic">{ar ? "HTTP Basic Auth" : "HTTP Basic Auth"}</option>
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-6 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={usePkce}
                      onChange={(e) => setUsePkce(e.target.checked)}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                    <span>{ar ? "تفعيل PKCE (S256)" : "Enable PKCE (S256)"}</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                    <span>{ar ? "تفعيل هذا المزود" : "Provider Enabled"}</span>
                  </label>
                </div>
              </div>
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/20 px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="inline-flex h-9 items-center rounded-md border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {ar ? "إلغاء" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "حفظ الإعدادات" : "Save Configuration"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
