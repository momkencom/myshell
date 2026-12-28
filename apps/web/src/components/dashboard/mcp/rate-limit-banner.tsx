"use client";

import * as React from "react";
import { Clock, RotateCw, X } from "lucide-react";
import { useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";

export interface RateLimitState {
  retryAfterSeconds: number;
  resetAtMs: number;
  limit?: number | undefined;
  message?: string | undefined;
}

export function extractRateLimitInfo(
  response: Response | null,
  data: unknown,
): RateLimitState | null {
  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const errCode = typeof obj?.error === "string" ? obj.error : undefined;
  const rpcData =
    obj?.error && typeof obj.error === "object" && (obj.error as Record<string, unknown>).data
      ? ((obj.error as Record<string, unknown>).data as Record<string, unknown>)
      : null;

  const isRateLimited =
    response?.status === 429 ||
    errCode === "RATE_LIMITED" ||
    rpcData?.code === "RATE_LIMITED" ||
    (typeof obj?.message === "string" && obj.message.includes("RATE_LIMITED"));

  if (!isRateLimited) return null;

  let retrySeconds = 0;
  if (typeof obj?.retryAfterSeconds === "number" && Number.isFinite(obj.retryAfterSeconds)) {
    retrySeconds = Math.ceil(obj.retryAfterSeconds);
  } else if (typeof rpcData?.retryAfterSeconds === "number" && Number.isFinite(rpcData.retryAfterSeconds)) {
    retrySeconds = Math.ceil(rpcData.retryAfterSeconds);
  } else {
    const headerVal = response?.headers.get("retry-after");
    if (headerVal) {
      const num = Number(headerVal);
      if (Number.isFinite(num) && num >= 0) retrySeconds = Math.ceil(num);
    }
  }
  const safeSeconds = Math.max(1, Math.min(3600, retrySeconds || 15));
  const limitVal =
    typeof obj?.limit === "number"
      ? obj.limit
      : typeof rpcData?.limit === "number"
        ? rpcData.limit
        : undefined;
  const messageVal =
    typeof obj?.message === "string"
      ? obj.message
      : undefined;

  return {
    retryAfterSeconds: safeSeconds,
    resetAtMs: Date.now() + safeSeconds * 1000,
    ...(limitVal !== undefined ? { limit: limitVal } : {}),
    ...(messageVal !== undefined ? { message: messageVal } : {}),
  };
}

interface RateLimitBannerProps {
  state: RateLimitState | null;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

export function RateLimitBanner({ state, onRetry, onDismiss, className = "" }: RateLimitBannerProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [remaining, setRemaining] = React.useState(0);

  React.useEffect(() => {
    if (!state) {
      setRemaining(0);
      return;
    }
    const update = () => {
      const secs = Math.max(0, Math.ceil((state.resetAtMs - Date.now()) / 1000));
      setRemaining(secs);
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [state]);

  if (!state) return null;

  const total = Math.max(1, state.retryAfterSeconds);
  const progress = Math.min(100, Math.max(0, ((total - remaining) / total) * 100));
  const ready = remaining <= 0;

  return (
    <div
      role="alert"
      className={`overflow-hidden rounded-md border border-amber-500/40 bg-amber-500/5 text-xs ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <Clock className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">
              {ready
                ? ar
                  ? "انتهت مدة الانتظار — يمكنك إعادة المحاولة الآن"
                  : "Cooldown complete — ready to retry"
                : ar
                  ? `تم تجاوز حد الطلبات مؤقتاً (RATE_LIMITED)`
                  : `Rate limit reached (RATE_LIMITED)`}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {ready
                ? ar
                  ? "تم تحرير نافذة الطلبات لهذا الخادم."
                  : "The request window is available again."
                : ar
                  ? `يرجى الانتظار ${remaining} ثانية قبل إعادة المحاولة${state.limit ? ` · الحد الحالي ${state.limit}/دقيقة` : ""}.`
                  : `Retry in ${remaining}s${state.limit ? ` · current limit ${state.limit}/min` : ""}.`}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!ready && (
            <span className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
              {remaining}s
            </span>
          )}
          {onRetry && (
            <Button
              type="button"
              size="sm"
              variant={ready ? "default" : "outline"}
              className="h-7 px-2.5 text-[11px]"
              disabled={!ready}
              onClick={onRetry}
            >
              <RotateCw className="size-3" aria-hidden="true" />
              <span>{ar ? "إعادة المحاولة" : "Retry"}</span>
            </Button>
          )}
          {onDismiss && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground"
              aria-label={ar ? "إغلاق" : "Dismiss"}
              onClick={onDismiss}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      <div className="h-0.5 w-full bg-amber-500/15">
        <div
          className="h-full bg-amber-500 transition-all duration-300"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}
