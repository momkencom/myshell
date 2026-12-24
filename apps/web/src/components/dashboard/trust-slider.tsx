"use client";

import * as React from "react";
import type { TrustLevel } from "@myshell/contracts";
import { Loader2, RotateCcw, Shield, ShieldAlert, ShieldCheck, ShieldHalf, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/components/providers";

interface TrustMeta {
  level: TrustLevel;
  labelEn: string;
  labelAr: string;
  descEn: string;
  descAr: string;
  modeEn: string;
  modeAr: string;
  icon: typeof Shield;
  toneClass: string;
  barClass: string;
}

export const TRUST_LEVEL_META: TrustMeta[] = [
  {
    level: 1,
    labelEn: "Check with me first",
    labelAr: "استأذنني أولاً",
    descEn: "Read-only ceiling; every action asks for human approval.",
    descAr: "سقف قراءة فقط؛ كل عملية تتطلب موافقة بشرية.",
    modeEn: "read-only · no shell",
    modeAr: "قراءة فقط · بلا طرفية",
    icon: Shield,
    toneClass: "text-emerald-700 dark:text-emerald-400",
    barClass: "bg-emerald-500",
  },
  {
    level: 2,
    labelEn: "Ask about bigger changes",
    labelAr: "اسأل عن التغييرات الكبيرة",
    descEn: "Reads run directly; writes, deletes, and privileged actions require approval.",
    descAr: "القراءة تعمل مباشرة؛ الكتابة والحذف والصلاحيات العالية تتطلب موافقة.",
    modeEn: "restricted · no shell",
    modeAr: "مقيّد · بلا طرفية",
    icon: ShieldCheck,
    toneClass: "text-sky-700 dark:text-sky-400",
    barClass: "bg-sky-500",
  },
  {
    level: 3,
    labelEn: "Routine work",
    labelAr: "عمل روتيني",
    descEn: "Balanced default: reads and routine writes run; destructive and privileged actions ask.",
    descAr: "الافتراضي المتوازن: القراءة والكتابة الروتينية تعملان؛ الحذف والصلاحيات العالية تتطلب موافقة.",
    modeEn: "restricted · shell on",
    modeAr: "مقيّد · طرفية مفعلة",
    icon: ShieldHalf,
    toneClass: "text-primary",
    barClass: "bg-primary",
  },
  {
    level: 4,
    labelEn: "Confident",
    labelAr: "ثقة عالية",
    descEn: "Most operations execute automatically; only privileged actions pause for approval.",
    descAr: "معظم العمليات تنفذ تلقائياً؛ الصلاحيات العالية فقط تنتظر الموافقة.",
    modeEn: "full · privileged gated",
    modeAr: "كامل · العالي محمي",
    icon: ShieldAlert,
    toneClass: "text-amber-700 dark:text-amber-400",
    barClass: "bg-amber-500",
  },
  {
    level: 5,
    labelEn: "Fully trust",
    labelAr: "ثقة كاملة",
    descEn: "Autonomous execution inside allowed paths and device-local safety ceiling.",
    descAr: "تنفيذ ذاتي داخل المسارات المسموحة وسقف الأمان المحلي للجهاز.",
    modeEn: "full · local ceiling",
    modeAr: "كامل · سقف الجهاز",
    icon: Zap,
    toneClass: "text-destructive",
    barClass: "bg-destructive",
  },
];

interface TrustSliderProps {
  value: TrustLevel | null;
  inheritedLevel?: TrustLevel;
  allowInherit?: boolean;
  disabled?: boolean;
  saving?: boolean;
  compact?: boolean;
  title?: string;
  description?: string;
  onChange: (next: TrustLevel | null) => void;
}

export function TrustSlider({
  value,
  inheritedLevel = 3,
  allowInherit = false,
  disabled = false,
  saving = false,
  compact = false,
  title,
  description,
  onChange,
}: TrustSliderProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";
  const effectiveLevel: TrustLevel = value ?? inheritedLevel;
  const isInherited = allowInherit && value === null;
  const meta = TRUST_LEVEL_META[effectiveLevel - 1] ?? TRUST_LEVEL_META[2]!;
  const ActiveIcon = meta.icon;
  const pct = ((effectiveLevel - 1) / 4) * 100;

  return (
    <div className="space-y-3.5" dir={dir}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          {title && (
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold">{title}</h3>
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${meta.toneClass}`}
              >
                <ActiveIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  L{effectiveLevel} · {ar ? meta.labelAr : meta.labelEn}
                </span>
              </span>
              {isInherited && (
                <span className="text-[11px] text-muted-foreground">
                  ({ar ? "موروث من مساحة العمل" : "Inherited from workspace"})
                </span>
              )}
            </div>
          )}
          {description && (
            <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {saving && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
              <span>{ar ? "جارٍ الحفظ..." : "Saving..."}</span>
            </span>
          )}
          {allowInherit && value !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || saving}
              onClick={() => onChange(null)}
              className="min-h-[34px] text-xs whitespace-nowrap"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{ar ? "استعادة الافتراضي" : "Inherit default"}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Fluent Track + Native Accessible Range Input */}
      <div className="relative pt-1 pb-1">
        <div className="relative h-2 w-full rounded-full bg-muted overflow-hidden">
          <div
            className={`absolute inset-y-0 start-0 rounded-full transition-all duration-150 ${meta.barClass}`}
            style={{ width: `${Math.max(8, pct)}%` }}
          />
        </div>
        <input
          type="range"
          min={1}
          max={5}
          step={1}
          disabled={disabled || saving}
          value={effectiveLevel}
          aria-label={ar ? "مستوى الثقة بالذكاء الاصطناعي" : "AI trust level"}
          aria-valuetext={`Level ${effectiveLevel}: ${ar ? meta.labelAr : meta.labelEn}`}
          onChange={(e) => onChange(Number(e.target.value) as TrustLevel)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </div>

      {/* Clickable 5-step grid */}
      <div
        role="radiogroup"
        aria-label={ar ? "اختيار مستوى الثقة" : "Select trust level"}
        className={`grid gap-2 ${compact ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-1 sm:grid-cols-5"}`}
      >
        {TRUST_LEVEL_META.map((step) => {
          const StepIcon = step.icon;
          const active = effectiveLevel === step.level;
          return (
            <button
              key={step.level}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled || saving}
              onClick={() => onChange(step.level)}
              className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-start transition-colors min-h-[44px] disabled:opacity-50 ${
                active
                  ? "border-primary/60 bg-primary/8 text-foreground fluent-shadow-sm"
                  : "border-border bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 w-full">
                <span className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${active ? step.toneClass : ""}`}>
                  <StepIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>L{step.level}</span>
                </span>
              </div>
              <span className="text-xs font-medium leading-tight">
                {ar ? step.labelAr : step.labelEn}
              </span>
              {!compact && (
                <span className="text-[11px] text-muted-foreground leading-tight">
                  {ar ? step.modeAr : step.modeEn}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!compact && (
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-xs">
          <span className="font-medium text-foreground">{ar ? meta.descAr : meta.descEn}</span>
          <span className="text-muted-foreground">
            {ar
              ? "ملاحظة أمان: هذا المستوى لا يتجاوز أبداً السقف المحلي المضبوط داخل وكيل الجهاز."
              : "Security note: the cloud trust level never weakens a stricter device-local policy ceiling."}
          </span>
        </div>
      )}
    </div>
  );
}
