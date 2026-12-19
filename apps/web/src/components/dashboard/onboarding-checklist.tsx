"use client";

import * as React from "react";
import { ArrowRight, CheckCircle2, Circle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const DISMISS_STORAGE_KEY = "myshell_onboarding_dismissed";

interface OnboardingChecklistProps {
  totalDevices: number;
  totalServices: number;
  onOpenPairing: () => void;
}

export function OnboardingChecklist({
  totalDevices,
  totalServices,
  onOpenPairing,
}: OnboardingChecklistProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const router = useRouter();

  const [dismissed, setDismissed] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [appAccountsCount, setAppAccountsCount] = React.useState(0);
  const [mcpTokensCount, setMcpTokensCount] = React.useState(0);
  const [passkeysCount, setPasskeysCount] = React.useState(0);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DISMISS_STORAGE_KEY);
      if (saved === "1") {
        setDismissed(true);
        setLoaded(true);
        return;
      }
    } catch {
      // ignore storage errors
    }
    setDismissed(false);

    let active = true;
    void Promise.all([
      authFetch("/v1/apps/accounts", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { accounts: [] }))
        .catch(() => ({ accounts: [] })),
      authFetch("/v1/mcp/tokens", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { tokens: [] }))
        .catch(() => ({ tokens: [] })),
      authFetch("/v1/auth/passkeys", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { passkeys: [] }))
        .catch(() => ({ passkeys: [] })),
    ]).then(([accountsData, tokensData, passkeysData]) => {
      if (!active) return;
      const accounts = (accountsData as { accounts?: unknown[] }).accounts;
      const tokens = (tokensData as { tokens?: unknown[] }).tokens;
      const passkeys = (passkeysData as { passkeys?: unknown[] }).passkeys;
      setAppAccountsCount(Array.isArray(accounts) ? accounts.length : 0);
      setMcpTokensCount(Array.isArray(tokens) ? tokens.length : 0);
      setPasskeysCount(Array.isArray(passkeys) ? passkeys.length : 0);
      setLoaded(true);
    });

    return () => {
      active = false;
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // ignore
    }
  };

  if (!loaded || dismissed) return null;

  const steps = [
    {
      id: "device",
      done: totalDevices > 0,
      title: isAr ? "ربط جهاز أو خادم" : "Connect a device",
      desc: isAr ? "أقرن جهازاً لإدارته عبر النفق الآمن." : "Pair your first host to manage it via tunnel.",
      cta: isAr ? "ربط جهاز" : "Pair Device",
      onAction: onOpenPairing,
    },
    {
      id: "app",
      done: appAccountsCount > 0 || totalServices > 0,
      title: isAr ? "ربط تطبيق أو واجهة API" : "Connect an app or custom API",
      desc: isAr ? "ثبّت تطبيقاً رسمياً أو أضف API مخصّص." : "Install an official app or add a custom endpoint.",
      cta: isAr ? "فتح المتجر" : "Open Apps",
      onAction: () => router.push("/apps"),
    },
    {
      id: "mcp",
      done: mcpTokensCount > 0,
      title: isAr ? "إعداد وصول MCP" : "Configure MCP access",
      desc: isAr ? "أنشئ رمز بوابة MCP لعملاء الذكاء الاصطناعي." : "Create an MCP token for authorized AI clients.",
      cta: isAr ? "إعداد MCP" : "Open MCP",
      onAction: () => router.push("/mcp"),
    },
    {
      id: "passkey",
      done: passkeysCount > 0,
      title: isAr ? "إضافة مفتاح مرور (Passkey)" : "Add a passkey",
      desc: isAr ? "عزّز حماية حسابك بتسجيل الدخول بالبصمة." : "Secure your account with passwordless sign-in.",
      cta: isAr ? "إعداد الأمان" : "Security",
      onAction: () => router.push("/accounts"),
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  if (completedCount === steps.length) return null;

  return (
    <Card className="shadow-none" dir={dir}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CardTitle className="text-sm font-semibold">
              {isAr ? "ابدأ إعداد منصتك" : "Getting Started"}
            </CardTitle>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {completedCount} / {steps.length}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDismiss}
            aria-label={isAr ? "إخفاء قائمة البداية" : "Dismiss checklist"}
            className="h-7 px-2 text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="divide-y rounded-lg border">
          {steps.map((step) => (
            <div
              key={step.id}
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {step.done ? (
                  <CheckCircle2
                    className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p
                    className={`text-xs font-medium ${
                      step.done ? "text-muted-foreground line-through" : "text-foreground"
                    }`}
                  >
                    {step.title}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">{step.desc}</p>
                </div>
              </div>
              {!step.done && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={step.onAction}
                  className="h-7 gap-1 text-[11px] whitespace-nowrap shrink-0"
                >
                  <span>{step.cta}</span>
                  <ArrowRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
