"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Lock, Radio, ShieldCheck, Variable } from "lucide-react";
import { useAdmin, useAdminStream } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { adminFetch, type AdminSecurityResponse } from "@/lib/admin-types";
import { formatDateTime, formatRelativeTime } from "@/lib/utils";

type SecurityTab = "approvals" | "audit-feed" | "tokens" | "vault" | "env";

export default function AdminSecurityPage() {
  const { ar, refreshNonce } = useAdmin();
  const stream = useAdminStream();
  const [data, setData] = useState<AdminSecurityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SecurityTab>("approvals");
  const [busyId, setBusyId] = useState<string | null>(null);
  const latestAuditId = stream.auditEvents[0]?.id ?? "";

  const loadData = async () => {
    setLoading(true);
    const res = await adminFetch<AdminSecurityResponse>("/v1/admin/security");
    if (res.ok) setData(res.data);
    else toast.error(res.error);
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, [refreshNonce, latestAuditId]);

  useEffect(() => {
    if (tab === "audit-feed" && stream.unreadAuditCount > 0) {
      stream.clearUnreadAudit();
    }
  }, [tab, stream.unreadAuditCount, stream.clearUnreadAudit]);

  const handleResolveApproval = async (id: string, resolution: "approved" | "rejected") => {
    setBusyId(id);
    const res = await adminFetch(`/v1/admin/approvals/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ resolution }),
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      resolution === "approved"
        ? ar
          ? "تمت الموافقة على الطلب"
          : "Approval granted"
        : ar
          ? "تم رفض الطلب"
          : "Approval rejected",
    );
    void loadData();
  };

  const handleRevokeToken = async (id: string) => {
    setBusyId(id);
    const res = await adminFetch(`/v1/admin/mcp-tokens/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(ar ? "تم إلغاء مفتاح MCP" : "MCP token revoked");
    void loadData();
  };

  const approvals = data?.approvals ?? [];
  const tokens = data?.mcpTokens ?? [];
  const vaultSecrets = data?.vaultSecrets ?? [];
  const envVariables = data?.envVariables ?? [];
  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "الأمان والحوكمة" : "Security & Governance"}
        title={ar ? "الموافقات ومفاتيح MCP والخزنة والمتغيرات" : "Approvals, Tokens & Secrets Metadata"}
        description={
          ar
            ? "إدارة الموافقات الحساسة وإلغاء مفاتيح MCP. قيم الخزنة ومتغيرات البيئة تبقى للكتابة فقط ولا تُعرض أبداً."
            : "Resolve approval gates, revoke MCP tokens, and audit Vault/Env metadata. Secret values are strictly write-only."
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-3">
        {(
          [
            {
              key: "approvals",
              label: ar
                ? `الموافقات (${pendingCount} معلق)`
                : `Approvals (${pendingCount} pending)`,
              icon: ShieldCheck,
            },
            {
              key: "audit-feed",
              label: ar
                ? `بث التدقيق الحي (${stream.auditEvents.length}${stream.unreadAuditCount > 0 ? ` · +${stream.unreadAuditCount}` : ""})`
                : `Live Audit Feed (${stream.auditEvents.length}${stream.unreadAuditCount > 0 ? ` · +${stream.unreadAuditCount}` : ""})`,
              icon: Radio,
            },
            {
              key: "tokens",
              label: ar ? `مفاتيح MCP (${tokens.length})` : `MCP Tokens (${tokens.length})`,
              icon: KeyRound,
            },
            {
              key: "vault",
              label: ar
                ? `أسرار الخزنة (${vaultSecrets.length})`
                : `Vault Metadata (${vaultSecrets.length})`,
              icon: Lock,
            },
            {
              key: "env",
              label: ar
                ? `متغيرات البيئة (${envVariables.length})`
                : `Env Metadata (${envVariables.length})`,
              icon: Variable,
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

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={5} />
        ) : tab === "approvals" ? (
          approvals.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6" />}
              title={ar ? "لا توجد طلبات موافقة حالياً" : "No approval requests yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الأداة والأمر" : "Tool & Command"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الخطورة" : "Risk"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الإنشاء" : "Created"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "القرار" : "Decision"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {approvals.map((a) => (
                    <tr key={a.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-mono font-medium text-foreground">{a.toolName}</p>
                        <p className="max-w-sm truncate font-mono text-[11px] text-muted-foreground">
                          {a.command}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{a.ownerEmail}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{a.risk}</td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={
                            a.status === "approved"
                              ? "positive"
                              : a.status === "rejected"
                                ? "danger"
                                : "warning"
                          }
                          label={a.status}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(a.createdAt, ar)}
                      </td>
                      <td className="px-4 py-3">
                        {a.status === "pending" ? (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => void handleResolveApproval(a.id, "approved")}
                              className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {ar ? "موافقة" : "Approve"}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => void handleResolveApproval(a.id, "rejected")}
                              className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
                            >
                              {ar ? "رفض" : "Reject"}
                            </button>
                          </div>
                        ) : (
                          <p className="text-end text-[11px] text-muted-foreground">
                            {formatDateTime(a.resolvedAt, ar)}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "audit-feed" ? (
          stream.auditEvents.length === 0 ? (
            <EmptyState
              icon={<Radio className="h-6 w-6" />}
              title={ar ? "بانتظار أحداث التدقيق الحية..." : "Waiting for live audit events..."}
              description={
                ar
                  ? `حالة البث: ${stream.connectionState}`
                  : `SSE stream status: ${stream.connectionState}`
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <div className="flex items-center justify-between border-b border-border/80 bg-muted/20 px-4 py-2 text-xs">
                <StatusDot
                  tone={
                    stream.connectionState === "connected"
                      ? "positive"
                      : stream.connectionState === "reconnecting" ||
                          stream.connectionState === "connecting"
                        ? "warning"
                        : "neutral"
                  }
                  label={
                    stream.connectionState === "connected"
                      ? ar
                        ? "بث تدقيق مباشر متصل"
                        : "Live audit SSE connected"
                      : stream.connectionState === "reconnecting"
                        ? ar
                          ? `إعادة الاتصال #${stream.attempt}`
                          : `Reconnecting (attempt #${stream.attempt})`
                        : stream.connectionState
                  }
                />
                {stream.lastEventAt ? (
                  <span className="tabular-nums text-muted-foreground">
                    {ar ? "آخر حدث:" : "Last event:"} {formatRelativeTime(stream.lastEventAt, ar)}
                  </span>
                ) : null}
              </div>
              <table className="w-full min-w-[820px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحدث والمجموعة" : "Action & Group"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك والجهاز" : "Owner & Device"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الخطورة" : "Risk"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "القرار" : "Decision"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "السبب" : "Reason"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التوقيت" : "Time"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {stream.auditEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-accent/40">
                      <td className="px-4 py-2.5">
                        <p className="font-mono font-medium text-foreground">{ev.action}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ev.toolGroup} · {ev.actor}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="text-foreground">{ev.deviceName}</p>
                        <p className="text-[11px] text-muted-foreground">{ev.ownerEmail}</p>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                        {ev.risk}
                      </td>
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
                        {ev.reason || "—"}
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
        ) : tab === "tokens" ? (
          tokens.length === 0 ? (
            <EmptyState
              icon={<KeyRound className="h-6 w-6" />}
              title={ar ? "لا توجد مفاتيح MCP مصدرة" : "No MCP tokens issued yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الاسم والبادئة" : "Name & Prefix"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر استخدام" : "Last Used"}</th>
                    <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراء" : "Action"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {tokens.map((t) => (
                    <tr key={t.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{t.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{t.prefix}…</p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{t.ownerEmail}</td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={t.status === "active" ? "positive" : "danger"}
                          label={t.status}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(t.lastUsedAt, ar)}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {t.status === "active" ? (
                          <InlineConfirmButton
                            disabled={busyId === t.id}
                            label={ar ? "إلغاء المفتاح" : "Revoke"}
                            confirmLabel={ar ? "تأكيد" : "Confirm"}
                            onConfirm={() => handleRevokeToken(t.id)}
                          />
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            {formatDateTime(t.revokedAt, ar)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === "vault" ? (
          vaultSecrets.length === 0 ? (
            <EmptyState
              icon={<Lock className="h-6 w-6" />}
              title={ar ? "لا توجد أسرار محفوظة بالخزنة" : "No vault secrets stored yet"}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-xs">
                <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الاسم" : "Secret Name"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "النطاق" : "Scope"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "القناع" : "Hint (Write-Only)"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "الإصدار" : "Version"}</th>
                    <th className="px-4 py-2.5 text-start font-medium">{ar ? "التحديث" : "Updated"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {vaultSecrets.map((s) => (
                    <tr key={s.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3 font-mono font-medium text-foreground">{s.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">{s.ownerEmail}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{s.scope}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {s.maskedHint || "••••••"}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">v{s.version}</td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(s.updatedAt, ar)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : envVariables.length === 0 ? (
          <EmptyState
            icon={<Variable className="h-6 w-6" />}
            title={ar ? "لا توجد متغيرات بيئة مسجلة" : "No environment variables registered yet"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المفتاح" : "Key"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "النطاق" : "Scope"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المزامنة" : "Sync"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "النوع" : "Type"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "التحديث" : "Updated"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {envVariables.map((ev) => (
                  <tr key={ev.id} className="hover:bg-accent/40">
                    <td className="px-4 py-3 font-mono font-medium text-foreground">{ev.key}</td>
                    <td className="px-4 py-3 text-muted-foreground">{ev.ownerEmail}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{ev.scope}</td>
                    <td className="px-4 py-3">
                      <StatusDot
                        tone={ev.syncStatus === "synced" ? "positive" : "warning"}
                        label={`${ev.syncDirection} · ${ev.syncStatus}`}
                      />
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {ev.isSecret ? (ar ? "سري" : "secret") : ar ? "عادي" : "plain"}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">
                      {formatRelativeTime(ev.updatedAt, ar)}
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
