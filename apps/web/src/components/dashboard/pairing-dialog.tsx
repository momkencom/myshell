"use client";

import * as React from "react";
import type { PairingSessionRecord, Platform } from "@myshell/contracts";
import { Check, Copy, KeyRound, Terminal } from "lucide-react";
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
  const [includeService, setIncludeService] = React.useState(true);

  const [label, setLabel] = React.useState("");
  const [platform, setPlatform] = React.useState<Platform>("linux");
  const [creating, setCreating] = React.useState(false);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [session, setSession] = React.useState<PairingSessionRecord | null>(null);
  const operationGeneration = React.useRef(0);

  React.useEffect(() => {
    if (!open) {
      operationGeneration.current += 1;
      setSession(null);
      setCopiedCode(false);
      setLabel("");
      setCreating(false);
    }
  }, [open]);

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

  const origin = typeof window !== "undefined" ? window.location.origin : "https://shell.momken.com";
  const installerBase = `curl -fsSL ${origin}/install/remote-linux.sh | sh`;
  const pairCliCommand = session ? `myshell pair --server ${origin} --code ${session.code}` : "";
  const installAndPairCommand = session
    ? `${installerBase} -s -- --code ${session.code}${includeService ? " --service" : ""}`
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-full sm:max-w-lg max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <DialogHeader className="min-w-0 text-start pe-8">
          <DialogTitle className="flex items-center gap-2 min-w-0">
            <KeyRound className="size-5 text-primary shrink-0" aria-hidden="true" />
            <span className="truncate">
              {ar ? "إقران جهاز برمز لمرة واحدة" : "Pair device with code"}
            </span>
          </DialogTitle>
          <DialogDescription className="text-start">
            {ar
              ? "أنشئ رمز إقران قصير (مثل 2HYD-3DJD3) لربط جهازك بأمان."
              : "Generate a one-time 9-character code (like 2HYD-3DJD3) to pair a device securely."}
          </DialogDescription>
        </DialogHeader>

        {!session ? (
          <form onSubmit={handleGenerate} className="min-w-0 space-y-4">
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
          <div className="min-w-0 space-y-4">
            <div className="min-w-0 rounded-lg border bg-muted/30 p-4 space-y-2.5">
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
                  className="font-mono text-2xl sm:text-3xl font-bold tracking-wider text-foreground tabular-nums select-all"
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
              <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Terminal className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                <span>
                  {ar ? "تثبيت الوكيل والإقران بأمر واحد:" : "Install & pair in one command:"}
                </span>
              </span>
              <CopyableCommand
                command={installAndPairCommand}
                copiedLabel={t.actions.copied}
                copyLabel={t.actions.copyCommand}
                onCopyError={t.empty.error}
              />
              <label className="inline-flex items-center gap-1.5 pt-1 text-xs text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeService}
                  onChange={(e) => setIncludeService(e.target.checked)}
                  className="rounded border-border"
                />
                <span>{ar ? "تثبيت كخدمة خلفية (--service)" : "Install background service (--service)"}</span>
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {ar ? "أو إذا كان myshell مثبتاً بالفعل:" : "Or if myshell is already installed:"}
              </span>
              <CopyableCommand
                command={pairCliCommand}
                copiedLabel={t.actions.copied}
                copyLabel={t.actions.copyCommand}
                onCopyError={t.empty.error}
              />
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setSession(null)}
              className="w-full min-h-[40px]"
            >
              {ar ? "إنشاء رمز جديد" : "Generate another code"}
            </Button>
          </div>
        )}

        <p className="border-t pt-3 text-[11px] text-muted-foreground leading-relaxed">
          {ar
            ? "طرق التحقق الأخرى (الويب، رمز QR، مفاتيح الإعداد، الرمز المباشر، وتحدي Ed25519) بالإضافة إلى repair و update و upgrade متاحة عبر أداة myshell في الطرفية."
            : "Other methods (--web, --qr, --setup-key, --token, key-verify) plus repair, update, and upgrade remain available via the myshell CLI."}
        </p>
      </DialogContent>
    </Dialog>
  );
}
