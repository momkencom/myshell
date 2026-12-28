"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowUpRight,
  CreditCard,
  Globe,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useAdmin, useAdminStream } from "@/components/admin-providers";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  labelEn: string;
  labelAr: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", labelEn: "Overview", labelAr: "نظرة عامة", icon: LayoutDashboard },
  { href: "/users", labelEn: "Users & Sessions", labelAr: "المستخدمون والجلسات", icon: Users },
  { href: "/devices", labelEn: "Devices Fleet", labelAr: "أسطول الأجهزة", icon: Server },
  { href: "/subscriptions", labelEn: "Plans & Quotas", labelAr: "الاشتراكات والحدود", icon: CreditCard },
  { href: "/logs", labelEn: "Logs & Audit", labelAr: "السجلات والتدقيق", icon: ScrollText },
  { href: "/security", labelEn: "Security & Approvals", labelAr: "الأمان والموافقات", icon: ShieldCheck },
  { href: "/marketplace", labelEn: "Marketplace", labelAr: "المتجر", icon: Store },
  { href: "/oauth", labelEn: "OAuth Providers", labelAr: "مزودو OAuth", icon: KeyRound },
  { href: "/config", labelEn: "Config Status", labelAr: "حالة الإعدادات", icon: Settings2 },
];

const MOBILE_BOTTOM_NAV: NavItem[] = [
  { href: "/", labelEn: "Overview", labelAr: "الرئيسية", icon: LayoutDashboard },
  { href: "/users", labelEn: "Users", labelAr: "المستخدمون", icon: Users },
  { href: "/devices", labelEn: "Devices", labelAr: "الأجهزة", icon: Server },
  { href: "/oauth", labelEn: "OAuth", labelAr: "OAuth", icon: KeyRound },
];

function AdminLoginGate() {
  const { ar, login, toggleLocale } = useAdmin();
  const { resolvedTheme, setTheme } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [redirectingToSetup, setRedirectingToSetup] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/v1/auth/setup/status", { cache: "no-store", credentials: "include" })
      .then((res) => (res.ok ? (res.json() as Promise<{ needsSetup?: boolean }>) : null))
      .then((data) => {
        if (!active) return;
        if (data?.needsSetup) {
          setRedirectingToSetup(true);
          window.location.replace("/setup");
          return;
        }
        setCheckingSetup(false);
      })
      .catch(() => {
        if (active) setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (checkingSetup || redirectingToSetup) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin text-primary" />
          <span>
            {redirectingToSetup
              ? ar
                ? "جارٍ التوجيه إلى الإعداد الأولي..."
                : "Redirecting to initial setup..."
              : ar
                ? "جارٍ التحقق من حالة الإعداد..."
                : "Checking setup status..."}
          </span>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await login(email, password);
    setSubmitting(false);
    if (!res.ok) {
      setError(
        res.error === "invalid-credentials"
          ? ar
            ? "البريد الإلكتروني أو كلمة المرور غير صحيحة"
            : "Invalid email or password"
          : res.error || (ar ? "تعذر تسجيل الدخول" : "Unable to sign in"),
      );
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 surface-grid opacity-55 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_78%)]"
      />
      <div className="relative z-10 w-full flex flex-col items-center">
      <div className="fixed end-4 top-4 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleLocale}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent transition-colors"
        >
          <Globe className="h-3.5 w-3.5 text-muted-foreground" />
          <span>{ar ? "EN" : "عربي"}</span>
        </button>
        <button
          type="button"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-accent transition-colors"
          aria-label="Toggle theme"
        >
          <Sun className="h-3.5 w-3.5 dark:hidden" />
          <Moon className="hidden h-3.5 w-3.5 dark:block" />
        </button>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-sm rounded-lg border border-border bg-card p-6 sm:p-7 fluent-card"
      >
        <div className="flex items-center gap-3 border-b border-border/70 pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-foreground">
              {ar ? "MyShell — لوحة المشرف العام" : "MyShell Super Admin"}
            </h1>
            <p className="text-xs text-muted-foreground">
              {ar ? "بوابة التحكم المركزية بالمنصة" : "Platform Control Plane"}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="admin-email" className="block text-xs font-medium text-foreground">
              {ar ? "البريد الإلكتروني" : "Email address"}
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@company.com"
              className="mt-1.5 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-medium text-foreground">
              {ar ? "كلمة المرور" : "Password"}
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="mt-1.5 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none"
            />
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>
              {submitting
                ? ar
                  ? "جارٍ التحقق..."
                  : "Authenticating..."
                : ar
                  ? "دخول لوحة الإدارة"
                  : "Sign in to Control Plane"}
            </span>
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-4 text-xs">
          <a
            href="/setup"
            className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
          >
            <span>{ar ? "الإعداد الأولي" : "First-time setup"}</span>
          </a>
          <a
            href="/console"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            <span>{ar ? "العودة للتطبيق" : "Back to app"}</span>
            <ArrowUpRight className="h-3 w-3 rtl:-scale-x-100" />
          </a>
        </div>
      </motion.div>
      </div>
    </div>
  );
}

