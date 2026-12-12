"use client";

import {
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  XCircle,
} from "lucide-react";

type SemanticTone = "success" | "warning" | "danger" | "neutral";

const toneTextClass: Record<SemanticTone, string> = {
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-red-700 dark:text-red-400",
  neutral: "text-muted-foreground",
};

export function SemanticStatus({
  tone,
  label,
  icon = "check",
  liveDot = false,
}: {
  tone: SemanticTone;
  label: string;
  icon?: "check" | "lock" | "alert" | "offline" | "denied" | "clock";
  liveDot?: boolean;
}) {
  const IconComp =
    icon === "lock"
      ? Lock
      : icon === "alert"
        ? ShieldAlert
        : icon === "offline"
          ? WifiOff
          : icon === "denied"
            ? XCircle
            : icon === "clock"
              ? Clock
              : tone === "success"
                ? CheckCircle2
                : ShieldCheck;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${toneTextClass[tone]}`}
    >
      {liveDot ? (
        <span
          className="inline-block size-2 rounded-full bg-emerald-600 dark:bg-emerald-400 shrink-0"
          aria-hidden="true"
        />
      ) : (
        <IconComp className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}
