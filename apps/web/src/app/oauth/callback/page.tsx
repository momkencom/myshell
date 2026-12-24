"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, CheckCircle2, KeyRound, Loader2, ShieldCheck, XCircle } from "lucide-react";
import {
  authFetch,
  type LocalMcpOAuthSession,
  useAuth,
  useLocale,
  useLocalMcpOAuth,
} from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function CallbackContent() {
  const params = useSearchParams();
  const router = useRouter();
  const { t, locale, toggleLocale } = useLocale();
  const { user, authLoading, signingIn, signIn } = useAuth();
  const { setSession } = useLocalMcpOAuth();

  const code = params.get("code") ?? "";
  const state = params.get("state") ?? "";
  const oauthError = params.get("error") ?? "";
  const oauthErrorDesc = params.get("error_description") ?? "";

  const [status, setStatus] = React.useState<"exchanging" | "done" | "error">("exchanging");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [loginEmail, setLoginEmail] = React.useState("");
  const [loginPassword, setLoginPassword] = React.useState("");
  const attemptedKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (oauthError) {
      setStatus("error");
      setErrorMessage(oauthErrorDesc || oauthError);
      return;
    }
    if (!code || !state) {
      setStatus("error");
      setErrorMessage(t.oauth.invalidRequest);
      return;
    }
    if (authLoading || !user) return;

    const exchangeKey = `${user.uid}:${state}:${code}`;
    if (attemptedKeyRef.current === exchangeKey) return;
    attemptedKeyRef.current = exchangeKey;

    let active = true;
    setStatus("exchanging");
    setErrorMessage(null);

    authFetch("/v1/oauth/local-client/exchange", {
      method: "POST",
      body: JSON.stringify({ code, state }),
    })
      .then(async (res) => {
        const json = (await res.json()) as Partial<LocalMcpOAuthSession> & {
          error?: string;
          error_description?: string;
        };
        if (!res.ok || !json.accessToken) {
          throw new Error(json.error_description || json.error || t.oauth.error);
        }
        if (!active) return;
        setSession({
          ...(typeof json.tokenId === "string" ? { tokenId: json.tokenId } : {}),
          accessToken: json.accessToken,
          tokenType: json.tokenType ?? "Bearer",
          expiresIn: json.expiresIn ?? 3600,
          scope: json.scope ?? "",
          grantedScopes: Array.isArray(json.grantedScopes) ? json.grantedScopes : [],
          ...(json.trustLevel !== undefined ? { trustLevel: json.trustLevel } : {}),
          clientId: json.clientId ?? "",
          clientName: json.clientName ?? "MyShell Local MCP Client",
          connectedAt: json.connectedAt ?? new Date().toISOString(),
        });
        setStatus("done");
        router.replace("/mcp-connections?tab=oauth-client");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setStatus("error");
        setErrorMessage(err instanceof Error ? err.message : t.oauth.error);
      });

    return () => {
      active = false;
    };
  }, [authLoading, code, oauthError, oauthErrorDesc, router, setSession, state, t.oauth.error, t.oauth.invalidRequest, user]);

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
            <CardTitle className="text-lg">{t.oauth.callbackTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {authLoading ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                <span>{t.empty.loading}</span>
              </div>
            ) : !user && !oauthError && code && state ? (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">{t.oauth.callbackSignInRequired}</p>
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void signIn(loginEmail, loginPassword).catch(() =>
                      setErrorMessage(t.auth.signInError),
                    );
                  }}
                >
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    placeholder={t.auth.emailPlaceholder}
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                  />
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    placeholder={t.auth.passwordPlaceholder}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                  />
                  <Button type="submit" disabled={signingIn} className="w-full min-h-[44px]">
                    <KeyRound className="size-4" />
                    <span>{signingIn ? t.auth.signingIn : t.auth.signInButton}</span>
                  </Button>
                </form>
              </div>
            ) : status === "error" ? (
              <div className="space-y-3">
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
                >
                  <XCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{errorMessage ?? t.oauth.error}</span>
                </div>
                <Button asChild variant="outline" className="w-full">
                  <Link href="/mcp-connections?tab=oauth-client">
                    <span>{t.oauth.callbackOpenClient}</span>
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            ) : status === "done" ? (
              <div className="space-y-3">
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-foreground">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{t.oauth.callbackSuccess}</span>
                </div>
                <Button asChild className="w-full">
                  <Link href="/mcp-connections?tab=oauth-client">
                    <span>{t.oauth.callbackOpenClient}</span>
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-4 animate-spin text-primary" />
                <span>{t.oauth.callbackExchanging}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function OAuthCallbackPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-background" />}>
      <CallbackContent />
    </React.Suspense>
  );
}
