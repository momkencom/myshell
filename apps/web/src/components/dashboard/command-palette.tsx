"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import {
  Activity,
  Boxes,
  FileCheck2,
  FileText,
  Globe,
  KeyRound,
  Laptop,
  LayoutDashboard,
  Lock,
  Moon,
  Network,
  Plus,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Store,
  Sun,
  Terminal,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useLocale } from "@/components/providers";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  devices: DeviceRecord[];
  isAdmin: boolean;
  onOpenPairing: () => void;
}

const TOOLKIT_SHORTCUTS = [
  { id: "github", name: "GitHub" },
  { id: "gitlab", name: "GitLab" },
  { id: "coolify", name: "Coolify" },
  { id: "docker", name: "Docker Engine" },
  { id: "slack", name: "Slack" },
  { id: "discord", name: "Discord" },
  { id: "linear", name: "Linear" },
  { id: "notion", name: "Notion" },
  { id: "postgres", name: "PostgreSQL Gateway" },
  { id: "grafana", name: "Grafana" },
];

export function CommandPalette({
  open,
  onOpenChange,
  devices,
  isAdmin,
  onOpenPairing,
}: CommandPaletteProps) {
  const { t, locale, dir, toggleLocale } = useLocale();
  const isAr = locale === "ar";
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  React.useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const items = React.useMemo<CommandItem[]>(() => {
    const navLabel = isAr ? "التنقل" : "Navigation";
    const devicesLabel = isAr ? "الأجهزة" : "Devices";
    const appsLabel = isAr ? "سوق التطبيقات" : "Apps Marketplace";
    const actionsLabel = isAr ? "إجراءات سريعة" : "Quick Actions";

    const list: CommandItem[] = [
      { id: "nav-overview", group: navLabel, label: t.nav.overview, hint: "/console", icon: LayoutDashboard, action: () => router.push("/console") },
      { id: "nav-devices", group: navLabel, label: t.nav.devices, hint: "/devices", icon: Laptop, action: () => router.push("/devices") },
      { id: "nav-telemetry", group: navLabel, label: t.nav.telemetry, hint: "/telemetry", icon: Activity, action: () => router.push("/telemetry") },
      { id: "nav-files", group: navLabel, label: t.nav.files, hint: "/files", icon: FileText, action: () => router.push("/files") },
      { id: "nav-apps", group: navLabel, label: t.nav.apps, hint: "/apps", icon: Store, action: () => router.push("/apps") },
      { id: "nav-services", group: navLabel, label: t.nav.services, hint: "/services", icon: Network, action: () => router.push("/services") },
      { id: "nav-docker", group: navLabel, label: t.nav.docker, hint: "/docker", icon: Boxes, action: () => router.push("/docker") },
      { id: "nav-processes", group: navLabel, label: t.nav.processes, hint: "/processes", icon: Terminal, action: () => router.push("/processes") },
      { id: "nav-nginx", group: navLabel, label: t.nav.nginx, hint: "/nginx", icon: Globe, action: () => router.push("/nginx") },
      { id: "nav-systemctl", group: navLabel, label: t.nav.systemctl, hint: "/systemctl", icon: Server, action: () => router.push("/systemctl") },
      { id: "nav-vault", group: navLabel, label: t.nav.vault, hint: "/vault", icon: Lock, action: () => router.push("/vault") },
      { id: "nav-env", group: navLabel, label: t.nav.env, hint: "/env", icon: SlidersHorizontal, action: () => router.push("/env") },
      { id: "nav-audit", group: navLabel, label: t.nav.audit, hint: "/audit", icon: FileCheck2, action: () => router.push("/audit") },
      { id: "nav-mcp", group: navLabel, label: t.nav.mcp, hint: "/mcp · gateway", icon: Shield, action: () => router.push("/mcp") },
    ];
    if (isAdmin) {
      list.push({ id: "nav-accounts", group: navLabel, label: t.nav.users, hint: "/accounts", icon: Users, action: () => router.push("/accounts") });
    }

    for (const dev of devices) {
      list.push({
        id: `dev-${dev.id}`,
        group: devicesLabel,
        label: dev.name,
        hint: `${dev.hostname} · ${dev.status}`,
        icon: Laptop,
        action: () => router.push(`/devices/${encodeURIComponent(dev.id)}`),
      });
    }

    for (const kit of TOOLKIT_SHORTCUTS) {
      list.push({
        id: `kit-${kit.id}`,
        group: appsLabel,
        label: kit.name,
        hint: isAr ? "فتح في السوق" : "Open toolkit",
        icon: KeyRound,
        action: () => router.push(`/apps?toolkit=${encodeURIComponent(kit.id)}`),
      });
    }

    list.push(
      {
        id: "act-pair",
        group: actionsLabel,
        label: isAr ? "إقران جهاز جديد" : "Pair New Device",
        icon: Plus,
        action: onOpenPairing,
      },
      {
        id: "act-lang",
        group: actionsLabel,
        label: isAr ? "Switch to English" : "التبديل إلى العربية",
        icon: Globe,
        action: toggleLocale,
      },
      {
        id: "act-theme",
        group: actionsLabel,
        label:
          resolvedTheme === "dark"
            ? isAr
              ? "التبديل إلى الوضع الفاتح"
              : "Switch to Light Mode"
            : isAr
              ? "التبديل إلى الوضع الداكن"
              : "Switch to Dark Mode",
        icon: resolvedTheme === "dark" ? Sun : Moon,
        action: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
      },
    );

    return list;
  }, [devices, isAdmin, isAr, onOpenPairing, resolvedTheme, router, setTheme, t, toggleLocale]);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items.slice(0, 14);
    return items.filter((item) =>
      `${item.label} ${item.hint ?? ""} ${item.group}`.toLowerCase().includes(needle),
    );
  }, [items, query]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    onOpenChange(false);
    item.action();
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      runItem(filtered[activeIndex]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden p-0" dir={dir}>
        <DialogHeader className="sr-only">
          <DialogTitle>{isAr ? "البحث السريع والأوامر" : "Command Launcher"}</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3 pe-12">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={
              isAr
                ? "انتقل إلى صفحة أو جهاز أو تطبيق أو أمر..."
                : "Jump to a page, device, toolkit, or action..."
            }
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-block" dir="ltr">
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">
              {isAr ? "لا توجد نتائج مطابقة." : "No matching commands."}
            </p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => runItem(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-start text-sm transition-colors ${
                    selected ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted/60"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground" dir="ltr">
                    {item.hint ?? item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
