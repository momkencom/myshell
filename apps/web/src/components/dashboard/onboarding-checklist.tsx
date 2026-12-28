"use client";

import * as React from "react";
import { ArrowRight, CheckCircle2, Circle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { authFetch, useLocale } from "@/components/providers";
import {
  readStorageString,
  STORAGE_CHANGE_EVENT,
  STORAGE_KEYS,
  writeStorageString,
} from "@/lib/local-storage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const DISMISS_STORAGE_KEY = STORAGE_KEYS.onboardingDismissed;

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
  const [mcpTokensCount, setMcpTokensCount] = React.useState(0);
  const [passkeysCount, setPasskeysCount] = React.useState(0);

  React.useEffect(() => {
    const saved = readStorageString(DISMISS_STORAGE_KEY);
    if (saved === "1") {
      setDismissed(true);
      setLoaded(true);
    } else {
      setDismissed(false);
    }

    let active = true;
    const loadChecklistCounts = () => {
      void Promise.all([
        authFetch("/v1/tokens", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { tokens: [] }))
          .catch(() => ({ tokens: [] })),
        authFetch("/v1/auth/passkeys", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { passkeys: [] }))
          .catch(() => ({ passkeys: [] })),
      ]).then(([tokensData, passkeysData]) => {
        if (!active) return;
        const tokens = (tokensData as { tokens?: unknown[] }).tokens;
        const passkeys = (passkeysData as { passkeys?: unknown[] }).passkeys;
        setMcpTokensCount(Array.isArray(tokens) ? tokens.length : 0);
        setPasskeysCount(Array.isArray(passkeys) ? passkeys.length : 0);
        setLoaded(true);
      });
    };

    if (saved !== "1") {
      loadChecklistCounts();
    }

    const onCustomStorage = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: string | null }>).detail;
      if (detail?.key !== DISMISS_STORAGE_KEY) return;
      const isDismissed = detail.value === "1";
      setDismissed(isDismissed);
      if (!isDismissed) {
        loadChecklistCounts();
      }
    };
    window.addEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);

    return () => {
      active = false;
      window.removeEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    writeStorageString(DISMISS_STORAGE_KEY, "1");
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
      done: totalServices > 0,
      title: isAr ? "إضافة اتصال MCP أو خدمة" : "Add an MCP connection or service",
      desc: isAr ? "أضف نقطة نهاية MCP أو خدمة محلية وتحكم بصلاحياتها." : "Configure a manual MCP endpoint or local service connection.",
      cta: isAr ? "فتح الاتصالات" : "Connections",
      onAction: () => router.push("/mcp-connections"),
    },
    {
      id: "mcp",
      done: mcpTokensCount > 0,
      title: isAr ? "إعداد وصول MCP" : "Configure MCP access",
      desc: isAr ? "أنشئ رمز بوابة MCP لعملاء الذكاء الاصطناعي." : "Create an MCP token for authorized AI clients.",
      cta: isAr ? "إعداد MCP" : "Open MCP",
      onAction: () => router.push("/mcp-connections"),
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
            className="size-9 p-0 text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0 border-t">
        <div className="divide-y">
          {steps.map((step) => (
            <div
              key={step.id}
              className="flex flex-col gap-3 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                {step.done ? (
                  <CheckCircle2
                    className="size-4 mt-0.5 sm:mt-0 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle className="size-4 mt-0.5 sm:mt-0 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p
                    className={`text-sm font-medium ${
                      step.done ? "text-muted-foreground line-through" : "text-foreground"
                    }`}
                  >
                    {step.title}
                  </p>
                  <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
                </div>
              </div>
              {!step.done && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={step.onAction}
                  className="h-9 self-start sm:self-center gap-1.5 px-3 text-xs whitespace-nowrap shrink-0"
                >
                  <span>{step.cta}</span>
                  <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
