"use client";

import * as React from "react";
import { motion } from "motion/react";

export interface LatencySparklineProps {
  /** Real WebSocket ping/pong RTT samples in milliseconds (oldest -> newest). */
  samples?: number[];
  /** Latest RTT in milliseconds (fallback when samples is empty). */
  latestMs?: number;
  /** Render a quiet placeholder line when live but awaiting first ping sample. */
  live?: boolean;
  /** Width in px (default 44). */
  width?: number;
  /** Height in px (default 14). */
  height?: number;
  /** Show compact tabular millisecond readout alongside the sparkline. */
  showValue?: boolean;
  className?: string;
}

export function latencyTone(ms: number | undefined): "good" | "warn" | "slow" | "idle" {
  if (ms === undefined || !Number.isFinite(ms)) return "idle";
  if (ms < 120) return "good";
  if (ms < 300) return "warn";
  return "slow";
}

const STROKE_CLASSES: Record<ReturnType<typeof latencyTone>, string> = {
  good: "stroke-emerald-600 dark:stroke-emerald-400",
  warn: "stroke-amber-600 dark:stroke-amber-400",
  slow: "stroke-destructive",
  idle: "stroke-muted-foreground/50",
};

const FILL_CLASSES: Record<ReturnType<typeof latencyTone>, string> = {
  good: "fill-emerald-500/15 dark:fill-emerald-400/15",
  warn: "fill-amber-500/15 dark:fill-amber-400/15",
  slow: "fill-destructive/15",
  idle: "fill-transparent",
};

const DOT_CLASSES: Record<ReturnType<typeof latencyTone>, string> = {
  good: "fill-emerald-600 dark:fill-emerald-400",
  warn: "fill-amber-600 dark:fill-amber-400",
  slow: "fill-destructive",
  idle: "fill-muted-foreground/60",
};

const TEXT_CLASSES: Record<ReturnType<typeof latencyTone>, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  slow: "text-destructive",
  idle: "text-muted-foreground",
};

/**
 * Subtle inline pulsing indicator dot for active WebSocket tunnels.
 * Respects prefers-reduced-motion automatically.
 */
export function PulsingLiveDot({
  tone = "good",
  size = "sm",
  className = "",
}: {
  tone?: "good" | "warn" | "slow" | "idle";
  size?: "sm" | "md";
  className?: string;
}) {
  const coreClass =
    tone === "warn"
      ? "bg-amber-500 dark:bg-amber-400"
      : tone === "slow"
        ? "bg-destructive"
        : tone === "idle"
          ? "bg-muted-foreground/60"
          : "bg-emerald-600 dark:bg-emerald-400";
  const ringClass =
    tone === "warn"
      ? "bg-amber-500/50 dark:bg-amber-400/45"
      : tone === "slow"
        ? "bg-destructive/50"
        : tone === "idle"
          ? "bg-muted-foreground/30"
          : "bg-emerald-500/55 dark:bg-emerald-400/50";
  const dim = size === "md" ? "size-2.5" : "size-2";

  return (
    <span
      className={`relative inline-flex ${dim} shrink-0 items-center justify-center ${className}`}
      aria-hidden="true"
    >
      {tone !== "idle" && (
        <motion.span
          className={`absolute inset-0 rounded-full motion-reduce:hidden ${ringClass}`}
          initial={{ scale: 1, opacity: 0.55 }}
          animate={{ scale: 2.35, opacity: 0 }}
          transition={{
            duration: 2.4,
            repeat: Infinity,
            ease: "easeOut",
            repeatDelay: 0.35,
          }}
        />
      )}
      <span className={`relative inline-block ${dim} rounded-full ${coreClass}`} />
    </span>
  );
}

/**
 * Compact inline SVG sparkline rendering real WebSocket ping/pong RTT latency samples.
 */