function AdminAccessDenied({ email }: { email: string }) {
  const { ar, logout, toggleLocale } = useAdmin();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-foreground">
          {ar ? "صلاحيات المشرف العام مطلوبة" : "Super Admin Access Required"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {ar
            ? `الحساب الحالي (${email}) لا يملك صلاحية admin للوصول إلى لوحة إدارة المنصة.`
            : `The signed-in account (${email}) does not have the admin role required for the platform control plane.`}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{ar ? "تسجيل الخروج والتبديل" : "Sign out & switch"}</span>
          </button>
          <a
            href="/console"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-4 text-xs font-medium text-foreground hover:bg-accent"
          >
            <span>{ar ? "العودة لوحدة التحكم" : "Open main app"}</span>
            <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
          </a>
          <button
            type="button"
            onClick={toggleLocale}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{ar ? "EN" : "AR"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { ar, user, authLoading, logout, toggleLocale, triggerRefresh } = useAdmin();
  const stream = useAdminStream();
  const { resolvedTheme, setTheme } = useTheme();
  const pathname = usePathname() || "/";
  const [mobileOpen, setMobileOpen] = useState(false);

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin text-primary" />
          <span>{ar ? "جارٍ التحقق من الجلسة..." : "Verifying admin session..."}</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AdminLoginGate />;
  }

  if (!user.isAdmin) {
    return <AdminAccessDenied email={user.email} />;
  }

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/" || pathname === "/admin";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const renderNav = (onSelect?: () => void) => (
    <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Super Admin Navigation">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            {...(onSelect ? { onClick: onSelect } : {})}
            className={cn(
              "relative group flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
              active
                ? "bg-card text-foreground font-semibold fluent-shadow-sm dark:bg-accent/90 before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-primary"
                : "font-medium text-muted-foreground hover:bg-accent/65 hover:text-foreground",
            )}
          >
            <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "opacity-80")} />
            <span className="truncate flex-1">{ar ? item.labelAr : item.labelEn}</span>
            {item.href === "/security" && stream.unreadAuditCount > 0 ? (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {stream.unreadAuditCount > 99 ? "99+" : stream.unreadAuditCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Tablet Compact NavigationRail (md to < lg) */}
      <aside className="hidden md:sticky md:top-0 md:flex lg:hidden md:h-dvh md:w-[72px] shrink-0 flex-col border-e border-border/80 bg-surface-mica">
        <div className="flex h-14 items-center justify-center border-b border-border/80 px-2">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            className="flex size-10 items-center justify-center rounded-md bg-primary/15 text-primary hover:bg-primary/20 transition-colors"
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
        </div>
        <nav className="flex-1 space-y-1.5 p-2.5 overflow-y-auto" aria-label="Tablet Admin Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={ar ? item.labelAr : item.labelEn}
                className={cn(
                  "relative flex h-11 w-full items-center justify-center rounded-md transition-colors",
                  active
                    ? "bg-card text-primary fluent-shadow-sm dark:bg-accent/90 before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-primary"
                    : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                )}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {item.href === "/security" && stream.unreadAuditCount > 0 ? (
                  <span className="absolute top-1.5 end-1.5 h-2 w-2 rounded-full bg-amber-500" />
                ) : null}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-border/80 p-2.5 flex flex-col items-center gap-1.5">
          <a
            href="/console"
            title={ar ? "واجهة المستخدم" : "Tenant Console"}
            className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:text-foreground"
          >
            <ArrowUpRight className="h-4 w-4 rtl:-scale-x-100" />
          </a>
          <button
            type="button"
            onClick={() => void logout()}
            title={ar ? "تسجيل الخروج" : "Sign out"}
            className="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* Desktop & Large Screen Fluent Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 2xl:w-[276px] shrink-0 flex-col border-e border-border/80 bg-surface-mica">
        <div className="flex h-14 items-center gap-2.5 border-b border-border/80 px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/15 text-primary shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">MyShell Admin</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {ar ? "المشرف العام" : "Control Plane"}
            </p>
          </div>
        </div>

        {renderNav()}

        <div className="border-t border-border/80 p-3 space-y-2">
          <a
            href="/console"
            className="flex items-center justify-between rounded-md border border-border/80 bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground fluent-shadow-sm"
          >
            <span>{ar ? "واجهة المستخدم" : "Tenant Console"}</span>
            <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
          </a>
          <div className="flex items-center justify-between gap-2 px-1 pt-1">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-foreground">
                {user.displayName || user.email.split("@")[0]}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              title={ar ? "تسجيل الخروج" : "Sign out"}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            />
            <motion.aside
              id="admin-mobile-drawer"
              initial={{ x: ar ? 260 : -260 }}
              animate={{ x: 0 }}
              exit={{ x: ar ? 260 : -260 }}
              transition={{ type: "spring", damping: 28, stiffness: 320 }}
              className="fixed inset-y-0 start-0 z-50 flex w-72 flex-col border-e border-border bg-surface-mica lg:hidden"
            >
              <div className="flex h-14 items-center justify-between border-b border-border/80 px-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <span className="text-sm font-semibold">MyShell Admin</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
                  aria-label={ar ? "إغلاق القائمة" : "Close menu"}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {renderNav(() => setMobileOpen(false))}
              <div className="border-t border-border/80 p-3 space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (stream.connectionState === "reconnecting") {
                        stream.reconnectNow();
                      } else {
                        stream.setPaused(!stream.paused);
                      }
                    }}
                    className={cn(
                      "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap",
                      stream.connectionState === "connected"
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : stream.connectionState === "reconnecting" ||
                            stream.connectionState === "connecting"
                          ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-border bg-card text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full shrink-0",
                        stream.connectionState === "connected"
                          ? "bg-emerald-500"
                          : stream.connectionState === "reconnecting" ||
                              stream.connectionState === "connecting"
                            ? "bg-amber-500 animate-pulse"
                            : "bg-muted-foreground",
                      )}
                    />
                    <span className="truncate">
                      {stream.connectionState === "connected"
                        ? ar
                          ? "بث مباشر"
                          : "Live SSE"
                        : stream.connectionState === "reconnecting"
                          ? ar
                            ? "إعادة اتصال"
                            : "Reconnecting"
                          : stream.connectionState === "connecting"
                            ? ar
                              ? "يتصل..."
                              : "Connecting"
                            : ar
                              ? "متوقف"
                              : "Paused"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={triggerRefresh}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                    <span>{ar ? "تحديث" : "Refresh"}</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={toggleLocale}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap"
                  >
                    <Globe className="h-3.5 w-3.5 shrink-0" />
                    <span>{ar ? "English" : "العربية"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent whitespace-nowrap"
                  >
                    <Sun className="h-3.5 w-3.5 dark:hidden shrink-0" />
                    <Moon className="hidden h-3.5 w-3.5 dark:block shrink-0" />
                    <span>{ar ? "المظهر" : "Theme"}</span>
                  </button>
                </div>
                <a
                  href="/console"
                  className="flex min-h-[44px] items-center justify-between rounded-md border border-border bg-card px-2.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>{ar ? "واجهة المستخدم" : "Tenant Console"}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
                </a>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{ar ? "تسجيل الخروج" : "Sign out"}</span>
                </button>
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="hidden md:flex sticky top-0 z-30 h-14 items-center justify-between gap-2 border-b border-border/80 fluent-mica px-4 md:px-6 lg:px-8 2xl:px-10">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-card text-foreground lg:hidden"
              aria-label={ar ? "فتح القائمة" : "Open menu"}
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate text-xs font-medium text-muted-foreground">
                {ar ? "لوحة التحكم المركزية · MyShell" : "MyShell Control Plane"}
              </span>
              {stream.status ? (
                <span
                  className={cn(
                    "hidden md:inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium",
                    stream.status.health === "operational"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : stream.status.health === "degraded"
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      stream.status.health === "operational"
                        ? "bg-emerald-500"
                        : stream.status.health === "degraded"
                          ? "bg-amber-500"
                          : "bg-rose-500",
                    )}
                  />
                  <span>
                    {stream.status.health === "operational"
                      ? ar
                        ? "تشغيل مستقر"
                        : "Operational"
                      : stream.status.health === "degraded"
                        ? ar
                          ? "تراجع جزئي"
                          : "Degraded"
                        : ar
                          ? "حالة حرجة"
                          : "Critical"}
                  </span>
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (stream.connectionState === "reconnecting") {
                  stream.reconnectNow();
                } else {
                  stream.setPaused(!stream.paused);
                }
              }}
              title={
                stream.connectionState === "reconnecting"
                  ? ar
                    ? "إعادة الاتصال الآن"
                    : "Reconnect now"
                  : stream.paused
                    ? ar
                      ? "استئناف البث المباشر"
                      : "Resume live stream"
                    : ar
                      ? "إيقاف البث مؤقتاً"
                      : "Pause live stream"
              }
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap",
                stream.connectionState === "connected"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                  : stream.connectionState === "reconnecting" ||
                      stream.connectionState === "connecting"
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  stream.connectionState === "connected"
                    ? "bg-emerald-500"
                    : stream.connectionState === "reconnecting" ||
                        stream.connectionState === "connecting"
                      ? "bg-amber-500 animate-pulse"
                      : "bg-muted-foreground",
                )}
              />
              <span className="hidden sm:inline tabular-nums">
                {stream.connectionState === "connected"
                  ? ar
                    ? "بث مباشر"
                    : "Live SSE"
                  : stream.connectionState === "reconnecting"
                    ? ar
                      ? `إعادة #${stream.attempt}${stream.nextRetryMs ? ` (${Math.ceil(stream.nextRetryMs / 1000)}ث)` : ""}`
                      : `Retry #${stream.attempt}${stream.nextRetryMs ? ` (${Math.ceil(stream.nextRetryMs / 1000)}s)` : ""}`
                    : stream.connectionState === "connecting"
                      ? ar
                        ? "جارٍ الاتصال..."
                        : "Connecting..."
                      : ar
                        ? "متوقف"
                        : "Paused"}
              </span>
              {stream.paused ? (
                <Play className="h-3 w-3 opacity-80" />
              ) : stream.connectionState === "connected" ? (
                <Pause className="h-3 w-3 opacity-80" />
              ) : null}
            </button>
            <button
              type="button"
              onClick={triggerRefresh}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{ar ? "تحديث" : "Refresh"}</span>
            </button>
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{ar ? "EN" : "عربي"}</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors hover:bg-accent"
              aria-label="Toggle theme"
            >
              <Sun className="h-3.5 w-3.5 dark:hidden" />
              <Moon className="hidden h-3.5 w-3.5 dark:block" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] 2xl:max-w-[1520px] flex-1 px-4 pt-5 pb-24 md:px-6 md:py-6 lg:px-8 2xl:px-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Navigation Bar (< md only) — header hidden on mobile */}
      <nav
        aria-label={ar ? "تنقل الإدارة للجوال" : "Mobile admin navigation"}
        className="fixed bottom-0 inset-x-0 z-40 min-h-16 h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] border-t fluent-mica md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {MOBILE_BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            const active = !mobileOpen && isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-full min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors",
                  active
                    ? "text-primary font-semibold before:absolute before:top-0 before:h-[2.5px] before:w-7 before:rounded-b-full before:bg-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap">
                  {ar ? item.labelAr : item.labelEn}
                </span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-expanded={mobileOpen}
            aria-controls="admin-mobile-drawer"
            aria-label={ar ? "القائمة" : "Menu"}
            className={cn(
              "relative flex h-full min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors",
              mobileOpen || !MOBILE_BOTTOM_NAV.some((item) => isActive(item.href))
                ? "text-primary font-semibold before:absolute before:top-0 before:h-[2.5px] before:w-7 before:rounded-b-full before:bg-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="relative flex items-center justify-center">
              <Menu className="h-5 w-5 shrink-0" aria-hidden="true" />
              {stream.unreadAuditCount > 0 ? (
                <span className="absolute -top-0.5 -end-1 h-2 w-2 rounded-full bg-amber-500" />
              ) : null}
            </span>
            <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap">
              {ar ? "القائمة" : "Menu"}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
