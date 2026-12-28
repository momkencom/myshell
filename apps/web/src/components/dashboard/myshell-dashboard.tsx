"use client";

import * as React from "react";
import type { DeviceRecord, PlatformOverviewResponse } from "@myshell/contracts";
import {
  Activity,
  AppWindow,
  ArrowRight,
  Boxes,
  Blocks,
  CalendarClock,
  Check,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Fingerprint,
  FolderGit2,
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
  Pause,
  Plug,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Settings2,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Store,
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { AccountSecurityPanel } from "./account-security-panel";
import { AuditSection } from "./audit-section";
import { DeviceDetailSection } from "./device-detail-section";
import {
  type DeviceSubPage,
  getDeviceSubPageMeta,
  isDeviceSubPage,
} from "./device-subpage-nav";
import { DeviceInspectorSheet } from "./device-inspector-sheet";
import { EnvSection } from "./env-section";
import { OverviewSection } from "./overview-section";
import { McpConnectionsPage } from "./mcp/mcp-connections-page";
import { McpServerRegistrySection } from "./mcp-server-registry-section";
import { ServiceConnectionsSection } from "./service-connections-section";
import { MarketplaceSection, type MarketplaceTab } from "./marketplace-section";
import { PairingDialog } from "./pairing-dialog";
import { PasswordChangeDialog } from "./password-change-dialog";
import { VaultSection } from "./vault-section";
import { SchedulesSection } from "./schedules-section";
import { DevicesOverviewSection } from "./devices-overview-section";
import { TelemetrySection } from "./telemetry-section";
import { CommandPalette } from "./command-palette";
import { AllowedRootsSection } from "./allowed-roots-section";
import { GeneralConfigSection } from "./general-config-section";
import { STORAGE_KEYS, useLocalStorageState } from "@/lib/local-storage";

export type NavTab =
  | "overview"
  | "devices"
  | "marketplace"
  | "telemetry"
  | "deviceDetail"
  | "mcpServers"
  | "connections"
  | "mcpConnections"
  | "vault"
  | "schedules"
  | "env"
  | "audit"
  | "allowedRoots"
  | "generalConfig"
  | "users";

const TAB_ROUTES: Record<Exclude<NavTab, "deviceDetail">, string> = {
  overview: "/console",
  devices: "/devices",
  marketplace: "/marketplace",
  telemetry: "/telemetry",
  mcpServers: "/mcp-servers",
  connections: "/connections",
  mcpConnections: "/mcp-connections",
  vault: "/vault",
  schedules: "/schedules",
  env: "/env",
  audit: "/audit",
  allowedRoots: "/settings/allowed-roots",
  generalConfig: "/settings/general",
  users: "/accounts",
};

function resolveTabFromPath(pathname: string): {
  tab: NavTab;
  deviceDetailId?: string;
  deviceSubPage?: DeviceSubPage;
  marketplaceTab?: MarketplaceTab;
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
  if (pathname === "/marketplace" || pathname.startsWith("/marketplace/")) {
    const sub = pathname.slice("/marketplace".length).replace(/^\/+/, "").split("/")[0];
    return {
      tab: "marketplace",
      marketplaceTab: sub === "mcp-servers" ? "mcp-servers" : "skills",
    };
  }
  if (pathname === "/telemetry") return { tab: "telemetry" };
  if (pathname === "/vault") return { tab: "vault" };
  if (pathname === "/schedules") return { tab: "schedules" };
  if (pathname === "/env") return { tab: "env" };
  if (pathname === "/audit") return { tab: "audit" };
  if (pathname === "/settings/allowed-roots") return { tab: "allowedRoots" };
  if (pathname === "/settings/general") return { tab: "generalConfig" };
  if (pathname === "/mcp-servers") return { tab: "mcpServers" };
  if (pathname === "/connections" || pathname === "/services") return { tab: "connections" };
  if (pathname === "/mcp" || pathname === "/mcp-connections") return { tab: "mcpConnections" };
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
  const {
    tab: activeTab,
    deviceDetailId,
    deviceSubPage = "overview",
    marketplaceTab: pathMarketplaceTab = "skills",
  } = React.useMemo(() => resolveTabFromPath(pathname), [pathname]);
  const [queryDeviceId, setQueryDeviceId] = React.useState<string | undefined>(undefined);
  const [queryMarketplaceTab, setQueryMarketplaceTab] = React.useState<MarketplaceTab | undefined>(undefined);

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const id = sp.get("deviceId") || undefined;
      const tabParam = sp.get("tab");
      setQueryDeviceId(id);
      setQueryMarketplaceTab(
        tabParam === "mcp-servers" ? "mcp-servers" : tabParam === "skills" ? "skills" : undefined,
      );
    }
  }, [pathname]);

  const resolvedMarketplaceTab: MarketplaceTab =
    pathname === "/marketplace/mcp-servers"
      ? "mcp-servers"
      : queryMarketplaceTab ?? pathMarketplaceTab;

  const navigateTab = React.useCallback(
    (tab: Exclude<NavTab, "deviceDetail">) => {
      router.push(TAB_ROUTES[tab]);
    },
    [router],
  );

  const [overview, setOverview] = React.useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoSync, setAutoSync] = useLocalStorageState<boolean>(STORAGE_KEYS.autoSync, true, {
    serialize: (val) => (val ? "true" : "false"),
    deserialize: (raw) => (raw === "true" ? true : raw === "false" ? false : undefined),
  });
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
  const [showAuthPassword, setShowAuthPassword] = React.useState(false);
  const [authDisplayName, setAuthDisplayName] = React.useState("");
  const [authMode, setAuthMode] = React.useState<"login" | "register" | "forgot">("login");
  const [forgotStep, setForgotStep] = React.useState<1 | 2>(1);
  const [forgotEmail, setForgotEmail] = React.useState("");
  const [forgotCode, setForgotCode] = React.useState("");
  const [forgotNewPassword, setForgotNewPassword] = React.useState("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = React.useState("");
  const [forgotSending, setForgotSending] = React.useState(false);
  const [devResetCode, setDevResetCode] = React.useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = React.useState(false);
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
      .then(([setupData, socialData]) => {
        if (!active) return;
        const required = Boolean(setupData.needsSetup);
        setNeedsSetup(required);
        if (required) {
          router.replace("/setup");
          return;
        }
        setSocialProviders(Array.isArray(socialData.providers) ? socialData.providers : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authLoading, user, router]);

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

  const handleRequestReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const email = forgotEmail.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      toast.error(locale === "ar" ? "يرجى إدخال بريد إلكتروني صحيح." : "Please enter a valid email address.");
      return;
    }
    setForgotSending(true);
    try {
      const res = await authFetch("/v1/auth/password/reset-request", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? (locale === "ar" ? "تعذر إرسال رمز التحقق." : "Failed to send reset code."));
      }
      if (data.code) {
        setDevResetCode(data.code);
        setForgotCode(data.code);
        toast.success(
          locale === "ar"
            ? `تم إنشاء رمز التحقق: ${data.code}`
            : `Reset code generated: ${data.code}`,
        );
      } else {
        toast.success(
          locale === "ar"
            ? "تم إرسال رمز التحقق إلى بريدك الإلكتروني (صالح لمدة ١٥ دقيقة)."
            : "Reset code sent to your email (valid for 15 minutes).",
        );
      }
      setForgotStep(2);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : (locale === "ar" ? "فشل طلب الرمز." : "Failed to send code."));
    } finally {
      setForgotSending(false);
    }
  };

  const handleCompleteReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const email = forgotEmail.trim().toLowerCase();
    const code = forgotCode.trim();
    if (!email || !code || code.length !== 6) {
      toast.error(locale === "ar" ? "يرجى إدخال رمز التحقق المكون من 6 أرقام." : "Please enter the 6-digit code.");
      return;
    }
    if (forgotNewPassword.length < 12) {
      toast.error(locale === "ar" ? "يجب أن تكون كلمة المرور ١٢ حرفاً على الأقل." : "New password must be at least 12 characters.");
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      toast.error(locale === "ar" ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.");
      return;
    }
    setForgotSending(true);
    try {
      const res = await authFetch("/v1/auth/password/reset", {
        method: "POST",
        body: JSON.stringify({ email, code, newPassword: forgotNewPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; user?: any; error?: string };
      if (!res.ok) {
        if (data.error === "invalid-reset-code") {
          throw new Error(locale === "ar" ? "رمز التحقق غير صحيح." : "Invalid verification code.");
        }
        if (data.error === "reset-code-expired-or-invalid") {
          throw new Error(locale === "ar" ? "انتهت صلاحية رمز التحقق (١٥ دقيقة)." : "Verification code has expired.");
        }
        if (data.error === "too-many-reset-attempts") {
          throw new Error(locale === "ar" ? "تم تجاوز عدد المحاولات المسموح بها." : "Too many attempts. Request a new code.");
        }
        throw new Error(data.error ?? (locale === "ar" ? "تعذر إعادة تعيين كلمة المرور." : "Could not reset password."));
      }
      toast.success(
        locale === "ar"
          ? "تمت إعادة تعيين كلمة المرور وتسجيل الدخول بنجاح!"
          : "Password reset successfully! You are now signed in.",
      );
      setAuthMode("login");
      setForgotStep(1);
      setForgotEmail("");
      setForgotCode("");
      setForgotNewPassword("");
      setForgotConfirmPassword("");
      setDevResetCode(null);
      await refreshUser();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : (locale === "ar" ? "حدث خطأ غير متوقع." : "An unexpected error occurred."));
    } finally {
      setForgotSending(false);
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
        { id: "marketplace", label: locale === "ar" ? "سوق المهارات والخوادم" : "Marketplace", icon: Store },
        { id: "telemetry", label: t.nav.telemetry, icon: Activity },
        { id: "mcpServers", label: locale === "ar" ? "خوادم MCP" : "MCP Servers", icon: Server },
        { id: "connections", label: locale === "ar" ? "اتصالات الخدمات" : "Connections", icon: Plug },
        { id: "mcpConnections", label: locale === "ar" ? "المركز الموحد MCP" : "MCP Hub", icon: Blocks },
      ],
    },
    {
      groupLabel: t.navGroups.securityAndConfig,
      items: [
        { id: "vault", label: t.nav.vault, icon: Lock },
        { id: "schedules", label: locale === "ar" ? "الجداول" : "Schedules", icon: CalendarClock },
        { id: "env", label: t.nav.env, icon: SlidersHorizontal },
        { id: "allowedRoots", label: locale === "ar" ? "النطاقات المسموحة" : "Allowed Roots", icon: FolderGit2 },
        { id: "generalConfig", label: locale === "ar" ? "الإعدادات العامة" : "General Config", icon: Settings2 },
        { id: "audit", label: t.nav.audit, icon: FileCheck2 },
      ],
    },
    {
      groupLabel: locale === "ar" ? "الحساب" : "Account",
      items: [
        {
          id: "users" as const,
          label: locale === "ar" ? "الحساب والأمان" : "Account & Security",
          icon: ShieldCheck,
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
    { id: "devices", label: t.navMobile.devices, icon: Laptop },
    { id: "mcpConnections", label: t.navMobile.mcp, icon: Blocks },
    { id: "vault", label: t.navMobile.vault, icon: Lock },
  ];
  const isMobileBottomDirectTab =
    activeTab === "deviceDetail" || mobileBottomNavItems.some((item) => item.id === activeTab);
  const mobileDrawerPendingCount =
    (overview?.pendingApprovals ?? 0) + (overview?.schedulesAwaitingConfirmation ?? 0);

  const isDark = mounted && resolvedTheme === "dark";

  const sectionMeta: Record<NavTab, { title: string; desc: string }> = {
    overview: { title: t.nav.overview, desc: t.subtitle },
    devices: { title: t.sections.fleetTitle, desc: t.sections.fleetDesc },
    marketplace: {
      title: locale === "ar" ? "سوق مهارات الذكاء الاصطناعي وخوادم MCP" : "AI Skills & Official MCP Marketplace",
      desc:
        locale === "ar"
          ? "استكشف وثبت مهارات الوكيل (~/.agents/skills) وتحديثاتها عبر npx skills وخوادم MCP الرسمية عبر أسطول أجهزتك."
          : "Discover, audit, and batch deploy agent skills (~/.agents/skills) and official MCP servers across your fleet.",
    },
    telemetry: { title: t.sections.telemetryTitle, desc: t.sections.telemetryDesc },
    deviceDetail: {
      title: detailDevice ? detailDevice.name : t.sections.deviceDetailTitle,
      desc: getDeviceSubPageMeta(deviceSubPage, locale).desc,
    },
    mcpServers: {
      title: locale === "ar" ? "خوادم MCP" : "MCP Servers",
      desc:
        locale === "ar"
          ? "إدارة خوادم MCP المسجلة، استيراد إعدادات mcp.json، فحص الصحة والتنبيهات، واختبار الأدوات الحية."
          : "Manage registered MCP servers, import mcp.json configs, monitor latency alerts, and test live tools.",
    },
    connections: {
      title: locale === "ar" ? "اتصالات الخدمات والـ Proxy" : "Service Connections & Proxy",
      desc:
        locale === "ar"
          ? "ربط واجهات API وDocker وCoolify وقواعد البيانات عبر الأنفاق الآمنة أو الاتصال المباشر."
          : "Connect APIs, Docker, Coolify, and databases through secure device tunnels or direct HTTP.",
    },
    mcpConnections: {
      title: locale === "ar" ? "المركز الموحد لـ MCP والاتصالات" : "Unified MCP & Connections Hub",
      desc:
        locale === "ar"
          ? "عرض موحد قابل للتصفية عبر النوع والنقل والحالة، مع الاكتشاف وإعداد العملاء ومجموعة الأدوات."
          : "Unified filterable list across type, transport, and status, plus discovery, client setup, and tool suite.",
    },
    vault: { title: t.sections.vaultTitle, desc: t.sections.vaultDesc },
    schedules: {
      title: locale === "ar" ? "الجداول المجدولة" : "Schedules",
      desc:
        locale === "ar"
          ? "مهام مجدولة تبدأ متوقفة حتى يؤكدها المالك وتُحقن أسرارها وقت التنفيذ فقط."
          : "Scheduled tasks paused until confirmed by a human owner, with vault refs injected at runtime.",
    },
    env: { title: t.sections.envTitle, desc: t.sections.envDesc },
    audit: { title: t.sections.auditTitle, desc: t.sections.auditDesc },
    allowedRoots: {
      title: locale === "ar" ? "النطاقات والمسارات المسموحة" : "Allowed Roots & Workspace Paths",
      desc:
        locale === "ar"
          ? "إدارة مسارات نظام الملفات المسموح بها وتطبيقها على جميع الأجهزة."
          : "Manage permitted filesystem roots and enforce them across connected devices.",
    },
    generalConfig: {
      title: locale === "ar" ? "الإعدادات العامة ومتغيرات التشغيل" : "General Configuration",
      desc:
        locale === "ar"
          ? "عرض حالة متغيرات البيئة ومفتاح الخزنة وثنائي الوكيل وموفري OAuth دون كشف القيم السرية."
          : "Inspect runtime flags, vault key source, Go agent readiness, and OAuth provider status without exposing secret values.",
    },
    users: {
      title: locale === "ar" ? "الحساب والأمان" : "Account & Security",
      desc:
        locale === "ar"
          ? "إدارة كلمة المرور، مفاتيح المرور (WebAuthn)، والجلسات النشطة لحسابك."
          : "Manage your password, WebAuthn passkeys, and active signed-in sessions for your account.",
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
            {group.items.map((item) => {
              const Icon = item.icon;
              const active =
                activeTab === item.id || (item.id === "devices" && activeTab === "deviceDetail");
              const badgeCount =
                item.id === "audit" && overview && overview.pendingApprovals > 0
                  ? overview.pendingApprovals
                  : item.id === "vault" && overview && (overview.pendingSecretRequests ?? 0) > 0
                    ? overview.pendingSecretRequests ?? 0
                    : item.id === "schedules" && overview && (overview.schedulesAwaitingConfirmation ?? 0) > 0
                      ? overview.schedulesAwaitingConfirmation ?? 0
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
                  className={`relative flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition-colors min-h-[40px] whitespace-nowrap ${
                    active
                      ? "bg-card text-foreground font-semibold fluent-shadow-sm dark:bg-accent/90 before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-primary"
                      : "font-medium text-muted-foreground hover:bg-accent/65 hover:text-foreground"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`size-4 shrink-0 ${active ? "text-primary" : ""}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badgeCount > 0 && (
                    <span
                      className={`font-mono text-xs tabular-nums px-1.5 py-0.5 rounded ${
                        active
                          ? "bg-primary/12 text-primary"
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

  const renderTabletRailNav = () => (
    <nav className="flex-1 space-y-1.5 px-2.5 py-3 overflow-y-auto" aria-label="Tablet navigation">
      {navGroups.flatMap((g) => g.items).map((item) => {
        const Icon = item.icon;
        const active =
          activeTab === item.id || (item.id === "devices" && activeTab === "deviceDetail");
        const badgeCount =
          item.id === "audit" && overview && overview.pendingApprovals > 0
            ? overview.pendingApprovals
            : item.id === "vault" && overview && (overview.pendingSecretRequests ?? 0) > 0
              ? overview.pendingSecretRequests ?? 0
              : item.id === "schedules" && overview && (overview.schedulesAwaitingConfirmation ?? 0) > 0
                ? overview.schedulesAwaitingConfirmation ?? 0
                : 0;
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => navigateTab(item.id)}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={`relative flex size-11 w-full items-center justify-center rounded-md transition-colors ${
                  active
                    ? "bg-card text-primary fluent-shadow-sm dark:bg-accent/90 before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-primary"
                    : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                }`}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                {badgeCount > 0 && (
                  <span className="absolute top-1.5 end-1.5 flex size-2 rounded-full bg-amber-500" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side={dir === "rtl" ? "left" : "right"}>
              {item.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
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

  if (!user && needsSetup) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <RefreshCw className="size-4 animate-spin text-primary" aria-hidden="true" />
          <span>{locale === "ar" ? "جارٍ التوجيه إلى الإعداد الأولي..." : "Redirecting to initial setup..."}</span>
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
      <div className="relative min-h-screen overflow-x-hidden bg-background text-foreground flex flex-col">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 surface-grid opacity-50 [mask-image:radial-gradient(ellipse_at_top,black_25%,transparent_75%)]"
        />
        <header className="relative z-10 flex h-16 items-center justify-between border-b border-border/80 fluent-mica px-4 sm:px-6 lg:px-10">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground fluent-shadow-sm">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="text-base font-bold tracking-tight whitespace-nowrap">MyShell</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              className="min-h-[38px] gap-1.5 whitespace-nowrap fluent-shadow-sm"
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
              className="size-[38px] shrink-0 fluent-shadow-sm"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>
        </header>

        <main className="relative z-10 flex-1 mx-auto w-full max-w-6xl 2xl:max-w-7xl px-4 py-8 sm:px-6 lg:px-10 lg:py-12 flex items-center">
          <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
            <div className="lg:col-span-6 space-y-6">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                  <span>
                    {authMode === "forgot"
                      ? locale === "ar"
                        ? "استعادة الحساب بأمان"
                        : "Secure Account Recovery"
                      : t.subtitle}
                  </span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight [text-wrap:balance] leading-[1.22]">
                  {authMode === "forgot"
                    ? locale === "ar"
                      ? "إعادة تعيين كلمة المرور"
                      : "Reset Your Password"
                    : t.auth.signInTitle}
                </h1>
                <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-xl">
                  {authMode === "forgot"
                    ? locale === "ar"
                      ? "أدخل بريدك الإلكتروني لتلقي رمز تحقق آمن ومؤقت (١٥ دقيقة) وإعادة تعيين كلمة مرورك."
                      : "Enter your registered email to receive a secure 15-minute verification code and set a new password."
                    : t.auth.signInDesc}
                </p>
              </div>

              <form
                className="max-w-md space-y-3.5 rounded-lg border border-border bg-card p-5 sm:p-6 fluent-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (authMode === "forgot") {
                    if (forgotStep === 1) void handleRequestReset(event);
                    else void handleCompleteReset(event);
                  } else {
                    void handleSignIn();
                  }
                }}
              >
                {authMode === "forgot" ? (
                  <div className="space-y-3.5">
                    {forgotStep === 1 ? (
                      <>
                        <div>
                          <label htmlFor="forgot-email" className="block text-xs font-medium text-muted-foreground mb-1.5">
                            {locale === "ar" ? "بريدك الإلكتروني المسجل" : "Registered email address"}
                          </label>
                          <input
                            id="forgot-email"
                            type="email"
                            autoComplete="email"
                            dir="ltr"
                            required
                            value={forgotEmail}
                            onChange={(event) => setForgotEmail(event.target.value)}
                            placeholder={t.auth.emailPlaceholder}
                            className="h-11 w-full rounded-md border border-input bg-background px-3.5 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                          />
                        </div>
                        <Button
                          type="submit"
                          size="lg"
                          disabled={forgotSending || !forgotEmail.trim()}
                          className="min-h-[48px] w-full px-6 text-sm font-semibold"
                        >
                          <RotateCcw className={`size-4 ${forgotSending ? "animate-spin" : ""}`} aria-hidden="true" />
                          <span>
                            {forgotSending
                              ? locale === "ar"
                                ? "جارٍ إرسال الرمز..."
                                : "Sending code..."
                              : locale === "ar"
                                ? "إرسال رمز إعادة التعيين"
                                : "Send Reset Code"}
                          </span>
                        </Button>
                      </>
                    ) : (
                      <>
                        <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {locale === "ar" ? "البريد المستهدف:" : "Target email:"}
                            </span>
                            <button
                              type="button"
                              onClick={() => setForgotStep(1)}
                              className="inline-flex min-h-[36px] items-center px-1.5 font-medium text-primary underline-offset-4 hover:underline"
                            >
                              {locale === "ar" ? "تغيير" : "Change"}
                            </button>
                          </div>
                          <div className="font-mono text-foreground font-medium truncate" dir="ltr">
                            {forgotEmail}
                          </div>
                        </div>

                        {devResetCode && (
                          <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200">
                            <span className="font-mono font-semibold tracking-wider">
                              {locale === "ar" ? `رمز التحقق: ${devResetCode}` : `Code: ${devResetCode}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setForgotCode(devResetCode);
                                navigator.clipboard?.writeText(devResetCode);
                                toast.success(locale === "ar" ? "تم نسخ الرمز وتعبئته" : "Code copied & filled");
                              }}
                              className="inline-flex min-h-[36px] items-center gap-1 px-1.5 font-medium underline-offset-4 hover:underline text-xs"
                            >
                              <Copy className="size-3.5" />
                              <span>{locale === "ar" ? "نسخ وتعبئة" : "Autofill"}</span>
                            </button>
                          </div>
                        )}

                        <div>
                          <label htmlFor="forgot-code" className="block text-xs font-medium text-muted-foreground mb-1.5">
                            {locale === "ar" ? "رمز التحقق (٦ أرقام)" : "Verification code (6 digits)"}
                          </label>
                          <input
                            id="forgot-code"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            dir="ltr"
                            required
                            maxLength={6}
                            value={forgotCode}
                            onChange={(event) => setForgotCode(event.target.value.replace(/\D/g, ""))}
                            placeholder="123456"
                            className="h-11 w-full font-mono text-center tracking-widest text-base rounded-md border border-input bg-background px-3.5 transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                          />
                        </div>

                        <div>
                          <label htmlFor="forgot-new-password" className="block text-xs font-medium text-muted-foreground mb-1.5">
                            {locale === "ar" ? "كلمة المرور الجديدة (١٢+ حرفاً)" : "New password (12+ characters)"}
                          </label>
                          <input
                            id="forgot-new-password"
                            type="password"
                            autoComplete="new-password"
                            required
                            minLength={12}
                            value={forgotNewPassword}
                            onChange={(event) => setForgotNewPassword(event.target.value)}
                            placeholder={locale === "ar" ? "١٢ حرفاً كحد أدنى" : "At least 12 characters"}
                            className="h-11 w-full rounded-md border border-input bg-background px-3.5 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                          />
                        </div>

                        <div>
                          <label htmlFor="forgot-confirm-password" className="block text-xs font-medium text-muted-foreground mb-1.5">
                            {locale === "ar" ? "تأكيد كلمة المرور الجديدة" : "Confirm new password"}
                          </label>
                          <input
                            id="forgot-confirm-password"
                            type="password"
                            autoComplete="new-password"
                            required
                            minLength={12}
                            value={forgotConfirmPassword}
                            onChange={(event) => setForgotConfirmPassword(event.target.value)}
                            placeholder={locale === "ar" ? "أعد كتابة كلمة المرور" : "Repeat new password"}
                            className="h-11 w-full rounded-md border border-input bg-background px-3.5 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                          />
                        </div>

                        <Button
                          type="submit"
                          size="lg"
                          disabled={
                            forgotSending ||
                            forgotCode.length !== 6 ||
                            forgotNewPassword.length < 12 ||
                            forgotNewPassword !== forgotConfirmPassword
                          }
                          className="min-h-[48px] w-full px-6 text-sm font-semibold"
                        >
                          <Lock className="size-4" aria-hidden="true" />
                          <span>
                            {forgotSending
                              ? locale === "ar"
                                ? "جارٍ التحديث..."
                                : "Updating..."
                              : locale === "ar"
                                ? "إعادة تعيين كلمة المرور والدخول"
                                : "Reset Password & Sign In"}
                          </span>
                        </Button>

                        <div className="flex justify-between items-center pt-1 text-xs">
                          <button
                            type="button"
                            onClick={() => void handleRequestReset()}
                            disabled={forgotSending}
                            className="inline-flex min-h-[36px] items-center text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
                          >
                            {locale === "ar" ? "إعادة إرسال الرمز" : "Resend code"}
                          </button>
                        </div>
                      </>
                    )}

                    <button
                      type="button"
                      className="min-h-[40px] w-full flex items-center justify-center text-sm text-primary underline-offset-4 hover:underline"
                      onClick={() => {
                        setAuthMode("login");
                        setForgotStep(1);
                      }}
                    >
                      {locale === "ar" ? "العودة لتسجيل الدخول" : "Back to sign in"}
                    </button>
                  </div>
                ) : (
                  <>
                    {authMode === "register" && (
                      <div className="space-y-1.5">
                        <label htmlFor="auth-display-name" className="block text-xs font-medium text-muted-foreground">
                          {t.auth.displayNamePlaceholder}
                        </label>
                        <input
                          id="auth-display-name"
                          value={authDisplayName}
                          onChange={(event) => setAuthDisplayName(event.target.value)}
                          placeholder={t.auth.displayNamePlaceholder}
                          maxLength={100}
                          className="h-11 w-full rounded-md border border-input bg-background px-3.5 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                        />
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label htmlFor="auth-email" className="block text-xs font-medium text-muted-foreground">
                        {t.auth.emailPlaceholder}
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        autoComplete="email"
                        dir="ltr"
                        required
                        value={authEmail}
                        onChange={(event) => setAuthEmail(event.target.value)}
                        placeholder={t.auth.emailPlaceholder}
                        className="h-11 w-full rounded-md border border-input bg-background px-3.5 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="auth-password" className="block text-xs font-medium text-muted-foreground">
                          {authMode === "register" ? t.auth.newPasswordPlaceholder : t.auth.passwordPlaceholder}
                        </label>
                        {authMode === "login" && (
                          <button
                            type="button"
                            onClick={() => {
                              setAuthMode("forgot");
                              setForgotStep(1);
                              setForgotEmail(authEmail);
                            }}
                            className="inline-flex min-h-[36px] items-center text-xs text-muted-foreground hover:text-primary transition-colors underline-offset-4 hover:underline"
                          >
                            {locale === "ar" ? "نسيت كلمة المرور؟" : "Forgot password?"}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="auth-password"
                          type={showAuthPassword ? "text" : "password"}
                          autoComplete={authMode === "register" ? "new-password" : "current-password"}
                          required
                          minLength={authMode === "register" ? 12 : 1}
                          value={authPassword}
                          onChange={(event) => setAuthPassword(event.target.value)}
                          placeholder={
                            authMode === "register" ? t.auth.newPasswordPlaceholder : t.auth.passwordPlaceholder
                          }
                          className="h-11 w-full rounded-md border border-input bg-background ps-3.5 pe-11 text-sm transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground/80 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAuthPassword((v) => !v)}
                          aria-label={
                            showAuthPassword
                              ? locale === "ar" ? "إخفاء كلمة المرور" : "Hide password"
                              : locale === "ar" ? "إظهار كلمة المرور" : "Show password"
                          }
                          className="absolute inset-y-0 end-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {showAuthPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                        </button>
                      </div>
                    </div>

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
                        className="flex min-h-[40px] w-full items-center justify-center text-center text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                      >
                        {t.auth.setupPrompt}
                      </a>
                    )}
                    <button
                      type="button"
                      className="min-h-[40px] w-full flex items-center justify-center text-sm text-primary underline-offset-4 hover:underline"
                      onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
                    >
                      {authMode === "login" ? t.auth.switchToRegister : t.auth.switchToLogin}
                    </button>

                    <div className="space-y-2.5 border-t border-border/70 pt-3">
                      <p className="text-center text-xs font-medium text-muted-foreground">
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
                  </>
                )}
              </form>
            </div>

            <div className="lg:col-span-6 space-y-5">
              <div className="overflow-hidden rounded-lg border border-border bg-card fluent-card">
                <div className="flex items-center justify-between border-b border-border/80 bg-surface-mica/70 px-5 py-3.5">
                  <div className="text-sm font-semibold">{t.auth.architectureHeading}</div>
                  <span className="font-mono text-xs text-muted-foreground" dir="ltr">OAuth 2.1</span>
                </div>

                <div className="divide-y divide-border/80">
                  <div className="flex items-center justify-between gap-3 px-5 py-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <Blocks className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">
                          {locale === "ar" ? "عملاء الذكاء الاصطناعي (ChatGPT / Claude / Cursor)" : "AI Clients (ChatGPT / Claude / Cursor)"}
                        </div>
                        <div className="text-xs font-mono text-muted-foreground truncate" dir="ltr">
                          PKCE + /.well-known/oauth-protected-resource
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground shrink-0 rtl:rotate-180" aria-hidden="true" />
                  </div>

                  <div className="flex items-center justify-between gap-3 px-5 py-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">
                          {locale === "ar" ? "وكيل الجهاز المحلي (/ws/agent)" : "Device Agent (/ws/agent)"}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {locale === "ar"
                            ? "أتمتة المتصفح · مؤشرات المضيف · السياسة المحلية"
                            : "Browser Automation · Host Metrics · Local Policy"}
                        </div>
                      </div>
                    </div>
                    <ShieldCheck
                      className="size-4 text-success shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {features.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <div key={feat.title} className="rounded-lg border border-border bg-card p-4 space-y-1.5 fluent-card">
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
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh overflow-x-hidden bg-background text-foreground flex flex-col md:flex-row">
      <a href="#main-content" className="sr-only z-[100] rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">{locale === "ar" ? "تجاوز إلى المحتوى" : "Skip to content"}</a>

      {/* Tablet Compact NavigationRail (md to < lg) */}
      <aside className="hidden md:sticky md:top-0 md:flex lg:hidden md:h-dvh md:w-[76px] md:shrink-0 md:flex-col md:border-e md:bg-surface-mica">
        <div className="flex h-14 items-center justify-center border-b border-border/80 shrink-0 px-2">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label={t.navMobile.menu}
            className="flex size-11 items-center justify-center rounded-md text-foreground hover:bg-accent/70 transition-colors"
          >
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground fluent-shadow-sm">
              <Shield className="size-4" aria-hidden="true" />
            </span>
          </button>
        </div>

        {renderTabletRailNav()}

        <div className="p-2.5 space-y-1.5 border-t border-border/80 shrink-0 flex flex-col items-center">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggleLocale}
                aria-label={t.actions.switchLanguage}
                className="flex size-10 items-center justify-center rounded-md border border-border bg-card text-xs font-semibold text-foreground hover:bg-accent fluent-shadow-sm"
              >
                {locale === "ar" ? "EN" : "ع"}
              </button>
            </TooltipTrigger>
            <TooltipContent side={dir === "rtl" ? "left" : "right"}>
              {t.actions.switchLanguage}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setTheme(isDark ? "light" : "dark")}
                aria-label={isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
                className="flex size-10 items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-accent fluent-shadow-sm"
              >
                {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            </TooltipTrigger>
            <TooltipContent side={dir === "rtl" ? "left" : "right"}>
              {isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => void signOutUser()}
                aria-label={t.auth.signOut}
                className="flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <LogOut className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side={dir === "rtl" ? "left" : "right"}>
              {t.auth.signOut}
            </TooltipContent>
          </Tooltip>
        </div>
      </aside>

      {/* Desktop & Large Screen Fluent NavigationView Sidebar (lg+) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-[256px] 2xl:w-[276px] lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-e lg:bg-surface-mica">
        <div className="flex h-14 items-center gap-2.5 px-5 border-b border-border/80 shrink-0">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground fluent-shadow-sm shrink-0">
            <Shield className="size-4" aria-hidden="true" />
          </span>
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
        {/* Tablet, Desktop & Large Screen Top Header (md+, hidden on mobile-first viewports) */}
        <header className="hidden md:flex sticky top-0 z-30 h-14 items-center justify-between gap-4 lg:gap-8 border-b fluent-mica px-5 lg:px-8 2xl:px-10">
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
              <span className="truncate font-medium text-foreground">{activeSectionMeta.title}</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCommandOpen(true)}
              className="min-h-[36px] gap-2 text-muted-foreground whitespace-nowrap shrink-0"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span className="hidden lg:inline text-xs">{locale === "ar" ? "بحث سريع..." : "Search..."}</span>
              <kbd className="hidden lg:inline rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px]" dir="ltr">
                ⌘K
              </kbd>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={autoSync}
              onClick={() => setAutoSync((prev) => !prev)}
              className="min-h-[36px] whitespace-nowrap shrink-0"
            >
              {autoSync ? (
                <Radio className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Pause className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              <span className="hidden lg:inline">{autoSync ? t.autoSync.liveSyncOn : t.autoSync.liveSyncPaused}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void fetchOverview()}
              aria-label={t.actions.refresh}
              className="min-h-[36px] whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span className="hidden lg:inline">{t.actions.refresh}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setPairingOpen(true)}
              className="min-h-[36px] whitespace-nowrap shrink-0 fluent-shadow-sm"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>{t.actions.pairDevice}</span>
            </Button>
          </div>
        </header>

        {/* Main Viewport */}
        <main id="main-content" tabIndex={-1} className="flex-1 px-3.5 pt-5 pb-24 sm:px-6 md:px-7 md:py-6 md:pb-8 lg:px-8 lg:py-7 2xl:px-10 2xl:py-8 max-w-[1440px] 2xl:max-w-[1520px] w-full mx-auto space-y-6 outline-none">
          {activeTab !== "deviceDetail" ? (
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight [text-wrap:balance]">
                  {activeSectionMeta.title}
                </h1>
                <p className="text-xs sm:text-sm text-muted-foreground max-w-3xl">
                  {activeSectionMeta.desc}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 md:hidden">
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  aria-label={locale === "ar" ? "بحث سريع" : "Search commands"}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                >
                  <Search className="size-4" aria-hidden="true" />
                </button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setPairingOpen(true)}
                  className="min-h-[44px] px-3 text-xs whitespace-nowrap shrink-0 fluent-shadow-sm"
                >
                  <Plus className="size-4 shrink-0" aria-hidden="true" />
                  <span className="hidden min-[400px]:inline">{t.actions.pairDevice}</span>
                  <span className="min-[400px]:hidden">{locale === "ar" ? "إقران" : "Pair"}</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-1.5 md:hidden">
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                aria-label={locale === "ar" ? "بحث سريع" : "Search commands"}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <Search className="size-4" aria-hidden="true" />
              </button>
              <Button
                type="button"
                size="sm"
                onClick={() => setPairingOpen(true)}
                className="min-h-[44px] px-3 text-xs whitespace-nowrap shrink-0 fluent-shadow-sm"
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span>{t.actions.pairDevice}</span>
              </Button>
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
                    onUpdated={fetchOverview}
                  />
                )}
                {activeTab === "devices" && (
                  <DevicesOverviewSection
                    devices={overview.devices}
                    onSelectDevice={handleSelectDevice}
                    onInspectDevice={handleInspectDevice}
                    onOpenPairing={() => setPairingOpen(true)}
                    onDevicesChanged={fetchOverview}
                  />
                )}
                {activeTab === "marketplace" && (
                  <MarketplaceSection
                    devices={overview.devices}
                    initialTab={resolvedMarketplaceTab}
                    onTabChange={(nextTab) => {
                      setQueryMarketplaceTab(nextTab);
                      if (typeof window !== "undefined") {
                        const targetPath =
                          nextTab === "mcp-servers"
                            ? "/marketplace/mcp-servers"
                            : "/marketplace/skills";
                        if (window.location.pathname !== targetPath || window.location.search) {
                          window.history.replaceState(null, "", targetPath);
                        }
                      }
                    }}
                    onDevicesChanged={fetchOverview}
                    onNavigateToMcpConnections={() => navigateTab("mcpConnections")}
                  />
                )}
                {activeTab === "mcpServers" && <McpServerRegistrySection />}
                {activeTab === "connections" && (
                  <ServiceConnectionsSection devices={overview.devices} onUpdated={fetchOverview} />
                )}
                {activeTab === "mcpConnections" && (
                  <McpConnectionsPage devices={overview.devices} onUpdated={fetchOverview} />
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
                    workspaceTrustLevel={overview.workspaceTrustLevel ?? 2}
                    loadingDevice={detailDeviceLoading}
                    onUpdated={refreshDetailAndOverview}
                    onOpenPairing={() => setPairingOpen(true)}
                  />
                )}

                {activeTab === "vault" && (
                  <React.Suspense fallback={null}>
                    <VaultSection devices={overview.devices} onUpdated={fetchOverview} />
                  </React.Suspense>
                )}
                {activeTab === "schedules" && (
                  <React.Suspense fallback={null}>
                    <SchedulesSection devices={overview.devices} onUpdated={fetchOverview} />
                  </React.Suspense>
                )}
                {activeTab === "env" && (
                  <EnvSection devices={overview.devices} onUpdated={fetchOverview} />
                )}
                {activeTab === "allowedRoots" && (
                  <AllowedRootsSection devices={overview.devices} onUpdated={fetchOverview} />
                )}
                {activeTab === "generalConfig" && <GeneralConfigSection />}
                {activeTab === "audit" && (
                  <React.Suspense fallback={null}>
                    <AuditSection
                      events={overview.recentAuditEvents}
                      approvals={overview.approvalRequests}
                      jobs={overview.jobs}
                      devices={overview.devices}
                      onUpdated={fetchOverview}
                    />
                  </React.Suspense>
                )}
                {activeTab === "users" && (
                  <div className="space-y-6">
                    <AccountSecurityPanel />
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb-Zone Navigation Bar (64px + safe area, < md only) — header hidden on mobile */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 min-h-16 h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] border-t fluent-mica md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {mobileBottomNavItems.map((item) => {
            const Icon = item.icon;
            const active =
              !mobileMenuOpen &&
              (activeTab === item.id || (item.id === "devices" && activeTab === "deviceDetail"));
            const badgeDot =
              item.id === "vault" && (overview?.pendingSecretRequests ?? 0) > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={`relative flex h-full min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active
                    ? "text-primary font-semibold before:absolute before:top-0 before:h-[2.5px] before:w-7 before:rounded-b-full before:bg-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="relative flex items-center justify-center">
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  {badgeDot && (
                    <span className="absolute -top-0.5 -end-1 size-2 rounded-full bg-amber-500" />
                  )}
                </span>
                <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-side-navigation"
            aria-label={t.navMobile.menu}
            className={`relative flex h-full min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
              mobileMenuOpen || !isMobileBottomDirectTab
                ? "text-primary font-semibold before:absolute before:top-0 before:h-[2.5px] before:w-7 before:rounded-b-full before:bg-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span className="relative flex items-center justify-center">
              <Menu className="size-5 shrink-0" aria-hidden="true" />
              {mobileDrawerPendingCount > 0 && (
                <span className="absolute -top-0.5 -end-1 size-2 rounded-full bg-amber-500" />
              )}
            </span>
            <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap">
              {t.navMobile.menu}
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile & Tablet Full Platform Navigation Drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          id="mobile-side-navigation"
          side={dir === "rtl" ? "right" : "left"}
          className="w-72 p-0 flex flex-col overflow-hidden bg-surface-mica"
        >
          <SheetHeader className="px-4 py-3.5 border-b border-border/80 text-start">
            <SheetTitle className="flex items-center gap-2 text-base font-bold">
              <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Shield className="size-3.5" aria-hidden="true" />
              </span>
              <span>{t.brand}</span>
            </SheetTitle>
          </SheetHeader>
          {renderSidebarNavContent(() => setMobileMenuOpen(false))}
          <div className="px-3 pb-2 space-y-2 border-t border-border/80 pt-2.5">
            <div className="grid grid-cols-3 gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setPairingOpen(true);
                }}
                className="min-h-[44px] justify-center gap-1 px-2 text-xs whitespace-nowrap"
              >
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{locale === "ar" ? "إقران" : "Pair"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setCommandOpen(true);
                }}
                className="min-h-[44px] justify-center gap-1 px-2 text-xs whitespace-nowrap"
              >
                <Search className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{locale === "ar" ? "بحث" : "Search"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refreshing}
                onClick={() => void fetchOverview()}
                aria-label={t.actions.refresh}
                className="min-h-[44px] justify-center gap-1 px-2 text-xs whitespace-nowrap"
              >
                <RefreshCw
                  className={`size-3.5 shrink-0 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span className="truncate">{t.actions.refresh}</span>
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleLocale}
                className="min-h-[44px] justify-center gap-1.5 whitespace-nowrap"
              >
                <Globe className="size-3.5" aria-hidden="true" />
                <span>{t.actions.switchLanguage}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTheme(isDark ? "light" : "dark")}
                className="min-h-[44px] justify-center gap-1.5 whitespace-nowrap"
              >
                {isDark ? <Sun className="size-3.5" aria-hidden="true" /> : <Moon className="size-3.5" aria-hidden="true" />}
                <span>{isDark ? (locale === "ar" ? "فاتح" : "Light") : (locale === "ar" ? "داكن" : "Dark")}</span>
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setAutoSync((prev) => !prev)}
              aria-pressed={autoSync}
              className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-2 text-xs font-medium text-foreground fluent-shadow-sm"
            >
              <span className="flex items-center gap-2">
                {autoSync ? (
                  <Radio className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Pause className="size-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                <span>{autoSync ? t.autoSync.liveSyncOn : t.autoSync.liveSyncPaused}</span>
              </span>
            </button>
            {user.isAdmin ? (
              <a
                href="/admin"
                className="flex min-h-[40px] items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-2 text-xs font-medium text-primary"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{locale === "ar" ? "لوحة المشرف العام" : "Super Admin"}</span>
                </span>
                <span className="font-mono text-[10px] opacity-80">/admin</span>
              </a>
            ) : null}
          </div>
          <div className="p-3 border-t border-border/80 flex items-center justify-between gap-2">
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