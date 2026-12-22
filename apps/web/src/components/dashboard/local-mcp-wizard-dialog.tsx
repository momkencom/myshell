"use client";

import * as React from "react";
import type {
  DeviceRecord,
  MarketplaceLocalTransport,
  OperationRisk,
} from "@myshell/contracts";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Server,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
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
  LOCAL_MCP_PRESETS,
  buildLocalMcpAttachPayload,
  formatCommandPreview,
  needsHttpSettings,
  parseCommandString,
  slugifyServerName,
  validateBinaryPath,
  validateEnvKey,
  type LocalMcpEnvDraft,
  type LocalMcpWizardDraft,
} from "@/lib/local-mcp-wizard";

interface LocalMcpWizardDialogProps {
  open: boolean;
  device: DeviceRecord;
  onClose: () => void;
  onLinked: (appId?: string) => Promise<void> | void;
}

type WizardStep = 1 | 2 | 3;

function createInitialDraft(): LocalMcpWizardDraft {
  return {
    name: "",
    slug: "",
    description: "",
    transport: "stdio-mcp",
    command: "",
    args: [],
    localPath: "",
    httpHost: "127.0.0.1",
    httpPort: "",
    healthPath: "/health",
    mcpEndpointPath: "/mcp",
    env: [],
    exposeViaMcp: true,
    defaultRisk: "write",
  };
}

