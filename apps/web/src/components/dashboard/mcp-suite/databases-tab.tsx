"use client";

import * as React from "react";
import { Activity, Check, Download, History, KeyRound, Layers, Play, Plus, Trash2 } from "lucide-react";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type {
  DatabaseColumnRow,
  DatabaseConnectionRow,
  DatabaseForeignKeyRow,
  DatabaseIndexRow,
  DatabaseTableRow,
  DatabaseTestStatus,
  HistoryRow,
} from "./types";

interface DatabasesTabProps {
  ar: boolean;
  dbConnections: DatabaseConnectionRow[];
  selectedDbId: string;
  onSelectDbId: (id: string) => void;
  historyRows: HistoryRow[];
  onDeleteItem: (url: string, successMsg: string) => Promise<void>;
  onReload: () => Promise<void>;
}

export function DatabasesTab({
  ar,
  dbConnections,
  selectedDbId,
  onSelectDbId,
  historyRows,
  onDeleteItem,
  onReload,
}: DatabasesTabProps) {
  const [addDbOpen, setAddDbOpen] = React.useState(false);
  const [deleteDbTarget, setDeleteDbTarget] = React.useState<DatabaseConnectionRow | null>(null);
  const [inspectedHistory, setInspectedHistory] = React.useState<HistoryRow | null>(null);

  const [dbTables, setDbTables] = React.useState<DatabaseTableRow[]>([]);
  const [dbSchemas, setDbSchemas] = React.useState<string[]>([]);
  const [activeDbSchema, setActiveDbSchema] = React.useState<string | null>(null);
  const [selectedTable, setSelectedTable] = React.useState<string | null>(null);
  const [dbColumns, setDbColumns] = React.useState<DatabaseColumnRow[]>([]);
  const [dbIndexes, setDbIndexes] = React.useState<DatabaseIndexRow[]>([]);
  const [dbForeignKeys, setDbForeignKeys] = React.useState<DatabaseForeignKeyRow[]>([]);
  const [dbTableMeta, setDbTableMeta] = React.useState<{
    estimatedRows: number | null;
    sizeBytes: number | null;
    ddl: string | null;
  } | null>(null);
  const [dbSchemaTab, setDbSchemaTab] = React.useState<"columns" | "indexes" | "foreignKeys">("columns");
  const [dbTestStatus, setDbTestStatus] = React.useState<DatabaseTestStatus | null>(null);
  const [dbTesting, setDbTesting] = React.useState(false);
  const [dbSql, setDbSql] = React.useState(
    "SELECT id, name, platform, status FROM devices ORDER BY enrolled_at DESC LIMIT 20",
  );
  const [dbRows, setDbRows] = React.useState<Array<Record<string, unknown>> | null>(null);
  const [dbColumnsOrder, setDbColumnsOrder] = React.useState<string[]>([]);
  const [dbTruncated, setDbTruncated] = React.useState(false);
  const [dbDurationMs, setDbDurationMs] = React.useState<number | null>(null);
  const [dbLastExplain, setDbLastExplain] = React.useState(false);
  const [dbError, setDbError] = React.useState<string | null>(null);
  const [dbRunning, setDbRunning] = React.useState(false);

  const [newDbName, setNewDbName] = React.useState("");
  const [newDbEngine, setNewDbEngine] = React.useState<"sqlite" | "postgres" | "mysql">("postgres");
  const [newDbDsn, setNewDbDsn] = React.useState("");
  const [newDbNotes, setNewDbNotes] = React.useState("");

  const loadDbTables = React.useCallback(async (connectionId: string, schema?: string | null) => {
    setDbError(null);
    setSelectedTable(null);
    setDbColumns([]);
    setDbIndexes([]);
    setDbForeignKeys([]);
    setDbTableMeta(null);
    setDbSchemaTab("columns");
    try {
      const res = await authFetch(`/v1/mcp-suite/databases/${encodeURIComponent(connectionId)}/tables`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(schema ? { schema } : {}),
      });
      const data = (await res.json()) as {
        tables?: DatabaseTableRow[];
        schemas?: string[];
        activeSchema?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setDbTables([]);
        setDbSchemas([]);
        setActiveDbSchema(null);
        setDbError(data.error ?? "failed-to-load-tables");
        return;
      }
      setDbTables(data.tables ?? []);
      setDbSchemas(data.schemas ?? []);
      setActiveDbSchema(data.activeSchema ?? null);
    } catch {
      setDbError("failed-to-load-tables");
    }
  }, []);

  React.useEffect(() => {
    if (selectedDbId) {
      setDbTestStatus(null);
      void loadDbTables(selectedDbId);
    }
  }, [selectedDbId, loadDbTables]);

  const handleTestDbConnection = async (connectionId = selectedDbId) => {
    setDbTesting(true);
    setDbError(null);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/databases/${encodeURIComponent(connectionId)}/test`,
        { method: "POST" },
      );
      const data = (await res.json()) as DatabaseTestStatus & { error?: string };
      if (!res.ok || !data.ok) {
        setDbTestStatus(null);
        const msg = data.error ?? "connection-test-failed";
        setDbError(msg);
        toast.error(msg);
        return;
      }
      setDbTestStatus(data);
      toast.success(
        ar
          ? `تم التحقق من الاتصال (${data.latencyMs} مللي ثانية)`
          : `Connected (${data.engine} · ${data.latencyMs}ms)`,
      );
    } finally {
      setDbTesting(false);
    }
  };

  const handleSelectTable = async (tableName: string) => {
    setSelectedTable(tableName);
    setDbSchemaTab("columns");
    setDbError(null);
    const qualified =
      activeDbSchema && activeDbSchema !== "main" && activeDbSchema !== "public"
        ? `${activeDbSchema}.${tableName}`
        : tableName;
    setDbSql(`SELECT * FROM ${qualified} LIMIT 20`);
    const res = await authFetch(
      `/v1/mcp-suite/databases/${encodeURIComponent(selectedDbId)}/schema`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table: tableName,
          ...(activeDbSchema ? { schema: activeDbSchema } : {}),
        }),
      },
    );
    const data = (await res.json()) as {
      columns?: DatabaseColumnRow[];
      indexes?: DatabaseIndexRow[];
      foreignKeys?: DatabaseForeignKeyRow[];
      estimatedRows?: number | null;
      sizeBytes?: number | null;
      ddl?: string | null;
      error?: string;
    };
    if (!res.ok) {
      setDbColumns([]);
      setDbIndexes([]);
      setDbForeignKeys([]);
      setDbTableMeta(null);
      setDbError(data.error ?? "schema-load-failed");
      return;
    }
    setDbColumns(data.columns ?? []);
    setDbIndexes(data.indexes ?? []);
    setDbForeignKeys(data.foreignKeys ?? []);
    setDbTableMeta({
      estimatedRows: data.estimatedRows ?? null,
      sizeBytes: data.sizeBytes ?? null,
      ddl: data.ddl ?? null,
    });
  };

  const handleRunQuery = async (e?: React.FormEvent, explain = false) => {
    if (e) e.preventDefault();
    setDbRunning(true);
    setDbError(null);
    setDbLastExplain(explain);
    try {
      const res = await authFetch(
        `/v1/mcp-suite/databases/${encodeURIComponent(selectedDbId)}/query`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql: dbSql, explain }),
        },
      );
      const data = (await res.json()) as {
        rows?: Array<Record<string, unknown>>;
        columns?: string[];
        truncated?: boolean;
        durationMs?: number;
        error?: string;
      };
      if (!res.ok) {
        setDbRows(null);
        setDbColumnsOrder([]);
        setDbDurationMs(null);
        setDbError(data.error ?? "query-failed");
        return;
      }
      const nextRows = data.rows ?? [];
      setDbRows(nextRows);
      setDbColumnsOrder(
        data.columns && data.columns.length > 0
          ? data.columns
          : Object.keys(nextRows[0] ?? {}),
      );
      setDbTruncated(Boolean(data.truncated));
      setDbDurationMs(typeof data.durationMs === "number" ? data.durationMs : null);
    } finally {
      setDbRunning(false);
    }
  };

  const handleExportResults = (format: "csv" | "json") => {
    if (!dbRows || dbRows.length === 0) return;
    const cols = dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {});
    const content =
      format === "json"
        ? JSON.stringify(dbRows, null, 2)
        : [
            cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(","),
            ...dbRows.map((row) =>
              cols
                .map((col) => {
                  const val = row[col];
                  const str =
                    val === null || val === undefined
                      ? ""
                      : typeof val === "object"
                        ? JSON.stringify(val)
                        : String(val);
                  return `"${str.replace(/"/g, '""')}"`;
                })
                .join(","),
            ),
          ].join("\n");
    const blob = new Blob([content], {
      type: format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedDbId}-${selectedTable ?? "query"}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleAddDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch("/v1/mcp-suite/databases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newDbName,
        engine: newDbEngine,
        connectionString: newDbDsn,
        notes: newDbNotes,
      }),
    });
    const data = (await res.json()) as { connection?: DatabaseConnectionRow; error?: string };
    if (!res.ok || !data.connection) {
      toast.error(data.error ?? (ar ? "تعذر حفظ الاتصال" : "Could not save connection"));
      return;
    }
    setNewDbName("");
    setNewDbDsn("");
    setNewDbNotes("");
    setAddDbOpen(false);
    onSelectDbId(data.connection.id);
    toast.success(ar ? "تم حفظ سلسلة الاتصال مشفّرة في الخزينة" : "Connection saved encrypted in Vault");
    await onReload();
  };

  const handleConfirmDeleteDb = async () => {
    if (!deleteDbTarget) return;
    const removedId = deleteDbTarget.id;
    await onDeleteItem(
      `/v1/mcp-suite/databases/${encodeURIComponent(removedId)}`,
      ar ? "تم حذف اتصال قاعدة البيانات" : "Connection removed",
    );
    if (selectedDbId === removedId) {
      onSelectDbId("workspace-sqlite-ro");
    }
    setDeleteDbTarget(null);
  };

  return (
    <>
      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="rounded-lg border border-border bg-card p-4 space-y-3 lg:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{ar ? "قواعد البيانات" : "Read-Only Databases"}</h3>
              <Button
                type="button"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => setAddDbOpen(true)}
              >
                <Plus className="size-3.5" />
                {ar ? "تسجيل قاعدة" : "Register"}
              </Button>
            </div>
            <ul className="divide-y divide-border">
              {dbConnections.map((conn) => {
                const selected = selectedDbId === conn.id;
                return (
                  <li key={conn.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onSelectDbId(conn.id)}
                      className={`min-w-0 flex-1 text-start ${selected ? "font-semibold text-primary" : "text-foreground hover:underline"}`}
                    >
                      <div className="truncate">{conn.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        <bdi dir="ltr">{conn.engine} · {conn.builtin ? "built-in" : conn.vaultSecretPath ?? "vault"}</bdi>
                      </div>
                    </button>
                    {!conn.builtin && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setDeleteDbTarget(conn)}
                        aria-label={`Remove ${conn.name}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 space-y-3 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">
                  {ar ? "مستكشف المخطط والاستعلامات (للقراءة فقط)" : "Schema & Read-Only SQL Explorer"}
                </h3>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  <bdi dir="ltr">{selectedDbId}</bdi> · <span className="tabular-nums">500</span>{" "}
                  {ar ? "صف كحد أقصى" : "max rows"}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {dbSchemas.length > 1 && (
                  <select
                    aria-label={ar ? "اختيار المخطط" : "Select schema"}
                    value={activeDbSchema ?? ""}
                    onChange={(e) => void loadDbTables(selectedDbId, e.target.value)}
                    className="h-8 rounded-md border border-border bg-background px-2 font-mono text-xs"
                  >
                    {dbSchemas.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0 whitespace-nowrap"
                  disabled={dbTesting}
                  onClick={() => void handleTestDbConnection(selectedDbId)}
                >
                  <Activity className="size-3.5" />
                  {ar ? (dbTesting ? "جارٍ الاختبار..." : "اختبار الاتصال") : dbTesting ? "Testing..." : "Test Connection"}
                </Button>
              </div>
            </div>

            {dbTestStatus && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <Check className="size-3.5 text-emerald-500" />
                  <span className="font-medium">
                    {ar ? "اتصال قراءة فقط جاهز" : "Read-only connection verified"}
                  </span>
                </div>
                <div dir="ltr" className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {dbTestStatus.engine} · {dbTestStatus.version.slice(0, 48)}
                  {dbTestStatus.database ? ` · ${dbTestStatus.database}` : ""} · {dbTestStatus.latencyMs}ms
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {dbTables.map((tbl) => (
                <button
                  key={`${tbl.schema ?? ""}:${tbl.name}`}
                  type="button"
                  onClick={() => void handleSelectTable(tbl.name)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] ${
                    selectedTable === tbl.name
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  <bdi dir="ltr">{tbl.name}</bdi>
                  {tbl.type === "view" && <span className="text-[10px] text-muted-foreground">view</span>}
                  {typeof tbl.estimatedRows === "number" && (
                    <span className="text-[10px] text-muted-foreground tabular-nums">{tbl.estimatedRows}</span>
                  )}
                </button>
              ))}
              {dbTables.length === 0 && !dbError && (
                <span className="text-xs text-muted-foreground">{ar ? "لا توجد جداول مرئية." : "No tables found."}</span>
              )}
            </div>

            {selectedTable && (
              <div className="rounded-md border border-border bg-background p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono font-semibold">
                      <bdi dir="ltr">{selectedTable}</bdi>
                    </code>
                    {typeof dbTableMeta?.estimatedRows === "number" && (
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        ~{dbTableMeta.estimatedRows} {ar ? "صف" : "rows"}
                      </span>
                    )}
                    {typeof dbTableMeta?.sizeBytes === "number" && (
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {(dbTableMeta.sizeBytes / 1024).toFixed(1)} KB
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant={dbSchemaTab === "columns" ? "secondary" : "ghost"}
                      onClick={() => setDbSchemaTab("columns")}
                    >
                      <Layers className="size-3" />
                      {ar ? `الأعمدة (${dbColumns.length})` : `Columns (${dbColumns.length})`}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={dbSchemaTab === "indexes" ? "secondary" : "ghost"}
                      onClick={() => setDbSchemaTab("indexes")}
                    >
                      <KeyRound className="size-3" />
                      {ar ? `الفهارس (${dbIndexes.length})` : `Indexes (${dbIndexes.length})`}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={dbSchemaTab === "foreignKeys" ? "secondary" : "ghost"}
                      onClick={() => setDbSchemaTab("foreignKeys")}
                    >
                      {ar ? `المفاتيح الأجنبية (${dbForeignKeys.length})` : `Foreign Keys (${dbForeignKeys.length})`}
                    </Button>
                  </div>
                </div>

                {dbSchemaTab === "columns" && (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-start text-[11px]">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground">
                          <th className="py-1 pe-3 text-start font-medium">{ar ? "العمود" : "Column"}</th>
                          <th className="py-1 pe-3 text-start font-medium">{ar ? "النوع" : "Type"}</th>
                          <th className="py-1 pe-3 text-start font-medium">{ar ? "المفاتيح / Null" : "Constraints"}</th>
                          <th className="py-1 text-start font-medium">{ar ? "الافتراضي" : "Default"}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border font-mono">
                        {dbColumns.map((c) => (
                          <tr key={c.name}>
                            <td className="py-1 pe-3 font-medium"><bdi dir="ltr">{c.name}</bdi></td>
                            <td className="py-1 pe-3 text-muted-foreground"><bdi dir="ltr">{c.type}</bdi></td>
                            <td className="py-1 pe-3">
                              <bdi dir="ltr">
                                {c.primaryKey
                                  ? c.nullable ? "PK · NULL" : "PK · NOT NULL"
                                  : c.nullable ? "NULL" : "NOT NULL"}
                              </bdi>
                            </td>
                            <td className="py-1 text-muted-foreground"><bdi dir="ltr">{c.defaultValue ?? "—"}</bdi></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {dbSchemaTab === "indexes" && (
                  <div className="space-y-1">
                    {dbIndexes.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground">
                        {ar ? "لا توجد فهارس مسجلة." : "No indexes found on this table."}
                      </div>
                    ) : (
                      <ul className="divide-y divide-border font-mono text-[11px]">
                        {dbIndexes.map((idx) => (
                          <li key={idx.name} className="flex flex-wrap items-center justify-between gap-2 py-1">
                            <span><bdi dir="ltr">{idx.name} ({idx.columns.join(", ")})</bdi></span>
                            <span className="text-muted-foreground">
                              {idx.primary ? "PRIMARY" : idx.unique ? "UNIQUE" : "INDEX"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {dbSchemaTab === "foreignKeys" && (
                  <div className="space-y-1">
                    {dbForeignKeys.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground">
                        {ar ? "لا توجد علاقات مفاتيح أجنبية." : "No foreign key references on this table."}
                      </div>
                    ) : (
                      <ul className="divide-y divide-border font-mono text-[11px]">
                        {dbForeignKeys.map((fk, idx) => (
                          <li key={`${fk.column}-${fk.referencedTable}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-1">
                            <span><bdi dir="ltr">{fk.column} → {fk.referencedTable}.{fk.referencedColumn}</bdi></span>
                            <span className="text-muted-foreground">
                              <bdi dir="ltr">{fk.onDelete ? `ON DELETE ${fk.onDelete}` : "NO ACTION"}</bdi>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={(e) => void handleRunQuery(e, false)} className="space-y-2">
              <textarea
                dir="ltr"
                rows={3}
                value={dbSql}
                onChange={(e) => setDbSql(e.target.value)}
                className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs"
                placeholder="SELECT * FROM devices LIMIT 20"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {ar
                    ? "يُسمح باستعلامات القراءة فقط (SELECT / WITH / EXPLAIN / SHOW / DESCRIBE) وتُحجب الأعمدة السرية تلقائياً."
                    : "Only read-only SELECT / WITH / EXPLAIN / SHOW / DESCRIBE allowed; sensitive credentials & auth columns are redacted."}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={dbRunning || !dbSql.trim()}
                    onClick={() => void handleRunQuery(undefined, true)}
                  >
                    {ar ? "خطة التنفيذ (EXPLAIN)" : "Explain Plan"}
                  </Button>
                  <Button type="submit" size="sm" disabled={dbRunning || !dbSql.trim()}>
                    <Play className="size-3.5" />
                    {ar ? "تنفيذ الاستعلام" : "Run Query"}
                  </Button>
                </div>
              </div>
            </form>

            {dbError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
                <bdi dir="ltr">{dbError}</bdi>
              </div>
            )}

            {dbRows && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <div>
                    {dbLastExplain ? (ar ? "خطة التنفيذ:" : "Explain plan:") : (ar ? "النتائج:" : "Rows returned:")}{" "}
                    <span className="font-mono tabular-nums">{dbRows.length}</span>
                    {dbTruncated ? (ar ? " (محدود بـ 500 صف)" : " (capped at 500)") : ""}
                    {dbDurationMs !== null && (
                      <span className="ms-2 font-mono tabular-nums">· {dbDurationMs}ms</span>
                    )}
                  </div>
                  {dbRows.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <Button type="button" variant="outline" size="sm" onClick={() => handleExportResults("csv")}>
                        <Download className="size-3" />
                        CSV
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => handleExportResults("json")}>
                        <Download className="size-3" />
                        JSON
                      </Button>
                    </div>
                  )}
                </div>
                <div className="max-h-72 overflow-auto rounded-md border border-border">
                  {dbRows.length === 0 ? (
                    <div className="p-3 text-xs text-muted-foreground">
                      {ar ? "لا توجد صفوف مطابقة." : "Query returned 0 rows."}
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-start text-xs">
                      <thead className="bg-muted/50">
                        <tr className="border-b border-border text-muted-foreground">
                          {(dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {})).map((col) => (
                            <th key={col} className="px-2.5 py-1.5 text-start font-mono font-medium whitespace-nowrap">
                              <bdi dir="ltr">{col}</bdi>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {dbRows.map((row, idx) => (
                          <tr key={idx} className="hover:bg-muted/30">
                            {(dbColumnsOrder.length > 0 ? dbColumnsOrder : Object.keys(dbRows[0] ?? {})).map((col) => (
                              <td key={col} className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                                <bdi dir="ltr">
                                  {row[col] === null || row[col] === undefined
                                    ? "NULL"
                                    : typeof row[col] === "object"
                                      ? JSON.stringify(row[col])
                                      : String(row[col])}
                                </bdi>
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="size-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">
                {ar ? "سجل استدعاءات MCP (آخر 30 يوماً، منقّح)" : "30-Day Redacted MCP Invocation History"}
              </h3>
            </div>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {historyRows.length} {ar ? "سجل" : "entries"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pe-3 text-start font-medium">{ar ? "الوقت" : "Timestamp"}</th>
                  <th className="py-2 pe-3 text-start font-medium">{ar ? "الأداة / الإجراء" : "Tool / Action"}</th>
                  <th className="py-2 pe-3 text-start font-medium">{ar ? "الجهاز" : "Device"}</th>
                  <th className="py-2 pe-3 text-start font-medium">{ar ? "القرار" : "Decision"}</th>
                  <th className="py-2 text-start font-medium">{ar ? "السبب" : "Reason"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {historyRows.slice(0, 30).map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setInspectedHistory(row)}
                    className="cursor-pointer hover:bg-muted/30 transition-colors"
                  >
                    <td className="py-2 pe-3 font-mono whitespace-nowrap text-muted-foreground">
                      <bdi dir="ltr">{row.timestamp.slice(0, 19).replace("T", " ")}</bdi>
                    </td>
                    <td className="py-2 pe-3 font-mono"><bdi dir="ltr">{row.action}</bdi></td>
                    <td className="py-2 pe-3 whitespace-nowrap">{row.deviceName}</td>
                    <td className="py-2 pe-3 whitespace-nowrap font-mono"><bdi dir="ltr">{row.decision}</bdi></td>
                    <td className="py-2 text-muted-foreground">{row.reason}</td>
                  </tr>
                ))}
                {historyRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-muted-foreground">
                      {ar ? "لا توجد أحداث خلال آخر 30 يوماً." : "No invocation events in the last 30 days."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Add Vault DB Connection Dialog */}
      <Dialog open={addDbOpen} onOpenChange={setAddDbOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "تسجيل قاعدة بيانات مشفّرة بالخزينة" : "Register Vault-Backed Database"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "تحفظ سلسلة الاتصال مشفرة وتُستخدم بوضع القراءة فقط."
                : "Connection strings are encrypted in Vault and opened strictly in read-only mode."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAddDatabase(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "الاسم التعريفي" : "Connection Label"}</label>
              <input
                required
                value={newDbName}
                onChange={(e) => setNewDbName(e.target.value)}
                placeholder={ar ? "مثال: Analytics PG" : "e.g. Analytics PG"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "المحرك" : "Engine"}</label>
              <select
                value={newDbEngine}
                onChange={(e) => setNewDbEngine(e.target.value as "sqlite" | "postgres" | "mysql")}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="postgres">PostgreSQL (read-only transaction)</option>
                <option value="mysql">MySQL / MariaDB (read-only transaction)</option>
                <option value="sqlite">SQLite file path (readonly mode)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "سلسلة الاتصال / المسار" : "Connection String / Path"}</label>
              <input
                required
                type="password"
                dir="ltr"
                value={newDbDsn}
                onChange={(e) => setNewDbDsn(e.target.value)}
                placeholder={
                  newDbEngine === "sqlite"
                    ? "/path/to/readonly.sqlite"
                    : newDbEngine === "mysql"
                      ? "mysql://ro_user:pass@host:3306/db"
                      : "postgresql://ro_user:pass@host:5432/db"
                }
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "ملاحظات (اختياري)" : "Notes (optional)"}</label>
              <input
                value={newDbNotes}
                onChange={(e) => setNewDbNotes(e.target.value)}
                placeholder={ar ? "وصف مختصر" : "Short description"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddDbOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="size-3.5" />
                {ar ? "حفظ في الخزينة" : "Save Encrypted Connection"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete DB Confirmation Dialog */}
      <Dialog open={deleteDbTarget !== null} onOpenChange={(open) => !open && setDeleteDbTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{ar ? "حذف اتصال قاعدة البيانات؟" : "Remove Database Connection?"}</DialogTitle>
            <DialogDescription>
              {ar ? "سيتم إزالة الاتصال المسجل:" : "This registered connection will be removed:"}{" "}
              <strong className="font-medium text-foreground">{deleteDbTarget?.name}</strong>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteDbTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleConfirmDeleteDb()}>
              {ar ? "حذف" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* History Inspector Sheet */}
      <Sheet open={inspectedHistory !== null} onOpenChange={(open) => !open && setInspectedHistory(null)}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto p-6">
          <SheetHeader className="p-0">
            <SheetTitle className="font-mono text-sm">
              <bdi dir="ltr">{inspectedHistory?.action}</bdi>
            </SheetTitle>
            <SheetDescription>
              {inspectedHistory?.deviceName} · {inspectedHistory?.decision}
            </SheetDescription>
          </SheetHeader>
          {inspectedHistory && (
            <dl className="mt-4 divide-y divide-border rounded-md border border-border text-xs">
              <div className="flex justify-between gap-2 px-3 py-2">
                <dt className="text-muted-foreground">{ar ? "الوقت" : "Timestamp"}</dt>
                <dd className="font-mono tabular-nums">{inspectedHistory.timestamp}</dd>
              </div>
              <div className="flex justify-between gap-2 px-3 py-2">
                <dt className="text-muted-foreground">{ar ? "المجموعة" : "Group"}</dt>
                <dd className="font-mono">{inspectedHistory.toolGroup}</dd>
              </div>
              <div className="flex justify-between gap-2 px-3 py-2">
                <dt className="text-muted-foreground">{ar ? "المخاطر" : "Risk"}</dt>
                <dd>{inspectedHistory.risk}</dd>
              </div>
              <div className="flex justify-between gap-2 px-3 py-2">
                <dt className="text-muted-foreground">{ar ? "الجهة" : "Actor"}</dt>
                <dd className="font-mono">{inspectedHistory.actor}</dd>
              </div>
              <div className="space-y-1 px-3 py-2">
                <dt className="text-muted-foreground">{ar ? "السبب" : "Reason"}</dt>
                <dd className="text-foreground">{inspectedHistory.reason}</dd>
              </div>
              {inspectedHistory.command && (
                <div className="space-y-1 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "الأمر المنقّح" : "Redacted Command"}</dt>
                  <dd className="rounded bg-muted/50 p-2 font-mono text-[11px]">
                    <bdi dir="ltr">{inspectedHistory.command}</bdi>
                  </dd>
                </div>
              )}
            </dl>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
