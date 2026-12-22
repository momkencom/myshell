"use client";

import * as React from "react";
import type {
  AppAccountRecord,
  AppInstallationRecord,
  AppOAuthProviderStatus,
  DeviceRecord,
  MarketplaceInstallMode,
  MarketplaceItemType,
} from "@myshell/contracts";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  List,
  Lock,
  Package,
  Plus,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Webhook,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { AppConnectDialog } from "@/components/dashboard/app-connect-dialog";
import {
  AppDetailSheet,
  formatAuthMethod,
  type LinkedConnection,
  type MarketplaceApp,
  type ToolkitTab,
} from "@/components/dashboard/app-detail-sheet";
import { AppLogo } from "@/components/dashboard/app-logo";
import {
  AppAccountsManagerPanel,
  AppExecutionLogsPanel,
  AppTriggersPanel,
} from "@/components/dashboard/app-triggers-logs-panel";
import {
  CustomAppsPanel,
  type PrivateCustomAppRecord,
} from "@/components/dashboard/custom-apps-panel";
import { MarketplaceInstallDialog } from "@/components/dashboard/marketplace-install-dialog";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type SortMode = "featured" | "actions" | "connected" | "name";
type MarketplaceViewMode = "grid" | "list";
const PAGE_SIZE = 24;

