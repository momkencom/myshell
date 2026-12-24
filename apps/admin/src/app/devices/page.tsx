"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Search, Server } from "lucide-react";
import { useAdmin, useAdminStream } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import { AdminLatencySparkline, PulsingTunnelDot } from "@/components/latency-sparkline";
import {
  adminFetch,
  type AdminDeviceRecord,
  type AdminDeviceResourceAlert,
} from "@/lib/admin-types";
import { formatRelativeTime } from "@/lib/utils";

export default function AdminDevicesPage() {
  const { ar, refreshNonce } = useAdmin();
  const stream = useAdminStream();
  const [devices, setDevices] = useState<AdminDeviceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline" | "revoked">("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const alertsByDevice = useMemo(() => {
    const map = new Map<string, AdminDeviceResourceAlert[]>();
    for (const alert of stream.alerts) {
      const list = map.get(alert.deviceId) ?? [];
      list.push(alert);
      map.set(alert.deviceId, list);
    }
    return map;
  }, [stream.alerts]);

  const loadDevices = async () => {
    setLoading(true);
    const res = await adminFetch<{ devices: AdminDeviceRecord[] }>("/v1/admin/devices");
    if (res.ok) {
      setDevices(res.data.devices ?? []);
    } else {
      toast.error(res.error);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadDevices();
  }, [refreshNonce]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (statusFilter !== "all" && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.hostname.toLowerCase().includes(q) ||
        d.ownerEmail.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q)
      );
    });
  }, [devices, search, statusFilter]);

  const handlePolicyChange = async (
    device: AdminDeviceRecord,
    nextMode: "read-only" | "restricted" | "full",
  ) => {
    setBusyId(device.id);
    const res = await adminFetch<{ ok: boolean; device: { policyMode: string; shellEnabled: boolean } }>(
      `/v1/admin/devices/${encodeURIComponent(device.id)}/policy`,
      {
        method: "PATCH",
        body: JSON.stringify({
          mode: nextMode,
          shellEnabled: nextMode === "read-only" ? false : device.shellEnabled,
        }),
      },
    );
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar ? `تم تحديث سياسة ${device.name}` : `Updated policy for ${device.name}`,
    );
    void loadDevices();
  };

  const handleToggleShell = async (device: AdminDeviceRecord) => {
    if (device.policyMode === "read-only") return;
    setBusyId(device.id);
    const res = await adminFetch(`/v1/admin/devices/${encodeURIComponent(device.id)}/policy`, {
      method: "PATCH",
      body: JSON.stringify({
        mode: device.policyMode,
        shellEnabled: !device.shellEnabled,
      }),
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? !device.shellEnabled
          ? "تم تفعيل الطرفية"
          : "تم تعطيل الطرفية"
        : !device.shellEnabled
          ? "Shell enabled"
          : "Shell disabled",
    );
    void loadDevices();
  };

  const handleRevoke = async (device: AdminDeviceRecord) => {
    setBusyId(device.id);
    const res = await adminFetch(`/v1/admin/devices/${encodeURIComponent(device.id)}/revoke`, {
      method: "POST",
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(ar ? `تم إلغاء الجهاز ${device.name}` : `Revoked device ${device.name}`);
    void loadDevices();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "أسطول الأجهزة" : "Global Fleet"}
        title={ar ? "إدارة جميع الأجهزة والسياسات" : "Devices Fleet & Policy Overrides"}
        description={
          ar
            ? "استعراض الأجهزة عبر جميع المستخدمين، ومراقبة الأنفاق الحية ومؤشرات الأداء وتعديل سياسة الوصول أو إلغاء الجهاز."
            : "Cross-tenant device inventory with live WebSocket tunnel status, host metrics, policy overrides, and emergency revocation."
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute start-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "بحث بالاسم أو المالك أو المضيف..." : "Search name, host, owner..."}
            className="h-8.5 w-full rounded-md border border-input bg-card pe-3 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "online", "offline", "revoked"] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                statusFilter === status
                  ? "border-primary bg-primary/12 text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {status === "all"
                ? ar
                  ? `الكل (${devices.length})`
                  : `All (${devices.length})`
                : status === "online"
                  ? ar
                    ? "متصل"
                    : "Online"
                  : status === "offline"
                    ? ar
                      ? "غير متصل"
                      : "Offline"
                    : ar
                      ? "ملغى"
                      : "Revoked"}
            </button>
          ))}
        </div>
      </div>

      <SurfaceCard>
        {loading ? (
          <LoadingBlock rows={5} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Server className="h-6 w-6" />}
            title={ar ? "لا توجد أجهزة مطابقة" : "No matching devices"}
            description={
              ar
                ? "لم يتم العثور على أجهزة مسجلة تطابق معايير البحث."
                : "No enrolled devices matched the current filter."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجهاز" : "Device"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المالك" : "Owner"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحالة" : "Status"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الموارد" : "Metrics"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "السياسة" : "Policy"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الطرفية" : "Shell"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "آخر نبضة" : "Heartbeat"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراء" : "Action"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filtered.map((device) => {
                  const isBusy = busyId === device.id;
                  const revoked = device.status === "revoked";
                  return (
                    <tr key={device.id} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{device.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {device.hostname} · {device.platform} · v{device.agentVersion}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{device.ownerEmail}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          <StatusDot
                            tone={
                              device.status === "online"
                                ? "positive"
                                : revoked
                                  ? "danger"
                                  : "neutral"
                            }
                            label={device.status}
                          />
                          {device.liveTunnelConnected ? (
                            <div className="flex flex-col gap-1">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                <PulsingTunnelDot
                                  tone={
                                    device.tunnelLatencyMs === undefined
                                      ? "good"
                                      : device.tunnelLatencyMs < 120
                                        ? "good"
                                        : device.tunnelLatencyMs < 300
                                          ? "warn"
                                          : "slow"
                                  }
                                />
                                <span>{ar ? "نفق WS حي" : "Live WS tunnel"}</span>
                              </span>
                              <AdminLatencySparkline
                                {...(device.tunnelLatencyHistory !== undefined
                                  ? { samples: device.tunnelLatencyHistory }
                                  : {})}
                                {...(device.tunnelLatencyMs !== undefined
                                  ? { latestMs: device.tunnelLatencyMs }
                                  : {})}
                              />
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        <div className="space-y-1">
                          {device.metrics ? (
                            <span>
                              CPU {Math.round(device.metrics.cpuPercent ?? 0)}% · RAM{" "}
                              {Math.round(device.metrics.memoryPercent ?? 0)}% · Disk{" "}
                              {Math.round(device.metrics.diskPercent ?? 0)}%
                            </span>
                          ) : (
                            <span>—</span>
                          )}
                          {(alertsByDevice.get(device.id) ?? []).length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {(alertsByDevice.get(device.id) ?? []).map((alert) => (
                                <span
                                  key={alert.id}
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                    alert.severity === "critical"
                                      ? "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                      : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                  }`}
                                >
                                  <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                                  <span>{alert.kind.toUpperCase()}</span>
                                  {alert.value !== null ? <span>{alert.value}%</span> : null}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Policy for ${device.name}`}
                          value={device.policyMode}
                          disabled={isBusy || revoked}
                          onChange={(e) =>
                            void handlePolicyChange(
                              device,
                              e.target.value as "read-only" | "restricted" | "full",
                            )
                          }
                          className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground disabled:opacity-50"
                        >
                          <option value="read-only">read-only</option>
                          <option value="restricted">restricted</option>
                          <option value="full">full</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          disabled={isBusy || revoked || device.policyMode === "read-only"}
                          onClick={() => void handleToggleShell(device)}
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                            device.shellEnabled
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : "border-border bg-background text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {device.shellEnabled
                            ? ar
                              ? "مفعّل"
                              : "Enabled"
                            : ar
                              ? "معطّل"
                              : "Off"}
                        </button>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatRelativeTime(device.lastHeartbeatAt, ar)}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {revoked ? (
                          <span className="text-[11px] text-muted-foreground">
                            {ar ? "ملغى" : "Revoked"}
                          </span>
                        ) : (
                          <InlineConfirmButton
                            label={ar ? "إلغاء" : "Revoke"}
                            confirmLabel={ar ? "تأكيد الإلغاء" : "Confirm revoke"}
                            disabled={isBusy}
                            onConfirm={() => handleRevoke(device)}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
