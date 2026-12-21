"use client";

import * as React from "react";
import type { AppOAuthProviderStatus, OperationRisk } from "@myshell/contracts";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { AppLogo } from "@/components/dashboard/app-logo";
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

const RISK_OPTIONS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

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

  const [wizardStep, setWizardStep] = React.useState<1 | 2>(1);
  const [preferManualToken, setPreferManualToken] = React.useState(false);

  // Step 1 — Credentials
  const [accountLabel, setAccountLabel] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("");
  const [token, setToken] = React.useState("");

  // Step 2 — MCP Governance & Live Verification
  const [mcpEnabled, setMcpEnabled] = React.useState(true);
  const [allowedRisks, setAllowedRisks] = React.useState<OperationRisk[]>(["read"]);
  const [requireApprovalFor, setRequireApprovalFor] = React.useState<OperationRisk[]>([
    "write",
    "destructive",
    "privileged",
  ]);
  const [testAfterSave, setTestAfterSave] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!app) return;
    setWizardStep(1);
    setPreferManualToken(false);
    setAccountLabel("");
    setEndpointUrl(app.defaultBaseUrl ?? "");
    setToken("");
    setMcpEnabled(true);
    setAllowedRisks(["read"]);
    setRequireApprovalFor(["write", "destructive", "privileged"]);
    setTestAfterSave(true);
  }, [app]);

  const isOfficialOAuth = Boolean(app?.isOfficialOAuth || app?.oauthSupported);
  const isGitHubApp =
    oauthStatus?.authStrategy === "github-app" || app?.authStrategy === "github-app";
  const isOAuthReady = Boolean(oauthStatus?.configured ?? app?.oauthReady ?? app?.oauthConfigured);
  const requestedScopes = oauthStatus?.scopes ?? [];

  const supportsTokenFallback = Boolean(
    app?.authMethods.some((m) => m === "bearer-token" || m === "api-key" || m === "basic" || m === "none"),
  );
  const requiresSecret = app?.authType !== "none";

  const showOAuthFlow = isOfficialOAuth && !preferManualToken;

  const toggleRisk = (list: OperationRisk[], setList: (next: OperationRisk[]) => void, risk: OperationRisk) => {
    setList(list.includes(risk) ? list.filter((item) => item !== risk) : [...list, risk]);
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
      const data = (await res.json()) as {
        error?: string;
        account?: { id: string; accountLabel: string };
      };
      if (!res.ok || !data.account) {
        toast.error(data.error ?? (isAr ? "تعذر ربط الحساب." : "Could not connect account."));
        return;
      }

      // Apply Step 2 MCP & Approval Governance
      await authFetch(
        `/v1/apps/${encodeURIComponent(app.id)}/accounts/${encodeURIComponent(data.account.id)}/permissions`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mcpEnabled,
            allowedRisks: allowedRisks.length > 0 ? allowedRisks : ["read"],
            requireApprovalFor,
          }),
        },
      );

      if (testAfterSave) {
        const testRes = await authFetch(
          `/v1/apps/${encodeURIComponent(app.id)}/accounts/${encodeURIComponent(data.account.id)}/test`,
          { method: "POST" },
        );
        const testData = (await testRes.json()) as { ok?: boolean; message?: string };
        if (testData.ok) {
          toast.success(
            isAr
              ? `تم ربط ${data.account.accountLabel} والتحقق من الاتصال بنجاح.`
              : `Connected & verified ${data.account.accountLabel}.`,
          );
        } else {
          toast.warning(
            isAr
              ? `تم حفظ الحساب، ولكن فشل الفحص الحي: ${testData.message ?? "غير معروف"}`
              : `Account saved, but live check reported: ${testData.message ?? "unreachable"}`,
          );
        }
      } else {
        toast.success(
          isAr
            ? `تم ربط ${data.account.accountLabel} بنجاح.`
            : `Connected ${data.account.accountLabel}.`,
        );
      }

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
              <div className="flex items-start gap-3">
                <AppLogo
                  id={app.id}
                  name={app.name}
                  icon={app.icon}
                  logoUrl={app.logoUrl}
                  size="md"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <DialogTitle className="leading-tight">
                    {isGitHubApp && showOAuthFlow
                      ? isAr
                        ? `تثبيت وربط ${app.name} App`
                        : `Install & Connect ${app.name} App`
                      : isAr
                        ? `إعداد وربط ${app.name}`
                        : `Guided Connect · ${app.name}`}
                  </DialogTitle>
                  {app.sourceRepo && (
                    <a
                      href={`https://github.com/${app.sourceRepo}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                    >
                      <span>github.com/{app.sourceRepo}</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
              <DialogDescription>
                {showOAuthFlow
                  ? isGitHubApp
                    ? isAr
                      ? "اختر الحساب والمستودعات المطلوبة مباشرة على GitHub. يتم تجديد صلاحية الوصول تلقائياً وبأمان."
                      : "Choose your personal or organization account and exact repositories directly on GitHub. Tokens rotate automatically."
                    : isAr
                      ? `سجّل دخولك وامنح الصلاحيات مباشرة عبر صفحة ${app.name} الرسمية دون نسخ أي رموز أو مفاتيح.`
                      : `Authorize directly on ${app.name}'s official consent screen — no manual tokens or developer setup required.`
                  : isAr
                    ? "أكمل خطوتي الربط: حفظ بيانات الاعتماد المشفرة ثم تحديد صلاحيات بوابة MCP والتحقق الحي."
                    : "Two-step guided setup: store encrypted credentials, then configure MCP governance and live verification."}
              </DialogDescription>
            </DialogHeader>

            {showOAuthFlow ? (
              <div className="space-y-4 pt-1">
                {isOAuthReady ? (
                  <>
                    {/* 3-Step Visual Authorization Roadmap */}
                    <ol className="grid grid-cols-3 divide-x rtl:divide-x-reverse rounded-lg border bg-muted/20 text-[11px]">
                      {[
                        {
                          step: "1",
                          en: isGitHubApp ? "Select Repos" : "Authorize",
                          ar: isGitHubApp ? "اختيار المستودعات" : "موافقة المزود",
                        },
                        {
                          step: "2",
                          en: "Encrypted Vault",
                          ar: "تخزين مشفّر",
                        },
                        {
                          step: "3",
                          en: "Ready in MCP",
                          ar: "جاهز في MCP",
                        },
                      ].map((item) => (
                        <li key={item.step} className="px-3 py-2.5 text-center space-y-0.5">
                          <span className="font-mono text-[10px] font-semibold text-primary tabular-nums">
                            {isAr ? `الخطوة ${item.step}` : `STEP ${item.step}`}
                          </span>
                          <p className="font-medium text-foreground">{isAr ? item.ar : item.en}</p>
                        </li>
                      ))}
                    </ol>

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
                              ? `المتابعة عبر ${app.name}`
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
                            : `One-click OAuth for ${app.name} is not enabled yet`}
                        </p>
                        <p className="text-muted-foreground">
                          {isAr
                            ? "لم يقم مدير المنصة بعد بتفعيل بيانات OAuth الرسمية لهذا التطبيق. يمكنك إضافة نسخة خاصة بك في التطبيقات الخاصة أو استخدام رمز شخصي."
                            : "Platform OAuth credentials have not been activated by an administrator yet. You can add a private self-hosted app or connect using a personal token."}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {supportsTokenFallback && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-xs">
                    <span className="text-muted-foreground">
                      {isAr
                        ? "استخدام رمز شخصي أو خادم ذاتي الاستضافة؟"
                        : "Have a personal access token or self-hosted endpoint?"}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setPreferManualToken(true);
                        setWizardStep(1);
                      }}
                      className="h-7 gap-1 px-2 text-xs font-medium text-primary whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="size-3.5" aria-hidden="true" />
                      <span>{isAr ? "الربط عبر الرمز" : "Use Token Setup"}</span>
                    </Button>
                  </div>
                )}

                {onOpenCustomApps && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-xs">
                    <span className="text-muted-foreground">
                      {isAr
                        ? "تريد بناء تطبيق خاص بأدوات مخصصة بالكامل؟"
                        : "Need custom endpoints or your own private schema?"}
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
                      <span>{isAr ? "تطبيقاتي الخاصة" : "Private Apps"}</span>
                      <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                    </Button>
                  </div>
                )}

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={onClose}>
                    {isAr ? "إغلاق" : "Close"}
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={(e) => void handleTokenConnect(e)} className="space-y-4 pt-1">
                {/* 2-Step Wizard Header */}
                <div className="grid grid-cols-2 divide-x rtl:divide-x-reverse rounded-lg border bg-muted/20 text-xs">
                  <button
                    type="button"
                    onClick={() => setWizardStep(1)}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 font-medium transition-colors ${
                      wizardStep === 1 ? "bg-background text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    <span className="font-mono text-[11px] text-primary tabular-nums">1.</span>
                    <span>{isAr ? "بيانات الاتصال" : "Credentials"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!endpointUrl.trim()}
                    onClick={() => setWizardStep(2)}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 font-medium transition-colors disabled:opacity-50 ${
                      wizardStep === 2 ? "bg-background text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    <span className="font-mono text-[11px] text-primary tabular-nums">2.</span>
                    <span>{isAr ? "حوكمة MCP والفحص" : "MCP & Verify"}</span>
                  </button>
                </div>

                {wizardStep === 1 ? (
                  <div className="space-y-3.5">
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
                        {isAr ? "عنوان API الأساسي" : "API Base URL"}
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

                    {requiresSecret && (
                      <div className="space-y-1.5">
                        <Label htmlFor="app-connect-token" className="text-xs">
                          {app.authType === "api_key"
                            ? isAr
                              ? `مفتاح API (${app.authHeaderName || "X-API-Key"}) — يُشفّر في الخادم`
                              : `API Key (${app.authHeaderName || "X-API-Key"}) — encrypted server-side`
                            : app.authType === "basic"
                              ? isAr
                                ? "بيانات Basic (username:password) — مشفرة"
                                : "Basic credentials (username:password) — encrypted"
                              : isAr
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
                          placeholder={app.authType === "basic" ? "user:password" : "pat_... / token_..."}
                          className="min-h-10 font-mono text-xs"
                        />
                      </div>
                    )}

                    <DialogFooter className="gap-2 pt-2">
                      {isOfficialOAuth && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setPreferManualToken(false)}
                          className="me-auto text-xs"
                        >
                          {isAr ? "العودة لـ OAuth" : "Back to OAuth"}
                        </Button>
                      )}
                      <Button type="button" variant="outline" onClick={onClose}>
                        {isAr ? "إلغاء" : "Cancel"}
                      </Button>
                      <Button
                        type="button"
                        disabled={!endpointUrl.trim()}
                        onClick={() => setWizardStep(2)}
                        className="gap-1.5"
                      >
                        <span>{isAr ? "التالي: صلاحيات MCP" : "Next: MCP Policy"}</span>
                        <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                      </Button>
                    </DialogFooter>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <label className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3 cursor-pointer">
                      <div className="space-y-0.5">
                        <p className="text-xs font-medium text-foreground">
                          {isAr ? "إتاحة هذا الحساب لبوابة /mcp" : "Expose account via /mcp gateway"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {isAr
                            ? "السماح لوكلاء الذكاء الاصطناعي باستعراض وتنفيذ الأدوات ضمن الحدود المحددة."
                            : "Allows MCP clients to invoke tools using your configured safety policy."}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={mcpEnabled}
                        onChange={(e) => setMcpEnabled(e.target.checked)}
                        className="size-4 accent-primary shrink-0"
                      />
                    </label>

                    <div className="space-y-2 rounded-lg border p-3">
                      <p className="text-xs font-medium text-foreground">
                        {isAr ? "مستويات المخاطر المسموحة لـ MCP" : "Allowed MCP Risk Levels"}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        {RISK_OPTIONS.map((risk) => (
                          <label key={risk} className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={allowedRisks.includes(risk)}
                              onChange={() => toggleRisk(allowedRisks, setAllowedRisks, risk)}
                              className="size-3.5 accent-primary"
                            />
                            <span className="font-mono text-[11px]">{risk}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 rounded-lg border p-3">
                      <p className="text-xs font-medium text-foreground">
                        {isAr ? "إجراءات تتطلب موافقتك قبل التنفيذ" : "Require Human Approval For"}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        {(["write", "destructive", "privileged"] as OperationRisk[]).map((risk) => (
                          <label key={risk} className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={requireApprovalFor.includes(risk)}
                              onChange={() => toggleRisk(requireApprovalFor, setRequireApprovalFor, risk)}
                              className="size-3.5 accent-primary"
                            />
                            <span className="font-mono text-[11px]">{risk}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={testAfterSave}
                        onChange={(e) => setTestAfterSave(e.target.checked)}
                        className="size-3.5 accent-primary"
                      />
                      <span>
                        {isAr
                          ? "اختبار الاتصال الحي بالخادم فور الحفظ"
                          : "Run live endpoint verification immediately after saving"}
                      </span>
                    </label>

                    <DialogFooter className="gap-2 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => setWizardStep(1)}
                        className="me-auto gap-1.5"
                      >
                        <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                        <span>{isAr ? "السابق" : "Back"}</span>
                      </Button>
                      <Button type="submit" disabled={saving || !endpointUrl.trim()} className="gap-1.5">
                        <Check className="size-3.5" aria-hidden="true" />
                        <span>
                          {saving
                            ? isAr
                              ? "جارٍ الحفظ والربط..."
                              : "Connecting..."
                            : isAr
                              ? "حفظ وربط الحساب"
                              : "Save & Connect"}
                        </span>
                      </Button>
                    </DialogFooter>
                  </div>
                )}
              </form>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
