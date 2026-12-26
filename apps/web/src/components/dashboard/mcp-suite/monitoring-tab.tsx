"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AlertRow, AlertRuleRow, CheckRow, UpdateScanRow } from "./types";

interface MonitoringTabProps {
  ar: boolean;
  devices: DeviceRecord[];
  alerts: AlertRow[];
  checks: CheckRow[];
  alertRules: AlertRuleRow[];
  updateScans: UpdateScanRow[];
  historyCount: number;
  onPostJson: (url: string, body: unknown, successMsg: string) => Promise<boolean>;
  onDeleteItem: (url: string, successMsg: string) => Promise<void>;
}

export function MonitoringTab({
  ar,
  devices,
  alerts,
  checks,
  alertRules,
  updateScans,
  historyCount,
  onPostJson,
  onDeleteItem,
}: MonitoringTabProps) {
  const [addCheckOpen, setAddCheckOpen] = React.useState(false);
  const [checkName, setCheckName] = React.useState("");
  const [checkUrl, setCheckUrl] = React.useState("");

  const [addRuleOpen, setAddRuleOpen] = React.useState(false);
  const [ruleName, setRuleName] = React.useState("");
  const [ruleMetric, setRuleMetric] = React.useState<"cpu" | "memory" | "disk">("cpu");
  const [ruleThreshold, setRuleThreshold] = React.useState("85");
  const [ruleSeverity, setRuleSeverity] = React.useState<"info" | "warning" | "critical">("warning");
  const [ruleDeviceId, setRuleDeviceId] = React.useState("");

  const [scanningDeviceId, setScanningDeviceId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<{
    kind: "check" | "rule";
    id: string;
    name: string;
  } | null>(null);

  const handleAddCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onPostJson(
      "/v1/mcp-suite/checks",
      { name: checkName, targetUrl: checkUrl },
      ar ? "تم إضافة الفحص" : "Check added",
    );
    if (ok) {
      setCheckName("");
      setCheckUrl("");
      setAddCheckOpen(false);
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onPostJson(
      "/v1/mcp-suite/alert-rules",
      {
        name: ruleName,
        metric: ruleMetric,
        threshold: Number(ruleThreshold) || 85,
        severity: ruleSeverity,
        deviceId: ruleDeviceId || null,
      },
      ar ? "تم حفظ قاعدة التنبيه" : "Alert rule created",
    );
    if (ok) {
      setRuleName("");
      setRuleDeviceId("");
      setAddRuleOpen(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === "check") {
      await onDeleteItem(
        `/v1/mcp-suite/checks/${encodeURIComponent(deleteTarget.id)}`,
        ar ? "تم حذف الفحص" : "Check deleted",
      );
    } else {
      await onDeleteItem(
        `/v1/mcp-suite/alert-rules/${encodeURIComponent(deleteTarget.id)}`,
        ar ? "تم حذف القاعدة" : "Rule deleted",
      );
    }
    setDeleteTarget(null);
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "التنبيهات وسجل القياس" : "Alerts & Metrics History"}
            </h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {historyCount} {ar ? "لقطة" : "samples"}
            </span>
          </div>
          {alerts.length === 0 ? (
            <p className="py-4 text-xs text-muted-foreground">
              {ar ? "لا توجد تنبيهات نشطة حالياً." : "No monitoring alerts recorded."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {alerts.map((alert) => (
                <li key={alert.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{alert.title}</div>
                    <div className="mt-0.5 text-muted-foreground">
                      {alert.severity} · {alert.status}
                      {alert.deviceName ? ` · ${alert.deviceName}` : ""}
                    </div>
                  </div>
                  {alert.status === "open" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 whitespace-nowrap"
                      onClick={() =>
                        void onPostJson(
                          `/v1/mcp-suite/alerts/${encodeURIComponent(alert.id)}/clear`,
                          {},
                          ar ? "تم إغلاق التنبيه" : "Alert cleared",
                        )
                      }
                    >
                      {ar ? "إغلاق" : "Clear"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "فحوصات التوافر (HTTP)" : "Uptime Checks"}
            </h3>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setAddCheckOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "إضافة فحص" : "Add Check"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {checks.map((chk) => (
              <li key={chk.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">{chk.name}</div>
                  <div className="mt-0.5 text-muted-foreground font-mono">
                    <bdi dir="ltr">{chk.targetUrl}</bdi> · {chk.lastStatus}
                    {chk.lastLatencyMs !== null ? (
                      <span className="tabular-nums"> · {chk.lastLatencyMs}ms</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={() =>
                      void onPostJson(
                        `/v1/mcp-suite/checks/${encodeURIComponent(chk.id)}/run`,
                        {},
                        ar ? "تم تنفيذ الفحص" : "Check executed",
                      )
                    }
                    aria-label="Run check"
                  >
                    <Play className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setDeleteTarget({ kind: "check", id: chk.id, name: chk.name })}
                    aria-label="Delete check"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
            {checks.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد فحوصات بعد." : "No uptime checks yet."}
              </li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "قواعد التنبيه التلقائية" : "Alert Rules"}
            </h3>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setAddRuleOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "إضافة قاعدة" : "Add Rule"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {alertRules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{rule.name}</div>
                  <div className="mt-0.5 text-muted-foreground font-mono">
                    {rule.metric.toUpperCase()} ≥ <span className="tabular-nums">{rule.threshold}%</span> · {rule.severity}
                    {rule.deviceId
                      ? ` · ${devices.find((d) => d.id === rule.deviceId)?.name ?? rule.deviceId}`
                      : ` · ${ar ? "كل الأجهزة" : "all devices"}`}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setDeleteTarget({ kind: "rule", id: rule.id, name: rule.name })}
                  aria-label="Delete rule"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            ))}
            {alertRules.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد قواعد تنبيه بعد." : "No alert rules yet."}
              </li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <h3 className="text-sm font-semibold">
            {ar ? "فحص تحديثات النظام (OS Updates)" : "OS Update Scans"}
          </h3>
          <ul className="divide-y divide-border">
            {devices.map((device) => {
              const scan = updateScans.find((s) => s.deviceId === device.id);
              const busy = scanningDeviceId === device.id;
              return (
                <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground">{device.name}</div>
                    <div className="mt-0.5 text-muted-foreground font-mono tabular-nums">
                      {scan
                        ? `${scan.manager} · ${scan.pendingCount} ${ar ? "تحديث" : "pending"} · ${scan.securityCount} ${ar ? "أمني" : "security"} · ${new Date(scan.scannedAt).toLocaleString()}`
                        : device.status === "online"
                          ? ar
                            ? "لم يتم الفحص بعد"
                            : "Not scanned yet"
                          : ar
                            ? "الجهاز غير متصل"
                            : "Device offline"}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 whitespace-nowrap"
                    disabled={device.status !== "online" || busy}
                    onClick={() => {
                      setScanningDeviceId(device.id);
                      void onPostJson(
                        `/v1/mcp-suite/updates/${encodeURIComponent(device.id)}/scan`,
                        {},
                        ar ? `تم فحص تحديثات ${device.name}` : `Scanned updates for ${device.name}`,
                      ).finally(() => setScanningDeviceId(null));
                    }}
                  >
                    <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
                    {ar ? "فحص" : "Scan"}
                  </Button>
                </li>
              );
            })}
            {devices.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد أجهزة مسجلة." : "No registered devices."}
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Add Check Dialog */}
      <Dialog open={addCheckOpen} onOpenChange={setAddCheckOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "إضافة فحص توافر HTTP" : "Add HTTP Uptime Check"}</DialogTitle>
            <DialogDescription>
              {ar ? "راقب توفر خدمة أو نقطة نهاية HTTP بشكل دوري." : "Monitor endpoint availability and response latency."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAddCheck(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "اسم الفحص" : "Check Name"}</label>
              <input
                required
                value={checkName}
                onChange={(e) => setCheckName(e.target.value)}
                placeholder={ar ? "واجهة الإنتاج" : "Production API"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "الرابط المستهدف" : "Target URL"}</label>
              <input
                required
                type="url"
                dir="ltr"
                value={checkUrl}
                onChange={(e) => setCheckUrl(e.target.value)}
                placeholder="https://example.com/health"
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddCheckOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="size-3.5" />
                {ar ? "إضافة" : "Add Check"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Alert Rule Dialog */}
      <Dialog open={addRuleOpen} onOpenChange={setAddRuleOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "إضافة قاعدة تنبيه تلقائية" : "Add Alert Rule"}</DialogTitle>
            <DialogDescription>
              {ar ? "أصدر تنبيهاً عندما يتجاوز الجهاز الحد المحدد." : "Trigger an alert when a device metric crosses a threshold."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAddRule(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "اسم القاعدة" : "Rule Name"}</label>
              <input
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder={ar ? "ضغط المعالج" : "High CPU Usage"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "الجهاز" : "Scope Device"}</label>
              <select
                value={ruleDeviceId}
                onChange={(e) => setRuleDeviceId(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              >
                <option value="">{ar ? "جميع الأجهزة" : "All devices"}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">{ar ? "المؤشر" : "Metric"}</label>
                <select
                  value={ruleMetric}
                  onChange={(e) => setRuleMetric(e.target.value as "cpu" | "memory" | "disk")}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  <option value="cpu">CPU %</option>
                  <option value="memory">RAM %</option>
                  <option value="disk">Disk %</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">{ar ? "الحد %" : "Threshold %"}</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={ruleThreshold}
                  onChange={(e) => setRuleThreshold(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">{ar ? "الخطورة" : "Severity"}</label>
                <select
                  value={ruleSeverity}
                  onChange={(e) => setRuleSeverity(e.target.value as "info" | "warning" | "critical")}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  <option value="warning">{ar ? "تحذير" : "warning"}</option>
                  <option value="critical">{ar ? "حرج" : "critical"}</option>
                  <option value="info">{ar ? "معلومة" : "info"}</option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddRuleOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="size-3.5" />
                {ar ? "حفظ القاعدة" : "Save Rule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.kind === "check"
                ? ar ? "حذف فحص التوافر؟" : "Delete Uptime Check?"
                : ar ? "حذف قاعدة التنبيه؟" : "Delete Alert Rule?"}
            </DialogTitle>
            <DialogDescription>
              {ar ? "سيتم إزالة هذا العنصر نهائياً:" : "This item will be permanently deleted:"}{" "}
              <strong className="font-medium text-foreground">{deleteTarget?.name}</strong>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleConfirmDelete()}>
              {ar ? "حذف" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
