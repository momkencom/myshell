"use client";

import * as React from "react";
import type {
  DeviceRecord,
  MarketplaceInstallMode,
  MarketplaceItemType,
  MarketplaceLocalConfig,
  MarketplaceLocalTransport,
  OperationRisk,
} from "@myshell/contracts";
import { AlertTriangle, Check, CheckCircle2, Laptop, Loader2, Server, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import type { MarketplaceApp } from "@/components/dashboard/app-detail-sheet";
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

interface MarketplaceInstallDialogProps {
  app: MarketplaceApp | null;
  devices: DeviceRecord[];
  defaultDeviceId?: string;
  lockDevice?: boolean;
  onClose: () => void;
  onInstalled: (deviceId: string, appId?: string) => Promise<void> | void;
}

const ITEM_TYPE_LABEL: Record<MarketplaceItemType, { en: string; ar: string }> = {
  agent: { en: "Agent", ar: "وكيل" },
  "mcp-server": { en: "MCP Server", ar: "خادم MCP" },
  skill: { en: "Skill", ar: "مهارة" },
  extension: { en: "Extension", ar: "إضافة" },
};

const INSTALL_MODE_LABEL: Record<MarketplaceInstallMode, { en: string; ar: string }> = {
  "local-device": { en: "Local Device", ar: "محلي على الجهاز" },
  "remote-mcp": { en: "Remote MCP", ar: "خدمة MCP بعيدة" },
  "agent-bundle": { en: "Agent Bundle", ar: "حزمة وكيل" },
  "skill-bundle": { en: "Skill Bundle", ar: "حزمة مهارة" },
};

export function MarketplaceInstallDialog({
  app,
  devices,
  defaultDeviceId,
  lockDevice = false,
  onClose,
  onInstalled,
}: MarketplaceInstallDialogProps) {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const activeDevices = React.useMemo(
    () => devices.filter((d) => d.status !== "revoked"),
    [devices],
  );

  const [deviceId, setDeviceId] = React.useState("");
  const [endpointUrl, setEndpointUrl] = React.useState("");
  const [exposeViaMcp, setExposeViaMcp] = React.useState(true);
  const [defaultRisk, setDefaultRisk] = React.useState<OperationRisk>("read");

  // Local device MCP config fields
  const [transport, setTransport] = React.useState<MarketplaceLocalTransport>("stdio-mcp");
  const [command, setCommand] = React.useState("");
  const [argsText, setArgsText] = React.useState("");
  const [localPath, setLocalPath] = React.useState("");
  const [httpPort, setHttpPort] = React.useState("");
  const [healthPath, setHealthPath] = React.useState("/health");
  const [mcpPath, setMcpPath] = React.useState("/mcp");

  // Prompt overrides for agents / skills
  const [promptOverrides, setPromptOverrides] = React.useState<Record<string, string>>({});
  const [installPhase, setInstallPhase] = React.useState<"idle" | "installing" | "success">("idle");
  const closeTimerRef = React.useRef<number | null>(null);
  const submitting = installPhase === "installing";
  const succeeded = installPhase === "success";

  React.useEffect(() => {
    if (!app) return;
    const preferred =
      defaultDeviceId && activeDevices.some((d) => d.id === defaultDeviceId)
        ? defaultDeviceId
        : activeDevices.find((d) => d.status === "online")?.id ?? activeDevices[0]?.id ?? "";
    setDeviceId(preferred);
    setEndpointUrl(app.defaultBaseUrl ?? "");
    setExposeViaMcp(true);
    setDefaultRisk(app.itemType === "mcp-server" && app.installMode === "local-device" ? "write" : "read");

    const lc = app.localConfig;
    setTransport(lc?.transport ?? "stdio-mcp");
    setCommand(lc?.command ?? "");
    setArgsText(Array.isArray(lc?.args) ? lc.args.join("\n") : "");
    setLocalPath(lc?.localPath ?? "");
    setHttpPort(lc?.httpPort ? String(lc.httpPort) : "");
    setHealthPath(lc?.healthPath ?? "/health");
    setMcpPath(lc?.mcpEndpointPath ?? "/mcp");
    setPromptOverrides({});
    setInstallPhase("idle");
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [app, defaultDeviceId, activeDevices]);

  React.useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  if (!app) return null;

  const itemType = app.itemType ?? "mcp-server";
  const installMode = app.installMode ?? "remote-mcp";
  const isLocal = installMode === "local-device";
  const isRemote = installMode === "remote-mcp";
  const isPromptOrAgent = itemType === "agent" || itemType === "skill";
  const prompts = app.prompts ?? [];
  const resources = app.resources ?? [];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deviceId) {
      toast.error(isAr ? "يجب اختيار جهاز واحد لتثبيت هذا العنصر." : "Select a target device to install this item.");
      return;
    }

    let localConfig: MarketplaceLocalConfig | undefined;
    if (isLocal) {
      const parsedPort = Number(httpPort.trim());
      const args = argsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      localConfig = {
        ...(app.localConfig ?? {}),
        transport,
        ...(command.trim() ? { command: command.trim() } : {}),
        ...(args.length > 0 ? { args } : {}),
        ...(localPath.trim() ? { localPath: localPath.trim() } : {}),
        ...(Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535
          ? { httpPort: Math.floor(parsedPort) }
          : {}),
        ...(healthPath.trim() ? { healthPath: healthPath.trim() } : {}),
        ...(mcpPath.trim() ? { mcpEndpointPath: mcpPath.trim() } : {}),
      };
    }

    const cleanedOverrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(promptOverrides)) {
      if (v.trim()) cleanedOverrides[k] = v.trim();
    }

    const targetName = activeDevices.find((d) => d.id === deviceId)?.name ?? deviceId;
    const toastId = toast.loading(
      isAr
        ? `جارٍ تثبيت "${app.name}" على "${targetName}"...`
        : `Installing "${app.name}" on ${targetName}...`,
      {
        description: isAr
          ? isLocal
            ? "يتم تجهيز إعدادات خادم MCP المحلي وربطها بالجهاز."
            : "يتم ربط العنصر وإتاحته عبر خادم MyShell MCP."
          : isLocal
            ? "Saving local MCP configuration and attaching to device."
            : "Attaching item and syncing MyShell MCP capabilities.",
      },
    );

    setInstallPhase("installing");
    try {
      const res = await authFetch(`/v1/apps/${encodeURIComponent(app.id)}/install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          ...(endpointUrl.trim() ? { endpointUrl: endpointUrl.trim() } : {}),
          ...(localConfig ? { localConfig } : {}),
          exposeViaMcp,
          defaultRisk,
          ...(Object.keys(cleanedOverrides).length > 0 ? { promptOverrides: cleanedOverrides } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setInstallPhase("idle");
        toast.error(
          data.error === "device-not-found"
            ? isAr
              ? "الجهاز المحدد غير موجود."
              : "Selected device was not found."
            : data.error === "device-id-required"
              ? isAr
                ? "اختيار جهاز واحد مطلوب لكل تثبيت."
                : "Choosing one device is required for every installation."
              : data.error ?? (isAr ? "تعذر تثبيت العنصر." : "Could not install item."),
          { id: toastId },
        );
        return;
      }

      setInstallPhase("success");
      toast.success(
        isAr
          ? `تم تثبيت "${app.name}" على الجهاز "${targetName}"`
          : `Installed "${app.name}" on ${targetName}`,
        {
          id: toastId,
          duration: 4500,
          description: exposeViaMcp
            ? isAr
              ? "متاح الآن للنماذج عبر خادم MyShell MCP."
              : "Now exposed to AI models via MyShell MCP."
            : isAr
              ? "تم الربط بالجهاز بدون إتاحة عبر MCP."
              : "Attached to device (MCP exposure turned off).",
        },
      );
      await onInstalled(deviceId, app.id);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, 700);
    } catch {
      setInstallPhase("idle");
      toast.error(
        isAr ? "تعذر الاتصال بالخادم." : "Unable to reach the server.",
        { id: toastId },
      );
    }
  };

  const selectedDeviceName = activeDevices.find((d) => d.id === deviceId)?.name ?? deviceId;

  return (
    <Dialog open={Boolean(app)} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto" dir={dir}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            {isLocal ? (
              <Server className="size-4 text-primary shrink-0" aria-hidden="true" />
            ) : isPromptOrAgent ? (
              <Sparkles className="size-4 text-primary shrink-0" aria-hidden="true" />
            ) : (
              <Laptop className="size-4 text-primary shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">
              {isAr ? `تثبيت ${app.name}` : `Install ${app.name}`}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            <span>{isAr ? ITEM_TYPE_LABEL[itemType].ar : ITEM_TYPE_LABEL[itemType].en}</span>
            <span aria-hidden="true"> · </span>
            <span>{isAr ? INSTALL_MODE_LABEL[installMode].ar : INSTALL_MODE_LABEL[installMode].en}</span>
            {(app.actionsCount ?? 0) > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">
                  {app.actionsCount} {isAr ? "أداة" : "tools"}
                </span>
              </>
            )}
            {prompts.length > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">
                  {prompts.length} {isAr ? "أمر" : "prompts"}
                </span>
              </>
            )}
            {resources.length > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">
                  {resources.length} {isAr ? "مورد" : "resources"}
                </span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <AnimatePresence mode="wait">
          {succeeded ? (
            <motion.div
              key="install-success"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98 }}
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
                  {isAr ? "تم التثبيت بنجاح" : "Installed successfully"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {isAr
                    ? `تم إرفاق "${app.name}" بالجهاز "${selectedDeviceName}".`
                    : `"${app.name}" is now attached to ${selectedDeviceName}.`}
                </p>
              </div>
              {exposeViaMcp && (
                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {isAr
                    ? "متاح الآن عبر خادم MyShell MCP"
                    : "Exposed via MyShell MCP"}
                </p>
              )}
            </motion.div>
          ) : (
            <motion.form
              key="install-form"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4"
            >
              {/* Animated Installing Progress Banner */}
              <AnimatePresence>
                {submitting && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                    role="status"
                    aria-live="polite"
                  >
                    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
                        <span className="truncate">
                          {isAr
                            ? `جارٍ التثبيت على "${selectedDeviceName}"...`
                            : `Attaching to ${selectedDeviceName}...`}
                        </span>
                      </div>
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
                        <motion.div
                          className="absolute inset-y-0 w-1/3 rounded-full bg-primary"
                          initial={{ x: "-100%" }}
                          animate={{ x: "300%" }}
                          transition={{ repeat: Number.POSITIVE_INFINITY, duration: 1.15, ease: "easeInOut" }}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Mandatory single-device selector */}
              <div className={`space-y-1.5 transition-opacity ${submitting ? "pointer-events-none opacity-60" : ""}`}>
                <Label htmlFor="mkt-install-device" className="text-xs font-medium">
                  {isAr ? "الجهاز المستهدف (مطلوب) *" : "Target Device (required) *"}
                </Label>
            {activeDevices.length === 0 ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>
                  {isAr
                    ? "لا توجد أجهزة نشطة. أضف جهازاً أولاً من صفحة الأجهزة قبل تثبيت عناصر السوق."
                    : "No active devices available. Pair a device first before installing Marketplace items."}
                </span>
              </div>
            ) : (
              <Select
                value={deviceId}
                disabled={lockDevice}
                onValueChange={setDeviceId}
              >
                <SelectTrigger id="mkt-install-device" className="min-h-10 w-full">
                  <SelectValue placeholder={isAr ? "اختر جهازاً واحداً" : "Select one device"} />
                </SelectTrigger>
                <SelectContent>
                  {activeDevices.map((dev) => (
                    <SelectItem key={dev.id} value={dev.id}>
                      <span className="flex items-center gap-2">
                        <span>{dev.name}</span>
                        <span className="text-[11px] text-muted-foreground">
                          ({dev.status === "online" ? (isAr ? "متصل" : "online") : (isAr ? "غير متصل" : "offline")})
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Local Device MCP Config */}
          {isLocal && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
              <p className="text-xs font-medium text-foreground">
                {isAr ? "إعداد خادم MCP المحلي على الجهاز" : "Local MCP Server Configuration"}
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="mkt-local-transport" className="text-xs">
                    {isAr ? "نوع الاتصال" : "Transport"}
                  </Label>
                  <Select
                    value={transport}
                    onValueChange={(v) => setTransport(v as MarketplaceLocalTransport)}
                  >
                    <SelectTrigger id="mkt-local-transport" className="min-h-9 w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="stdio-mcp">stdio-mcp</SelectItem>
                      <SelectItem value="http-mcp">http-mcp</SelectItem>
                      <SelectItem value="dual-http-mcp">dual-http-mcp</SelectItem>
                      <SelectItem value="local-http">local-http</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mkt-local-port" className="text-xs">
                    {isAr ? "المنفذ المحلي (اختياري)" : "Local Port (optional)"}
                  </Label>
                  <Input
                    id="mkt-local-port"
                    dir="ltr"
                    type="number"
                    min={1}
                    max={65535}
                    value={httpPort}
                    onChange={(e) => setHttpPort(e.target.value)}
                    placeholder="8888"
                    className="min-h-9 bg-background font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mkt-local-command" className="text-xs">
                  {isAr ? "أمر التشغيل" : "Command"}
                </Label>
                <Input
                  id="mkt-local-command"
                  dir="ltr"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="/opt/HexStrike-AI/hexstrike-env/bin/python"
                  className="min-h-9 bg-background font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mkt-local-args" className="text-xs">
                  {isAr ? "المعاملات (سطر لكل معامل)" : "Arguments (one per line)"}
                </Label>
                <textarea
                  id="mkt-local-args"
                  dir="ltr"
                  rows={3}
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder={"/opt/HexStrike-AI/hexstrike_mcp.py\n--server\nhttp://127.0.0.1:8888"}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="mkt-local-path" className="text-xs">
                    {isAr ? "المسار المحلي (اختياري)" : "Local Path (optional)"}
                  </Label>
                  <Input
                    id="mkt-local-path"
                    dir="ltr"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder="/opt/HexStrike-AI"
                    className="min-h-9 bg-background font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mkt-local-mcp-path" className="text-xs">
                    {isAr ? "مسار MCP / Health" : "MCP Path"}
                  </Label>
                  <Input
                    id="mkt-local-mcp-path"
                    dir="ltr"
                    value={mcpPath}
                    onChange={(e) => setMcpPath(e.target.value)}
                    placeholder="/mcp"
                    className="min-h-9 bg-background font-mono text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Remote MCP Endpoint Override */}
          {isRemote && (
            <div className="space-y-1.5">
              <Label htmlFor="mkt-remote-url" className="text-xs font-medium">
                {isAr ? "رابط خدمة MCP البعيدة" : "Remote MCP Endpoint URL"}
              </Label>
              <Input
                id="mkt-remote-url"
                dir="ltr"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://api.example.com/mcp"
                className="min-h-10 font-mono text-xs"
              />
            </div>
          )}

          {/* Agent / Skill Instructions Preview */}
          {app.instructionsMarkdown && (
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">
                {isAr ? "تعليمات التشغيل (تُعرض كمورد MCP)" : "Instructions (exposed as MCP resource)"}
              </Label>
              <pre
                dir="ltr"
                className="max-h-36 overflow-y-auto rounded-lg border bg-muted/30 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
              >
                {app.instructionsMarkdown}
              </pre>
            </div>
          )}

          {/* Prompt Template Overrides */}
          {prompts.length > 0 && (
            <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3.5">
              <p className="text-xs font-medium text-foreground">
                {isAr
                  ? `قوالب الأوامر (${prompts.length}) — اختياري لتخصيص النص`
                  : `MCP Prompt Templates (${prompts.length}) — optional overrides`}
              </p>
              {prompts.slice(0, 3).map((prompt) => (
                <div key={prompt.name} className="space-y-1">
                  <Label htmlFor={`prompt-ov-${prompt.name}`} className="font-mono text-[11px] text-muted-foreground">
                    {prompt.name}
                  </Label>
                  <textarea
                    id={`prompt-ov-${prompt.name}`}
                    rows={2}
                    value={promptOverrides[prompt.name] ?? ""}
                    onChange={(e) =>
                      setPromptOverrides((prev) => ({ ...prev, [prompt.name]: e.target.value }))
                    }
                    placeholder={prompt.template.slice(0, 140)}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] outline-none focus-visible:border-ring"
                  />
                </div>
              ))}
            </div>
          )}

          {/* MCP Exposure & Risk */}
          <div className="grid gap-3 rounded-lg border p-3.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="mkt-expose-mcp" className="text-xs font-medium cursor-pointer">
                  {isAr ? "إتاحة عبر خادم MyShell MCP" : "Expose via MyShell MCP"}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {isAr ? "الأدوات، الأوامر، والموارد" : "Tools, prompts & resources"}
                </p>
              </div>
              <Switch
                id="mkt-expose-mcp"
                checked={exposeViaMcp}
                onCheckedChange={setExposeViaMcp}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mkt-default-risk" className="text-xs font-medium">
                {isAr ? "مستوى الخطورة الافتراضي" : "Default Risk Tier"}
              </Label>
              <Select value={defaultRisk} onValueChange={(v) => setDefaultRisk(v as OperationRisk)}>
                <SelectTrigger id="mkt-default-risk" className="min-h-9 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="read">{isAr ? "قراءة (read)" : "read"}</SelectItem>
                  <SelectItem value="write">{isAr ? "كتابة (write)" : "write"}</SelectItem>
                  <SelectItem value="destructive">{isAr ? "حذف / خطر (destructive)" : "destructive"}</SelectItem>
                  <SelectItem value="privileged">{isAr ? "صلاحيات عليا (privileged)" : "privileged"}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="submit" disabled={submitting || !deviceId || activeDevices.length === 0}>
              {submitting ? (
                <motion.span
                  initial={{ opacity: 0.7 }}
                  animate={{ opacity: 1 }}
                  className="inline-flex items-center gap-2"
                >
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>{isAr ? "جارٍ التثبيت..." : "Installing..."}</span>
                </motion.span>
              ) : (
                <>
                  <Check className="size-4" aria-hidden="true" />
                  <span>{isAr ? "تثبيت على الجهاز" : "Attach to Device"}</span>
                </>
              )}
            </Button>
          </DialogFooter>
            </motion.form>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
