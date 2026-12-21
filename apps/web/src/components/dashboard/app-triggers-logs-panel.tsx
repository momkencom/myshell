"use client";

import * as React from "react";
import type {
  AppAccountRecord,
  AppExecutionLogRecord,
  AppWebhookTriggerRecord,
  OperationRisk,
} from "@myshell/contracts";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import { toast } from "sonner";
import { AppLogo } from "@/components/dashboard/app-logo";
import type { MarketplaceApp } from "@/components/dashboard/app-detail-sheet";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface AccountsManagerProps {
  apps: MarketplaceApp[];
  accounts: AppAccountRecord[];
  onRefreshData: () => Promise<void>;
  onReconnectApp: (app: MarketplaceApp) => void;
  onRequestDeleteAccount: (account: AppAccountRecord) => void;
}

const RISK_OPTIONS: Array<{ id: OperationRisk; en: string; ar: string }> = [
  { id: "read", en: "Read", ar: "قراءة" },
  { id: "write", en: "Write", ar: "كتابة" },
  { id: "destructive", en: "Destructive", ar: "حذف/خطر" },
];

export function AppAccountsManagerPanel({
  apps,
  accounts,
  onRefreshData,
  onReconnectApp,
  onRequestDeleteAccount,
}: AccountsManagerProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const appById = React.useMemo(
    () => Object.fromEntries(apps.map((app) => [app.id, app])),
    [apps],
  );

  const handleRefreshToken = async (account: AppAccountRecord) => {
    setBusyId(`refresh:${account.id}`);
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(account.appId)}/accounts/${encodeURIComponent(account.id)}/refresh`,
        { method: "POST" },
      );
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (data.ok) {
        toast.success(isAr ? "تم تحديث رمز OAuth بنجاح." : "OAuth token refreshed.");
      } else {
        toast.error(data.message || (isAr ? "تعذر تحديث الرمز." : "Unable to refresh token."));
      }
      await onRefreshData();
    } catch {
      toast.error(isAr ? "تعذر تحديث الرمز." : "Unable to refresh token.");
    } finally {
      setBusyId(null);
    }
  };

  const handlePatchPermissions = async (
    account: AppAccountRecord,
    patch: {
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
    },
  ) => {
    setBusyId(`perm:${account.id}`);
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(account.appId)}/accounts/${encodeURIComponent(account.id)}/permissions`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      if (!res.ok) throw new Error("perm-update-failed");
      toast.success(isAr ? "تم تحديث صلاحيات MCP." : "MCP permissions updated.");
      await onRefreshData();
    } catch {
      toast.error(isAr ? "تعذر حفظ الصلاحيات." : "Unable to save permissions.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleRisk = (
    account: AppAccountRecord,
    listKey: "allowedRisks" | "requireApprovalFor",
    risk: OperationRisk,
  ) => {
    const current = account[listKey] ?? [];
    const next = current.includes(risk)
      ? current.filter((item) => item !== risk)
      : [...current, risk];
    void handlePatchPermissions(account, { [listKey]: next });
  };

  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
        <KeyRound className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
        <p className="text-sm font-semibold text-foreground">
          {isAr ? "لا توجد حسابات مرتبطة بعد" : "No connected accounts yet"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {isAr
            ? "افتح تبويب المتجر واربط GitHub أو GitLab أو Slack أو أي أداة عبر OAuth أو رمز وصول."
            : "Connect GitHub, GitLab, Slack, or any toolkit from the Marketplace tab via OAuth or token."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" dir={dir}>
      {accounts.map((acc) => {
        const app = appById[acc.appId];
        const needsReconnect = Boolean(acc.needsReconnect || acc.status === "expired" || acc.status === "error");
        return (
          <div
            key={acc.id}
            className="rounded-xl border border-border bg-card p-4 transition-colors"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {acc.avatarUrl && acc.avatarUrl.startsWith("http") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={acc.avatarUrl}
                    alt={acc.accountLabel}
                    referrerPolicy="no-referrer"
                    className="h-9 w-9 shrink-0 rounded-lg border border-border object-cover"
                  />
                ) : (
                  <AppLogo
                    id={acc.appId}
                    name={app?.name ?? acc.appId}
                    icon={app?.icon}
                    logoUrl={app?.logoUrl}
                    size="sm"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-foreground">{acc.accountLabel}</p>
                    <span className="text-xs text-muted-foreground">{app?.name ?? acc.appId}</span>
                    <span
                      className={
                        needsReconnect
                          ? "text-xs font-medium text-amber-600 dark:text-amber-400"
                          : acc.status === "healthy"
                            ? "text-xs font-medium text-emerald-600 dark:text-emerald-400"
                            : "text-xs text-muted-foreground"
                      }
                    >
                      {acc.status}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {acc.authMethod === "oauth2" ? "OAuth 2.0" : isAr ? "رمز وصول" : "Token"}
                    {acc.tokenMasked ? ` · ${acc.tokenMasked}` : ""}
                    {acc.expiresAt
                      ? ` · ${isAr ? "ينتهي" : "exp"} ${new Date(acc.expiresAt).toLocaleDateString()}`
                      : ""}
                    {acc.hasRefreshToken
                      ? ` · ${isAr ? "تحديث تلقائي مفعل" : "auto-refresh ready"}`
                      : ""}
                  </p>
                  {acc.lastStatusMessage && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{acc.lastStatusMessage}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {needsReconnect && app && (
                  <Button
                    size="sm"
                    onClick={() => onReconnectApp(app)}
                    className="h-8 gap-1.5 bg-amber-600 text-xs text-white hover:bg-amber-700"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {isAr ? "إعادة الربط" : "Reconnect"}
                  </Button>
                )}
                {acc.authMethod === "oauth2" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyId === `refresh:${acc.id}`}
                    onClick={() => void handleRefreshToken(acc)}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busyId === `refresh:${acc.id}` ? "animate-spin" : ""}`} />
                    {isAr ? "تحديث الرمز" : "Refresh"}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onRequestDeleteAccount(acc)}
                  className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                  aria-label={isAr ? "فصل الحساب" : "Disconnect account"}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="mt-4 grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-3">
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {isAr ? "كشف عبر MCP" : "MCP Discovery"}
                </p>
                <button
                  type="button"
                  disabled={busyId === `perm:${acc.id}`}
                  onClick={() => void handlePatchPermissions(acc, { mcpEnabled: !acc.mcpEnabled })}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    acc.mcpEnabled
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-border bg-muted/40 text-muted-foreground"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {acc.mcpEnabled
                    ? isAr
                      ? "مفعل لوكلاء AI"
                      : "Exposed to AI"
                    : isAr
                      ? "معطل لوكلاء AI"
                      : "Hidden from AI"}
                </button>
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {isAr ? "الصلاحيات المسموحة" : "Allowed Tool Risks"}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {RISK_OPTIONS.map((opt) => {
                    const active = acc.allowedRisks.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={busyId === `perm:${acc.id}`}
                        onClick={() => toggleRisk(acc, "allowedRisks", opt.id)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border bg-transparent text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {isAr ? opt.ar : opt.en}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {isAr ? "تتطلب موافقة مسبقة" : "Require Approval For"}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {RISK_OPTIONS.map((opt) => {
                    const active = acc.requireApprovalFor.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={busyId === `perm:${acc.id}`}
                        onClick={() => toggleRisk(acc, "requireApprovalFor", opt.id)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-border bg-transparent text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {isAr ? opt.ar : opt.en}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface TriggersPanelProps {
  apps: MarketplaceApp[];
  onLogCreated: () => void;
}

export function AppTriggersPanel({ apps, onLogCreated }: TriggersPanelProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const [triggers, setTriggers] = React.useState<AppWebhookTriggerRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [creating, setCreating] = React.useState(false);

  const [selectedAppId, setSelectedAppId] = React.useState("github");
  const [eventType, setEventType] = React.useState("issue.opened");
  const [triggerName, setTriggerName] = React.useState("");
  const [revealedSecret, setRevealedSecret] = React.useState<{
    triggerId: string;
    secret: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const loadTriggers = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch("/v1/apps/triggers", { cache: "no-store" });
      if (!res.ok) throw new Error("triggers-load-failed");
      const data = (await res.json()) as { triggers?: AppWebhookTriggerRecord[] };
      setTriggers(Array.isArray(data.triggers) ? data.triggers : []);
    } catch {
      toast.error(isAr ? "تعذر تحميل المحفزات." : "Unable to load triggers.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void loadTriggers();
  }, [loadTriggers]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast.error(isAr ? "تعذر النسخ." : "Unable to copy.");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventType.trim()) return;
    setCreating(true);
    try {
      const res = await authFetch(`/v1/apps/${encodeURIComponent(selectedAppId)}/triggers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: eventType.trim(),
          name: triggerName.trim() || `${selectedAppId}: ${eventType.trim()}`,
        }),
      });
      if (!res.ok) throw new Error("create-failed");
      const data = (await res.json()) as {
        trigger?: AppWebhookTriggerRecord;
        signingSecret?: string;
      };
      if (data.trigger && data.signingSecret) {
        setRevealedSecret({ triggerId: data.trigger.id, secret: data.signingSecret });
      }
      setTriggerName("");
      toast.success(isAr ? "تم إنشاء محفز Webhook." : "Webhook trigger created.");
      await loadTriggers();
    } catch {
      toast.error(isAr ? "تعذر إنشاء المحفز." : "Unable to create trigger.");
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (trigger: AppWebhookTriggerRecord) => {
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(trigger.appId)}/triggers/${encodeURIComponent(trigger.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: !trigger.enabled }),
        },
      );
      if (!res.ok) throw new Error("toggle-failed");
      await loadTriggers();
    } catch {
      toast.error(isAr ? "تعذر تحديث الحالة." : "Unable to update trigger.");
    }
  };

  const handleSimulate = async (trigger: AppWebhookTriggerRecord) => {
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(trigger.appId)}/triggers/${encodeURIComponent(trigger.id)}/simulate`,
        { method: "POST" },
      );
      if (!res.ok) throw new Error("test-failed");
      toast.success(isAr ? "تم إرسال اختبار يدوي للمحفز في السجلات." : "Manual webhook test event logged.");
      await loadTriggers();
      onLogCreated();
    } catch {
      toast.error(isAr ? "تعذر تشغيل اختبار المحفز." : "Unable to run webhook trigger test.");
    }
  };

  const handleDelete = async (trigger: AppWebhookTriggerRecord) => {
    try {
      const res = await authFetch(
        `/v1/apps/${encodeURIComponent(trigger.appId)}/triggers/${encodeURIComponent(trigger.id)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("del-failed");
      toast.success(isAr ? "تم حذف المحفز." : "Trigger deleted.");
      await loadTriggers();
    } catch {
      toast.error(isAr ? "تعذر الحذف." : "Unable to delete trigger.");
    }
  };

  const selectedManifest = apps.find((a) => a.id === selectedAppId);

  return (
    <div className="space-y-4" dir={dir}>
      <form
        onSubmit={handleCreate}
        className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-4 sm:items-end"
      >
        <div className="space-y-1.5">
          <Label className="text-xs">{isAr ? "التطبيق" : "Toolkit"}</Label>
          <Select
            value={selectedAppId}
            onValueChange={(value) => {
              setSelectedAppId(value);
              const nextApp = apps.find((a) => a.id === value);
              if (nextApp?.plannedTriggers?.[0]) {
                setEventType(nextApp.plannedTriggers[0]);
              }
            }}
          >
            <SelectTrigger className="h-9 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {apps.map((app) => (
                <SelectItem key={app.id} value={app.id}>
                  {app.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">{isAr ? "نوع الحدث" : "Event Type"}</Label>
          <Input
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            placeholder={selectedManifest?.plannedTriggers?.[0] ?? "event.created"}
            className="h-9 font-mono text-xs"
            dir="ltr"
          />
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">{isAr ? "اسم وصفي" : "Display Name"}</Label>
          <Input
            value={triggerName}
            onChange={(e) => setTriggerName(e.target.value)}
            placeholder={isAr ? "تنبيهات الإنتاج" : "Production Alerts"}
            className="h-9 text-xs"
          />
        </div>

        <Button type="submit" disabled={creating} className="h-9 gap-1.5 text-xs">
          <Plus className="h-3.5 w-3.5" />
          {isAr ? "إنشاء محفز Webhook" : "Create Trigger"}
        </Button>
      </form>

      {revealedSecret && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
          <p className="font-semibold text-foreground">
            {isAr
              ? "احفظ مفتاح التوقيع (HMAC) الآن — يُعرض مرة واحدة فقط:"
              : "Save your HMAC signing secret now — it is only shown once:"}
          </p>
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px]" dir="ltr">
            <span className="min-w-0 flex-1 truncate">{revealedSecret.secret}</span>
            <button
              type="button"
              onClick={() => void handleCopy("secret", revealedSecret.secret)}
              className="text-muted-foreground hover:text-foreground"
            >
              {copiedKey === "secret" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {isAr
              ? "أرسل الترويسة x-myshell-signature أو x-hub-signature-256 (SHA-256) مع كل طلب."
              : "Send header x-myshell-signature or x-hub-signature-256 (HMAC-SHA256) with inbound POST requests."}
          </p>
        </div>
      )}

      {loading ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          {isAr ? "جاري تحميل المحفزات..." : "Loading triggers..."}
        </p>
      ) : triggers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <Webhook className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-semibold text-foreground">
            {isAr ? "لا توجد محفزات Webhook بعد" : "No webhook triggers configured"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isAr
              ? "أنشئ محفزاً لاستقبال أحداث GitHub أو GitLab أو Coolify الموقعة بـ HMAC."
              : "Create a trigger to receive HMAC-verified events from GitHub, GitLab, or Coolify."}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {triggers.map((trig) => {
            const webhookUrl = `${origin}/webhooks/apps/${trig.id}`;
            return (
              <div key={trig.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-foreground">{trig.name}</p>
                      <span className="font-mono text-xs text-muted-foreground" dir="ltr">
                        {trig.eventType}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          trig.enabled ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                        }`}
                      >
                        {trig.enabled ? (isAr ? "نشط" : "Active") : isAr ? "معطل" : "Paused"}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] text-muted-foreground" dir="ltr">
                      <span className="truncate">{webhookUrl}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(trig.id, webhookUrl)}
                        className="shrink-0 hover:text-foreground"
                        aria-label="Copy webhook URL"
                      >
                        {copiedKey === trig.id ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                      {isAr
                        ? `التشغيلات: ${trig.triggerCount} · السر: ${trig.secretMasked}`
                        : `Events: ${trig.triggerCount} · Secret: ${trig.secretMasked}`}
                      {trig.lastTriggeredAt
                        ? ` · ${new Date(trig.lastTriggeredAt).toLocaleString()}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleSimulate(trig)}
                      className="h-8 gap-1.5 text-xs"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {isAr ? "تجربة" : "Test"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleToggle(trig)}
                      className="h-8 text-xs"
                    >
                      {trig.enabled ? (isAr ? "إيقاف" : "Pause") : isAr ? "تفعيل" : "Enable"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDelete(trig)}
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                      aria-label={isAr ? "حذف المحفز" : "Delete trigger"}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AppExecutionLogsPanel({ refreshSignal }: { refreshSignal: number }) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";
  const [logs, setLogs] = React.useState<AppExecutionLogRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [sourceFilter, setSourceFilter] = React.useState("all");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const loadLogs = React.useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (sourceFilter !== "all") params.set("source", sourceFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      const qs = params.toString();
      const res = await authFetch(`/v1/apps/logs${qs ? `?${qs}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error("logs-load-failed");
      const data = (await res.json()) as { logs?: AppExecutionLogRecord[] };
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch {
      toast.error(isAr ? "تعذر تحميل سجل التنفيذ." : "Unable to load execution logs.");
    } finally {
      setLoading(false);
    }
  }, [isAr, sourceFilter, statusFilter]);

  React.useEffect(() => {
    void loadLogs();
  }, [loadLogs, refreshSignal]);

  return (
    <div className="space-y-3" dir={dir}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sourceFilter} onValueChange={setSourceFilter}>
            <SelectTrigger className="h-9 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{isAr ? "كل المصادر" : "All sources"}</SelectItem>
              <SelectItem value="ui">UI</SelectItem>
              <SelectItem value="mcp">MCP</SelectItem>
              <SelectItem value="webhook">Webhook</SelectItem>
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-9 w-[160px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{isAr ? "كل الحالات" : "All statuses"}</SelectItem>
              <SelectItem value="success">{isAr ? "ناجح" : "Success"}</SelectItem>
              <SelectItem value="error">{isAr ? "خطأ" : "Error"}</SelectItem>
              <SelectItem value="denied">{isAr ? "مرفوض" : "Denied"}</SelectItem>
              <SelectItem value="approval-required">{isAr ? "ينتظر موافقة" : "Approval required"}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button variant="outline" size="sm" onClick={() => void loadLogs()} className="h-9 gap-1.5 text-xs">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {isAr ? "تحديث" : "Refresh"}
        </Button>
      </div>

      {loading ? (
        <p className="py-8 text-center text-xs text-muted-foreground">
          {isAr ? "جاري تحميل السجلات..." : "Loading logs..."}
        </p>
      ) : logs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <ScrollText className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-semibold text-foreground">
            {isAr ? "لا توجد عمليات منفذة بعد" : "No executions recorded yet"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isAr
              ? "ستظهر هنا كل عملية تنفذ عبر الواجهة أو وكلاء MCP أو محفزات Webhook."
              : "Every action executed via the UI, MCP agents, or webhook triggers appears here."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {logs.map((log) => {
            const expanded = expandedId === log.id;
            return (
              <div key={log.id} className="p-3.5">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : log.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 text-start"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground" dir="ltr">
                        {log.actionId}
                      </span>
                      <span className="text-[11px] uppercase text-muted-foreground">{log.source}</span>
                      <span
                        className={`text-[11px] font-medium ${
                          log.status === "success"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : log.status === "approval-required"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-destructive"
                        }`}
                      >
                        {log.status}
                        {log.httpStatus ? ` · HTTP ${log.httpStatus}` : ""}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {log.accountLabel ?? log.appId} · {log.actor}
                    </p>
                  </div>
                  <div className="shrink-0 text-end text-[11px] text-muted-foreground tabular-nums" dir="ltr">
                    <div>{log.durationMs}ms</div>
                    <div>{new Date(log.createdAt).toLocaleTimeString()}</div>
                  </div>
                </button>
                {expanded && (
                  <div className="mt-2.5 space-y-2 border-t border-border/70 pt-2.5 text-[11px]">
                    <div className="font-mono text-muted-foreground" dir="ltr">
                      params: {log.paramsSummary || "{}"}
                    </div>
                    {log.errorMessage && (
                      <div className="font-mono text-destructive" dir="ltr">
                        error: {log.errorMessage}
                      </div>
                    )}
                    {log.outputPreview && (
                      <pre
                        dir="ltr"
                        className="max-h-48 overflow-auto rounded-lg border border-border bg-muted/40 p-2.5 font-mono text-[11px] text-foreground"
                      >
                        {log.outputPreview}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