export function LocalMcpWizardDialog({
  open,
  device,
  onClose,
  onLinked,
}: LocalMcpWizardDialogProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";
  const isOnline = device.status === "online";

  const [step, setStep] = React.useState<WizardStep>(1);
  const [draft, setDraft] = React.useState<LocalMcpWizardDraft>(createInitialDraft);
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [quickCommand, setQuickCommand] = React.useState("");
  const [bulkArgsMode, setBulkArgsMode] = React.useState(false);
  const [bulkArgsText, setBulkArgsText] = React.useState("");
  const [discoverAfterLink, setDiscoverAfterLink] = React.useState(false);
  const [visibleSecrets, setVisibleSecrets] = React.useState<Record<string, boolean>>({});
  const [stepError, setStepError] = React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<"idle" | "linking" | "success">("idle");
  const closeTimerRef = React.useRef<number | null>(null);

  const submitting = phase === "linking";
  const succeeded = phase === "success";

  React.useEffect(() => {
    if (!open) return;
    setStep(1);
    setDraft(createInitialDraft());
    setSlugTouched(false);
    setQuickCommand("");
    setBulkArgsMode(false);
    setBulkArgsText("");
    setDiscoverAfterLink(false);
    setVisibleSecrets({});
    setStepError(null);
    setPhase("idle");
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [open]);

  React.useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const updateDraft = <K extends keyof LocalMcpWizardDraft>(
    key: K,
    value: LocalMcpWizardDraft[K],
  ) => {
    setStepError(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const applyPreset = (presetId: string) => {
    const preset = LOCAL_MCP_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setStepError(null);
    setBulkArgsMode(false);
    setDraft((prev) => ({
      ...prev,
      ...preset.patch,
      args: preset.patch.args ? [...preset.patch.args] : [],
    }));
    if (preset.patch.slug) {
      setSlugTouched(true);
    } else if (presetId === "custom") {
      setSlugTouched(false);
    }
  };

  const handleParseQuickCommand = () => {
    const parsed = parseCommandString(quickCommand);
    if (!parsed.command) {
      setStepError(
        ar ? "أدخل أمر تشغيل صالح لتحليله." : "Enter a command string to parse.",
      );
      return;
    }
    setStepError(null);
    setBulkArgsMode(false);
    setDraft((prev) => {
      const inferredName =
        prev.name ||
        parsed.command.split(/[\\/]/).pop()?.replace(/\.(exe|py|js|mjs|cjs|sh)$/i, "") ||
        "";
      return {
        ...prev,
        command: parsed.command,
        args: parsed.args,
        name: inferredName,
        slug: slugTouched ? prev.slug : slugifyServerName(inferredName),
      };
    });
    setQuickCommand("");
    toast.success(
      ar
        ? `تم تحليل المسار و${parsed.args.length} معامل.`
        : `Parsed binary and ${parsed.args.length} argument${parsed.args.length === 1 ? "" : "s"}.`,
    );
  };

  const addArgRow = () => {
    updateDraft("args", [...draft.args, ""]);
  };

  const updateArgRow = (index: number, value: string) => {
    const next = [...draft.args];
    next[index] = value;
    updateDraft("args", next);
  };

  const removeArgRow = (index: number) => {
    updateDraft(
      "args",
      draft.args.filter((_, i) => i !== index),
    );
  };

  const moveArgRow = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.args.length) return;
    const next = [...draft.args];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    updateDraft("args", next);
  };

  const toggleBulkArgs = () => {
    if (!bulkArgsMode) {
      setBulkArgsText(draft.args.join("\n"));
      setBulkArgsMode(true);
    } else {
      const parsedLines = bulkArgsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      updateDraft("args", parsedLines);
      setBulkArgsMode(false);
    }
  };

  const addEnvRow = () => {
    const newRow: LocalMcpEnvDraft = {
      id: `env-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      key: "",
      value: "",
      isSecret: true,
    };
    updateDraft("env", [...draft.env, newRow]);
  };

  const updateEnvRow = (id: string, patch: Partial<LocalMcpEnvDraft>) => {
    updateDraft(
      "env",
      draft.env.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const removeEnvRow = (id: string) => {
    updateDraft(
      "env",
      draft.env.filter((row) => row.id !== id),
    );
  };

  const getEffectiveArgs = (): string[] =>
    bulkArgsMode
      ? bulkArgsText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
      : draft.args.map((a) => a.trim()).filter(Boolean);

  const handleNext = () => {
    if (step === 1) {
      const check = validateBinaryPath(draft.command);
      if (!check.valid) {
        setStepError(
          check.reason === "empty"
            ? ar
              ? "مسار الملف التنفيذي أو أمر التشغيل مطلوب."
              : "Binary path or command is required."
            : check.reason === "control-chars"
              ? ar
                ? "مسار الملف التنفيذي لا يجب أن يحتوي على أسطر جديدة أو محارف تحكم."
                : "Binary path must not contain newlines or control characters."
              : ar
                ? "مسار الملف التنفيذي طويل جداً (الحد الأقصى 512 حرف)."
                : "Binary path is too long (max 512 characters).",
        );
        return;
      }

      const syncedArgs = getEffectiveArgs();
      if (bulkArgsMode) {
        setDraft((prev) => ({ ...prev, args: syncedArgs }));
        setBulkArgsMode(false);
      }

      if (!draft.name.trim()) {
        const inferred =
          draft.command
            .trim()
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.(exe|py|js|mjs|cjs|sh)$/i, "") || "Local MCP Server";
        setDraft((prev) => ({
          ...prev,
          name: prev.name || inferred,
          slug: slugTouched ? prev.slug : slugifyServerName(inferred),
        }));
      }

      setStepError(null);
      setStep(2);
      return;
    }

    if (step === 2) {
      if (!draft.name.trim()) {
        setStepError(
          ar ? "الاسم الظاهر للخادم مطلوب." : "Server display name is required.",
        );
        return;
      }
      if (needsHttpSettings(draft.transport) && draft.httpPort.trim()) {
        const port = Number(draft.httpPort.trim());
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          setStepError(
            ar
              ? "رقم المنفذ المحلي يجب أن يكون بين 1 و 65535."
              : "Local port must be an integer between 1 and 65535.",
          );
          return;
        }
      }
      const badEnv = draft.env.find((r) => r.key.trim() && !validateEnvKey(r.key));
      if (badEnv) {
        setStepError(
          ar
            ? `اسم متغير البيئة غير صالح: "${badEnv.key}"`
            : `Invalid environment variable key: "${badEnv.key}"`,
        );
        return;
      }
      setStepError(null);
      setStep(3);
    }
  };

  const handleLink = async () => {
    const payload = buildLocalMcpAttachPayload({
      ...draft,
      args: getEffectiveArgs(),
    });
    const toastId = toast.loading(
      ar
        ? `جارٍ ربط "${payload.name}" بالجهاز "${device.name}"...`
        : `Linking "${payload.name}" to ${device.name}...`,
      {
        description: ar
          ? "يتم حفظ مسار الملف التنفيذي والمعاملات وإعدادات MCP."
          : "Saving binary path, arguments, and MCP configuration.",
      },
    );

    setPhase("linking");
    setStepError(null);
    try {
      const res = await authFetch(
        `/v1/apps/devices/${encodeURIComponent(device.id)}/attach-local`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        appId?: string;
        installation?: { id: string };
        error?: string;
      };
      if (!res.ok) {
        setPhase("idle");
        const msg = data.error ?? (ar ? "تعذر ربط خادم MCP المحلي." : "Could not link local MCP server.");
        setStepError(msg);
        toast.error(msg, { id: toastId });
        return;
      }

      if (discoverAfterLink && isOnline && data.installation?.id) {
        toast.loading(
          ar
            ? `تم الربط، جارٍ اكتشاف أدوات "${payload.name}"...`
            : `Linked! Discovering tools on "${payload.name}"...`,
          { id: toastId },
        );
        await authFetch(
          `/v1/apps/installations/${encodeURIComponent(data.installation.id)}/action`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "discover" }),
          },
        ).catch(() => null);
      }

      setPhase("success");
      toast.success(
        ar
          ? `تم ربط "${payload.name}" بالجهاز "${device.name}"`
          : `Linked "${payload.name}" to ${device.name}`,
        {
          id: toastId,
          duration: 4500,
          description: payload.exposeViaMcp
            ? ar
              ? "متاح الآن للنماذج عبر خادم MyShell MCP."
              : "Now available to connected AI models via MyShell MCP."
            : ar
              ? "تم الحفظ بدون تفعيل إتاحة MCP."
              : "Saved on device (MCP exposure turned off).",
        },
      );
      await onLinked(data.appId ?? payload.slug);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, 750);
    } catch {
      setPhase("idle");
      const msg = ar ? "تعذر الاتصال بالخادم." : "Unable to reach the server.";
      setStepError(msg);
      toast.error(msg, { id: toastId });
    }
  };

  const previewCommand = formatCommandPreview(draft.command, getEffectiveArgs());
  const validEnvCount = draft.env.filter((r) => validateEnvKey(r.key)).length;
  const showHttp = needsHttpSettings(draft.transport);
  const stepsMeta: Array<{ id: WizardStep; en: string; ar: string }> = [
    { id: 1, en: "Binary & Args", ar: "المسار والمعاملات" },
    { id: 2, en: "Config & Env", ar: "الإعداد والبيئة" },
    { id: 3, en: "Review & Link", ar: "المراجعة والربط" },
  ];

  const BackIcon = ar ? ArrowRight : ArrowLeft;
  const NextIcon = ar ? ArrowLeft : ArrowRight;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onClose();
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" dir={dir}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
            <span>
              {ar
                ? `معالج ربط خادم MCP محلي على ${device.name}`
                : `Link Local MCP Binary on ${device.name}`}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {ar
              ? "اضبط مسار الملف التنفيذي والمعاملات ومتغيرات البيئة وربط الخادم مباشرة بهذا الجهاز."
              : "Configure an executable binary path, arguments, transport, and environment variables directly on this device."}
          </DialogDescription>
        </DialogHeader>

        {/* Stepper Header */}
        <ol className="grid grid-cols-3 gap-2 border-y py-3" aria-label={ar ? "خطوات المعالج" : "Wizard steps"}>
          {stepsMeta.map((item) => {
            const active = step === item.id && !succeeded;
            const completed = step > item.id || succeeded;
            return (
              <li
                key={item.id}
                className={`flex items-center gap-2 text-xs font-medium ${
                  active
                    ? "text-foreground"
                    : completed
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-muted-foreground"
                }`}
              >
                <span
                  className={`flex size-6 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : completed
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "border-border bg-muted/40 text-muted-foreground"
                  }`}
                >
                  {completed ? <Check className="size-3.5" aria-hidden="true" /> : item.id}
                </span>
                <span className="truncate">{ar ? item.ar : item.en}</span>
              </li>
            );
          })}
        </ol>

        <AnimatePresence mode="wait">
          {succeeded ? (
            <motion.div
              key="wizard-success"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24, ease: "easeOut" }}
              className="flex flex-col items-center justify-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-6 py-10 text-center"
              role="status"
              aria-live="polite"
            >
              <motion.div
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: "spring", stiffness: 360, damping: 22 }}
                className="flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2 className="size-6" aria-hidden="true" />
              </motion.div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {ar ? "تم ربط خادم MCP المحلي بنجاح" : "Local MCP binary linked"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {ar
                    ? `تم إرفاق "${draft.name || draft.command}" بالجهاز "${device.name}".`
                    : `"${draft.name || draft.command}" is now attached to ${device.name}.`}
                </p>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={`wizard-step-${step}`}
              initial={{ opacity: 0, x: ar ? -10 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: ar ? 10 : -10 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="space-y-4 py-1"
            >
              {/* Animated Progress Banner */}
              {submitting && (
                <div
                  className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3"
                  role="status"
                  aria-live="polite"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                    <span>
                      {ar
                        ? `جارٍ ربط الخادم بالجهاز "${device.name}"...`
                        : `Linking binary to ${device.name}...`}
                    </span>
                  </div>
                  <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
                    <motion.div
                      className="absolute inset-y-0 w-1/3 rounded-full bg-primary"
                      initial={{ x: "-100%" }}
                      animate={{ x: "300%" }}
                      transition={{
                        repeat: Number.POSITIVE_INFINITY,
                        duration: 1.15,
                        ease: "easeInOut",
                      }}
                    />
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-4">
                  {/* Presets */}
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">
                      {ar ? "قوالب سريعة" : "Quick Presets"}
                    </Label>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {LOCAL_MCP_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPreset(preset.id)}
                          className="rounded-lg border bg-card px-3 py-2 text-start transition-colors hover:border-primary/50 hover:bg-muted/40"
                        >
                          <p className="truncate text-xs font-medium text-foreground">
                            {ar ? preset.labelAr : preset.labelEn}
                          </p>
                          <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">
                            {ar ? preset.descriptionAr : preset.descriptionEn}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Paste Full Command Helper */}
                  <div className="space-y-1.5 rounded-lg border border-dashed bg-muted/20 p-3">
                    <Label htmlFor="wizard-quick-cmd" className="flex items-center gap-1.5 text-xs font-medium">
                      <Wand2 className="size-3.5 text-primary" aria-hidden="true" />
                      <span>
                        {ar
                          ? "لصق سطر الأمر الكامل (تقسيم تلقائي)"
                          : "Paste full command line (auto-split)"}
                      </span>
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="wizard-quick-cmd"
                        dir="ltr"
                        value={quickCommand}
                        onChange={(e) => setQuickCommand(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleParseQuickCommand();
                          }
                        }}
                        placeholder="/opt/HexStrike-AI/hexstrike-env/bin/python /opt/HexStrike-AI/hexstrike_mcp.py --server http://127.0.0.1:8888"
                        className="min-h-9 bg-background font-mono text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!quickCommand.trim()}
                        onClick={handleParseQuickCommand}
                        className="min-h-9 shrink-0"
                      >
                        {ar ? "تحليل" : "Parse"}
                      </Button>
                    </div>
                  </div>

                  {/* Binary Path */}
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-binary-path" className="text-xs font-medium">
                      {ar ? "مسار الملف التنفيذي / الأمر *" : "Binary Path / Executable *"}
                    </Label>
                    <Input
                      id="wizard-binary-path"
                      dir="ltr"
                      value={draft.command}
                      onChange={(e) => updateDraft("command", e.target.value)}
                      placeholder="/usr/local/bin/my-mcp-server"
                      className="min-h-10 font-mono text-xs"
                    />
                  </div>

                  {/* Dynamic Arguments Builder */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs font-medium">
                        {ar
                          ? `المعاملات (${getEffectiveArgs().length})`
                          : `Arguments (${getEffectiveArgs().length})`}
                      </Label>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={toggleBulkArgs}
                          className="h-7 px-2 text-[11px]"
                        >
                          {bulkArgsMode
                            ? ar
                              ? "تحرير صفوف"
                              : "Row editor"
                            : ar
                              ? "تحرير نصي"
                              : "Bulk lines"}
                        </Button>
                        {!bulkArgsMode && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={addArgRow}
                            className="h-7 gap-1 px-2 text-[11px]"
                          >
                            <Plus className="size-3" aria-hidden="true" />
                            <span>{ar ? "إضافة معامل" : "Add Arg"}</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {bulkArgsMode ? (
                      <textarea
                        dir="ltr"
                        rows={4}
                        value={bulkArgsText}
                        onChange={(e) => setBulkArgsText(e.target.value)}
                        placeholder={"--server\nhttp://127.0.0.1:8888"}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring"
                      />
                    ) : draft.args.length === 0 ? (
                      <div className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                        {ar
                          ? "لا توجد معاملات بعد. أضف معاملاً أو الصق الأمر الكامل أعلاه."
                          : "No arguments yet. Click Add Arg or paste a full command above."}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {draft.args.map((arg, index) => (
                          <div key={index} className="flex items-center gap-1.5">
                            <span className="w-6 shrink-0 text-center font-mono text-[10px] text-muted-foreground">
                              {index + 1}
                            </span>
                            <Input
                              dir="ltr"
                              value={arg}
                              onChange={(e) => updateArgRow(index, e.target.value)}
                              placeholder={index === 0 ? "--config" : "value"}
                              className="min-h-8 flex-1 font-mono text-xs"
                            />
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              disabled={index === 0}
                              onClick={() => moveArgRow(index, -1)}
                              aria-label={ar ? "تحريك للأعلى" : "Move up"}
                              className="size-8 shrink-0"
                            >
                              <ArrowUp className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              disabled={index === draft.args.length - 1}
                              onClick={() => moveArgRow(index, 1)}
                              aria-label={ar ? "تحريك للأسفل" : "Move down"}
                              className="size-8 shrink-0"
                            >
                              <ArrowDown className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() => removeArgRow(index)}
                              aria-label={ar ? "حذف المعامل" : "Remove argument"}
                              className="size-8 shrink-0 text-destructive hover:text-destructive"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Working Directory */}
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-working-dir" className="text-xs font-medium">
                      {ar ? "مجلد العمل (اختياري)" : "Working Directory / Local Path (optional)"}
                    </Label>
                    <Input
                      id="wizard-working-dir"
                      dir="ltr"
                      value={draft.localPath}
                      onChange={(e) => updateDraft("localPath", e.target.value)}
                      placeholder="/opt/my-mcp-server"
                      className="min-h-9 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  {/* Server Identity */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="wizard-name" className="text-xs font-medium">
                        {ar ? "الاسم الظاهر *" : "Display Name *"}
                      </Label>
                      <Input
                        id="wizard-name"
                        value={draft.name}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          setStepError(null);
                          setDraft((prev) => ({
                            ...prev,
                            name: nextName,
                            slug: slugTouched ? prev.slug : slugifyServerName(nextName),
                          }));
                        }}
                        placeholder="My Local MCP"
                        className="min-h-9 text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="wizard-slug" className="text-xs font-medium">
                        {ar ? "المعرّف (Slug)" : "Slug Identifier"}
                      </Label>
                      <Input
                        id="wizard-slug"
                        dir="ltr"
                        value={draft.slug}
                        onChange={(e) => {
                          setSlugTouched(true);
                          updateDraft("slug", slugifyServerName(e.target.value));
                        }}
                        placeholder="my-local-mcp"
                        className="min-h-9 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-description" className="text-xs font-medium">
                      {ar ? "الوصف (اختياري)" : "Description (optional)"}
                    </Label>
                    <Input
                      id="wizard-description"
                      value={draft.description}
                      onChange={(e) => updateDraft("description", e.target.value)}
                      placeholder={
                        ar
                          ? "وصف مختصر لوظيفة خادم MCP المحلي..."
                          : "Short description of what this local MCP server provides..."
                      }
                      className="min-h-9 text-xs"
                    />
                  </div>

                  {/* Transport & Optional Loopback HTTP */}
                  <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="wizard-transport" className="text-xs font-medium">
                          {ar ? "بروتوكول الاتصال" : "Transport"}
                        </Label>
                        <Select
                          value={draft.transport}
                          onValueChange={(v) =>
                            updateDraft("transport", v as MarketplaceLocalTransport)
                          }
                        >
                          <SelectTrigger id="wizard-transport" className="min-h-9 w-full bg-background">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="stdio-mcp">stdio-mcp (stdin/stdout)</SelectItem>
                            <SelectItem value="http-mcp">http-mcp (loopback HTTP)</SelectItem>
                            <SelectItem value="dual-http-mcp">dual-http-mcp (HTTP + stdio)</SelectItem>
                            <SelectItem value="local-http">local-http (REST health)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="wizard-risk" className="text-xs font-medium">
                          {ar ? "مستوى الخطورة الافتراضي" : "Default Risk Tier"}
                        </Label>
                        <Select
                          value={draft.defaultRisk}
                          onValueChange={(v) => updateDraft("defaultRisk", v as OperationRisk)}
                        >
                          <SelectTrigger id="wizard-risk" className="min-h-9 w-full bg-background">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="read">read</SelectItem>
                            <SelectItem value="write">write</SelectItem>
                            <SelectItem value="destructive">destructive</SelectItem>
                            <SelectItem value="privileged">privileged</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {showHttp && (
                      <div className="grid gap-3 border-t pt-3 sm:grid-cols-4">
                        <div className="space-y-1.5 sm:col-span-1">
                          <Label htmlFor="wizard-http-host" className="text-xs">
                            {ar ? "المضيف" : "Host"}
                          </Label>
                          <Select
                            value={draft.httpHost}
                            onValueChange={(v) =>
                              updateDraft("httpHost", v as "127.0.0.1" | "localhost" | "::1")
                            }
                          >
                            <SelectTrigger id="wizard-http-host" className="min-h-9 w-full bg-background font-mono text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="127.0.0.1">127.0.0.1</SelectItem>
                              <SelectItem value="localhost">localhost</SelectItem>
                              <SelectItem value="::1">::1</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5 sm:col-span-1">
                          <Label htmlFor="wizard-http-port" className="text-xs">
                            {ar ? "المنفذ" : "Port"}
                          </Label>
                          <Input
                            id="wizard-http-port"
                            dir="ltr"
                            type="number"
                            min={1}
                            max={65535}
                            value={draft.httpPort}
                            onChange={(e) => updateDraft("httpPort", e.target.value)}
                            placeholder="8888"
                            className="min-h-9 bg-background font-mono text-xs"
                          />
                        </div>
                        <div className="space-y-1.5 sm:col-span-1">
                          <Label htmlFor="wizard-health-path" className="text-xs">
                            {ar ? "مسار الصحة" : "Health Path"}
                          </Label>
                          <Input
                            id="wizard-health-path"
                            dir="ltr"
                            value={draft.healthPath}
                            onChange={(e) => updateDraft("healthPath", e.target.value)}
                            placeholder="/health"
                            className="min-h-9 bg-background font-mono text-xs"
                          />
                        </div>
                        <div className="space-y-1.5 sm:col-span-1">
                          <Label htmlFor="wizard-mcp-path" className="text-xs">
                            {ar ? "مسار MCP" : "MCP Path"}
                          </Label>
                          <Input
                            id="wizard-mcp-path"
                            dir="ltr"
                            value={draft.mcpEndpointPath}
                            onChange={(e) => updateDraft("mcpEndpointPath", e.target.value)}
                            placeholder="/mcp"
                            className="min-h-9 bg-background font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Environment Variables */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs font-medium">
                        {ar
                          ? `متغيرات البيئة (${draft.env.length})`
                          : `Environment Variables (${draft.env.length})`}
                      </Label>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={addEnvRow}
                        className="h-7 gap-1 px-2 text-[11px]"
                      >
                        <Plus className="size-3" aria-hidden="true" />
                        <span>{ar ? "إضافة متغير" : "Add Env Var"}</span>
                      </Button>
                    </div>
                    {draft.env.length > 0 && (
                      <div className="space-y-2">
                        {draft.env.map((row) => {
                          const shown = Boolean(visibleSecrets[row.id]);
                          return (
                            <div
                              key={row.id}
                              className="grid grid-cols-1 gap-1.5 rounded-lg border p-2 sm:grid-cols-[1fr_1fr_auto_auto]"
                            >
                              <Input
                                dir="ltr"
                                value={row.key}
                                onChange={(e) => updateEnvRow(row.id, { key: e.target.value })}
                                placeholder="ENV_KEY"
                                className="min-h-8 font-mono text-xs"
                              />
                              <div className="relative flex items-center">
                                <Input
                                  dir="ltr"
                                  type={row.isSecret && !shown ? "password" : "text"}
                                  value={row.value}
                                  onChange={(e) => updateEnvRow(row.id, { value: e.target.value })}
                                  placeholder="value"
                                  className="min-h-8 pe-8 font-mono text-xs"
                                />
                                {row.isSecret && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setVisibleSecrets((prev) => ({
                                        ...prev,
                                        [row.id]: !prev[row.id],
                                      }))
                                    }
                                    aria-label={shown ? "Hide value" : "Show value"}
                                    className="absolute end-2 text-muted-foreground hover:text-foreground"
                                  >
                                    {shown ? (
                                      <EyeOff className="size-3.5" aria-hidden="true" />
                                    ) : (
                                      <Eye className="size-3.5" aria-hidden="true" />
                                    )}
                                  </button>
                                )}
                              </div>
                              <label className="inline-flex h-8 items-center gap-1.5 px-1.5 text-[11px] text-muted-foreground cursor-pointer">
                                <Switch
                                  checked={row.isSecret}
                                  onCheckedChange={(checked) =>
                                    updateEnvRow(row.id, { isSecret: checked })
                                  }
                                />
                                <span>{ar ? "سري" : "Secret"}</span>
                              </label>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => removeEnvRow(row.id)}
                                aria-label={ar ? "حذف المتغير" : "Remove env var"}
                                className="size-8 text-destructive hover:text-destructive"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Expose toggle */}
                  <div className="flex items-center justify-between gap-3 rounded-lg border p-3.5">
                    <div className="space-y-0.5">
                      <Label htmlFor="wizard-expose-mcp" className="text-xs font-medium cursor-pointer">
                        {ar ? "إتاحة عبر خادم MyShell MCP" : "Expose via MyShell MCP"}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {ar
                          ? "تتيح للنماذج المتصلة استدعاء أدوات هذا الخادم المحلي فوراً."
                          : "Allows connected AI models to invoke tools exposed by this local binary."}
                      </p>
                    </div>
                    <Switch
                      id="wizard-expose-mcp"
                      checked={draft.exposeViaMcp}
                      onCheckedChange={(checked) => updateDraft("exposeViaMcp", checked)}
                    />
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="space-y-3 rounded-lg border bg-card p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-primary">
                        <Server className="size-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {draft.name || draft.command}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {slugifyServerName(draft.slug || draft.name) || "local-mcp-server"} ·{" "}
                          {draft.transport} · {device.name}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {ar ? "معاينة أمر التشغيل" : "Command Preview"}
                      </p>
                      <pre
                        dir="ltr"
                        className="overflow-x-auto rounded-md border bg-muted/30 px-3 py-2 font-mono text-xs text-foreground whitespace-pre-wrap break-all"
                      >
                        {previewCommand || "—"}
                      </pre>
                    </div>

                    <dl className="divide-y divide-border/60 text-xs">
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">{ar ? "الجهاز المستهدف" : "Target Device"}</dt>
                        <dd className="font-medium text-foreground">
                          {device.name} ({device.status})
                        </dd>
                      </div>
                      {draft.localPath.trim() && (
                        <div className="flex items-center justify-between gap-4 py-2">
                          <dt className="text-muted-foreground">{ar ? "مجلد العمل" : "Working Dir"}</dt>
                          <dd dir="ltr" className="truncate font-mono text-foreground">
                            {draft.localPath.trim()}
                          </dd>
                        </div>
                      )}
                      {showHttp && draft.httpPort.trim() && (
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">{ar ? "نقطة النهاية المحلية" : "Loopback Endpoint"}</dt>
                          <dd dir="ltr" className="font-mono text-foreground">
                            http://{draft.httpHost}:{draft.httpPort.trim()}
                            {draft.mcpEndpointPath.startsWith("/")
                              ? draft.mcpEndpointPath
                              : `/${draft.mcpEndpointPath}`}
                          </dd>
                        </div>
                      )}
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">{ar ? "متغيرات البيئة" : "Env Variables"}</dt>
                        <dd className="tabular-nums text-foreground">
                          {validEnvCount > 0
                            ? draft.env
                                .filter((r) => validateEnvKey(r.key))
                                .map((r) => `${r.key}${r.isSecret ? " (secret)" : ""}`)
                                .join(", ")
                            : ar
                              ? "لا يوجد"
                              : "None"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">{ar ? "إتاحة MyShell MCP" : "Expose via MCP"}</dt>
                        <dd className="font-medium text-foreground">
                          {draft.exposeViaMcp ? (ar ? "مفعّل" : "Enabled") : ar ? "معطّل" : "Off"} ·{" "}
                          <span className="font-mono">{draft.defaultRisk}</span>
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Optional Discover Immediately */}
                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/15 p-3.5">
                    <div className="space-y-0.5">
                      <Label
                        htmlFor="wizard-discover-now"
                        className={`text-xs font-medium ${isOnline ? "cursor-pointer" : "opacity-60"}`}
                      >
                        {ar
                          ? "اكتشاف الأدوات مباشرة بعد الربط"
                          : "Discover MCP tools right after linking"}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {isOnline
                          ? ar
                            ? "يشغّل فحصاً فورياً لأدوات الخادم عبر نفق الوكيل المتصل."
                            : "Runs an immediate tool discovery check over the online agent tunnel."
                          : ar
                            ? "الجهاز غير متصل حالياً؛ يمكنك اكتشاف الأدوات لاحقاً عند عودته للاتصال."
                            : "Device is offline; you can run tool discovery once the agent reconnects."}
                      </p>
                    </div>
                    <Switch
                      id="wizard-discover-now"
                      disabled={!isOnline}
                      checked={isOnline && discoverAfterLink}
                      onCheckedChange={setDiscoverAfterLink}
                    />
                  </div>
                </div>
              )}

              {stepError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {stepError}
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {!succeeded && (
          <DialogFooter className="flex flex-row items-center justify-between gap-2 sm:justify-between">
            <div>
              {step > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => {
                    setStepError(null);
                    setStep((prev) => (prev === 3 ? 2 : 1));
                  }}
                  className="gap-1.5"
                >
                  <BackIcon className="size-3.5" aria-hidden="true" />
                  <span>{ar ? "السابق" : "Back"}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={submitting}
                  onClick={onClose}
                >
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {step < 3 ? (
                <Button type="button" onClick={handleNext} className="gap-1.5">
                  <span>{ar ? "التالي" : "Next"}</span>
                  <NextIcon className="size-3.5" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleLink()}
                  className="gap-1.5"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      <span>{ar ? "جارٍ الربط..." : "Linking..."}</span>
                    </>
                  ) : (
                    <>
                      <Check className="size-4" aria-hidden="true" />
                      <span>{ar ? "ربط بالجهاز" : "Link to Device"}</span>
                    </>
                  )}
                </Button>
              )}
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
