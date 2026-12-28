"use client";

import * as React from "react";
import {
  suggestCommandPattern,
  type ApprovalDuration,
  type ApprovalGrantRecord,
  type ApprovalRequestRecord,
  type AuditDecision,
  type AuditEventRecord,
  type DeviceRecord,
  type JobRecord,
  type OperationRisk,
} from "@myshell/contracts";
import { Activity, Check, Clock, Code2, FileCheck2, Play, Search, ShieldAlert, ShieldCheck, Trash2, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { authFetch, useLocale } from "@/components/providers";
import { SemanticStatus } from "./status-label";

interface AuditSectionProps {
  events: AuditEventRecord[];
  approvals: ApprovalRequestRecord[];
  jobs: JobRecord[];
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

function formatClock(iso: string, locale: "ar" | "en"): string {
  return new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-SA" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AuditSection({ events, approvals, jobs, devices, onUpdated }: AuditSectionProps) {
  const { t, locale } = useLocale();
  const ar = locale === "ar";
  const searchParams = useSearchParams();
  const highlightedApprovalId = searchParams.get("approval");

  const [search, setSearch] = React.useState("");
  const [decisionFilter, setDecisionFilter] = React.useState<"all" | AuditDecision>("all");
  const [riskFilter, setRiskFilter] = React.useState<"all" | OperationRisk>("all");
  const [expandedJobId, setExpandedJobId] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [runningDiag, setRunningDiag] = React.useState(false);
  const [diagPreset, setDiagPreset] = React.useState<"snapshot" | "logs" | "disk">("snapshot");
  const [grants, setGrants] = React.useState<ApprovalGrantRecord[]>([]);
  const [revokingGrantId, setRevokingGrantId] = React.useState<string | null>(null);

  const loadGrants = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/approvals/grants", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { grants?: ApprovalGrantRecord[] };
      setGrants(Array.isArray(data.grants) ? data.grants : []);
    } catch {
      // Non-fatal
    }
  }, []);

  React.useEffect(() => {
    void loadGrants();
  }, [loadGrants, approvals.length]);

  const activeGrants = React.useMemo(
    () => grants.filter((g) => g.status === "active"),
    [grants],
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (decisionFilter !== "all" && ev.decision !== decisionFilter) return false;
      if (riskFilter !== "all" && ev.risk !== riskFilter) return false;
      if (q) {
        const hay = `${ev.deviceName} ${ev.action} ${ev.actor} ${ev.path ?? ""} ${ev.command ?? ""} ${ev.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, decisionFilter, riskFilter]);

  const reasonText = (reason: string) => {
    const dict = t.reasons as Record<string, string>;
    return dict[reason] ?? reason;
  };

  const durationLabel = (duration?: ApprovalDuration) => {
    if (duration === "for_1h") return ar ? "لمدة ساعة" : "For 1h";
    if (duration === "always") return ar ? "دائماً على الجهاز" : "Always on device";
    return ar ? "مرة واحدة" : "Once";
  };

  const handleResolve = async (
    id: string,
    action: "approve" | "reject",
    duration: ApprovalDuration = "once",
    commandPattern?: string,
  ) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/v1/approvals/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        ...(action === "approve"
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                duration,
                ...(commandPattern ? { commandPattern } : {}),
              }),
            }
          : {}),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { job?: JobRecord };
      await onUpdated();
      await loadGrants();
      if (data.job) {
        setExpandedJobId(data.job.id);
      }
      toast.success(
        action === "approve"
          ? `${t.statusLabels.approved} · ${durationLabel(duration)}${commandPattern ? ` · ${commandPattern}` : ""}${data.job ? ` · ${t.statusLabels[data.job.status]}` : ""}`
          : t.statusLabels.rejected,
      );
    } catch {
      toast.error(t.empty.error);
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    setRevokingGrantId(grantId);
    try {
      const res = await authFetch(`/v1/approvals/grants/${encodeURIComponent(grantId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await loadGrants();
      await onUpdated();
      toast.success(ar ? "تم إلغاء التصريح الدائم/المؤقت" : "Approval grant revoked");
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRevokingGrantId(null);
    }
  };

  const handleRunDiagnosticJob = async () => {
    if (!devices || devices.length === 0) {
      toast.info(t.pairingDialog.title);
      return;
    }
    const target = devices.find((d) => d.status === "online") ?? devices[0];
    if (!target) return;
    setRunningDiag(true);
    try {
      const bodyPayload =
        diagPreset === "logs"
          ? {
              deviceId: target.id,
              toolName: "files.list",
              risk: "read" as OperationRisk,
              path: target.policy.allowedPaths[0] ?? "/var/log",
              summary: `Inspect allowed logs on ${target.name}`,
            }
          : diagPreset === "disk"
            ? {
                deviceId: target.id,
                toolName: "terminal.exec",
                risk: "privileged" as OperationRisk,
                command: target.platform === "windows" ? "whoami" : "df -h",
                summary: `Preset host check on ${target.name}`,
              }
            : {
                deviceId: target.id,
                toolName: "processes.snapshot",
                risk: "read" as OperationRisk,
                summary: `Diagnostic snapshot on ${target.name}`,
              };

      const res = await authFetch("/v1/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        const errKey = data?.error || data?.message;
        const message = (errKey && (t.reasons as Record<string, string>)[errKey]) || errKey || t.empty.error;
        toast.error(message);
        return;
      }
      const created = (await res.json()) as { job?: JobRecord };
      await onUpdated();
      if (created.job) setExpandedJobId(created.job.id);
      toast.success(t.actions.runDiagnosticJob);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRunningDiag(false);
    }
  };

  const handleCancelJob = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/v1/jobs/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.actions.cancelJob);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Owner Approval Queue */}
        <Card className="lg:col-span-6 min-w-0 gap-3 py-5 shadow-none">
          <CardHeader className="px-5 pb-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>{t.approvals.title}</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">{t.approvals.desc}</p>
          </CardHeader>
          <CardContent className="px-0">
            {approvals.length === 0 ? (
              <div className="px-5 py-4 text-xs text-muted-foreground border-t">
                {t.approvals.empty}
              </div>
            ) : (
              <div className="divide-y border-t">
                {approvals.map((apr) => {
                  const isHighlighted = highlightedApprovalId === apr.id;
                  return (
                    <div
                      key={apr.id}
                      className={`flex flex-col gap-3 px-5 py-3.5 transition-colors ${
                        isHighlighted ? "bg-primary/8 ring-1 ring-inset ring-primary/40" : ""
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-semibold">{apr.toolName}</span>
                          <span className="text-xs text-muted-foreground">·</span>
                          <span className="text-xs font-medium">{apr.deviceName}</span>
                          <span className="text-xs text-muted-foreground">·</span>
                          <span className="text-xs text-muted-foreground">{t.risks[apr.risk]}</span>
                        </div>
                        {(apr.command || apr.path) && (
                          <div dir="ltr" className="font-mono text-xs text-muted-foreground truncate">
                            {apr.command ?? apr.path}
                          </div>
                        )}
                        {apr.payload?.source === "remote_mcp" && apr.payload.remoteMcpArguments && (
                          <pre dir="ltr" className="max-h-28 overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-all">
                            {JSON.stringify(apr.payload.remoteMcpArguments, null, 2)}
                          </pre>
                        )}
                        {apr.payload?.source === "remote_mcp" && (
                          <div className="text-xs text-muted-foreground">{apr.reason}</div>
                        )}
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          {t.approvals.requestedBy}: {apr.requestedBy} · {formatClock(apr.createdAt, locale)}
                          {apr.status === "approved" && apr.duration && (
                            <span> · {durationLabel(apr.duration)}</span>
                          )}
                        </div>
                      </div>

                      {apr.status === "pending" ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            disabled={busyId === apr.id}
                            onClick={() => void handleResolve(apr.id, "approve", "once")}
                            className="min-h-[36px] px-2.5 text-xs whitespace-nowrap"
                          >
                            <Check className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "مرة واحدة" : "Allow once"}</span>
                          </Button>
                          {apr.command && suggestCommandPattern(apr.command) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyId === apr.id}
                              onClick={() => void handleResolve(apr.id, "approve", "for_1h", suggestCommandPattern(apr.command))}
                              className="min-h-[36px] px-2.5 text-xs whitespace-nowrap border-primary/40 text-primary hover:bg-primary/5"
                              title={ar ? `تصريح ساعة لنمط الأوامر: ${suggestCommandPattern(apr.command)}` : `Grant 1h for pattern: ${suggestCommandPattern(apr.command)}`}
                            >
                              <Code2 className="size-3.5" aria-hidden="true" />
                              <span className="font-mono">{suggestCommandPattern(apr.command)}</span>
                            </Button>
                          )}
                          {!(apr.payload?.source === "remote_mcp" && apr.risk === "destructive") && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === apr.id}
                                onClick={() => void handleResolve(apr.id, "approve", "for_1h")}
                                className="min-h-[36px] px-2.5 text-xs whitespace-nowrap"
                              >
                                <Clock className="size-3.5" aria-hidden="true" />
                                <span>{ar ? "لساعة" : "For 1h"}</span>
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === apr.id}
                                onClick={() => void handleResolve(apr.id, "approve", "always")}
                                className="min-h-[36px] px-2.5 text-xs whitespace-nowrap"
                              >
                                <ShieldCheck className="size-3.5" aria-hidden="true" />
                                <span>{ar ? "دائماً" : "Always"}</span>
                              </Button>
                            </>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busyId === apr.id}
                            onClick={() => void handleResolve(apr.id, "reject")}
                            className="min-h-[36px] px-2.5 text-xs text-destructive hover:text-destructive whitespace-nowrap"
                          >
                            <X className="size-3.5" aria-hidden="true" />
                            <span>{t.actions.reject}</span>
                          </Button>
                        </div>
                      ) : (
                        <div>
                          <SemanticStatus
                            tone={apr.status === "approved" ? "success" : "danger"}
                            icon={apr.status === "approved" ? "check" : "denied"}
                            label={t.statusLabels[apr.status]}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Background Jobs */}
        <Card className="lg:col-span-6 min-w-0 gap-3 py-5 shadow-none">
          <CardHeader className="px-5 pb-2">
            <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Activity className="size-4 text-primary" aria-hidden="true" />
                  <span>{t.jobs.title}</span>
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-1">{t.jobs.desc}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Select
                  value={diagPreset}
                  onValueChange={(v) => setDiagPreset(v as "snapshot" | "logs" | "disk")}
                >
                  <SelectTrigger
                    aria-label={t.presets.presetSelectorLabel}
                    className="h-9 min-w-[140px] text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="snapshot">{t.console.snapshotBtn}</SelectItem>
                    <SelectItem value="logs">{t.console.filesTab}</SelectItem>
                    <SelectItem value="disk">{t.console.terminalTab}</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={runningDiag || devices.length === 0}
                  onClick={() => void handleRunDiagnosticJob()}
                  className="min-h-[38px] whitespace-nowrap shrink-0"
                >
                  <Play className="size-3.5" aria-hidden="true" />
                  <span>{t.actions.runDiagnosticJob}</span>
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="px-0">
            {jobs.length === 0 ? (
              <div className="px-5 py-4 text-xs text-muted-foreground border-t">
                {t.jobs.empty}
              </div>
            ) : (
              <div className="divide-y border-t">
                {jobs.slice(0, 5).map((job) => {
                  const expanded = expandedJobId === job.id;
                  return (
                    <div key={job.id} className="px-5 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-3 min-h-[34px]">
                        <button
                          type="button"
                          onClick={() => setExpandedJobId(expanded ? null : job.id)}
                          className="min-w-0 flex-1 text-start space-y-0.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold">{job.toolName}</span>
                            <span className="text-xs text-muted-foreground">·</span>
                            <span className="text-xs text-muted-foreground truncate">
                              {job.deviceName}
                            </span>
                          </div>
                          <div className="text-xs text-muted-foreground truncate tabular-nums">
                            {job.id} · {job.summary}
                          </div>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <SemanticStatus
                            tone={
                              job.status === "completed"
                                ? "success"
                                : job.status === "running" || job.status === "queued"
                                  ? "warning"
                                  : "danger"
                            }
                            icon={
                              job.status === "completed"
                                ? "check"
                                : job.status === "running" || job.status === "queued"
                                  ? "clock"
                                  : "denied"
                            }
                            label={t.statusLabels[job.status]}
                          />
                          {(job.status === "running" || job.status === "queued") && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={busyId === job.id}
                              onClick={() => void handleCancelJob(job.id)}
                              className="min-h-[32px] text-destructive"
                            >
                              {t.actions.cancelJob}
                            </Button>
                          )}
                        </div>
                      </div>
                      {expanded && job.output && (
                        <pre
                          dir="ltr"
                          className="max-h-36 overflow-auto rounded-md border bg-muted/40 p-2.5 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
                        >
                          {job.output}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Approval Grants (for_1h / always per device) */}
      {activeGrants.length > 0 && (
        <Card className="gap-3 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>
                {ar
                  ? `التصاريح النشطة الممنوحة (${activeGrants.length})`
                  : `Active approval grants (${activeGrants.length})`}
              </span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "يمكنك إلغاء أي تصريح مؤقت أو دائم في أي وقت ليعود الإجراء لطلب موافقتك."
                : "Revoke any 1-hour or always-on-device grant at any time to restore manual approval."}
            </p>
          </CardHeader>
          <CardContent className="px-0">
            <div className="divide-y border-t">
              {activeGrants.map((grant) => (
                <div
                  key={grant.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code dir="ltr" className="font-mono font-semibold text-foreground">
                        {grant.toolName}
                      </code>
                      <span className="text-muted-foreground">·</span>
                      <span className="font-medium">{grant.deviceName}</span>
                      <span className="text-muted-foreground">·</span>
                      <span>{t.risks[grant.risk]}</span>
                      {grant.commandPattern && (
                        <>
                          <span className="text-muted-foreground">·</span>
                          <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-mono font-medium text-primary">
                            <span>pattern:</span>
                            <code>{grant.commandPattern}</code>
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {durationLabel(grant.duration)}
                      {grant.expiresAt
                        ? ` · ${ar ? "ينتهي:" : "Expires:"} ${formatClock(grant.expiresAt, locale)}`
                        : ""}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={revokingGrantId === grant.id}
                    onClick={() => void handleRevokeGrant(grant.id)}
                    className="min-h-[34px] text-xs text-destructive hover:text-destructive whitespace-nowrap"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "إلغاء التصريح" : "Revoke"}</span>
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.filters.auditSearchPlaceholder}
            aria-label={t.filters.auditSearchPlaceholder}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div role="group" aria-label={t.filters.decisionFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
            {(["all", "permitted", "denied"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDecisionFilter(d)}
                aria-pressed={decisionFilter === d}
                className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  decisionFilter === d
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {d === "all" ? t.filters.all : t.filters[d]}
              </button>
            ))}
          </div>

          <div role="group" aria-label={t.filters.riskFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
            {(["all", "read", "write", "destructive", "privileged"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRiskFilter(r)}
                aria-pressed={riskFilter === r}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  riskFilter === r
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {r === "all" ? t.filters.all : t.risks[r]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
        {filtered.length} / {events.length} {t.filters.matchingResults}
      </p>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-card px-6 py-12 text-center">
          <FileCheck2 className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t.empty.audit}</p>
        </div>
      ) : (
        <>
          <div className="divide-y rounded-xl border bg-card md:hidden">
            {filtered.map((ev) => (
              <div key={ev.id} className="px-4 py-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold truncate">{ev.action}</span>
                  <SemanticStatus
                    tone={ev.decision === "permitted" ? "success" : "danger"}
                    icon={ev.decision === "permitted" ? "check" : "denied"}
                    label={t.statusLabels[ev.decision]}
                  />
                </div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  {ev.deviceName} · {t.risks[ev.risk]} · {formatClock(ev.timestamp, locale)}
                </div>
                {(ev.command || ev.path) && (
                  <div dir="ltr" className="font-mono text-[11px] text-muted-foreground truncate">
                    {ev.command ?? ev.path}
                  </div>
                )}
                <div className="text-xs text-foreground/80">{reasonText(ev.reason)}</div>
              </div>
            ))}
          </div>

          <div className="hidden md:block rounded-xl border bg-card overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/35 hover:bg-muted/35">
                  <TableHead className="text-start">{t.table.time}</TableHead>
                  <TableHead className="text-start">{t.table.device}</TableHead>
                  <TableHead className="text-start">{t.table.operation}</TableHead>
                  <TableHead className="text-start">{t.table.risk}</TableHead>
                  <TableHead className="text-start">{t.table.decision}</TableHead>
                  <TableHead className="text-start">{t.table.reason}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((ev) => (
                  <TableRow key={ev.id} className="h-12">
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {formatClock(ev.timestamp, locale)}
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium">{ev.deviceName}</div>
                      <div className="text-[11px] text-muted-foreground font-mono">{ev.actor}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs font-medium">{ev.action}</div>
                      {(ev.command || ev.path) && (
                        <div
                          dir="ltr"
                          className="max-w-[260px] truncate font-mono text-[11px] text-muted-foreground"
                        >
                          {ev.command ?? ev.path}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs font-medium">{t.risks[ev.risk]}</TableCell>
                    <TableCell>
                      <SemanticStatus
                        tone={ev.decision === "permitted" ? "success" : "danger"}
                        icon={ev.decision === "permitted" ? "check" : "denied"}
                        label={t.statusLabels[ev.decision]}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {reasonText(ev.reason)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </section>
  );
}
