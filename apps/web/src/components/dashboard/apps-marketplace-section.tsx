"use client";

import * as React from "react";
import type {
  AppActionDefinition,
  AppInstallationRecord,
  AppManifestRecord,
} from "@myshell/contracts";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  Check,
  Cloud,
  Code2,
  Copy,
  GitBranch,
  MessageSquare,
  Network,
  Package,
  Play,
  Search,
  Trash2,
  Unplug,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type MarketplaceApp = AppManifestRecord & { installed: boolean; actionsCount?: number };

interface LinkedConnection {
  id: string;
  name: string;
  kind: string;
  status: string;
  endpointUrl: string;
}

interface ActionRunResult {
  ok: boolean;
  allowed: boolean;
  reason: string;
  executionMode?: string;
  httpStatus?: number;
  output?: string;
  redactedCount: number;
}

const APP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  github: Code2,
  coolify: Cloud,
  docker: Boxes,
  gitlab: GitBranch,
  slack: MessageSquare,
  "generic-rest": Network,
  "generic-mcp": Package,
};

function formatAuthMethod(method: string): string {
  if (method === "bearer-token") return "Bearer Token";
  if (method === "api-key") return "API Key";
  if (method === "oauth2") return "OAuth 2.0";
  if (method === "basic") return "Basic Auth";
  return "No Auth";
}

