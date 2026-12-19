"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, ChevronDown, ChevronUp, Network, ScrollText, Shield } from "lucide-react";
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
  type AdminMcpGatewayLogRecord,
  type AdminMcpGatewaysResponse,
  type AdminPlatformAuditResponse,
} from "@/lib/admin-types";
import { formatDateTime } from "@/lib/utils";

type LogTab = "executions" | "gateway" | "audit" | "roles";

export default function AdminLogsPage() {
  const { ar, refreshNonce } = useAdmin();
  const [tab, setTab] = useState<LogTab>("executions");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [gwDecisionFilter, setGwDecisionFilter] = useState("all");
  const [expandedGwId, setExpandedGwId] = useState<string | null>(null);
  const [execLogs, setExecLogs] = useState<AdminExecutionLogRecord[]>([]);
  const [gwLogs, setGwLogs] = useState<AdminMcpGatewayLogRecord[]>([]);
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

      const [logRes, audRes, gwRes] = await Promise.all([
        adminFetch<{ logs: AdminExecutionLogRecord[] }>(
          `/v1/admin/execution-logs?${params.toString()}`,
        ),
        adminFetch<AdminPlatformAuditResponse>("/v1/admin/platform-audit?limit=120"),
        adminFetch<AdminMcpGatewaysResponse>("/v1/admin/mcp-gateways?limit=150"),
      ]);
      if (cancelled) return;
      if (logRes.ok) setExecLogs(logRes.data.logs ?? []);
      else toast.error(logRes.error);
      if (audRes.ok) setAuditData(audRes.data);
      else toast.error(audRes.error);
      if (gwRes.ok) setGwLogs(gwRes.data.logs ?? []);
      else toast.error(gwRes.error);
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce, sourceFilter, statusFilter]);

  const filteredGwLogs =
    gwDecisionFilter === "all"
      ? gwLogs
      : gwLogs.filter((l) => l.decision === gwDecisionFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "المراقبة والتدقيق" : "Observability & Audit"}
        title={ar ? "سجلات التنفيذ وبوابة MCP والتدقيق" : "Execution, Gateway & Audit Logs"}
        description={
          ar
            ? "سجل غير قابل للتعديل لجميع استدعاءات بوابة MCP والأدوات والقرارات الأمنية وتغييرات الأدوار."
            : "Cross-tenant record of MCP Gateway routed calls, app tool executions, policy audit events, and role changes."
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
                key: "gateway",
                label: ar ? `بوابة MCP (${gwLogs.length})` : `MCP Gateway (${gwLogs.length})`,
                icon: Network,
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
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
        ) : tab === "gateway" ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by decision"
              value={gwDecisionFilter}
              onChange={(e) => setGwDecisionFilter(e.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
            >
              <option value="all">{ar ? "كل القرارات" : "All decisions"}</option>
              <option value="permitted">permitted</option>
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
        ) : tab === "gateway" ? (
          filteredGwLogs.length === 0 ? (
            <EmptyState
              icon={<Network className="h-6 w-6" />}
              title={ar ? "لا توجد سجلات بوابة MCP مطابقة" : "No MCP Gateway logs recorded yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الأداة والبوابة" : "Tool & Gateway"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المصدر" : "Upstream"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "القرار" : "Decision"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "الزمن" : "Latency"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التوقيت" : "Time"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "تفاصيل" : "Details"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredGwLogs.map((log) => {
                    const expanded = expandedGwId === log.id;
                    return (
                      <React.Fragment key={log.id}>
                        <tr className="hover:bg-accent/40">
                          <td className="px-4 py-2.5">
                            <p dir="ltr" className="font-mono font-medium text-foreground rtl:text-right">
                              {log.toolName}
                            </p>
                            <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                              /{log.gatewaySlug} · {log.tokenName} · {log.rpcMethod}
                            </p>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">{log.ownerEmail}</td>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-foreground">{log.upstreamName}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {log.upstreamType} · {log.risk}
                            </p>
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusDot
                              tone={
                                log.decision === "permitted" && log.status === "success"
                                  ? "positive"
                                  : log.decision === "approval-required"
                                    ? "warning"
                                    : "danger"
                              }
                              label={`${log.decision} (${log.status})`}
                            />
                            <p dir="ltr" className="max-w-[200px] truncate font-mono text-[11px] text-muted-foreground rtl:text-right">
                              {log.policyReason}
                            </p>
                          </td>
                          <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                            {log.latencyMs}ms · {log.httpStatus}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                            {formatDateTime(log.createdAt, ar)}
                          </td>
                          <td className="px-4 py-2.5 text-end">
                            <button
                              type="button"
                              onClick={() => setExpandedGwId(expanded ? null : log.id)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                              aria-label="Toggle gateway log details"
                            >
                              {expanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </td>
                        </tr>
                        {expanded ? (
                          <tr className="bg-muted/20">
                            <td colSpan={7} className="px-4 py-3 space-y-2">
                              <div className="grid gap-3 md:grid-cols-2">
                                <div>
                                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                                    Args Preview
                                  </p>
                                  <pre dir="ltr" className="max-h-32 overflow-auto rounded border bg-background p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
                                    {log.argsPreview || "{}"}
                                  </pre>
                                </div>
                                <div>
                                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                                    Result Preview ({log.redactedCount} redacted)
                                  </p>
                                  <pre dir="ltr" className="max-h-32 overflow-auto rounded border bg-background p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
                                    {log.resultPreview || "—"}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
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
