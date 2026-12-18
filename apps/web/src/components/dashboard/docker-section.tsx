"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Boxes, FileText, Play, Plus, RefreshCw, RotateCw, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { authFetch, useLocale } from "@/components/providers";
import { SemanticStatus } from "./status-label";

interface DockerSectionProps {
  devices: DeviceRecord[];
  initialDeviceId?: string | undefined;
  onOpenPairing: () => void;
  onUpdated: () => Promise<void>;
}

interface DockerContainer {
  id: string;
  name: string;
  image: string;
  status: string;
  ports: string;
  state: string;
}

interface DockerImage {
  repository: string;
  tag: string;
  id: string;
  size: string;
}

export function DockerSection({
  devices,
  initialDeviceId,
  onOpenPairing,
  onUpdated,
}: DockerSectionProps) {
  const { t } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = React.useState(
    initialDeviceId || devices[0]?.id || "",
  );
  const [containers, setContainers] = React.useState<DockerContainer[]>([]);
  const [images, setImages] = React.useState<DockerImage[]>([]);
  const [executionMode, setExecutionMode] = React.useState<string>("sandbox-preview");
  const [loading, setLoading] = React.useState(false);
  const [logsDialogTitle, setLogsDialogTitle] = React.useState<string | null>(null);
  const [logsOutput, setLogsOutput] = React.useState<string>("");

  React.useEffect(() => {
    if (initialDeviceId) setSelectedDeviceId(initialDeviceId);
    else if (!selectedDeviceId && devices[0]?.id) setSelectedDeviceId(devices[0].id);
  }, [initialDeviceId, devices, selectedDeviceId]);

  const selectedDevice = React.useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? null,
    [devices, selectedDeviceId],
  );

  const executeDockerTool = React.useCallback(
    async (toolName: string, command?: string, silent = false) => {
      if (!selectedDeviceId) return null;
      setLoading(true);
      try {
        const res = await authFetch(`/v1/devices/${encodeURIComponent(selectedDeviceId)}/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolName,
            ...(command ? { command } : {}),
          }),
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
          return null;
        }
        return data.output ?? "";
      } catch {
        if (!silent) toast.error(t.empty.error);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [selectedDeviceId, t.empty.error, t.reasons],
  );

  const loadContainers = React.useCallback(
    async (silent = false) => {
      const raw = await executeDockerTool("docker.ps", undefined, silent);
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as { containers?: DockerContainer[]; mode?: string };
        setContainers(Array.isArray(parsed.containers) ? parsed.containers : []);
        if (parsed.mode) setExecutionMode(parsed.mode);
      } catch {
        setContainers([]);
      }
    },
    [executeDockerTool],
  );

  const loadImages = React.useCallback(async () => {
    const raw = await executeDockerTool("docker.images");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { images?: DockerImage[] };
      setImages(Array.isArray(parsed.images) ? parsed.images : []);
    } catch {
      setImages([]);
    }
  }, [executeDockerTool]);

  React.useEffect(() => {
    if (selectedDevice && selectedDevice.status === "online") {
      void loadContainers(true);
    } else {
      setContainers([]);
    }
  }, [selectedDevice, loadContainers]);

  const handleContainerAction = async (action: "start" | "stop" | "restart", nameOrId: string) => {
    const out = await executeDockerTool("docker.action", `${action} ${nameOrId}`);
    if (out !== null) {
      toast.success(out);
      await loadContainers();
      await onUpdated();
    }
  };

  const handleViewLogs = async (nameOrId: string) => {
    const out = await executeDockerTool("docker.logs", nameOrId);
    if (out !== null) {
      setLogsDialogTitle(`${t.dockerPage.logsTitle}: ${nameOrId}`);
      setLogsOutput(out);
    }
  };

  if (devices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
        <Boxes className="size-8 text-muted-foreground/60" aria-hidden="true" />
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
      {/* Device Toolbar */}
      <Card className="gap-3 py-4 shadow-none">
        <CardContent className="px-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex-1 max-w-md space-y-1.5">
            <Label htmlFor="docker-device-select" className="text-xs font-medium">
              {t.dockerPage.deviceLabel}
            </Label>
            <Select value={selectedDeviceId} onValueChange={setSelectedDeviceId}>
              <SelectTrigger id="docker-device-select" className="min-h-[42px] w-full">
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
              disabled={loading || !selectedDeviceId}
              aria-busy={loading}
              onClick={() => void loadContainers()}
              className="min-h-[42px] whitespace-nowrap"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{t.dockerPage.refreshContainers}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading || !selectedDeviceId}
              onClick={() => void loadImages()}
              className="min-h-[42px] whitespace-nowrap"
            >
              <Boxes className="size-4" aria-hidden="true" />
              <span>{t.dockerPage.refreshImages}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="containers" className="space-y-4">
        <TabsList className="group-data-[orientation=horizontal]/tabs:h-auto p-1 flex-wrap">
          <TabsTrigger value="containers" className="min-h-[38px] px-4">
            {t.dockerPage.containersTab}
          </TabsTrigger>
          <TabsTrigger value="images" onClick={() => images.length === 0 && void loadImages()} className="min-h-[38px] px-4">
            {t.dockerPage.imagesTab}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="containers" className="mt-0">
          {containers.length === 0 ? (
            <div className="rounded-xl border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
              {t.dockerPage.emptyContainers}
            </div>
          ) : (
            <>
              <div className="divide-y rounded-xl border bg-card md:hidden">
                {containers.map((c) => (
                  <div key={c.id || c.name} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div dir="ltr" className="font-mono text-sm font-semibold truncate">{c.name}</div>
                        <div dir="ltr" className="font-mono text-xs text-muted-foreground truncate">{c.image}</div>
                      </div>
                      <SemanticStatus
                        tone={c.state === "running" ? "success" : "neutral"}
                        icon={c.state === "running" ? "check" : "offline"}
                        label={c.status}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("start", c.name || c.id)}>
                        <Play className="size-3" /> <span>{t.dockerPage.startBtn}</span>
                      </Button>
                      <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("restart", c.name || c.id)}>
                        <RotateCw className="size-3" /> <span>{t.dockerPage.restartBtn}</span>
                      </Button>
                      <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("stop", c.name || c.id)}>
                        <Square className="size-3" /> <span>{t.dockerPage.stopBtn}</span>
                      </Button>
                      <Button type="button" size="xs" variant="secondary" disabled={loading} onClick={() => void handleViewLogs(c.name || c.id)}>
                        <FileText className="size-3" /> <span>{t.dockerPage.logsBtn}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block rounded-xl border bg-card overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/35 hover:bg-muted/35">
                      <TableHead className="text-start">{t.dockerPage.containerCol}</TableHead>
                      <TableHead className="text-start">{t.dockerPage.imageCol}</TableHead>
                      <TableHead className="text-start">{t.dockerPage.stateCol}</TableHead>
                      <TableHead className="text-start">{t.dockerPage.portsCol}</TableHead>
                      <TableHead className="text-end">{t.table.action}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {containers.map((c) => (
                      <TableRow key={c.id || c.name} className="h-12">
                        <TableCell dir="ltr" className="font-mono text-xs font-semibold">
                          {c.name}
                        </TableCell>
                        <TableCell dir="ltr" className="font-mono text-xs text-muted-foreground">
                          {c.image}
                        </TableCell>
                        <TableCell>
                          <SemanticStatus
                            tone={c.state === "running" ? "success" : "neutral"}
                            icon={c.state === "running" ? "check" : "offline"}
                            label={c.status}
                          />
                        </TableCell>
                        <TableCell dir="ltr" className="font-mono text-[11px] text-muted-foreground max-w-[220px] truncate">
                          {c.ports || "-"}
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="inline-flex items-center gap-1">
                            <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("start", c.name || c.id)}>
                              {t.dockerPage.startBtn}
                            </Button>
                            <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("restart", c.name || c.id)}>
                              {t.dockerPage.restartBtn}
                            </Button>
                            <Button type="button" size="xs" variant="outline" disabled={loading} onClick={() => void handleContainerAction("stop", c.name || c.id)}>
                              {t.dockerPage.stopBtn}
                            </Button>
                            <Button type="button" size="xs" variant="secondary" disabled={loading} onClick={() => void handleViewLogs(c.name || c.id)}>
                              {t.dockerPage.logsBtn}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="images" className="mt-0">
          {images.length === 0 ? (
            <div className="rounded-xl border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
              {t.dockerPage.emptyImages}
            </div>
          ) : (
            <div className="rounded-xl border bg-card overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/35 hover:bg-muted/35">
                    <TableHead className="text-start">{t.dockerPage.repoCol}</TableHead>
                    <TableHead className="text-start">{t.dockerPage.tagCol}</TableHead>
                    <TableHead className="text-start">ID</TableHead>
                    <TableHead className="text-end">{t.dockerPage.sizeCol}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {images.map((img, idx) => (
                    <TableRow key={`${img.id}-${idx}`} className="h-11">
                      <TableCell dir="ltr" className="font-mono text-xs font-semibold">{img.repository}</TableCell>
                      <TableCell dir="ltr" className="font-mono text-xs">{img.tag}</TableCell>
                      <TableCell dir="ltr" className="font-mono text-xs text-muted-foreground">{img.id}</TableCell>
                      <TableCell dir="ltr" className="text-end font-mono text-xs tabular-nums">{img.size}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Container Logs Dialog */}
      <Dialog open={Boolean(logsDialogTitle)} onOpenChange={(o) => !o && setLogsDialogTitle(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{logsDialogTitle ?? t.dockerPage.logsTitle}</DialogTitle>
            <DialogDescription>{selectedDeviceId}</DialogDescription>
          </DialogHeader>
          <pre
            dir="ltr"
            className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
          >
            {logsOutput}
          </pre>
        </DialogContent>
      </Dialog>
    </section>
  );
}
