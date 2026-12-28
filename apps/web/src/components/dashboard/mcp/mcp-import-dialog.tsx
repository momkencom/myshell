"use client";

import * as React from "react";
import { AlertTriangle, Check, Copy, Download, FileJson2, Upload } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage, type McpJsonCandidate } from "./mcp-types";

interface McpImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => Promise<void> | void;
}

const SAMPLE_CONFIG = `{
  "mcpServers": {
    "github-mcp": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "\${GITHUB_TOKEN}"
      }
    }
  }
}`;

export function McpImportDialog({ open, onOpenChange, onImported }: McpImportDialogProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [step, setStep] = React.useState<"input" | "preview">("input");
  const [rawJson, setRawJson] = React.useState("");
  const [candidates, setCandidates] = React.useState<McpJsonCandidate[]>([]);
  const [actions, setActions] = React.useState<Record<string, "create" | "update" | "skip">>({});
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setStep("input");
      setCandidates([]);
      setActions({});
    }
  }, [open]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 256 * 1024) {
      toast.error(ar ? "حجم الملف أكبر من المسموح (256KB)" : "File exceeds 256KB limit");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setRawJson(reader.result);
    };
    reader.readAsText(file);
  };

  const runPreview = async () => {
    if (!rawJson.trim()) {
      toast.error(ar ? "ألصق محتوى mcp.json أولاً" : "Paste mcp.json content first");
      return;
    }
    setBusy(true);
    try {
      const response = await authFetch("/v1/mcp/servers/import-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: rawJson }),
      });
      const data = (await response.json()) as { candidates?: McpJsonCandidate[]; error?: string };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-json-parse-failed"));
      const list = data.candidates ?? [];
      const defaults: Record<string, "create" | "update" | "skip"> = {};
      for (const item of list) {
        defaults[item.name] = !item.valid ? "skip" : item.conflict === "exists" ? "skip" : "create";
      }
      setCandidates(list);
      setActions(defaults);
      setStep("preview");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-json-parse-failed");
    } finally {
      setBusy(false);
    }
  };

  const executeImport = async () => {
    setBusy(true);
    try {
      const response = await authFetch("/v1/mcp/servers/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: rawJson, actions }),
      });
      const data = (await response.json()) as {
        results?: Array<{ name: string; action: string; error?: string }>;
        error?: string;
      };
      if (!response.ok) throw new Error(errorMessage(data, "mcp-import-failed"));
      const results = data.results ?? [];
      const created = results.filter((r) => r.action === "created").length;
      const updated = results.filter((r) => r.action === "updated").length;
      const failed = results.filter((r) => r.action === "error").length;
      if (failed > 0) {
        toast.warning(
          ar
            ? `تم إنشاء ${created} وتحديث ${updated} وفشل ${failed}`
            : `Created ${created}, updated ${updated}, failed ${failed}`,
        );
      } else {
        toast.success(
          ar
            ? `تم الاستيراد بنجاح: ${created} جديد، ${updated} محدّث`
            : `Imported: ${created} created, ${updated} updated`,
        );
      }
      await onImported();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "mcp-import-failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileJson2 className="size-4 text-primary" aria-hidden="true" />
            {ar ? "استيراد إعدادات mcp.json" : "Import mcp.json Configuration"}
          </DialogTitle>
          <DialogDescription>
            {ar
              ? "يدعم تنسيقات Cursor وClaude Desktop وVS Code. يتم تشفير الرؤوس المضمّنة تلقائياً ولا تُعرض بعد الحفظ."
              : "Supports Cursor, Claude Desktop, and VS Code mcpServers / servers formats. Inline headers are encrypted at rest."}
          </DialogDescription>
        </DialogHeader>

        {step === "input" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted/60">
                <Upload className="size-3.5" aria-hidden="true" />
                <span>{ar ? "رفع ملف JSON" : "Upload JSON file"}</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setRawJson(SAMPLE_CONFIG)}
              >
                {ar ? "إدراج مثال" : "Insert sample"}
              </Button>
            </div>
            <textarea
              dir="ltr"
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              placeholder={SAMPLE_CONFIG}
              rows={11}
              className="w-full rounded-md border border-border bg-muted/20 p-3 font-mono text-xs leading-relaxed outline-none focus:border-primary"
            />
          </div>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {candidates.map((item) => (
              <div
                key={item.name}
                className="rounded-md border border-border bg-background px-3 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{item.name}</span>
                      <span className="text-muted-foreground">· {item.transport}</span>
                      {item.conflict === "exists" && (
                        <span className="text-amber-600 dark:text-amber-400">
                          · {ar ? "موجود مسبقاً" : "Already exists"}
                        </span>
                      )}
                      {item.headerNames.length > 0 && (
                        <span className="text-muted-foreground">
                          · {item.headerNames.length} {ar ? "رؤوس" : "headers"}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                      {item.endpoint || item.stdioCommand || "—"}
                    </div>
                    {!item.valid && item.error && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-destructive">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        <span>{item.error}</span>
                      </div>
                    )}
                    {item.valid && item.hasInlineSecrets && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        <span>
                          {ar
                            ? "يتضمن قيماً سرية مضمّنة — سيتم تشفير الرؤوس أو يُنصح بربطها بخزنة الأسرار."
                            : "Inline secret detected — headers will be encrypted, or bind a Vault secret after import."}
                        </span>
                      </div>
                    )}
                  </div>

                  {item.valid ? (
                    <select
                      aria-label={item.name}
                      value={actions[item.name] ?? "skip"}
                      onChange={(e) =>
                        setActions((prev) => ({
                          ...prev,
                          [item.name]: e.target.value as "create" | "update" | "skip",
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                    >
                      {item.conflict === "exists" ? (
                        <>
                          <option value="skip">{ar ? "تخطي" : "Skip"}</option>
                          <option value="update">{ar ? "تحديث الموجود" : "Update existing"}</option>
                        </>
                      ) : (
                        <>
                          <option value="create">{ar ? "إضافة جديد" : "Create new"}</option>
                          <option value="skip">{ar ? "تخطي" : "Skip"}</option>
                        </>
                      )}
                    </select>
                  ) : (
                    <span className="text-[11px] text-destructive">{ar ? "مرفوض" : "Blocked"}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {step === "preview" ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setStep("input")} disabled={busy}>
              {ar ? "رجوع للتعديل" : "Back"}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={busy}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            {step === "input" ? (
              <Button type="button" size="sm" onClick={() => void runPreview()} disabled={busy}>
                {busy ? (ar ? "جاري التحليل..." : "Validating...") : ar ? "معاينة وتحقق" : "Validate & Preview"}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => void executeImport()}
                disabled={busy || !Object.values(actions).some((a) => a === "create" || a === "update")}
              >
                {busy ? (ar ? "جاري الاستيراد..." : "Importing...") : ar ? "تنفيذ الاستيراد" : "Import Selected"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface McpExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function McpExportDialog({ open, onOpenChange }: McpExportDialogProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [content, setContent] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setLoading(true);
    void (async () => {
      try {
        const res = await authFetch("/v1/mcp/servers/export", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(errorMessage(data, "mcp-export-failed"));
        setContent(JSON.stringify(data, null, 2));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "mcp-export-failed");
      } finally {
        setLoading(false);
      }
    })();
  }, [open]);

  const copyJson = async () => {
    if (!content) return;
    await navigator.clipboard.writeText(content);
    setCopied(true);
    toast.success(ar ? "تم نسخ mcp.json" : "Copied mcp.json");
    setTimeout(() => setCopied(false), 1800);
  };

  const downloadJson = () => {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mcp.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">
            {ar ? "تصدير إعدادات mcp.json الآمنة" : "Export Safe mcp.json"}
          </DialogTitle>
          <DialogDescription>
            {ar
              ? "يتم استبدال المفاتيح السرية تلقائياً بمراجع خزنة الأسرار أو متغيرات بيئة نائبة."
              : "Secrets are automatically replaced with vault references or environment variable placeholders."}
          </DialogDescription>
        </DialogHeader>
        <textarea
          dir="ltr"
          readOnly
          value={loading ? (ar ? "جاري التحضير..." : "Generating...") : content}
          rows={12}
          className="w-full rounded-md border border-border bg-muted/20 p-3 font-mono text-xs leading-relaxed outline-none"
        />
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" size="sm" onClick={downloadJson} disabled={!content}>
            <Download className="size-3.5" aria-hidden="true" />
            <span>{ar ? "تنزيل الملف" : "Download"}</span>
          </Button>
          <Button type="button" size="sm" onClick={() => void copyJson()} disabled={!content}>
            {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            <span>{copied ? (ar ? "تم النسخ" : "Copied") : ar ? "نسخ JSON" : "Copy JSON"}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
