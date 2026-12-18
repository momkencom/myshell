"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import {
  Activity,
  BookmarkPlus,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Folder,
  Globe,
  MousePointerClick,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { authFetch, useLocale } from "@/components/providers";

interface DevicePresetTemplate {
  id: string;
  category: "diagnostic" | "files" | "terminal" | "browser";
  toolName: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  command?: string;
  path?: string;
  url?: string;
  custom?: boolean;
}

interface ConsoleExecuteResponse {
  executionMode?: "live-tunnel" | "sandbox-preview";
  allowed: boolean;
  reason: string;
  output?: string;
  imageBase64?: string;
  imageMimeType?: string;
  redactedCount?: number;
  lifecycleState?: string;
  approvalRequestId?: string;
  jobId?: string;
}

interface ParsedDirEntry {
  kind: "dir" | "file" | "link";
  name: string;
}

interface TrackedProcessItem {
  processId: string;
  command: string;
  status: string;
  output?: string | undefined;
}

interface DeviceConsoleProps {
  device: DeviceRecord;
  onUpdated: () => Promise<void>;
  onSwitchToPolicy: () => void;
}

type ConsoleSubTab = "files" | "terminal" | "processes" | "browser";

function parseDirectoryListing(raw: string): ParsedDirEntry[] {
  const entries: ParsedDirEntry[] = [];
  for (const line of raw.split("\n")) {
    const match = /^\[(dir|file|link)\]\s+(.+)$/.exec(line.trim());
    if (match && match[1] && match[2]) {
      entries.push({ kind: match[1] as "dir" | "file" | "link", name: match[2].trim() });
    }
  }
  return entries;
}

function joinChildPath(basePath: string, name: string): string {
  if (!basePath || basePath === "/") return `/${name}`;
  const clean = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  return `${clean}/${name}`;
}

