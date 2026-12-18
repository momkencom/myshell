"use client";

import * as React from "react";
import type { AppInstallationRecord, AppManifestRecord } from "@myshell/contracts";
import { Activity, ArrowUpRight, Boxes, Check, Cloud, Github, GitBranch, MessageSquare, Network, Package, Search, Store, Unplug } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type MarketplaceApp = AppManifestRecord & { installed: boolean };

const APP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  github: Github,
  coolify: Cloud,
  docker: Boxes,
  gitlab: GitBranch,
  slack: MessageSquare,
  "generic-rest": Network,
  "generic-mcp": Package,
};

export function AppsMarketplaceSection() {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const [apps, setApps] = React.useState<MarketplaceApp[]>([]);
  const [installations, setInstallations] = React.useState<AppInstallationRecord[]>([]);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "installed" | "available">("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [loading, setLoading] = React.useState(true);
  const [busyAppId, setBusyAppId] = React.useState<string | null>(null);
  const [connectionCounts, setConnectionCounts] = React.useState<Record<string, number>>({});
  const [connectionDetails, setConnectionDetails] = React.useState<Record<string, Array<{ id: string; name: string; kind: string; status: string; endpointUrl: string }>>>({});
  const [expandedAppId, setExpandedAppId] = React.useState<string | null>(null);
  const [testingConnectionId, setTestingConnectionId] = React.useState<string | null>(null);
  const [deletingConnectionId, setDeletingConnectionId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [marketplaceRes, installedRes] = await Promise.all([
        authFetch("/v1/apps/marketplace", { cache: "no-store" }),
        authFetch("/v1/apps/installed", { cache: "no-store" }),
      ]);
      if (!marketplaceRes.ok || !installedRes.ok) throw new Error("marketplace-load-failed");
      const marketplace = await marketplaceRes.json() as { apps?: MarketplaceApp[] };
      const installed = await installedRes.json() as { installations?: AppInstallationRecord[] };
      const nextApps = Array.isArray(marketplace.apps) ? marketplace.apps : [];
      const nextInstallations = Array.isArray(installed.installations) ? installed.installations : [];
      setApps(nextApps);
      setInstallations(nextInstallations);
      const connected = await Promise.all(nextInstallations.filter((item) => item.enabled).map(async (item) => {
        try {
          const response = await authFetch(`/v1/apps/${encodeURIComponent(item.appId)}/connections`, { cache: "no-store" });
          if (!response.ok) return [item.appId, []] as const;
          const payload = await response.json() as { connections?: Array<{ id: string; name: string; kind: string; status: string; endpointUrl: string }> };
          return [item.appId, Array.isArray(payload.connections) ? payload.connections : []] as const;
        } catch {
          return [item.appId, []] as const;
        }
      }));
      setConnectionDetails(Object.fromEntries(connected));
      setConnectionCounts(Object.fromEntries(connected.map(([appId, items]) => [appId, items.length])));
    } catch {
      toast.error(isAr ? "تعذر تحميل سوق التطبيقات." : "Unable to load the apps marketplace.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => { void load(); }, [load]);

  const installedIds = React.useMemo(
    () => new Set(installations.filter((item) => item.enabled).map((item) => item.appId)),
    [installations],
  );
  const categories = React.useMemo(() => [...new Set(apps.map((app) => app.category).filter(Boolean))].sort(), [apps]);
  const filteredApps = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return apps.filter((app) => {
      const installed = installedIds.has(app.id);
      const matchesStatus = statusFilter === "all" || (statusFilter === "installed" ? installed : !installed);
      const matchesCategory = categoryFilter === "all" || app.category === categoryFilter;
      const matchesQuery = !needle || [app.name, app.publisher, app.category, app.description, ...app.capabilities]
        .join(" ").toLowerCase().includes(needle);
      return matchesStatus && matchesCategory && matchesQuery;
    });
  }, [apps, categoryFilter, installedIds, query, statusFilter]);

  const toggleInstall = async (app: MarketplaceApp, currentlyInstalled: boolean) => {
    setBusyAppId(app.id);
    try {
      const response = await authFetch(
        currentlyInstalled ? `/v1/apps/${encodeURIComponent(app.id)}` : `/v1/apps/${encodeURIComponent(app.id)}/install`,
        { method: currentlyInstalled ? "DELETE" : "POST" },
      );
      if (!response.ok) throw new Error("marketplace-action-failed");
      toast.success(currentlyInstalled
        ? (isAr ? "تمت إزالة التطبيق." : "App uninstalled.")
        : (isAr ? "تم تثبيت التطبيق." : "App installed."));
      await load();
    } catch {
      toast.error(isAr ? "تعذر تنفيذ العملية." : "The operation could not be completed.");
    } finally {
      setBusyAppId(null);
    }
  };

  const testConnection = async (connection: { id: string; name: string }) => {
    setTestingConnectionId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}/test`, { method: "POST" });
      const result = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok) throw new Error(result.message ?? "connection-test-failed");
      if (result.ok) toast.success(`${connection.name}: ${result.message ?? (isAr ? "الاتصال يعمل." : "Connection is healthy.")}`);
      else toast.error(`${connection.name}: ${result.message ?? (isAr ? "فشل اختبار الاتصال." : "Connection test failed.")}`);
      await load();
    } catch {
      toast.error(isAr ? "تعذر اختبار الاتصال." : "Unable to test the connection.");
    } finally {
      setTestingConnectionId(null);
    }
  };
  const deleteConnection = async (connection: { id: string; name: string }) => {
    const confirmed = window.confirm(isAr
      ? `هل تريد إزالة اتصال "${connection.name}"؟ لا يمكن التراجع عن هذا الإجراء.`
      : `Remove the "${connection.name}" connection? This cannot be undone.`);
    if (!confirmed) return;
    setDeletingConnectionId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("connection-delete-failed");
      toast.success(isAr ? "تمت إزالة الاتصال." : "Connection removed.");
      await load();
    } catch {
      toast.error(isAr ? "تعذر إزالة الاتصال." : "Unable to remove the connection.");
    } finally {
      setDeletingConnectionId(null);
    }
  };

  const installedCount = apps.filter((app) => installedIds.has(app.id)).length;

  return (
    <section className="space-y-5" dir={isAr ? "rtl" : "ltr"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Store className="size-5 text-primary" aria-hidden="true" />
            <h2 className="text-xl font-semibold">{isAr ? "سوق تطبيقات MyShell" : "MyShell Apps Marketplace"}</h2>
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {isAr
              ? "ثبّت التطبيقات مرة واحدة، ثم أضف اتصالات وحسابات متعددة باستخدام API أو MCP وطرق المصادقة المناسبة."
              : "Install apps once, then add multiple accounts and connections using API, MCP, and the authentication method each provider supports."}
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <Check className="size-4 text-emerald-600" />
          <span>{isAr ? "التطبيقات المثبتة" : "Installed apps"}: <strong>{installedCount}</strong> / {apps.length}</span>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder={isAr ? "ابحث عن تطبيق أو قدرة..." : "Search apps or capabilities..."}
          className="min-h-11 ps-9" />
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={isAr ? "تصفية التطبيقات" : "Filter apps"}>
        {([["all", isAr ? "الكل" : "All", apps.length], ["installed", isAr ? "مثبّتة" : "Installed", installedCount], ["available", isAr ? "غير مثبّتة" : "Available", apps.length - installedCount]] as const).map(([value, label, count]) => (
          <Button key={value} type="button" size="sm" variant={statusFilter === value ? "default" : "outline"}
            aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
            {label}<span className="ms-2 rounded-full bg-background/20 px-1.5 py-0.5 text-[10px] tabular-nums">{count}</span>
          </Button>
        ))}
        <span className="ms-auto text-xs text-muted-foreground" aria-live="polite">
          {isAr ? `عرض ${filteredApps.length} من ${apps.length}` : `Showing ${filteredApps.length} of ${apps.length}`}
        </span>
      </div>

      {categories.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={isAr ? "فئات التطبيقات" : "App categories"}>
          <Button type="button" size="sm" variant={categoryFilter === "all" ? "secondary" : "ghost"}
            aria-pressed={categoryFilter === "all"} onClick={() => setCategoryFilter("all")}>
            {isAr ? "كل الفئات" : "All categories"}
          </Button>
          {categories.map((category) => (
            <Button key={category} type="button" size="sm" variant={categoryFilter === category ? "secondary" : "ghost"}
              aria-pressed={categoryFilter === category} onClick={() => setCategoryFilter(category)}>
              {category}
            </Button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-52 animate-pulse rounded-xl border bg-muted/30" />
          ))}
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {isAr ? "لا توجد تطبيقات مطابقة لبحثك." : "No apps match your search."}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredApps.map((app) => {
            const Icon = APP_ICONS[app.id] ?? Package;
            const installed = installedIds.has(app.id);
            return (
              <Card key={app.id} className="flex min-w-0 flex-col">
                <CardHeader className="space-y-3 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex size-11 items-center justify-center rounded-xl border bg-muted/40">
                      <Icon className="size-6" aria-hidden="true" />
                    </div>
                    {installed && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        <Check className="size-3" /> {isAr ? "مثبّت" : "Installed"}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <CardTitle className="text-base">{app.name}</CardTitle>
                    <p className="text-[11px] text-muted-foreground">{app.publisher} · {app.category}</p>
                    <CardDescription className="min-h-10 text-xs leading-5">{app.description}</CardDescription>
                    {installed && (
                      <p className="text-xs text-muted-foreground">
                        {isAr ? "الحسابات والاتصالات" : "Accounts & connections"}: <strong className="text-foreground tabular-nums">{connectionCounts[app.id] ?? 0}</strong>
                      </p>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="mt-auto space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {app.protocols.map((protocol) => (
                      <span key={protocol} className="rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase">{protocol}</span>
                    ))}
                    {app.authMethods.map((method) => (
                      <span key={method} className="rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                        {method === "bearer-token" ? "Token" : method === "api-key" ? "API Key" : method.toUpperCase()}
                      </span>
                    ))}
                    {(app.plannedAuthMethods ?? []).map((method) => (
                      <span key={method} className="rounded-md border border-dashed px-2 py-0.5 text-[10px] text-muted-foreground">
                        {method.toUpperCase()} · {isAr ? "قريباً" : "Coming soon"}
                      </span>
                    ))}
                  </div>
                  {installed && (
                    <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                      <button type="button" className="flex min-h-8 w-full items-center justify-between gap-2 text-start text-xs font-medium"
                        aria-expanded={expandedAppId === app.id}
                        onClick={() => setExpandedAppId((current) => current === app.id ? null : app.id)}>
                        <span>{isAr ? "إدارة الاتصالات والحسابات" : "Manage accounts & connections"}</span>
                        <span className="text-muted-foreground">{expandedAppId === app.id ? "−" : "+"}</span>
                      </button>
                      {expandedAppId === app.id && (
                        <div className="space-y-2 border-t pt-2">
                          {(connectionDetails[app.id] ?? []).length === 0 ? (
                            <p className="text-xs text-muted-foreground">{isAr ? "لا توجد اتصالات بعد. أضف اتصالاً من مركز الخدمات." : "No connections yet. Add one from the Services Hub."}</p>
                          ) : (connectionDetails[app.id] ?? []).map((connection) => (
                            <div key={connection.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">{connection.name}</p>
                                <p className="truncate text-muted-foreground">{connection.kind} · {connection.status}</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <Button type="button" size="sm" variant="ghost" disabled={testingConnectionId === connection.id} onClick={() => void testConnection(connection)}>
                                  <Activity className="me-1 size-3.5" />
                                  {testingConnectionId === connection.id ? (isAr ? "اختبار..." : "Testing...") : (isAr ? "اختبار" : "Test")}
                                </Button>
                                <Button type="button" size="sm" variant="outline" onClick={() => { window.location.href = `/services?appId=${encodeURIComponent(app.id)}&edit=${encodeURIComponent(connection.id)}`; }}>
                                  {isAr ? "تعديل" : "Edit"}
                                </Button>
                                <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive"
                                  disabled={deletingConnectionId === connection.id}
                                  onClick={() => void deleteConnection(connection)}>
                                  {deletingConnectionId === connection.id ? (isAr ? "إزالة..." : "Removing...") : (isAr ? "إزالة" : "Remove")}
                                </Button>
                              </div>
                            </div>
                          ))}
                          <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => { window.location.href = `/services?appId=${encodeURIComponent(app.id)}`; }}>
                            {isAr ? "فتح مركز الخدمات" : "Open Services Hub"}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5" aria-label={isAr ? "قدرات التطبيق" : "App capabilities"}>
                    {app.capabilities.map((capability) => (
                      <span key={capability} className="max-w-full rounded-md bg-muted/60 px-2 py-1 text-[10px] text-muted-foreground">{capability}</span>
                    ))}
                  </div>
                  <Button className="w-full" variant={installed ? "outline" : "default"}
                    disabled={busyAppId === app.id} onClick={() => void toggleInstall(app, installed)}>
                    {busyAppId === app.id
                      ? (isAr ? "جارٍ التنفيذ..." : "Working...")
                      : installed
                        ? <><Unplug className="me-2 size-4" />{isAr ? "إزالة التثبيت" : "Uninstall"}</>
                        : <><ArrowUpRight className="me-2 size-4" />{isAr ? "تثبيت التطبيق" : "Install app"}</>}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}
