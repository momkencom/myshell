"use client";

import * as React from "react";
import type { DeviceRecord, PlatformOverviewResponse } from "@myshell/contracts";
import {
  AppWindow,
  ArrowRight,
  Blocks,
  FileCheck2,
  Globe,
  KeyRound,
  Laptop,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Pause,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
  Terminal,
  Wifi,
  Users,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import Image from "next/image";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useAuth, useLocale } from "@/components/providers";
import { authFetch } from "@/components/providers";
import { AuditSection } from "./audit-section";
import { DeviceInspectorSheet } from "./device-inspector-sheet";
import { DevicesSection } from "./devices-section";
import { McpSection } from "./mcp-section";
import { OverviewSection } from "./overview-section";
import { PairingDialog } from "./pairing-dialog";
import { PasswordChangeDialog } from "./password-change-dialog";
import { AdminUsersSection } from "./admin-users-section";

type NavTab = "overview" | "devices" | "audit" | "mcp" | "users";

export function MyShellDashboard() {
  const { t, locale, toggleLocale } = useLocale();
  const { user, authLoading, signingIn, signIn, register, signOutUser } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  const pathname = usePathname();
  const router = useRouter();
  const activeTab: NavTab = pathname === "/devices" ? "devices" : pathname === "/audit" ? "audit" : pathname === "/mcp" ? "mcp" : pathname === "/accounts" ? "users" : "overview";
  const setActiveTab = React.useCallback((tab: NavTab) => {
    const routes: Record<NavTab, string> = { overview: "/", devices: "/devices", audit: "/audit", mcp: "/mcp", users: "/accounts" };
    router.push(routes[tab]);
  }, [router]);
  const [overview, setOverview] = React.useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoSync, setAutoSync] = React.useState(true);
  const [error, setError] = React.useState(false);

  const [selectedDeviceId, setSelectedDeviceId] = React.useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = React.useState(false);
  const [pairingOpen, setPairingOpen] = React.useState(false);
  const [avatarFailed, setAvatarFailed] = React.useState(false);
  const [authEmail, setAuthEmail] = React.useState("");
  const [authPassword, setAuthPassword] = React.useState("");
  const [authDisplayName, setAuthDisplayName] = React.useState("");
  const [authMode, setAuthMode] = React.useState<"login" | "register">("login");
  const [needsSetup, setNeedsSetup] = React.useState(false);
  const [demoAccounts, setDemoAccounts] = React.useState<Array<{
    email: string;
    displayName: string;
    role: "admin" | "member";
    password: string;
  }>>([]);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const fetchOverview = React.useCallback(async (opts?: { silent?: boolean }) => {
    if (!user) {
      setOverview(null);
      setLoading(false);
      return;
    }
    const silent = Boolean(opts?.silent);
    if (!silent) setRefreshing(true);
    try {
      if (!silent) setError(false);
      const res = await authFetch("/v1/overview", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as PlatformOverviewResponse;
      setOverview(data);
      setError(false);
    } catch {
      if (!silent) setError(true);
    } finally {
      setLoading(false);
      if (!silent) setRefreshing(false);
    }
  }, [user]);

  React.useEffect(() => {
    if (!authLoading) {
      void fetchOverview();
    }
  }, [authLoading, fetchOverview]);

  React.useEffect(() => {
    if (authLoading || !user || !autoSync) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchOverview({ silent: true });
      }
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [authLoading, user, autoSync, fetchOverview]);

  React.useEffect(() => {
    if (authLoading || user) return;
    let active = true;
    void Promise.all([
      authFetch("/v1/auth/demo-accounts", { cache: "no-store" }).then((r) => r.json() as Promise<{ enabled?: boolean; accounts?: Array<{ email: string; displayName: string; role: "admin" | "member"; password: string }> }>),
      authFetch("/v1/auth/setup/status", { cache: "no-store" }).then((r) => r.json() as Promise<{ needsSetup?: boolean }>),
    ]).then(([demoData, setupData]) => {
      if (!active) return;
      setDemoAccounts(demoData.enabled && Array.isArray(demoData.accounts) ? demoData.accounts : []);
      setNeedsSetup(Boolean(setupData.needsSetup));
    }).catch(() => {});
    return () => { active = false; };
  }, [authLoading, user]);

  const handleSignIn = async () => {
    try {
      if (authMode === "register") await register(authEmail, authPassword, authDisplayName);
      else await signIn(authEmail, authPassword);
    } catch {
      toast.error(t.auth.signInError);
    }
  };

  const handleDemoSignIn = async (account: { email: string; password: string }) => {
    setAuthMode("login");
    setAuthEmail(account.email);
    setAuthPassword(account.password);
    try {
      await signIn(account.email, account.password);
    } catch {
      toast.error(t.auth.signInError);
    }
  };

  const selectedDevice = React.useMemo<DeviceRecord | null>(() => {
    if (!overview || !selectedDeviceId) return null;
    return overview.devices.find((d) => d.id === selectedDeviceId) ?? null;
  }, [overview, selectedDeviceId]);

  const handleSelectDevice = (device: DeviceRecord) => {
    setSelectedDeviceId(device.id);
    setInspectorOpen(true);
  };

  const navItems: { id: NavTab; label: string; mobileLabel: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: t.nav.overview, mobileLabel: t.navMobile.overview, icon: LayoutDashboard },
    { id: "devices", label: t.nav.devices, mobileLabel: t.navMobile.devices, icon: Laptop },
    { id: "audit", label: t.nav.audit, mobileLabel: t.navMobile.audit, icon: FileCheck2 },
    { id: "mcp", label: t.nav.mcp, mobileLabel: t.navMobile.mcp, icon: Blocks },
    ...(user?.isAdmin
      ? [{ id: "users" as const, label: locale === "ar" ? "الحسابات" : "Accounts", mobileLabel: t.navMobile.users, icon: Users }]
      : []),
  ];

  const isDark = mounted && resolvedTheme === "dark";

  const sectionMeta: Record<NavTab, { title: string; desc: string }> = {
    overview: { title: t.nav.overview, desc: t.subtitle },
    devices: { title: t.sections.fleetTitle, desc: t.sections.fleetDesc },
    audit: { title: t.sections.auditTitle, desc: t.sections.auditDesc },
    mcp: { title: t.sections.mcpTitle, desc: t.sections.mcpDesc },
    users: {
      title: locale === "ar" ? "إدارة الحسابات" : "Account management",
      desc: locale === "ar" ? "إدارة أعضاء مساحة العمل وصلاحيات المسؤولين." : "Manage workspace members and administrator access.",
    },
  };
  const activeSectionMeta = sectionMeta[activeTab];

  React.useEffect(() => {
    if (!authLoading && activeTab === "users" && !user?.isAdmin) router.replace("/");
  }, [activeTab, authLoading, router, user?.isAdmin]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-3">
          <div className="h-10 rounded-xl border bg-muted/40 animate-pulse" />
          <div className="h-36 rounded-xl border bg-muted/40 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) {
    const features = [
      {
        icon: Wifi,
        title: t.auth.featureTunnelTitle,
        desc: t.auth.featureTunnelDesc,
      },
      {
        icon: Lock,
        title: t.auth.featurePolicyTitle,
        desc: t.auth.featurePolicyDesc,
      },
      {
        icon: AppWindow,
        title: t.auth.featureBrowserTitle,
        desc: t.auth.featureBrowserDesc,
      },
      {
        icon: KeyRound,
        title: t.auth.featureOauthTitle,
        desc: t.auth.featureOauthDesc,
      },
    ];

    return (
      <div className="min-h-screen overflow-x-hidden bg-background text-foreground flex flex-col">
        <header className="flex h-14 items-center justify-between border-b bg-card/60 px-4 lg:px-10">
          <div className="flex items-center gap-2.5">
            <Shield className="size-5 text-primary" aria-hidden="true" />
            <span className="text-base font-bold tracking-tight whitespace-nowrap">{t.brand}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              className="min-h-[40px] gap-1.5 whitespace-nowrap"
            >
              <Globe className="size-3.5" aria-hidden="true" />
              <span>{t.actions.switchLanguage}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
              className="size-10 shrink-0"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-10 lg:px-10 lg:py-16 flex items-center">
          <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                  <span>{t.subtitle}</span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight [text-wrap:balance] leading-[1.15]">
                  {t.auth.signInTitle}
                </h1>
                <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-xl">
                  {t.auth.signInDesc}
                </p>
              </div>

              <form
                className="max-w-md space-y-3 rounded-xl border bg-card p-4"
                onSubmit={(event) => { event.preventDefault(); void handleSignIn(); }}
              >
                {authMode === "register" && (
                  <input value={authDisplayName} onChange={(event) => setAuthDisplayName(event.target.value)} placeholder={t.auth.displayNamePlaceholder} maxLength={100} className="h-11 w-full rounded-md border bg-background px-3 text-sm" />
                )}
                <input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder={t.auth.emailPlaceholder} className="h-11 w-full rounded-md border bg-background px-3 text-sm" />
                <input type="password" autoComplete={authMode === "register" ? "new-password" : "current-password"} required minLength={authMode === "register" ? 12 : 1} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={authMode === "register" ? t.auth.newPasswordPlaceholder : t.auth.passwordPlaceholder} className="h-11 w-full rounded-md border bg-background px-3 text-sm" />
                <Button type="submit" size="lg" disabled={signingIn} className="min-h-[48px] w-full px-6 text-sm font-semibold">
                  <LogIn className="size-4" aria-hidden="true" />
                  <span>{signingIn ? t.auth.signingIn : authMode === "register" ? t.auth.createAccount : t.auth.signInButton}</span>
                </Button>
                {needsSetup && (
                  <a href="/setup" className="block w-full text-center text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline">{t.auth.setupPrompt}</a>
                )}
                <button type="button" className="w-full text-sm text-primary underline-offset-4 hover:underline" onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}>
                  {authMode === "login" ? t.auth.switchToRegister : t.auth.switchToLogin}
                </button>
              </form>

              {demoAccounts.length > 0 && (
                <div className="max-w-md rounded-xl border bg-card p-4 space-y-3" data-testid="demo-accounts-card">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">{t.auth.demoTitle}</div>
                    <p className="text-xs text-muted-foreground">{t.auth.demoDesc}</p>
                  </div>
                  <div className="space-y-2">
                    {demoAccounts.map((account) => (
                      <div
                        key={account.email}
                        className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5"
                      >
                        <div className="min-w-0 space-y-0.5" dir="ltr">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold truncate">{account.displayName}</span>
                            <span className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                              {account.role === "admin" ? t.auth.demoRoleAdmin : t.auth.demoRoleMember}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground truncate">{account.email}</div>
                          <div className="font-mono text-[11px] text-muted-foreground/80 truncate">{account.password}</div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={signingIn}
                          onClick={() => void handleDemoSignIn(account)}
                          className="shrink-0 min-h-[36px]"
                        >
                          {t.auth.demoSignIn}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {features.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <div
                      key={feat.title}
                      className="rounded-lg border bg-card p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Icon className="size-4 text-primary shrink-0" aria-hidden="true" />
                        <span>{feat.title}</span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">{feat.desc}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-xl border bg-card p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between border-b pb-3.5">
                  <div className="text-sm font-semibold">{t.auth.architectureHeading}</div>
                  <span className="font-mono text-xs text-muted-foreground">MCP · OAuth 2.1</span>
                </div>

                <div className="space-y-3" dir="ltr">
                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Blocks className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div>
                        <div className="text-xs font-semibold">AI Clients (ChatGPT / Claude / Cursor)</div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          PKCE + /.well-known/oauth-protected-resource
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Shield className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div>
                        <div className="text-xs font-semibold">MyShell Streamable HTTP Gateway (/mcp)</div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          19 MCP tools · SHA-256 token &amp; scope validation
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div>
                        <div className="text-xs font-semibold">Device Agent (/ws/agent) &amp; Playwright</div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          Local fail-closed policy · Read-only default · Chromium SSRF guard
                        </div>
                      </div>
                    </div>
                    <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground flex flex-col lg:flex-row">
      {/* Desktop Sidebar (256px logical-start) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-e bg-card">
        <div className="flex h-14 items-center gap-2.5 px-5 border-b">
          <Shield className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <span className="text-base font-bold tracking-tight whitespace-nowrap shrink-0">
            {t.brand}
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badgeCount =
              item.id === "audit" && overview && overview.pendingApprovals > 0
                ? overview.pendingApprovals
                : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors min-h-[42px] whitespace-nowrap ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {badgeCount > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums px-1.5 py-0.5 rounded ${
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 space-y-3 border-t">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              className="flex-1 min-h-[40px] justify-center gap-1.5 whitespace-nowrap"
            >
              <Globe className="size-3.5" aria-hidden="true" />
              <span>{t.actions.switchLanguage}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
              className="size-10 shrink-0"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-2 px-1 py-1">
            <div className="flex items-center gap-3 min-w-0">
              {!avatarFailed ? (
                <Image
                  src="/images/avatar_owner.jpg"
                  alt={user.displayName ?? t.owner.name}
                  width={36}
                  height={36}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="size-9 rounded-full object-cover border shrink-0"
                />
              ) : (
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-muted text-xs font-semibold">
                  {locale === "ar" ? "دب" : "DA"}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">
                  {user.displayName ?? t.owner.name}
                </div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {user.email ?? t.owner.role}
                </div>
              </div>
            </div>
            <PasswordChangeDialog />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void signOutUser()}
              aria-label={t.auth.signOut}
              className="size-9 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Top App Bar (56px sticky, overflow-safe at 360px+) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-1.5 border-b bg-background/95 px-2.5 sm:px-4 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-1.5 min-w-0">
            <Shield className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-sm font-bold truncate whitespace-nowrap">{t.brand}</span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setAutoSync((prev) => !prev)}
              aria-label={t.autoSync.toggleSyncAria}
              aria-pressed={autoSync}
              className={`min-h-[40px] min-w-[36px] flex items-center justify-center shrink-0 ${
                autoSync ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
              }`}
            >
              {autoSync ? <Radio className="size-4" /> : <Pause className="size-4" />}
            </button>
            <button
              type="button"
              onClick={toggleLocale}
              className="min-h-[40px] px-1.5 flex items-center justify-center text-[11px] font-medium text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
            >
              {locale === "ar" ? "EN" : "ع"}
            </button>
            <button
              type="button"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
              className="min-h-[40px] min-w-[36px] flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
            <PasswordChangeDialog />
            <button
              type="button"
              onClick={() => void signOutUser()}
              aria-label={t.auth.signOut}
              className="min-h-[40px] min-w-[36px] flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0"
            >
              <LogOut className="size-4" />
            </button>
            <Button
              type="button"
              size="sm"
              onClick={() => setPairingOpen(true)}
              className="min-h-[38px] px-2.5 text-xs whitespace-nowrap shrink-0"
            >
              <Plus className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t.actions.pairDevice}</span>
            </Button>
          </div>
        </header>

        {/* Desktop Top Header */}
        <header className="hidden lg:flex h-14 items-center justify-between gap-8 border-b bg-card/60 px-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground min-w-0">
            <span className="font-medium text-foreground whitespace-nowrap">{t.brand}</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">{activeSectionMeta.title}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={autoSync}
              onClick={() => setAutoSync((prev) => !prev)}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              {autoSync ? (
                <Radio className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Pause className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              <span>{autoSync ? t.autoSync.liveSyncOn : t.autoSync.liveSyncPaused}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void fetchOverview()}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{t.actions.refresh}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setPairingOpen(true)}
              className="min-h-[38px] whitespace-nowrap shrink-0"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>{t.actions.pairDevice}</span>
            </Button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 pt-5 pb-24 lg:px-8 lg:py-7 max-w-7xl w-full mx-auto space-y-6">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight [text-wrap:balance]">
              {activeSectionMeta.title}
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
              {activeSectionMeta.desc}
            </p>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-xl border bg-muted/40 animate-pulse"
                />
              ))}
            </div>
          ) : error || !overview ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card p-10 text-center">
              <p className="text-sm text-muted-foreground">{t.empty.error}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void fetchOverview()}
                className="min-h-[44px]"
              >
                {t.actions.retry}
              </Button>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {activeTab === "overview" && (
                  <OverviewSection
                    overview={overview}
                    onSelectDevice={handleSelectDevice}
                    onNavigate={setActiveTab}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "devices" && (
                  <DevicesSection
                    devices={overview.devices}
                    onSelectDevice={handleSelectDevice}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "audit" && (
                  <AuditSection
                    events={overview.recentAuditEvents}
                    approvals={overview.approvalRequests}
                    jobs={overview.jobs}
                    devices={overview.devices}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "mcp" && (
                  <McpSection
                    toolGroups={overview.mcpToolGroups}
                    tokens={overview.mcpTokens}
                    devices={overview.devices}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "users" && user.isAdmin && <AdminUsersSection />}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Tab Bar (64px) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 h-16 border-t bg-background/95 backdrop-blur-md lg:hidden"
      >
        <div className={`grid h-full ${user.isAdmin ? "grid-cols-5" : "grid-cols-4"} items-center`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badgeCount =
              item.id === "audit" && overview && overview.pendingApprovals > 0
                ? overview.pendingApprovals
                : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full min-h-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active ? "text-primary font-semibold" : "text-muted-foreground"
                }`}
              >
                <span className="relative">
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1 -end-2.5 flex min-w-4 h-4 items-center justify-center rounded-full bg-amber-600 px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                      {badgeCount}
                    </span>
                  )}
                </span>
                <span className="text-[11px] leading-tight whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals & Sheets */}
      <DeviceInspectorSheet
        device={selectedDevice}
        open={inspectorOpen}
        onOpenChange={setInspectorOpen}
        onUpdated={fetchOverview}
      />
      <PairingDialog
        open={pairingOpen}
        onOpenChange={setPairingOpen}
        onUpdated={fetchOverview}
      />
    </div>
  );
}
