"use client";

import * as React from "react";
import type {
  DeviceRecord,
  Platform,
  SshAuthType,
  SshConnectionRecord,
} from "@myshell/contracts";
import {
  CheckCircle2,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

interface SshConnectionsSectionProps {
  devices: DeviceRecord[];
  onDevicesChanged?: (() => Promise<void> | void) | undefined;
  preselectedDeviceId?: string | undefined;
}

interface SshFormState {
  id?: string;
  name: string;
  host: string;
  port: string;
  username: string;
  authType: SshAuthType;
  secret: string;
  passphrase: string;
  deviceId: string;
  platform: Platform;
}

const EMPTY_FORM: SshFormState = {
  name: "",
  host: "",
  port: "22",
  username: "root",
  authType: "password",
  secret: "",
  passphrase: "",
  deviceId: "",
  platform: "linux",
};

export function SshConnectionsSection({
  devices,
  preselectedDeviceId,
}: SshConnectionsSectionProps) {
  const { locale } = useLocale();
  const isAr = locale === "ar";

  const [connections, setConnections] = React.useState<SshConnectionRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState<SshFormState>(EMPTY_FORM);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);



  const loadConnections = React.useCallback(async () => {
    try {
      const res = await authFetch("/v1/ssh-connections", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { connections?: SshConnectionRecord[] };
      setConnections(Array.isArray(data.connections) ? data.connections : []);
    } catch {
      toast.error(isAr ? "تعذر تحميل اتصالات SSH المحفوظة." : "Could not load saved SSH connections.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const openCreateDialog = () => {
    setForm({
      ...EMPTY_FORM,
      deviceId: preselectedDeviceId ?? "",
    });
    setDialogOpen(true);
  };

  const openEditDialog = (conn: SshConnectionRecord) => {
    setForm({
      id: conn.id,
      name: conn.name,
      host: conn.host,
      port: String(conn.port),
      username: conn.username,
      authType: conn.authType,
      secret: "",
      passphrase: "",
      deviceId: conn.deviceId ?? "",
      platform: conn.platform,
    });
    setDialogOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const isEdit = Boolean(form.id);
    if (!form.host.trim() || !form.username.trim()) {
      toast.error(isAr ? "يرجى إدخال المضيف واسم المستخدم." : "Host and username are required.");
      return;
    }
    if (!isEdit && !form.secret.trim()) {
      toast.error(
        isAr
          ? form.authType === "private-key"
            ? "يرجى إدخال المفتاح الخاص SSH."
            : "يرجى إدخال كلمة مرور SSH."
          : form.authType === "private-key"
            ? "SSH private key is required."
            : "SSH password is required.",
      );
      return;
    }
    const portNum = Number.parseInt(form.port, 10);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      toast.error(isAr ? "رقم المنفذ يجب أن يكون بين 1 و 65535." : "Port must be between 1 and 65535.");
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim() || `${form.username.trim()}@${form.host.trim()}`,
        host: form.host.trim(),
        port: portNum,
        username: form.username.trim(),
        authType: form.authType,
        platform: form.platform,
        deviceId: form.deviceId.trim() || null,
      };
      if (form.secret.trim()) payload.secret = form.secret.trim();
      if (form.passphrase.trim()) payload.passphrase = form.passphrase.trim();

      const res = await authFetch(
        isEdit ? `/v1/ssh-connections/${encodeURIComponent(form.id!)}` : "/v1/ssh-connections",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        connection?: SshConnectionRecord;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || "save-failed");
      }
      toast.success(
        isEdit
          ? isAr
            ? "تم تحديث اتصال SSH المشفّر"
            : "Encrypted SSH connection updated"
          : isAr
            ? "تم حفظ اتصال SSH بتشفير AES-256-GCM"
            : "SSH connection saved with AES-256-GCM encryption",
      );
      setDialogOpen(false);
      await loadConnections();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isAr ? "فشل حفظ اتصال SSH" : "Failed to save SSH connection");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await authFetch(`/v1/ssh-connections/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("delete-failed");
      setConfirmDeleteId(null);
      setConnections((prev) => prev.filter((item) => item.id !== id));
      toast.success(isAr ? "تم حذف اتصال SSH" : "SSH connection deleted");
    } catch {
      toast.error(isAr ? "تعذر حذف اتصال SSH" : "Could not delete SSH connection");
    }
  };

  const statusIndicator = (status: SshConnectionRecord["lastStatus"]) => {
    switch (status) {
      case "success":
      case "connected":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {status === "connected"
                ? isAr
                  ? "متصل"
                  : "Connected"
                : isAr
                  ? "مكتمل"
                  : "Ready"}
            </span>
          </span>
        );
      case "error":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
            <XCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{isAr ? "خطأ" : "Error"}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Server className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{isAr ? "محفوظ" : "Saved"}</span>
          </span>
        );
    }
  };

  return (
    <Card className="gap-4 py-5 shadow-none">
      <CardHeader className="px-5 pb-0">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Terminal className="size-4 text-primary shrink-0" aria-hidden="true" />
              <CardTitle className="text-base">
                {isAr
                  ? "الاتصالات المحفوظة عبر SSH (تثبيت، إصلاح وترقية تلقائية)"
                  : "SSH Agent Provisioning & Fleet Repair"}
              </CardTitle>
            </div>
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "احفظ بيانات اتصال SSH بشكل مشفّر لإدارتها وإعادة استخدامها."
                : "Save encrypted SSH credentials to manage and reuse trusted server connections."}
            </p>
          </div>
          <Button
            type="button"
            onClick={openCreateDialog}
            className="min-h-[40px] gap-2 shrink-0 whitespace-nowrap"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{isAr ? "إضافة اتصال SSH" : "Add SSH host"}</span>
          </Button>
        </div>

      </CardHeader>

      <CardContent className="px-5">
        {loading ? (
          <div className="py-6 text-xs text-muted-foreground">
            {isAr ? "جارٍ تحميل اتصالات SSH..." : "Loading saved SSH connections..."}
          </div>
        ) : connections.length === 0 ? (
          <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-dashed p-5 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {isAr ? "لا توجد اتصالات SSH محفوظة بعد" : "No saved SSH connections yet"}
              </p>
              <p className="text-xs text-muted-foreground">
                {isAr
                  ? "أضف اتصال SSH لحفظ بياناته المشفّرة وإدارته لاحقاً."
                  : "Add an SSH connection to securely save and manage its credentials."}
              </p>
            </div>
            <Button type="button" variant="outline" onClick={openCreateDialog} className="min-h-[40px] shrink-0 whitespace-nowrap">
              <Plus className="size-4 me-1.5" aria-hidden="true" />
              {isAr ? "إضافة أول خادم" : "Add first SSH host"}
            </Button>
          </div>
        ) : (
          <div className="divide-y rounded-lg border">
            {connections.map((conn) => {
              const linkedDevice = devices.find((d) => d.id === conn.deviceId);
              const isConfirmingDelete = confirmDeleteId === conn.id;

              return (
                <div key={conn.id} className="p-4 space-y-3">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold truncate">{conn.name}</span>
                        {statusIndicator(conn.lastStatus)}
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Lock className="size-3" aria-hidden="true" />
                          <span>{conn.authType === "private-key" ? "SSH Key" : "Password"}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <code dir="ltr" className="font-mono text-foreground">
                          {conn.username}@{conn.host}:{conn.port}
                        </code>
                        <span>·</span>
                        <span>{conn.platform}</span>
                        <span>·</span>
                        {linkedDevice && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-medium text-foreground">
                              <ShieldCheck className="size-3 text-emerald-500" aria-hidden="true" />
                              <span>{linkedDevice.name}</span>
                              <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                                ({linkedDevice.status})
                              </span>
                            </span>
                          </>
                        )}
                      </div>

                      {conn.lastMessage && (
                        <p className="text-xs text-muted-foreground line-clamp-2">{conn.lastMessage}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => openEditDialog(conn)}
                        aria-label={isAr ? `تعديل ${conn.name}` : `Edit ${conn.name}`}
                        className="min-h-[38px] px-2.5"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </Button>

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => void handleDelete(conn.id)}
                            className="min-h-[38px] text-xs whitespace-nowrap"
                          >
                            {isAr ? "تأكيد الحذف" : "Confirm"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[38px] text-xs"
                          >
                            {isAr ? "إلغاء" : "Cancel"}
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeleteId(conn.id)}
                          aria-label={isAr ? `حذف ${conn.name}` : `Delete ${conn.name}`}
                          className="min-h-[38px] px-2.5 text-destructive hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>


                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      {/* Add / Edit SSH Connection Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-primary" aria-hidden="true" />
              <span>
                {form.id
                  ? isAr
                    ? "تعديل اتصال SSH"
                    : "Edit SSH connection"
                  : isAr
                    ? "إضافة اتصال SSH جديد"
                    : "Add SSH connection"}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isAr
                ? "تُشفَّر كلمات المرور والمفاتيح الخاصة بـ AES-256-GCM على الخادم ولا تُرسل إلى المتصفح مرة أخرى."
                : "Passwords and private keys are encrypted with AES-256-GCM at rest and never exposed back to the browser."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ssh-name">{isAr ? "اسم وصفي للخادم" : "Connection label"}</Label>
                <Input
                  id="ssh-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={isAr ? "مثال: VPS الإنتاج 01" : "e.g. Prod VPS EU-1"}
                  className="min-h-[40px]"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ssh-host">{isAr ? "عنوان الخادم (Host / IP)" : "Host / IP"}</Label>
                <Input
                  id="ssh-host"
                  dir="ltr"
                  required
                  value={form.host}
                  onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))}
                  placeholder="203.0.113.10"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ssh-port">{isAr ? "المنفذ" : "Port"}</Label>
                  <Input
                    id="ssh-port"
                    dir="ltr"
                    type="number"
                    min={1}
                    max={65535}
                    value={form.port}
                    onChange={(e) => setForm((f) => ({ ...f, port: e.target.value }))}
                    className="min-h-[40px] font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ssh-platform">{isAr ? "النظام" : "OS"}</Label>
                  <select
                    id="ssh-platform"
                    value={form.platform}
                    onChange={(e) => setForm((f) => ({ ...f, platform: e.target.value as Platform }))}
                    className="flex h-[40px] w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="linux">Linux</option>
                    <option value="darwin">macOS</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ssh-username">{isAr ? "اسم المستخدم" : "Username"}</Label>
                <Input
                  id="ssh-username"
                  dir="ltr"
                  required
                  value={form.username}
                  onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                  placeholder="root"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ssh-auth-type">{isAr ? "طريقة المصادقة" : "Authentication"}</Label>
                <select
                  id="ssh-auth-type"
                  value={form.authType}
                  onChange={(e) => setForm((f) => ({ ...f, authType: e.target.value as SshAuthType }))}
                  className="flex h-[40px] w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="password">{isAr ? "كلمة مرور SSH" : "Password"}</option>
                  <option value="private-key">{isAr ? "مفتاح خاص (PEM / OpenSSH)" : "Private key"}</option>
                </select>
              </div>
            </div>

            {form.authType === "password" ? (
              <div className="space-y-1.5">
                <Label htmlFor="ssh-password">
                  {isAr ? "كلمة مرور SSH" : "SSH password"}
                  {form.id ? (isAr ? " (اتركه فارغاً للإبقاء على الحالي)" : " (leave blank to keep existing)") : ""}
                </Label>
                <Input
                  id="ssh-password"
                  dir="ltr"
                  type="password"
                  autoComplete="new-password"
                  required={!form.id}
                  value={form.secret}
                  onChange={(e) => setForm((f) => ({ ...f, secret: e.target.value }))}
                  placeholder="••••••••••••"
                  className="min-h-[40px]"
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ssh-key">
                    {isAr ? "المفتاح الخاص SSH" : "SSH private key"}
                    {form.id ? (isAr ? " (اتركه فارغاً للإبقاء على الحالي)" : " (leave blank to keep existing)") : ""}
                  </Label>
                  <textarea
                    id="ssh-key"
                    dir="ltr"
                    rows={4}
                    required={!form.id}
                    value={form.secret}
                    onChange={(e) => setForm((f) => ({ ...f, secret: e.target.value }))}
                    placeholder={"-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----"}
                    className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ssh-passphrase">
                    {isAr ? "عبارة مرور المفتاح (اختياري)" : "Key passphrase (optional)"}
                  </Label>
                  <Input
                    id="ssh-passphrase"
                    dir="ltr"
                    type="password"
                    value={form.passphrase}
                    onChange={(e) => setForm((f) => ({ ...f, passphrase: e.target.value }))}
                    placeholder="Optional key passphrase"
                    className="min-h-[40px]"
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                className="min-h-[40px]"
              >
                {isAr ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={saving} className="min-h-[40px] gap-2">
                {saving && <RefreshCw className="size-4 animate-spin" aria-hidden="true" />}
                <span>{form.id ? (isAr ? "حفظ التعديلات" : "Save changes") : isAr ? "حفظ الاتصال" : "Save connection"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
