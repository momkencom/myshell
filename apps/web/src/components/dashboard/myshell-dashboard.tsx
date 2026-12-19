"use client";

import * as React from "react";
import type { DeviceRecord, PlatformOverviewResponse } from "@myshell/contracts";
import {
  Activity,
  AppWindow,
  ArrowRight,
  Blocks,
  Boxes,
  Cpu,
  FileCheck2,
  FileText,
  Fingerprint,
  Globe,
  KeyRound,
  Laptop,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Network,
  Store,
  Pause,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Terminal,
  Users,
  Wifi,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import Image from "next/image";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { AccountSecurityPanel } from "./account-security-panel";
import { AdminUsersSection } from "./admin-users-section";
import { AuditSection } from "./audit-section";
import { DeviceDetailSection } from "./device-detail-section";
import {
  type DeviceSubPage,
  getDeviceSubPageMeta,
  isDeviceSubPage,
} from "./device-subpage-nav";
import { DeviceInspectorSheet } from "./device-inspector-sheet";
import { DockerSection } from "./docker-section";
import { EnvSection } from "./env-section";
import { FilesSection } from "./files-section";
import { McpSection } from "./mcp-section";
import { NginxSection } from "./nginx-section";
import { OverviewSection } from "./overview-section";
import { PairingDialog } from "./pairing-dialog";
import { PasswordChangeDialog } from "./password-change-dialog";
import { ProcessesSection } from "./processes-section";
import { ServicesHubSection } from "./services-hub-section";
import { AppsMarketplaceSection } from "./apps-marketplace-section";
import { SystemctlSection } from "./systemctl-section";
import { VaultSection } from "./vault-section";
import { DevicesOverviewSection } from "./devices-overview-section";
import { TelemetrySection } from "./telemetry-section";
import { CommandPalette } from "./command-palette";
export type NavTab =
  | "overview"
  | "devices"
  | "files"
  | "telemetry"
  | "deviceDetail"
  | "services"
  | "apps"
  | "docker"
  | "processes"
  | "nginx"
  | "systemctl"
  | "vault"
  | "env"
  | "audit"
  | "mcp"
  | "users";

const TAB_ROUTES: Record<Exclude<NavTab, "deviceDetail">, string> = {
  overview: "/console",
  devices: "/devices",
  files: "/files",
  telemetry: "/telemetry",
  services: "/services",
  apps: "/apps",
  docker: "/docker",
  processes: "/processes",
  nginx: "/nginx",
  systemctl: "/systemctl",
  vault: "/vault",
  env: "/env",
  audit: "/audit",
  mcp: "/mcp",
  users: "/accounts",
};

function resolveTabFromPath(pathname: string): {
  tab: NavTab;
  deviceDetailId?: string;
  deviceSubPage?: DeviceSubPage;
} {
  if (pathname.startsWith("/devices/")) {
    const segments = pathname.slice("/devices/".length).split("/").filter(Boolean);
    const id = segments[0] ? decodeURIComponent(segments[0]) : "";
    const subSegment = segments[1] ? decodeURIComponent(segments[1]) : undefined;
    if (id) {
      return {
        tab: "deviceDetail",
        deviceDetailId: id,
        deviceSubPage: isDeviceSubPage(subSegment) ? subSegment : "overview",
      };
    }
  }
  if (pathname === "/devices") return { tab: "devices" };
  if (pathname === "/files") return { tab: "files" };
  if (pathname === "/telemetry") return { tab: "telemetry" };
  if (pathname === "/services") return { tab: "services" };
  if (pathname === "/apps") return { tab: "apps" };
  if (pathname === "/docker") return { tab: "docker" };
  if (pathname === "/processes") return { tab: "processes" };
  if (pathname === "/nginx") return { tab: "nginx" };
  if (pathname === "/systemctl") return { tab: "systemctl" };
  if (pathname === "/vault") return { tab: "vault" };
  if (pathname === "/env") return { tab: "env" };
  if (pathname === "/audit") return { tab: "audit" };
  if (pathname === "/mcp") return { tab: "mcp" };
  if (pathname === "/accounts") return { tab: "users" };
  return { tab: "overview" };
}

export function MyShellDashboard() {
  const { t, locale, dir, toggleLocale } = useLocale();
  const { user, authLoading, signingIn, signIn, register, signOutUser, refreshUser } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  const pathname = usePathname();
  const router = useRouter();
  const { tab: activeTab, deviceDetailId, deviceSubPage = "overview" } = React.useMemo(
    () => resolveTabFromPath(pathname),
    [pathname],
  );
  const [queryDeviceId, setQueryDeviceId] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      const id = new URLSearchParams(window.location.search).get("deviceId") || undefined;
      setQueryDeviceId(id);
    }
  }, [pathname]);

  const navigateTab = React.useCallback(
    (tab: Exclude<NavTab, "deviceDetail">) => {
      router.push(TAB_ROUTES[tab]);
    },
    [router],
  );

  const [overview, setOverview] = React.useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoSync, setAutoSync] = React.useState(true);
  const [error, setError] = React.useState(false);

  const [selectedDeviceId, setSelectedDeviceId] = React.useState<string | null>(null);
  const [selectedDeviceRecord, setSelectedDeviceRecord] = React.useState<DeviceRecord | null>(null);
  const deviceDetailRequest = React.useRef(0);
  const [inspectorOpen, setInspectorOpen] = React.useState(false);
  const [pairingOpen, setPairingOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [avatarFailed, setAvatarFailed] = React.useState(false);
  const [authEmail, setAuthEmail] = React.useState("");
  const [authPassword, setAuthPassword] = React.useState("");
  const [authDisplayName, setAuthDisplayName] = React.useState("");
  const [authMode, setAuthMode] = React.useState<"login" | "register">("login");
  const [needsSetup, setNeedsSetup] = React.useState(false);
  const [demoAccounts, setDemoAccounts] = React.useState<
    Array<{
      email: string;
      displayName: string;
      role: "admin" | "member";
      password: string;
    }>
  >([]);
  const [socialProviders, setSocialProviders] = React.useState<
    Array<{
      id: "github" | "google";
      name: string;
      configured: boolean;
      redirectUri: string;
      clientIdEnvVar: string;
      clientSecretEnvVar: string;
    }>
  >([]);
  const [socialBusy, setSocialBusy] = React.useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const socialPopupRef = React.useRef<Window | null>(null);
  const socialPollRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const fetchOverview = React.useCallback(
    async (opts?: { silent?: boolean }) => {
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
        if (!silent) setError(true);      } finally {
        setLoading(false);
        if (!silent) setRefreshing(false);
      }
    },
    [user],
  );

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
      authFetch("/v1/auth/demo-accounts", { cache: "no-store" }).then(
        (r) =>
          r.json() as Promise<{
            enabled?: boolean;
            accounts?: Array<{
              email: string;
              displayName: string;
              role: "admin" | "member";
              password: string;
            }>;
          }>,
      ),
      authFetch("/v1/auth/setup/status", { cache: "no-store" }).then(
        (r) => r.json() as Promise<{ needsSetup?: boolean }>,
      ),
      authFetch("/v1/auth/social/providers", { cache: "no-store" }).then(
        (r) =>
          r.json() as Promise<{
            providers?: Array<{
              id: "github" | "google";
              name: string;
              configured: boolean;
              redirectUri: string;
              clientIdEnvVar: string;
              clientSecretEnvVar: string;
            }>;
          }>,
      ),
    ])
      .then(([demoData, setupData, socialData]) => {
        if (!active) return;
        setDemoAccounts(demoData.enabled && Array.isArray(demoData.accounts) ? demoData.accounts : []);
        setNeedsSetup(Boolean(setupData.needsSetup));
        setSocialProviders(Array.isArray(socialData.providers) ? socialData.providers : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authLoading, user]);

  React.useEffect(() => {
    const stopPoll = () => {
      if (socialPollRef.current !== null) {
        window.clearInterval(socialPollRef.current);
        socialPollRef.current = null;
      }
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!socialPopupRef.current || event.source !== socialPopupRef.current) return;
      const data = event.data as { type?: string; error?: string } | undefined;
      if (data?.type === "MYSHELL_SOCIAL_AUTH_SUCCESS") {
        stopPoll();
        socialPopupRef.current = null;
        setSocialBusy(null);
        void refreshUser();
      } else if (data?.type === "MYSHELL_SOCIAL_AUTH_ERROR") {
        stopPoll();
        socialPopupRef.current = null;
        setSocialBusy(null);
        toast.error(data.error || t.auth.signInError);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      stopPoll();
    };
  }, [refreshUser, t.auth.signInError]);

  const handleSocialSignIn = async (providerId: "github" | "google") => {
    const provider = socialProviders.find((p) => p.id === providerId);
    if (provider && !provider.configured) {
      toast.error(
        locale === "ar"
          ? `أضف ${provider.clientIdEnvVar} و ${provider.clientSecretEnvVar} في الإعدادات لتفعيل الدخول عبر ${provider.name}.`
          : `Set ${provider.clientIdEnvVar} and ${provider.clientSecretEnvVar} in Settings > Secrets to enable ${provider.name} sign-in.`,
      );
      return;
    }
    setSocialBusy(providerId);
    try {
      const res = await authFetch(`/v1/auth/social/${encodeURIComponent(providerId)}/url`, {
        cache: "no-store",
      });
      const data = (await res.json()) as { url?: string; error?: string; clientIdEnvVar?: string };
      if (!res.ok || !data.url) {
        setSocialBusy(null);
        toast.error(
          data.error === "social-provider-not-configured"
            ? `${providerId} OAuth is not configured (${data.clientIdEnvVar ?? ""}).`
            : data.error || t.auth.signInError,
        );
        return;
      }
      const popup = window.open(data.url, "myshell_social_oauth", "width=600,height=700");
      if (!popup) {
        setSocialBusy(null);
        toast.error(
          locale === "ar"
            ? "يرجى السماح بالنوافذ المنبثقة لإتمام تسجيل الدخول."
            : "Please allow popups for this site to sign in.",
        );
        return;
      }
      socialPopupRef.current = popup;
      if (socialPollRef.current !== null) window.clearInterval(socialPollRef.current);
      socialPollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        if (socialPollRef.current !== null) {
          window.clearInterval(socialPollRef.current);
          socialPollRef.current = null;
        }
        socialPopupRef.current = null;
        setSocialBusy(null);
        void refreshUser();
      }, 500);
    } catch {
      setSocialBusy(null);
      toast.error(t.auth.signInError);
    }
  };

  const handleSignIn = async () => {
    try {
      if (authMode === "register") await register(authEmail, authPassword, authDisplayName);
      else await signIn(authEmail, authPassword);
    } catch {
      toast.error(t.auth.signInError);
    }
  };

  const handlePasskeySignIn = async () => {
    if (
      typeof window === "undefined" ||
      typeof window.PublicKeyCredential === "undefined" ||
      !navigator.credentials?.get
    ) {
      toast.error(
        locale === "ar"
          ? "متصفحك لا يدعم تسجيل الدخول بمفتاح المرور."
          : "This browser does not support passkey sign-in.",
      );
      return;
    }
    const b64urlToBuf = (b64url: string): ArrayBuffer => {
      const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
      const raw = window.atob((b64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes.buffer;
    };
    const bufToB64url = (buffer: ArrayBuffer): string => {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
      return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };

    setPasskeyBusy(true);
    try {
      const optRes = await authFetch("/v1/auth/passkeys/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(authEmail.trim() ? { email: authEmail.trim() } : {}),
      });
      if (!optRes.ok) {
        toast.error(locale === "ar" ? "تعذر بدء التحقق بمفتاح المرور." : "Could not start passkey sign-in.");
        return;
      }
      const { challengeId, publicKey } = (await optRes.json()) as {
        challengeId: string;
        publicKey: {
          challenge: string;
          rpId?: string;
          timeout?: number;
          userVerification?: UserVerificationRequirement;
          allowCredentials?: Array<{ id: string; type: "public-key"; transports?: AuthenticatorTransport[] }>;
        };
      };
      const credential = (await navigator.credentials.get({
        publicKey: {
          challenge: b64urlToBuf(publicKey.challenge),
          ...(publicKey.rpId ? { rpId: publicKey.rpId } : {}),
          ...(publicKey.timeout ? { timeout: publicKey.timeout } : {}),
          ...(publicKey.userVerification ? { userVerification: publicKey.userVerification } : {}),
          ...(publicKey.allowCredentials
            ? {
                allowCredentials: publicKey.allowCredentials.map((c) => ({
                  type: "public-key" as const,
                  id: b64urlToBuf(c.id),
                  ...(c.transports ? { transports: c.transports } : {}),
                })),
              }
            : {}),
        },
      })) as PublicKeyCredential | null;

      if (!credential) {
        toast.error(locale === "ar" ? "تم إلغاء تسجيل الدخول بمفتاح المرور." : "Passkey sign-in canceled.");
        return;
      }
      const response = credential.response as AuthenticatorAssertionResponse;
      const verifyRes = await authFetch("/v1/auth/passkeys/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId,
          credential: {
            id: credential.id,
            rawId: bufToB64url(credential.rawId),
            response: {
              clientDataJSON: bufToB64url(response.clientDataJSON),
              authenticatorData: bufToB64url(response.authenticatorData),
              signature: bufToB64url(response.signature),
              userHandle: response.userHandle ? bufToB64url(response.userHandle) : null,
            },
          },
        }),
      });
      if (!verifyRes.ok) {
        toast.error(locale === "ar" ? "مفتاح المرور غير صالح أو غير مسجل." : "Passkey verification failed.");
        return;
      }
      await refreshUser();
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        toast.error(locale === "ar" ? "تم إلغاء طلب مفتاح المرور." : "Passkey prompt canceled.");
      } else {
        toast.error(locale === "ar" ? "تعذر تسجيل الدخول بمفتاح المرور." : "Unable to sign in with passkey.");
      }
    } finally {
      setPasskeyBusy(false);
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
    if (!selectedDeviceId) return null;
    if (selectedDeviceRecord?.id === selectedDeviceId) return selectedDeviceRecord;
    return overview?.devices.find((d) => d.id === selectedDeviceId) ?? null;
  }, [overview, selectedDeviceId, selectedDeviceRecord]);

  const [detailDeviceRecord, setDetailDeviceRecord] = React.useState<DeviceRecord | null>(null);
  const [detailDeviceLoading, setDetailDeviceLoading] = React.useState(false);

  const fetchDetailDevice = React.useCallback(async (id: string) => {
    const requestId = ++deviceDetailRequest.current;
    setDetailDeviceLoading(true);
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) {
        if (requestId === deviceDetailRequest.current) setDetailDeviceRecord(null);
        return;
      }
      const data = (await response.json()) as { device?: DeviceRecord };
      if (requestId === deviceDetailRequest.current) {
        setDetailDeviceRecord(data.device ?? null);
      }
    } catch {
      // Keep any overview device record visible when refresh fails.
    } finally {
      if (requestId === deviceDetailRequest.current) {
        setDetailDeviceLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    if (!deviceDetailId || !user) {
      setDetailDeviceRecord(null);
      setDetailDeviceLoading(false);
      return;
    }
    void fetchDetailDevice(deviceDetailId);
  }, [deviceDetailId, user, fetchDetailDevice]);

  const detailDevice = React.useMemo<DeviceRecord | null>(() => {
    if (!deviceDetailId) return null;
    if (detailDeviceRecord?.id === deviceDetailId) return detailDeviceRecord;
    return overview?.devices.find((d) => d.id === deviceDetailId) ?? null;
  }, [overview, deviceDetailId, detailDeviceRecord]);

  const refreshDetailAndOverview = React.useCallback(async () => {
    await fetchOverview();
    if (deviceDetailId) {
      await fetchDetailDevice(deviceDetailId);
    }
  }, [fetchOverview, fetchDetailDevice, deviceDetailId]);

  const handleSelectDevice = React.useCallback(
    (device: DeviceRecord) => {
      router.push(`/devices/${encodeURIComponent(device.id)}`);
    },
    [router],
  );

  const handleInspectDevice = async (device: DeviceRecord) => {
    const requestId = ++deviceDetailRequest.current;
    setSelectedDeviceId(device.id);
    setSelectedDeviceRecord(device);
    setInspectorOpen(true);
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to load device details");
      const data = (await response.json()) as { device: DeviceRecord };
      if (requestId === deviceDetailRequest.current && data.device?.id === device.id) {
        setSelectedDeviceRecord(data.device);
      }
    } catch {
      // Keep the authenticated overview record available when a detail refresh fails.
    }
  };

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{ id: Exclude<NavTab, "deviceDetail">; label: string; icon: typeof LayoutDashboard }>;
  }> = [
    {
      groupLabel: t.navGroups.core,
      items: [
        { id: "overview", label: t.nav.overview, icon: LayoutDashboard },
        { id: "devices", label: t.nav.devices, icon: Laptop },
        { id: "telemetry", label: t.nav.telemetry, icon: Activity },
        { id: "files", label: t.nav.files, icon: FileText },
      ],
    },
    {
      groupLabel: t.navGroups.servicesAndRuntimes,
      items: [
        { id: "apps", label: t.nav.apps, icon: Store },
        { id: "services", label: t.nav.services, icon: Network },
        { id: "docker", label: t.nav.docker, icon: Boxes },
        { id: "processes", label: t.nav.processes, icon: Activity },
        { id: "nginx", label: t.nav.nginx, icon: Globe },
        { id: "systemctl", label: t.nav.systemctl, icon: Cpu },
      ],
    },
    {
      groupLabel: t.navGroups.securityAndConfig,
      items: [
        { id: "vault", label: t.nav.vault, icon: Lock },
        { id: "env", label: t.nav.env, icon: SlidersHorizontal },
        { id: "audit", label: t.nav.audit, icon: FileCheck2 },
      ],
    },
    {
      groupLabel: t.navGroups.gateway,
      items: [
        { id: "mcp", label: t.nav.mcp, icon: Blocks },
        {
          id: "users" as const,
          label: user?.isAdmin ? t.nav.users : locale === "ar" ? "الحساب والأمان" : "Account & Security",
          icon: Users,
        },
      ],
    },
  ];

  const mobileBottomNavItems: Array<{
    id: Exclude<NavTab, "deviceDetail">;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: "overview", label: t.navMobile.overview, icon: LayoutDashboard },
    { id: "services", label: t.navMobile.services, icon: Network },
    { id: "devices", label: t.navMobile.devices, icon: Laptop },
    { id: "files", label: locale === "ar" ? "الملفات" : "Files", icon: FileText },
    { id: "vault", label: t.navMobile.vault, icon: Lock },
  ];

  const isDark = mounted && resolvedTheme === "dark";

  const sectionMeta: Record<NavTab, { title: string; desc: string }> = {
    overview: { title: t.nav.overview, desc: t.subtitle },
    devices: { title: t.sections.fleetTitle, desc: t.sections.fleetDesc },
    telemetry: { title: t.sections.telemetryTitle, desc: t.sections.telemetryDesc },
    files: { title: t.sections.filesTitle, desc: t.sections.filesDesc },
    deviceDetail: {
      title: detailDevice ? detailDevice.name : t.sections.deviceDetailTitle,
      desc: getDeviceSubPageMeta(deviceSubPage, locale).desc,
    },
    services: { title: t.sections.servicesTitle, desc: t.sections.servicesDesc },
    apps: { title: t.sections.appsTitle, desc: t.sections.appsDesc },
    docker: { title: t.sections.dockerTitle, desc: t.sections.dockerDesc },
    processes: { title: t.sections.processesTitle, desc: t.sections.processesDesc },
    nginx: { title: t.sections.nginxTitle, desc: t.sections.nginxDesc },
    systemctl: { title: t.sections.systemctlTitle, desc: t.sections.systemctlDesc },
    vault: { title: t.sections.vaultTitle, desc: t.sections.vaultDesc },
    env: { title: t.sections.envTitle, desc: t.sections.envDesc },
    audit: { title: t.sections.auditTitle, desc: t.sections.auditDesc },
    mcp: { title: t.sections.mcpTitle, desc: t.sections.mcpDesc },
    users: user?.isAdmin
      ? { title: t.sections.usersTitle, desc: t.sections.usersDesc }
      : {
          title: locale === "ar" ? "الحساب والأمان" : "Account & Security",
          desc:
            locale === "ar"
              ? "إدارة مفاتيح المرور (Passkeys) والجلسات النشطة لحسابك."
              : "Manage passkeys and active signed-in sessions for your account.",
        },
  };
  const activeSectionMeta = sectionMeta[activeTab];

  const renderSidebarNavContent = (closeDrawer?: () => void) => (
    <div className="flex flex-col flex-1 overflow-y-auto">
      <nav className="flex-1 space-y-4 p-3" aria-label="Main navigation">
        {navGroups.map((group) => (
          <div key={group.groupLabel} className="space-y-1">
            <div className="px-3 pb-0.5 text-[11px] font-medium text-muted-foreground">
              {group.groupLabel}
            </div>
            {group.items.map((item) => {              const Icon = item.icon;
              const active =
                activeTab === item.id || (item.id === "devices" && activeTab === "deviceDetail");
              const badgeCount =
                item.id === "audit" && overview && overview.pendingApprovals > 0
                  ? overview.pendingApprovals
                  : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    navigateTab(item.id);
                    closeDrawer?.();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors min-h-[40px] whitespace-nowrap ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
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
          </div>
        ))}
      </nav>
    </div>
  );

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
      { icon: Wifi, title: t.auth.featureTunnelTitle, desc: t.auth.featureTunnelDesc },
      { icon: Lock, title: t.auth.featurePolicyTitle, desc: t.auth.featurePolicyDesc },
      { icon: AppWindow, title: t.auth.featureBrowserTitle, desc: t.auth.featureBrowserDesc },
      { icon: KeyRound, title: t.auth.featureOauthTitle, desc: t.auth.featureOauthDesc },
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
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSignIn();
                }}
              >
                {authMode === "register" && (
                  <input
                    value={authDisplayName}
                    onChange={(event) => setAuthDisplayName(event.target.value)}
                    placeholder={t.auth.displayNamePlaceholder}
                    maxLength={100}
                    className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                  />
                )}
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={authEmail}
                  onChange={(event) => setAuthEmail(event.target.value)}
                  placeholder={t.auth.emailPlaceholder}
                  className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                />
                <input
                  type="password"
                  autoComplete={authMode === "register" ? "new-password" : "current-password"}
                  required
                  minLength={authMode === "register" ? 12 : 1}
                  value={authPassword}
                  onChange={(event) => setAuthPassword(event.target.value)}
                  placeholder={
                    authMode === "register" ? t.auth.newPasswordPlaceholder : t.auth.passwordPlaceholder
                  }
                  className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                />
                <Button
                  type="submit"
                  size="lg"
                  disabled={signingIn}
                  className="min-h-[48px] w-full px-6 text-sm font-semibold"
                >
                  <LogIn className="size-4" aria-hidden="true" />
                  <span>
                    {signingIn
                      ? t.auth.signingIn
                      : authMode === "register"
                        ? t.auth.createAccount
                        : t.auth.signInButton}
                  </span>
                </Button>
                {needsSetup && (
                  <a
                    href="/setup"
                    className="block w-full text-center text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                  >
                    {t.auth.setupPrompt}
                  </a>
                )}
                <button
                  type="button"
                  className="w-full text-sm text-primary underline-offset-4 hover:underline"
                  onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
                >
                  {authMode === "login" ? t.auth.switchToRegister : t.auth.switchToLogin}
                </button>

                <div className="space-y-2.5 border-t border-border/70 pt-3">
                  <p className="text-center text-[11px] font-medium text-muted-foreground">
                    {locale === "ar" ? "أو تسجيل الدخول عبر" : "Or continue with"}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(socialBusy) || signingIn}
                      onClick={() => void handleSocialSignIn("github")}
                      className="min-h-[40px] gap-1.5 text-xs whitespace-nowrap"
                    >
                      <KeyRound className="size-3.5" aria-hidden="true" />
                      <span>{socialBusy === "github" ? "..." : "GitHub"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(socialBusy) || signingIn || passkeyBusy}
                      onClick={() => void handleSocialSignIn("google")}
                      className="min-h-[40px] gap-1.5 text-xs whitespace-nowrap"
                    >
                      <Globe className="size-3.5" aria-hidden="true" />
                      <span>{socialBusy === "google" ? "..." : "Google"}</span>
                    </Button>
                  </div>
                  {authMode === "login" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(socialBusy) || signingIn || passkeyBusy}
                      onClick={() => void handlePasskeySignIn()}
                      className="min-h-[40px] w-full gap-1.5 text-xs whitespace-nowrap"
                    >
                      <Fingerprint className="size-4 text-primary" aria-hidden="true" />
                      <span>
                        {passkeyBusy
                          ? locale === "ar"
                            ? "جارٍ التحقق..."
                            : "Verifying passkey..."
                          : locale === "ar"
                            ? "تسجيل الدخول بمفتاح مرور (Passkey)"
                            : "Sign in with Passkey"}
                      </span>
                    </Button>
                  )}
                </div>
              </form>

              {demoAccounts.length > 0 && (
                <div
                  className="max-w-md rounded-xl border bg-card p-4 space-y-3"
                  data-testid="demo-accounts-card"
                >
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
                            <span className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">                              {account.role === "admin" ? t.auth.demoRoleAdmin : t.auth.demoRoleMember}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground truncate">
                            {account.email}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground/80 truncate">
                            {account.password}
                          </div>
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
                    <div key={feat.title} className="rounded-lg border bg-card p-3.5 space-y-1.5">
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
                          Proxy Hub · Vault · Scoped Env · 25 MCP tools
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div>
                        <div className="text-xs font-semibold">Device Agent (/ws/agent) &amp; Services</div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          Docker · Nginx · Systemctl · Local API Proxy · 2-Way Env
                        </div>
                      </div>
                    </div>
                    <ShieldCheck
                      className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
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
    <div className="min-h-dvh overflow-x-hidden bg-background text-foreground flex flex-col lg:flex-row">
      <a href="#main-content" className="sr-only z-[100] rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">{locale === "ar" ? "تجاوز إلى المحتوى" : "Skip to content"}</a>
      {/* Desktop Sidebar (256px logical-start) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-e bg-card">
        <div className="flex h-14 items-center gap-2.5 px-5 border-b shrink-0">
          <Shield className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <span className="text-base font-bold tracking-tight whitespace-nowrap shrink-0">
            {t.brand}
          </span>
        </div>

        {renderSidebarNavContent()}

        <div className="p-3 space-y-3 border-t shrink-0">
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

          {user.isAdmin ? (
            <a
              href="/admin"
              className="flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/8 px-2.5 py-2 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
            >
              <span className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{locale === "ar" ? "لوحة المشرف العام" : "Super Admin"}</span>
              </span>
              <span className="font-mono text-[10px] opacity-80">/admin</span>
            </a>
          ) : null}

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
                <div dir="ltr" className="text-[11px] text-muted-foreground truncate rtl:text-right ltr:text-left">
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
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={t.navMobile.menu}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-foreground hover:bg-muted shrink-0"
            >
              <Menu className="size-5" aria-hidden="true" />
            </button>
            <Shield className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-sm font-bold truncate whitespace-nowrap">{t.brand}</span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label={locale === "ar" ? "بحث سريع" : "Search commands"}
              className="min-h-[40px] min-w-[36px] flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0"
            >
              <Search className="size-4" />
            </button>
            <button              type="button"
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
            {activeTab === "deviceDetail" ? (
              <>
                <button
                  type="button"
                  onClick={() => navigateTab("devices")}
                  className="hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                >
                  {t.nav.devices}
                </button>
                <span aria-hidden="true">/</span>
                <span className="truncate font-medium text-foreground">{activeSectionMeta.title}</span>
                {deviceSubPage !== "overview" && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="whitespace-nowrap shrink-0">
                      {getDeviceSubPageMeta(deviceSubPage, locale).label}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="truncate">{activeSectionMeta.title}</span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCommandOpen(true)}
              className="min-h-[38px] gap-2 text-muted-foreground whitespace-nowrap shrink-0"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span className="text-xs">{locale === "ar" ? "بحث سريع..." : "Search..."}</span>
              <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px]" dir="ltr">
                ⌘K
              </kbd>
            </Button>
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
        <main id="main-content" tabIndex={-1} className="flex-1 px-4 pt-5 pb-24 lg:px-8 lg:py-7 lg:pb-8 max-w-7xl w-full mx-auto space-y-6 outline-none">
          {activeTab !== "deviceDetail" && (
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight [text-wrap:balance]">
                {activeSectionMeta.title}
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-3xl">
                {activeSectionMeta.desc}
              </p>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="h-24 rounded-xl border bg-muted/40 animate-pulse" />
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
                key={`${activeTab}:${deviceDetailId ?? ""}:${deviceSubPage}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {activeTab === "overview" && (
                  <OverviewSection
                    overview={overview}
                    onSelectDevice={handleSelectDevice}
                    onNavigate={navigateTab}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "files" && (
                  <FilesSection devices={overview.devices} initialDeviceId={queryDeviceId} onOpenPairing={() => setPairingOpen(true)} />
                )}
                {activeTab === "devices" && (
                  <DevicesOverviewSection
                    devices={overview.devices}
                    onSelectDevice={handleSelectDevice}
                    onInspectDevice={handleInspectDevice}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "telemetry" && (
                  <TelemetrySection
                    devices={overview.devices}
                    onUpdated={fetchOverview}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "deviceDetail" && (
                  <DeviceDetailSection
                    device={detailDevice}
                    devices={overview.devices}
                    subPage={deviceSubPage}
                    loadingDevice={detailDeviceLoading}
                    onUpdated={refreshDetailAndOverview}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}
                {activeTab === "services" && (
                  <ServicesHubSection devices={overview.devices} onUpdated={fetchOverview} />
                )}
                {activeTab === "apps" && <AppsMarketplaceSection />}
                {activeTab === "docker" && (
                  <DockerSection
                    devices={overview.devices}
                    initialDeviceId={queryDeviceId}
                    onOpenPairing={() => setPairingOpen(true)}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "processes" && (
                  <ProcessesSection
                    devices={overview.devices}
                    initialDeviceId={queryDeviceId}
                    onOpenPairing={() => setPairingOpen(true)}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "nginx" && (
                  <NginxSection
                    devices={overview.devices}
                    initialDeviceId={queryDeviceId}
                    onOpenPairing={() => setPairingOpen(true)}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "systemctl" && (
                  <SystemctlSection
                    devices={overview.devices}
                    initialDeviceId={queryDeviceId}
                    onOpenPairing={() => setPairingOpen(true)}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "vault" && (
                  <VaultSection devices={overview.devices} onUpdated={fetchOverview} />
                )}
                {activeTab === "env" && (
                  <EnvSection devices={overview.devices} onUpdated={fetchOverview} />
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
                    toolGroups={overview.mcpToolGroups}                    tokens={overview.mcpTokens}
                    devices={overview.devices}
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "users" && (
                  <div className="space-y-6">
                    <AccountSecurityPanel />
                    {user.isAdmin && <AdminUsersSection />}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Tab Bar (64px) — stays under 15% sticky budget */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 h-16 border-t bg-background/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid h-full grid-cols-5 items-center">
          {mobileBottomNavItems.map((item) => {
            const Icon = item.icon;
            const active =
              activeTab === item.id || (item.id === "devices" && activeTab === "deviceDetail");
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={`relative flex h-full min-h-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active ? "text-primary font-semibold" : "text-muted-foreground"
                }`}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile Full Platform Navigation Drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side={dir === "rtl" ? "right" : "left"}
          className="w-72 p-0 flex flex-col overflow-hidden"
        >
          <SheetHeader className="px-4 py-3.5 border-b text-start">
            <SheetTitle className="flex items-center gap-2 text-base font-bold">
              <Shield className="size-4 text-primary" aria-hidden="true" />
              <span>{t.brand}</span>
            </SheetTitle>
          </SheetHeader>
          {renderSidebarNavContent(() => setMobileMenuOpen(false))}
          {user.isAdmin ? (
            <div className="px-3 pb-2">
              <a
                href="/admin"
                className="flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/8 px-2.5 py-2 text-xs font-medium text-primary"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{locale === "ar" ? "لوحة المشرف العام" : "Super Admin"}</span>
                </span>
                <span className="font-mono text-[10px] opacity-80">/admin</span>
              </a>
            </div>
          ) : null}
          <div className="p-3 border-t flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{user.displayName ?? t.owner.name}</div>
              <div dir="ltr" className="text-[11px] text-muted-foreground truncate rtl:text-right ltr:text-left">{user.email}</div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <PasswordChangeDialog />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void signOutUser();
                }}
                aria-label={t.auth.signOut}
              >
                <LogOut className="size-4" />
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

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
      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        devices={overview?.devices ?? []}
        isAdmin={Boolean(user?.isAdmin)}
        onOpenPairing={() => setPairingOpen(true)}
      />
    </div>
  );
}