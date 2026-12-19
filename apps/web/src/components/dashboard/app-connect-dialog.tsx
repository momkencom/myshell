"use client";

import * as React from "react";
import type { AppOAuthProviderStatus } from "@myshell/contracts";
import { ArrowRight, ExternalLink, Info, Lock, ShieldCheck } from "lucide-react";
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
  onOpenCustomApps?: () => void;
  connectingOAuth: boolean;
}

export function AppConnectDialog({
  app,
  oauthStatus,
  onClose,
  onConnected,
  onLaunchOAuth,
  onOpenCustomApps,
  connectingOAuth,
}: AppConnectDialogProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const [accountLabel, setAccountLabel] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!app) return;
    setAccountLabel("");
    setEndpointUrl(app.defaultBaseUrl ?? "");
    setToken("");
  }, [app]);

  const isOfficialOAuth = Boolean(app?.isOfficialOAuth || app?.oauthSupported);
  const isGitHubApp =
    oauthStatus?.authStrategy === "github-app" || app?.authStrategy === "github-app";
  const isOAuthReady = Boolean(oauthStatus?.configured ?? app?.oauthReady ?? app?.oauthConfigured);
  const requestedScopes = oauthStatus?.scopes ?? [];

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
    <Dialog
      open={Boolean(app)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir={dir}>
        {app && (
          <>
            <DialogHeader>
              <DialogTitle>
                {isGitHubApp
                  ? isAr
                    ? `تثبيت وربط ${app.name} App`
                    : `Install & Connect ${app.name} App`
                  : isAr
                    ? `ربط ${app.name}`
                    : `Connect ${app.name}`}
              </DialogTitle>
              <DialogDescription>
                {isOfficialOAuth
                  ? isGitHubApp
                    ? isAr
                      ? "اختر الحساب والمستودعات المطلوبة مباشرة على GitHub. يتم تجديد صلاحية الوصول تلقائياً وبأمان."
                      : "Choose your personal or organization account and exact repositories directly on GitHub. Tokens rotate automatically."
                    : isAr
                      ? `سجّل دخولك وامنح الصلاحيات مباشرة عبر صفحة ${app.name} الرسمية دون نسخ أي رموز أو مفاتيح.`
                      : `Authorize directly on ${app.name}'s official consent screen — no manual tokens or developer setup required.`
                  : isAr
                    ? "أضف بيانات الاتصال الخاصة بهذا التطبيق. تُشفّر الرموز وتُحفظ بأمان على الخادم."
                    : "Connect this integration with encrypted server-side credential storage."}
              </DialogDescription>
            </DialogHeader>

            {isOfficialOAuth ? (
              <div className="space-y-4 pt-1">
                {isOAuthReady ? (
                  <>
                    <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                      <div className="flex items-start gap-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background">
                          <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-foreground">
                            {isGitHubApp
                              ? isAr
                                ? `جاهز للتثبيت عبر ${app.name} App`
                                : `Ready to install ${app.name} App`
                              : isAr
                                ? `جاهز للموافقة الرسمية مع ${app.name}`
                                : `Ready to authorize with ${app.name}`}
                          </p>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {isGitHubApp
                              ? isAr
                                ? "ستُفتح صفحة GitHub لاختيار المستودعات التي يُسمح للوكيل بالوصول إليها."
                                : "A GitHub window will open so you can select exactly which repositories to grant."
                              : isAr
                                ? "ستُفتح نافذة منبثقة من المزود الرسمي للموافقة على الصلاحيات والعودة تلقائياً."
                                : "Clicking below opens the official provider authorization popup and updates your workspace automatically."}
                          </p>
                        </div>
                      </div>

                      {requestedScopes.length > 0 && !isGitHubApp && (
                        <div className="space-y-1.5 border-t pt-3">
                          <p className="text-[11px] font-medium text-muted-foreground">
                            {isAr ? "الصلاحيات المطلوبة:" : "Requested permissions:"}
                          </p>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-foreground" dir="ltr">
                            {requestedScopes.map((scope) => (
                              <span key={scope}>{scope}</span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-2 border-t pt-3 text-[11px] text-muted-foreground">
                        <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {isAr
                            ? "الوضع الافتراضي لـ MCP هو القراءة فقط (Read-only)، وتحتاج إجراءات الكتابة إلى موافقة صريحة."
                            : "MCP access defaults to Read-only. Write and destructive actions require approval."}
                        </span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      disabled={connectingOAuth}
                      onClick={() => void onLaunchOAuth(app)}
                      className="min-h-10 w-full whitespace-nowrap"
                    >
                      <ExternalLink className="size-4" aria-hidden="true" />
                      <span>
                        {connectingOAuth
                          ? isAr
                            ? "بانتظار الموافقة..."
                            : "Waiting for authorization..."
                          : isGitHubApp
                            ? isAr
                              ? `تثبيت ${app.name} App واختيار المستودعات`
                              : `Install ${app.name} App`
                            : isAr
                              ? `ربط حساب ${app.name}`
                              : `Authorize with ${app.name}`}
                      </span>
                    </Button>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-start gap-3 rounded-lg border bg-muted/20 p-4 text-xs leading-5 text-foreground">
                      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <div className="space-y-1">
                        <p className="font-medium">
                          {isAr
                            ? `الربط المباشر لتطبيق ${app.name} قيد التفعيل`
                            : `One-click connection for ${app.name} is being enabled`}
                        </p>
                        <p className="text-muted-foreground">
                          {isAr
                            ? "يعمل مدير المنصة حالياً على تفعيل الربط الرسمي لهذا التطبيق. بمجرد تفعيله ستتمكن من الربط بنقرة واحدة بدون أي إعداد يدوي."
                            : "Your platform administrator has not yet enabled the official connection for this app. Once enabled, you can connect with one click."}
                        </p>
                      </div>
                    </div>

                    {onOpenCustomApps && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-xs">
                        <span className="text-muted-foreground">
                          {isAr
                            ? `تريد ربط نسخة ذاتية الاستضافة من ${app.name} أو استخدام رمز شخصي؟`
                            : `Connecting a self-hosted ${app.name} instance or custom API?`}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            onClose();
                            onOpenCustomApps();
                          }}
                          className="h-8 whitespace-nowrap shrink-0"
                        >
                          <span>{isAr ? "تطبيقات مخصصة" : "Custom Apps"}</span>
                          <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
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
                    placeholder="https://api.example.com"
                    required
                    className="min-h-10 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="app-connect-token" className="text-xs">
                    {isAr
                      ? "رمز الوصول / مفتاح API (يُشفّر في الخادم)"
                      : "Access Token / API Key (encrypted server-side)"}
                  </Label>
                  <Input
                    id="app-connect-token"
                    type="password"
                    dir="ltr"
                    autoComplete="new-password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="pat_... / token_..."
                    className="min-h-10 font-mono text-xs"
                  />
                </div>

                <DialogFooter className="gap-2 pt-2">
                  <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                    {isAr ? "إلغاء" : "Cancel"}
                  </Button>
                  <Button type="submit" disabled={saving || !endpointUrl.trim()}>
                    {saving
                      ? isAr
                        ? "جارٍ الربط..."
                        : "Connecting..."
                      : isAr
                        ? "حفظ وربط الحساب"
                        : "Connect Account"}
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
