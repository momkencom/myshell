"use client";

import * as React from "react";
import { FolderGit2, Globe, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFetch, useLocale } from "@/components/providers";

export function AllowedRootsSection() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [mode, setMode] = React.useState<"all" | "paths">("all");
  const [allowedRoots, setAllowedRoots] = React.useState<string[]>(["/app/applet", "/"]);
  const [newPathInput, setNewPathInput] = React.useState("");

  const fetchAllowedRoots = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch("/v1/policies/allowed-roots", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { allowedRoots?: string[]; mode?: "all" | "paths" };
      if (Array.isArray(data.allowedRoots)) {
        setAllowedRoots(data.allowedRoots);
      }
      if (data.mode === "all" || data.mode === "paths") {
        setMode(data.mode);
      }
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
    setSaving(true);
    try {
      const res = await authFetch("/v1/policies/allowed-roots", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, allowedRoots }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success(
        ar
          ? "تم تحديث إعدادات النطاقات المسموحة وتطبيقها على جميع الأجهزة المتصلة بنجاح."
          : "Allowed roots updated and applied to all connected devices successfully.",
      );
      await fetchAllowedRoots();
    } catch {
      toast.error(ar ? "تعذر حفظ إعدادات النطاقات." : "Could not save allowed roots settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddPath = () => {
    const trimmed = newPathInput.trim();
    if (!trimmed) return;
    if (allowedRoots.includes(trimmed)) {
      setNewPathInput("");
      return;
    }
    setAllowedRoots([...allowedRoots, trimmed]);
    setNewPathInput("");
  };

  const handleRemovePath = (index: number) => {
    setAllowedRoots(allowedRoots.filter((_, i) => i !== index));
  };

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
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-bold tracking-tight">
          {ar ? "إدارة النطاقات والمجلدات المسموحة (allowedRoots)" : "Allowed Roots & Workspace Paths"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {ar
            ? "تحكم في النطاقات ومجلدات التنمية المسموح بالوصول إليها عبر أدوات الملفات والطرفية لجميع الأجهزة."
            : "Control allowed filesystem roots and workspace development folders enforced across all device file and terminal tools."}
        </p>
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
              onClick={() => setMode("all")}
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
              onClick={() => setMode("paths")}
              className={`flex flex-col items-start gap-2 rounded-xl border p-4 text-start transition-all ${
                mode === "paths"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-input hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <FolderGit2 className="size-4 text-primary" aria-hidden="true" />
                <span>{ar ? "مجلدات تطور ومسارات مخصصة" : "Specific Development Folders"}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "يقيد العمل والوصول حصرياً ضمن مسارات المجلدات المحددة أدناه ومسار المشروع."
                  : "Strictly confines operations to the explicitly defined path roots and project directory below."}
              </p>
            </button>
          </div>

          {mode === "paths" && (
            <div className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {ar ? "إضافة مسار مخصص جديد" : "Add custom allowed root path"}
                </Label>
                <div className="flex gap-2">
                  <Input
                    dir="ltr"
                    value={newPathInput}
                    onChange={(e) => setNewPathInput(e.target.value)}
                    placeholder="/app/applet or /srv/workspace"
                    className="font-mono text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddPath();
                      }
                    }}
                  />
                  <Button type="button" variant="secondary" onClick={handleAddPath}>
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
                    <div key={pathItem + idx} className="flex items-center justify-between px-3.5 py-2.5">
                      <code dir="ltr" className="font-mono text-xs">
                        {pathItem}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemovePath(idx)}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                  {allowedRoots.length === 0 && (
                    <p className="p-4 text-center text-xs text-muted-foreground">
                      {ar ? "لا توجد مسارات مخصصة مضافة." : "No custom roots defined."}
                    </p>
                  )}
                </div>
              </div>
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
    </div>
  );
}
