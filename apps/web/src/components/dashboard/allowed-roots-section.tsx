"use client";

import * as React from "react";
import Link from "next/link";
import type { DeviceRecord } from "@myshell/contracts";
import {
  AlertTriangle,
  ExternalLink,
  FolderGit2,
  Globe,
  Laptop,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFetch, useLocale } from "@/components/providers";

const PRESET_PATHS = ["/app/applet", "/srv", "/home", "/tmp", "/var/log"] as const;
const WINDOWS_ABS_PATTERN = /^[a-zA-Z]:[\\/]/;
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;

function validateClientPath(raw: string, ar: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return ar ? "يرجى إدخال مسار صالح." : "Please enter a valid path.";
  }
  if (trimmed.length > 512 || CONTROL_CHAR_PATTERN.test(trimmed)) {
    return ar
      ? "المسار يحتوي على أحرف غير مسموحة أو يتجاوز الطول الأقصى."
      : "Path contains invalid characters or exceeds maximum length.";
  }
  const lower = trimmed.toLowerCase();
  if (lower === "/" || lower === "*" || lower === "all" || lower === "root" || /^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return ar
      ? "لاستخدام الوصول الكامل اختر وضع 'السماح بالكل' بالأعلى."
      : "Select the 'Allow All' mode above to grant root-level access.";
  }
  if (!trimmed.startsWith("/") && !WINDOWS_ABS_PATTERN.test(trimmed)) {
    return ar
      ? "يجب أن يكون المسار مطلقاً (مثال: /app/applet أو C:/workspace)."
      : "Path must be absolute (for example: /app/applet or C:/workspace).";
  }
  if (trimmed.split(/[\\/]/).includes("..")) {
    return ar
      ? "لا يُسمح بمقاطع التنقل النسبي (..) داخل المسار."
      : "Relative traversal segments (..) are not allowed in root paths.";
  }
  return null;
}

