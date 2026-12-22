"use client";

import * as React from "react";
import type {
  AgentDistributionStatus,
  AgentReleaseFallbackTier,
} from "@myshell/contracts";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCheck2,
  GitBranch,
  Package,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface AgentReleaseBannerProps {
  onlineDevices?: number;
}

const VALID_GITHUB_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const VALID_RELEASE_TAG = /^[A-Za-z0-9._+-]{1,64}$/;

export function AgentReleaseBanner({ onlineDevices = 0 }: AgentReleaseBannerProps) {
  const { locale } = useLocale();
  const isAr = locale === "ar";

  const [status, setStatus] = React.useState<AgentDistributionStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [verifying, setVerifying] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [githubRepoInput, setGithubRepoInput] = React.useState("");
  const [releaseTagInput, setReleaseTagInput] = React.useState("latest");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    void authFetch("/v1/agents/distribution", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as AgentDistributionStatus;
      })
      .then((data) => {
        if (!active) return;
        setStatus(data);
        setGithubRepoInput(data.activeGithubRepo || "");
        setReleaseTagInput(data.releaseTag || "latest");
        setErrorMessage(null);
      })
      .catch(() => {
        if (!active) return;
        setErrorMessage(
          isAr
            ? "تعذر تحميل بيانات توزيع الوكيل وبصمات التحقق."
            : "Unable to load agent distribution metadata.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAr]);

  const handleCopy = React.useCallback(
    async (key: string, value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        toast.success(isAr ? `تم نسخ ${label}` : `Copied ${label}`);
        window.setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, 1800);
      } catch {
        toast.error(isAr ? "تعذر النسخ إلى الحافظة" : "Clipboard copy failed");
      }
    },
    [isAr],
  );

  const handleVerifySources = React.useCallback(
    async (useOverrides = true) => {
      setVerifying(true);
      setErrorMessage(null);
      try {
        const trimmedRepo = githubRepoInput.trim();
        const trimmedTag = releaseTagInput.trim() || "latest";
        if (useOverrides && trimmedRepo && !VALID_GITHUB_REPO.test(trimmedRepo)) {
          toast.error(
            isAr
              ? "يجب أن يكون مستودع GitHub بصيغة owner/repo"
              : "GitHub repo must follow owner/repo format",
          );
          setVerifying(false);
          return;
        }
        if (useOverrides && trimmedTag && !VALID_RELEASE_TAG.test(trimmedTag)) {
          toast.error(
            isAr
              ? "وسم الإصدار غير صالح"
              : "Invalid release tag format",
          );
          setVerifying(false);
          return;
        }

        const payload = useOverrides
          ? {
              ...(trimmedRepo ? { githubRepo: trimmedRepo } : {}),
              ...(trimmedTag ? { releaseTag: trimmedTag } : {}),
            }
          : {};

        const res = await authFetch("/v1/agents/distribution/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const updated = (await res.json()) as AgentDistributionStatus;
        setStatus(updated);
        toast.success(
          isAr
            ? "تم فحص مصادر التوزيع والتحقق من البصمات"
            : "Verified release fallback sources & checksums",
        );
      } catch {
        setErrorMessage(
          isAr
            ? "فشل فحص مصادر الإصدار الحالية."
            : "Failed to probe release distribution sources.",
        );
        toast.error(
          isAr ? "تعذر فحص مصادر الإصدار" : "Failed to verify release sources",
        );
      } finally {
        setVerifying(false);
      }
    },
    [githubRepoInput, releaseTagInput, isAr],
  );

  if (loading && !status) {
    return (
      <div className="rounded-xl border bg-card/70 px-4 py-3 text-xs text-muted-foreground">
        {isAr
          ? "جارٍ تحميل حالة توزيع الوكيل وبصمات SHA-256..."
          : "Loading agent release channels and SHA-256 integrity digests..."}
      </div>
    );
  }

  if (!status) {
    if (!errorMessage) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
        <span className="flex items-center gap-2 text-foreground">
          <AlertTriangle className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>{errorMessage}</span>
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void handleVerifySources(false)}
          disabled={verifying}
          className="min-h-[38px]"
        >
          <RefreshCw className={`size-3.5 me-1.5 ${verifying ? "animate-spin" : ""}`} />
          {isAr ? "إعادة المحاولة" : "Retry"}
        </Button>
      </div>
    );
  }

  const serverTier = status.fallbackChain.find((t) => t.id === "server");
  const serverOrigin = serverTier
    ? serverTier.target.replace(/\/agent\.mjs$/, "")
    : "";
  const activeRepo = VALID_GITHUB_REPO.test(githubRepoInput.trim())
    ? githubRepoInput.trim()
    : status.activeGithubRepo;
  const activeTag = VALID_RELEASE_TAG.test(releaseTagInput.trim())
    ? releaseTagInput.trim()
    : status.releaseTag;

  const unixCmdFlags = [
    activeRepo ? `--github-repo ${activeRepo}` : "",
    activeRepo && activeTag && activeTag !== "latest"
      ? `--release-tag ${activeTag}`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const unixInstallCmd = unixCmdFlags
    ? `curl -fsSL ${serverOrigin}/install.sh | bash -s -- --install-service ${unixCmdFlags}`
    : `curl -fsSL ${serverOrigin}/install.sh | bash -s -- --install-service`;

  const verifyChecksumCmd = `curl -fsSL ${serverOrigin}/agent.mjs -o agent.mjs && echo "${status.sha256}  agent.mjs" | sha256sum -c -`;

  const shortHash = `${status.sha256.slice(0, 12)}...${status.sha256.slice(-8)}`;
  const sizeKb = (status.sizeBytes / 1024).toFixed(1);

  const probeBadge = (tier: AgentReleaseFallbackTier) => {
    switch (tier.probeStatus) {
      case "reachable":
        return {
          text: isAr ? "متاح" : "Reachable",
          cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        };
      case "not-found":
        return {
          text: isAr ? "E404 -> احتياطي نشط" : "404 -> Fallback active",
          cls: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400",
        };
      case "not-configured":
        return {
          text: isAr ? "غير مُعد (اختياري)" : "Not configured",
          cls: "border-border bg-muted/60 text-muted-foreground",
        };
      case "error":
        return {
          text: isAr ? "غير متاح -> احتياطي" : "Unreachable -> Fallback",
          cls: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400",
        };
      default:
        return {
          text: isAr ? "جاهز" : "Ready",
          cls: "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-400",
        };
    }
  };

  const tierIcon = (id: AgentReleaseFallbackTier["id"]) => {
    if (id === "npm") return Package;
    if (id === "github-release") return GitBranch;
    return Server;
  };

  const tierStepLabel = (id: AgentReleaseFallbackTier["id"]) => {
    if (id === "npm") return isAr ? "١. سجل npm" : "1. npm";
    if (id === "github-release") return isAr ? "٢. مستودع GitHub" : "2. GitHub";
    return isAr ? "٣. خادم agent.mjs" : "3. /agent.mjs";
  };

  return (
    <section
      aria-label={isAr ? "حالة توزيع الوكيل ونزاهة المثبّت" : "Agent release channels and installer integrity"}
      className="rounded-lg border bg-card text-card-foreground fluent-card overflow-hidden"
    >
      {/* Compact Top Banner */}
      <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
            </span>
            <ShieldCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span className="text-xs sm:text-sm font-semibold truncate">
              {isAr ? "موزّع وكيل MyShell" : "MyShell Agent Distribution"}
            </span>
            <span
              dir="ltr"
              className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground shrink-0"
            >
              v{status.version}
            </span>
            {onlineDevices > 0 && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium tabular-nums shrink-0">
                · {onlineDevices} {isAr ? "متصل" : "online"}
              </span>
            )}
          </div>

          {/* 3-tier fallback pipeline summary */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {status.fallbackChain.map((tier, idx) => {
              const badge = probeBadge(tier);
              return (
                <React.Fragment key={tier.id}>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium ${badge.cls}`}
                  >
                    <span>{tierStepLabel(tier.id)}</span>
                    {tier.httpStatus ? (
                      <bdi dir="ltr" className="font-mono opacity-80">
                        ({tier.httpStatus})
                      </bdi>
                    ) : null}
                  </span>
                  {idx < status.fallbackChain.length - 1 && (
                    <ArrowRight className="size-3 text-muted-foreground rtl:rotate-180 shrink-0" aria-hidden="true" />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Compact SHA-256 readout + copy */}
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] text-muted-foreground shrink-0">SHA-256:</span>
            <code
              dir="ltr"
              title={status.sha256}
              className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-foreground truncate"
            >
              {shortHash}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy("agent-short", status.sha256, "agent.mjs SHA-256")}
              aria-label={isAr ? "نسخ بصمة agent.mjs" : "Copy agent.mjs SHA-256"}
              className="inline-flex size-7 items-center justify-center rounded border bg-background text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors shrink-0"
            >
              {copiedKey === "agent-short" ? (
                <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void handleVerifySources(true)}
            disabled={verifying}
            className="min-h-[38px] gap-1.5 text-xs whitespace-nowrap"
          >
            <RefreshCw className={`size-3.5 ${verifying ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>
              {verifying
                ? isAr
                  ? "جارٍ الفحص..."
                  : "Verifying..."
                : isAr
                  ? "فحص المصادر"
                  : "Verify sources"}
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={expanded ? "secondary" : "ghost"}
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="min-h-[38px] gap-1.5 text-xs whitespace-nowrap"
          >
            <span>{isAr ? "التفاصيل والبصمات" : "Checksums & fallback"}</span>
            {expanded ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      {/* Interactive Expanded Drawer */}
      {expanded && (
        <div className="border-t bg-muted/20 px-4 py-4 space-y-5">
          {/* Active Release Fallback Tiers */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {isAr
                  ? "سلسلة مصادر التوزيع الاحتياطية (3 مستويات)"
                  : "Active 3-tier release fallback chain"}
              </h3>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {isAr ? "حجم الحزمة:" : "Bundle size:"}{" "}
                <span dir="ltr" className="font-mono font-medium text-foreground">
                  {sizeKb} KB
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {status.fallbackChain.map((tier, idx) => {
                const Icon = tierIcon(tier.id);
                const badge = probeBadge(tier);
                return (
                  <div
                    key={tier.id}
                    className="flex flex-col justify-between gap-2.5 rounded-lg border bg-card p-3 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <span className="text-xs font-semibold truncate">
                          {idx + 1}. {tier.label}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium shrink-0 ${badge.cls}`}
                      >
                        <span>{badge.text}</span>
                        {tier.httpStatus ? (
                          <span dir="ltr" className="font-mono">
                            {tier.httpStatus}
                          </span>
                        ) : null}
                      </span>
                    </div>

                    <div
                      dir="ltr"
                      className="rounded border bg-muted/40 px-2 py-1.5 font-mono text-[11px] text-foreground break-all"
                    >
                      {tier.target}
                    </div>

                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {tier.notes}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Installer Integrity Checksums */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <FileCheck2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {isAr
                  ? "بصمات النزاهة SHA-256 للملفات الموزّعة"
                  : "Installer & bundle integrity checksums (SHA-256)"}
              </h3>
            </div>

            <div className="divide-y rounded-lg border bg-card">
              {[
                {
                  key: "bundle",
                  name: "agent.mjs",
                  detail: isAr ? `الحزمة التنفيذية المستقلة (${sizeKb} KB)` : `Standalone agent CLI (${sizeKb} KB)`,
                  hash: status.sha256,
                },
                {
                  key: "unix",
                  name: "install.sh",
                  detail: isAr ? "مثبّت Linux / macOS مع التبديل التلقائي" : "Unix / macOS installer with fallback",
                  hash: status.installerSha256.unix,
                },
                {
                  key: "ps",
                  name: "install.ps1",
                  detail: isAr ? "مثبّت Windows PowerShell مع التبديل التلقائي" : "Windows PowerShell installer with fallback",
                  hash: status.installerSha256.powershell,
                },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 shrink-0 sm:w-56">
                    <div dir="ltr" className="font-mono text-xs font-semibold text-foreground">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{item.detail}</div>
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-2 sm:justify-end">
                    <code
                      dir="ltr"
                      className="min-w-0 flex-1 sm:flex-initial rounded border bg-muted/40 px-2 py-1 font-mono text-[11px] text-foreground break-all select-all"
                    >
                      {item.hash}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleCopy(item.key, item.hash, `${item.name} SHA-256`)}
                      className="min-h-[36px] shrink-0 gap-1.5 text-xs"
                    >
                      {copiedKey === item.key ? (
                        <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{isAr ? "نسخ" : "Copy"}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Custom GitHub Release Override Tester & Verification Command */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-lg border bg-card p-3">
              <div className="text-xs font-semibold">
                {isAr
                  ? "اختبار وتخصيص مصدر GitHub Releases الاحتياطي"
                  : "Test & configure GitHub Releases fallback override"}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="agent-gh-repo" className="text-[11px] text-muted-foreground">
                    {isAr ? "مستودع GitHub (owner/repo)" : "GitHub repo (owner/repo)"}
                  </Label>
                  <Input
                    id="agent-gh-repo"
                    dir="ltr"
                    value={githubRepoInput}
                    onChange={(e) => setGithubRepoInput(e.target.value)}
                    placeholder="acme/myshell"
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="agent-gh-tag" className="text-[11px] text-muted-foreground">
                    {isAr ? "وسم الإصدار (Release tag)" : "Release tag"}
                  </Label>
                  <Input
                    id="agent-gh-tag"
                    dir="ltr"
                    value={releaseTagInput}
                    onChange={(e) => setReleaseTagInput(e.target.value)}
                    placeholder="latest"
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  {isAr
                    ? "يفحص الخادم توفر الإصدار على npm و GitHub ويعيد بصمات التثبيت المحدثة."
                    : "Probes npm and GitHub release endpoints and updates install commands."}
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleVerifySources(true)}
                  disabled={verifying}
                  className="min-h-[38px] gap-1.5 text-xs"
                >
                  <RefreshCw className={`size-3.5 ${verifying ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{isAr ? "فحص وتحديث" : "Probe & update"}</span>
                </Button>
              </div>
            </div>

            <div className="space-y-3 rounded-lg border bg-card p-3 min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
                <span>
                  {isAr ? "أوامر التثبيت والتحقق من البصمة" : "Install & local checksum verification commands"}
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {isAr ? "التثبيت مع تفعيل الخدمة والاحتياطي:" : "Install service with active fallback chain:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy("install-cmd", unixInstallCmd, "install command")}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                  >
                    {copiedKey === "install-cmd" ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{isAr ? "نسخ الأمر" : "Copy command"}</span>
                  </button>
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded border bg-muted/50 px-2.5 py-2 font-mono text-[11px] text-foreground whitespace-pre-wrap break-all"
                >
                  {unixInstallCmd}
                </pre>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {isAr ? "تحقق SHA-256 اليدوي:" : "Verify agent.mjs SHA-256 locally:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy("verify-cmd", verifyChecksumCmd, "SHA-256 check command")}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                  >
                    {copiedKey === "verify-cmd" ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{isAr ? "نسخ التحقق" : "Copy verify"}</span>
                  </button>
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded border bg-muted/50 px-2.5 py-2 font-mono text-[11px] text-foreground whitespace-pre-wrap break-all"
                >
                  {verifyChecksumCmd}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
