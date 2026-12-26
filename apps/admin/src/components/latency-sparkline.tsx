"use client";

import * as React from "react";
import { motion } from "motion/react";

export function PulsingTunnelDot({
  tone = "good",
}: {
  tone?: "good" | "warn" | "slow" | "idle";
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
        : "bg-emerald-500/55 dark:bg-emerald-400/50";

  return (
    <span className="relative inline-flex size-2 shrink-0 items-center justify-center" aria-hidden="true">
      {tone !== "idle" && (
        <motion.span
          className={`absolute inset-0 rounded-full motion-reduce:hidden ${ringClass}`}
          initial={{ scale: 1, opacity: 0.55 }}
          animate={{ scale: 2.3, opacity: 0 }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut", repeatDelay: 0.35 }}
        />
      )}
      <span className={`relative inline-block size-2 rounded-full ${coreClass}`} />
    </span>
  );
}

export function AdminLatencySparkline({
  samples,
  latestMs,
  width = 40,
  height = 12,
}: {
  samples?: number[];
  latestMs?: number;
  width?: number;
  height?: number;
}) {
  const clean = React.useMemo(() => {
    const valid = (samples ?? []).filter((v) => Number.isFinite(v) && v >= 0);
    if (valid.length > 0) return valid;
    if (latestMs !== undefined && Number.isFinite(latestMs) && latestMs >= 0) return [latestMs];
    return [];
  }, [samples, latestMs]);

  const current = clean.length > 0 ? clean[clean.length - 1] : undefined;
  const tone =
    current === undefined
      ? "good"
      : current < 120
        ? "good"
        : current < 300
          ? "warn"
          : "slow";

  const strokeClass =
    tone === "warn"
      ? "stroke-amber-600 dark:stroke-amber-400"
      : tone === "slow"
        ? "stroke-destructive"
        : "stroke-emerald-600 dark:stroke-emerald-400";
  const dotClass =
    tone === "warn"
      ? "fill-amber-600 dark:fill-amber-400"
      : tone === "slow"
        ? "fill-destructive"
        : "fill-emerald-600 dark:fill-emerald-400";
  const textClass =
    tone === "warn"
      ? "text-amber-700 dark:text-amber-400"
      : tone === "slow"
        ? "text-destructive"
        : "text-emerald-700 dark:text-emerald-400";

  const fillClass =
    tone === "warn"
      ? "fill-amber-500/20 dark:fill-amber-400/20"
      : tone === "slow"
        ? "fill-destructive/20"
        : "fill-emerald-500/20 dark:fill-emerald-400/20";

  const pad = 1.5;
  const innerW = Math.max(4, width - pad * 2);
  const innerH = Math.max(4, height - pad * 2);
  let d = "";
  let areaD = "";
  let lastX = width - pad;
  let lastY = height / 2;

  if (clean.length === 1) {
    const midY = height / 2;
    d = `M ${pad} ${midY} L ${width - pad} ${midY}`;
    areaD = `M ${pad} ${pad + innerH} L ${pad} ${midY} L ${width - pad} ${midY} L ${width - pad} ${pad + innerH} Z`;
  } else if (clean.length > 1) {
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const span = Math.max(1, max - min);
    const pts = clean.map((v, i) => ({
      x: Number((pad + (i / (clean.length - 1)) * innerW).toFixed(2)),
      y: Number((pad + innerH - ((v - min) / span) * innerH).toFixed(2)),
    }));
    d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    areaD = `${d} L ${pts[pts.length - 1]!.x} ${pad + innerH} L ${pts[0]!.x} ${pad + innerH} Z`;
    lastX = pts[pts.length - 1]!.x;
    lastY = pts[pts.length - 1]!.y;
  }

  const fmt = (v: number) => (v < 10 ? v.toFixed(1) : Math.round(v).toString());
  const minMs = clean.length > 0 ? Math.min(...clean) : undefined;
  const avgMs =
    clean.length > 0
      ? Math.round((clean.reduce((a, b) => a + b, 0) / clean.length) * 10) / 10
      : undefined;

  const label =
    current !== undefined
      ? `RTT ${fmt(current)} ms · min ${fmt(minMs!)} · avg ${fmt(avgMs!)} ms (${clean.length} sample${clean.length === 1 ? "" : "s"})`
      : "Live WS tunnel · awaiting ping RTT";

  return (
    <span
      className="group/spark inline-flex items-center gap-1.5 whitespace-nowrap cursor-default"
      dir="ltr"
      title={label}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fill="none"
        aria-label={label}
        role="img"
        className="shrink-0 overflow-visible origin-center transition-transform duration-200 ease-out group-hover/spark:scale-110 group-hover/spark:-translate-y-px motion-reduce:transition-none motion-reduce:group-hover/spark:transform-none"
      >
        {clean.length === 0 ? (
          <line
            x1={pad}
            y1={height / 2}
            x2={width - pad}
            y2={height / 2}
            strokeWidth={1.2}
            strokeDasharray="2 2"
            className="stroke-emerald-500/45 dark:stroke-emerald-400/40 transition-opacity duration-200 ease-out group-hover/spark:opacity-90 motion-reduce:transition-none"
          />
        ) : (
          <>
            <path
              d={areaD}
              className={`${fillClass} opacity-0 transition-opacity duration-200 ease-out group-hover/spark:opacity-100 motion-reduce:transition-none`}
            />
            <motion.path
              d={d}
              strokeWidth={1.35}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`${strokeClass} transition-[filter,opacity] duration-200 ease-out group-hover/spark:brightness-110 motion-reduce:transition-none`}
              initial={{ pathLength: 0.25, opacity: 0.45 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.45, ease: "easeOut" }}
            />
            <circle
              cx={lastX}
              cy={lastY}
              r={3.2}
              style={{ transformOrigin: `${lastX}px ${lastY}px` }}
              className={`${dotClass} opacity-0 scale-50 transition-[transform,opacity] duration-200 ease-out group-hover/spark:opacity-30 group-hover/spark:scale-125 motion-reduce:transition-none`}
            />
            <circle
              cx={lastX}
              cy={lastY}
              r={1.7}
              style={{ transformOrigin: `${lastX}px ${lastY}px` }}
              className={`${dotClass} transition-transform duration-200 ease-out group-hover/spark:scale-125 motion-reduce:transition-none`}
            />
          </>
        )}
      </svg>
      {current !== undefined && (
        <span className={`font-mono text-[10.5px] tabular-nums transition-transform duration-200 ease-out group-hover/spark:translate-x-0.5 motion-reduce:transition-none ${textClass}`}>
          {fmt(current)}ms
        </span>
      )}
    </span>
  );
}
