"use client";

import * as React from "react";
import Link from "next/link";
import type {
  DeviceSetupKeyRecord,
  PairingSessionRecord,
  Platform,
} from "@myshell/contracts";
import {
  Check,
  Copy,
  Fingerprint,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  QrCode,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { authFetch, useLocale } from "@/components/providers";

interface PairingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => Promise<void>;
}

function CopyableCommand({
  command,
  copiedLabel,
  copyLabel,
  onCopyError,
}: {
  command: string;
  copiedLabel: string;
  copyLabel: string;
  onCopyError: string;
}) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      toast.success(copiedLabel);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(onCopyError);
    }
  };

  return (
    <div className="flex items-start gap-2 min-w-0">
      <code
        dir="ltr"
        className="block min-w-0 flex-1 break-all rounded-md border bg-muted/50 px-3 py-2.5 text-[11px] font-mono leading-relaxed select-all"
      >
        {command}
      </code>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void handleCopy()}
        className="shrink-0 min-h-[38px]"
        aria-label={copyLabel}
      >
        {copied ? (
          <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">{copied ? copiedLabel : copyLabel}</span>
      </Button>
    </div>
  );
}

export function PairingDialog({ open, onOpenChange, onUpdated }: PairingDialogProps) {
  const { t, locale } = useLocale();
  const ar = locale === "ar";
  const [tab, setTab] = React.useState("web");
  const [includeService, setIncludeService] = React.useState(true);
  const [includeQr, setIncludeQr] = React.useState(true);

  // Pairing code state
  const [label, setLabel] = React.useState("");
  const [platform, setPlatform] = React.useState<Platform>("linux");
  const [creating, setCreating] = React.useState(false);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [session, setSession] = React.useState<PairingSessionRecord | null>(null);
  const operationGeneration = React.useRef(0);

  // Setup keys state
  const [setupKeys, setSetupKeys] = React.useState<DeviceSetupKeyRecord[]>([]);
  const [loadingKeys, setLoadingKeys] = React.useState(false);
  const [keyLabel, setKeyLabel] = React.useState("");
  const [keyPlatform, setKeyPlatform] = React.useState<Platform>("linux");
  const [keyMaxUses, setKeyMaxUses] = React.useState("5");
  const [keyExpiryHours, setKeyExpiryHours] = React.useState("24");
  const [creatingKey, setCreatingKey] = React.useState(false);
  const [revokingKeyId, setRevokingKeyId] = React.useState<string | null>(null);
  const [newRawSetupKey, setNewRawSetupKey] = React.useState<string | null>(null);

  const loadSetupKeys = React.useCallback(async () => {
    setLoadingKeys(true);
    try {
      const res = await authFetch("/v1/devices/setup-keys", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { setupKeys?: DeviceSetupKeyRecord[] };
      setSetupKeys(Array.isArray(data.setupKeys) ? data.setupKeys : []);
    } catch {
      // ignore transient errors in dialog
    } finally {
      setLoadingKeys(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) {
      operationGeneration.current += 1;
      setSession(null);
      setCopiedCode(false);
      setLabel("");
      setCreating(false);
      setNewRawSetupKey(null);
      setKeyLabel("");
    }
  }, [open]);

  React.useEffect(() => {
    if (open && tab === "setup-key") {
      void loadSetupKeys();
    }
  }, [open, tab, loadSetupKeys]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const generation = ++operationGeneration.current;
    setCreating(true);
    try {
      const res = await authFetch("/v1/pairing-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim() || "edge-device-node",
          targetPlatform: platform,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { pairingSession: PairingSessionRecord };
      if (generation !== operationGeneration.current) return;
      setSession(data.pairingSession);
      await onUpdated();
    } catch {
      if (generation === operationGeneration.current) toast.error(t.empty.error);
    } finally {
      if (generation === operationGeneration.current) setCreating(false);
    }
  };

  const handleCopyCode = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopiedCode(true);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const handleCreateSetupKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingKey(true);
    setNewRawSetupKey(null);
    try {
      const maxUses = Math.max(1, Math.min(100, Number.parseInt(keyMaxUses, 10) || 1));
      const expiresInHours = Math.max(1, Math.min(720, Number.parseInt(keyExpiryHours, 10) || 24));
      const res = await authFetch("/v1/devices/setup-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: keyLabel.trim() || (ar ? "مفتاح خادم Linux" : "Linux server setup key"),
          targetPlatform: keyPlatform,
          maxUses,
          expiresInHours,
        }),
      });
      const payload = (await res.json()) as {
        setupKey?: DeviceSetupKeyRecord;
        plaintextKey?: string;
        error?: string;
      };
      if (!res.ok || !payload.plaintextKey) {
        throw new Error(payload.error || "create-setup-key-failed");
      }
      setNewRawSetupKey(payload.plaintextKey);
      setKeyLabel("");
      await loadSetupKeys();
      toast.success(ar ? "تم إنشاء مفتاح الإعداد." : "Setup key created.");
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeSetupKey = async (id: string) => {
    setRevokingKeyId(id);
    try {
      const res = await authFetch(`/v1/devices/setup-keys/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("revoke-failed");
      await loadSetupKeys();
      toast.success(ar ? "تم إبطال مفتاح الإعداد." : "Setup key revoked.");
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRevokingKeyId(null);
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "https://shell.momken.com";
  const installerBase = `curl -fsSL ${origin}/install/remote-linux.sh | sh`;
  const webFlags = [
    "--verify-device",
    ...(includeQr ? ["--qr"] : []),
    ...(includeService ? ["--service"] : []),
  ].join(" ");
  const webInstallCommand = `${installerBase} -s -- ${webFlags}`;
  const pairingGoCommand = session
    ? `${installerBase} -s -- --code ${session.code}${includeService ? " --service" : ""}`
    : "";
  const legacyNodeCommand =
    session?.targetPlatform === "windows"
      ? `node "$env:USERPROFILE\\.myshell\\agent.mjs" --server ${origin} --code ${session.code}`
      : `node ~/.myshell/agent.mjs --server ${origin} --code ${session?.code ?? ""}`;
  const setupKeyCommand = newRawSetupKey
    ? `${installerBase} -s -- --setup-key ${newRawSetupKey}${includeService ? " --service" : ""}`
    : `${installerBase} -s -- --setup-key msh_setup_...${includeService ? " --service" : ""}`;
  const tokenCommand = `${installerBase} -s -- --token msh_dev_...${includeService ? " --service" : ""}`;
  const keyChallengeCommand = `myshell-agent key-verify --server ${origin} --device <device-id>`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <DialogHeader className="min-w-0 text-start pe-8">
          <DialogTitle className="flex items-center gap-2 min-w-0">
            <KeyRound className="size-5 text-primary shrink-0" aria-hidden="true" />
            <span className="truncate">
              {ar ? "ربط جهاز جديد (وكيل Go)" : "Connect device (Go agent)"}
            </span>
          </DialogTitle>
          <DialogDescription className="text-start">
            {ar
              ? "ثبّت وكيل Go بأمر واحد ثم اختر طريقة التحقق المناسبة لخادمك."
              : "Install the Go connector agent with one command, then verify the host using any supported method."}
          </DialogDescription>
        </DialogHeader>

        {/* Hosted One-Line Installer */}
        <div className="min-w-0 space-y-2 rounded-lg border bg-muted/20 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
              <Terminal className="size-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>{ar ? "أمر التثبيت السريع (Linux / macOS)" : "One-line installer (Linux / macOS)"}</span>
            </span>
            <span className="text-[11px] text-muted-foreground font-mono">
              SHA-256 · go build fallback
            </span>
          </div>
          <CopyableCommand
            command={installerBase}
            copiedLabel={t.actions.copied}
            copyLabel={t.actions.copyCommand}
            onCopyError={t.empty.error}
          />
          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeQr}
                onChange={(e) => setIncludeQr(e.target.checked)}
                className="rounded border-border"
              />
              <span>{ar ? "عرض رمز QR في الطرفية (--qr)" : "Terminal QR code (--qr)"}</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeService}
                onChange={(e) => setIncludeService(e.target.checked)}
                className="rounded border-border"
              />
              <span>{ar ? "تثبيت كخدمة خلفية (--service)" : "Install background service (--service)"}</span>
            </label>
          </div>
        </div>

        {/* All 5 Verification Methods */}
        <Tabs value={tab} onValueChange={setTab} className="min-w-0 space-y-4">
          <TabsList className="grid w-full grid-cols-3 sm:grid-cols-5 h-auto gap-1 p-1">
            <TabsTrigger value="web" className="text-xs py-1.5 gap-1">
              <QrCode className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{ar ? "ويب / QR" : "Web & QR"}</span>
            </TabsTrigger>
            <TabsTrigger value="code" className="text-xs py-1.5 gap-1">
              <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{ar ? "رمز إقران" : "Code"}</span>
            </TabsTrigger>
            <TabsTrigger value="setup-key" className="text-xs py-1.5 gap-1">
              <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{ar ? "مفاتيح إعداد" : "Setup key"}</span>
            </TabsTrigger>
            <TabsTrigger value="token" className="text-xs py-1.5 gap-1">
              <Terminal className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{ar ? "رمز مباشر" : "Token"}</span>
            </TabsTrigger>
            <TabsTrigger value="key" className="text-xs py-1.5 gap-1">
              <Fingerprint className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Ed25519</span>
            </TabsTrigger>
          </TabsList>

          {/* Method 1 & 5: Web Verification URL + Terminal QR */}
          <TabsContent value="web" className="space-y-3 mt-0">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Globe className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>
                  {ar
                    ? "تحقق تفاعلي عبر المتصفح ورمز QR"
                    : "Interactive web URL & terminal QR verification"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {ar
                  ? "يعرض الوكيل رمز MSH-XXXX-XXXX ورمز QR قابل للمسح، ثم ينتظر موافقتك عبر صفحة التحقق."
                  : "The agent prints a short code, clickable URL, and terminal QR code, then polls securely until you approve it in the browser."}
              </p>
            </div>
            <CopyableCommand
              command={webInstallCommand}
              copiedLabel={t.actions.copied}
              copyLabel={t.actions.copyCommand}
              onCopyError={t.empty.error}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2.5 text-xs">
              <span className="text-muted-foreground">
                {ar ? "هل لديك رمز يظهر في الطرفية الآن؟" : "Already have a verification code in your terminal?"}
              </span>
              <Button asChild size="sm" variant="outline" onClick={() => onOpenChange(false)}>
                <Link href="/verify-device">
                  {ar ? "فتح صفحة التحقق" : "Open /verify-device"}
                </Link>
              </Button>
            </div>
          </TabsContent>

          {/* Method 2: One-Time Pairing Code */}
          <TabsContent value="code" className="space-y-4 mt-0">
            {!session ? (
              <form onSubmit={handleGenerate} className="min-w-0 space-y-3.5">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="pair-label" className="text-xs font-medium">
                    {t.pairingDialog.labelField}
                  </Label>
                  <Input
                    id="pair-label"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={t.pairingDialog.labelPlaceholder}
                    className="min-h-[42px]"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="pair-platform" className="text-xs font-medium">
                    {t.pairingDialog.platformField}
                  </Label>
                  <Select value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
                    <SelectTrigger id="pair-platform" className="min-h-[42px] w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="linux">{t.filters.linux}</SelectItem>
                      <SelectItem value="darwin">{t.filters.darwin}</SelectItem>
                      <SelectItem value="windows">{t.filters.windows}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" disabled={creating} className="w-full min-h-[42px]">
                  <KeyRound className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{t.actions.generateCode}</span>
                </Button>
              </form>
            ) : (
              <div className="min-w-0 space-y-3.5">
                <div className="min-w-0 rounded-lg border bg-muted/30 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-muted-foreground">
                      {t.pairingDialog.generatedCodeLabel}
                    </span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {t.kpis.shortLived}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <code
                      dir="ltr"
                      className="font-mono text-base sm:text-2xl font-bold tracking-wide text-foreground tabular-nums break-all"
                    >
                      {session.code}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleCopyCode()}
                      className="min-h-[38px] whitespace-nowrap shrink-0"
                    >
                      {copiedCode ? (
                        <Check className="size-4 text-emerald-500" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                      <span>{copiedCode ? t.actions.copied : t.actions.copyCode}</span>
                    </Button>
                  </div>
                  <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{session.label}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono uppercase">{session.targetPlatform}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.pairingDialog.expiresAtLabel}:{" "}
                      {new Intl.DateTimeFormat(ar ? "ar" : "en", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(session.expiresAt))}
                    </span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground">
                    {ar ? "أمر وكيل Go:" : "Go agent command:"}
                  </span>
                  <CopyableCommand
                    command={pairingGoCommand}
                    copiedLabel={t.actions.copied}
                    copyLabel={t.actions.copyCommand}
                    onCopyError={t.empty.error}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="text-[11px] text-muted-foreground">
                    {ar ? "أو مع وكيل Node الحالي:" : "Or with existing Node agent:"}
                  </span>
                  <CopyableCommand
                    command={legacyNodeCommand}
                    copiedLabel={t.actions.copied}
                    copyLabel={t.actions.copyCommand}
                    onCopyError={t.empty.error}
                  />
                </div>
              </div>
            )}
          </TabsContent>

          {/* Method 3: Headless Setup Keys */}
          <TabsContent value="setup-key" className="space-y-4 mt-0">
            <form onSubmit={handleCreateSetupKey} className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3.5">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="setup-key-label" className="text-xs font-medium">
                  {ar ? "اسم مفتاح الإعداد" : "Setup key label"}
                </Label>
                <Input
                  id="setup-key-label"
                  value={keyLabel}
                  onChange={(e) => setKeyLabel(e.target.value)}
                  placeholder={ar ? "خوادم الإنتاج" : "Production fleet"}
                  className="min-h-[40px]"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-key-uses" className="text-xs font-medium">
                  {ar ? "الحد الأقصى للاستخدام" : "Max uses"}
                </Label>
                <Input
                  id="setup-key-uses"
                  type="number"
                  min={1}
                  max={100}
                  value={keyMaxUses}
                  onChange={(e) => setKeyMaxUses(e.target.value)}
                  className="min-h-[40px] font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-key-hours" className="text-xs font-medium">
                  {ar ? "الصلاحية (ساعات)" : "Expires (hours)"}
                </Label>
                <Input
                  id="setup-key-hours"
                  type="number"
                  min={1}
                  max={720}
                  value={keyExpiryHours}
                  onChange={(e) => setKeyExpiryHours(e.target.value)}
                  className="min-h-[40px] font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="setup-key-platform" className="text-xs font-medium">
                  {t.pairingDialog.platformField}
                </Label>
                <Select value={keyPlatform} onValueChange={(v) => setKeyPlatform(v as Platform)}>
                  <SelectTrigger id="setup-key-platform" className="min-h-[40px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="linux">{t.filters.linux}</SelectItem>
                    <SelectItem value="darwin">{t.filters.darwin}</SelectItem>
                    <SelectItem value="windows">{t.filters.windows}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button type="submit" disabled={creatingKey} className="w-full min-h-[40px]">
                  {creatingKey ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="size-4" aria-hidden="true" />
                  )}
                  <span>{ar ? "إنشاء مفتاح" : "Create setup key"}</span>
                </Button>
              </div>
            </form>

            {newRawSetupKey && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3.5 space-y-2">
                <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                  {ar
                    ? "يُعرض هذا المفتاح مرة واحدة فقط — احفظه الآن:"
                    : "Shown once only — copy your setup key command now:"}
                </p>
                <CopyableCommand
                  command={setupKeyCommand}
                  copiedLabel={t.actions.copied}
                  copyLabel={t.actions.copyCommand}
                  onCopyError={t.empty.error}
                />
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-medium text-muted-foreground">
                {ar ? "مفاتيح الإعداد الحالية" : "Active setup keys"}
              </div>
              {loadingKeys ? (
                <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>{ar ? "جارٍ التحميل..." : "Loading..."}</span>
                </div>
              ) : setupKeys.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">
                  {ar ? "لا توجد مفاتيح إعداد بعد." : "No setup keys created yet."}
                </p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {setupKeys.map((k) => (
                    <div key={k.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium text-foreground truncate">{k.label}</div>
                        <div className="text-[11px] text-muted-foreground font-mono tabular-nums flex flex-wrap items-center gap-1.5">
                          <span>{k.prefix}…</span>
                          <span aria-hidden="true">·</span>
                          <span>{k.usesCount}/{k.maxUses}</span>
                          <span aria-hidden="true">·</span>
                          <span className="uppercase">{k.targetPlatform}</span>
                          {k.status !== "active" && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-destructive">
                                {k.status === "revoked"
                                  ? ar
                                    ? "ملغى"
                                    : "Revoked"
                                  : k.status === "exhausted"
                                    ? ar
                                      ? "مُستهلك"
                                      : "Exhausted"
                                    : ar
                                      ? "منتهي"
                                      : "Expired"}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {k.status === "active" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={revokingKeyId === k.id}
                          onClick={() => void handleRevokeSetupKey(k.id)}
                          className="shrink-0 text-destructive hover:text-destructive"
                        >
                          {revokingKeyId === k.id ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{ar ? "إبطال" : "Revoke"}</span>
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          {/* Method 4: Headless Agent Token */}
          <TabsContent value="token" className="space-y-3 mt-0">
            <p className="text-xs text-muted-foreground leading-relaxed">
              {ar
                ? "استخدم هذا الأمر لتشغيل وكيل مسبق التسجيل برمز جهاز msh_dev_... بدون متصفح. يتم ربط مفتاح Ed25519 المحلي تلقائياً."
                : "Enroll or verify a headless host with an existing msh_dev_... agent token. The host's local Ed25519 identity key is bound automatically."}
            </p>
            <CopyableCommand
              command={tokenCommand}
              copiedLabel={t.actions.copied}
              copyLabel={t.actions.copyCommand}
              onCopyError={t.empty.error}
            />
          </TabsContent>

          {/* Method 5: Ed25519 Public-Key Challenge */}
          <TabsContent value="key" className="space-y-3 mt-0">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Fingerprint className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>
                  {ar ? "التحقق عبر تحدي المفتاح العام Ed25519" : "Ed25519 public-key challenge verification"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {ar
                  ? "بعد ربط مفتاح الجهاز، يمكن للوكيل إثبات ملكيته للمفتاح الخاص في أي وقت بتوقيع تحدٍ عشوائي يُستخدم مرة واحدة."
                  : "Once a device binds its local Ed25519 key (saved at 0600), run this command to prove possession via a single-use cryptographic challenge."}
              </p>
            </div>
            <CopyableCommand
              command={keyChallengeCommand}
              copiedLabel={t.actions.copied}
              copyLabel={t.actions.copyCommand}
              onCopyError={t.empty.error}
            />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
