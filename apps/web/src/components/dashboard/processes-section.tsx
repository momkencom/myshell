"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Activity, Play, Plus, RefreshCw, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { authFetch, useLocale } from "@/components/providers";

interface ProcessesSectionProps {
  devices: DeviceRecord[];
  initialDeviceId?: string | undefined;
  onOpenPairing: () => void;
  onUpdated: () => Promise<void>;
}

interface TrackedProc {
  processId: string;
  command: string;
  status: string;
  output?: string;
}

export function ProcessesSection({
  devices,
  initialDeviceId,
  onOpenPairing,
  onUpdated,
}: ProcessesSectionProps) {
  const { t } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = React.useState(
    initialDeviceId || devices[0]?.id || "",
  );
  const [command, setCommand] = React.useState("node -e \"console.log('worker online')\"");
  const [tracked, setTracked] = React.useState<TrackedProc[]>([]);
  const [outputText, setOutputText] = React.useState<string>("");
  const [executionMode, setExecutionMode] = React.useState<string>("sandbox-preview");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (initialDeviceId) setSelectedDeviceId(initialDeviceId);
    else if (!selectedDeviceId && devices[0]?.id) setSelectedDeviceId(devices[0].id);
  }, [initialDeviceId, devices, selectedDeviceId]);

  const selectedDevice = React.useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? null,
    [devices, selectedDeviceId],
  );

  const runProcessTool = React.useCallback(
    async (toolName: string, extra?: { command?: string; processId?: string }, silent = false) => {
      if (!selectedDeviceId) return null;
      setBusy(true);
      try {
        const res = await authFetch(`/v1/devices/${encodeURIComponent(selectedDeviceId)}/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toolName, ...extra }),
        });
        const data = (await res.json()) as {
          allowed: boolean;
          reason: string;
          executionMode?: string;
          output?: string;
        };
        if (data.executionMode) setExecutionMode(data.executionMode);
        if (!data.allowed) {
          if (!silent) {
            const reason = (t.reasons as Record<string, string>)[data.reason] ?? data.reason;
            toast.error(reason);
          }
          if (data.output) setOutputText(data.output);
          return null;
        }
        if (data.output) setOutputText(data.output);
        await onUpdated();
        return data.output ?? "";
      } catch {
        if (!silent) toast.error(t.empty.error);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [selectedDeviceId, onUpdated, t.empty.error, t.reasons],
  );

  React.useEffect(() => {
    if (selectedDevice && selectedDevice.status === "online") {
      void runProcessTool("processes.snapshot", undefined, true);
    }
  }, [selectedDevice, runProcessTool]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    const out = await runProcessTool("process.start", { command: command.trim() });
    if (!out) return;
    try {
      const parsed = JSON.parse(out) as { processId?: string; status?: string };
      if (parsed.processId) {
        setTracked((prev) => [
          {
            processId: parsed.processId!,
            command: command.trim(),
            status: parsed.status ?? "running",
            output: out,
          },
          ...prev.filter((item) => item.processId !== parsed.processId),
        ]);
      }
    } catch {
      // Ignore plain output
    }
  };

  if (devices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
        <Activity className="size-8 text-muted-foreground/60" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">{t.empty.fleetEmpty}</p>
        <Button type="button" onClick={onOpenPairing} className="min-h-[42px]">
          <Plus className="size-4" aria-hidden="true" />
          <span>{t.actions.pairDevice}</span>
        </Button>
      </div>
    );
  }

  return (
    <section className="space-y-5">
      <Card className="gap-3 py-4 shadow-none">
        <CardContent className="px-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex-1 max-w-md space-y-1.5">
            <Label htmlFor="proc-device-select" className="text-xs font-medium">
              {t.dockerPage.deviceLabel}
            </Label>
            <Select value={selectedDeviceId} onValueChange={setSelectedDeviceId}>
              <SelectTrigger id="proc-device-select" className="min-h-[42px] w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {devices.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name} ({d.liveTunnelConnected ? t.statusLabels.liveTunnel : t.statusLabels[d.status]})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span dir="ltr" className="font-mono text-xs text-muted-foreground px-2">
              {executionMode}
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void runProcessTool("processes.list")}
              className="min-h-[42px] whitespace-nowrap"
            >
              <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{t.console.listProcessesBtn}</span>
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void runProcessTool("processes.snapshot")}
              className="min-h-[42px] whitespace-nowrap"
            >
              <Activity className="size-4" aria-hidden="true" />
              <span>{t.console.snapshotBtn}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-5 gap-4 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-sm font-semibold">{t.console.startProcessBtn}</CardTitle>
          </CardHeader>
          <CardContent className="px-5 space-y-4">
            <form onSubmit={(e) => void handleStart(e)} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="proc-command" className="text-xs font-medium">
                  {t.console.runCommandBtn}
                </Label>
                <Input
                  id="proc-command"
                  dir="ltr"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder={t.console.processCommandPlaceholder}
                  className="min-h-[42px] font-mono text-xs"
                />
              </div>
              <Button type="submit" disabled={busy || !command.trim()} aria-busy={busy} className="w-full min-h-[42px]">
                <Play className="size-4" aria-hidden="true" />
                <span>{t.console.startProcessBtn}</span>
              </Button>
            </form>

            <div className="space-y-2 border-t pt-3">
              <div className="text-xs font-semibold text-muted-foreground">
                {t.console.trackedProcessesTitle}
              </div>
              {tracked.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t.console.noTrackedProcesses}</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {tracked.map((proc) => (
                    <div key={proc.processId} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div dir="ltr" className="font-mono text-xs">
                          <span className="font-semibold">{proc.processId}</span> · {proc.status}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void runProcessTool("process.output", { processId: proc.processId })
                            }
                          >
                            {t.console.refreshOutputBtn}
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={async () => {
                              const out = await runProcessTool("process.terminate", {
                                processId: proc.processId,
                              });
                              if (out) {
                                setTracked((prev) =>
                                  prev.map((p) =>
                                    p.processId === proc.processId ? { ...p, status: "terminated" } : p,
                                  ),
                                );
                              }
                            }}
                            className="text-destructive hover:text-destructive"
                          >
                            <Square className="size-3" /> <span>{t.console.terminateBtn}</span>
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
          </CardContent>
        </Card>

        <Card className="lg:col-span-7 gap-3 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-sm font-semibold">{t.tokens.outputTextTitle}</CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <pre
              dir="ltr"
              className="min-h-[300px] max-h-[460px] overflow-auto rounded-lg border bg-muted/40 p-3.5 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
            >
              {outputText || "..."}
            </pre>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