function formatJsonIfPossible(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function AppsMarketplaceSection() {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const router = useRouter();

  const [apps, setApps] = React.useState<MarketplaceApp[]>([]);
  const [installations, setInstallations] = React.useState<AppInstallationRecord[]>([]);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "installed" | "available">("all");
  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [loading, setLoading] = React.useState(true);
  const [busyAppId, setBusyAppId] = React.useState<string | null>(null);
  const [connectionCounts, setConnectionCounts] = React.useState<Record<string, number>>({});
  const [connectionDetails, setConnectionDetails] = React.useState<Record<string, LinkedConnection[]>>({});
  const [expandedAppId, setExpandedAppId] = React.useState<string | null>(null);
  const [testingConnectionId, setTestingConnectionId] = React.useState<string | null>(null);

  // Confirm-delete dialog (replaces window.confirm for iframe compatibility)
  const [pendingDelete, setPendingDelete] = React.useState<LinkedConnection | null>(null);
  const [deletingConnection, setDeletingConnection] = React.useState(false);

  // Provider Action Runner dialog state
  const [runnerApp, setRunnerApp] = React.useState<MarketplaceApp | null>(null);
  const [runnerActions, setRunnerActions] = React.useState<AppActionDefinition[]>([]);
  const [runnerLoading, setRunnerLoading] = React.useState(false);
  const [selectedActionId, setSelectedActionId] = React.useState("");
  const [selectedConnectionId, setSelectedConnectionId] = React.useState("");
  const [actionParams, setActionParams] = React.useState<Record<string, string>>({});
  const [runningAction, setRunningAction] = React.useState(false);
  const [actionResult, setActionResult] = React.useState<ActionRunResult | null>(null);
  const [copiedOutput, setCopiedOutput] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [marketplaceRes, installedRes] = await Promise.all([
        authFetch("/v1/apps/marketplace", { cache: "no-store" }),
        authFetch("/v1/apps/installed", { cache: "no-store" }),
      ]);
      if (!marketplaceRes.ok || !installedRes.ok) throw new Error("marketplace-load-failed");
      const marketplace = (await marketplaceRes.json()) as { apps?: MarketplaceApp[] };
      const installed = (await installedRes.json()) as { installations?: AppInstallationRecord[] };
      const nextApps = Array.isArray(marketplace.apps) ? marketplace.apps : [];
      const nextInstallations = Array.isArray(installed.installations) ? installed.installations : [];
      setApps(nextApps);
      setInstallations(nextInstallations);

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
      setConnectionDetails(Object.fromEntries(connected));
      setConnectionCounts(Object.fromEntries(connected.map(([appId, items]) => [appId, items.length])));
    } catch {
      toast.error(isAr ? "تعذر تحميل سوق التطبيقات." : "Unable to load the apps marketplace.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const installedIds = React.useMemo(
    () => new Set(installations.filter((item) => item.enabled).map((item) => item.appId)),
    [installations],
  );
  const categories = React.useMemo(
    () => [...new Set(apps.map((app) => app.category).filter(Boolean))].sort(),
    [apps],
  );
  const filteredApps = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return apps.filter((app) => {
      const installed = installedIds.has(app.id);
      const matchesStatus =
        statusFilter === "all" || (statusFilter === "installed" ? installed : !installed);
      const matchesCategory = categoryFilter === "all" || app.category === categoryFilter;
      const matchesQuery =
        !needle ||
        [app.name, app.publisher, app.category, app.description, ...app.capabilities]
          .join(" ")
          .toLowerCase()
          .includes(needle);
      return matchesStatus && matchesCategory && matchesQuery;
    });
  }, [apps, categoryFilter, installedIds, query, statusFilter]);

  const toggleInstall = async (app: MarketplaceApp, currentlyInstalled: boolean) => {
    setBusyAppId(app.id);
    try {
      const response = await authFetch(
        currentlyInstalled
          ? `/v1/apps/${encodeURIComponent(app.id)}`
          : `/v1/apps/${encodeURIComponent(app.id)}/install`,
        { method: currentlyInstalled ? "DELETE" : "POST" },
      );
      if (!response.ok) throw new Error("marketplace-action-failed");
      toast.success(
        currentlyInstalled
          ? isAr ? "تمت إزالة التطبيق." : "App uninstalled."
          : isAr ? "تم تثبيت التطبيق." : "App installed.",
      );
      await load();
    } catch {
      toast.error(isAr ? "تعذر تنفيذ العملية." : "The operation could not be completed.");
    } finally {
      setBusyAppId(null);
    }
  };

  const testConnection = async (connection: LinkedConnection) => {
    setTestingConnectionId(connection.id);
    try {
      const response = await authFetch(`/v1/services/${encodeURIComponent(connection.id)}/test`, {
        method: "POST",
      });
      const result = (await response.json()) as { ok?: boolean; message?: string };
      if (!response.ok) throw new Error(result.message ?? "connection-test-failed");
      if (result.ok) {
        toast.success(
          `${connection.name}: ${result.message ?? (isAr ? "الاتصال يعمل." : "Connection is healthy.")}`,
        );
      } else {
        toast.error(
          `${connection.name}: ${result.message ?? (isAr ? "فشل اختبار الاتصال." : "Connection test failed.")}`,
        );
      }
      await load();
    } catch {
      toast.error(isAr ? "تعذر اختبار الاتصال." : "Unable to test the connection.");
    } finally {
      setTestingConnectionId(null);
    }
  };

  const confirmDeleteConnection = async () => {
    if (!pendingDelete) return;
    setDeletingConnection(true);
    try {
      const response = await authFetch(
        `/v1/services/${encodeURIComponent(pendingDelete.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error("connection-delete-failed");
      toast.success(isAr ? "تمت إزالة الاتصال." : "Connection removed.");
      setPendingDelete(null);
      await load();
    } catch {
      toast.error(isAr ? "تعذر إزالة الاتصال." : "Unable to remove the connection.");
    } finally {
      setDeletingConnection(false);
    }
  };

  const openActionRunner = async (app: MarketplaceApp) => {
    setRunnerApp(app);
    setRunnerActions([]);
    setSelectedActionId("");
    setActionParams({});
    setActionResult(null);
    const linked = connectionDetails[app.id] ?? [];
    setSelectedConnectionId(linked[0]?.id ?? "");
    setRunnerLoading(true);
    try {
      const res = await authFetch(`/v1/apps/${encodeURIComponent(app.id)}/actions`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("actions-load-failed");
      const data = (await res.json()) as { actions?: AppActionDefinition[] };
      const list = Array.isArray(data.actions) ? data.actions : [];
      setRunnerActions(list);
      setSelectedActionId(list[0]?.id ?? "");
    } catch {
      toast.error(isAr ? "تعذر تحميل إجراءات التطبيق." : "Unable to load provider actions.");
    } finally {
      setRunnerLoading(false);
    }
  };

  const activeAction = React.useMemo(
    () => runnerActions.find((item) => item.id === selectedActionId) ?? null,
    [runnerActions, selectedActionId],
  );

  const runSelectedAction = async () => {
    if (!runnerApp || !activeAction) return;
    if (!selectedConnectionId) {
      toast.error(
        isAr
          ? "اختر اتصالاً مربوطاً بهذا التطبيق أولاً."
          : "Select a linked connection for this app first.",
      );
      return;
    }
    setRunningAction(true);
    setActionResult(null);
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(runnerApp.id)}/actions/${encodeURIComponent(activeAction.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            connectionId: selectedConnectionId,
            params: actionParams,
          }),
        },
      );
      const data = (await res.json()) as ActionRunResult & { error?: string };
      if (!res.ok) {
        setActionResult({
          ok: false,
          allowed: false,
          reason: data.error ?? `HTTP ${res.status}`,
          redactedCount: 0,
        });
        toast.error(data.error ?? (isAr ? "تعذر تنفيذ الإجراء." : "Action failed."));
        return;
      }
      setActionResult(data);
      if (data.ok) {
        toast.success(
          isAr
            ? `اكتمل الإجراء (${data.executionMode ?? "direct"}).`
            : `Action completed (${data.executionMode ?? "direct"}).`,
        );
      } else {
        toast.error(data.reason || (isAr ? "فشل الإجراء." : "Action returned an error."));
      }
    } catch {
      toast.error(isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setRunningAction(false);
    }
  };

  const installedCount = apps.filter((app) => installedIds.has(app.id)).length;
  const runnerConnections = runnerApp ? connectionDetails[runnerApp.id] ?? [] : [];

  return (
    <section className="space-y-4" dir={dir}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>
            {isAr ? "التطبيقات المثبتة" : "Installed apps"}:{" "}
            <strong className="font-semibold text-foreground tabular-nums">
              {installedCount} / {apps.length}
            </strong>
          </span>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {isAr
            ? `عرض ${filteredApps.length} من ${apps.length}`
            : `Showing ${filteredApps.length} of ${apps.length}`}
        </span>
      </div>

      <div className="relative">
        <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={isAr ? "ابحث عن تطبيق أو قدرة..." : "Search apps or capabilities..."}
          className="min-h-11 ps-9"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={isAr ? "تصفية التطبيقات" : "Filter apps"}>
        {([
          ["all", isAr ? "الكل" : "All", apps.length],
          ["installed", isAr ? "مثبّتة" : "Installed", installedCount],
          ["available", isAr ? "غير مثبّتة" : "Available", apps.length - installedCount],
        ] as const).map(([value, label, count]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={statusFilter === value ? "default" : "outline"}
            aria-pressed={statusFilter === value}
            onClick={() => setStatusFilter(value)}
            className="min-h-[38px]"
          >
            <span>{label}</span>
            <span className="ms-1.5 font-mono text-xs opacity-80 tabular-nums">{count}</span>
          </Button>
        ))}
      </div>

      {categories.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={isAr ? "فئات التطبيقات" : "App categories"}>
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "all" ? "secondary" : "ghost"}
            aria-pressed={categoryFilter === "all"}
            onClick={() => setCategoryFilter("all")}
          >
            {isAr ? "كل الفئات" : "All categories"}
          </Button>
          {categories.map((category) => (
            <Button
              key={category}
              type="button"
              size="sm"
              variant={categoryFilter === category ? "secondary" : "ghost"}
              aria-pressed={categoryFilter === category}
              onClick={() => setCategoryFilter(category)}
            >
              {category}
            </Button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-56 animate-pulse rounded-xl border bg-muted/30" />
          ))}
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {isAr ? "لا توجد تطبيقات مطابقة لبحثك." : "No apps match your search."}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredApps.map((app) => {
            const Icon = APP_ICONS[app.id] ?? Package;
            const installed = installedIds.has(app.id);
            const actionsCount = app.actionsCount ?? 0;
            const protocolText = app.protocols.map((p) => p.toUpperCase()).join(" / ");
            const authText = app.authMethods.map(formatAuthMethod).join(" · ");
            const linkedCount = connectionCounts[app.id] ?? 0;

            return (
              <Card key={app.id} className="flex min-w-0 flex-col shadow-none">
                <CardHeader className="space-y-3 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex size-10 items-center justify-center rounded-lg border bg-muted/40">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    {installed && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <Check className="size-3.5" aria-hidden="true" />
                        {isAr ? "مثبّت" : "Installed"}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <CardTitle className="text-base">{app.name}</CardTitle>
                    <p className="text-xs text-muted-foreground">
                      <span dir="ltr" className="font-medium">{protocolText}</span> · {app.category}
                      {actionsCount > 0 ? ` · ${actionsCount} ${isAr ? "إجراءات" : "actions"}` : ""}
                    </p>
                    <CardDescription
                      dir="ltr"
                      className="min-h-10 text-xs leading-5 rtl:text-right ltr:text-left"
                    >
                      {app.description}
                    </CardDescription>
                  </div>
                </CardHeader>

                <CardContent className="mt-auto space-y-3">
                  <div className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
                    <div>
                      {isAr ? "المصادقة:" : "Auth:"}{" "}
                      <span dir="ltr" className="text-foreground">{authText}</span>
                    </div>
                    {app.plannedAuthMethods && app.plannedAuthMethods.length > 0 && (
                      <div>
                        {isAr ? "قريباً:" : "Planned:"}{" "}
                        <span dir="ltr">
                          {app.plannedAuthMethods.map(formatAuthMethod).join(" · ")}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0">{isAr ? "القدرات:" : "Capabilities:"}</span>
                      <span dir="ltr" className="min-w-0 truncate font-mono text-[11px]">
                        {app.capabilities.slice(0, 3).join(", ")}
                        {app.capabilities.length > 3 ? ` +${app.capabilities.length - 3}` : ""}
                      </span>
                    </div>
                  </div>

                  {installed && (
                    <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                      <button
                        type="button"
                        className="flex min-h-8 w-full items-center justify-between gap-2 text-start text-xs font-medium"
                        aria-expanded={expandedAppId === app.id}
                        onClick={() =>
                          setExpandedAppId((current) => (current === app.id ? null : app.id))
                        }
                      >
                        <span>
                          {isAr
                            ? `الاتصالات المربوطة (${linkedCount})`
                            : `Linked connections (${linkedCount})`}
                        </span>
                        <span className="text-muted-foreground" aria-hidden="true">
                          {expandedAppId === app.id ? "−" : "+"}
                        </span>
                      </button>

                      {expandedAppId === app.id && (
                        <div className="space-y-2 border-t pt-2">
                          {(connectionDetails[app.id] ?? []).length === 0 ? (
                            <p className="text-xs text-muted-foreground">
                              {isAr
                                ? "لا توجد اتصالات بعد. أضف اتصالاً من مركز الخدمات."
                                : "No connections yet. Add one from the Services Hub."}
                            </p>
                          ) : (
                            (connectionDetails[app.id] ?? []).map((connection) => (
                              <div
                                key={connection.id}
                                className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="truncate font-medium">{connection.name}</p>
                                  <p dir="ltr" className="truncate text-[11px] text-muted-foreground rtl:text-right ltr:text-left">
                                    {connection.kind} · {connection.status}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={testingConnectionId === connection.id}
                                    onClick={() => void testConnection(connection)}
                                    className="h-8 px-2"
                                  >
                                    <Activity className="size-3.5" aria-hidden="true" />
                                    <span className="sr-only sm:not-sr-only sm:ms-1">
                                      {testingConnectionId === connection.id
                                        ? isAr ? "فحص..." : "Testing"
                                        : isAr ? "فحص" : "Test"}
                                    </span>
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 px-2"
                                    onClick={() =>
                                      router.push(
                                        `/services?appId=${encodeURIComponent(app.id)}&edit=${encodeURIComponent(connection.id)}`,
                                      )
                                    }
                                  >
                                    {isAr ? "تعديل" : "Edit"}
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2 text-destructive hover:text-destructive"
                                    aria-label={isAr ? `إزالة ${connection.name}` : `Remove ${connection.name}`}
                                    onClick={() => setPendingDelete(connection)}
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
                                  </Button>
                                </div>
                              </div>
                            ))
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="w-full"
                            onClick={() =>
                              router.push(`/services?appId=${encodeURIComponent(app.id)}`)
                            }
                          >
                            {isAr ? "إضافة اتصال في مركز الخدمات" : "Add Connection in Proxy Hub"}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {installed && actionsCount > 0 && (
                      <Button
                        type="button"
                        className="flex-1 min-h-[40px]"
                        onClick={() => void openActionRunner(app)}
                      >
                        <Play className="size-4" aria-hidden="true" />
                        <span>{isAr ? "تشغيل الإجراءات" : "Run Actions"}</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      className={installed && actionsCount > 0 ? "min-h-[40px]" : "w-full min-h-[40px]"}
                      variant={installed ? "outline" : "default"}
                      disabled={busyAppId === app.id}
                      onClick={() => void toggleInstall(app, installed)}
                    >
                      {busyAppId === app.id ? (
                        isAr ? "جارٍ التنفيذ..." : "Working..."
                      ) : installed ? (
                        <>
                          <Unplug className="size-4" aria-hidden="true" />
                          <span>{isAr ? "إزالة" : "Uninstall"}</span>
                        </>
                      ) : (
                        <>
                          <ArrowUpRight className="size-4" aria-hidden="true" />
                          <span>{isAr ? "تثبيت التطبيق" : "Install App"}</span>
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Confirm Delete Connection Dialog */}
      <Dialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !deletingConnection) setPendingDelete(null);
        }}
      >
        <DialogContent className="max-w-md" dir={dir}>
          <DialogHeader>
            <DialogTitle>{isAr ? "إزالة اتصال الخدمة" : "Remove Service Connection"}</DialogTitle>
            <DialogDescription>
              {isAr
                ? `هل تريد إزالة الاتصال "${pendingDelete?.name ?? ""}"؟ لا يمكن التراجع عن هذا الإجراء.`
                : `Remove "${pendingDelete?.name ?? ""}"? This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deletingConnection}
              onClick={() => setPendingDelete(null)}
            >
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingConnection}
              onClick={() => void confirmDeleteConnection()}
            >
              {deletingConnection ? (isAr ? "جارٍ الإزالة..." : "Removing...") : isAr ? "إزالة" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Provider Action Runner Dialog */}
      <Dialog
        open={Boolean(runnerApp)}
        onOpenChange={(open) => {
          if (!open && !runningAction) setRunnerApp(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto" dir={dir}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Play className="size-4 text-primary" aria-hidden="true" />
              <span>
                {runnerApp?.name} — {isAr ? "تشغيل إجراءات الموفر" : "Provider Action Runner"}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isAr
                ? "تنفذ الإجراءات عبر الاتصال المربوط مع حقن المفاتيح من الخزنة وتنقيح الأسرار تلقائياً."
                : "Actions execute through the linked Proxy Hub connection with server-side credential injection and output redaction."}
            </DialogDescription>
          </DialogHeader>

          {runnerLoading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {isAr ? "جارٍ تحميل الإجراءات..." : "Loading provider actions..."}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="runner-connection" className="text-xs">
                    {isAr ? "الاتصال المرتبط" : "Linked Connection"}
                  </Label>
                  {runnerConnections.length === 0 ? (
                    <div className="space-y-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                      <p>
                        {isAr
                          ? `لا يوجد اتصال ${runnerApp?.name ?? ""} مربوط بعد.`
                          : `No ${runnerApp?.name ?? ""} connection linked yet.`}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const appId = runnerApp?.id ?? "";
                          setRunnerApp(null);
                          router.push(`/services?appId=${encodeURIComponent(appId)}`);
                        }}
                      >
                        {isAr ? "إضافة اتصال الآن" : "Add Connection"}
                      </Button>
                    </div>
                  ) : (
                    <Select
                      value={selectedConnectionId}
                      onValueChange={(value) => setSelectedConnectionId(value)}
                    >
                      <SelectTrigger id="runner-connection" className="min-h-[40px]">
                        <SelectValue placeholder={isAr ? "اختر اتصالاً" : "Select connection"} />
                      </SelectTrigger>
                      <SelectContent>
                        {runnerConnections.map((conn) => (
                          <SelectItem key={conn.id} value={conn.id}>
                            {conn.name} ({conn.status})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="runner-action" className="text-xs">
                    {isAr ? "الإجراء" : "Action"}
                  </Label>
                  <Select
                    value={selectedActionId}
                    onValueChange={(value) => {
                      setSelectedActionId(value);
                      setActionParams({});
                      setActionResult(null);
                    }}
                  >
                    <SelectTrigger id="runner-action" className="min-h-[40px]">
                      <SelectValue placeholder={isAr ? "اختر إجراءً" : "Select action"} />
                    </SelectTrigger>
                    <SelectContent>
                      {runnerActions.map((act) => (
                        <SelectItem key={act.id} value={act.id}>
                          {isAr ? act.labelAr : act.labelEn}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {activeAction && (
                <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {isAr ? activeAction.descriptionAr : activeAction.descriptionEn}
                    </p>
                    <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                      {activeAction.method} {activeAction.defaultPath}
                    </span>
                  </div>

                  {activeAction.params.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {activeAction.params.map((param) => (
                        <div
                          key={param.key}
                          className={param.multiline ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}
                        >
                          <Label htmlFor={`param-${param.key}`} className="text-xs">
                            {isAr ? param.labelAr : param.labelEn}
                            {param.required ? " *" : ""}
                          </Label>
                          {param.multiline ? (
                            <textarea
                              id={`param-${param.key}`}
                              value={actionParams[param.key] ?? ""}
                              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                                setActionParams((prev) => ({
                                  ...prev,
                                  [param.key]: e.target.value,
                                }))
                              }
                              placeholder={param.placeholder}
                              rows={3}
                              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            />
                          ) : (
                            <Input
                              id={`param-${param.key}`}
                              dir="ltr"
                              value={actionParams[param.key] ?? ""}
                              onChange={(e) =>
                                setActionParams((prev) => ({
                                  ...prev,
                                  [param.key]: e.target.value,
                                }))
                              }
                              placeholder={param.placeholder}
                              className="min-h-[40px]"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {actionResult && (
                <div className="space-y-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          actionResult.ok
                            ? "font-semibold text-emerald-700 dark:text-emerald-400"
                            : "font-semibold text-destructive"
                        }
                      >
                        {actionResult.ok
                          ? isAr ? "نجح التنفيذ" : "Success"
                          : isAr ? "تعذر التنفيذ" : "Failed"}
                      </span>
                      {actionResult.httpStatus !== undefined && (
                        <span dir="ltr" className="font-mono text-muted-foreground tabular-nums">
                          HTTP {actionResult.httpStatus}
                        </span>
                      )}
                      {actionResult.executionMode && (
                        <span dir="ltr" className="font-mono text-muted-foreground">
                          {actionResult.executionMode}
                        </span>
                      )}
                      {actionResult.redactedCount > 0 && (
                        <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                          {actionResult.redactedCount} {isAr ? "أسرار منقّحة" : "redacted"}
                        </span>
                      )}
                    </div>
                    {actionResult.output && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={async () => {
                          await navigator.clipboard.writeText(actionResult.output ?? "").catch(() => {});
                          setCopiedOutput(true);
                          setTimeout(() => setCopiedOutput(false), 1500);
                        }}
                      >
                        {copiedOutput ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        <span className="ms-1">{copiedOutput ? (isAr ? "نُسخ" : "Copied") : (isAr ? "نسخ" : "Copy")}</span>
                      </Button>
                    )}
                  </div>
                  <pre
                    dir="ltr"
                    className="max-h-72 overflow-auto rounded-md bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words"
                  >
                    {actionResult.output
                      ? formatJsonIfPossible(actionResult.output)
                      : actionResult.reason}
                  </pre>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={runningAction}
              onClick={() => setRunnerApp(null)}
            >
              {isAr ? "إغلاق" : "Close"}
            </Button>
            <Button
              type="button"
              disabled={runningAction || !activeAction || !selectedConnectionId}
              onClick={() => void runSelectedAction()}
            >
              <Play className="size-4" aria-hidden="true" />
              <span>{runningAction ? (isAr ? "جارٍ التنفيذ..." : "Running...") : isAr ? "تنفيذ الآن" : "Execute Action"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
