"use client";

import * as React from "react";
import type { AppOAuthProviderStatus } from "@myshell/contracts";
import { Check, Copy, ExternalLink, KeyRound, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { MarketplaceApp } from "@/components/dashboard/app-detail-sheet";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface AppConnectDialogProps {
  app: MarketplaceApp | null;
  oauthStatus: AppOAuthProviderStatus | null;
  redirectUri: string;
  onClose: () => void;
  onConnected: () => Promise<void>;
  onLaunchOAuth: (app: MarketplaceApp) => Promise<void>;
  connectingOAuth: boolean;
}

export function AppConnectDialog({
  app,
  oauthStatus,
  redirectUri,
  onClose,
  onConnected,
  onLaunchOAuth,
  connectingOAuth,
}: AppConnectDialogProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const showOAuthSetupFirst = Boolean(app?.oauthSupported && !oauthStatus?.configured);
  const [mode, setMode] = React.useState<"oauth" | "token">(showOAuthSetupFirst ? "oauth" : "token");
  const [accountLabel, setAccountLabel] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!app) return;
    setMode(app.oauthSupported ? "oauth" : "token");
    setAccountLabel("");
    setEndpointUrl(app.defaultBaseUrl ?? "");
    setToken("");
  }, [app]);

  const displayCallbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/auth/callback`
      : redirectUri || "/auth/callback";

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(isAr ? "تم النسخ." : "Copied.");
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
    } catch {
      toast.error(isAr ? "تعذر النسخ." : "Unable to copy.");
    }
  };

  const handleTokenConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!app) return;
    if (!endpointUrl.trim()) {
      toast.error(isAr ? "أدخل عنوان نقطة النهاية." : "Enter an API endpoint URL.");
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch(`/v1/apps/${encodeURIComponent(app.id)}/accounts/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountLabel: accountLabel.trim() || `${app.name} Account`,
          endpointUrl: endpointUrl.trim(),
          token: token.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string; account?: { accountLabel: string } };
      if (!res.ok) {
        toast.error(data.error ?? (isAr ? "تعذر ربط الحساب." : "Could not connect account."));
        return;
      }
      toast.success(
        isAr
          ? `تم ربط ${data.account?.accountLabel ?? app.name} بنجاح.`
          : `Connected ${data.account?.accountLabel ?? app.name}.`,
      );
      onClose();
      await onConnected();
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(app)} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir={dir}>
        {app && (
          <>
            <DialogHeader>
              <DialogTitle>
                {isAr ? `ربط ${app.name}` : `Connect ${app.name}`}
              </DialogTitle>
              <DialogDescription>
                {app.oauthSupported
                  ? isAr
                    ? "يتم ربط حسابات المنصات مباشرة عبر نافذة موافقة OAuth الرسمية أو برمز وصول مباشر — دون الحاجة لمركز الخدمات المخصص."
                    : "Authorize directly with the provider's OAuth consent popup or connect with a personal access token — independent from the custom Proxy Hub."
                  : isAr
                    ? "أضف بيانات الاتصال الخاصة بهذا التطبيق مباشرة داخل سوق التطبيقات."
                    : "Connect this integration directly inside the Apps Marketplace with encrypted server-side token storage."}
              </DialogDescription>
            </DialogHeader>

            {app.oauthSupported && (
              <div
                role="tablist"
                className="flex items-center gap-1 border-b"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "oauth"}
                  onClick={() => setMode("oauth")}
                  className={`flex min-h-10 items-center gap-1.5 border-b-2 px-3 text-xs font-medium transition-colors ${
                    mode === "oauth"
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  <span>{isAr ? "موافقة OAuth الرسمية" : "OAuth Authorization"}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "token"}
                  onClick={() => setMode("token")}
                  className={`flex min-h-10 items-center gap-1.5 border-b-2 px-3 text-xs font-medium transition-colors ${
                    mode === "token"
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  <span>{isAr ? "رمز وصول مباشر" : "Access Token"}</span>
                </button>
              </div>
            )}

            {mode === "oauth" && app.oauthSupported ? (
              <div className="space-y-4 pt-1">
                {oauthStatus?.configured ? (
                  <div className="space-y-3 rounded-lg border bg-muted/20 p-4 text-center">
                    <p className="text-sm font-medium text-foreground">
                      {isAr
                        ? `جاهز للموافقة الديناميكية من ${app.name}`
                        : `Ready to authorize with ${app.name}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {isAr
                        ? "ستُفتح نافذة منبثقة من الموقع الرسمي للمنصة للموافقة على الصلاحيات والعودة تلقائياً."
                        : "Clicking below opens the official provider authorization popup. Approve access and this page updates automatically."}
                    </p>
                    <Button
                      type="button"
                      disabled={connectingOAuth}
                      onClick={() => void onLaunchOAuth(app)}
                      className="min-h-10 w-full"
                    >
                      <ExternalLink className="size-4" aria-hidden="true" />
                      <span>
                        {connectingOAuth
                          ? isAr ? "بانتظار الموافقة..." : "Waiting for authorization..."
                          : isAr ? `فتح نافذة موافقة ${app.name}` : `Authorize with ${app.name}`}
                      </span>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-foreground">
                      {isAr ? (
                        <>
                          لتفعيل نافذة الموافقة التلقائية لـ <strong>{app.name}</strong>، أضف بيانات تطبيق OAuth في{" "}
                          <strong>Settings → Secrets</strong> وأعد المحاولة. يمكنك أيضاً الربط فوراً من تبويب{" "}
                          <strong>رمز وصول مباشر</strong>.
                        </>
                      ) : (
                        <>
                          To enable one-click OAuth popups for <strong>{app.name}</strong>, register an OAuth app on{" "}
                          {app.name}, add the callback URL below, and set the two secrets in{" "}
                          <strong>Settings → Secrets</strong>. You can also connect right now using the{" "}
                          <strong>Access Token</strong> tab.
                        </>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        {isAr ? "رابط العودة (Callback URL)" : "OAuth Callback URL"}
                      </Label>
                      <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2">
                        <code dir="ltr" className="min-w-0 truncate font-mono text-xs">
                          {displayCallbackUrl}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 shrink-0 px-2"
                          onClick={() => void copyText("cb", displayCallbackUrl)}
                        >
                          {copiedKey === "cb" ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        {isAr ? "أسماء المتغيرات المطلوبة في الأسرار" : "Required Environment Variables"}
                      </Label>
                      <div className="space-y-1 rounded-md border bg-muted/20 p-2.5 font-mono text-xs" dir="ltr">
                        <div>{oauthStatus?.clientIdEnvVar ?? `${app.id.toUpperCase()}_CLIENT_ID`}</div>
                        <div>{oauthStatus?.clientSecretEnvVar ?? `${app.id.toUpperCase()}_CLIENT_SECRET`}</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {oauthStatus?.setupUrl && (
                        <Button asChild type="button" size="sm" variant="outline" className="min-h-10 flex-1">
                          <a href={oauthStatus.setupUrl} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                            <span>
                              {isAr ? `لوحة مطوري ${app.name}` : `Open ${app.name} Developer Portal`}
                            </span>
                          </a>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-10 flex-1"
                        onClick={() => setMode("token")}
                      >
                        <KeyRound className="size-3.5" aria-hidden="true" />
                        <span>{isAr ? "الربط برمز الآن" : "Use Access Token"}</span>
                      </Button>
                    </div>
                  </div>
                )}

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={onClose}>
                    {isAr ? "إغلاق" : "Close"}
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={(e) => void handleTokenConnect(e)} className="space-y-3.5 pt-1">
                <div className="space-y-1.5">
                  <Label htmlFor="app-connect-label" className="text-xs">
                    {isAr ? "اسم الحساب / التسمية" : "Account Label"}
                  </Label>
                  <Input
                    id="app-connect-label"
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder={isAr ? `مثال: حساب ${app.name} للعمل` : `e.g. ${app.name} Production`}
                    className="min-h-10"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="app-connect-endpoint" className="text-xs">
                    {isAr ? "عنوان API" : "API Base URL"}
                  </Label>
                  <Input
                    id="app-connect-endpoint"
                    dir="ltr"
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder="https://api.github.com"
                    required
                    className="min-h-10 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="app-connect-token" className="text-xs">
                    {isAr ? "رمز الوصول / مفتاح API (يُشفّر في الخادم)" : "Access Token / API Key (encrypted server-side)"}
                  </Label>
                  <Input
                    id="app-connect-token"
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="ghp_... / pat_..."
                    className="min-h-10 font-mono text-xs"
                  />
                </div>

                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                    {isAr ? "إلغاء" : "Cancel"}
                  </Button>
                  <Button type="submit" disabled={saving || !endpointUrl.trim()}>
                    {saving
                      ? isAr ? "جارٍ الربط..." : "Connecting..."
                      : isAr ? "حفظ وربط الحساب" : "Connect Account"}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