export function DeviceConsole({ device, onUpdated, onSwitchToPolicy }: DeviceConsoleProps) {
  const { t, locale } = useLocale();
  const [subTab, setSubTab] = React.useState<ConsoleSubTab>("files");
  const [busy, setBusy] = React.useState(false);
  const [lastResult, setLastResult] = React.useState<ConsoleExecuteResponse | null>(null);

  // Files state
  const defaultRoot = device.policy.allowedPaths[0] ?? "/var/log";
  const [filePath, setFilePath] = React.useState(defaultRoot);
  const [dirEntries, setDirEntries] = React.useState<ParsedDirEntry[]>([]);
  const [searchPattern, setSearchPattern] = React.useState(".log");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [showWritePanel, setShowWritePanel] = React.useState(false);
  const [writeContent, setWriteContent] = React.useState("# updated via MyShell Device Console");
  const [oldText, setOldText] = React.useState("");
  const [newText, setNewText] = React.useState("");

  // Terminal & presets state
  const [presets, setPresets] = React.useState<DevicePresetTemplate[]>([]);
  const [commandInput, setCommandInput] = React.useState(
    device.platform === "windows" ? "whoami" : "uname -a",
  );

  // Processes state
  const [procCommand, setProcCommand] = React.useState("node -e \"console.log('worker ready')\"");
  const [trackedProcs, setTrackedProcs] = React.useState<TrackedProcessItem[]>([]);

  // Browser state
  const [browserSessionId, setBrowserSessionId] = React.useState("default");
  const [browserUrl, setBrowserUrl] = React.useState("https://example.com");
  const [browserSelector, setBrowserSelector] = React.useState("h1");
  const [browserTypeText, setBrowserTypeText] = React.useState("hello myshell");
  const [browserFullPage, setBrowserFullPage] = React.useState(false);

  const customStorageKey = `myshell_custom_presets_${device.platform}`;

  const prevDeviceIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (prevDeviceIdRef.current === device.id) return;
    prevDeviceIdRef.current = device.id;
    setFilePath(device.policy.allowedPaths[0] ?? "/var/log");
    setDirEntries([]);
    setLastResult(null);
    setCommandInput(device.platform === "windows" ? "whoami" : "uname -a");
  }, [device.id, device.platform, device.policy.allowedPaths]);

  React.useEffect(() => {
    let active = true;
    void authFetch(`/v1/devices/${encodeURIComponent(device.id)}/presets`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { presets: [] }))
      .then((data: { presets?: DevicePresetTemplate[] }) => {
        if (!active) return;
        const base = Array.isArray(data.presets) ? data.presets : [];
        let custom: DevicePresetTemplate[] = [];
        try {
          const raw = window.localStorage.getItem(customStorageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as DevicePresetTemplate[];
            if (Array.isArray(parsed)) custom = parsed;
          }
        } catch {
          // Ignore malformed localStorage preset
        }
        setPresets([...base, ...custom]);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [device.id, customStorageKey]);

  const reasonText = (reason: string) => {
    const dict = t.reasons as Record<string, string>;
    return dict[reason] ?? reason;
  };

  const runTool = async (
    payload: {
      toolName: string;
      command?: string;
      path?: string;
      content?: string;
      oldText?: string;
      newText?: string;
      query?: string;
      pattern?: string;
      processId?: string;
      url?: string;
      selector?: string;
      text?: string;
      sessionId?: string;
      fullPage?: boolean;
      createJob?: boolean;
    },
    options?: { parseDir?: boolean; trackProcessCmd?: string; updateProcId?: string },
  ) => {
    if (device.status === "revoked") {
      toast.error(t.reasons["device-revoked"]);
      return;
    }
    setBusy(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as ConsoleExecuteResponse & { error?: string };
      if (!res.ok) {
        toast.error(data.error ? reasonText(data.error) : t.empty.error);
        return;
      }
      setLastResult(data);

      if (data.allowed && options?.parseDir && data.output) {
        setDirEntries(parseDirectoryListing(data.output));
      } else if (options?.parseDir && !data.allowed) {
        setDirEntries([]);
      }

      if (data.allowed && options?.trackProcessCmd && data.output) {
        try {
          const parsed = JSON.parse(data.output) as { processId?: string; status?: string };
          if (parsed.processId) {
            setTrackedProcs((prev) => [
              {
                processId: parsed.processId!,
                command: options.trackProcessCmd!,
                status: parsed.status ?? "running",
                output: data.output,
              },
              ...prev.filter((p) => p.processId !== parsed.processId),
            ]);
          }
        } catch {
          // Non-JSON process response
        }
      }

      if (data.allowed && options?.updateProcId && data.output) {
        setTrackedProcs((prev) =>
          prev.map((p) =>
            p.processId === options.updateProcId
              ? {
                  ...p,
                  status: payload.toolName === "process.terminate" ? "terminated" : p.status,
                  output: data.output,
                }
              : p,
          ),
        );
      }

      if (!data.allowed && data.reason === "approval-required") {
        toast.info(t.console.queuedApprovalNotice);
      } else if (!data.allowed) {
        toast.error(reasonText(data.reason));
      }
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCustomPreset = () => {
    const cmd = commandInput.trim();
    if (!cmd) return;
    const item: DevicePresetTemplate = {
      id: `custom-${Date.now()}`,
      category: "terminal",
      toolName: "terminal.exec",
      titleEn: cmd,
      titleAr: cmd,
      descriptionEn: "Saved custom terminal preset",
      descriptionAr: "قالب أمر محفوظ مخصص",
      command: cmd,
      custom: true,
    };
    const next = [...presets, item];
    setPresets(next);
    try {
      const onlyCustom = next.filter((p) => p.custom);
      window.localStorage.setItem(customStorageKey, JSON.stringify(onlyCustom));
    } catch {
      // Ignore storage quota errors
    }
    toast.success(t.actions.copied);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const next = presets.filter((p) => p.id !== presetId);
    setPresets(next);
    try {
      window.localStorage.setItem(
        customStorageKey,
        JSON.stringify(next.filter((p) => p.custom)),
      );
    } catch {
      // Ignore storage errors
    }
  };

  const handleApplyPreset = (preset: DevicePresetTemplate) => {
    if (preset.toolName === "terminal.exec" && preset.command) {
      setCommandInput(preset.command);
      void runTool({ toolName: "terminal.exec", command: preset.command });
      return;
    }
    if (preset.toolName === "files.list" && preset.path) {
      setSubTab("files");
      setFilePath(preset.path);
      void runTool({ toolName: "files.list", path: preset.path }, { parseDir: true });
      return;
    }
    if (preset.toolName === "browser.navigate" && preset.url) {
      setSubTab("browser");
      setBrowserUrl(preset.url);
      void runTool({
        toolName: "browser.navigate",
        url: preset.url,
        sessionId: browserSessionId,
      });
      return;
    }
    void runTool({
      toolName: preset.toolName,
      ...(preset.command ? { command: preset.command } : {}),
      ...(preset.path ? { path: preset.path } : {}),
      ...(preset.url ? { url: preset.url } : {}),
    });
  };

  const isRevoked = device.status === "revoked";
  const shellBlocked = device.policy.mode === "read-only" || !device.policy.shellEnabled;

  return (
    <div className="min-w-0 space-y-4">
      {/* Real Tunnel Mode & Policy Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {device.liveTunnelConnected ? (
            <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          ) : (
            <Clock className="size-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate font-medium">
            {device.liveTunnelConnected
              ? t.console.liveTunnelMode
              : t.console.sandboxPreviewMode}
          </span>
        </div>
        <button
          type="button"
          onClick={onSwitchToPolicy}
          className="text-xs font-medium text-primary hover:underline whitespace-nowrap shrink-0"
        >
          {t.modes[device.policy.mode]} · {t.console.openPolicyPrompt}
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label={t.console.tabConsole}
        className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-lg bg-muted p-1"
      >
        {(
          [
            { id: "files", label: t.console.filesTab, icon: Folder },
            { id: "terminal", label: t.console.terminalTab, icon: Terminal },
            { id: "processes", label: t.console.processesTab, icon: Activity },
            { id: "browser", label: t.console.browserTab, icon: Globe },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[38px] flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* FILES TAB */}
      {subTab === "files" && (
        <div className="space-y-3">
          {device.policy.allowedPaths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {device.policy.allowedPaths.map((rootPath) => (
                <button
                  key={rootPath}
                  type="button"
                  dir="ltr"
                  disabled={busy || isRevoked}
                  onClick={() => {
                    setFilePath(rootPath);
                    void runTool({ toolName: "files.list", path: rootPath }, { parseDir: true });
                  }}
                  className="min-h-[32px] rounded-md border bg-muted/40 px-2.5 py-1 font-mono text-[11px] hover:bg-muted transition-colors whitespace-nowrap"
                >
                  {rootPath}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="console-file-path" className="text-xs font-medium">
              {t.console.pathInputLabel}
            </Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="console-file-path"
                dir="ltr"
                value={filePath}
                disabled={busy || isRevoked}
                onChange={(e) => setFilePath(e.target.value)}
                className="min-h-[42px] flex-1 font-mono text-xs"
              />
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || isRevoked || !filePath.trim()}
                  onClick={() =>
                    void runTool({ toolName: "files.list", path: filePath }, { parseDir: true })
                  }
                  className="min-h-[42px] whitespace-nowrap"
                >
                  <Folder className="size-3.5" aria-hidden="true" />
                  <span>{t.console.browseBtn}</span>
                </Button>
                <Button
                  type="button"
                  disabled={busy || isRevoked || !filePath.trim()}
                  onClick={() => void runTool({ toolName: "files.read", path: filePath })}
                  className="min-h-[42px] whitespace-nowrap"
                >
                  <FileText className="size-3.5" aria-hidden="true" />
                  <span>{t.console.readBtn}</span>
                </Button>
              </div>
            </div>
          </div>

          {/* Search Row */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
            <div className="sm:col-span-4 space-y-1">
              <Label htmlFor="console-search-pattern" className="text-[11px] text-muted-foreground">
                {t.console.searchPatternLabel}
              </Label>
              <Input
                id="console-search-pattern"
                dir="ltr"
                value={searchPattern}
                disabled={busy || isRevoked}
                onChange={(e) => setSearchPattern(e.target.value)}
                placeholder=".log"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-5 space-y-1">
              <Label htmlFor="console-search-query" className="text-[11px] text-muted-foreground">
                {t.console.searchQueryLabel}
              </Label>
              <Input
                id="console-search-query"
                dir="ltr"
                value={searchQuery}
                disabled={busy || isRevoked}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ERROR"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <Button
                type="button"
                variant="secondary"
                disabled={busy || isRevoked || !filePath.trim()}
                onClick={() =>
                  void runTool({
                    toolName: "files.search",
                    path: filePath,
                    pattern: searchPattern,
                    query: searchQuery,
                  })
                }
                className="w-full min-h-[38px] whitespace-nowrap"
              >
                <Search className="size-3.5" aria-hidden="true" />
                <span>{t.console.searchBtn}</span>
              </Button>
            </div>
          </div>

          {/* Interactive Directory Entries */}
          {dirEntries.length > 0 && (
            <div className="rounded-lg border divide-y max-h-48 overflow-y-auto" dir="ltr">
              {dirEntries.map((entry) => {
                const targetPath = joinChildPath(filePath, entry.name);
                return (
                  <button
                    key={`${entry.kind}:${entry.name}`}
                    type="button"
                    disabled={busy || isRevoked}
                    onClick={() => {
                      setFilePath(targetPath);
                      if (entry.kind === "dir") {
                        void runTool({ toolName: "files.list", path: targetPath }, { parseDir: true });
                      } else {
                        void runTool({ toolName: "files.read", path: targetPath });
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-mono hover:bg-muted/50 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0 truncate">
                      {entry.kind === "dir" ? (
                        <Folder className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                      ) : (
                        <FileText className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{entry.name}</span>
                    </span>
                    <span className="text-[11px] text-muted-foreground shrink-0">{entry.kind}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Policy-Gated Write / Edit Disclosure */}
          <div className="rounded-lg border p-3 space-y-3">
            <button
              type="button"
              aria-expanded={showWritePanel}
              onClick={() => setShowWritePanel((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-semibold"
            >
              <span>{t.console.writePatchTitle}</span>
              <span className="text-muted-foreground">{showWritePanel ? "−" : "+"}</span>
            </button>

            {showWritePanel && (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <Label htmlFor="console-write-content" className="text-[11px] text-muted-foreground">
                    {t.console.fileContentLabel}
                  </Label>
                  <textarea
                    id="console-write-content"
                    rows={3}
                    dir="ltr"
                    value={writeContent}
                    onChange={(e) => setWriteContent(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs font-mono outline-none focus-visible:border-ring"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || isRevoked || !filePath.trim()}
                    onClick={() =>
                      void runTool({
                        toolName: "files.write_patch",
                        path: filePath,
                        content: writeContent,
                      })
                    }
                    className="min-h-[38px] whitespace-nowrap"
                  >
                    {t.console.writePatchBtn}
                  </Button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t">
                  <div className="space-y-1">
                    <Label htmlFor="console-old-text" className="text-[11px] text-muted-foreground">
                      {t.console.oldTextLabel}
                    </Label>
                    <Input
                      id="console-old-text"
                      dir="ltr"
                      value={oldText}
                      onChange={(e) => setOldText(e.target.value)}
                      placeholder="status=pending"
                      className="min-h-[38px] font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="console-new-text" className="text-[11px] text-muted-foreground">
                      {t.console.newTextLabel}
                    </Label>
                    <Input
                      id="console-new-text"
                      dir="ltr"
                      value={newText}
                      onChange={(e) => setNewText(e.target.value)}
                      placeholder="status=active"
                      className="min-h-[38px] font-mono text-xs"
                    />
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || isRevoked || !filePath.trim() || !oldText}
                  onClick={() =>
                    void runTool({
                      toolName: "files.edit_block",
                      path: filePath,
                      oldText,
                      newText,
                    })
                  }
                  className="min-h-[38px] whitespace-nowrap"
                >
                  {t.console.editBlockBtn}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TERMINAL & PRESETS TAB */}
      {subTab === "terminal" && (
        <div className="space-y-3">
          {shellBlocked && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>{t.console.shellBlockedHint}</span>
              </div>
              <button
                type="button"
                onClick={onSwitchToPolicy}
                className="font-semibold underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                {t.console.openPolicyPrompt}
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">{t.console.presetsTitle}</div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <div key={preset.id} className="inline-flex items-center rounded-md border bg-muted/40">
                  <button
                    type="button"
                    disabled={busy || isRevoked}
                    onClick={() => handleApplyPreset(preset)}
                    title={locale === "ar" ? preset.descriptionAr : preset.descriptionEn}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-medium hover:bg-muted transition-colors whitespace-nowrap"
                  >
                    {locale === "ar" ? preset.titleAr : preset.titleEn}
                  </button>
                  {preset.custom && (
                    <button
                      type="button"
                      aria-label={`Remove preset ${preset.titleEn}`}
                      onClick={() => handleDeleteCustomPreset(preset.id)}
                      className="min-h-[34px] px-1.5 text-muted-foreground hover:text-destructive border-s"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="console-cmd-input" className="text-xs font-medium">
              {t.console.runCommandBtn}
            </Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="console-cmd-input"
                dir="ltr"
                value={commandInput}
                disabled={busy || isRevoked}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder={t.console.commandInputPlaceholder}
                className="min-h-[42px] flex-1 font-mono text-xs"
              />
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !commandInput.trim()}
                  onClick={handleSaveCustomPreset}
                  className="min-h-[42px] whitespace-nowrap"
                >
                  <BookmarkPlus className="size-3.5" aria-hidden="true" />
                  <span>{t.console.savePresetBtn}</span>
                </Button>
                <Button
                  type="button"
                  disabled={busy || isRevoked || !commandInput.trim()}
                  onClick={() =>
                    void runTool({ toolName: "terminal.exec", command: commandInput })
                  }
                  className="min-h-[42px] whitespace-nowrap"
                >
                  <Play className="size-3.5" aria-hidden="true" />
                  <span>{t.console.runCommandBtn}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PROCESSES TAB */}
      {subTab === "processes" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy || isRevoked}
              onClick={() => void runTool({ toolName: "processes.list" })}
              className="min-h-[40px] whitespace-nowrap"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>{t.console.listProcessesBtn}</span>
            </Button>
            <Button
              type="button"
              disabled={busy || isRevoked}
              onClick={() => void runTool({ toolName: "processes.snapshot" })}
              className="min-h-[40px] whitespace-nowrap"
            >
              <Activity className="size-3.5" aria-hidden="true" />
              <span>{t.console.snapshotBtn}</span>
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="console-proc-cmd" className="text-xs font-medium">
              {t.console.startProcessBtn}
            </Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="console-proc-cmd"
                dir="ltr"
                value={procCommand}
                disabled={busy || isRevoked}
                onChange={(e) => setProcCommand(e.target.value)}
                placeholder={t.console.processCommandPlaceholder}
                className="min-h-[42px] flex-1 font-mono text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                disabled={busy || isRevoked || !procCommand.trim()}
                onClick={() =>
                  void runTool(
                    { toolName: "process.start", command: procCommand },
                    { trackProcessCmd: procCommand },
                  )
                }
                className="min-h-[42px] whitespace-nowrap shrink-0"
              >
                <Play className="size-3.5" aria-hidden="true" />
                <span>{t.console.startProcessBtn}</span>
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              {t.console.trackedProcessesTitle}
            </div>
            {trackedProcs.length === 0 ? (
              <div className="rounded-lg border px-3 py-3 text-xs text-muted-foreground">
                {t.console.noTrackedProcesses}
              </div>
            ) : (
              <div className="divide-y rounded-lg border">
                {trackedProcs.map((proc) => (
                  <div key={proc.processId} className="px-3 py-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 font-mono text-xs">
                        <span className="font-semibold">{proc.processId}</span> ·{" "}
                        <span className="text-muted-foreground">{proc.status}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={busy || isRevoked}
                          onClick={() =>
                            void runTool(
                              { toolName: "process.output", processId: proc.processId },
                              { updateProcId: proc.processId },
                            )
                          }
                          className="min-h-[32px] whitespace-nowrap"
                        >
                          {t.console.refreshOutputBtn}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={busy || isRevoked}
                          onClick={() =>
                            void runTool(
                              { toolName: "process.terminate", processId: proc.processId },
                              { updateProcId: proc.processId },
                            )
                          }
                          className="min-h-[32px] text-destructive hover:text-destructive whitespace-nowrap"
                        >
                          <Square className="size-3" aria-hidden="true" />
                          <span>{t.console.terminateBtn}</span>
                        </Button>
                      </div>
                    </div>
                    <div dir="ltr" className="font-mono text-[11px] text-muted-foreground truncate">
                      {proc.command}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* BROWSER TAB */}
      {subTab === "browser" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label htmlFor="browser-session" className="text-xs font-medium">
                {t.console.sessionIdLabel}
              </Label>
              <Input
                id="browser-session"
                dir="ltr"
                value={browserSessionId}
                disabled={busy || isRevoked}
                onChange={(e) => setBrowserSessionId(e.target.value)}
                className="min-h-[40px] font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="browser-url" className="text-xs font-medium">
                {t.console.urlLabel}
              </Label>
              <Input
                id="browser-url"
                dir="ltr"
                value={browserUrl}
                disabled={busy || isRevoked}
                onChange={(e) => setBrowserUrl(e.target.value)}
                placeholder="https://example.com"
                className="min-h-[40px] font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || isRevoked || !browserUrl.trim()}
                onClick={() =>
                  void runTool({
                    toolName: "browser.navigate",
                    url: browserUrl,
                    sessionId: browserSessionId,
                  })
                }
                className="min-h-[40px] whitespace-nowrap"
              >
                <Globe className="size-3.5" aria-hidden="true" />
                <span>{t.console.navigateBtn}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy || isRevoked}
                onClick={() =>
                  void runTool({
                    toolName: "browser.extract",
                    url: browserUrl,
                    selector: browserSelector,
                    sessionId: browserSessionId,
                  })
                }
                className="min-h-[40px] whitespace-nowrap"
              >
                <FileText className="size-3.5" aria-hidden="true" />
                <span>{t.console.extractBtn}</span>
              </Button>
              <Button
                type="button"
                disabled={busy || isRevoked}
                onClick={() =>
                  void runTool({
                    toolName: "browser.screenshot",
                    url: browserUrl,
                    sessionId: browserSessionId,
                    fullPage: browserFullPage,
                  })
                }
                className="min-h-[40px] whitespace-nowrap"
              >
                <Camera className="size-3.5" aria-hidden="true" />
                <span>{t.console.screenshotBtn}</span>
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Label htmlFor="browser-full-page" className="text-xs cursor-pointer">
                {t.console.fullPageLabel}
              </Label>
              <Switch
                id="browser-full-page"
                checked={browserFullPage}
                onCheckedChange={setBrowserFullPage}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t">
            <div className="space-y-1">
              <Label htmlFor="browser-selector" className="text-xs font-medium">
                {t.console.selectorLabel}
              </Label>
              <Input
                id="browser-selector"
                dir="ltr"
                value={browserSelector}
                disabled={busy || isRevoked}
                onChange={(e) => setBrowserSelector(e.target.value)}
                className="min-h-[40px] font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="browser-type-text" className="text-xs font-medium">
                {t.console.typeTextLabel}
              </Label>
              <Input
                id="browser-type-text"
                dir="ltr"
                value={browserTypeText}
                disabled={busy || isRevoked}
                onChange={(e) => setBrowserTypeText(e.target.value)}
                className="min-h-[40px] font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || isRevoked || !browserSelector.trim()}
              onClick={() =>
                void runTool({
                  toolName: "browser.click",
                  selector: browserSelector,
                  sessionId: browserSessionId,
                })
              }
              className="min-h-[38px] whitespace-nowrap"
            >
              <MousePointerClick className="size-3.5" aria-hidden="true" />
              <span>{t.console.clickBtn}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || isRevoked || !browserSelector.trim()}
              onClick={() =>
                void runTool({
                  toolName: "browser.type",
                  selector: browserSelector,
                  text: browserTypeText,
                  sessionId: browserSessionId,
                })
              }
              className="min-h-[38px] whitespace-nowrap"
            >
              <span>{t.console.typeBtn}</span>
            </Button>
          </div>
        </div>
      )}

      {/* UNIFIED CONSOLE OUTPUT & SCREENSHOT VIEWER */}
      {lastResult && (
        <div className="rounded-lg border bg-card p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold">
              {lastResult.allowed ? (
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              )}
              <span>
                {lastResult.allowed
                  ? t.statusLabels.permitted
                  : `${t.statusLabels.denied}: ${reasonText(lastResult.reason)}`}
              </span>
            </div>
            <div className="text-[11px] font-mono text-muted-foreground tabular-nums">
              {lastResult.executionMode ?? "sandbox-preview"}
              {lastResult.redactedCount ? ` · ${lastResult.redactedCount} ${t.console.redactedCountLabel}` : ""}
              {lastResult.jobId ? ` · ${lastResult.jobId}` : ""}
              {lastResult.approvalRequestId ? ` · ${lastResult.approvalRequestId}` : ""}
            </div>
          </div>

          {lastResult.imageBase64 && (
            <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium">{t.console.browserOutputTitle}</span>
                <a
                  href={`data:${lastResult.imageMimeType ?? "image/png"};base64,${lastResult.imageBase64}`}
                  download={`myshell-${device.id}.png`}
                  className="inline-flex items-center gap-1 text-primary hover:underline whitespace-nowrap"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>{t.actions.downloadScreenshot}</span>
                </a>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`data:${lastResult.imageMimeType ?? "image/png"};base64,${lastResult.imageBase64}`}
                alt={t.console.browserOutputTitle}
                className="w-full h-auto max-h-72 rounded border bg-background object-contain"
              />
            </div>
          )}

          {lastResult.output && (
            <pre
              dir="ltr"
              className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
            >
              {lastResult.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