const CATEGORY_LABELS: Record<string, { en: string; ar: string }> = {
  "trading-finance": { en: "Trading & Finance", ar: "التداول والتمويل" },
  development: { en: "Development", ar: "التطوير" },
  devops: { en: "DevOps", ar: "DevOps" },
  databases: { en: "Databases", ar: "قواعد البيانات" },
  "ai-tools": { en: "AI & MCP", ar: "الذكاء وMCP" },
  observability: { en: "Observability", ar: "المراقبة" },
  security: { en: "Security", ar: "الأمان" },
  communication: { en: "Communication", ar: "التواصل" },
  productivity: { en: "Productivity", ar: "الإنتاجية" },
  ecommerce: { en: "E-Commerce", ar: "التجارة الإلكترونية" },
  "developer-tools": { en: "Developer Tools", ar: "أدوات المطورين" },
};

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function AppsMarketplaceSection() {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const [apps, setApps] = React.useState<MarketplaceApp[]>([]);
  const [privateApps, setPrivateApps] = React.useState<PrivateCustomAppRecord[]>([]);
  const [installations, setInstallations] = React.useState<AppInstallationRecord[]>([]);
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [accountsByApp, setAccountsByApp] = React.useState<Record<string, AppAccountRecord[]>>({});
  const [legacyConnectionsByApp, setLegacyConnectionsByApp] = React.useState<
    Record<string, LinkedConnection[]>
  >({});
  const [oauthProviders, setOauthProviders] = React.useState<Record<string, AppOAuthProviderStatus>>({});
  const [redirectUri, setRedirectUri] = React.useState("");
  const [subscription, setSubscription] = React.useState<{
    tier: string;
    monthlyQuota: number;
    currentCalls: number;
    burstRateLimit: number;
    percentUsed: number;
    warning: boolean;
    exceeded: boolean;
    renewsAt: string;
  } | null>(null);

  const [activeView, setActiveView] = React.useState<"marketplace" | "custom" | "accounts" | "triggers" | "logs">("marketplace");
  const [logRefreshSignal, setLogRefreshSignal] = React.useState(0);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "connected" | "installed" | "available">("all");
  const [itemTypeFilter, setItemTypeFilter] = React.useState<"all" | MarketplaceItemType>("all");
  const [installModeFilter, setInstallModeFilter] = React.useState<"all" | MarketplaceInstallMode>("all");
  const [deviceFilter, setDeviceFilter] = React.useState<string>("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [protocolFilter, setProtocolFilter] = React.useState<"all" | "mcp" | "rest">("all");
  const [sortMode, setSortMode] = React.useState<SortMode>("featured");
  const [viewMode, setViewMode] = React.useState<MarketplaceViewMode>("grid");
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  const [loading, setLoading] = React.useState(true);
  const [busyAppId, setBusyAppId] = React.useState<string | null>(null);
  const [testingId, setTestingId] = React.useState<string | null>(null);

  // Popup OAuth state
  const [connectingOAuthAppId, setConnectingOAuthAppId] = React.useState<string | null>(null);
  const popupRef = React.useRef<Window | null>(null);
  const pollTimerRef = React.useRef<number | null>(null);

  // Connect dialog (OAuth setup guide OR direct token connect)
  const [connectDialogApp, setConnectDialogApp] = React.useState<MarketplaceApp | null>(null);
  // Mandatory single-device install dialog
  const [installDialogApp, setInstallDialogApp] = React.useState<MarketplaceApp | null>(null);
  const [recentlyInstalledAppId, setRecentlyInstalledAppId] = React.useState<string | null>(null);
  const installedFlashRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (installedFlashRef.current !== null) {
        window.clearTimeout(installedFlashRef.current);
      }
    };
  }, []);

  // Detail sheet state
  const [detailAppId, setDetailAppId] = React.useState<string | null>(null);
  const [detailInitialTab, setDetailInitialTab] = React.useState<ToolkitTab>("overview");

  // Accessible confirmation dialogs
  const [pendingDeleteAccount, setPendingDeleteAccount] = React.useState<AppAccountRecord | null>(null);
  const [pendingDeleteLegacy, setPendingDeleteLegacy] = React.useState<LinkedConnection | null>(null);
  const [pendingUninstallApp, setPendingUninstallApp] = React.useState<MarketplaceApp | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const stopPolling = React.useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [marketplaceRes, installedRes, accountsRes, providersRes, subRes, customRes, devicesRes] =
        await Promise.all([
          authFetch("/v1/apps/marketplace", { cache: "no-store" }),
          authFetch("/v1/apps/installed", { cache: "no-store" }),
          authFetch("/v1/apps/accounts", { cache: "no-store" }),
          authFetch("/v1/apps/oauth/providers", { cache: "no-store" }),
          authFetch("/v1/subscriptions/me", { cache: "no-store" }),
          authFetch("/v1/apps/custom", { cache: "no-store" }),
          authFetch("/v1/devices", { cache: "no-store" }),
        ]);
      if (!marketplaceRes.ok || !installedRes.ok) throw new Error("marketplace-load-failed");

      const marketplace = (await marketplaceRes.json()) as {
        apps?: MarketplaceApp[];
        redirectUri?: string;
      };
      const installed = (await installedRes.json()) as { installations?: AppInstallationRecord[] };
      const accountsPayload = accountsRes.ok
        ? ((await accountsRes.json()) as { accounts?: AppAccountRecord[] })
        : { accounts: [] };
      const providersPayload = providersRes.ok
        ? ((await providersRes.json()) as {
            redirectUri?: string;
            providers?: AppOAuthProviderStatus[];
          })
        : { providers: [] };
      const subPayload = subRes.ok
        ? ((await subRes.json()) as {
            subscription?: {
              tier: string;
              monthlyQuota: number;
              currentCalls: number;
              burstRateLimit: number;
              percentUsed: number;
              warning: boolean;
              exceeded: boolean;
              renewsAt: string;
            };
          })
        : { subscription: undefined };
      const customPayload = customRes.ok
        ? ((await customRes.json()) as { apps?: PrivateCustomAppRecord[] })
        : { apps: [] };
      const devicesPayload = devicesRes.ok
        ? ((await devicesRes.json()) as { devices?: DeviceRecord[] })
        : { devices: [] };

      const nextApps = Array.isArray(marketplace.apps) ? marketplace.apps : [];
      const nextInstallations = Array.isArray(installed.installations) ? installed.installations : [];
      setApps(nextApps);
      setPrivateApps(Array.isArray(customPayload.apps) ? customPayload.apps : []);
      setInstallations(nextInstallations);
      setDevices(Array.isArray(devicesPayload.devices) ? devicesPayload.devices : []);
      setRedirectUri(providersPayload.redirectUri ?? marketplace.redirectUri ?? "");
      if (subPayload.subscription) setSubscription(subPayload.subscription);

      const groupedAccounts: Record<string, AppAccountRecord[]> = {};
      for (const acc of accountsPayload.accounts ?? []) {
        (groupedAccounts[acc.appId] ??= []).push(acc);
      }
      setAccountsByApp(groupedAccounts);

      const provMap: Record<string, AppOAuthProviderStatus> = {};
      for (const p of providersPayload.providers ?? []) {
        provMap[p.appId] = p;
      }
      setOauthProviders(provMap);

      // Keep any previously linked Proxy Hub connections visible as optional fallback
      const connected = await Promise.all(
        nextInstallations
          .filter((item) => item.enabled)
          .map(async (item) => {
            try {
              const response = await authFetch(
                `/v1/apps/${encodeURIComponent(item.appId)}/connections`,
                { cache: "no-store" },
              );
              if (!response.ok) return [item.appId, [] as LinkedConnection[]] as const;
              const payload = (await response.json()) as { connections?: LinkedConnection[] };
              return [
                item.appId,
                Array.isArray(payload.connections) ? payload.connections : [],
              ] as const;
            } catch {
              return [item.appId, [] as LinkedConnection[]] as const;
            }
          }),
      );
      setLegacyConnectionsByApp(Object.fromEntries(connected));
    } catch {
      toast.error(isAr ? "تعذر تحميل سوق التطبيقات." : "Unable to load the apps marketplace.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Support Cmd+K deep-link: /apps?toolkit=github
  React.useEffect(() => {
    if (typeof window === "undefined" || apps.length === 0) return;
    const requested = new URLSearchParams(window.location.search).get("toolkit");
    if (!requested) return;
    const match = apps.find((a) => a.id === requested);
    if (match) {
      setDetailAppId(match.id);
      setDetailInitialTab((match.actionsCount ?? 0) > 0 ? "tools" : "overview");
    }
  }, [apps]);

  // Listen for exact same-origin OAuth popup completion messages
  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; appId?: string; accountLabel?: string; error?: string } | undefined;
      if (data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuthAppId(null);
        setConnectDialogApp(null);
        toast.success(
          isAr
            ? `تم ربط ${data.accountLabel ?? data.appId ?? "الحساب"} بنجاح.`
            : `Connected ${data.accountLabel ?? data.appId ?? "account"} successfully!`,
        );
        void load();
      } else if (data?.type === "OAUTH_AUTH_ERROR") {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuthAppId(null);
        toast.error(
          data.error ?? (isAr ? "تعذرت الموافقة على الربط." : "Authorization failed."),
        );
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      stopPolling();
    };
  }, [isAr, load, stopPolling]);

  const launchOAuthPopup = React.useCallback(
    async (app: MarketplaceApp) => {
      setConnectingOAuthAppId(app.id);
      try {
        const res = await authFetch(`/v1/apps/oauth/${encodeURIComponent(app.id)}/url`, {
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json()) as {
          url?: string;
          error?: string;
        };
        if (!res.ok || !data.url) {
          setConnectingOAuthAppId(null);
          if (data.error === "oauth-provider-not-configured") {
            setConnectDialogApp(app);
            return;
          }
          toast.error(data.error ?? (isAr ? "تعذر بدء الربط." : "Unable to start OAuth flow."));
          return;
        }

        // Open provider authorization URL directly in a popup (never a container route)
        const popup = window.open(data.url, "oauth_popup", "width=620,height=720");
        if (!popup) {
          setConnectingOAuthAppId(null);
          toast.error(
            isAr
              ? "يرجى السماح بالنوافذ المنبثقة لهذا الموقع لإكمال الموافقة."
              : "Please allow popups for this site to complete authorization.",
          );
          return;
        }

        popupRef.current = popup;
        stopPolling();
        pollTimerRef.current = window.setInterval(() => {
          if (!popup.closed) return;
          stopPolling();
          popupRef.current = null;
          setConnectingOAuthAppId(null);
          // Re-fetch in case strict COOP severed window.opener
          void load();
        }, 500);
      } catch {
        setConnectingOAuthAppId(null);
        toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
      }
    },
    [isAr, load, stopPolling],
  );

  const handleConnectClick = (app: MarketplaceApp) => {
    setConnectDialogApp(app);
  };

  const installedIds = React.useMemo(
    () => new Set(installations.filter((item) => item.enabled).map((item) => item.appId)),
    [installations],
  );

  const connectedAppIds = React.useMemo(() => {
    const set = new Set<string>();
    for (const [appId, list] of Object.entries(accountsByApp)) {
      if (list.length > 0) set.add(appId);
    }
    for (const [appId, list] of Object.entries(legacyConnectionsByApp)) {
      if (list.length > 0) set.add(appId);
    }
    return set;
  }, [accountsByApp, legacyConnectionsByApp]);

  const categoryCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of apps) {
      counts.set(app.category, (counts.get(app.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => {
      if (a[0] === "trading-finance") return -1;
      if (b[0] === "trading-finance") return 1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });
  }, [apps]);

  const totalActions = React.useMemo(
    () => apps.reduce((sum, app) => sum + (app.actionsCount ?? 0), 0),
    [apps],
  );

  const totalAccounts = React.useMemo(
    () => Object.values(accountsByApp).reduce((sum, list) => sum + list.length, 0),
    [accountsByApp],
  );

  const featuredApps = React.useMemo(() => {
    const featured = apps.filter((app) => app.featured);
    const trading = featured.filter((app) => app.category === "trading-finance").slice(0, 4);
    const others = featured.filter((app) => app.category !== "trading-finance").slice(0, 4);
    const combined = [...trading, ...others];
    if (combined.length >= 4) return combined.slice(0, 8);
    return featured.slice(0, 8);
  }, [apps]);

  const installedByAppDevices = React.useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of installations) {
      if (!item.enabled) continue;
      const list = map.get(item.appId) ?? [];
      if (!list.includes(item.deviceId)) list.push(item.deviceId);
      map.set(item.appId, list);
    }
    return map;
  }, [installations]);

  const itemTypeCounts = React.useMemo(() => {
    const counts: Record<"all" | MarketplaceItemType, number> = {
      all: apps.length,
      agent: 0,
      "mcp-server": 0,
      skill: 0,
      extension: 0,
    };
    for (const app of apps) {
      const t = app.itemType ?? "mcp-server";
      counts[t] = (counts[t] ?? 0) + 1;
    }
    return counts;
  }, [apps]);

  const filteredApps = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = apps.filter((app) => {
      const isConnected = connectedAppIds.has(app.id);
      const isInstalled = installedIds.has(app.id);
      const itemType = app.itemType ?? "mcp-server";
      const installMode = app.installMode ?? "remote-mcp";
      const appDevices = installedByAppDevices.get(app.id) ?? [];
      const matchesType = itemTypeFilter === "all" || itemType === itemTypeFilter;
      const matchesMode = installModeFilter === "all" || installMode === installModeFilter;
      const matchesDevice = deviceFilter === "all" || appDevices.includes(deviceFilter);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "connected"
          ? isConnected
          : statusFilter === "installed"
            ? isInstalled
            : !isConnected && !isInstalled);
      const matchesCategory = categoryFilter === "all" || app.category === categoryFilter;
      const matchesProtocol = protocolFilter === "all" || app.protocols.includes(protocolFilter);
      const matchesQuery =
        !needle ||
        [
          app.name,
          app.id,
          app.publisher,
          app.sourceRepo ?? "",
          app.category,
          app.description,
          itemType,
          installMode,
          ...app.capabilities,
          ...(app.actionIds ?? []),
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle);
      return (
        matchesType &&
        matchesMode &&
        matchesDevice &&
        matchesStatus &&
        matchesCategory &&
        matchesProtocol &&
        matchesQuery
      );
    });

    return [...list].sort((a, b) => {
      if (sortMode === "actions") {
        return (b.actionsCount ?? 0) - (a.actionsCount ?? 0) || a.name.localeCompare(b.name);
      }
      if (sortMode === "connected") {
        const diff =
          Number(connectedAppIds.has(b.id) || installedIds.has(b.id)) -
          Number(connectedAppIds.has(a.id) || installedIds.has(a.id));
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      }
      if (sortMode === "name") {
        return a.name.localeCompare(b.name);
      }
      const featDiff = Number(b.featured) - Number(a.featured);
      if (featDiff !== 0) return featDiff;
      return (b.actionsCount ?? 0) - (a.actionsCount ?? 0) || a.name.localeCompare(b.name);
    });
  }, [
    apps,
    categoryFilter,
    connectedAppIds,
    deviceFilter,
    installModeFilter,
    installedByAppDevices,
    installedIds,
    itemTypeFilter,
    protocolFilter,
    query,
    sortMode,
    statusFilter,
  ]);

  React.useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [categoryFilter, deviceFilter, installModeFilter, itemTypeFilter, protocolFilter, query, sortMode, statusFilter]);

  const visibleApps = React.useMemo(
    () => filteredApps.slice(0, visibleCount),
    [filteredApps, visibleCount],
  );

  const privateAppManifests = React.useMemo<MarketplaceApp[]>(
    () =>
      privateApps.map((priv) => ({
        id: priv.slug,
        name: priv.name,
        publisher: isAr ? "تطبيق خاص بحسابك" : "Private Custom App",
        category: priv.category || "custom",
        description: priv.description,
        icon: priv.iconUrl || "braces",
        protocols: priv.protocols,
        authMethods: [
          priv.authType === "api_key"
            ? "api-key"
            : priv.authType === "basic"
              ? "basic"
              : priv.authType === "none"
                ? "none"
                : "bearer-token",
        ],
        capabilities:
          priv.tools.length > 0 ? priv.tools.slice(0, 8).map((t) => t.name) : ["http.request"],
        featured: false,
        defaultBaseUrl: priv.baseUrl,
        ...(priv.docsUrl ? { docsUrl: priv.docsUrl } : {}),
        recommendedTransport: priv.recommendedTransport,
        visibility: "private",
        isPrivate: true,
        installed: true,
        actionsCount: priv.tools.length,
        authType: priv.authType,
        ...(priv.authHeaderName ? { authHeaderName: priv.authHeaderName } : {}),
      })),
    [isAr, privateApps],
  );

  const activeDetailApp = React.useMemo(
    () =>
      detailAppId
        ? apps.find((item) => item.id === detailAppId) ??
          privateAppManifests.find((item) => item.id === detailAppId) ??
          null
        : null,
    [apps, detailAppId, privateAppManifests],
  );

  const openToolkit = (app: MarketplaceApp, tab: ToolkitTab = "overview") => {
    setDetailInitialTab(tab);
    setDetailAppId(app.id);
  };

  const toggleInstall = async (app: MarketplaceApp, currentlyInstalled: boolean) => {
    if (!currentlyInstalled) {
      setInstallDialogApp(app);
      return;
    }
    setBusyAppId(app.id);
    try {
      const response = await authFetch(`/v1/apps/${encodeURIComponent(app.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("marketplace-action-failed");
      toast.success(isAr ? "تمت إزالة العنصر." : "Item uninstalled.");
      await load();
    } catch {
      toast.error(isAr ? "تعذر تنفيذ العملية." : "The operation could not be completed.");
    } finally {
      setBusyAppId(null);
    }
  };

  const testAccount = async (appId: string, account: AppAccountRecord) => {
    setTestingId(account.id);
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(appId)}/accounts/${encodeURIComponent(account.id)}/test`,
        { method: "POST" },
      );
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (data.ok) {
        toast.success(`${account.accountLabel}: ${data.message ?? (isAr ? "متصل" : "Healthy")}`);
      } else {
        toast.error(`${account.accountLabel}: ${data.message ?? (isAr ? "فشل الفحص" : "Check failed")}`);
      }
      await load();
    } catch {
      toast.error(isAr ? "تعذر فحص الحساب." : "Unable to verify account.");
    } finally {
      setTestingId(null);
    }
  };

  const testLegacyConnection = async (connection: LinkedConnection) => {
    setTestingId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}/test`, {
        method: "POST",
      });
      const result = (await response.json()) as { ok?: boolean; message?: string };
      if (result.ok) {
        toast.success(`${connection.name}: ${result.message ?? (isAr ? "يعمل" : "Healthy")}`);
      } else {
        toast.error(`${connection.name}: ${result.message ?? (isAr ? "فشل" : "Failed")}`);
      }
      await load();
    } catch {
      toast.error(isAr ? "تعذر اختبار الاتصال." : "Unable to test the connection.");
    } finally {
      setTestingId(null);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      if (pendingDeleteAccount) {
        const res = await authFetch(
          `/v1/apps/${encodeURIComponent(pendingDeleteAccount.appId)}/accounts/${encodeURIComponent(pendingDeleteAccount.id)}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error("delete-failed");
        toast.success(isAr ? "تم فصل الحساب." : "Account disconnected.");
        setPendingDeleteAccount(null);
      } else if (pendingDeleteLegacy) {
        const res = await authFetch(
          `/v1/services/${encodeURIComponent(pendingDeleteLegacy.id)}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error("delete-failed");
        toast.success(isAr ? "تمت إزالة الاتصال." : "Connection removed.");
        setPendingDeleteLegacy(null);
      } else if (pendingUninstallApp) {
        const res = await authFetch(`/v1/apps/${encodeURIComponent(pendingUninstallApp.id)}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("uninstall-failed");
        toast.success(isAr ? "تمت إزالة المجموعة." : "Toolkit uninstalled.");
        setPendingUninstallApp(null);
      }
      await load();
    } catch {
      toast.error(isAr ? "تعذر إكمال الحذف." : "Unable to complete removal.");
    } finally {
      setDeleting(false);
    }
  };

  const showFeaturedStrip =
    !loading &&
    !query.trim() &&
    categoryFilter === "all" &&
    statusFilter === "all" &&
    featuredApps.length > 0;

  return (
    <section className="space-y-6" dir={dir}>
      {/* Flat Single-Elevation KPI Summary Strip */}
      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-xl border bg-card sm:grid-cols-4 sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse">
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {isAr ? "مجموعات الأدوات" : "Toolkits"}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {loading ? "—" : apps.length}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {isAr ? "تطبيقات متصلة" : "Connected Apps"}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {loading ? "—" : connectedAppIds.size}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {isAr ? "إجراءات جاهزة" : "Executable Tools"}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {loading ? "—" : totalActions}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            {isAr ? "حسابات OAuth والرموز" : "Connected Accounts"}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {loading ? "—" : totalAccounts}
          </p>
        </div>
      </div>

      {/* Subscription Monthly Quota Strip */}
      {subscription && (
        <div
          className={`flex flex-col gap-2 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
            subscription.exceeded
              ? "border-rose-500/40 bg-rose-500/10"
              : subscription.warning
                ? "border-amber-500/40 bg-amber-500/10"
                : "border-border bg-card"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle
              className={`size-4 shrink-0 ${
                subscription.exceeded
                  ? "text-rose-600 dark:text-rose-400"
                  : subscription.warning
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
              }`}
            />
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                {subscription.exceeded
                  ? isAr
                    ? <>تم الوصول إلى حد الاستدعاءات الشهري (<bdi dir="ltr">{subscription.tier}</bdi>)</>
                    : `Monthly tool-call quota reached (${subscription.tier} plan)`
                  : subscription.warning
                    ? isAr
                      ? <>تنبيه قرب بلوغ الحد الشهري (<bdi dir="ltr">{subscription.percentUsed}%</bdi> مستخدم)</>
                      : `Approaching monthly quota (${subscription.percentUsed}% used on ${subscription.tier} plan)`
                    : isAr
                      ? <>خطة الاشتراك: <bdi dir="ltr" className="font-semibold">{subscription.tier.toUpperCase()}</bdi> · <bdi dir="ltr" className="tabular-nums">{subscription.burstRateLimit}</bdi>/دقيقة</>
                      : `Plan: ${subscription.tier.toUpperCase()} · ${subscription.burstRateLimit} calls/min burst`}
              </p>
              <p className="text-[11px] tabular-nums text-muted-foreground">
                <bdi dir="ltr" className="font-mono">
                  {subscription.currentCalls.toLocaleString()} / {subscription.monthlyQuota.toLocaleString()}
                </bdi>{" "}
                <span>{isAr ? "استدعاء هذا الشهر" : "calls this cycle"}</span>
              </p>
            </div>
          </div>
          <div className="w-full sm:w-44">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full transition-all ${
                  subscription.exceeded
                    ? "bg-rose-500"
                    : subscription.warning
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
                style={{ width: `${Math.min(100, Math.max(0, subscription.percentUsed))}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Reconnect Alert Banner */}
      {(() => {
        const flatAccounts = Object.values(accountsByApp).flat();
        const expiredAccounts = flatAccounts.filter(
          (acc) => acc.needsReconnect || acc.status === "expired" || acc.status === "error",
        );
        if (expiredAccounts.length === 0) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
            <div className="flex items-center gap-2.5 text-foreground">
              <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {isAr
                  ? `${expiredAccounts.length} حساب يحتاج إلى إعادة ربط أو تحديث رمز OAuth.`
                  : `${expiredAccounts.length} connected account${expiredAccounts.length === 1 ? "" : "s"} need reconnection or token refresh.`}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setActiveView("accounts")}
              className="h-8 text-xs"
            >
              {isAr ? "إدارة الحسابات" : "Manage Accounts"}
            </Button>
          </div>
        );
      })()}

      {/* Section View Switcher */}
      <div className="flex flex-col gap-2 border-b border-border pb-px md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto flex-nowrap md:flex-wrap">
          {([
            { id: "marketplace", icon: Package, en: "Marketplace", ar: "المتجر الرسمي", count: apps.length },
            { id: "custom", icon: Lock, en: "Private Apps", ar: "تطبيقاتي الخاصة", count: privateApps.length },
            { id: "accounts", icon: KeyRound, en: "Accounts & Permissions", ar: "الحسابات والصلاحيات", count: totalAccounts },
            { id: "triggers", icon: Webhook, en: "Webhook Triggers", ar: "محفزات Webhook" },
            { id: "logs", icon: ScrollText, en: "Execution Logs", ar: "سجل التنفيذ" },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{isAr ? item.ar : item.en}</span>
                {"count" in item && (
                  <span className="tabular-nums text-[11px] text-muted-foreground">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {activeView === "marketplace" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setActiveView("custom")}
            className="mb-1 h-8 gap-1.5 text-xs whitespace-nowrap shrink-0"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{isAr ? "تطبيق خاص غير موجود؟" : "New Private App"}</span>
          </Button>
        )}
      </div>

      {activeView === "custom" && (
        <CustomAppsPanel
          onPrivateAppsChanged={(next) => setPrivateApps(next)}
          onOpenPrivateApp={(priv) => {
            const match = privateAppManifests.find((m) => m.id === priv.slug);
            if (match) {
              openToolkit(match, priv.tools.length > 0 ? "tools" : "overview");
            }
          }}
        />
      )}

      {activeView === "accounts" && (
        <AppAccountsManagerPanel
          apps={apps}
          accounts={Object.values(accountsByApp).flat()}
          onRefreshData={load}
          onReconnectApp={handleConnectClick}
          onRequestDeleteAccount={(account) => setPendingDeleteAccount(account)}
        />
      )}

      {activeView === "triggers" && (
        <AppTriggersPanel
          apps={apps}
          onLogCreated={() => setLogRefreshSignal((n) => n + 1)}
        />
      )}

      {activeView === "logs" && (
        <AppExecutionLogsPanel refreshSignal={logRefreshSignal} />
      )}

      {activeView === "marketplace" && (
      <>
      {/* Featured Toolkits Highlight Row */}
      {showFeaturedStrip && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
              <span>
                {isAr
                  ? "أشهر خوادم MCP للتداول والمطورين"
                  : "Featured Trading, MCP & Developer Toolkits"}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCategoryFilter("trading-finance")}
              className="h-7 px-2 text-xs text-primary"
            >
              {isAr ? "تصفح خوادم التداول ←" : "Explore Trading MCP →"}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {featuredApps.map((app) => {
              const isConnected = connectedAppIds.has(app.id);
              const catLabel = CATEGORY_LABELS[app.category];
              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => openToolkit(app, (app.actionsCount ?? 0) > 0 ? "tools" : "overview")}
                  className="group flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3.5 text-start transition-colors hover:border-foreground/25 hover:bg-muted/30"
                >
                  <AppLogo
                    id={app.id}
                    name={app.name}
                    icon={app.icon}
                    logoUrl={app.logoUrl}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {app.name}
                      </span>
                      {isConnected && (
                        <Check
                          className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {catLabel ? (isAr ? catLabel.ar : catLabel.en) : app.category} · {app.actionsCount ?? 0}{" "}
                      {isAr ? "إجراءات" : "tools"}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search, Status Filter, View Toggle, and Sort Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1">
          <Search
            className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={
              isAr
                ? "ابحث بالاسم، مستودع GitHub، فئة التداول أو القدرات..."
                : "Search toolkits, GitHub repos (e.g. alpaca, ccxt), or capabilities..."
            }
            className="min-h-11 ps-9"
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border bg-muted/30 p-0.5"
            role="group"
            aria-label={isAr ? "تصفية حسب الحالة" : "Filter by status"}
          >
            {([
              ["all", isAr ? "الكل" : "All"],
              ["connected", isAr ? "متصل" : "Connected"],
              ["installed", isAr ? "مثبّت" : "Installed"],
              ["available", isAr ? "متاح" : "Available"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={statusFilter === value}
                onClick={() => setStatusFilter(value)}
                className={`min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === value
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Select value={sortMode} onValueChange={(value) => setSortMode(value as SortMode)}>
            <SelectTrigger
              aria-label={isAr ? "ترتيب الأدوات" : "Sort toolkits"}
              className="min-h-10 w-[150px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="featured">{isAr ? "المميزة أولاً" : "Featured"}</SelectItem>
              <SelectItem value="actions">{isAr ? "الأكثر إجراءات" : "Most Tools"}</SelectItem>
              <SelectItem value="connected">{isAr ? "المتصلة أولاً" : "Connected First"}</SelectItem>
              <SelectItem value="name">{isAr ? "أبجدياً A–Z" : "Name A–Z"}</SelectItem>
            </SelectContent>
          </Select>

          <div
            className="inline-flex rounded-lg border bg-muted/30 p-0.5"
            role="group"
            aria-label={isAr ? "طريقة العرض" : "View layout"}
          >
            <button
              type="button"
              aria-pressed={viewMode === "grid"}
              aria-label={isAr ? "عرض الشبكة" : "Grid view"}
              onClick={() => setViewMode("grid")}
              className={`flex min-h-9 min-w-9 items-center justify-center rounded-md transition-colors ${
                viewMode === "grid"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "list"}
              aria-label={isAr ? "عرض القائمة" : "List view"}
              onClick={() => setViewMode("list")}
              className={`flex min-h-9 min-w-9 items-center justify-center rounded-md transition-colors ${
                viewMode === "list"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <List className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Unified Marketplace Type Tabs + Install Mode & Device Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label={isAr ? "تصفية حسب نوع العنصر" : "Filter by Marketplace type"}
        >
          {([
            ["all", isAr ? "الكل" : "All"],
            ["agent", isAr ? "الوكلاء" : "Agents"],
            ["mcp-server", isAr ? "خوادم MCP" : "MCP Servers"],
            ["skill", isAr ? "المهارات" : "Skills"],
            ["extension", isAr ? "الإضافات" : "Extensions"],
          ] as const).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={itemTypeFilter === value ? "secondary" : "ghost"}
              aria-pressed={itemTypeFilter === value}
              onClick={() => setItemTypeFilter(value)}
              className="min-h-9 gap-1.5 whitespace-nowrap"
            >
              <span>{label}</span>
              <span className="font-mono text-[11px] opacity-75 tabular-nums">
                {itemTypeCounts[value]}
              </span>
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={installModeFilter}
            onValueChange={(value) => setInstallModeFilter(value as "all" | MarketplaceInstallMode)}
          >
            <SelectTrigger aria-label={isAr ? "وضع التثبيت" : "Install mode"} className="min-h-9 w-[160px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{isAr ? "كل الأوضاع" : "All Modes"}</SelectItem>
              <SelectItem value="local-device">{isAr ? "محلي على الجهاز" : "Local Device"}</SelectItem>
              <SelectItem value="remote-mcp">{isAr ? "خدمة MCP بعيدة" : "Remote MCP"}</SelectItem>
              <SelectItem value="agent-bundle">{isAr ? "حزمة وكيل" : "Agent Bundle"}</SelectItem>
              <SelectItem value="skill-bundle">{isAr ? "حزمة مهارة" : "Skill Bundle"}</SelectItem>
            </SelectContent>
          </Select>

          {devices.length > 0 && (
            <Select value={deviceFilter} onValueChange={setDeviceFilter}>
              <SelectTrigger aria-label={isAr ? "تصفية حسب الجهاز" : "Filter by device"} className="min-h-9 w-[170px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{isAr ? "جميع الأجهزة" : "All Devices"}</SelectItem>
                {devices.map((dev) => (
                  <SelectItem key={dev.id} value={dev.id}>
                    {dev.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={isAr ? "تصفية حسب البروتوكول" : "Filter by protocol"}>
        <span className="text-xs font-medium text-muted-foreground">{isAr ? "البروتوكول:" : "Protocol:"}</span>
        {([
          ["all", isAr ? "كل التكاملات" : "All integrations", apps.length],
          ["mcp", isAr ? "خوادم MCP" : "MCP servers", apps.filter((app) => app.protocols.includes("mcp")).length],
          ["rest", isAr ? "واجهات REST" : "REST APIs", apps.filter((app) => app.protocols.includes("rest")).length],
        ] as const).map(([value, label, count]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={protocolFilter === value ? "secondary" : "ghost"}
            aria-pressed={protocolFilter === value}
            onClick={() => setProtocolFilter(value)}
            className="min-h-9 gap-2"
          >
            <span>{label}</span>
            <span className="font-mono text-[11px] opacity-75 tabular-nums">{count}</span>
          </Button>
        ))}
      </div>

      {/* Scrollable Category Filter Strip */}
      {categoryCounts.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-1"
            role="group"
            aria-label={isAr ? "فئات الأدوات" : "Toolkit categories"}
          >
            <Button
              type="button"
              size="sm"
              variant={categoryFilter === "all" ? "secondary" : "ghost"}
              aria-pressed={categoryFilter === "all"}
              onClick={() => setCategoryFilter("all")}
              className="min-h-9 shrink-0 whitespace-nowrap"
            >
              <span>{isAr ? "كل الفئات" : "All"}</span>
              <span className="ms-1 font-mono text-[11px] opacity-75 tabular-nums">
                {apps.length}
              </span>
            </Button>
            {categoryCounts.map(([category, count]) => {
              const labelObj = CATEGORY_LABELS[category];
              const label = labelObj ? (isAr ? labelObj.ar : labelObj.en) : category;
              return (
                <Button
                  key={category}
                  type="button"
                  size="sm"
                  variant={categoryFilter === category ? "secondary" : "ghost"}
                  aria-pressed={categoryFilter === category}
                  onClick={() => setCategoryFilter(category)}
                  className="min-h-9 shrink-0 whitespace-nowrap"
                >
                  <span>{label}</span>
                  <span className="ms-1 font-mono text-[11px] opacity-75 tabular-nums">
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
          <span
            className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline"
            aria-live="polite"
          >
            {isAr
              ? `${filteredApps.length} من ${apps.length}`
              : `${filteredApps.length} of ${apps.length}`}
          </span>
        </div>
      )}

      {/* Toolkit Grid / List */}
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="h-52 animate-pulse rounded-lg border bg-muted/30" />
          ))}
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-10 text-center">
          <p className="text-sm text-muted-foreground">
            {isAr ? "لا توجد أدوات مطابقة لمعايير البحث." : "No toolkits match your current filters."}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setQuery("");
              setStatusFilter("all");
              setItemTypeFilter("all");
              setInstallModeFilter("all");
              setDeviceFilter("all");
              setCategoryFilter("all");
              setProtocolFilter("all");
            }}
          >
            {isAr ? "إعادة ضبط التصفية" : "Reset Filters"}
          </Button>
        </div>
      ) : viewMode === "list" ? (
        <div className="space-y-4">
          <div className="divide-y overflow-hidden rounded-lg border bg-card fluent-card">
            {visibleApps.map((app) => {
              const appAccounts = accountsByApp[app.id] ?? [];
              const isConnected = appAccounts.length > 0;
              const isInstalled = installedIds.has(app.id);
              const isOAuthBusy = connectingOAuthAppId === app.id;
              const actionsCount = app.actionsCount ?? 0;
              const protocolText = app.protocols.map((p) => p.toUpperCase()).join(" / ");
              const catLabel = CATEGORY_LABELS[app.category];

              return (
                <div
                  key={app.id}
                  className="flex flex-col gap-3 p-4 transition-colors hover:bg-muted/20 md:flex-row md:items-center md:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <AppLogo
                      id={app.id}
                      name={app.name}
                      icon={app.icon}
                      logoUrl={app.logoUrl}
                      size="md"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <button
                          type="button"
                          onClick={() => openToolkit(app, "overview")}
                          className="truncate text-sm font-semibold text-foreground hover:underline"
                        >
                          {app.name}
                        </button>
                        {isConnected ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <Check className="size-3.5" aria-hidden="true" />
                            {isAr ? "متصل" : "Connected"}
                          </span>
                        ) : isInstalled ? (
                          <span className="text-xs font-medium text-muted-foreground">
                            {isAr ? "مثبّت" : "Installed"}
                          </span>
                        ) : null}
                        <span className="text-[11px] text-muted-foreground">
                          {catLabel ? (isAr ? catLabel.ar : catLabel.en) : app.category}
                        </span>
                        <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                          {protocolText} · {actionsCount} {isAr ? "إجراءات" : "tools"}
                        </span>
                      </div>
                      <p dir="ltr" className="line-clamp-1 text-xs text-muted-foreground rtl:text-right ltr:text-left">
                        {app.description}
                      </p>
                      {app.sourceRepo && (
                        <a
                          href={`https://github.com/${app.sourceRepo}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          dir="ltr"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                        >
                          <span>{app.sourceRepo}</span>
                          <ExternalLink className="size-2.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openToolkit(app, actionsCount > 0 ? "tools" : "overview")}
                      className="min-h-9"
                    >
                      <Wrench className="size-3.5" aria-hidden="true" />
                      <span>{actionsCount > 0 ? (isAr ? "الأدوات" : "Tools") : (isAr ? "التفاصيل" : "Details")}</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={isAr ? `إعدادات ${app.name}` : `Settings for ${app.name}`}
                      onClick={() => openToolkit(app, "settings")}
                      className="min-h-9 px-2.5"
                    >
                      <Settings className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={isConnected ? "secondary" : "default"}
                      disabled={isOAuthBusy}
                      onClick={() => handleConnectClick(app)}
                      className="min-h-9"
                    >
                      {app.oauthSupported ? (
                        <ShieldCheck className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Plus className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isOAuthBusy
                          ? isAr ? "جارٍ..." : "Opening..."
                          : isConnected
                            ? isAr ? "إضافة حساب" : "Add Account"
                            : isAr ? "ربط" : "Connect"}
                      </span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          {visibleCount < filteredApps.length && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              >
                {isAr
                  ? `عرض المزيد (${filteredApps.length - visibleCount} متبقية)`
                  : `Load ${Math.min(PAGE_SIZE, filteredApps.length - visibleCount)} More (${filteredApps.length - visibleCount} remaining)`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setVisibleCount(filteredApps.length)}
              >
                {isAr ? `عرض الكل (${filteredApps.length})` : `Show All (${filteredApps.length})`}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {visibleApps.map((app) => {
              const appAccounts = accountsByApp[app.id] ?? [];
              const isConnected = appAccounts.length > 0;
              const isInstalled = installedIds.has(app.id);
              const isOAuthBusy = connectingOAuthAppId === app.id;
              const actionsCount = app.actionsCount ?? 0;
              const protocolText = app.protocols.map((p) => p.toUpperCase()).join(" / ");
              const authText = app.authMethods.map(formatAuthMethod).join(" · ");
              const catLabel = CATEGORY_LABELS[app.category];

              return (
                <article
                  key={app.id}
                  className="flex min-w-0 flex-col rounded-lg border bg-card p-5 fluent-card transition-colors hover:border-primary/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openToolkit(app, "overview")}
                      className="flex min-w-0 flex-1 items-center gap-3 text-start"
                    >
                      <AppLogo
                        id={app.id}
                        name={app.name}
                        icon={app.icon}
                        logoUrl={app.logoUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-base font-semibold leading-snug text-foreground hover:underline">
                          {app.name}
                        </h3>
                        <p className="truncate text-[11px] text-muted-foreground">
                          <span className="font-medium">
                            {(app.itemType ?? "mcp-server") === "agent"
                              ? isAr ? "وكيل" : "Agent"
                              : (app.itemType ?? "mcp-server") === "skill"
                                ? isAr ? "مهارة" : "Skill"
                                : (app.itemType ?? "mcp-server") === "extension"
                                  ? isAr ? "إضافة" : "Extension"
                                  : isAr ? "خادم MCP" : "MCP Server"}
                          </span>
                          <span> · </span>
                          <span>
                            {(app.installMode ?? "remote-mcp") === "local-device"
                              ? isAr ? "محلي" : "Local"
                              : (app.installMode ?? "remote-mcp") === "agent-bundle"
                                ? isAr ? "حزمة وكيل" : "Bundle"
                                : (app.installMode ?? "remote-mcp") === "skill-bundle"
                                  ? isAr ? "حزمة مهارة" : "Bundle"
                                  : isAr ? "بعيد" : "Remote"}
                          </span>
                          <span> · </span>
                          <span className="tabular-nums">
                            {actionsCount > 0
                              ? `${actionsCount} ${isAr ? "أداة" : "tools"}`
                              : (app.promptsCount ?? 0) > 0
                                ? `${app.promptsCount} ${isAr ? "أمر" : "prompts"}`
                                : (app.resourcesCount ?? 0) > 0
                                  ? `${app.resourcesCount} ${isAr ? "مورد" : "res"}`
                                  : protocolText}
                          </span>
                          {(installedByAppDevices.get(app.id)?.length ?? 0) > 0 && (
                            <>
                              <span> · </span>
                              <span className="tabular-nums">
                                {installedByAppDevices.get(app.id)?.length}{" "}
                                {isAr ? "جهاز" : "dev"}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </button>

                    {isConnected ? (
                      <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <Check className="size-3.5" aria-hidden="true" />
                        {isAr ? "متصل" : "Connected"}
                      </span>
                    ) : isInstalled ? (
                      <span className="shrink-0 pt-0.5 text-xs font-medium text-muted-foreground">
                        {isAr ? "مثبّت" : "Installed"}
                      </span>
                    ) : null}
                  </div>

                  <p
                    dir="ltr"
                    className="mt-3 line-clamp-2 min-h-10 text-xs leading-5 text-muted-foreground rtl:text-right ltr:text-left"
                  >
                    {app.description}
                  </p>

                  {app.sourceRepo && (
                    <a
                      href={`https://github.com/${app.sourceRepo}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="mt-2 inline-flex w-fit max-w-full items-center gap-1 truncate font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                    >
                      <span className="truncate">{app.sourceRepo}</span>
                      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                    </a>
                  )}

                  <div className="mt-auto space-y-3 pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-3 text-[11px] text-muted-foreground">
                      <span dir="ltr" className="truncate">
                        {app.authStrategy === "github-app" || oauthProviders[app.id]?.authStrategy === "github-app"
                          ? "GitHub App"
                          : authText}
                      </span>
                      {isConnected ? (
                        <button
                          type="button"
                          onClick={() => openToolkit(app, "accounts")}
                          className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline tabular-nums"
                        >
                          {appAccounts.length}{" "}
                          {isAr ? "حساب" : appAccounts.length === 1 ? "account" : "accounts"}
                        </button>
                      ) : (
                        <span className="shrink-0">
                          {app.oauthSupported
                            ? oauthProviders[app.id]?.configured
                              ? app.authStrategy === "github-app" || oauthProviders[app.id]?.authStrategy === "github-app"
                                ? isAr ? "تثبيت بنقرة واحدة" : "One-click install"
                                : isAr ? "ربط رسمي جاهز" : "One-click OAuth"
                              : isAr ? "قيد التفعيل" : "Coming soon"
                            : catLabel
                              ? isAr ? catLabel.ar : catLabel.en
                              : app.category}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-10 flex-1 whitespace-nowrap"
                        onClick={() => openToolkit(app, actionsCount > 0 ? "tools" : "overview")}
                      >
                        <Wrench className="size-3.5" aria-hidden="true" />
                        <span>
                          {actionsCount > 0
                            ? isAr ? "الأدوات" : "Tools"
                            : isAr ? "التفاصيل" : "Details"}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={isAr ? `إعدادات ${app.name}` : `Settings for ${app.name}`}
                        onClick={() => openToolkit(app, "settings")}
                        className="min-h-10 shrink-0 px-2.5"
                      >
                        <Settings className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          recentlyInstalledAppId === app.id
                            ? "outline"
                            : isInstalled || isConnected
                              ? "secondary"
                              : "default"
                        }
                        className={`min-h-10 shrink-0 whitespace-nowrap transition-colors ${
                          recentlyInstalledAppId === app.id
                            ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : ""
                        }`}
                        disabled={isOAuthBusy}
                        onClick={() => setInstallDialogApp(app)}
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {recentlyInstalledAppId === app.id ? (
                            <motion.span
                              key="just-installed"
                              initial={{ scale: 0.7, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.85, opacity: 0 }}
                              transition={{ type: "spring", stiffness: 420, damping: 24 }}
                              className="inline-flex items-center gap-1.5"
                            >
                              <Check className="size-3.5" aria-hidden="true" />
                              <span>{isAr ? "تم التثبيت" : "Installed"}</span>
                            </motion.span>
                          ) : (
                            <motion.span
                              key="install-default"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.14 }}
                              className="inline-flex items-center gap-1.5"
                            >
                              <Plus className="size-3.5" aria-hidden="true" />
                              <span>
                                {isInstalled
                                  ? isAr ? "تثبيت على جهاز" : "Attach Device"
                                  : isAr ? "تثبيت" : "Install"}
                              </span>
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {visibleCount < filteredApps.length && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              >
                {isAr
                  ? `عرض المزيد (${filteredApps.length - visibleCount} متبقية)`
                  : `Load ${Math.min(PAGE_SIZE, filteredApps.length - visibleCount)} More (${filteredApps.length - visibleCount} remaining)`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setVisibleCount(filteredApps.length)}
              >
                {isAr ? `عرض الكل (${filteredApps.length})` : `Show All (${filteredApps.length})`}
              </Button>
            </div>
          )}
        </div>
      )}
      </>
      )}

      {/* Connect Dialog (Clean OAuth / GitHub App Authorize OR Direct Token for Non-OAuth apps) */}
      <AppConnectDialog
        app={connectDialogApp}
        oauthStatus={connectDialogApp ? oauthProviders[connectDialogApp.id] ?? null : null}
        redirectUri={redirectUri}
        onClose={() => setConnectDialogApp(null)}
        onConnected={load}
        onLaunchOAuth={launchOAuthPopup}
        onOpenCustomApps={() => setActiveView("custom")}
        connectingOAuth={Boolean(connectDialogApp && connectingOAuthAppId === connectDialogApp.id)}
      />

      {/* Mandatory Single-Device Marketplace Install Dialog */}
      <MarketplaceInstallDialog
        app={installDialogApp}
        devices={devices}
        {...(deviceFilter !== "all" ? { defaultDeviceId: deviceFilter } : {})}
        onClose={() => setInstallDialogApp(null)}
        onInstalled={async (_deviceId, appId) => {
          if (appId) {
            setRecentlyInstalledAppId(appId);
            if (installedFlashRef.current !== null) {
              window.clearTimeout(installedFlashRef.current);
            }
            installedFlashRef.current = window.setTimeout(() => {
              setRecentlyInstalledAppId(null);
              installedFlashRef.current = null;
            }, 2800);
          }
          await load();
        }}
      />

      {/* 5-Tab Toolkit Detail Drawer */}
      <AppDetailSheet
        app={activeDetailApp}
        initialTab={detailInitialTab}
        installed={activeDetailApp ? installedIds.has(activeDetailApp.id) || Boolean(activeDetailApp.isPrivate) : false}
        busy={activeDetailApp ? busyAppId === activeDetailApp.id : false}
        accounts={(() => {
          if (!activeDetailApp) return [];
          const listed = accountsByApp[activeDetailApp.id] ?? [];
          if (listed.length > 0 || !activeDetailApp.isPrivate) return listed;
          const priv = privateApps.find((item) => item.slug === activeDetailApp.id);
          if (!priv?.account) return listed;
          return [
            {
              id: priv.account.id,
              appId: priv.slug,
              authMethod: "token",
              accountLabel: priv.account.accountLabel,
              endpointUrl: priv.account.endpointUrl,
              scopes: [],
              hasToken: priv.account.hasToken,
              hasRefreshToken: false,
              ...(priv.account.tokenMasked ? { tokenMasked: priv.account.tokenMasked } : {}),
              mcpEnabled: priv.account.mcpEnabled,
              allowedRisks: priv.account.allowedRisks,
              requireApprovalFor: priv.account.requireApprovalFor,
              status: priv.account.status as AppAccountRecord["status"],
              createdAt: priv.createdAt,
              updatedAt: priv.updatedAt,
            },
          ];
        })()}
        legacyConnections={
          activeDetailApp ? legacyConnectionsByApp[activeDetailApp.id] ?? [] : []
        }
        testingId={testingId}
        connectingOAuth={Boolean(activeDetailApp && connectingOAuthAppId === activeDetailApp.id)}
        onClose={() => setDetailAppId(null)}
        onRefreshData={load}
        onConnectClick={handleConnectClick}
        onToggleInstall={toggleInstall}
        onRequestUninstallApp={(appToRemove) => setPendingUninstallApp(appToRemove)}
        onTestAccount={testAccount}
        onRequestDeleteAccount={(account) => setPendingDeleteAccount(account)}
        onTestLegacyConnection={testLegacyConnection}
        onRequestDeleteLegacyConnection={(connection) => setPendingDeleteLegacy(connection)}
      />

      {/* Confirm Disconnect / Uninstall / Remove Dialog */}
      <Dialog
        open={Boolean(pendingDeleteAccount || pendingDeleteLegacy || pendingUninstallApp)}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setPendingDeleteAccount(null);
            setPendingDeleteLegacy(null);
            setPendingUninstallApp(null);
          }
        }}
      >
        <DialogContent className="max-w-md" dir={dir}>
          <DialogHeader>
            <DialogTitle>
              {pendingDeleteAccount
                ? isAr ? "فصل الحساب المتصل" : "Disconnect Account"
                : pendingUninstallApp
                  ? isAr ? "إزالة تثبيت الأداة" : "Uninstall Toolkit"
                  : isAr ? "إزالة اتصال الخدمة" : "Remove Service Connection"}
            </DialogTitle>
            <DialogDescription>
              {pendingDeleteAccount
                ? isAr
                  ? `هل تريد فصل الحساب "${pendingDeleteAccount.accountLabel}"؟ يمكنك إعادة ربطه لاحقاً في أي وقت.`
                  : `Disconnect "${pendingDeleteAccount.accountLabel}"? You can re-authorize it at any time.`
                : pendingUninstallApp
                  ? isAr
                    ? `هل تريد إزالة تثبيت "${pendingUninstallApp.name}" من مساحة العمل؟ ستبقى بيانات الاعتماد منفصلة.`
                    : `Uninstall "${pendingUninstallApp.name}" from your workspace? You can reinstall it anytime from the Marketplace.`
                  : isAr
                    ? `هل تريد إزالة الاتصال "${pendingDeleteLegacy?.name ?? ""}"؟ لا يمكن التراجع عن هذا الإجراء.`
                    : `Remove "${pendingDeleteLegacy?.name ?? ""}"? This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => {
                setPendingDeleteAccount(null);
                setPendingDeleteLegacy(null);
                setPendingUninstallApp(null);
              }}
            >
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting
                ? isAr ? "جارٍ التنفيذ..." : "Working..."
                : pendingDeleteAccount
                  ? isAr ? "فصل الحساب" : "Disconnect"
                  : pendingUninstallApp
                    ? isAr ? "إزالة التثبيت" : "Uninstall"
                    : isAr ? "إزالة" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
