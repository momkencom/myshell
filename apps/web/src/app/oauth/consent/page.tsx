"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Check, KeyRound, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth, useLocale } from "@/components/providers";
import { authFetch } from "@/components/providers";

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
  const requestedScopes = React.useMemo(
    () => (rawScope ? rawScope.split(/\s+/).filter(Boolean) : []),
    [rawScope],
  );
  const [supportedScopes, setSupportedScopes] = React.useState<string[]>([]);
  const scopes = requestedScopes.length > 0 ? requestedScopes : supportedScopes;

  const [clientName, setClientName] = React.useState<string>("MCP Client");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loginEmail, setLoginEmail] = React.useState("");
  const [loginPassword, setLoginPassword] = React.useState("");

  React.useEffect(() => {
    if (requestedScopes.length > 0) return;
    fetch("/.well-known/oauth-protected-resource/mcp")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { scopes_supported?: string[] } | null) => {
        if (Array.isArray(data?.scopes_supported)) {
          setSupportedScopes(data.scopes_supported);
        }
      })
      .catch(() => {
        // Server will fall back to all supported MCP scopes on approve
      });
  }, [requestedScopes.length]);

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

  const handleApprove = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await authFetch("/v1/oauth/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          redirectUri,
          scopes,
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

  const invalidRequest = !clientId || !redirectUri || !codeChallenge || !isSafeRedirectUrl(redirectUri);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-4">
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
              <div role="alert" aria-live="assertive" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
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

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {t.oauth.scopesLabel}
                  </div>
                  <div className="flex flex-wrap gap-1.5" dir="ltr">
                    {scopes.map((s) => (
                      <code
                        key={s}
                        className="rounded-md border bg-muted/40 px-2 py-1 text-[11px] font-mono"
                      >
                        {s}
                      </code>
                    ))}
                  </div>
                </div>

                {error && (
                  <div role="alert" aria-live="assertive" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    {error}
                  </div>
                )}

                {authLoading ? (
                  <div role="status" aria-live="polite" className="text-xs text-muted-foreground">{t.empty.loading}</div>
                ) : !user ? (
                  <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void signIn(loginEmail, loginPassword).catch(() => setError(t.auth.signInError)); }}>
                    <input type="email" required autoComplete="email" aria-label={t.auth.emailPlaceholder} placeholder={t.auth.emailPlaceholder} value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} className="h-11 w-full rounded-md border bg-background px-3 text-sm" />
                    <input type="password" required autoComplete="current-password" aria-label={t.auth.passwordPlaceholder} placeholder={t.auth.passwordPlaceholder} value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} className="h-11 w-full rounded-md border bg-background px-3 text-sm" />
                    <Button type="submit" disabled={signingIn} aria-busy={signingIn} className="w-full min-h-[44px]">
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
                        disabled={submitting}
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
