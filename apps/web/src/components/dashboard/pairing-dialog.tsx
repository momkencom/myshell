"use client";

import * as React from "react";
import type { PairingSessionRecord, Platform } from "@myshell/contracts";
import { Check, Copy, KeyRound, Laptop, ShieldCheck, Terminal } from "lucide-react";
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
import { useLocale } from "@/components/providers";
import { authFetch } from "@/components/providers";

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
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [copiedCmd, setCopiedCmd] = React.useState<string | null>(null);
  const [session, setSession] = React.useState<PairingSessionRecord | null>(null);

  React.useEffect(() => {
    if (!open) {
      setSession(null);
      setCopiedCode(false);
      setCopiedCmd(null);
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
      const data = (await res.json()) as { pairingSession: PairingSessionRecord };
      setSession(data.pairingSession);
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCreating(false);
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
      // Clipboard fallback
    }
  };

  const handleCopyCommand = async (cmd: string, key: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // Clipboard fallback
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

  const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:3000";

  const getCommands = (code: string) => ({
    curl: `curl -fsSL ${origin}/install.sh | bash -s -- --code ${code}`,
    npx: `npx tsx apps/agent/src/cli.ts --server ${origin} --code ${code}`,
    ps: `irm ${origin}/install.ps1 | iex; & myshell-agent -Code ${code}`,
    docker: `docker run -d --restart=unless-stopped --name myshell-agent -e MYSHELL_SERVER=${origin} -e MYSHELL_CODE=${code} ghcr.io/myshell/agent:latest`,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" aria-hidden="true" />
            <span>{t.pairingDialog.title}</span>
          </DialogTitle>
          <DialogDescription>{t.pairingDialog.desc}</DialogDescription>
        </DialogHeader>

        {!session ? (
          <form onSubmit={handleGenerate} className="min-w-0 space-y-4 pt-1">
            <div className="min-w-0 space-y-1.5">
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

            <div className="min-w-0 space-y-1.5">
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
              <KeyRound className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{t.actions.generateCode}</span>
            </Button>
          </form>
        ) : (
          <div className="min-w-0 space-y-4 pt-1">
            {/* Active Pairing Code Badge */}
            <div className="min-w-0 rounded-lg border bg-muted/40 p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {t.pairingDialog.generatedCodeLabel}
                </span>
                <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded">
                  10 min expiry
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code
                  dir="ltr"
                  className="font-mono text-lg sm:text-2xl font-bold tracking-wide text-foreground tabular-nums break-all"
                >
                  {session.code}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyCode}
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
              <div className="text-xs text-muted-foreground break-words flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-foreground">{session.label}</span>
                <span>·</span>
                <span className="uppercase text-[11px] px-1.5 py-0.5 bg-muted rounded border">{session.targetPlatform}</span>
                <span>·</span>
                <span>{t.modes["read-only"]}</span>
              </div>
            </div>

            {/* Multi-Platform Setup Commands */}
            <div className="min-w-0 space-y-2">
              <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Terminal className="size-3.5 text-primary" aria-hidden="true" />
                <span>{t.pairingDialog.cliHint}</span>
              </div>

              {(() => {
                const cmds = getCommands(session.code);
                return (
                  <Tabs defaultValue={session.targetPlatform === "windows" ? "ps" : "curl"} className="w-full">
                    <TabsList className="grid grid-cols-3 sm:grid-cols-4 w-full h-auto p-1 gap-1">
                      <TabsTrigger value="curl" className="text-[11px] sm:text-xs py-1.5 px-2">
                        cURL (Unix)
                      </TabsTrigger>
                      <TabsTrigger value="npx" className="text-[11px] sm:text-xs py-1.5 px-2">
                        Node / npx
                      </TabsTrigger>
                      <TabsTrigger value="ps" className="text-[11px] sm:text-xs py-1.5 px-2">
                        PowerShell
                      </TabsTrigger>
                      <TabsTrigger value="docker" className="hidden sm:inline-flex text-[11px] sm:text-xs py-1.5 px-2">
                        Docker
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="curl" className="space-y-2 mt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">Linux & macOS one-liner installer:</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => handleCopyCommand(cmds.curl, "curl")}
                          className="min-h-[30px] whitespace-nowrap shrink-0 text-xs"
                        >
                          {copiedCmd === "curl" ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                          <span>{copiedCmd === "curl" ? t.actions.copied : t.actions.copyCommand}</span>
                        </Button>
                      </div>
                      <pre
                        dir="ltr"
                        className="w-full max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-muted/60 p-3 text-[11px] font-mono leading-relaxed select-all"
                      >
                        {cmds.curl}
                      </pre>
                    </TabsContent>

                    <TabsContent value="npx" className="space-y-2 mt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">Direct CLI runner:</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => handleCopyCommand(cmds.npx, "npx")}
                          className="min-h-[30px] whitespace-nowrap shrink-0 text-xs"
                        >
                          {copiedCmd === "npx" ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                          <span>{copiedCmd === "npx" ? t.actions.copied : t.actions.copyCommand}</span>
                        </Button>
                      </div>
                      <pre
                        dir="ltr"
                        className="w-full max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-muted/60 p-3 text-[11px] font-mono leading-relaxed select-all"
                      >
                        {cmds.npx}
                      </pre>
                    </TabsContent>

                    <TabsContent value="ps" className="space-y-2 mt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">Windows PowerShell setup:</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => handleCopyCommand(cmds.ps, "ps")}
                          className="min-h-[30px] whitespace-nowrap shrink-0 text-xs"
                        >
                          {copiedCmd === "ps" ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                          <span>{copiedCmd === "ps" ? t.actions.copied : t.actions.copyCommand}</span>
                        </Button>
                      </div>
                      <pre
                        dir="ltr"
                        className="w-full max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-muted/60 p-3 text-[11px] font-mono leading-relaxed select-all"
                      >
                        {cmds.ps}
                      </pre>
                    </TabsContent>

                    <TabsContent value="docker" className="space-y-2 mt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">Containerized agent runner:</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => handleCopyCommand(cmds.docker, "docker")}
                          className="min-h-[30px] whitespace-nowrap shrink-0 text-xs"
                        >
                          {copiedCmd === "docker" ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                          <span>{copiedCmd === "docker" ? t.actions.copied : t.actions.copyCommand}</span>
                        </Button>
                      </div>
                      <pre
                        dir="ltr"
                        className="w-full max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-muted/60 p-3 text-[11px] font-mono leading-relaxed select-all"
                      >
                        {cmds.docker}
                      </pre>
                    </TabsContent>
                  </Tabs>
                );
              })()}
            </div>

            {/* Setup Walkthrough & Safety Info */}
            <div className="rounded-md border bg-muted/20 p-3 space-y-1.5 text-xs text-muted-foreground">
              <div className="font-medium text-foreground flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{t.pairingDialog.stepsTitle}</span>
              </div>
              <p>{t.pairingDialog.step1}</p>
              <p>{t.pairingDialog.step2}</p>
              <p>{t.pairingDialog.step3}</p>
            </div>

            {/* Instant Browser Simulation */}
            <div className="pt-1 border-t space-y-2">
              <div className="text-[11px] text-muted-foreground">
                {t.pairingDialog.orSimulate}
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={enrolling}
                onClick={handleSimulateEnroll}
                className="w-full min-h-[44px]"
              >
                <Laptop className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.actions.enrollNow}</span>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
