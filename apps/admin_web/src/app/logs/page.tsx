"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, ScrollText, Shield } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminExecutionLogRecord,
  type AdminPlatformAuditResponse,
} from "@/lib/admin-types";
import { formatDateTime } from "@/lib/utils";

type LogTab = "executions" | "audit" | "roles";

export default function AdminLogsPage() {
  const { ar, refreshNonce } = useAdmin();
  const [tab, setTab] = useState<LogTab>("executions");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [execLogs, setExecLogs] = useState<AdminExecutionLogRecord[]>([]);
  const [auditData, setAuditData] = useState<AdminPlatformAuditResponse>({
    auditEvents: [],
    roleEvents: [],
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const params = new URLSearchParams({ limit: "120" });
      if (sourceFilter !== "all") params.set("source", sourceFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);

      const [logRes, audRes] = await Promise.all([
        adminFetch<{ logs: AdminExecutionLogRecord[] }>(
          `/v1/admin/execution-logs?${params.toString()}`,
        ),
        adminFetch<AdminPlatformAuditResponse>("/v1/admin/platform-audit?limit=120"),
      ]);
      if (cancelled) return;
      if (logRes.ok) setExecLogs(logRes.data.logs ?? []);
      else toast.error(logRes.error);
      if (audRes.ok) setAuditData(audRes.data);
      else toast.error(audRes.error);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce, sourceFilter, statusFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "المراقبة والتدقيق" : "Observability & Audit"}
        title={ar ? "سجلات التنفيذ والتدقيق وتغييرات الأدوار" : "Execution & Audit Logs"}
        description={
          ar
            ? "سجل غير قابل للتعديل لجميع عمليات الأدوات والقرارات الأمنية وتعديلات صلاحيات المشرفين."
            : "Cross-tenant record of app tool executions, policy audit events, and privileged role changes."
        }
      />

      <div className="flex flex-col gap-3 border-b border-border/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                key: "executions",
                label: ar ? `التنفيذ (${execLogs.length})` : `Executions (${execLogs.length})`,
                icon: Activity,
              },
              {
                key: "audit",
                label: ar
                  ? `التدقيق (${auditData.auditEvents.length})`
                  : `Audit Events (${auditData.auditEvents.length})`,
                icon: ScrollText,
              },
              {
                key: "roles",
                label: ar
                  ? `الأدوار (${auditData.roleEvents.length})`
                  : `Role Changes (${auditData.roleEvents.length})`,
                icon: Shield,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === item.key
                    ? "border-primary bg-primary/12 text-primary"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === "executions" ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
            >
              <option value="all">{ar ? "كل المصادر" : "All sources"}</option>
              <option value="studio">studio</option>
              <option value="mcp">mcp</option>
              <option value="webhook">webhook</option>
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
            >
              <option value="all">{ar ? "كل الحالات" : "All statuses"}</option>
              <option value="success">success</option>
              <option value="error">error</option>
              <option value="denied">denied</option>
              <option value="approval-required">approval-required</option>
            </select>
          </div>
        ) : null}
      </div>

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={6} />
        ) : tab === "executions" ? (
          execLogs.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-6 w-6" />}
              title={ar ? "لا توجد سجلات تنفيذ مطابقة" : "No matching execution logs"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الإجراء" : "Action"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المصدر" : "Source"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المدة" : "Duration"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التوقيت" : "Time"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {execLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-accent/40">
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-medium text-foreground">
                          {log.appId}.{log.actionId}
                        </p>
                        {log.errorMessage ? (
                          <p className="max-w-md truncate text-[11px] text-rose-600 dark:text-rose-400">
                            {log.errorMessage}
                          </p>
                        ) : log.paramsSummary ? (
                          <p className="max-w-md truncate text-[11px] text-muted-foreground">
                            {log.paramsSummary}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{log.ownerEmail}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {log.source}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusDot
                          tone={
                            log.status === "success"
                              ? "positive"
                              : log.status === "error" || log.status === "denied"
                                ? "danger"
                                : "warning"
                          }
                          label={log.status}
                        />
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {log.durationMs !== null ? `${log.durationMs}ms` : "—"}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {formatDateTime(log.createdAt, ar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "audit" ? (
          auditData.auditEvents.length === 0 ? (
            <EmptyState
              icon={<ScrollText className="h-6 w-6" />}
              title={ar ? "لا توجد أحداث تدقيق بعد" : "No audit events recorded yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحدث" : "Action"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجهاز" : "Device"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "القرار" : "Decision"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "السبب" : "Reason"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التوقيت" : "Time"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {auditData.auditEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-accent/40">
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-medium text-foreground">{ev.action}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ev.toolGroup} · {ev.risk}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{ev.ownerEmail}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{ev.deviceName}</td>
                      <td className="px-4 py-2.5">
                        <StatusDot
                          tone={
                            ev.decision === "permitted"
                              ? "positive"
                              : ev.decision === "denied"
                                ? "danger"
                                : "warning"
                          }
                          label={ev.decision}
                        />
                      </td>
                      <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {ev.reason}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                        {formatDateTime(ev.timestamp, ar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : auditData.roleEvents.length === 0 ? (
          <EmptyState
            icon={<Shield className="h-6 w-6" />}
            title={ar ? "لا توجد تغييرات أدوار مسجلة" : "No role change events yet"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المنفّذ" : "Actor"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المستخدم المستهدف" : "Target User"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التغيير" : "Transition"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التوقيت" : "Timestamp"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {auditData.roleEvents.map((re) => (
                  <tr key={re.id} className="hover:bg-accent/40">
                    <td className="px-4 py-2.5 text-foreground">{re.actorEmail}</td>
                    <td className="px-4 py-2.5 font-medium text-foreground">{re.targetEmail}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-primary">
                      {re.previousRole} → {re.newRole}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                      {formatDateTime(re.createdAt, ar)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
