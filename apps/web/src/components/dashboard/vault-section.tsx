"use client";

import * as React from "react";
import type { DeviceRecord, SecretScope, SecretVaultRecord } from "@myshell/contracts";
import { KeyRound, Lock, Plus, RotateCw, Search, ShieldCheck, Trash2 } from "lucide-react";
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
import { authFetch, useLocale } from "@/components/providers";

interface VaultSectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

const SCOPE_OPTIONS: SecretScope[] = ["workspace", "device", "service"];

export function VaultSection({ devices, onUpdated }: VaultSectionProps) {
  const { t, locale } = useLocale();
  const [secrets, setSecrets] = React.useState<SecretVaultRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [scopeFilter, setScopeFilter] = React.useState<"all" | SecretScope>("all");

  // Create dialog
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newDesc, setNewDesc] = React.useState("");
  const [newScope, setNewScope] = React.useState<SecretScope>("workspace");
  const [newDeviceId, setNewDeviceId] = React.useState(devices[0]?.id ?? "");
  const [newValue, setNewValue] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  // Rotate dialog
  const [rotateTarget, setRotateTarget] = React.useState<SecretVaultRecord | null>(null);
  const [rotateValue, setRotateValue] = React.useState("");
  const [rotating, setRotating] = React.useState(false);

  const loadSecrets = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/vault", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { secrets?: SecretVaultRecord[] };
      setSecrets(Array.isArray(data.secrets) ? data.secrets : []);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [t.empty.error]);

  React.useEffect(() => {
    void loadSecrets();
  }, [loadSecrets]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return secrets.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.description} ${item.scope}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [secrets, search, scopeFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newValue.trim()) return;
    setSubmitting(true);
    try {
      const payload: Record<string, string> = {
        name: newName.trim(),
        description: newDesc.trim(),
        scope: newScope,
        value: newValue,
      };
      if (newScope === "device" && newDeviceId) {
        payload.deviceId = newDeviceId;
      }
      const res = await authFetch("/v1/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Failed");
      setNewName("");
      setNewDesc("");
      setNewValue("");
      setCreateOpen(false);
      await loadSecrets();
      await onUpdated();
      toast.success(t.actions.create);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rotateTarget || !rotateValue.trim()) return;
    setRotating(true);
    try {
      const res = await authFetch(`/v1/vault/${encodeURIComponent(rotateTarget.id)}/rotate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: rotateValue }),
      });
      if (!res.ok) throw new Error("Failed");
      setRotateValue("");
      setRotateTarget(null);
      await loadSecrets();
      await onUpdated();
      toast.success(t.actions.rotate);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRotating(false);
    }
  };

  const handleDelete = async (item: SecretVaultRecord) => {
    try {
      const res = await authFetch(`/v1/vault/${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await loadSecrets();
      await onUpdated();
      toast.success(t.actions.delete);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const deviceNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) map.set(d.id, d.name);
    return map;
  }, [devices]);

  return (
    <section className="space-y-5">
      {/* Write-Only Security Guarantee Banner */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <Lock className="size-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            {t.vault.writeOnlyBanner}
          </p>
        </div>
        <Button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="min-h-[40px] whitespace-nowrap shrink-0"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{t.vault.addSecret}</span>
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.vault.searchPlaceholder}
            aria-label={t.vault.searchPlaceholder}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div role="group" aria-label={t.filters.vaultScopeFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
          {(["all", ...SCOPE_OPTIONS] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setScopeFilter(sc)}
              aria-pressed={scopeFilter === sc}
              className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                scopeFilter === sc
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {sc === "all" ? t.filters.all : t.vault.scopes[sc]}
            </button>
          ))}
        </div>
      </div>

      <p className="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
        {filtered.length} / {secrets.length} {t.filters.matchingResults}
      </p>

      {/* Secrets List */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-28 rounded-xl border bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
          <KeyRound className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t.vault.empty}</p>
          <Button type="button" onClick={() => setCreateOpen(true)} className="min-h-[42px]">
            <Plus className="size-4" aria-hidden="true" />
            <span>{t.vault.addSecret}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((secret) => (
            <Card key={secret.id} className="gap-3 py-4 shadow-none">
              <CardHeader className="px-5 pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <CardTitle dir="ltr" className="text-sm font-semibold font-mono truncate">
                      {secret.name}
                    </CardTitle>
                    <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                      <span>{t.vault.scopes[secret.scope]}</span>
                      {secret.deviceId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{deviceNameById.get(secret.deviceId) ?? secret.deviceId}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono tabular-nums">
                        v{secret.version}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRotateTarget(secret);
                        setRotateValue("");
                      }}
                      className="min-h-[36px] whitespace-nowrap"
                    >
                      <RotateCw className="size-3.5" aria-hidden="true" />
                      <span>{t.actions.rotate}</span>
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`${t.actions.delete} ${secret.name}`}
                      onClick={() => void handleDelete(secret)}
                      className="size-9 text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="px-5 space-y-2">
                {secret.description && (
                  <p className="text-xs text-muted-foreground">{secret.description}</p>
                )}
                <div className="flex items-center justify-between gap-3 border-t pt-2.5 text-xs">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                    <span>{t.vault.fingerprintLabel}:</span>
                    <code dir="ltr" className="font-mono font-medium text-foreground tabular-nums">
                      {secret.maskedHint}
                    </code>
                  </div>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {new Date(secret.updatedAt).toLocaleDateString(locale === "ar" ? "ar-SA" : "en-US")}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create Secret Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.vault.addSecret}</DialogTitle>
            <DialogDescription>{t.vault.writeOnlyBanner}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="vault-secret-name" className="text-xs font-medium">
                {t.vault.nameLabel}
              </Label>
              <Input
                id="vault-secret-name"
                dir="ltr"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t.vault.namePlaceholder}
                className="min-h-[42px] font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="vault-secret-scope" className="text-xs font-medium">
                  {t.vault.scopeLabel}
                </Label>
                <Select value={newScope} onValueChange={(v) => setNewScope(v as SecretScope)}>
                  <SelectTrigger id="vault-secret-scope" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCOPE_OPTIONS.map((sc) => (
                      <SelectItem key={sc} value={sc}>
                        {t.vault.scopes[sc]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {newScope === "device" && (
                <div className="space-y-1.5">
                  <Label htmlFor="vault-secret-device" className="text-xs font-medium">
                    {t.vault.deviceLabel}
                  </Label>
                  <Select value={newDeviceId} onValueChange={setNewDeviceId}>
                    <SelectTrigger id="vault-secret-device" className="min-h-[42px] w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {devices.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vault-secret-value" className="text-xs font-medium">
                {t.vault.valueLabel}
              </Label>
              <Input
                id="vault-secret-value"
                type="password"
                dir="ltr"
                required
                autoComplete="new-password"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                placeholder={t.vault.valuePlaceholder}
                className="min-h-[42px] font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vault-secret-desc" className="text-xs font-medium">
                {t.vault.descriptionLabel}
              </Label>
              <Input
                id="vault-secret-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="min-h-[42px] text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="min-h-[42px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={submitting} className="min-h-[42px]">
                {t.actions.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rotate Secret Dialog */}
      <Dialog open={Boolean(rotateTarget)} onOpenChange={(open) => !open && setRotateTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.vault.rotateTitle}</DialogTitle>
            <DialogDescription>
              {rotateTarget ? `${rotateTarget.name} · v${rotateTarget.version}` : t.vault.rotateDesc}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleRotate(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="vault-rotate-value" className="text-xs font-medium">
                {t.vault.valueLabel}
              </Label>
              <Input
                id="vault-rotate-value"
                type="password"
                dir="ltr"
                required
                autoComplete="new-password"
                value={rotateValue}
                onChange={(e) => setRotateValue(e.target.value)}
                placeholder={t.vault.valuePlaceholder}
                className="min-h-[42px] font-mono text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRotateTarget(null)} className="min-h-[42px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={rotating} className="min-h-[42px]">
                {t.actions.rotate}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
