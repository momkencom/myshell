"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { CheckCircle2, Globe, Plus, RefreshCw, RotateCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { authFetch, useLocale } from "@/components/providers";
import { SemanticStatus } from "./status-label";

interface NginxSectionProps {
  devices: DeviceRecord[];
  initialDeviceId?: string | undefined;
  onOpenPairing: () => void;
  onUpdated: () => Promise<void>;
}

interface NginxSiteRecord {
  name: string;
  serverName: string;
  upstream: string;
  tls: boolean;
  enabled: boolean;
}

interface NginxStatusSummary {
  service?: string;
  activeState?: string;
  version?: string;
  configTest?: string;
  workerProcesses?: number;
}

export function NginxSection({
  devices,
  initialDeviceId,
  onOpenPairing,
  onUpdated,
}: NginxSectionProps) {
  const { t } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = React.useState(
    initialDeviceId || devices[0]?.id || "",
  );
  const [statusData, setStatusData] = React.useState<NginxStatusSummary | null>(null);
  const [sites, setSites] = React.useState<NginxSiteRecord[]>([]);
  const [outputLog, setOutputLog] = React.useState<string>("");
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

  const runNginxTool = React.useCallback(
    async (toolName: string, silent = false) => {
      if (!selectedDeviceId) return null;
      setBusy(true);
      try {
        const res = await authFetch(`/v1/devices/${encodeURIComponent(selectedDeviceId)}/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toolName }),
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
        setBusy(false);
      }
    },
    [selectedDeviceId, t.empty.error, t.reasons],
  );

  const loadAll = React.useCallback(
    async (silent = false) => {
      const statusRaw = await runNginxTool("nginx.status", silent);
      if (statusRaw) {
        try {
          setStatusData(JSON.parse(statusRaw) as NginxStatusSummary);
        } catch {
          setOutputLog(statusRaw);
        }
      }
      const sitesRaw = await runNginxTool("nginx.sites", silent);
      if (sitesRaw) {
        try {
          const parsed = JSON.parse(sitesRaw) as { sites?: NginxSiteRecord[] };
          setSites(Array.isArray(parsed.sites) ? parsed.sites : []);
        } catch {
          setSites([]);
        }
      }
    },
    [runNginxTool],
  );

  React.useEffect(() => {
    if (selectedDevice && selectedDevice.status === "online") {
      void loadAll(true);
    } else {
      setStatusData(null);
      setSites([]);
    }
  }, [selectedDevice, loadAll]);

  const handleTestConfig = async () => {
    const out = await runNginxTool("nginx.test");
    if (out !== null) {
      setOutputLog(out);
      toast.success(t.nginxPage.testConfig);
    }
  };

  const handleReload = async () => {
    const out = await runNginxTool("nginx.reload");
    if (out !== null) {
      setOutputLog(out);
      toast.success(t.nginxPage.reloadConfig);
      await onUpdated();
    }
  };

  if (devices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
        <Globe className="size-8 text-muted-foreground/60" aria-hidden="true" />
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
        <CardContent className="px-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex-1 max-w-md space-y-1.5">
            <Label htmlFor="nginx-device-select" className="text-xs font-medium">
              {t.nginxPage.deviceLabel}
            </Label>
            <Select value={selectedDeviceId} onValueChange={setSelectedDeviceId}>
              <SelectTrigger id="nginx-device-select" className="min-h-[42px] w-full">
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
            <Button type="button" variant="outline" disabled={busy} aria-busy={busy} onClick={() => void loadAll()} className="min-h-[42px] whitespace-nowrap">
              <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{t.nginxPage.checkStatus}</span>
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void handleTestConfig()} className="min-h-[42px] whitespace-nowrap">
              <ShieldCheck className="size-4" aria-hidden="true" />
              <span>{t.nginxPage.testConfig}</span>
            </Button>
            <Button type="button" disabled={busy} onClick={() => void handleReload()} className="min-h-[42px] whitespace-nowrap">
              <RotateCw className="size-4" aria-hidden="true" />
              <span>{t.nginxPage.reloadConfig}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {statusData && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card className="gap-1 py-4 shadow-none">
            <CardHeader className="px-5 pb-0">
              <span className="text-xs text-muted-foreground">{t.nginxPage.serviceState}</span>
            </CardHeader>
            <CardContent className="px-5">
              <div dir="ltr" className="text-sm font-semibold font-mono">
                {statusData.activeState ?? "active"} · {statusData.version ?? "nginx"}
              </div>
            </CardContent>
          </Card>

          <Card className="gap-1 py-4 shadow-none">
            <CardHeader className="px-5 pb-0">
              <span className="text-xs text-muted-foreground">{t.nginxPage.configCheck}</span>
            </CardHeader>
            <CardContent className="px-5">
              <div dir="ltr" className="text-xs font-mono flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{statusData.configTest ?? "syntax ok"}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="gap-1 py-4 shadow-none">
            <CardHeader className="px-5 pb-0">
              <span className="text-xs text-muted-foreground">{t.nginxPage.workers}</span>
            </CardHeader>
            <CardContent className="px-5">
              <div className="text-lg font-bold font-mono tabular-nums">
                {statusData.workerProcesses ?? 1}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="px-5 pb-0">
          <CardTitle className="text-sm font-semibold">{t.nginxPage.sitesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {sites.length === 0 ? (
            <div className="border-t px-5 py-8 text-center text-xs text-muted-foreground">
              {t.nginxPage.emptySites}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/35 hover:bg-muted/35">
                  <TableHead className="text-start">{t.nginxPage.siteName}</TableHead>
                  <TableHead className="text-start">{t.nginxPage.serverName}</TableHead>
                  <TableHead className="text-start">{t.nginxPage.upstream}</TableHead>
                  <TableHead className="text-start">{t.nginxPage.tls}</TableHead>
                  <TableHead className="text-end">{t.table.status}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sites.map((site) => (
                  <TableRow key={site.name} className="h-11">
                    <TableCell dir="ltr" className="font-mono text-xs font-semibold">{site.name}</TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs">{site.serverName}</TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs text-muted-foreground">{site.upstream}</TableCell>
                    <TableCell className="text-xs">{site.tls ? "HTTPS" : "HTTP"}</TableCell>
                    <TableCell className="text-end">
                      <SemanticStatus
                        tone={site.enabled ? "success" : "neutral"}
                        icon={site.enabled ? "check" : "offline"}
                        label={site.enabled ? t.statusLabels.enabled : t.statusLabels.disabled}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {outputLog && (
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-sm font-semibold">{t.tokens.outputTextTitle}</CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <pre
              dir="ltr"
              className="max-h-56 overflow-auto rounded-lg border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
            >
              {outputLog}
            </pre>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
