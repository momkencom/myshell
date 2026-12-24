"use client";

import * as React from "react";
import type {
  DeviceRecord,
  SecretRequestRecord,
  SecretScope,
  SecretVaultRecord,
  SecretVaultVersionRecord,
} from "@myshell/contracts";
import {
  Clock,
  Copy,
  History,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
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
import { authFetch, useLocale } from "@/components/providers";

interface VaultSectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

const SCOPE_OPTIONS: SecretScope[] = ["workspace", "device", "service"];

function normalizePreviewPath(rawPath: string, name: string): string {
  const cleaned = rawPath.trim() || `/${name.trim().toLowerCase().replace(/[^a-z0-9._/-]+/g, "-") || "secret"}`;
  const withSlash = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
  return withSlash.replace(/\/+/g, "/").replace(/\/+$/, "") || "/";
}

export function VaultSection({ devices, onUpdated }: VaultSectionProps) {
  const { t, locale } = useLocale();
  const ar = locale === "ar";
  const searchParams = useSearchParams();
  const requestedIdParam = searchParams.get("request");

  const [secrets, setSecrets] = React.useState<SecretVaultRecord[]>([]);
  const [requests, setRequests] = React.useState<SecretRequestRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [scopeFilter, setScopeFilter] = React.useState<"all" | SecretScope>("all");
  const [prefixFilter, setPrefixFilter] = React.useState<string>("all");

  // Create dialog
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newPath, setNewPath] = React.useState("/prod/");
  const [newDesc, setNewDesc] = React.useState("");
  const [newScope, setNewScope] = React.useState<SecretScope>("workspace");
  const [newDeviceId, setNewDeviceId] = React.useState(devices[0]?.id ?? "");
  const [newAllowedDeviceIds, setNewAllowedDeviceIds] = React.useState<string[]>([]);
  const [newIsOneTime, setNewIsOneTime] = React.useState(false);
  const [newValue, setNewValue] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  // Rotate dialog
  const [rotateTarget, setRotateTarget] = React.useState<SecretVaultRecord | null>(null);
  const [rotateValue, setRotateValue] = React.useState("");
  const [rotating, setRotating] = React.useState(false);

  // Version history / rollback dialog
  const [historyTarget, setHistoryTarget] = React.useState<SecretVaultRecord | null>(null);
  const [versions, setVersions] = React.useState<SecretVaultVersionRecord[]>([]);
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [rollingBackVer, setRollingBackVer] = React.useState<number | null>(null);

  // Secret request fulfillment dialog
  const [fulfillTarget, setFulfillTarget] = React.useState<SecretRequestRecord | null>(null);
  const [fulfillValue, setFulfillValue] = React.useState("");
  const [fulfilling, setFulfilling] = React.useState(false);
  const handledQueryRef = React.useRef<string | null>(null);

  const loadVaultData = React.useCallback(async () => {
    try {
      const [secRes, reqRes] = await Promise.all([
        authFetch("/v1/vault", { cache: "no-store" }),
        authFetch("/v1/vault/requests", { cache: "no-store" }),
      ]);
      if (!secRes.ok) throw new Error("Failed");
      const secData = (await secRes.json()) as { secrets?: SecretVaultRecord[] };
      setSecrets(Array.isArray(secData.secrets) ? secData.secrets : []);
      if (reqRes.ok) {
        const reqData = (await reqRes.json()) as { requests?: SecretRequestRecord[] };
        setRequests(Array.isArray(reqData.requests) ? reqData.requests : []);
      }
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [t.empty.error]);

  React.useEffect(() => {
    void loadVaultData();
  }, [loadVaultData]);

  // Auto-open fulfillment dialog for ?request=<id>
  React.useEffect(() => {
    if (!requestedIdParam || handledQueryRef.current === requestedIdParam || loading) return;
    const match = requests.find((r) => r.id === requestedIdParam && r.status === "pending");
    if (match) {
      handledQueryRef.current = requestedIdParam;
      setFulfillTarget(match);
      setFulfillValue("");
    }
  }, [requestedIdParam, requests, loading]);

  const pendingRequests = React.useMemo(
    () => requests.filter((r) => r.status === "pending"),
    [requests],
  );

  const envPrefixes = React.useMemo(() => {
    const set = new Set<string>();
    for (const s of secrets) {
      if (s.environmentPrefix) set.add(s.environmentPrefix);
    }
    return Array.from(set).sort();
  }, [secrets]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return secrets.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (prefixFilter !== "all" && item.environmentPrefix !== prefixFilter) return false;
      if (q) {
        const hay = `${item.name} ${item.path ?? ""} ${item.environmentPrefix ?? ""} ${item.description} ${item.scope}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [secrets, search, scopeFilter, prefixFilter]);

  const toggleAllowedDevice = (id: string) => {
    setNewAllowedDeviceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCopyRef = async (secretPath: string) => {
    try {
      await navigator.clipboard.writeText(`vault:${secretPath}`);
      toast.success(ar ? `تم نسخ المرجع vault:${secretPath}` : `Copied vault:${secretPath}`);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Could not copy reference");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newValue.trim()) return;
    setSubmitting(true);
    try {
      const normalizedPath = normalizePreviewPath(newPath, newName);
      const payload: Record<string, unknown> = {
        name: newName.trim(),
        path: normalizedPath,
        description: newDesc.trim(),
        scope: newScope,
        value: newValue,
        isOneTime: newIsOneTime,
        allowedDeviceIds: newAllowedDeviceIds,
      };
      if (newScope === "device" && newDeviceId) {
        payload.deviceId = newDeviceId;
      }
      const res = await authFetch("/v1/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || "Failed");
      }
      setNewName("");
      setNewPath("/prod/");
      setNewDesc("");
      setNewValue("");
      setNewAllowedDeviceIds([]);
      setNewIsOneTime(false);
      setCreateOpen(false);
      await loadVaultData();
      await onUpdated();
      toast.success(t.actions.create);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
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
      await loadVaultData();
      await onUpdated();
      toast.success(t.actions.rotate);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRotating(false);
    }
  };

  const handleOpenHistory = async (secret: SecretVaultRecord) => {
    setHistoryTarget(secret);
    setVersions([]);
    setHistoryLoading(true);
    try {
      const res = await authFetch(`/v1/vault/${encodeURIComponent(secret.id)}/versions`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { versions?: SecretVaultVersionRecord[] };
      setVersions(Array.isArray(data.versions) ? data.versions : []);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleRollback = async (version: number) => {
    if (!historyTarget) return;
    setRollingBackVer(version);
    try {
      const res = await authFetch(`/v1/vault/${encodeURIComponent(historyTarget.id)}/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success(ar ? `تم الرجوع إلى الإصدار v${version}` : `Rolled back to v${version}`);
      setHistoryTarget(null);
      await loadVaultData();
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRollingBackVer(null);
    }
  };

  const handleDelete = async (item: SecretVaultRecord) => {
    try {
      const res = await authFetch(`/v1/vault/${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await loadVaultData();
      await onUpdated();
      toast.success(t.actions.delete);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const handleFulfillRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fulfillTarget || !fulfillValue.trim()) return;
    setFulfilling(true);
    try {
      const res = await authFetch(`/v1/vault/requests/${encodeURIComponent(fulfillTarget.id)}/fulfill`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: fulfillValue }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || "Failed");
      }
      setFulfillValue("");
      setFulfillTarget(null);
      await loadVaultData();
      await onUpdated();
      toast.success(ar ? "تم حفظ السر بأمان دون مروره في المحادثة." : "Secret stored securely outside AI chat.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
    } finally {
      setFulfilling(false);
    }
  };

  const handleCancelRequest = async (id: string) => {
    try {
      const res = await authFetch(`/v1/vault/requests/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await loadVaultData();
      await onUpdated();
      toast.success(ar ? "تم إلغاء الطلب" : "Request cancelled");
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
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm text-foreground font-medium">
              {ar
                ? "خزنة مقسمة بالمسارات مع حقن بالاسم (vault:/path)"
                : "Path-scoped vault with secret-by-name injection (vault:/path)"}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t.vault.writeOnlyBanner}
            </p>
          </div>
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

      {/* Pending Secret-Entry Requests from MCP */}
      {pendingRequests.length > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5 gap-3 py-4 shadow-none">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <KeyRound className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>
                {ar
                  ? `طلبات إدخال أسرار معلّقة (${pendingRequests.length})`
                  : `Pending secret-entry requests (${pendingRequests.length})`}
              </span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "أدخل القيمة هنا مباشرةً لتُشفَّر ولا تمر أبداً في محادثة الذكاء الاصطناعي."
                : "Enter the secret here directly so it is encrypted and never enters AI chat history."}
            </p>
          </CardHeader>
          <CardContent className="px-0">
            <div className="divide-y border-t">
              {pendingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <code dir="ltr" className="font-mono font-semibold text-foreground">
                        {req.path}
                      </code>
                      <span className="text-muted-foreground">·</span>
                      <span className="font-medium">{req.name}</span>
                      {req.isOneTime && (
                        <span className="text-amber-700 dark:text-amber-400 font-medium">
                          · {ar ? "لمرة واحدة (24 ساعة)" : "One-time (24h)"}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {req.description || (ar ? "مطلوب بواسطة عميل MCP" : "Requested by MCP client")} · {req.requestedBy}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setFulfillTarget(req);
                        setFulfillValue("");
                      }}
                      className="min-h-[36px] whitespace-nowrap"
                    >
                      <Lock className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "إدخال السر" : "Enter secret"}</span>
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={ar ? "إلغاء الطلب" : "Cancel request"}
                      onClick={() => void handleCancelRequest(req.id)}
                      className="size-8 text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث بالاسم أو المسار /prod/..." : "Search by name or path /prod/..."}
            aria-label={t.vault.searchPlaceholder}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {envPrefixes.length > 0 && (
            <div
              role="group"
              aria-label={ar ? "تصفية حسب المسار البيئي" : "Filter by environment prefix"}
              className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1"
            >
              <button
                type="button"
                onClick={() => setPrefixFilter("all")}
                aria-pressed={prefixFilter === "all"}
                className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  prefixFilter === "all"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? "كل البيئات" : "All envs"}
              </button>
              {envPrefixes.map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setPrefixFilter(pref)}
                  aria-pressed={prefixFilter === pref}
                  dir="ltr"
                  className={`min-h-[36px] px-2.5 py-1 rounded-md font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    prefixFilter === pref
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {pref}
                </button>
              ))}
            </div>
          )}

          <div
            role="group"
            aria-label={t.filters.vaultScopeFilterLabel}
            className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1"
          >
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
      </div>

      <p className="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
        {filtered.length} / {secrets.length} {t.filters.matchingResults}
      </p>

      {/* Secrets List */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-32 rounded-xl border bg-muted/40 animate-pulse" />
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
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filtered.map((secret) => {
            const secretPath = secret.path || `/${secret.name}`;
            const consumed = Boolean(secret.consumedAt);
            const allowCount = secret.allowedDeviceIds?.length ?? 0;
            return (
              <Card key={secret.id} className="gap-3 py-4 shadow-none min-w-0">
                <CardHeader className="px-5 pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2.5 min-w-0">
                    <div className="min-w-0 flex-1 basis-[180px] space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CardTitle dir="ltr" className="text-sm font-semibold font-mono truncate">
                          {secret.name}
                        </CardTitle>
                        {secret.isOneTime && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            <Clock className="size-3" aria-hidden="true" />
                            <span>
                              {consumed
                                ? ar ? "مُستهلك" : "Consumed"
                                : ar ? "لمرة واحدة" : "One-time"}
                            </span>
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyRef(secretPath)}
                        title={ar ? "انقر لنسخ مرجع الحقن" : "Click to copy vault reference"}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-primary hover:underline max-w-full"
                      >
                        <Copy className="size-3 shrink-0" aria-hidden="true" />
                        <span dir="ltr" className="truncate">vault:{secretPath}</span>
                      </button>
                      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                        <span>{t.vault.scopes[secret.scope]}</span>
                        {secret.deviceId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{deviceNameById.get(secret.deviceId) ?? secret.deviceId}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {allowCount > 0
                            ? ar ? `${allowCount} جهاز مسموح` : `${allowCount} allowed`
                            : ar ? "كل الأجهزة المصرّحة" : "All authorized devices"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span dir="ltr" className="font-mono tabular-nums">v{secret.version}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={ar ? `سجل الإصدارات لـ ${secret.name}` : `Version history for ${secret.name}`}
                        onClick={() => void handleOpenHistory(secret)}
                        className="size-8"
                      >
                        <History className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setRotateTarget(secret);
                          setRotateValue("");
                        }}
                        className="min-h-[34px] px-2.5 text-xs whitespace-nowrap"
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
                        className="size-8 text-destructive hover:text-destructive"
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
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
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
            );
          })}
        </div>
      )}

      {/* Create Secret Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t.vault.addSecret}</DialogTitle>
            <DialogDescription>{t.vault.writeOnlyBanner}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  placeholder="PROD_DB_PASS"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vault-secret-path" className="text-xs font-medium">
                  {ar ? "المسار الهرمي" : "Hierarchical path"}
                </Label>
                <Input
                  id="vault-secret-path"
                  dir="ltr"
                  value={newPath}
                  onChange={(e) => setNewPath(e.target.value)}
                  placeholder="/prod/db-pass"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {ar ? "مرجع الحقن:" : "Injection ref:"}{" "}
              <code dir="ltr" className="font-mono text-foreground">
                vault:{normalizePreviewPath(newPath, newName)}
              </code>
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="vault-secret-scope" className="text-xs font-medium">
                  {t.vault.scopeLabel}
                </Label>
                <Select value={newScope} onValueChange={(v) => setNewScope(v as SecretScope)}>
                  <SelectTrigger id="vault-secret-scope" className="min-h-[40px] w-full">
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
                    <SelectTrigger id="vault-secret-device" className="min-h-[40px] w-full">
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
                className="min-h-[40px] font-mono placeholder:font-sans text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="vault-one-time" className="text-xs font-medium cursor-pointer">
                  {ar ? "سر مؤقت لمرة واحدة (24 ساعة)" : "One-time ephemeral secret (24h TTL)"}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {ar ? "يُستهلك تلقائياً بعد أول حقن." : "Automatically marked consumed after first injection."}
                </p>
              </div>
              <Switch
                id="vault-one-time"
                checked={newIsOneTime}
                onCheckedChange={setNewIsOneTime}
              />
            </div>

            {devices.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {ar ? "الأجهزة المسموح لها بالحقن (اتركها فارغة للكل)" : "Allowed devices allowlist (empty = all)"}
                </Label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto rounded-lg border p-2">
                  {devices.map((d) => {
                    const checked = newAllowedDeviceIds.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => toggleAllowedDevice(d.id)}
                        className={`min-h-[32px] px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
                          checked
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-background text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="vault-secret-desc" className="text-xs font-medium">
                {t.vault.descriptionLabel}
              </Label>
              <Input
                id="vault-secret-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="min-h-[40px] text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} className="min-h-[40px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={submitting} className="min-h-[40px]">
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
              {rotateTarget ? `${rotateTarget.name} (${rotateTarget.path}) · v${rotateTarget.version}` : t.vault.rotateDesc}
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
                className="min-h-[42px] font-mono placeholder:font-sans text-xs"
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

      {/* Version History & Rollback Dialog */}
      <Dialog open={Boolean(historyTarget)} onOpenChange={(open) => !open && setHistoryTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{ar ? "سجل الإصدارات والرجوع" : "Version history & rollback"}</DialogTitle>
            <DialogDescription>
              {historyTarget
                ? `${historyTarget.name} (${historyTarget.path}) — ${ar ? "لا تُعرض القيم السرية أبداً" : "Secret values are never displayed"}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {historyLoading ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {ar ? "جارٍ تحميل السجل..." : "Loading history..."}
              </p>
            ) : versions.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {ar ? "لا توجد إصدارات سابقة مسجلة." : "No previous versions recorded."}
              </p>
            ) : (
              versions.map((ver) => {
                const isCurrent = historyTarget?.version === ver.version;
                return (
                  <div
                    key={ver.id}
                    className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span dir="ltr" className="font-mono font-semibold tabular-nums">
                          v{ver.version}
                        </span>
                        <code dir="ltr" className="font-mono text-muted-foreground">
                          {ver.maskedHint}
                        </code>
                        {isCurrent && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            ({ar ? "الحالي" : "Current"})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {ver.createdBy} · {new Date(ver.createdAt).toLocaleString(locale === "ar" ? "ar" : "en", { dateStyle: "short", timeStyle: "short" })}
                        {ver.note ? ` · ${ver.note}` : ""}
                      </div>
                    </div>
                    {!isCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={rollingBackVer === ver.version}
                        onClick={() => void handleRollback(ver.version)}
                        className="min-h-[34px] text-xs whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        <span>{ar ? "استرجاع" : "Rollback"}</span>
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setHistoryTarget(null)} className="min-h-[40px]">
              {ar ? "إغلاق" : "Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Secret-Entry Fulfillment Dialog (?request=<id>) */}
      <Dialog open={Boolean(fulfillTarget)} onOpenChange={(open) => !open && setFulfillTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ar ? "إدخال سر مطلوب بأمان" : "Secure secret entry"}</DialogTitle>
            <DialogDescription>
              {fulfillTarget ? (
                ar ? (
                  <>
                    سيتم تشفير القيمة وحفظها في المسار{" "}
                    <bdi dir="ltr" className="font-mono font-medium text-foreground">
                      {fulfillTarget.path}
                    </bdi>{" "}
                    دون أن تظهر للمحادثة.
                  </>
                ) : (
                  <>
                    Value will be encrypted and saved to{" "}
                    <bdi dir="ltr" className="font-mono font-medium text-foreground">
                      {fulfillTarget.path}
                    </bdi>{" "}
                    without entering AI chat.
                  </>
                )
              ) : (
                ""
              )}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleFulfillRequest(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="vault-fulfill-value" className="text-xs font-medium">
                {t.vault.valueLabel}
              </Label>
              <Input
                id="vault-fulfill-value"
                type="password"
                dir="ltr"
                required
                autoComplete="new-password"
                value={fulfillValue}
                onChange={(e) => setFulfillValue(e.target.value)}
                placeholder={t.vault.valuePlaceholder}
                className="min-h-[42px] font-mono placeholder:font-sans text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFulfillTarget(null)} className="min-h-[40px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={fulfilling} className="min-h-[40px]">
                <Lock className="size-3.5" aria-hidden="true" />
                <span>{ar ? "حفظ مشفّر" : "Save encrypted"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
