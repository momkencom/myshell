"use client";

import * as React from "react";
import type {
  DeviceRecord,
  OperationRisk,
  ScheduleKind,
  ScheduleRecord,
  ScheduleStatus,
} from "@myshell/contracts";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  KeyRound,
  Pause,
  Play,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { authFetch, useLocale } from "@/components/providers";
import { SemanticStatus } from "./status-label";
import { TriggersDeliveryPanel } from "./triggers-delivery-panel";

interface SchedulesSectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

type StatusFilter = "all" | ScheduleStatus;

const DEFAULT_TIMEZONE =
  typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";

function formatDateTime(iso: string | undefined, locale: "ar" | "en"): string {
  if (!iso) return locale === "ar" ? "—" : "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleString(locale === "ar" ? "ar" : "en", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function SchedulesSection({ devices, onUpdated }: SchedulesSectionProps) {
  const { t, locale, dir } = useLocale();
  const ar = locale === "ar";
  const searchParams = useSearchParams();
  const highlightedId = searchParams.get("confirm");

  const [schedules, setSchedules] = React.useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [deviceId, setDeviceId] = React.useState(devices[0]?.id ?? "");
  const [toolName, setToolName] = React.useState("processes.snapshot");
  const [risk, setRisk] = React.useState<OperationRisk>("read");
  const [command, setCommand] = React.useState("");
  const [path, setPath] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [kind, setKind] = React.useState<ScheduleKind>("interval");
  const [expression, setExpression] = React.useState("1h");
  const [timezone, setTimezone] = React.useState(DEFAULT_TIMEZONE);
  const [secretRefsText, setSecretRefsText] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => {
    if (!deviceId && devices[0]?.id) {
      setDeviceId(devices[0].id);
    }
  }, [deviceId, devices]);

  const loadSchedules = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/schedules", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { schedules?: ScheduleRecord[] };
      setSchedules(Array.isArray(data.schedules) ? data.schedules : []);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [t.empty.error]);

  React.useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  const awaitingCount = React.useMemo(
    () => schedules.filter((s) => s.status === "awaiting_confirmation").length,
    [schedules],
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedules.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.deviceName} ${item.toolName} ${item.expression} ${item.summary} ${item.command ?? ""} ${item.path ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [schedules, search, statusFilter]);

  const highlightedSchedule = React.useMemo(
    () => (highlightedId ? schedules.find((s) => s.id === highlightedId) ?? null : null),
    [highlightedId, schedules],
  );

  const statusMeta = (status: ScheduleStatus) => {
    if (status === "active") {
      return { tone: "success" as const, icon: "check" as const, label: ar ? "نشط" : "Active" };
    }
    if (status === "awaiting_confirmation") {
      return {
        tone: "warning" as const,
        icon: "clock" as const,
        label: ar ? "بانتظار التأكيد" : "Awaiting confirmation",
      };
    }
    return { tone: "neutral" as const, icon: "offline" as const, label: ar ? "متوقف مؤقتاً" : "Paused" };
  };

  const outcomeLabel = (outcome: ScheduleRecord["lastOutcome"]) => {
    switch (outcome) {
      case "completed":
        return ar ? "مكتمل" : "Completed";
      case "failed":
        return ar ? "فشل" : "Failed";
      case "skipped-overlap":
        return ar ? "تُخطي (تداخل)" : "Skipped (overlap)";
      case "skipped-missed":
        return ar ? "تُخطي (فائت > 5د)" : "Skipped (missed > 5m)";
      case "awaiting-approval":
        return ar ? "بانتظار موافقة" : "Awaiting approval";
      default:
        return ar ? "لم يعمل بعد" : "Not run yet";
    }
  };

  const handleAction = async (
    id: string,
    action: "confirm" | "pause" | "resume" | "run-now" | "delete",
  ) => {
    setBusyId(id);
    try {
      const url =
        action === "delete"
          ? `/v1/schedules/${encodeURIComponent(id)}`
          : `/v1/schedules/${encodeURIComponent(id)}/${action}`;
      const res = await authFetch(url, {
        method: action === "delete" ? "DELETE" : "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || "Request failed");
      }
      await loadSchedules();
      await onUpdated();
      const labels: Record<typeof action, string> = {
        confirm: ar ? "تم تأكيد وتفعيل الجدول" : "Schedule confirmed and activated",
        pause: ar ? "تم إيقاف الجدول مؤقتاً" : "Schedule paused",
        resume: ar ? "تم استئناف الجدول" : "Schedule resumed",
        "run-now": ar ? "تم تشغيل الجدول الآن" : "Schedule triggered now",
        delete: ar ? "تم حذف الجدول" : "Schedule deleted",
      };
      toast.success(labels[action]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !deviceId || !expression.trim()) return;
    setCreating(true);
    try {
      const secretRefs = secretRefsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await authFetch("/v1/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          deviceId,
          toolName,
          risk,
          ...(command.trim() ? { command: command.trim() } : {}),
          ...(path.trim() ? { path: path.trim() } : {}),
          summary: summary.trim() || name.trim(),
          kind,
          expression: expression.trim(),
          timezone: timezone.trim() || "UTC",
          secretRefs,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || "Failed to create schedule");
      }
      setName("");
      setCommand("");
      setPath("");
      setSummary("");
      setSecretRefsText("");
      setCreateOpen(false);
      await loadSchedules();
      await onUpdated();
      toast.success(
        ar
          ? "تم إنشاء الجدول متوقفاً حتى تأكيده يدوياً."
          : "Schedule created paused until you confirm it.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
    } finally {
      setCreating(false);
    }
  };

  const [activeView, setActiveView] = React.useState<"schedules" | "triggers">("schedules");

  return (
    <Tabs dir={dir} value={activeView} onValueChange={(v) => setActiveView(v as "schedules" | "triggers")} className="space-y-5">
      <div className="border-b border-border pb-px overflow-x-auto">
        <TabsList variant="line" className="h-10 w-full justify-start gap-2 sm:w-fit">
          <TabsTrigger value="schedules" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <span>{ar ? "الجداول المجدولة" : "Scheduled Jobs"}</span>
          </TabsTrigger>
          <TabsTrigger value="triggers" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <span>{ar ? "محفّزات الأحداث (Webhooks)" : "Event Triggers"}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="triggers">
        <TriggersDeliveryPanel devices={devices} />
      </TabsContent>

      <TabsContent value="schedules">
    <section className="space-y-5">
      {/* Human confirmation policy banner */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <CalendarClock className="size-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm font-medium text-foreground">
              {ar
                ? "كل الجداول تبدأ متوقفة حتى يؤكدها المالك"
                : "All schedules start paused until confirmed by a human owner"}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {ar
                ? "يتجاوز المجدول التشغيلات المتداخلة ويتخطى المهام الفائتة بأكثر من 5 دقائق، ويحقن مراجع الخزنة vault:/ فقط وقت التنفيذ."
                : "Overlapping runs are skipped, missed runs older than 5 minutes are skipped, and vault:/ secret refs resolve only at execution time."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          disabled={devices.length === 0}
          onClick={() => setCreateOpen(true)}
          className="min-h-[40px] whitespace-nowrap shrink-0"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{ar ? "جدول جديد" : "New schedule"}</span>
        </Button>
      </div>

      {/* Deep-link highlight for ?confirm=<id> */}
      {highlightedSchedule && highlightedSchedule.status === "awaiting_confirmation" && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 text-xs">
              <div className="font-semibold text-foreground">
                {ar ? "طلب تأكيد جدول عبر رابط مباشر" : "Schedule awaiting confirmation from link"}
              </div>
              <div className="text-muted-foreground flex flex-wrap items-center gap-1.5">
                <bdi dir="ltr" className="font-medium text-foreground">{highlightedSchedule.name}</bdi>
                <span aria-hidden="true">·</span>
                <bdi dir="ltr" className="font-mono">{highlightedSchedule.expression}</bdi>
                <span aria-hidden="true">·</span>
                <bdi dir="ltr">{highlightedSchedule.deviceName}</bdi>
              </div>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={busyId === highlightedSchedule.id}
            onClick={() => void handleAction(highlightedSchedule.id, "confirm")}
            className="min-h-[38px] whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <span>{ar ? "تأكيد وتفعيل الآن" : "Confirm & Activate"}</span>
          </Button>
        </div>
      )}

      {/* Search & Filter strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث في الجداول أو الأجهزة أو الأوامر..." : "Search schedules, devices, or tools..."}
            aria-label={ar ? "بحث في الجداول" : "Search schedules"}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div
          role="group"
          aria-label={ar ? "تصفية حالة الجدول" : "Filter schedule status"}
          className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1"
        >
          {(
            [
              ["all", ar ? "الكل" : "All"],
              ["awaiting_confirmation", `${ar ? "بانتظار التأكيد" : "Awaiting"}${awaitingCount > 0 ? ` (${awaitingCount})` : ""}`],
              ["active", ar ? "نشط" : "Active"],
              ["paused", ar ? "متوقف" : "Paused"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              aria-pressed={statusFilter === val}
              className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === val
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Schedules list */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-36 rounded-xl border bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
          <CalendarClock className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            {ar ? "لا توجد جداول مجدولة بعد." : "No schedules configured yet."}
          </p>
          {devices.length > 0 && (
            <Button type="button" onClick={() => setCreateOpen(true)} className="min-h-[42px]">
              <Plus className="size-4" aria-hidden="true" />
              <span>{ar ? "إنشاء أول جدول" : "Create first schedule"}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filtered.map((item) => {
            const st = statusMeta(item.status);
            const isHighlighted = highlightedId === item.id;
            const busy = busyId === item.id;
            return (
              <Card
                key={item.id}
                className={`gap-3 py-4 shadow-none transition-colors ${
                  isHighlighted ? "border-primary ring-2 ring-primary/25" : ""
                }`}
              >
                <CardHeader className="px-5 pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-sm font-semibold truncate">{item.name}</CardTitle>
                        <SemanticStatus tone={st.tone} icon={st.icon} label={st.label} />
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                        <span>{item.deviceName}</span>
                        <span aria-hidden="true">·</span>
                        <code dir="ltr" className="font-mono text-foreground/90">{item.toolName}</code>
                        <span aria-hidden="true">·</span>
                        <span>{t.risks[item.risk]}</span>
                      </div>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="px-5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-muted/25 px-3 py-2.5 text-xs">
                    <div className="space-y-0.5 min-w-0 text-start">
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <Clock className="size-3 shrink-0" aria-hidden="true" />
                        <span>{item.kind === "cron" ? "Cron" : ar ? "الفاصل الزمني" : "Interval"}</span>
                      </div>
                      <div className="font-mono font-semibold truncate">
                        <bdi dir="ltr">{item.expression} · {item.timezone}</bdi>
                      </div>
                    </div>
                    <div className="space-y-0.5 min-w-0 text-start">
                      <div className="text-[11px] text-muted-foreground">
                        {ar ? "التشغيل القادم" : "Next run"}
                      </div>
                      <div className="font-medium tabular-nums truncate">
                        {item.status === "active" ? formatDateTime(item.nextRunAt, locale) : "—"}
                      </div>
                    </div>
                  </div>

                  {(item.command || item.path) && (
                    <div dir="ltr" className="rounded-md border bg-muted/30 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground truncate">
                      {item.command ?? item.path}
                    </div>
                  )}

                  {item.secretRefs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <KeyRound className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                      {item.secretRefs.map((ref) => (
                        <code
                          key={ref}
                          dir="ltr"
                          className="rounded border bg-background px-1.5 py-0.5 font-mono text-foreground"
                        >
                          {ref}
                        </code>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {ar ? "آخر نتيجة:" : "Last:"} <span className="font-medium text-foreground">{outcomeLabel(item.lastOutcome)}</span>
                      {item.missedCount > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          {" "}· {ar ? `فائت: ${item.missedCount}` : `Missed: ${item.missedCount}`}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.status === "awaiting_confirmation" && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleAction(item.id, "confirm")}
                          className="min-h-[34px] text-xs whitespace-nowrap"
                        >
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          <span>{ar ? "تأكيد" : "Confirm"}</span>
                        </Button>
                      )}
                      {item.status === "active" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleAction(item.id, "pause")}
                          className="min-h-[34px] text-xs whitespace-nowrap"
                        >
                          <Pause className="size-3.5" aria-hidden="true" />
                          <span>{ar ? "إيقاف" : "Pause"}</span>
                        </Button>
                      )}
                      {item.status === "paused" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleAction(item.id, "resume")}
                          className="min-h-[34px] text-xs whitespace-nowrap"
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          <span>{ar ? "استئناف" : "Resume"}</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || item.status === "awaiting_confirmation"}
                        onClick={() => void handleAction(item.id, "run-now")}
                        className="min-h-[34px] text-xs whitespace-nowrap"
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>{ar ? "تشغيل الآن" : "Run now"}</span>
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        aria-label={ar ? `حذف ${item.name}` : `Delete ${item.name}`}
                        onClick={() => void handleAction(item.id, "delete")}
                        className="size-8 text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create Schedule Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{ar ? "إنشاء جدول جديد" : "Create schedule"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "سيُنشأ هذا الجدول متوقفاً ولن يعمل حتى تضغط زر التأكيد."
                : "This schedule will be created paused and will not run until you confirm it."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="sched-name" className="text-xs font-medium">
                {ar ? "اسم الجدول" : "Schedule name"}
              </Label>
              <Input
                id="sched-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={ar ? "فحص دوري لعمليات الخادم" : "Hourly process health check"}
                className="min-h-[40px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="sched-device" className="text-xs font-medium">
                  {ar ? "الجهاز المستهدف" : "Target device"}
                </Label>
                <Select value={deviceId} onValueChange={setDeviceId}>
                  <SelectTrigger id="sched-device" className="min-h-[40px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {devices.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sched-tool" className="text-xs font-medium">
                  {ar ? "الإجراء" : "Action tool"}
                </Label>
                <Select
                  value={toolName}
                  onValueChange={(val) => {
                    setToolName(val);
                    if (val === "terminal.exec") setRisk("privileged");
                    else setRisk("read");
                  }}
                >
                  <SelectTrigger id="sched-tool" className="min-h-[40px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="processes.snapshot">processes.snapshot</SelectItem>
                    <SelectItem value="files.list">files.list</SelectItem>
                    <SelectItem value="terminal.exec">terminal.exec</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="sched-kind" className="text-xs font-medium">
                  {ar ? "النوع" : "Type"}
                </Label>
                <Select
                  value={kind}
                  onValueChange={(v) => {
                    const k = v as ScheduleKind;
                    setKind(k);
                    setExpression(k === "cron" ? "0 * * * *" : "1h");
                  }}
                >
                  <SelectTrigger id="sched-kind" className="min-h-[40px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="interval">{ar ? "فاصل زمني" : "Interval"}</SelectItem>
                    <SelectItem value="cron">Cron</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-expr" className="text-xs font-medium">
                  {kind === "cron" ? "Cron" : ar ? "المدة" : "Interval"}
                </Label>
                <Input
                  id="sched-expr"
                  dir="ltr"
                  required
                  value={expression}
                  onChange={(e) => setExpression(e.target.value)}
                  placeholder={kind === "cron" ? "0 */6 * * *" : "15m / 1h / 1d"}
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-tz" className="text-xs font-medium">
                  {ar ? "المنطقة الزمنية" : "Timezone"}
                </Label>
                <Input
                  id="sched-tz"
                  dir="ltr"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="UTC"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
            </div>

            {toolName === "terminal.exec" ? (
              <div className="space-y-1.5">
                <Label htmlFor="sched-cmd" className="text-xs font-medium">
                  {ar ? "الأمر" : "Command"}
                </Label>
                <Input
                  id="sched-cmd"
                  dir="ltr"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="df -h"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
            ) : toolName === "files.list" ? (
              <div className="space-y-1.5">
                <Label htmlFor="sched-path" className="text-xs font-medium">
                  {ar ? "المسار" : "Path"}
                </Label>
                <Input
                  id="sched-path"
                  dir="ltr"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="/var/log"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="sched-secrets" className="text-xs font-medium">
                {ar ? "مراجع أسرار الخزنة (اختياري)" : "Vault secret refs (optional)"}
              </Label>
              <Input
                id="sched-secrets"
                dir="ltr"
                value={secretRefsText}
                onChange={(e) => setSecretRefsText(e.target.value)}
                placeholder="vault:/prod/db-pass, vault:/prod/api-key"
                className="min-h-[40px] font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sched-summary" className="text-xs font-medium">
                {ar ? "ملخص (اختياري)" : "Summary (optional)"}
              </Label>
              <Input
                id="sched-summary"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="min-h-[40px] text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="min-h-[40px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={creating} className="min-h-[40px]">
                {ar ? "إنشاء (متوقف للتأكيد)" : "Create paused"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
      </TabsContent>
    </Tabs>
  );
}
