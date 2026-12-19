"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { ArrowLeft, File, FileText, Folder, FolderOpen, HardDrive, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { authFetch, useLocale } from "@/components/providers";

interface FilesSectionProps {
  devices: DeviceRecord[];
  initialDeviceId?: string | undefined;
  onOpenPairing: () => void;
}
interface FileEntry { kind: "dir" | "file" | "link"; name: string; path: string }

export function FilesSection({ devices, initialDeviceId, onOpenPairing }: FilesSectionProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [deviceId, setDeviceId] = React.useState(initialDeviceId || devices[0]?.id || "");
  const [path, setPath] = React.useState("");
  const [pathDraft, setPathDraft] = React.useState("");
  const [entries, setEntries] = React.useState<FileEntry[]>([]);
  const [searchPattern, setSearchPattern] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<string[]>([]);
  const [selectedFile, setSelectedFile] = React.useState("");
  const [fileContent, setFileContent] = React.useState("");
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editContent, setEditContent] = React.useState("");
  const [approvalNotice, setApprovalNotice] = React.useState("");
  const [executionMode, setExecutionMode] = React.useState("unknown");
  const [busy, setBusy] = React.useState(false);
  const [truncated, setTruncated] = React.useState(false);
  const [lastAction, setLastAction] = React.useState<"list" | "search" | "read">("list");
  const [operationError, setOperationError] = React.useState("");
  const [retryAction, setRetryAction] = React.useState<(() => void) | null>(null);

  const resetDeviceView = React.useCallback(() => {
    setPath("");
    setPathDraft("");
    setEntries([]);
    setSearchResults([]);
    setSelectedFile("");
    setFileContent("");
    setEditContent("");
    setEditorOpen(false);
    setApprovalNotice("");
    setOperationError("");
    setRetryAction(null);
    setTruncated(false);
    setExecutionMode("unknown");
    setLastAction("list");
  }, []);

  React.useEffect(() => {
    if (initialDeviceId && initialDeviceId !== deviceId) {
      resetDeviceView();
      setDeviceId(initialDeviceId);
    } else if (!deviceId && devices[0]?.id) {
      resetDeviceView();
      setDeviceId(devices[0].id);
    }
  }, [initialDeviceId, devices, deviceId, resetDeviceView]);

  const selectedDevice = React.useMemo(() => devices.find((d) => d.id === deviceId) ?? null, [devices, deviceId]);
  const canRequestWrites = selectedDevice?.policy.mode !== "read-only";
  const labels = ar ? {
    title: "مدير الملفات", description: "استعرض ملفات الجهاز المتصل ضمن المسارات المسموح بها.", device: "الجهاز", path: "مسار المجلد", browse: "استعراض", refresh: "تحديث", search: "بحث في الملفات", name: "اسم الملف", content: "نص للبحث داخلياً (اختياري)", results: "نتائج البحث", files: "محتويات المجلد", preview: "معاينة الملف", choose: "اختر ملفاً لعرض محتواه", empty: "لا توجد عناصر لعرضها.", readOnly: "وضع القراءة فقط", policy: "تُطبّق سياسة الجهاز وقائمة المسارات المسموح بها على كل طلب.", noDevice: "لا توجد أجهزة مسجلة بعد.", parent: "المجلد الأعلى", online: "متصل", offline: "غير متصل", truncated: "تم اقتطاع المحتوى عند حد القراءة الآمن البالغ 64 كيلوبايت.", simulated: "وضع التنفيذ", errors: "تعذر تنفيذ العملية. تحقق من اتصال الجهاز والمسار المسموح به.", links: "رابط رمزي (غير قابل للتصفح هنا)", open: "فتح", runSearch: "بحث", clear: "مسح", emptyPath: "أدخل مساراً مسموحاً به مثل /srv/work", noMatches: "لا توجد نتائج مطابقة.", status: "حالة الجهاز", retry: "إعادة المحاولة"
  } : {
    title: "File Manager", description: "Browse files on an enrolled device within its permitted paths.", device: "Device", path: "Directory path", browse: "Browse", refresh: "Refresh", search: "Search files", name: "Filename pattern", content: "Text to find inside files (optional)", results: "Search results", files: "Directory contents", preview: "File preview", choose: "Select a file to read its contents", empty: "No entries to display.", readOnly: "Read-only mode", policy: "Every request is enforced by the device policy and allowed-path list.", noDevice: "No enrolled devices yet.", parent: "Parent directory", online: "Online", offline: "Offline", truncated: "Content was truncated at the safe 64 KB read limit.", simulated: "Execution mode", errors: "The operation failed. Check device connectivity and the allowed path.", links: "Symbolic link (not browsable here)", open: "Open", runSearch: "Search", clear: "Clear", emptyPath: "Enter an allowed path, for example /srv/work", noMatches: "No matching results.", status: "Device status", retry: "Retry"
  };

  const writeLabels = ar ? {
    edit: "تحرير الملف", save: "طلب حفظ التغييرات", cancel: "إلغاء", blocked: "سياسة الجهاز الحالية للقراءة فقط؛ لا يمكن طلب الكتابة.", approval: "تم إرسال طلب التعديل إلى قائمة موافقات المسؤولين.", saved: "تم حفظ الملف.",
  } : {
    edit: "Edit file", save: "Request save", cancel: "Cancel", blocked: "The device policy is read-only; write requests are disabled.", approval: "The edit request was added to the owner approval queue.", saved: "File saved.",
  };

  const execute = React.useCallback(async (toolName: string, args: Record<string, string> = {}) => {
    if (!deviceId) return null;
    setBusy(true);
    setOperationError("");
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(deviceId)}/execute`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolName, ...args }),
      });
      const data = await response.json() as { allowed?: boolean; reason?: string; output?: string; executionMode?: string; truncated?: boolean };
      if (!response.ok || !data.allowed) {
        const reason = data.reason || `HTTP ${response.status}`;
        setOperationError(reason);
        toast.error(reason);
        return null;
      }
      setOperationError("");
      if (data.executionMode) setExecutionMode(data.executionMode);
      setTruncated(Boolean(data.truncated) || (data.output ?? "").includes("[truncated at 64000 bytes]"));
      return data.output ?? "";
    } catch {
      setOperationError(labels.errors);
      toast.error(labels.errors);
      return null;
    } finally { setBusy(false); }
  }, [deviceId, labels.errors]);

  const browse = React.useCallback(async (target = pathDraft.trim()) => {
    if (!target) { toast.error(labels.emptyPath); return; }
    setRetryAction(() => () => { void browse(target); });
    const output = await execute("files.list", { path: target });
    if (output === null) return;
    const parsed = output.split("\n").flatMap((line) => {
      const match = line.match(/^\[(dir|file|link)\]\s+(.+)$/);
      if (!match) return [];
      const name = match[2]!;
      const fullPath = `${target.replace(/\/+$/, "")}/${name}`.replace(/^\/$/, "/");
      return [{ kind: match[1] as FileEntry["kind"], name, path: fullPath }];
    });
    setPath(target);
    setPathDraft(target);
    setEntries(parsed);
    setSearchResults([]);
    setSelectedFile("");
    setFileContent("");
    setEditorOpen(false);
    setApprovalNotice("");
    setLastAction("list");
  }, [execute, labels.emptyPath, pathDraft]);

  const readFile = React.useCallback(async (filePath: string) => {
    setRetryAction(() => () => { void readFile(filePath); });
    const output = await execute("files.read", { path: filePath });
    if (output === null) return;
    setSelectedFile(filePath);
    setFileContent(output);
    setEditContent(output);
    setEditorOpen(false);
    setApprovalNotice("");
    setLastAction("read");
  }, [execute]);


  const requestSave = async () => {
    if (!selectedFile || !canRequestWrites || truncated) return;
    if (new TextEncoder().encode(editContent).byteLength > 256_000) {
      toast.error(ar ? "حجم المحتوى يتجاوز حد الكتابة البالغ 256 كيلوبايت." : "Content exceeds the 256 KB write limit.");
      return;
    }
    setBusy(true);
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(deviceId)}/execute`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolName: "files.write_patch", path: selectedFile, content: editContent }),
      });
      const data = await response.json() as { allowed?: boolean; reason?: string; output?: string; executionMode?: string; approvalRequestId?: string; jobId?: string };
      if (data.executionMode) setExecutionMode(data.executionMode);
      if (!response.ok) { toast.error(data.reason || `HTTP ${response.status}`); return; }
      if (!data.allowed && data.reason === "approval-required" && data.approvalRequestId) {
        setApprovalNotice(`${writeLabels.approval} ${data.approvalRequestId}${data.jobId ? ` · ${data.jobId}` : ""}`);
        setEditorOpen(false);
        toast.success(writeLabels.approval);
        return;
      }
      if (!data.allowed) { toast.error(data.reason || labels.errors); return; }
      setFileContent(editContent);
      setEditorOpen(false);
      setApprovalNotice("");
      toast.success(writeLabels.saved);
      if (path) void browse(path);
    } catch {
      toast.error(labels.errors);
    } finally { setBusy(false); }
  };

  const runSearch = async () => {
    if (!path) { toast.error(labels.emptyPath); return; }
    setRetryAction(() => () => { void runSearch(); });
    const output = await execute("files.search", { path, pattern: searchPattern, query: searchQuery });
    if (output === null) return;
    setSearchResults(output.split("\n").filter((line) => line && line !== "No matching files found."));
    setLastAction("search");
  };

  const goParent = () => {
    const clean = path.replace(/\/+$/, "");
    const parent = clean.includes("/") ? clean.slice(0, clean.lastIndexOf("/")) || "/" : ".";
    setPathDraft(parent);
    void browse(parent);
  };

  if (devices.length === 0) return <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center"><HardDrive className="size-8 text-muted-foreground/60" /><p className="text-sm text-muted-foreground">{labels.noDevice}</p><Button onClick={onOpenPairing}>{ar ? "ربط جهاز" : "Pair device"}</Button></div>;

  return <section className="space-y-5">
    <Card className="gap-3 py-4 shadow-none">
      <CardContent className="flex flex-col gap-4 px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2"><ShieldCheck className="size-4 text-emerald-600" /><span className="text-sm font-semibold">{ar ? "الوصول محكوم بالسياسة" : "Policy-enforced access"}</span><span className="rounded-full border px-2 py-1 text-[11px] text-muted-foreground">{executionMode}</span></div>
          <span className="text-xs text-muted-foreground">{labels.policy}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
          <div className="space-y-1.5"><Label htmlFor="files-device">{labels.device}</Label><Select value={deviceId} disabled={busy} onValueChange={(value) => { resetDeviceView(); setDeviceId(value); }}><SelectTrigger id="files-device" className="min-h-[42px] w-full"><SelectValue /></SelectTrigger><SelectContent>{devices.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label htmlFor="files-path">{labels.path}</Label><Input id="files-path" dir="ltr" value={pathDraft} onChange={(e) => setPathDraft(e.target.value)} placeholder={labels.emptyPath} className="min-h-[42px] font-mono text-xs" onKeyDown={(e) => { if (e.key === "Enter") void browse(); }} /></div>
          <Button type="button" disabled={busy || !pathDraft.trim()} onClick={() => void browse()} className="min-h-[42px]"><FolderOpen className="size-4" />{labels.browse}</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground"><span role="status" aria-live="polite">{labels.status}: {selectedDevice?.status === "online" ? labels.online : labels.offline}{selectedDevice?.liveTunnelConnected ? " · Live tunnel" : ""}{busy ? " · " + (ar ? "جارٍ التنفيذ…" : "Working…") : ""}</span><Button type="button" variant="outline" size="sm" disabled={busy || !path} onClick={() => void browse(path)}><RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />{labels.refresh}</Button></div>
      </CardContent>
    </Card>

    {operationError && <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"><p className="min-w-0 break-words">{operationError}</p>{retryAction && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={retryAction} className="min-h-[40px] shrink-0">{labels.retry}</Button>}</div>}

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="px-5 pb-0"><CardTitle className="text-sm">{labels.files}</CardTitle></CardHeader>
        <CardContent className="space-y-3 px-5">
          {path && <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs" dir="ltr"><span className="min-w-0 flex-1 truncate font-mono">{path}</span><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={goParent} title={labels.parent}><ArrowLeft className="size-4" /></Button></div>}
          {!path ? <p className="py-10 text-center text-sm text-muted-foreground">{labels.emptyPath}</p> : entries.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{labels.empty}</p> : <div className="divide-y rounded-lg border">{entries.map((entry) => <div key={entry.path} className="flex min-h-12 items-center gap-3 px-3 py-2"><span className="text-muted-foreground">{entry.kind === "dir" ? <Folder className="size-4" /> : entry.kind === "link" ? <FileText className="size-4" /> : <File className="size-4" />}</span><span className="min-w-0 flex-1 truncate text-sm" dir="auto">{entry.name}</span>{entry.kind === "dir" ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setPathDraft(entry.path); void browse(entry.path); }}>{labels.open}</Button> : entry.kind === "file" ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void readFile(entry.path)}>{labels.open}</Button> : <span className="text-[11px] text-muted-foreground">{labels.links}</span>}</div>)}</div>}
        </CardContent>
      </Card>

      <div className="space-y-5">
        <Card className="gap-3 py-4 shadow-none"><CardHeader className="px-5 pb-0"><CardTitle className="text-sm">{labels.search}</CardTitle></CardHeader><CardContent className="space-y-3 px-5"><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1.5"><Label htmlFor="files-pattern">{labels.name}</Label><Input id="files-pattern" dir="ltr" value={searchPattern} onChange={(e) => setSearchPattern(e.target.value)} /></div><div className="space-y-1.5"><Label htmlFor="files-query">{labels.content}</Label><Input id="files-query" dir="auto" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} /></div></div><div className="flex gap-2"><Button type="button" disabled={busy || !path} onClick={() => void runSearch()} className="min-h-[40px]"><Search className="size-4" />{labels.runSearch}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setSearchPattern(""); setSearchQuery(""); setSearchResults([]); setLastAction("list"); }}>{labels.clear}</Button></div>{lastAction === "search" && <div className="space-y-2"><p className="text-xs font-semibold">{labels.results}</p>{searchResults.length ? <div className="max-h-52 divide-y overflow-auto rounded-lg border">{searchResults.map((result) => <button key={result} type="button" className="block w-full break-all px-3 py-2 text-start font-mono text-xs hover:bg-muted" dir="ltr" onClick={() => void readFile(result)}>{result}</button>)}</div> : <p className="text-xs text-muted-foreground">{labels.noMatches}</p>}</div>}</CardContent></Card>
        <Card className="gap-3 py-4 shadow-none"><CardHeader className="px-5 pb-0"><CardTitle className="text-sm">{labels.preview}</CardTitle></CardHeader><CardContent className="space-y-3 px-5">{selectedFile ? <><p className="break-all rounded-lg bg-muted/50 px-3 py-2 font-mono text-xs" dir="ltr">{selectedFile}</p><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{labels.readOnly}</span>{editorOpen ? <div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setEditorOpen(false); setEditContent(fileContent); }}>{writeLabels.cancel}</Button><Button type="button" size="sm" disabled={busy || !canRequestWrites || truncated} onClick={() => void requestSave()}>{writeLabels.save}</Button></div> : <Button type="button" size="sm" variant="outline" disabled={busy || !canRequestWrites || truncated} onClick={() => { setEditContent(fileContent); setEditorOpen(true); }}>{writeLabels.edit}</Button>}</div>{editorOpen ? <textarea aria-label={writeLabels.edit} dir="auto" value={editContent} onChange={(e) => setEditContent(e.target.value)} spellCheck={false} className="min-h-[300px] w-full resize-y rounded-lg border bg-background p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring" /> : <pre className="max-h-[420px] overflow-auto rounded-lg border bg-muted/30 p-3 text-xs leading-5" dir="auto">{fileContent || " "}</pre>}{!canRequestWrites && <p className="text-xs text-amber-700 dark:text-amber-400">{writeLabels.blocked}</p>}{approvalNotice && <p className="break-all rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs" dir="auto">{approvalNotice}</p>}{truncated && <p className="text-xs text-amber-700 dark:text-amber-400">{labels.truncated}</p>}</> : <p className="py-8 text-center text-sm text-muted-foreground">{labels.choose}</p>}</CardContent></Card>
      </div>
    </div>
  </section>;
}
