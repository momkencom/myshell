"use client";

import * as React from "react";
import type { PairingSessionRecord, Platform } from "@myshell/contracts";
import { Check, Copy, KeyRound, Laptop } from "lucide-react";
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
import { useLocale } from "@/components/providers";
import { authFetch } from "@/lib/firebase";

type CreatedPairingSession = PairingSessionRecord & { code: string };

interface PairingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => Promise<void>;
}

export function PairingDialog({ open, onOpenChange, onUpdated }: PairingDialogProps) {
  const { t } = useLocale();
  const [label, setLabel] = React.useState("");
  const [platform, setPlatform] = React.useState<Platform>("linux");
  const [creating, setCreating] = React.useState(false);
  const [enrolling, setEnrolling] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [copiedCli, setCopiedCli] = React.useState(false);
  const [session, setSession] = React.useState<CreatedPairingSession | null>(null);

  React.useEffect(() => {
    if (!open) {
      setSession(null);
      setCopied(false);
      setCopiedCli(false);
      setLabel("");
    }
  }, [open]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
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
      const data = (await res.json()) as { pairingSession: CreatedPairingSession };
      setSession(data.pairingSession);
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopied(true);
      toast.success(t.actions.copied);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSimulateEnroll = async () => {
    if (!session) return;
    setEnrolling(true);
    try {
      const res = await authFetch("/v1/agents/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: session.code,
          name: session.label,
          platform: session.targetPlatform,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.reasons["enrolled-read-only-default"]);
      onOpenChange(false);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.pairingDialog.title}</DialogTitle>
          <DialogDescription>{t.pairingDialog.desc}</DialogDescription>
        </DialogHeader>

        {!session ? (
          <form onSubmit={handleGenerate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pair-label" className="text-xs font-medium">
                {t.pairingDialog.labelField}
              </Label>
              <Input
                id="pair-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t.pairingDialog.labelPlaceholder}
                className="min-h-[44px]"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pair-platform" className="text-xs font-medium">
                {t.pairingDialog.platformField}
              </Label>
              <Select value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
                <SelectTrigger id="pair-platform" className="min-h-[44px] w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="linux">{t.filters.linux}</SelectItem>
                  <SelectItem value="darwin">{t.filters.darwin}</SelectItem>
                  <SelectItem value="windows">{t.filters.windows}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button type="submit" disabled={creating} className="w-full min-h-[44px]">
              <KeyRound className="size-4" aria-hidden="true" />
              <span>{t.actions.generateCode}</span>
            </Button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/40 p-4 space-y-2">
              <div className="text-xs text-muted-foreground">
                {t.pairingDialog.generatedCodeLabel}
              </div>
              <div className="flex items-center justify-between gap-3">
                <code
                  dir="ltr"
                  className="font-mono text-xl font-semibold tracking-wider tabular-nums"
                >
                  {session.code}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopy}
                  className="min-h-[40px] whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <Check className="size-4" aria-hidden="true" />
                  ) : (
                    <Copy className="size-4" aria-hidden="true" />
                  )}
                  <span>{copied ? t.actions.copied : t.actions.copyCode}</span>
                </Button>
              </div>
              <div className="text-xs text-muted-foreground">
                {session.label} · {session.targetPlatform} · {t.modes["read-only"]}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {t.pairingDialog.cliHint}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={async () => {
                    const cmd = `npx tsx apps/agent/src/cli.ts --server ${
                      typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:3000"
                    } --code ${session.code}`;
                    try {
                      await navigator.clipboard.writeText(cmd);
                      setCopiedCli(true);
                      toast.success(t.actions.copied);
                      setTimeout(() => setCopiedCli(false), 1800);
                    } catch {
                      // Clipboard fallback ignored
                    }
                  }}
                  className="min-h-[32px] whitespace-nowrap shrink-0"
                >
                  {copiedCli ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  <span>{copiedCli ? t.actions.copied : t.actions.copyCommand}</span>
                </Button>
              </div>
              <pre
                dir="ltr"
                className="overflow-x-auto rounded-md border bg-muted/50 px-3 py-2.5 text-xs font-mono"
              >
                {`npx tsx apps/agent/src/cli.ts --server ${
                  typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:3000"
                } --code ${session.code}`}
              </pre>
            </div>

            <Button
              type="button"
              variant="secondary"
              disabled={enrolling}
              onClick={handleSimulateEnroll}
              className="w-full min-h-[44px]"
            >
              <Laptop className="size-4" aria-hidden="true" />
              <span>{t.actions.enrollNow}</span>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