export function LatencySparkline({
  samples,
  latestMs,
  live = true,
  width = 44,
  height = 14,
  showValue = false,
  className = "",
}: LatencySparklineProps) {
  const cleanSamples = React.useMemo(() => {
    const valid = (samples ?? []).filter((v) => Number.isFinite(v) && v >= 0);
    if (valid.length > 0) return valid;
    if (latestMs !== undefined && Number.isFinite(latestMs) && latestMs >= 0) return [latestMs];
    return [];
  }, [samples, latestMs]);

  const currentMs = cleanSamples.length > 0 ? cleanSamples[cleanSamples.length - 1] : undefined;
  const tone = live ? latencyTone(currentMs) : "idle";

  const tooltip = React.useMemo(() => {
    if (cleanSamples.length === 0) {
      return live ? "Live WebSocket tunnel · awaiting ping RTT sample" : "Tunnel offline";
    }
    const min = Math.min(...cleanSamples);
    const max = Math.max(...cleanSamples);
    const avg = Math.round((cleanSamples.reduce((a, b) => a + b, 0) / cleanSamples.length) * 10) / 10;
    const fmt = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toString());
    return `RTT ${fmt(currentMs!)} ms · min ${fmt(min)} · avg ${fmt(avg)} · max ${fmt(max)} ms (${cleanSamples.length} sample${cleanSamples.length === 1 ? "" : "s"})`;
  }, [cleanSamples, currentMs, live]);

  const padY = 2;
  const padX = 2;
  const innerW = Math.max(4, width - padX * 2);
  const innerH = Math.max(4, height - padY * 2);

  let linePath = "";
  let areaPath = "";
  let lastX = padX + innerW;
  let lastY = padY + innerH / 2;

  if (cleanSamples.length === 1) {
    const midY = padY + innerH / 2;
    linePath = `M ${padX} ${midY} L ${padX + innerW} ${midY}`;
    areaPath = `M ${padX} ${padY + innerH} L ${padX} ${midY} L ${padX + innerW} ${midY} L ${padX + innerW} ${padY + innerH} Z`;
    lastX = padX + innerW;
    lastY = midY;
  } else if (cleanSamples.length > 1) {
    const min = Math.min(...cleanSamples);
    const max = Math.max(...cleanSamples);
    const span = Math.max(1, max - min);
    const pts = cleanSamples.map((val, idx) => {
      const x = padX + (idx / (cleanSamples.length - 1)) * innerW;
      const ratio = (val - min) / span;
      const y = padY + innerH - ratio * innerH;
      return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
    });
    linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    areaPath = `${linePath} L ${pts[pts.length - 1]!.x} ${padY + innerH} L ${pts[0]!.x} ${padY + innerH} Z`;
    lastX = pts[pts.length - 1]!.x;
    lastY = pts[pts.length - 1]!.y;
  }

  if (!live && cleanSamples.length === 0) return null;

  const formattedLatest =
    currentMs !== undefined
      ? `${currentMs < 10 ? currentMs.toFixed(1) : Math.round(currentMs)} ms`
      : null;

  return (
    <span
      title={tooltip}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}
      dir="ltr"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fill="none"
        className="shrink-0 overflow-visible"
        aria-label={tooltip}
        role="img"
      >
        {cleanSamples.length === 0 ? (
          <line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            strokeWidth={1.25}
            strokeDasharray="2 2.5"
            className="stroke-emerald-500/45 dark:stroke-emerald-400/40"
          />
        ) : (
          <>
            <path d={areaPath} className={FILL_CLASSES[tone]} />
            <motion.path
              d={linePath}
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={STROKE_CLASSES[tone]}
              initial={{ pathLength: 0.25, opacity: 0.45 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.45, ease: "easeOut" }}
            />
            <circle cx={lastX} cy={lastY} r={1.9} className={DOT_CLASSES[tone]} />
          </>
        )}
      </svg>
      {showValue && formattedLatest && (
        <span className={`font-mono text-[11px] font-medium tabular-nums ${TEXT_CLASSES[tone]}`}>
          {formattedLatest}
        </span>
      )}
    </span>
  );
}
