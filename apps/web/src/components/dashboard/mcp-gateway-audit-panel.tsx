"use client";

import * as React from "react";
import type { McpGatewayLogRecord, McpGatewayRecord } from "@myshell/contracts";
import { ChevronDown, ChevronUp, RefreshCw, ScrollText, Search } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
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
import { SemanticStatus } from "./status-label";

interface McpGatewayAuditPanelProps {
  gateways: McpGatewayRecord[];
  activeGatewayId: string;
  refreshSignal: number;
}

export function McpGatewayAuditPanel({
  gateways,
  activeGatewayId,
  refreshSignal,
}: McpGatewayAuditPanelProps) {
  const { t, locale } = useLocale();
  const isAr = locale === "ar";

  const [gatewayFilter, setGatewayFilter] = React.useState<string>("all");
  const [decisionFilter, setDecisionFilter] = React.useState<string>("all");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [query, setQuery] = React.useState<string>("");
  const [logs, setLogs] = React.useState<McpGatewayLogRecord[]>([]);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const loadLogs = React.useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "120" });
      if (gatewayFilter !== "all") params.set("gatewayId", gatewayFilter);
      if (decisionFilter !== "all") params.set("decision", decisionFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (query.trim()) params.set("q", query.trim());

      const res = await authFetch(`/v1/mcp-gateway/logs?${params.toString()}`);
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { logs?: McpGatewayLogRecord[] };
      setLogs(data.logs ?? []);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [gatewayFilter, decisionFilter, statusFilter, query, t.empty.error]);

  React.useEffect(() => {
    void loadLogs();
  }, [loadLogs, refreshSignal]);

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(isAr ? "ar-SA" : "en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  return (
    <Card className="gap-4 py-5 shadow-none">
      <CardHeader className="px-5 pb-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <ScrollText className="size-4 text-primary" aria-hidden="true" />
              <span>{t.gateway.auditTitle}</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">{t.gateway.auditDesc}</p>
          </div>
          <div className="flex items-center gap-2">
            {activeGatewayId && gatewayFilter !== activeGatewayId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setGatewayFilter(activeGatewayId)}
                className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
              >
                {isAr ? "تصفية بالبوابة الحالية" : "Current Gateway"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{t.actions.refresh}</span>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-5 space-y-4">
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search
              className="pointer-events-none absolute top-1/2 start-3 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.gateway.auditSearchPlaceholder}
              className="min-h-[40px] ps-9 text-xs"
            />
          </div>

          <div className="md:col-span-3">
            <Select value={gatewayFilter} onValueChange={setGatewayFilter}>
              <SelectTrigger className="min-h-[40px] w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t.filters.all}</SelectItem>
                {gateways.map((gw) => (
                  <SelectItem key={gw.id} value={gw.id}>
                    {gw.name} ({gw.slug})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select value={decisionFilter} onValueChange={setDecisionFilter}>
              <SelectTrigger className="min-h-[40px] w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t.gateway.allDecisions}</SelectItem>
                <SelectItem value="permitted">{t.statusLabels.permitted}</SelectItem>
                <SelectItem value="denied">{t.statusLabels.denied}</SelectItem>
                <SelectItem value="approval-required">{t.reasons["approval-required"]}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="min-h-[40px] w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t.gateway.allStatuses}</SelectItem>
                <SelectItem value="success">success</SelectItem>
                <SelectItem value="denied">denied</SelectItem>
                <SelectItem value="approval-required">approval-required</SelectItem>
                <SelectItem value="error">error</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="rounded-lg border border-dashed py-10 px-4 text-center text-xs text-muted-foreground">
            {loading ? t.empty.loading : t.gateway.auditEmpty}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[860px] text-start text-xs">
              <thead className="border-b bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5 text-start font-medium">{t.table.time}</th>
                  <th className="px-3.5 py-2.5 text-start font-medium">{t.gateway.selectorLabel}</th>
                  <th className="px-3.5 py-2.5 text-start font-medium">{t.gateway.upstreamCol}</th>
                  <th className="px-3.5 py-2.5 text-start font-medium">{t.tokens.toolLabel}</th>
                  <th className="px-3.5 py-2.5 text-start font-medium">{t.gateway.decisionCol}</th>
                  <th className="px-3.5 py-2.5 text-end font-medium">{t.gateway.latencyCol}</th>
                  <th className="px-3.5 py-2.5 text-end font-medium">{t.table.action}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.map((log) => {
                  const expanded = expandedId === log.id;
                  return (
                    <React.Fragment key={log.id}>
                      <tr className="hover:bg-muted/30">
                        <td className="px-3.5 py-2.5 tabular-nums text-muted-foreground whitespace-nowrap">
                          {formatTimestamp(log.createdAt)}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-medium truncate max-w-[140px]">{log.gatewayName}</div>
                          <div dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                            /{log.gatewaySlug} · {log.tokenName}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-medium truncate max-w-[150px]">{log.upstreamName}</div>
                          <div dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                            {log.upstreamType} · {log.rpcMethod}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <code dir="ltr" className="font-mono font-medium block max-w-[200px] truncate rtl:text-right">
                            {log.toolName}
                          </code>
                          <span className="text-[11px] text-muted-foreground">
                            {t.risks[log.risk] ?? log.risk}
                            {log.redactedCount > 0 ? ` · ${log.redactedCount} ${t.console.redactedCountLabel}` : ""}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="space-y-0.5">
                            <SemanticStatus
                              tone={
                                log.decision === "permitted" && log.status === "success"
                                  ? "success"
                                  : log.decision === "approval-required"
                                    ? "warning"
                                    : "danger"
                              }
                              icon={
                                log.decision === "permitted"
                                  ? "check"
                                  : log.decision === "approval-required"
                                    ? "lock"
                                    : "denied"
                              }
                              label={`${t.statusLabels[log.decision === "approval-required" ? "pending" : log.decision]} (${log.status})`}
                            />
                            <div dir="ltr" className="max-w-[200px] truncate font-mono text-[11px] text-muted-foreground rtl:text-right">
                              {log.policyReason}
                            </div>
                          </div>
                        </td>
                        <td dir="ltr" className="px-3.5 py-2.5 text-end font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                          {log.latencyMs}ms · {log.httpStatus}
                        </td>
                        <td className="px-3.5 py-2.5 text-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Inspect log payload"
                            onClick={() => setExpandedId(expanded ? null : log.id)}
                            className="size-8"
                          >
                            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                          </Button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-muted/20">
                          <td colSpan={7} className="px-4 py-3 space-y-2.5">
                            <div className="flex flex-wrap gap-4 text-[11px] text-muted-foreground">
                              <span>
                                <strong>{isAr ? "العميل:" : "Agent:"}</strong>{" "}
                                <code dir="ltr" className="font-mono text-foreground">{log.clientAgent}</code>
                              </span>
                              <span>
                                <strong>{isAr ? "الأداة الأصلية:" : "Original Tool:"}</strong>{" "}
                                <code dir="ltr" className="font-mono text-foreground">{log.originalToolName}</code>
                              </span>
                              <span>
                                <strong>{isAr ? "السبب:" : "Policy Reason:"}</strong>{" "}
                                <code dir="ltr" className="font-mono text-foreground">{log.policyReason}</code>
                              </span>
                            </div>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              <div className="space-y-1">
                                <div className="text-[11px] font-medium text-muted-foreground">
                                  {isAr ? "ملخص الوسائط (منقّح)" : "Arguments Preview (Redacted)"}
                                </div>
                                <pre
                                  dir="ltr"
                                  className="max-h-36 overflow-auto rounded-md border bg-background p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all"
                                >
                                  {log.argsPreview || "{}"}
                                </pre>
                              </div>
                              <div className="space-y-1">
                                <div className="text-[11px] font-medium text-muted-foreground">
                                  {isAr ? "ملخص النتيجة (منقّح)" : "Result Preview (Redacted)"}
                                </div>
                                <pre
                                  dir="ltr"
                                  className="max-h-36 overflow-auto rounded-md border bg-background p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all"
                                >
                                  {log.resultPreview || "—"}
                                </pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
