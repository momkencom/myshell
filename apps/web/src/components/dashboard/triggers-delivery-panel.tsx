"use client";

import * as React from "react";
import type {
  AppWebhookTriggerRecord,
  DeviceRecord,
  TriggerDeliveryRecord,
  TriggerTargetType,
} from "@myshell/contracts";
import { Check, Copy, Play, Plus, RotateCw, Trash2, Webhook } from "lucide-react";
import { toast } from "sonner";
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
import { SemanticStatus } from "./status-label";

interface TriggersDeliveryPanelProps {
  devices: DeviceRecord[];
}

export function TriggersDeliveryPanel({ devices }: TriggersDeliveryPanelProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [triggers, setTriggers] = React.useState<AppWebhookTriggerRecord[]>([]);
  const [deliveries, setDeliveries] = React.useState<TriggerDeliveryRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [newSecretOnce, setNewSecretOnce] = React.useState<{ triggerName: string; secret: string } | null>(null);

  // Create form
  const [name, setName] = React.useState("");
  const [appId, setAppId] = React.useState("github");
  const [eventType, setEventType] = React.useState("push");
  const [targetType, setTargetType] = React.useState<TriggerTargetType>("none");
  const [targetUrl, setTargetUrl] = React.useState("");
  const [targetDeviceId, setTargetDeviceId] = React.useState(devices[0]?.id ?? "");
  const [eventFilterText, setEventFilterText] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const [origin, setOrigin] = React.useState("https://shell.momken.com");
  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOrigin(window.location.origin);
    }
  }, []);

  React.useEffect(() => {
    if (!targetDeviceId && devices[0]?.id) {
      setTargetDeviceId(devices[0].id);
    }
  }, [devices, targetDeviceId]);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [trgRes, delRes] = await Promise.all([
        authFetch("/v1/triggers", { cache: "no-store" }),
        authFetch("/v1/triggers/deliveries?limit=40", { cache: "no-store" }),
      ]);
      if (trgRes.ok) {
        const d = (await trgRes.json()) as { triggers?: AppWebhookTriggerRecord[] };
        setTriggers(Array.isArray(d.triggers) ? d.triggers : []);
      }
      if (delRes.ok) {
        const d = (await delRes.json()) as { deliveries?: TriggerDeliveryRecord[] };
        setDeliveries(Array.isArray(d.deliveries) ? d.deliveries : []);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل المحفّزات وسجل التسليم." : "Unable to load triggers and deliveries.");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    let parsedFilter: Record<string, unknown> = {};
    if (eventFilterText.trim()) {
      try {
        const parsed = JSON.parse(eventFilterText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedFilter = parsed as Record<string, unknown>;
        } else {
          throw new Error("Filter must be a JSON object");
        }
      } catch {
        toast.error(ar ? "تصفية الحدث يجب أن تكون كائن JSON صحيحاً" : "Event filter must be a valid JSON object");
        return;
      }
    }

    setCreating(true);
    try {
      const res = await authFetch("/v1/triggers", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          appId: appId.trim() || "gateway",
          eventType: eventType.trim() || "webhook.event",
          targetType,
          ...(targetType === "webhook" && targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}),
          ...(targetType === "device_job" && targetDeviceId ? { targetDeviceId } : {}),
          eventFilter: parsedFilter,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to create trigger");
      }
      const data = (await res.json()) as {
        trigger: AppWebhookTriggerRecord;
        signingSecretOnce?: string;
      };
      if (data.signingSecretOnce) {
        setNewSecretOnce({ triggerName: data.trigger.name, secret: data.signingSecretOnce });
      }
      setName("");
      setTargetUrl("");
      setEventFilterText("");
      await loadAll();
      toast.success(ar ? "تم إنشاء محفّز الويب هوك" : "Webhook trigger created");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر الإنشاء" : "Create failed");
    } finally {
      setCreating(false);
    }
  };

  const handleTestFire = async (trg: AppWebhookTriggerRecord) => {
    setBusyId(`test:${trg.id}`);
    try {
      const res = await authFetch(`/v1/triggers/${encodeURIComponent(trg.id)}/test`, {
        method: "POST",
        body: JSON.stringify({ payload: { source: "manual-test", eventType: trg.eventType } }),
      });
      if (!res.ok) throw new Error("Failed");
      await loadAll();
      toast.success(ar ? "تم إرسال حدث تجريبي" : "Test event fired");
    } catch {
      toast.error(ar ? "فشل إرسال الحدث التجريبي" : "Failed to fire test event");
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    setBusyId(`retry:${deliveryId}`);
    try {
      const res = await authFetch(`/v1/triggers/deliveries/${encodeURIComponent(deliveryId)}/retry`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Retry failed");
      await loadAll();
      toast.success(ar ? "تمت إعادة محاولة التسليم" : "Delivery retried");
    } catch {
      toast.error(ar ? "تعذرت إعادة المحاولة" : "Retry failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(`del:${id}`);
    try {
      const res = await authFetch(`/v1/triggers/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      await loadAll();
      toast.success(ar ? "تم حذف المحفّز" : "Trigger removed");
    } catch {
      toast.error(ar ? "تعذر الحذف" : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  };

  return (
    <div className="space-y-5" dir={dir}>
      <div className="rounded-xl border border-border bg-card px-5 py-4 flex items-start gap-3">
        <Webhook className="size-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">
            {ar ? "محفّزات الأحداث ومحرك تسليم الويب هوك" : "Webhook Event Triggers & Reliable Delivery Engine"}
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {ar
              ? "استقبل أحداث GitHub وStripe وSlack أو المخصصة عبر /webhooks/apps/:id مع التحقق من توقيع HMAC-SHA256 ومنع التكرار، ثم وجّهها لخدمة SSRF-آمنة أو مهمة جهاز مع إعادة محاولة تلقائية."
              : "Receive signed events on /webhooks/apps/:id (MyShell, GitHub, Stripe, Slack HMAC schemes), deduplicate replays, apply JSON path filters, and dispatch to SSRF-checked outbound webhooks or device jobs."}
          </p>
        </div>
      </div>

      {newSecretOnce && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-foreground">
              {ar
                ? `مفتاح التوقيع السري لـ ${newSecretOnce.triggerName} (يُعرض مرة واحدة):`
                : `One-time signing secret for ${newSecretOnce.triggerName}:`}
            </p>
            <code dir="ltr" className="block truncate font-mono text-xs text-foreground">
              {newSecretOnce.secret}
            </code>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyText("secret", newSecretOnce.secret)}
            >
              {copiedId === "secret" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{ar ? "نسخ المفتاح" : "Copy Secret"}</span>
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNewSecretOnce(null)}>
              {ar ? "إغلاق" : "Dismiss"}
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border border-border bg-card p-5 space-y-3.5 lg:col-span-5">
          <h4 className="text-sm font-semibold text-foreground">
            {ar ? "إنشاء محفّز حدث جديد" : "Create Event Trigger"}
          </h4>
          <div className="space-y-1.5">
            <Label htmlFor="trg-name" className="text-xs font-medium">{ar ? "الاسم" : "Trigger Name"}</Label>
            <Input
              id="trg-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? "تنبيه دفع فرع main" : "GitHub main branch push"}
              className="min-h-[38px] text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="trg-app" className="text-xs font-medium">{ar ? "المصدر" : "Source App"}</Label>
              <Input
                id="trg-app"
                dir="ltr"
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                placeholder="github"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="trg-event" className="text-xs font-medium">{ar ? "نوع الحدث" : "Event Type"}</Label>
              <Input
                id="trg-event"
                dir="ltr"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                placeholder="push"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="trg-target" className="text-xs font-medium">{ar ? "الوجهة عند التطابق" : "Dispatch Target"}</Label>
            <Select value={targetType} onValueChange={(v) => setTargetType(v as TriggerTargetType)}>
              <SelectTrigger id="trg-target" className="min-h-[38px] w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{ar ? "تسجيل الحدث فقط" : "Record event only"}</SelectItem>
                <SelectItem value="webhook">{ar ? "إعادة توجيه Webhook خارجي" : "Outbound signed webhook"}</SelectItem>
                <SelectItem value="device_job">{ar ? "تشغيل فحص على جهاز" : "Queue device health snapshot"}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {targetType === "webhook" && (
            <div className="space-y-1.5">
              <Label htmlFor="trg-url" className="text-xs font-medium">{ar ? "رابط الوجهة" : "Outbound Webhook URL"}</Label>
              <Input
                id="trg-url"
                dir="ltr"
                required
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://hooks.example.com/ingest"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>
          )}

          {targetType === "device_job" && (
            <div className="space-y-1.5">
              <Label htmlFor="trg-dev" className="text-xs font-medium">{ar ? "الجهاز المستهدف" : "Target Device"}</Label>
              <Select value={targetDeviceId} onValueChange={setTargetDeviceId}>
                <SelectTrigger id="trg-dev" className="min-h-[38px] w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {devices.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="trg-filter" className="text-xs font-medium">
              {ar ? "مرشّح JSON (اختياري)" : "JSON Payload Filter (optional)"}
            </Label>
            <Input
              id="trg-filter"
              dir="ltr"
              value={eventFilterText}
              onChange={(e) => setEventFilterText(e.target.value)}
              placeholder='{"branch":"main"}'
              className="min-h-[38px] font-mono text-xs"
            />
          </div>

          <Button type="submit" disabled={creating || !name.trim()} className="w-full whitespace-nowrap">
            <Plus className="size-4" aria-hidden="true" />
            <span>{creating ? (ar ? "جارٍ الإنشاء..." : "Creating...") : ar ? "إنشاء المحفّز" : "Create Trigger"}</span>
          </Button>
        </form>

        <div className="rounded-xl border border-border bg-card overflow-hidden lg:col-span-7">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h4 className="text-sm font-semibold text-foreground">
              {ar ? "المحفّزات النشطة" : "Configured Webhook Triggers"}
            </h4>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{triggers.length}</span>
          </div>
          {loading ? (
            <div className="p-5 h-32 animate-pulse bg-muted/20" />
          ) : triggers.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              {ar ? "لا توجد محفّزات ويب هوك بعد." : "No webhook triggers configured yet."}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {triggers.map((trg) => {
                const webhookUrl = `${origin}/webhooks/apps/${trg.id}`;
                return (
                  <li key={trg.id} className="p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{trg.name}</span>
                          <SemanticStatus
                            tone={trg.enabled ? "success" : "neutral"}
                            icon={trg.enabled ? "check" : "offline"}
                            label={trg.enabled ? (ar ? "نشط" : "Active") : ar ? "متوقف" : "Disabled"}
                          />
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5" dir="ltr">
                          <span className="font-mono">{trg.appId}:{trg.eventType}</span>
                          <span aria-hidden="true">·</span>
                          <span>{trg.targetType}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{trg.triggerCount} hits</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyId === `test:${trg.id}`}
                          onClick={() => void handleTestFire(trg)}
                          className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap"
                        >
                          <Play className="size-3" aria-hidden="true" />
                          <span>{ar ? "إطلاق تجريبي" : "Fire Test"}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void copyText(trg.id, webhookUrl)}
                          className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap"
                        >
                          {copiedId === trg.id ? <Check className="size-3" /> : <Copy className="size-3" />}
                          <span>{ar ? "نسخ الرابط" : "URL"}</span>
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          disabled={busyId === `del:${trg.id}`}
                          onClick={() => void handleDelete(trg.id)}
                          aria-label={ar ? `حذف ${trg.name}` : `Delete ${trg.name}`}
                          className="size-7 text-destructive hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                    <code dir="ltr" className="block truncate rounded border border-border bg-muted/30 px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                      POST {webhookUrl}
                    </code>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Delivery Logs Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h4 className="text-sm font-semibold text-foreground">
            {ar ? "سجل تسليم المحفّزات" : "Trigger Delivery Logs"}
          </h4>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">{deliveries.length}</span>
        </div>
        {deliveries.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            {ar ? "لا توجد عمليات تسليم مسجلة بعد." : "No trigger deliveries recorded yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground text-start">
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الحدث" : "Event"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "المحاولات" : "Attempts"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "الكمون" : "Latency"}</th>
                  <th className="px-4 py-2.5 font-medium text-start">{ar ? "التفاصيل" : "Detail"}</th>
                  <th className="px-4 py-2.5 font-medium text-end">{ar ? "إجراء" : "Action"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {deliveries.slice(0, 20).map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{d.eventType}</td>
                    <td className="px-4 py-2.5">
                      <SemanticStatus
                        tone={
                          d.status === "delivered"
                            ? "success"
                            : d.status === "failed"
                              ? "danger"
                              : d.status === "retrying"
                                ? "warning"
                                : "neutral"
                        }
                        icon={d.status === "failed" ? "denied" : d.status === "retrying" ? "clock" : "check"}
                        label={d.status}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{d.attemptCount}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{d.latencyMs}ms</td>
                    <td className="px-4 py-2.5 text-muted-foreground max-w-xs truncate">
                      {d.errorMessage || d.responsePreview || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      {(d.status === "failed" || d.status === "retrying") && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyId === `retry:${d.id}`}
                          onClick={() => void handleRetryDelivery(d.id)}
                          className="h-7 px-2 text-[11px] gap-1"
                        >
                          <RotateCw className="size-3" aria-hidden="true" />
                          <span>{ar ? "إعادة" : "Retry"}</span>
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
