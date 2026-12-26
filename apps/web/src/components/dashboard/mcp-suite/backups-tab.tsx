"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Check, HardDrive, Play, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatArchiveSize,
  type BackupArchiveRow,
  type BackupJobRow,
  type DatabaseConnectionRow,
} from "./types";

interface BackupsTabProps {
  ar: boolean;
  devices: DeviceRecord[];
  dbConnections: DatabaseConnectionRow[];
  backupJobs: BackupJobRow[];
  backupArchives: BackupArchiveRow[];
  onPostJson: (url: string, body: unknown, successMsg: string) => Promise<boolean>;
  onDeleteItem: (url: string, successMsg: string) => Promise<void>;
  onReload: () => Promise<void>;
}

export function BackupsTab({
  ar,
  devices,
  dbConnections,
  backupJobs,
  backupArchives,
  onPostJson,
  onDeleteItem,
  onReload,
}: BackupsTabProps) {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [deleteArchiveTarget, setDeleteArchiveTarget] = React.useState<BackupArchiveRow | null>(null);

  const [backupDeviceId, setBackupDeviceId] = React.useState("");
  const [backupEngine, setBackupEngine] = React.useState<"filesystem" | "sqlite" | "postgres" | "mysql">("sqlite");
  const [backupConnectionId, setBackupConnectionId] = React.useState("workspace-sqlite-ro");
  const [backupPath, setBackupPath] = React.useState("/app/data");
  const [backupName, setBackupName] = React.useState("");
  const [backupSchedulePreset, setBackupSchedulePreset] = React.useState<string>("0 3 * * *");
  const [backupSchedule, setBackupSchedule] = React.useState("0 3 * * *");
  const [backupRetention, setBackupRetention] = React.useState("7");
  const [backupBusyId, setBackupBusyId] = React.useState<string | null>(null);
  const [creatingBackupNow, setCreatingBackupNow] = React.useState(false);

  React.useEffect(() => {
    if (!backupDeviceId && devices[0]?.id) {
      setBackupDeviceId(devices[0].id);
    }
  }, [devices, backupDeviceId]);

  const matchingDbConnections = React.useMemo(
    () => dbConnections.filter((conn) => backupEngine !== "filesystem" && conn.engine === backupEngine),
    [dbConnections, backupEngine],
  );

  React.useEffect(() => {
    if (backupEngine === "filesystem") return;
    if (
      matchingDbConnections.length > 0 &&
      !matchingDbConnections.some((c) => c.id === backupConnectionId)
    ) {
      setBackupConnectionId(matchingDbConnections[0]!.id);
    }
  }, [backupEngine, matchingDbConnections, backupConnectionId]);

  const handleCreateBackupJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupDeviceId || !backupName.trim()) return;
    const isDb = backupEngine !== "filesystem";
    const payload: Record<string, unknown> = {
      deviceId: backupDeviceId,
      name: backupName.trim(),
      engine: backupEngine,
      scheduleExpression: backupSchedule.trim() || "0 3 * * *",
      retentionCount: Math.max(1, Math.min(90, Math.floor(Number(backupRetention) || 7))),
    };
    if (isDb && backupConnectionId) {
      payload.connectionId = backupConnectionId;
    } else {
      payload.targetPath = backupPath.trim();
    }
    const ok = await onPostJson(
      "/v1/mcp-suite/backups/jobs",
      payload,
      ar ? "تم إنشاء مهمة النسخ متوقفة بانتظار التأكيد" : "Backup job created awaiting confirmation",
    );
    if (ok) {
      setBackupName("");
      setCreateOpen(false);
    }
  };

  const handleCreateBackupNow = async () => {
    if (!backupDeviceId) return;
    setCreatingBackupNow(true);
    try {
      const isDb = backupEngine !== "filesystem";
      const payload: Record<string, unknown> = {
        deviceId: backupDeviceId,
        engine: backupEngine,
        retentionCount: Math.max(1, Math.min(90, Math.floor(Number(backupRetention) || 7))),
      };
      if (isDb && backupConnectionId) {
        payload.connectionId = backupConnectionId;
      } else {
        payload.targetPath = backupPath.trim();
      }
      const res = await authFetch("/v1/mcp-suite/backups/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        archive?: BackupArchiveRow;
        executedViaAgent?: boolean;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "فشل إنشاء النسخة الاحتياطية" : "Backup creation failed"));
        return;
      }
      toast.success(
        data.executedViaAgent
          ? ar
            ? `تم إنشاء أرشيف مشفّر (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
            : `Encrypted archive created (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
          : ar
            ? "الوكيل غير متصل — تمت جدولة النسخة"
            : "Agent offline — backup queued",
      );
      setCreateOpen(false);
      await onReload();
    } finally {
      setCreatingBackupNow(false);
    }
  };

  const handleRunBackupJobNow = async (jobId: string) => {
    setBackupBusyId(jobId);
    try {
      const res = await authFetch(`/v1/mcp-suite/backups/jobs/${encodeURIComponent(jobId)}/run`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        archive?: BackupArchiveRow;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تشغيل مهمة النسخ" : "Failed to run backup job"));
        return;
      }
      toast.success(
        ar
          ? `تم تنفيذ النسخة (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`
          : `Backup job completed (${formatArchiveSize(data.archive?.sizeBytes ?? 0)})`,
      );
      await onReload();
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleVerifyArchive = async (archiveId: string) => {
    setBackupBusyId(archiveId);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/backups/archives/${encodeURIComponent(archiveId)}/verify`,
        { method: "POST" },
      );
      const data = (await res.json()) as {
        verified?: boolean;
        reason?: string;
        error?: string;
      };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر التحقق من الأرشيف" : "Archive verification failed"));
        return;
      }
      if (data.verified) {
        toast.success(
          ar ? "تم التحقق من سلامة وفك تشفير الأرشيف" : "Archive SHA-256 & AES-GCM integrity verified",
        );
      } else {
        toast.error(
          data.reason ?? (ar ? "الأرشيف تالف أو مفتاح التشفير غير مطابق" : "Archive integrity check failed"),
        );
      }
      await onReload();
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleConfirmDeleteArchive = async () => {
    if (!deleteArchiveTarget) return;
    await onDeleteItem(
      `/v1/mcp-suite/backups/archives/${encodeURIComponent(deleteArchiveTarget.id)}`,
      ar ? "تم حذف الأرشيف" : "Archive deleted",
    );
    setDeleteArchiveTarget(null);
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">
                {ar ? "النسخ الاحتياطي الآلي" : "Automated Backups"}
              </h3>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {ar
                  ? "تبدأ المهام متوقفة بانتظار التأكيد؛ التشفير بـ AES-256-GCM والتنظيف التلقائي."
                  : "Jobs pause until confirmed; AES-256-GCM encrypted and pruned by retention."}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "مهمة أو نسخة فورية" : "New Backup"}
            </Button>
          </div>

          <ul className="divide-y divide-border border-t border-border pt-2">
            {backupJobs.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">{job.name}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    <span><bdi dir="ltr">{job.engine || "filesystem"}</bdi></span>
                    <span className="mx-1.5">·</span>
                    <span
                      className={
                        job.status === "active"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }
                    >
                      {job.status}
                    </span>
                    <span className="mx-1.5">·</span>
                    <span>{job.deviceName}</span>
                    <span className="mx-1.5">·</span>
                    <bdi dir="ltr">{job.targetPath}</bdi>
                    <span className="mx-1.5">·</span>
                    <bdi dir="ltr">{job.scheduleExpression}</bdi>
                    <span className="mx-1.5">·</span>
                    <span className="tabular-nums">keep {job.retentionCount}</span>
                  </div>
                  {job.nextRunAt && job.status === "active" && (
                    <div className="mt-0.5 text-[10px] text-muted-foreground font-mono tabular-nums">
                      {ar ? "التشغيل القادم:" : "Next run:"}{" "}
                      <bdi dir="ltr">{job.nextRunAt.slice(0, 16).replace("T", " ")} UTC</bdi>
                    </div>
                  )}
                  {job.lastError && (
                    <div className="mt-0.5 text-[10px] text-destructive font-mono">
                      <bdi dir="ltr">{job.lastError}</bdi>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {job.status === "awaiting_confirmation" && (
                    <Button
                      type="button"
                      size="sm"
                      className="whitespace-nowrap"
                      onClick={() =>
                        void onPostJson(
                          `/v1/mcp-suite/backups/jobs/${encodeURIComponent(job.id)}/confirm`,
                          {},
                          ar ? "تم تأكيد المهمة وتفعيل الجدولة" : "Backup job confirmed and activated",
                        )
                      }
                    >
                      {ar ? "تأكيد" : "Confirm"}
                    </Button>
                  )}
                  {job.status === "active" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap"
                      disabled={backupBusyId === job.id}
                      onClick={() => void handleRunBackupJobNow(job.id)}
                    >
                      <Play className="size-3" />
                      {backupBusyId === job.id
                        ? ar ? "جارٍ..." : "Running..."
                        : ar ? "تشغيل الآن" : "Run now"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
            {backupJobs.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد مهام نسخ احتياطي." : "No backup jobs configured."}
              </li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "الأرشيفات المشفرة (AES-256-GCM)" : "Encrypted Archives (AES-256-GCM)"}
            </h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {backupArchives.length}
            </span>
          </div>
          <ul className="divide-y divide-border">
            {backupArchives.map((arc) => (
              <li key={arc.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono font-medium break-all text-foreground">
                      <bdi dir="ltr">{arc.archiveName}</bdi>
                    </span>
                    {arc.verifiedAt && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <Check className="size-3" />
                        {ar ? "موثّق" : "Verified"}
                      </span>
                    )}
                  </div>
                  <div className="text-muted-foreground font-mono text-[11px] tabular-nums">
                    <bdi dir="ltr">{arc.engine || "filesystem"}</bdi> · {arc.deviceName} ·{" "}
                    <bdi dir="ltr">{arc.targetPath}</bdi> · {formatArchiveSize(arc.sizeBytes)} · {arc.status}
                  </div>
                  {arc.checksumSha256 && (
                    <div className="font-mono text-[10px] text-muted-foreground">
                      SHA-256: <bdi dir="ltr">{arc.checksumSha256.slice(0, 16)}…</bdi>
                    </div>
                  )}
                  {arc.errorMessage && (
                    <div className="font-mono text-[10px] text-destructive">
                      <bdi dir="ltr">{arc.errorMessage}</bdi>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {arc.status === "completed" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap"
                      disabled={backupBusyId === arc.id}
                      onClick={() => void handleVerifyArchive(arc.id)}
                      aria-label={`Verify ${arc.archiveName}`}
                    >
                      <ShieldCheck className="size-3.5" />
                      {backupBusyId === arc.id
                        ? ar ? "جارٍ..." : "Verifying..."
                        : ar ? "تحقق" : "Verify"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setDeleteArchiveTarget(arc)}
                    aria-label={`Delete ${arc.archiveName}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
            {backupArchives.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد أرشيفات بعد." : "No backup archives yet."}
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Create Backup Job / Instant Snapshot Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ar ? "إعداد النسخ الاحتياطي المشفر" : "Configure Encrypted Backup"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "أنشئ مهمة مجدولة (بانتظار التأكيد) أو نفّذ نسخة احتياطية مشفرة فوراً."
                : "Schedule a recurring backup job (paused until confirmed) or capture an immediate snapshot."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void handleCreateBackupJob(e)}>
            <div className="space-y-1">
              <label htmlFor="bkp-device" className="block text-[11px] font-medium text-muted-foreground">
                {ar ? "الجهاز المتصل" : "Device"}
              </label>
              <select
                id="bkp-device"
                value={backupDeviceId}
                onChange={(e) => setBackupDeviceId(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="bkp-engine" className="block text-[11px] font-medium text-muted-foreground">
                {ar ? "المحرك" : "Engine"}
              </label>
              <select
                id="bkp-engine"
                value={backupEngine}
                onChange={(e) =>
                  setBackupEngine(e.target.value as "filesystem" | "sqlite" | "postgres" | "mysql")
                }
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="sqlite">SQLite (.backup / Vault DB)</option>
                <option value="postgres">PostgreSQL (Vault DSN)</option>
                <option value="mysql">MySQL (Vault DSN)</option>
                <option value="filesystem">{ar ? "مجلد ملفات (مقيّد)" : "Filesystem (Confined path)"}</option>
              </select>
            </div>

            {backupEngine !== "filesystem" ? (
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="bkp-conn" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "اتصال قاعدة البيانات (الخزينة)" : "Registered Database Connection"}
                </label>
                <select
                  id="bkp-conn"
                  value={backupConnectionId}
                  onChange={(e) => setBackupConnectionId(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  {matchingDbConnections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.engine})
                    </option>
                  ))}
                  {matchingDbConnections.length === 0 && (
                    <option value="">
                      {ar
                        ? "لا توجد اتصالات مسجلة لهذا المحرك (أضف واحداً في تبويب قواعد البيانات)"
                        : "No connections for this engine — register one in Databases tab"}
                    </option>
                  )}
                </select>
              </div>
            ) : (
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="bkp-path" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "المسار المسموح على الجهاز" : "Confined target path"}
                </label>
                <input
                  id="bkp-path"
                  required
                  dir="ltr"
                  value={backupPath}
                  onChange={(e) => setBackupPath(e.target.value)}
                  placeholder="/app/data"
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
                />
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="bkp-name" className="block text-[11px] font-medium text-muted-foreground">
                {ar ? "اسم المهمة" : "Job name"}
              </label>
              <input
                id="bkp-name"
                required
                value={backupName}
                onChange={(e) => setBackupName(e.target.value)}
                placeholder={ar ? "نسخ يومي للقاعدة" : "Nightly DB Snapshot"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div className="space-y-1">
                <label htmlFor="bkp-preset" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "الجدول" : "Cadence"}
                </label>
                <select
                  id="bkp-preset"
                  value={backupSchedulePreset}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBackupSchedulePreset(val);
                    if (val !== "custom") setBackupSchedule(val);
                  }}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  <option value="0 * * * *">{ar ? "كل ساعة" : "Hourly"}</option>
                  <option value="0 */6 * * *">{ar ? "كل 6 ساعات" : "Every 6h"}</option>
                  <option value="0 3 * * *">{ar ? "يومياً 03:00 UTC" : "Daily 03:00"}</option>
                  <option value="0 3 * * 0">{ar ? "أسبوعياً" : "Weekly"}</option>
                  <option value="custom">{ar ? "مخصص" : "Custom Cron"}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="bkp-retention" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "الاحتفاظ" : "Retain"}
                </label>
                <input
                  id="bkp-retention"
                  type="number"
                  min={1}
                  max={90}
                  value={backupRetention}
                  onChange={(e) => setBackupRetention(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            {backupSchedulePreset === "custom" && (
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="bkp-cron" className="block text-[11px] font-medium text-muted-foreground">
                  {ar ? "تعبير Cron (UTC)" : "Cron expression (UTC)"}
                </label>
                <input
                  id="bkp-cron"
                  dir="ltr"
                  value={backupSchedule}
                  onChange={(e) => setBackupSchedule(e.target.value)}
                  placeholder="0 3 * * *"
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
                />
              </div>
            )}

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="whitespace-nowrap"
                disabled={
                  !backupDeviceId ||
                  creatingBackupNow ||
                  (backupEngine !== "filesystem" && !backupConnectionId)
                }
                onClick={() => void handleCreateBackupNow()}
              >
                <HardDrive className="size-3.5" />
                {creatingBackupNow
                  ? ar ? "جارٍ النسخ..." : "Backing up..."
                  : ar ? "نسخ فوري الآن" : "Backup now"}
              </Button>
              <Button
                type="submit"
                size="sm"
                className="whitespace-nowrap"
                disabled={!backupDeviceId || (backupEngine !== "filesystem" && !backupConnectionId)}
              >
                {ar ? "إنشاء مسودة مهمة" : "Draft scheduled job"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Archive Confirmation Dialog */}
      <Dialog
        open={deleteArchiveTarget !== null}
        onOpenChange={(open) => !open && setDeleteArchiveTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{ar ? "حذف الأرشيف المشفّر؟" : "Delete Encrypted Archive?"}</DialogTitle>
            <DialogDescription>
              {ar ? "سيتم حذف الأرشيف نهائياً:" : "This archive will be permanently removed:"}{" "}
              <code className="font-mono text-xs text-foreground">{deleteArchiveTarget?.archiveName}</code>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteArchiveTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleConfirmDeleteArchive()}>
              {ar ? "حذف" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
