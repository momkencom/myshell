"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Cpu, Play, Plus, RefreshCw, RotateCw, Search, Square } from "lucide-react";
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

interface SystemctlSectionProps {
  devices: DeviceRecord[];
  initialDeviceId?: string | undefined;
  onOpenPairing: () => void;
  onUpdated: () => Promise<void>;
}

interface SystemdUnit {
  unit: string;
  load: string;
  active: string;
  sub: string;
  description: string;
}

export function SystemctlSection({
  devices,
  initialDeviceId,
  onOpenPairing,
  onUpdated,
}: SystemctlSectionProps) {
  const { t } = useLocale();
  const [selectedDeviceId, setSelectedDeviceId] = React.useState(
    initialDeviceId || devices[0]?.id || "",
  );
  const [units, setUnits] = React.useState<SystemdUnit[]>([]);
  const [search, setSearch] = React.useState("");
  const [statusOutput, setStatusOutput] = React.useState<string>("");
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

  const runSystemctl = React.useCallback(
    async (toolName: string, command?: string, silent = false) => {
      if (!selectedDeviceId) return null;
      setBusy(true);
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
          if (data.output) setStatusOutput(data.output);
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

  const loadUnits = React.useCallback(
    async (silent = false) => {
      const raw = await runSystemctl("systemctl.list", undefined, silent);
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as { units?: SystemdUnit[]; mode?: string };
        setUnits(Array.isArray(parsed.units) ? parsed.units : []);
        if (parsed.mode) setExecutionMode(parsed.mode);
      } catch {
        setUnits([]);
      }
    },
    [runSystemctl],
  );

  React.useEffect(() => {
    if (selectedDevice && selectedDevice.status === "online") {
      void loadUnits(true);
    } else {
      setUnits([]);
    }
  }, [selectedDevice, loadUnits]);

  const handleInspect = async (unit: string) => {
    const out = await runSystemctl("systemctl.status", unit);
    if (out !== null) setStatusOutput(out);
  };

  const handleAction = async (action: "start" | "stop" | "restart" | "reload", unit: string) => {
    const out = await runSystemctl("systemctl.action", `${action} ${unit}`);
    if (out !== null) {
      setStatusOutput(out);
      toast.success(`${action} ${unit}`);
      await loadUnits();
      await onUpdated();
    }
  };

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return units;
    return units.filter((u) =>
      `${u.unit} ${u.description} ${u.active} ${u.sub}`.toLowerCase().includes(q),
    );
  }, [units, search]);

  if (devices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
        <Cpu className="size-8 text-muted-foreground/60" aria-hidden="true" />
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
            <div className="space-y-1.5">
              <Label htmlFor="sys-device-select" className="text-xs font-medium">
                {t.systemctlPage.deviceLabel}
              </Label>
              <Select value={selectedDeviceId} onValueChange={setSelectedDeviceId}>
                <SelectTrigger id="sys-device-select" className="min-h-[42px] w-full">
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

            <div className="space-y-1.5">
              <Label htmlFor="sys-search" className="text-xs font-medium">
                {t.systemctlPage.unitCol}
              </Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="sys-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t.systemctlPage.searchPlaceholder}
                  className="min-h-[42px] ps-9"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span dir="ltr" className="font-mono text-xs text-muted-foreground px-2">
              {executionMode}
            </span>
            <Button type="button" variant="outline" disabled={busy} aria-busy={busy} onClick={() => void loadUnits()} className="min-h-[42px] whitespace-nowrap">
              <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{t.systemctlPage.refreshUnits}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {filtered.length === 0 ? (
        <div className="rounded-xl border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
          {t.systemctlPage.emptyUnits}
        </div>
      ) : (
        <>
          <div className="divide-y rounded-xl border bg-card md:hidden">
            {filtered.map((u) => (
              <div key={u.unit} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div dir="ltr" className="font-mono text-sm font-semibold truncate">{u.unit}</div>
                    <p className="text-xs text-muted-foreground truncate">{u.description}</p>
                  </div>
                  <SemanticStatus
                    tone={u.active === "active" ? "success" : "neutral"}
                    icon={u.active === "active" ? "check" : "offline"}
                    label={`${u.active} (${u.sub})`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Button type="button" size="xs" variant="secondary" disabled={busy} onClick={() => void handleInspect(u.unit)}>
                    {t.systemctlPage.inspectBtn}
                  </Button>
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("start", u.unit)}>
                    <Play className="size-3" /> <span>{t.systemctlPage.startBtn}</span>
                  </Button>
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("restart", u.unit)}>
                    <RotateCw className="size-3" /> <span>{t.systemctlPage.restartBtn}</span>
                  </Button>
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("stop", u.unit)}>
                    <Square className="size-3" /> <span>{t.systemctlPage.stopBtn}</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block rounded-xl border bg-card overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/35 hover:bg-muted/35">
                  <TableHead className="text-start">{t.systemctlPage.unitCol}</TableHead>
                  <TableHead className="text-start">{t.systemctlPage.activeCol}</TableHead>
                  <TableHead className="text-start">{t.systemctlPage.descCol}</TableHead>
                  <TableHead className="text-end">{t.table.action}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((u) => (
                  <TableRow key={u.unit} className="h-12">
                    <TableCell dir="ltr" className="font-mono text-xs font-semibold">
                      {u.unit}
                    </TableCell>
                    <TableCell>
                      <SemanticStatus
                        tone={u.active === "active" ? "success" : "neutral"}
                        icon={u.active === "active" ? "check" : "offline"}
                        label={`${u.active} (${u.sub})`}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-[300px] truncate">
                      {u.description}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button type="button" size="xs" variant="secondary" disabled={busy} onClick={() => void handleInspect(u.unit)}>
                          {t.systemctlPage.inspectBtn}
                        </Button>
                        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("start", u.unit)}>
                          {t.systemctlPage.startBtn}
                        </Button>
                        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("restart", u.unit)}>
                          {t.systemctlPage.restartBtn}
                        </Button>
                        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void handleAction("stop", u.unit)}>
                          {t.systemctlPage.stopBtn}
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

      {statusOutput && (
        <Card className="gap-2 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-sm font-semibold">{t.systemctlPage.inspectorTitle}</CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <pre
              dir="ltr"
              className="max-h-60 overflow-auto rounded-lg border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
            >
              {statusOutput}
            </pre>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
