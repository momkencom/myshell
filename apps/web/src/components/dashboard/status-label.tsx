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
import {
  LatencySparkline,
  latencyTone,
  PulsingLiveDot,
} from "./latency-sparkline";

type SemanticTone = "success" | "warning" | "danger" | "neutral";

const toneTextClass: Record<SemanticTone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  neutral: "text-muted-foreground",
};

export function SemanticStatus({
  tone,
  label,
  icon = "check",
  liveDot = false,
  latencyMs,
  latencyHistory,
  showSparkline = false,
  showLatencyValue = false,
}: {
  tone: SemanticTone;
  label: string;
  icon?: "check" | "lock" | "alert" | "offline" | "denied" | "clock";
  liveDot?: boolean;
  latencyMs?: number;
  latencyHistory?: number[];
  showSparkline?: boolean;
  showLatencyValue?: boolean;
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

  const dotTone = liveDot ? (latencyMs !== undefined ? latencyTone(latencyMs) : "good") : "idle";

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${toneTextClass[tone]}`}
    >
      {liveDot ? (
        <PulsingLiveDot tone={dotTone} />
      ) : (
        <IconComp className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
      {liveDot && showSparkline && (
        <LatencySparkline
          live
          {...(latencyHistory !== undefined ? { samples: latencyHistory } : {})}
          {...(latencyMs !== undefined ? { latestMs: latencyMs } : {})}
          showValue={showLatencyValue}
          className="ms-0.5"
        />
      )}
    </span>
  );
}
