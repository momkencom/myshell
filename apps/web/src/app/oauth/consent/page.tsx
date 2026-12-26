"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Check, KeyRound, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authFetch, useAuth, useLocale } from "@/components/providers";

interface ScopeCatalogEntry {
  scope: string;
  toolCount: number;
  readOnlyCount: number;
  tools: string[];
}

interface ScopeCatalogResponse {
  totalTools: number;
  scopes: ScopeCatalogEntry[];
}

const READ_ONLY_SCOPES = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "connections:read",
  "connections:execute",
  "vault:metadata",
  "schedules:read",
  "monitoring:read",
  "history:read",
  "db:read",
  "files:read",
  "costs:read",
  "links:read",
  "backups:read",
  "toolkit:read",
];

const OPS_FILES_SCOPES = [
  ...READ_ONLY_SCOPES,
  "commands:exec",
  "files:write",
  "jobs:control",
  "sessions:control",
  "tunnels:control",
  "approvals:request",
];

function isSafeRedirectUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function ConsentContent() {
  const params = useSearchParams();
  const { t, locale, toggleLocale } = useLocale();
  const { user, authLoading, signingIn, signIn } = useAuth();

  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const state = params.get("state") ?? "";
  const rawScope = params.get("scope");
  const initialRequestedScopes = React.useMemo(
    () => (rawScope ? rawScope.split(/[\s,]+/).filter(Boolean) : []),
    [rawScope],
  );

  const [scopeCatalog, setScopeCatalog] = React.useState<ScopeCatalogEntry[]>([]);
  const [totalCatalogTools, setTotalCatalogTools] = React.useState<number>(130);
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>(initialRequestedScopes);
  const userTouchedScopesRef = React.useRef(false);

  const [clientName, setClientName] = React.useState<string>("MCP Client");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loginEmail, setLoginEmail] = React.useState("");
  const [loginPassword, setLoginPassword] = React.useState("");

  React.useEffect(() => {
    let active = true;
    fetch("/v1/oauth/scopes")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ScopeCatalogResponse | null) => {
        if (!active || !data || !Array.isArray(data.scopes)) return;
        setScopeCatalog(data.scopes);
        if (typeof data.totalTools === "number" && data.totalTools > 0) {
          setTotalCatalogTools(data.totalTools);
        }
        if (!userTouchedScopesRef.current) {
          const allKnown = data.scopes.map((entry) => entry.scope);
          const knownSet = new Set(allKnown);
          const matchedRequested = initialRequestedScopes.filter((s) => knownSet.has(s));
          setSelectedScopes(matchedRequested.length > 0 ? matchedRequested : allKnown);
        }
      })
      .catch(() => {
        if (!active) return;
        fetch("/.well-known/oauth-protected-resource/mcp")
          .then((res) => (res.ok ? res.json() : null))
          .then((meta: { scopes_supported?: string[] } | null) => {
            if (!active || !Array.isArray(meta?.scopes_supported)) return;
            const entries: ScopeCatalogEntry[] = meta.scopes_supported.map((scope) => ({
              scope,
              toolCount: 0,
              readOnlyCount: 0,
              tools: [],
            }));
            setScopeCatalog(entries);
            if (!userTouchedScopesRef.current && initialRequestedScopes.length === 0) {
              setSelectedScopes(meta.scopes_supported);
            }
          })
          .catch(() => {
            // Keep requested scopes fallback
          });
      });
    return () => {
      active = false;
    };
  }, [initialRequestedScopes]);

  React.useEffect(() => {
    if (!clientId) return;
    fetch(`/v1/oauth/client-info?client_id=${encodeURIComponent(clientId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { clientName?: string } | null) => {
        if (data?.clientName) setClientName(data.clientName);
      })
      .catch(() => {
        // Keep default client label
      });
  }, [clientId]);

  const allScopeNames = React.useMemo(
    () =>
      scopeCatalog.length > 0
        ? scopeCatalog.map((entry) => entry.scope)
        : initialRequestedScopes,
    [scopeCatalog, initialRequestedScopes],
  );

  const selectedScopeSet = React.useMemo(() => new Set(selectedScopes), [selectedScopes]);

  const unlockedToolCount = React.useMemo(() => {
    if (scopeCatalog.length === 0) return selectedScopes.length;
    const unlockedTools = new Set<string>();
    for (const entry of scopeCatalog) {
      if (selectedScopeSet.has(entry.scope)) {
        for (const toolName of entry.tools) {
          unlockedTools.add(toolName);
        }
      }
    }
    return unlockedTools.size > 0
      ? unlockedTools.size
      : scopeCatalog
          .filter((entry) => selectedScopeSet.has(entry.scope))
          .reduce((sum, entry) => sum + entry.toolCount, 0);
  }, [scopeCatalog, selectedScopeSet, selectedScopes.length]);

  const applyPreset = (scopesToUse: string[]) => {
    userTouchedScopesRef.current = true;
    const known = new Set(allScopeNames);
    const filtered = scopesToUse.filter((s) => known.size === 0 || known.has(s));
    setSelectedScopes(filtered);
    setError(null);
  };

  const toggleScope = (scopeName: string) => {
    userTouchedScopesRef.current = true;
    setError(null);
    setSelectedScopes((prev) =>
      prev.includes(scopeName)
        ? prev.filter((item) => item !== scopeName)
        : [...prev, scopeName],
    );
  };

  const isPartialGrant =
    allScopeNames.length > 0 && selectedScopes.length < allScopeNames.length;

  const handleApprove = async () => {
    if (selectedScopes.length === 0) {
      setError(t.oauth.selectAtLeastOneScope);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await authFetch("/v1/oauth/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          redirectUri,
          scopes: selectedScopes,
          codeChallenge,
          state: state || undefined,
        }),
      });
      const json = (await res.json()) as { redirectTo?: string; error?: string };
      if (!res.ok || !json.redirectTo || !isSafeRedirectUrl(json.redirectTo)) {
        setError(json.error ?? t.oauth.error);
        return;
      }
      window.location.assign(json.redirectTo);
    } catch {
      setError(t.oauth.error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeny = () => {
    if (!redirectUri || !isSafeRedirectUrl(redirectUri)) return;
    const denied = new URL(redirectUri);
    denied.searchParams.set("error", "access_denied");
    if (state) denied.searchParams.set("state", state);
    window.location.assign(denied.toString());
  };

  const invalidRequest =
    !clientId || !redirectUri || !codeChallenge || !isSafeRedirectUrl(redirectUri);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-base">
            <ShieldCheck className="size-5 text-primary" aria-hidden="true" />
            <span>{t.brand}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleLocale}
            className="text-xs"
          >
            {locale === "ar" ? "English" : "العربية"}
          </Button>
        </div>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-lg">{t.oauth.title}</CardTitle>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t.oauth.desc}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {invalidRequest ? (
              <div
                role="alert"
                aria-live="assertive"
                className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
              >
                {t.oauth.invalidRequest}
              </div>
            ) : (
              <>
                <div className="rounded-lg border bg-muted/40 p-3.5 space-y-1.5">
                  <div className="text-xs text-muted-foreground">{t.oauth.clientLabel}</div>
                  <div className="text-sm font-semibold">{clientName}</div>
                  <div dir="ltr" className="text-[11px] font-mono text-muted-foreground break-all">
                    {redirectUri}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-muted-foreground">
                      {t.oauth.scopesLabel}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-foreground">
                      {selectedScopes.length}/{allScopeNames.length || selectedScopes.length}{" "}
                      <span className="font-sans text-muted-foreground">{t.oauth.scopesSummary}</span>
                      {" · "}
                      {unlockedToolCount}/{totalCatalogTools}{" "}
                      <span className="font-sans text-muted-foreground">{t.oauth.toolsUnlocked}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        selectedScopes.length === allScopeNames.length && allScopeNames.length > 0
                          ? "default"
                          : "outline"
                      }
                      onClick={() => applyPreset(allScopeNames)}
                      className="h-7 text-xs"
                    >
                      {t.oauth.presetFull}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => applyPreset(OPS_FILES_SCOPES)}
                      className="h-7 text-xs"
                    >
                      {t.oauth.presetOpsFiles}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => applyPreset(READ_ONLY_SCOPES)}
                      className="h-7 text-xs"
                    >
                      {t.oauth.presetReadOnly}
                    </Button>
                  </div>

                  {isPartialGrant && (
                    <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>{t.oauth.narrowScopeNotice}</span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => applyPreset(allScopeNames)}
                        className="h-7 shrink-0 text-xs"
                      >
                        {t.oauth.expandAllScopes}
                      </Button>
                    </div>
                  )}

                  <div
                    className="grid max-h-60 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border bg-muted/20 p-2 sm:grid-cols-2"
                    dir="ltr"
                  >
                    {(scopeCatalog.length > 0
                      ? scopeCatalog
                      : selectedScopes.map((scope) => ({
                          scope,
                          toolCount: 0,
                          readOnlyCount: 0,
                          tools: [],
                        }))
                    ).map((entry) => {
                      const checked = selectedScopeSet.has(entry.scope);
                      return (
                        <label
                          key={entry.scope}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                            checked
                              ? "border-primary/40 bg-primary/5 text-foreground"
                              : "border-border bg-background text-muted-foreground hover:bg-muted/40"
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleScope(entry.scope)}
                              className="size-3.5 accent-primary shrink-0"
                            />
                            <code className="truncate font-mono text-[11px]">{entry.scope}</code>
                          </span>
                          {entry.toolCount > 0 && (
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                              {entry.toolCount}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    aria-live="assertive"
                    className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
                  >
                    {error}
                  </div>
                )}

                {authLoading ? (
                  <div role="status" aria-live="polite" className="text-xs text-muted-foreground">
                    {t.empty.loading}
                  </div>
                ) : !user ? (
                  <form
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void signIn(loginEmail, loginPassword).catch(() =>
                        setError(t.auth.signInError),
                      );
                    }}
                  >
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      aria-label={t.auth.emailPlaceholder}
                      placeholder={t.auth.emailPlaceholder}
                      value={loginEmail}
                      onChange={(event) => setLoginEmail(event.target.value)}
                      className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                    />
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      aria-label={t.auth.passwordPlaceholder}
                      placeholder={t.auth.passwordPlaceholder}
                      value={loginPassword}
                      onChange={(event) => setLoginPassword(event.target.value)}
                      className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                    />
                    <Button
                      type="submit"
                      disabled={signingIn}
                      aria-busy={signingIn}
                      className="w-full min-h-[44px]"
                    >
                      <KeyRound className="size-4" aria-hidden="true" />
                      <span>{signingIn ? t.auth.signingIn : t.auth.signInButton}</span>
                    </Button>
                  </form>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div className="text-xs text-muted-foreground">
                      {t.oauth.signedInAs}{" "}
                      <span className="font-medium text-foreground">
                        {user.email ?? user.displayName}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleDeny}
                        disabled={submitting}
                        aria-busy={submitting}
                        className="flex-1 min-h-[44px]"
                      >
                        <X className="size-4" aria-hidden="true" />
                        <span>{t.oauth.deny}</span>
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void handleApprove()}
                        disabled={submitting || selectedScopes.length === 0}
                        aria-busy={submitting}
                        className="flex-1 min-h-[44px]"
                      >
                        <Check className="size-4" aria-hidden="true" />
                        <span>{t.oauth.authorize}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function OAuthConsentPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-background" />}>
      <ConsentContent />
    </React.Suspense>
  );
}
