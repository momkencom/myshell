"use client";

import * as React from "react";
import type { AgentSkillDetail, AgentSkillSummary, DeviceRecord } from "@myshell/contracts";
import { ArrowUpRight, BookOpen, Download, Loader2, Plus, RefreshCw, Store, Trash2, X } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface DeviceSkillsCardProps {
  device: DeviceRecord;
}

export function DeviceSkillsCard({ device }: DeviceSkillsCardProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [skills, setSkills] = React.useState<AgentSkillSummary[]>([]);
  const [skillsRoot, setSkillsRoot] = React.useState<string>("~/.agents/skills");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [loadedSkill, setLoadedSkill] = React.useState<AgentSkillDetail | null>(null);
  const [loadingDetailName, setLoadingDetailName] = React.useState<string | null>(null);

  const [showInstallForm, setShowInstallForm] = React.useState(false);
  const [installName, setInstallName] = React.useState("");
  const [installDesc, setInstallDesc] = React.useState("");
  const [installSourceUrl, setInstallSourceUrl] = React.useState("");
  const [installContent, setInstallContent] = React.useState("");
  const [installOverwrite, setInstallOverwrite] = React.useState(true);
  const [installing, setInstalling] = React.useState(false);
  const [removingName, setRemovingName] = React.useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [updatingSkillName, setUpdatingSkillName] = React.useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = React.useState(false);

  const isRevoked = device.status === "revoked";

  const loadSkills = React.useCallback(async () => {
    if (isRevoked) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/skills`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        skills?: AgentSkillSummary[];
        skillsRoot?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? (ar ? "تعذر تحميل المهارات" : "Unable to load skills"));
        return;
      }
      setSkills(Array.isArray(data.skills) ? data.skills : []);
      if (data.skillsRoot) setSkillsRoot(data.skillsRoot);
    } catch {
      setError(ar ? "تعذر الاتصال بخدمة الوكيل" : "Unable to reach agent service");
    } finally {
      setLoading(false);
    }
  }, [ar, device.id, isRevoked]);

  React.useEffect(() => {
    setLoadedSkill(null);
    setError(null);
    if (!isRevoked && device.liveTunnelConnected) {
      void loadSkills();
    } else {
      setSkills([]);
    }
  }, [device.id, device.liveTunnelConnected, isRevoked, loadSkills]);

  const handleLoadSkillFile = async (skillName: string, file?: string) => {
    setLoadingDetailName(skillName);
    try {
      const query = file ? `?file=${encodeURIComponent(file)}` : "";
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/skills/${encodeURIComponent(skillName)}${query}`,
        { cache: "no-store" },
      );
      const data = (await res.json()) as AgentSkillDetail & { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر قراءة المهارة" : "Unable to load skill"));
        return;
      }
      setLoadedSkill(data);
    } catch {
      toast.error(ar ? "تعذر قراءة المهارة" : "Unable to load skill");
    } finally {
      setLoadingDetailName(null);
    }
  };

  const handleInstallSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = installName.trim();
    const cleanUrl = installSourceUrl.trim();
    const cleanContent = installContent.trim();
    if (!cleanName || (!cleanUrl && !cleanContent)) {
      toast.error(
        ar
          ? "أدخل اسم المهارة ومصدر الرابط أو محتوى Markdown"
          : "Skill name and either source URL or Markdown content are required",
      );
      return;
    }
    setInstalling(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/skills/install`, {
        method: "POST",
        body: JSON.stringify({
          name: cleanName,
          ...(installDesc.trim() ? { description: installDesc.trim() } : {}),
          ...(cleanUrl ? { sourceUrl: cleanUrl } : {}),
          ...(cleanContent ? { content: cleanContent } : {}),
          overwrite: installOverwrite,
        }),
      });
      const data = (await res.json()) as { installed?: boolean; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "فشل تثبيت المهارة" : "Failed to install skill"));
        return;
      }
      toast.success(
        ar ? `تم تثبيت المهارة "${cleanName}" في ~/.agents/skills` : `Skill "${cleanName}" installed`,
      );
      setInstallName("");
      setInstallDesc("");
      setInstallSourceUrl("");
      setInstallContent("");
      setShowInstallForm(false);
      await loadSkills();
      await handleLoadSkillFile(cleanName);
    } catch {
      toast.error(ar ? "فشل تثبيت المهارة" : "Failed to install skill");
    } finally {
      setInstalling(false);
    }
  };

  const handleUninstallSkill = async (skillName: string) => {
    setRemovingName(skillName);
    try {
      const res = await authFetch(
        `/v1/devices/${encodeURIComponent(device.id)}/skills/${encodeURIComponent(skillName)}`,
        { method: "DELETE" },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر إزالة المهارة" : "Failed to uninstall skill"));
        return;
      }
      toast.success(ar ? `تمت إزالة "${skillName}"` : `Skill "${skillName}" removed`);
      if (loadedSkill?.name === skillName) setLoadedSkill(null);
      await loadSkills();
    } catch {
      toast.error(ar ? "تعذر إزالة المهارة" : "Failed to uninstall skill");
    } finally {
      setRemovingName(null);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/skills/check`, {
        method: "POST",
      });
      const data = (await res.json()) as { checked?: boolean; updatesCount?: number; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "فشل التحقق من التحديثات" : "Failed to check updates"));
        return;
      }
      if (data.updatesCount && data.updatesCount > 0) {
        toast.info(
          ar
            ? `يتوفر ${data.updatesCount} تحديث للمهارات`
            : `${data.updatesCount} skill update(s) available`,
        );
      } else {
        toast.success(ar ? "جميع المهارات محدثة لآخر إصدار" : "All skills up to date");
      }
      await loadSkills();
    } catch {
      toast.error(ar ? "فشل التحقق من التحديثات" : "Failed to check updates");
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleUpdateSkill = async (skillName?: string) => {
    if (skillName) setUpdatingSkillName(skillName);
    else setUpdatingAll(true);
    try {
      const res = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/skills/update`, {
        method: "POST",
        body: JSON.stringify(skillName ? { name: skillName } : {}),
      });
      const data = (await res.json()) as { updated?: boolean; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "فشل التحديث" : "Failed to update"));
        return;
      }
      toast.success(
        skillName
          ? ar
            ? `تم تحديث المهارة "${skillName}"`
            : `Skill "${skillName}" updated`
          : ar
            ? "تم تحديث جميع المهارات"
            : "All skills updated",
      );
      await loadSkills();
    } catch {
      toast.error(ar ? "فشل التحديث" : "Failed to update");
    } finally {
      setUpdatingSkillName(null);
      setUpdatingAll(false);
    }
  };

  return (
    <Card className="gap-3 py-4 shadow-none">
      <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 px-5 pb-0">
        <div className="space-y-0.5">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <BookOpen className="size-4 text-primary" aria-hidden="true" />
            <span>{ar ? "مهارات الوكيل (~/.agents/skills)" : "Agent Skills (~/.agents/skills)"}</span>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {ar
              ? "مهارات قابلة للتحميل مباشرة عبر أدوات MCP للنماذج اللغوية والوكلاء عن بُعد."
              : "Discoverable SKILL.md modules exposed via MCP tools (skills_list / skills_load / skills_install)."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href="/marketplace">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs flex items-center gap-1.5"
            >
              <Store className="size-3.5 text-primary" aria-hidden="true" />
              <span>{ar ? "سوق المهارات" : "Marketplace"}</span>
              <ArrowUpRight className="size-3" />
            </Button>
          </Link>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading || checkingUpdates || isRevoked}
            onClick={() => void handleCheckUpdates()}
            className="h-8 text-xs"
          >
            <RefreshCw className={`size-3.5 ${checkingUpdates ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{ar ? "فحص التحديثات" : "Check Updates"}</span>
          </Button>
          {skills.some((s) => s.updateAvailable) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={updatingAll || isRevoked}
              onClick={() => void handleUpdateSkill()}
              className="h-8 text-xs border-amber-500/50 text-amber-600 dark:text-amber-400"
            >
              {updatingAll ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              <span>{ar ? "تحديث الكل" : "Update All"}</span>
            </Button>
          )}
          {!isRevoked && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowInstallForm((prev) => !prev)}
              className="h-8 text-xs"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{ar ? "تثبيت مهارة" : "Install Skill"}</span>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 px-5">
        <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
          <span dir="ltr">{skillsRoot}</span>
          <span className="tabular-nums">
            {skills.length} {ar ? "مهارة" : "installed"}
          </span>
        </div>

        {showInstallForm && (
          <form onSubmit={(e) => void handleInstallSkill(e)} className="rounded-lg border bg-muted/25 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">
                {ar ? "تثبيت مهارة جديدة في ~/.agents/skills" : "Install Skill into ~/.agents/skills"}
              </span>
              <button
                type="button"
                onClick={() => setShowInstallForm(false)}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Close install form"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                dir="ltr"
                required
                value={installName}
                onChange={(e) => setInstallName(e.target.value)}
                placeholder="docker-ops"
                className="h-8 rounded-md border bg-background px-2.5 font-mono text-xs"
              />
              <input
                value={installDesc}
                onChange={(e) => setInstallDesc(e.target.value)}
                placeholder={ar ? "وصف مختصر (اختياري)" : "Short description (optional)"}
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
              />
            </div>
            <input
              dir="ltr"
              value={installSourceUrl}
              onChange={(e) => setInstallSourceUrl(e.target.value)}
              placeholder="github:owner/repo/skills/my-skill or https://.../SKILL.md"
              className="h-8 w-full rounded-md border bg-background px-2.5 font-mono text-xs"
            />
            <textarea
              dir="ltr"
              rows={4}
              value={installContent}
              onChange={(e) => setInstallContent(e.target.value)}
              placeholder={
                ar
                  ? "أو الصق محتوى SKILL.md مباشرة هنا..."
                  : "Or paste SKILL.md Markdown instructions directly..."
              }
              className="w-full rounded-md border bg-background p-2 font-mono text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={installOverwrite}
                  onChange={(e) => setInstallOverwrite(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                <span>{ar ? "استبدال إن كانت موجودة" : "Overwrite if exists"}</span>
              </label>
              <Button type="submit" size="sm" disabled={installing} className="h-8 text-xs">
                {installing && <Loader2 className="size-3.5 animate-spin" />}
                <span>{ar ? "حفظ وتثبيت" : "Save & Install"}</span>
              </Button>
            </div>
          </form>
        )}

        {error && (
          <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
            {error === "device-agent-offline"
              ? ar
                ? "وكيل الجهاز غير متصل حالياً عبر النفق لقراءة ~/.agents/skills."
                : "Device agent tunnel is offline — reconnect agent to inspect ~/.agents/skills."
              : error}
          </div>
        )}

        {!error && skills.length === 0 && !loading && (
          <p className="rounded-lg border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
            {ar
              ? "لا توجد مهارات مثبتة في ~/.agents/skills على هذا الجهاز بعد."
              : "No skills installed in ~/.agents/skills on this device yet."}
          </p>
        )}

        {skills.length > 0 && (
          <div className="divide-y rounded-lg border bg-background">
            {skills.map((skill) => (
              <div
                key={skill.name}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <code dir="ltr" className="font-mono text-xs font-semibold text-foreground">
                      {skill.name}
                    </code>
                    {skill.source && (
                      <span className="font-mono text-[10px] text-muted-foreground truncate max-w-[200px]">
                        ({skill.source})
                      </span>
                    )}
                    {skill.installMethod && (
                      <span className="rounded border px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                        {skill.installMethod === "npx-skills" ? "cli" : "native"}
                      </span>
                    )}
                    {skill.updateAvailable && (
                      <span className="rounded border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.2 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                        {ar ? "تحديث متوفر" : "update available"}
                      </span>
                    )}
                    {skill.files.length > 1 && (
                      <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                        {skill.files.length} files
                      </span>
                    )}
                    {skill.hasScripts && (
                      <span className="rounded border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        scripts/
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{skill.description}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {skill.updateAvailable && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={updatingSkillName === skill.name}
                      onClick={() => void handleUpdateSkill(skill.name)}
                      className="h-7 text-xs border-amber-500/50 text-amber-600 dark:text-amber-400"
                    >
                      {updatingSkillName === skill.name ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3" />
                      )}
                      <span>{ar ? "تحديث" : "Update"}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingDetailName === skill.name}
                    onClick={() => void handleLoadSkillFile(skill.name)}
                    className="h-7 text-xs"
                  >
                    {loadingDetailName === skill.name && <Loader2 className="size-3 animate-spin" />}
                    <span>{ar ? "تحميل SKILL.md" : "Load"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={removingName === skill.name}
                    onClick={() => void handleUninstallSkill(skill.name)}
                    className="h-7 text-xs text-muted-foreground hover:text-destructive"
                    aria-label={`Uninstall ${skill.name}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {loadedSkill && (
          <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <code dir="ltr" className="font-mono font-semibold text-foreground">
                  {loadedSkill.name}/{loadedSkill.loadedFile}
                </code>
                {loadedSkill.files.length > 1 && (
                  <select
                    aria-label="Select skill file"
                    value={loadedSkill.loadedFile}
                    onChange={(e) => void handleLoadSkillFile(loadedSkill.name, e.target.value)}
                    className="h-7 rounded border bg-background px-2 font-mono text-[11px]"
                  >
                    {loadedSkill.files.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLoadedSkill(null)}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Close skill viewer"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <pre
              dir="ltr"
              className="max-h-64 overflow-auto whitespace-pre-wrap rounded border bg-background p-2.5 font-mono text-[11px] leading-relaxed text-foreground"
            >
              {loadedSkill.content}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