function normalizeClientPath(raw: string): string {
  const trimmed = raw.trim().replaceAll("\\", "/").replace(/\/+/g, "/");
  return trimmed.length > 1 && trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

interface AllowedRootsSectionProps {
  devices?: DeviceRecord[];
  onUpdated?: () => void | Promise<void>;
}

export function AllowedRootsSection({ devices, onUpdated }: AllowedRootsSectionProps = {}) {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [mode, setMode] = React.useState<"all" | "paths">("all");
  const [allowedRoots, setAllowedRoots] = React.useState<string[]>([]);
  const [appliedPaths, setAppliedPaths] = React.useState<string[]>([]);
  const [devicesCount, setDevicesCount] = React.useState<number>(devices?.length ?? 0);
  const [newPathInput, setNewPathInput] = React.useState("");
  const [validationError, setValidationError] = React.useState<string | null>(null);

  const fetchAllowedRoots = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch("/v1/policies/allowed-roots", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as {
        allowedRoots?: string[];
        mode?: "all" | "paths";
        appliedPaths?: string[];
        devicesCount?: number;
      };
      if (Array.isArray(data.allowedRoots)) {
        setAllowedRoots(data.allowedRoots);
      }
      if (data.mode === "all" || data.mode === "paths") {
        setMode(data.mode);
      }
      if (Array.isArray(data.appliedPaths)) {
        setAppliedPaths(data.appliedPaths);
      }
      if (typeof data.devicesCount === "number") {
        setDevicesCount(data.devicesCount);
      }
      setValidationError(null);
    } catch {
      toast.error(ar ? "تعذر تحميل إعدادات النطاقات المسموحة." : "Could not load allowed roots settings.");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void fetchAllowedRoots();
  }, [fetchAllowedRoots]);

  const handleSave = async () => {
    if (mode === "paths") {
      if (allowedRoots.length === 0) {
        setValidationError(
          ar
            ? "أضف مساراً واحداً على الأقل في وضع المجلدات المخصصة."
            : "Add at least one folder path when using Specific Development Folders mode.",
        );
        return;
      }
      for (const entry of allowedRoots) {
        const err = validateClientPath(entry, ar);
        if (err) {
          setValidationError(`${entry}: ${err}`);
          return;
        }
      }
    }
    setValidationError(null);
    setSaving(true);
    try {
      const res = await authFetch("/v1/policies/allowed-roots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, allowedRoots }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        const msg = errData.error ?? (ar ? "تعذر حفظ الإعدادات." : "Could not save allowed roots settings.");
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      toast.success(
        ar
          ? "تم تحديث إعدادات النطاقات المسموحة وتطبيقها على جميع الأجهزة المتصلة بنجاح."
          : "Allowed roots updated and applied to all connected devices successfully.",
      );
      await fetchAllowedRoots();
      await onUpdated?.();
    } catch {
      toast.error(ar ? "تعذر حفظ إعدادات النطاقات." : "Could not save allowed roots settings.");
    } finally {
      setSaving(false);
    }
  };

  const addValidatedPath = (raw: string) => {
    const err = validateClientPath(raw, ar);
    if (err) {
      setValidationError(err);
      return;
    }
    const normalized = normalizeClientPath(raw);
    setValidationError(null);
    if (allowedRoots.includes(normalized)) {
      setNewPathInput("");
      return;
    }
    setAllowedRoots([...allowedRoots, normalized]);
    setNewPathInput("");
  };

  const handleRemovePath = (index: number) => {
    setValidationError(null);
    setAllowedRoots(allowedRoots.filter((_, i) => i !== index));
  };

  const effectiveDeviceCount = devices ? devices.length : devicesCount;

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-10 w-48 rounded-lg border bg-muted/40 animate-pulse" />
        <div className="h-64 rounded-xl border bg-muted/40 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-bold tracking-tight">
            {ar ? "إدارة النطاقات والمجلدات المسموحة (allowedRoots)" : "Allowed Roots & Workspace Paths"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {ar
              ? "تحكم في النطاقات ومجلدات التطوير المسموح بالوصول إليها عبر أدوات الملفات والطرفية لجميع الأجهزة."
              : "Control allowed filesystem roots and workspace development folders enforced across all device file and terminal tools."}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Laptop className="size-3.5" aria-hidden="true" />
          <span>
            {ar
              ? `مُطبّق على ${effectiveDeviceCount} جهاز`
              : `Applied to ${effectiveDeviceCount} device${effectiveDeviceCount === 1 ? "" : "s"}`}
          </span>
        </div>
      </div>

      <Card className="shadow-none py-5">
        <CardHeader className="px-5 pb-3">
          <CardTitle className="text-base font-semibold">
            {ar ? "وضع النطاق والوصول" : "Access Mode & Scope"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6 px-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setMode("all");
                setValidationError(null);
              }}
              className={`flex flex-col items-start gap-2 rounded-xl border p-4 text-start transition-all ${
                mode === "all"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-input hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <Globe className="size-4 text-primary" aria-hidden="true" />
                <span>{ar ? "السماح بالكل ('all' / جذر النظام)" : "Allow All ('all' / Root)"}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "يسمح بالوصول الكامل لجميع المسارات والمجلدات عبر أدوات الملفات والطرفية."
                  : "Allows unrestricted filesystem and terminal access across all folders and volumes."}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setMode("paths");
                setValidationError(null);
              }}
              className={`flex flex-col items-start gap-2 rounded-xl border p-4 text-start transition-all ${
                mode === "paths"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-input hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <FolderGit2 className="size-4 text-primary" aria-hidden="true" />
                <span>{ar ? "مجلدات تطوير ومسارات مخصصة" : "Specific Development Folders"}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "يقيد العمل والوصول حصرياً ضمن مسارات المجلدات المحددة أدناه."
                  : "Strictly confines operations to the explicitly defined path roots listed below."}
              </p>
            </button>
          </div>

          {mode === "all" && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {ar
                    ? "تحذير: وضع الوصول الكامل مفعل"
                    : "Warning: Unrestricted Root Access Enabled"}
                </p>
                <p>
                  {ar
                    ? "يسمح هذا الوضع لأدوات الملفات والطرفية بالوصول إلى كامل نظام الملفات (/) على جميع الأجهزة المتصلة. يُنصح باستخدام مجلدات تطوير مخصصة في بيئات الإنتاج."
                    : "This mode allows filesystem and terminal MCP tools to access the entire root filesystem (/) across connected devices. Restrict to specific folders for tighter isolation."}
                </p>
              </div>
            </div>
          )}

          {mode === "paths" && (
            <div className="space-y-4 pt-2">
              <div className="space-y-2">
                <Label className="text-xs font-medium">
                  {ar ? "إضافة سريعة لمجلدات التطوير الشائعة" : "Quick-add workspace presets"}
                </Label>
                <div className="flex flex-wrap gap-2">
                  {PRESET_PATHS.map((preset) => {
                    const exists = allowedRoots.includes(preset);
                    return (
                      <Button
                        key={preset}
                        type="button"
                        variant={exists ? "secondary" : "outline"}
                        size="sm"
                        disabled={exists}
                        onClick={() => addValidatedPath(preset)}
                        className="font-mono text-xs"
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span dir="ltr">{preset}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {ar ? "إضافة مسار مخصص جديد" : "Add custom allowed root path"}
                </Label>
                <div className="flex gap-2">
                  <Input
                    dir="ltr"
                    value={newPathInput}
                    onChange={(e) => {
                      setNewPathInput(e.target.value);
                      if (validationError) setValidationError(null);
                    }}
                    placeholder="/app/applet or /srv/workspace"
                    className="font-mono text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addValidatedPath(newPathInput);
                      }
                    }}
                  />
                  <Button type="button" variant="secondary" onClick={() => addValidatedPath(newPathInput)}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>{ar ? "إضافة" : "Add"}</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs font-medium">
                  {ar ? "المسارات المسموحة الحالية" : "Current allowed roots list"}
                </Label>
                <div className="divide-y rounded-lg border">
                  {allowedRoots.map((pathItem, idx) => (
                    <div key={`${pathItem}-${idx}`} className="flex items-center justify-between px-3.5 py-2.5">
                      <code dir="ltr" className="font-mono text-xs">
                        {pathItem}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={ar ? `إزالة ${pathItem}` : `Remove ${pathItem}`}
                        onClick={() => handleRemovePath(idx)}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                  {allowedRoots.length === 0 && (
                    <p className="p-4 text-center text-xs text-muted-foreground">
                      {ar
                        ? "لا توجد مسارات مخصصة مضافة. أضف مساراً واحداً على الأقل قبل الحفظ."
                        : "No custom roots defined. Add at least one path before saving."}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {validationError && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {validationError}
            </p>
          )}

          {appliedPaths.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <span>{ar ? "النطاق الفعلي المحفوظ: " : "Active saved scope: "}</span>
              <code dir="ltr" className="font-mono text-foreground">
                {appliedPaths.join(", ")}
              </code>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => void fetchAllowedRoots()} disabled={saving}>
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>{ar ? "إعادة تحميل" : "Reload"}</span>
            </Button>
            <Button type="button" onClick={() => void handleSave()} disabled={saving}>
              <Save className="size-4" aria-hidden="true" />
              <span>{ar ? "حفظ وتطبيق على الأجهزة" : "Save & Apply to Fleet"}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {devices && devices.length > 0 && (
        <Card className="shadow-none py-5">
          <CardHeader className="px-5 pb-3">
            <CardTitle className="text-base font-semibold">
              {ar ? "سياسات الأجهزة المتصلة" : "Connected Device Policies"}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5">
            <div className="divide-y rounded-lg border">
              {devices.map((device) => (
                <div
                  key={device.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">{device.name}</p>
                    <code dir="ltr" className="font-mono text-muted-foreground">
                      {(device.policy?.allowedPaths ?? []).join(", ") || (ar ? "بدون مسارات" : "none")}
                    </code>
                  </div>
                  <Link
                    href={`/devices/${encodeURIComponent(device.id)}/policy`}
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    <span>{ar ? "تخصيص" : "Customize"}</span>
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </Link>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
