"use client";

import React, { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-border/80 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  meta,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  meta?: string;
  icon?: React.ReactNode;
  tone?: "neutral" | "positive" | "warning" | "danger";
}) {
  const valueTone =
    tone === "positive"
      ? "text-emerald-600 dark:text-emerald-400"
      : tone === "warning"
        ? "text-amber-600 dark:text-amber-400"
        : tone === "danger"
          ? "text-rose-600 dark:text-rose-400"
          : "text-foreground";

  return (
    <div className="rounded-lg border border-border/80 bg-card p-4 transition-colors hover:border-border">
      <div className="flex items-center justify-between gap-2 text-muted-foreground">
        <span className="text-xs font-medium">{label}</span>
        {icon ? <span className="opacity-80">{icon}</span> : null}
      </div>
      <div className={cn("mt-2 text-2xl font-semibold tracking-tight tabular-nums", valueTone)}>
        {value}
      </div>
      {meta ? <p className="mt-1 text-xs text-muted-foreground tabular-nums">{meta}</p> : null}
    </div>
  );
}

export function StatusDot({
  label,
  tone = "neutral",
  className,
}: {
  label: string;
  tone?: "positive" | "warning" | "danger" | "info" | "neutral";
  className?: string;
}) {
  const dotColor =
    tone === "positive"
      ? "bg-emerald-500"
      : tone === "warning"
        ? "bg-amber-500"
        : tone === "danger"
          ? "bg-rose-500"
          : tone === "info"
            ? "bg-primary"
            : "bg-muted-foreground/60";
  const textColor =
    tone === "positive"
      ? "text-emerald-700 dark:text-emerald-400"
      : tone === "warning"
        ? "text-amber-700 dark:text-amber-400"
        : tone === "danger"
          ? "text-rose-700 dark:text-rose-400"
          : tone === "info"
            ? "text-primary"
            : "text-muted-foreground";

  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap", textColor, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", dotColor)} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function SurfaceCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-lg border border-border/80 bg-card", className)}>
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
          <div className="min-w-0">
            {title ? <h2 className="text-sm font-semibold text-foreground">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function InlineConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  destructive = true,
  className,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  disabled?: boolean;
  destructive?: boolean;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 3500);
    return () => window.clearTimeout(timer);
  }, [armed]);

  const handleClick = async () => {
    if (disabled || busy) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || busy}
      className={cn(
        "inline-flex items-center justify-center rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50",
        armed
          ? destructive
            ? "border-destructive bg-destructive text-destructive-foreground"
            : "border-primary bg-primary text-primary-foreground"
          : destructive
            ? "border-border bg-background text-rose-600 hover:border-rose-500/50 hover:bg-rose-500/10 dark:text-rose-400"
            : "border-border bg-background text-foreground hover:bg-accent",
        className,
      )}
    >
      {busy ? "..." : armed ? confirmLabel : label}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  icon,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon ? <div className="text-muted-foreground/70">{icon}</div> : null}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description ? <p className="max-w-sm text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-9 w-full animate-pulse rounded-md bg-muted/70"
        />
      ))}
    </div>
  );
}
