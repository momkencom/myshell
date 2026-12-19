"use client";

import Link from "next/link";
import {
  Boxes,
  FolderOpen,
  History,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useLocale } from "@/components/providers";

export type DeviceSubPage =
  | "overview"
  | "console"
  | "files"
  | "runtimes"
  | "policy"
  | "activity"
  | "settings";

export type RuntimeSubSection = "docker" | "processes" | "nginx" | "systemctl";

export const DEVICE_SUBPAGES: DeviceSubPage[] = [
  "overview",
  "console",
  "files",
  "runtimes",
  "policy",
  "activity",
  "settings",
];

export const RUNTIME_SUBSECTIONS: RuntimeSubSection[] = [
  "docker",
  "processes",
  "nginx",
  "systemctl",
];

export function isDeviceSubPage(value: string | undefined): value is DeviceSubPage {
  return Boolean(value && DEVICE_SUBPAGES.includes(value as DeviceSubPage));
}

export function isRuntimeSubSection(value: string | null | undefined): value is RuntimeSubSection {
  return Boolean(value && RUNTIME_SUBSECTIONS.includes(value as RuntimeSubSection));
}

export function buildDeviceSubPageHref(
  deviceId: string,
  subPage: DeviceSubPage,
  runtimeSection?: RuntimeSubSection,
): string {
  const base = `/devices/${encodeURIComponent(deviceId)}`;
  if (subPage === "overview") return base;
  if (subPage === "runtimes" && runtimeSection) {
    return `${base}/runtimes?section=${encodeURIComponent(runtimeSection)}`;
  }
  return `${base}/${subPage}`;
}

export function getDeviceSubPageMeta(
  subPage: DeviceSubPage,
  locale: "ar" | "en",
): { label: string; desc: string } {
  const ar = locale === "ar";
  switch (subPage) {
    case "overview":
      return {
        label: ar ? "نظرة عامة" : "Overview",
        desc: ar
          ? "حالة الجهاز الحية وموارد النظام وتشخيص الاتصال وأحدث النشاط."
          : "Live health, system resources, connection diagnostics, and recent activity.",
      };
    case "console":
      return {
        label: ar ? "الطرفية" : "Console",
        desc: ar
          ? "تنفيذ الأوامر والأدوات المسموحة على هذا الجهاز وفق السياسة الأمنية."
          : "Execute allowed commands and presets on this device under active policy.",
      };
    case "files":
      return {
        label: ar ? "الملفات" : "Files",
        desc: ar
          ? "تصفح المجلدات ومعاينة الملفات ضمن المسارات المسموحة للجهاز."
          : "Browse directories and inspect files inside allowed paths on this device.",
      };
    case "runtimes":
      return {
        label: ar ? "بيئات التشغيل" : "Runtimes",
        desc: ar
          ? "إدارة حاويات Docker والعمليات وخدمات Nginx و Systemctl لهذا الجهاز."
          : "Inspect and manage Docker containers, processes, Nginx, and Systemctl units on this host.",
      };
    case "policy":
      return {
        label: ar ? "السياسة الأمنية" : "Policy",
        desc: ar
          ? "اضبط وضع الحماية والمسارات المسموحة وقواعد الموافقة واختبر القرارات مباشرة."
          : "Configure execution mode, allowed paths, approval rules, and simulate policy decisions.",
      };
    case "activity":
      return {
        label: ar ? "النشاط والسجل" : "Activity",
        desc: ar
          ? "سجل تدقيق كامل لجميع العمليات المنفذة والمرفوضة على هذا الجهاز."
          : "Complete audit log of permitted and denied operations recorded for this device.",
      };
    case "settings":
      return {
        label: ar ? "الإعدادات" : "Settings",
        desc: ar
          ? "إعادة تسمية الجهاز وتدوير رمز الوكيل وفحص الاتصال والإلغاء أو الحذف."
          : "Rename the device, rotate the agent credential, send heartbeats, revoke, or delete.",
      };
  }
}

const SUBPAGE_ICONS: Record<DeviceSubPage, typeof LayoutDashboard> = {
  overview: LayoutDashboard,
  console: Terminal,
  files: FolderOpen,
  runtimes: Boxes,
  policy: ShieldCheck,
  activity: History,
  settings: Settings,
};

interface DeviceSubPageNavProps {
  deviceId: string;
  activeSubPage: DeviceSubPage;
}

export function DeviceSubPageNav({ deviceId, activeSubPage }: DeviceSubPageNavProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";

  return (
    <div className="border-b border-border overflow-x-auto">
      <nav
        aria-label={ar ? "صفحات إدارة الجهاز" : "Device management pages"}
        className="flex min-w-max items-center gap-1"
      >
        {DEVICE_SUBPAGES.map((subPage) => {
          const Icon = SUBPAGE_ICONS[subPage];
          const meta = getDeviceSubPageMeta(subPage, locale);
          const active = activeSubPage === subPage;
          return (
            <Link
              key={subPage}
              href={buildDeviceSubPageHref(deviceId, subPage)}
              aria-current={active ? "page" : undefined}
              className={`relative inline-flex min-h-[42px] items-center gap-2 border-b-2 px-3.5 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
              }`}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span>{meta.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
