"use client";

import * as React from "react";
import type {
  DeviceRecord,
  EnvScope,
  EnvSyncDirection,
  EnvVariableRecord,
  SecretVaultRecord,
  ServiceConnectionRecord,
} from "@myshell/contracts";
import { ArrowLeftRight, Edit3, Plus, RefreshCw, Search, ShieldCheck, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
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

interface EnvSectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

const ENV_SCOPES: EnvScope[] = ["workspace", "device", "service", "ai-readable"];
const SYNC_DIRECTIONS: EnvSyncDirection[] = ["two-way", "push-only", "pull-only"];

export function EnvSection({ devices, onUpdated }: EnvSectionProps) {
  const { t, locale } = useLocale();
  const [variables, setVariables] = React.useState<EnvVariableRecord[]>([]);
  const [secrets, setSecrets] = React.useState<SecretVaultRecord[]>([]);
  const [services, setServices] = React.useState<ServiceConnectionRecord[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [search, setSearch] = React.useState("");
  const [scopeFilter, setScopeFilter] = React.useState<"all" | EnvScope>("all");

  // 2-Way Sync Bar state
  const [syncDeviceId, setSyncDeviceId] = React.useState(devices[0]?.id ?? "");
  const [syncMode, setSyncMode] = React.useState<"two-way" | "push" | "pull">("two-way");
  const [syncing, setSyncing] = React.useState(false);
  const [syncSummary, setSyncSummary] = React.useState<string | null>(null);

  // Create / Edit Dialog
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [varKey, setVarKey] = React.useState("");
  const [varValue, setVarValue] = React.useState("");
  const [varIsSecret, setVarIsSecret] = React.useState(false);
  const [varVaultId, setVarVaultId] = React.useState<string>("none");
  const [varScope, setVarScope] = React.useState<EnvScope>("ai-readable");
  const [varTargetId, setVarTargetId] = React.useState<string>("");
  const [varDirection, setVarDirection] = React.useState<EnvSyncDirection>("two-way");
  const [saving, setSaving] = React.useState(false);

  const loadAll = React.useCallback(async () => {
    try {
      const [envRes, vaultRes, svcRes] = await Promise.all([
        authFetch("/v1/env", { cache: "no-store" }),
        authFetch("/v1/vault", { cache: "no-store" }),
        authFetch("/v1/services", { cache: "no-store" }),
      ]);
      if (envRes.ok) {
        const d = (await envRes.json()) as { variables?: EnvVariableRecord[] };
        setVariables(Array.isArray(d.variables) ? d.variables : []);
      }
      if (vaultRes.ok) {
        const d = (await vaultRes.json()) as { secrets?: SecretVaultRecord[] };
        setSecrets(Array.isArray(d.secrets) ? d.secrets : []);
      }
      if (svcRes.ok) {
        const d = (await svcRes.json()) as { connections?: ServiceConnectionRecord[] };
        setServices(Array.isArray(d.connections) ? d.connections : []);
      }
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [t.empty.error]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  React.useEffect(() => {
    if (!syncDeviceId && devices[0]?.id) {
      setSyncDeviceId(devices[0].id);
    }
  }, [devices, syncDeviceId]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return variables.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (q) {
        const hay = `${item.key} ${item.scope} ${item.targetId ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [variables, search, scopeFilter]);

  const openCreate = () => {
    setEditingId(null);
    setVarKey("");
    setVarValue("");
    setVarIsSecret(false);
    setVarVaultId("none");
    setVarScope("ai-readable");
    setVarTargetId(devices[0]?.id ?? "");
    setVarDirection("two-way");
    setDialogOpen(true);
  };

  const openEdit = (item: EnvVariableRecord) => {
    setEditingId(item.id);
    setVarKey(item.key);
    setVarValue(item.isSecret ? "" : item.value);
    setVarIsSecret(item.isSecret);
    setVarVaultId(item.vaultSecretId ?? "none");
    setVarScope(item.scope);
    setVarTargetId(item.targetId ?? "");
    setVarDirection(item.syncDirection);
    setDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!varKey.trim()) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        key: varKey.trim(),
        isSecret: varIsSecret || varVaultId !== "none",
        scope: varScope,
        syncDirection: varDirection,
      };
      if (varVaultId !== "none") {
        payload.vaultSecretId = varVaultId;
      } else {
        payload.value = varValue;
      }
      if ((varScope === "device" || varScope === "service") && varTargetId) {
        payload.targetId = varTargetId;
      }

      const url = editingId ? `/v1/env/${encodeURIComponent(editingId)}` : "/v1/env";
      const res = await authFetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Failed");
      setDialogOpen(false);
      await loadAll();
      await onUpdated();
      toast.success(t.actions.save);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await authFetch(`/v1/env/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed");
      await loadAll();
      await onUpdated();
      toast.success(t.actions.delete);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const handleSyncNow = async () => {
    if (!syncDeviceId) {
      toast.error(t.servicesHub.selectDevice);
      return;
    }
    setSyncing(true);
    try {
      const res = await authFetch("/v1/env/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: syncDeviceId, mode: syncMode }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        pushedCount: number;
        pulledCount: number;
        conflicts: Array<{ key: string }>;
        transportMode?: string;
        variables?: EnvVariableRecord[];
      };
      if (Array.isArray(data.variables)) setVariables(data.variables);
      if (data.ok === false) {
        const msg = (t.reasons as Record<string, string>)[data.error ?? "live-tunnel-required"] ?? data.error ?? t.empty.error;
        setSyncSummary(msg);
        toast.error(msg);
        return;
      }
      const summary =
        locale === "ar"
          ? `${data.transportMode ?? "synced"} · تم دفع ${data.pushedCount} · سحب ${data.pulledCount} · تعارضات ${data.conflicts.length}`
          : `${data.transportMode ?? "synced"} · pushed ${data.pushedCount} · pulled ${data.pulledCount} · conflicts ${data.conflicts.length}`;
      setSyncSummary(summary);
      await onUpdated();
      toast.success(summary);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSyncing(false);
    }
  };

  const statusTone = (status: EnvVariableRecord["syncStatus"]) => {
    if (status === "synced") return "success";
    if (status === "conflict") return "danger";
    return "warning";
  };

  return (
    <section className="space-y-5">
      {/* Two-Way Device Sync Bar */}
      <Card className="gap-3 py-4 shadow-none">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <ArrowLeftRight className="size-4 text-primary" aria-hidden="true" />
                <span>{t.env.twoWayBarTitle}</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-1">{t.env.twoWayBarDesc}</p>
            </div>
            <Button type="button" onClick={openCreate} className="min-h-[40px] whitespace-nowrap shrink-0">
              <Plus className="size-4" aria-hidden="true" />
              <span>{t.env.addVar}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="px-5 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
            <div className="sm:col-span-5 space-y-1.5">
              <Label htmlFor="env-sync-device" className="text-xs font-medium">
                {t.env.syncDeviceLabel}
              </Label>
              <Select value={syncDeviceId} onValueChange={setSyncDeviceId}>
                <SelectTrigger id="env-sync-device" className="min-h-[42px] w-full">
                  <SelectValue placeholder={t.servicesHub.selectDevice} />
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

            <div className="sm:col-span-4 space-y-1.5">
              <Label htmlFor="env-sync-mode" className="text-xs font-medium">
                {t.env.syncModeLabel}
              </Label>
              <Select value={syncMode} onValueChange={(v) => setSyncMode(v as "two-way" | "push" | "pull")}>
                <SelectTrigger id="env-sync-mode" className="min-h-[42px] w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="two-way">{t.env.syncModes["two-way"]}</SelectItem>
                  <SelectItem value="push">{t.env.syncModes.push}</SelectItem>
                  <SelectItem value="pull">{t.env.syncModes.pull}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="sm:col-span-3">
              <Button
                type="button"
                disabled={syncing || !syncDeviceId}
                onClick={() => void handleSyncNow()}
                className="w-full min-h-[42px] whitespace-nowrap"
              >
                <RefreshCw className={`size-4 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>{t.actions.syncNow}</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>{t.env.aiNoteBanner}</span>
            </span>
            {syncSummary && (
              <span role="status" aria-live="polite" dir="ltr" className="font-mono text-xs text-foreground tabular-nums">
                {syncSummary}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label={t.env.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.env.searchPlaceholder}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
          {(["all", ...ENV_SCOPES] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setScopeFilter(sc)}
              className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                scopeFilter === sc
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {sc === "all" ? t.filters.all : t.env.scopes[sc]}
            </button>
          ))}
        </div>
      </div>

      {/* Variables Grid / Table */}
      {loading ? (
        <div className="h-44 rounded-xl border bg-muted/40 animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
          <SlidersHorizontal className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t.env.empty}</p>
          <Button type="button" onClick={openCreate} className="min-h-[42px]">
            <Plus className="size-4" aria-hidden="true" />
            <span>{t.env.addVar}</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="divide-y rounded-xl border bg-card md:hidden">
            {filtered.map((item) => (
              <div key={item.id} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div dir="ltr" className="font-mono text-sm font-semibold truncate">
                      {item.key}
                    </div>
                    <div dir="ltr" className="font-mono text-xs text-muted-foreground truncate mt-0.5">
                      {item.value}
                    </div>
                  </div>
                  <SemanticStatus
                    tone={statusTone(item.syncStatus)}
                    icon={item.syncStatus === "synced" ? "check" : item.syncStatus === "conflict" ? "denied" : "clock"}
                    label={t.env.statuses[item.syncStatus]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground border-t pt-2">
                  <span>
                    {t.env.scopes[item.scope]} · {t.env.directions[item.syncDirection]}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button type="button" size="icon-sm" variant="ghost" onClick={() => openEdit(item)} aria-label={`${t.actions.edit} ${item.key}`}>
                      <Edit3 className="size-4" />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" onClick={() => void handleDelete(item.id)} aria-label={`${t.actions.delete} ${item.key}`} className="text-destructive hover:text-destructive">
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block rounded-xl border bg-card overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/35 hover:bg-muted/35">
                  <TableHead className="text-start">{t.env.keyLabel}</TableHead>
                  <TableHead className="text-start">{t.env.valueLabel}</TableHead>
                  <TableHead className="text-start">{t.env.scopeLabel}</TableHead>
                  <TableHead className="text-start">{t.env.directionLabel}</TableHead>
                  <TableHead className="text-start">{t.table.status}</TableHead>
                  <TableHead className="text-end">{t.table.action}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => (
                  <TableRow key={item.id} className="h-12">
                    <TableCell dir="ltr" className="font-mono text-xs font-semibold">
                      {item.key}
                    </TableCell>
                    <TableCell dir="ltr" className="font-mono text-xs text-muted-foreground max-w-[240px] truncate">
                      {item.value}
                    </TableCell>
                    <TableCell className="text-xs">
                      {t.env.scopes[item.scope]}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {t.env.directions[item.syncDirection]}
                    </TableCell>
                    <TableCell>
                      <SemanticStatus
                        tone={statusTone(item.syncStatus)}
                        icon={item.syncStatus === "synced" ? "check" : item.syncStatus === "conflict" ? "denied" : "clock"}
                        label={t.env.statuses[item.syncStatus]}
                      />
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`${t.actions.edit} ${item.key}`}
                          onClick={() => openEdit(item)}
                        >
                          <Edit3 className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`${t.actions.delete} ${item.key}`}
                          onClick={() => void handleDelete(item.id)}
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="size-4" />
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

      {/* Create / Edit Env Var Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? t.env.editVar : t.env.addVar}</DialogTitle>
            <DialogDescription>{t.env.aiNoteBanner}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="env-key" className="text-xs font-medium">
                {t.env.keyLabel}
              </Label>
              <Input
                id="env-key"
                dir="ltr"
                required
                value={varKey}
                onChange={(e) => setVarKey(e.target.value.toUpperCase())}
                placeholder="COOLIFY_URL"
                className="min-h-[42px] font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="env-vault-bind" className="text-xs font-medium">
                {t.env.vaultBindLabel}
              </Label>
              <Select value={varVaultId} onValueChange={setVarVaultId}>
                <SelectTrigger id="env-vault-bind" className="min-h-[42px] w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t.servicesHub.noVaultSecret}</SelectItem>
                  {secrets.map((sec) => (
                    <SelectItem key={sec.id} value={sec.id}>
                      {sec.name} ({sec.maskedHint})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {varVaultId === "none" && (
              <div className="space-y-1.5">
                <Label htmlFor="env-val" className="text-xs font-medium">
                  {t.env.valueLabel}
                </Label>
                <Input
                  id="env-val"
                  type={varIsSecret ? "password" : "text"}
                  dir="ltr"
                  value={varValue}
                  onChange={(e) => setVarValue(e.target.value)}
                  placeholder="https://coolify.internal:8000"
                  className="min-h-[42px] font-mono text-xs"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5">
              <Label htmlFor="env-secret-switch" className="text-xs font-medium cursor-pointer">
                {t.env.isSecretLabel}
              </Label>
              <Switch
                id="env-secret-switch"
                checked={varIsSecret || varVaultId !== "none"}
                disabled={varVaultId !== "none"}
                onCheckedChange={setVarIsSecret}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="env-scope" className="text-xs font-medium">
                  {t.env.scopeLabel}
                </Label>
                <Select value={varScope} onValueChange={(v) => setVarScope(v as EnvScope)}>
                  <SelectTrigger id="env-scope" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ENV_SCOPES.map((sc) => (
                      <SelectItem key={sc} value={sc}>
                        {t.env.scopes[sc]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="env-direction" className="text-xs font-medium">
                  {t.env.directionLabel}
                </Label>
                <Select value={varDirection} onValueChange={(v) => setVarDirection(v as EnvSyncDirection)}>
                  <SelectTrigger id="env-direction" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SYNC_DIRECTIONS.map((dirOpt) => (
                      <SelectItem key={dirOpt} value={dirOpt}>
                        {t.env.directions[dirOpt]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {(varScope === "device" || varScope === "service") && (
              <div className="space-y-1.5">
                <Label htmlFor="env-target" className="text-xs font-medium">
                  {t.env.targetLabel}
                </Label>
                <Select value={varTargetId} onValueChange={setVarTargetId}>
                  <SelectTrigger id="env-target" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {varScope === "device"
                      ? devices.map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.name}
                          </SelectItem>
                        ))
                      : services.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} className="min-h-[42px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={saving} className="min-h-[42px]">
                {t.actions.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
