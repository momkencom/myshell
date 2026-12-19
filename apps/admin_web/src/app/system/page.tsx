"use client";

import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Eye,
  HardDrive,
  Lock,
  Plus,
  X,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  KpiTile,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminBackupInfo,
  type AdminOverviewResponse,
  type AdminTableInspectResponse,
} from "@/lib/admin-types";
import { formatBytes, formatDateTime, formatUptime } from "@/lib/utils";

export default function AdminSystemPage() {
  const { ar, refreshNonce } = useAdmin();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [backups, setBackups] = useState<AdminBackupInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingBackup, setCreatingBackup] = useState(false);

  // Safe table inspector state
  const [inspectedTable, setInspectedTable] = useState<string | null>(null);
  const [tableData, setTableData] = useState<AdminTableInspectResponse | null>(null);
  const [tableLoading, setTableLoading] = useState(false);

  const loadSystem = async () => {
    setLoading(true);
    const [ovRes, bkRes] = await Promise.all([
      adminFetch<AdminOverviewResponse>("/v1/admin/overview"),
      adminFetch<{ backups: AdminBackupInfo[] }>("/v1/admin/system/backups"),
    ]);
    if (ovRes.ok) setOverview(ovRes.data);
    else toast.error(ovRes.error);
    if (bkRes.ok) setBackups(bkRes.data.backups ?? []);
    else toast.error(bkRes.error);
    setLoading(false);
  };

  useEffect(() => {
    void loadSystem();
  }, [refreshNonce]);

  const loadTableRecords = async (table: string, offset = 0) => {
    setInspectedTable(table);
    setTableLoading(true);
    const res = await adminFetch<AdminTableInspectResponse>(
      `/v1/admin/system/tables/${encodeURIComponent(table)}?limit=15&offset=${offset}`,
    );
    setTableLoading(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setTableData(res.data);
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    const res = await adminFetch<{ ok: boolean; backup: AdminBackupInfo }>("/v1/admin/system/backups", {
      method: "POST",
    });
    setCreatingBackup(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم إنشاء نسخة احتياطية موثقة: ${res.data.backup.filename}`
        : `Verified backup created: ${res.data.backup.filename}`,
    );
    void loadSystem();
  };

  const handleDeleteBackup = async (filename: string) => {
    const res = await adminFetch(`/v1/admin/system/backups/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(ar ? "تم حذف النسخة الاحتياطية" : "Backup deleted");
    void loadSystem();
  };

  const tableEntries = overview ? Object.entries(overview.system.tableCounts) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "صحة البنية التحتية" : "Infrastructure"}
        title={ar ? "قاعدة البيانات والنسخ الاحتياطي" : "Database, Backups & Record Inspector"}
        description={
          ar
            ? "إنشاء وتنزيل نسخ SQLite احتياطية مفحوصة، واستعراض سجلات الجداول بأمان مع إخفاء جميع كلمات المرور والأسرار."
            : "Create verified SQLite backups on demand and safely inspect table records with all secrets, hashes, and ciphertexts omitted."
        }
        actions={
          <button
            type="button"
            disabled={creatingBackup}
            onClick={() => void handleCreateBackup()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {creatingBackup
                ? ar
                  ? "جارٍ النسخ..."
                  : "Creating..."
                : ar
                  ? "إنشاء نسخة احتياطية"
                  : "Create SQLite Backup"}
            </span>
          </button>
        }
      />

      {loading && !overview ? (
        <LoadingBlock rows={6} />
      ) : overview ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile
              label={ar ? "حجم قاعدة البيانات" : "SQLite Size"}
              value={formatBytes(overview.system.dbSizeBytes)}
              meta={overview.system.dbPath}
              icon={<HardDrive className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "مدة التشغيل" : "Process Uptime"}
              value={formatUptime(overview.system.uptimeSeconds, ar)}
              meta={overview.system.nodeVersion}
              icon={<Cpu className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "تشفير الخزنة" : "Vault Master Key"}
              value={
                overview.system.vaultKeyConfigured
                  ? overview.system.vaultKeySource === "local-file"
                    ? ar
                      ? "تلقائي"
                      : "Auto Local"
                    : ar
                      ? "مضبوط"
                      : "Env Active"
                  : ar
                    ? "مفقود"
                    : "Unset"
              }
              meta={
                overview.system.vaultKeySource === "local-file"
                  ? "data/.myshell-vault.key"
                  : "MYSHELL_VAULT_KEY"
              }
              tone={overview.system.vaultKeyConfigured ? "positive" : "warning"}
              icon={<Lock className="h-4 w-4" />}
            />
            <KpiTile
              label={ar ? "النسخ الاحتياطية" : "SQLite Backups"}
              value={backups.length}
              meta={
                backups[0]
                  ? formatBytes(backups[0].sizeBytes)
                  : ar
                    ? "لا توجد نسخ بعد"
                    : "none created yet"
              }
              icon={<Archive className="h-4 w-4" />}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SurfaceCard
              title={ar ? "جداول SQLite" : "SQLite Table Row Counts"}
              description={
                ar
                  ? "اضغط استعراض لعرض الصفوف مع حجب الأعمدة السرية."
                  : "Click Inspect on any table to browse sanitized records."
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجدول" : "Table"}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{ar ? "الصفوف" : "Rows"}</th>
                      <th className="px-4 py-2.5 text-end font-medium">{ar ? "معاينة" : "Inspect"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {tableEntries.map(([table, count]) => (
                      <tr
                        key={table}
                        className={`hover:bg-accent/40 ${inspectedTable === table ? "bg-primary/8" : ""}`}
                      >
                        <td className="px-4 py-2 font-mono text-foreground">{table}</td>
                        <td className="px-4 py-2 text-end font-mono tabular-nums text-foreground">
                          {count.toLocaleString()}
                        </td>
                        <td className="px-4 py-2 text-end">
                          <button
                            type="button"
                            onClick={() => void loadTableRecords(table, 0)}
                            className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
                          >
                            <Eye className="h-3 w-3" />
                            <span>{ar ? "استعراض" : "Inspect"}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>

            <SurfaceCard
              title={ar ? "النسخ الاحتياطية لـ SQLite" : "Verified SQLite Backups"}
              description={
                ar
                  ? "يتم التحقق من سلامة كل نسخة عبر integrity_check قبل حفظها."
                  : "Hot backups verified with PRAGMA integrity_check and stored with 0600 permissions."
              }
            >
              {backups.length === 0 ? (
                <EmptyState
                  icon={<Database className="h-6 w-6" />}
                  title={ar ? "لا توجد نسخ احتياطية بعد" : "No backups created yet"}
                  description={
                    ar
                      ? "اضغط على إنشاء نسخة احتياطية لإنشاء لقطة آمنة من القاعدة."
                      : "Click Create SQLite Backup above to snapshot the live database."
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-medium">{ar ? "الملف" : "Snapshot"}</th>
                        <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحجم" : "Size"}</th>
                        <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراءات" : "Actions"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {backups.map((b) => (
                        <tr key={b.filename} className="hover:bg-accent/40">
                          <td className="px-4 py-2.5">
                            <p dir="ltr" className="font-mono font-medium text-foreground rtl:text-right">
                              {b.filename}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {formatDateTime(b.createdAt, ar)}
                            </p>
                          </td>
                          <td dir="ltr" className="px-4 py-2.5 tabular-nums text-muted-foreground rtl:text-right">
                            {formatBytes(b.sizeBytes)}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center justify-end gap-2">
                              <a
                                href={`/v1/admin/system/backups/${encodeURIComponent(b.filename)}/download`}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
                              >
                                <Download className="h-3 w-3" />
                                <span>{ar ? "تنزيل" : "Download"}</span>
                              </a>
                              <InlineConfirmButton
                                label={ar ? "حذف" : "Delete"}
                                confirmLabel={ar ? "تأكيد" : "Confirm"}
                                onConfirm={() => handleDeleteBackup(b.filename)}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          </div>

          {inspectedTable ? (
            <SurfaceCard
              title={
                ar
                  ? `معاينة الجدول: ${inspectedTable}`
                  : `Sanitized Table Records: ${inspectedTable}`
              }
              description={
                ar
                  ? "تم استبعاد أعمدة كلمات المرور والهاشات والنصوص المشفرة تلقائياً من المعاينة."
                  : "Password hashes, token hashes, and encrypted ciphertexts are automatically stripped server-side."
              }
              actions={
                <div className="flex items-center gap-2">
                  {tableData && tableData.total > tableData.limit ? (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <button
                        type="button"
                        disabled={tableData.offset === 0 || tableLoading}
                        onClick={() =>
                          void loadTableRecords(
                            inspectedTable,
                            Math.max(0, tableData.offset - tableData.limit),
                          )
                        }
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background disabled:opacity-40"
                        aria-label="Previous page"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <span className="px-1.5 tabular-nums">
                        {tableData.offset + 1}–{Math.min(tableData.total, tableData.offset + tableData.rows.length)} /{" "}
                        {tableData.total}
                      </span>
                      <button
                        type="button"
                        disabled={tableData.offset + tableData.limit >= tableData.total || tableLoading}
                        onClick={() =>
                          void loadTableRecords(inspectedTable, tableData.offset + tableData.limit)
                        }
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-border bg-background disabled:opacity-40"
                        aria-label="Next page"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTable(null);
                      setTableData(null);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground"
                    aria-label="Close inspector"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              }
            >
              {tableLoading ? (
                <LoadingBlock rows={4} />
              ) : !tableData || tableData.rows.length === 0 ? (
                <EmptyState
                  title={ar ? "الجدول فارغ حالياً" : "No rows in this table"}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                      <tr>
                        {tableData.columns.map((col) => (
                          <th key={col} className="px-3 py-2 text-start font-mono font-medium whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {tableData.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-accent/40">
                          {tableData.columns.map((col) => {
                            const val = row[col];
                            return (
                              <td
                                key={col}
                                dir="ltr"
                                className="max-w-[240px] truncate px-3 py-2 font-mono text-[11px] text-foreground rtl:text-right"
                                title={val === null || val === undefined ? "" : String(val)}
                              >
                                {val === null || val === undefined ? (
                                  <span className="text-muted-foreground">null</span>
                                ) : typeof val === "boolean" ? (
                                  <StatusDot
                                    tone={val ? "positive" : "neutral"}
                                    label={String(val)}
                                  />
                                ) : (
                                  String(val)
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
