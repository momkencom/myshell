"use client";

import * as React from "react";
import type { SshConnectionRecord } from "@myshell/contracts";
import { Pencil, Play, Plus, RefreshCw, Terminal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Draft = {
  name: string;
  host: string;
  port: string;
  username: string;
  authType: "password" | "private-key";
  secret: string;
  passphrase: string;
};

const EMPTY_DRAFT: Draft = {
  name: "",
  host: "",
  port: "22",
  username: "",
  authType: "private-key",
  secret: "",
  passphrase: "",
};

function readError(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") return data.error;
  return fallback;
}

export function SshConnectionsSection({ onUpdated }: { onUpdated?: () => Promise<void> | void }) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [connections, setConnections] = React.useState<SshConnectionRecord[]>([]);
  const [draft, setDraft] = React.useState<Draft>(EMPTY_DRAFT);
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [commandById, setCommandById] = React.useState<Record<string, string>>({});
  const [outputById, setOutputById] = React.useState<Record<string, string>>({});
  const editingConnection = connections.find((connection) => connection.id === editingId);
  const credentialRequired = !editingId || editingConnection?.authType !== draft.authType;

  const load = React.useCallback(async () => {
    const response = await authFetch("/v1/ssh-connections", { cache: "no-store" });
    const data = (await response.json()) as { connections?: SshConnectionRecord[]; error?: string };
    if (!response.ok) throw new Error(readError(data, "ssh-list-failed"));
    setConnections(Array.isArray(data.connections) ? data.connections : []);
  }, []);

  React.useEffect(() => {
    void load().catch((error) => toast.error(error instanceof Error ? error.message : "ssh-list-failed"));
  }, [load]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await authFetch(
        editingId ? `/v1/ssh-connections/${encodeURIComponent(editingId)}` : "/v1/ssh-connections",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: draft.name.trim(),
            host: draft.host.trim(),
            port: Number(draft.port),
            username: draft.username.trim(),
            authType: draft.authType,
            ...(draft.secret ? { secret: draft.secret } : {}),
            ...(draft.passphrase ? { passphrase: draft.passphrase } : {}),
            ...(!editingId ? { platform: "linux" } : {}),
          }),
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(readError(data, "ssh-save-failed"));
      toast.success(ar ? "تم حفظ اتصال SSH" : "SSH connection saved");
      setDraft(EMPTY_DRAFT);
      setEditingId(null);
      setOpen(false);
      await load();
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ssh-save-failed");
    } finally {
      setSaving(false);
    }
  };

  const editConnection = (connection: SshConnectionRecord) => {
    setEditingId(connection.id);
    setDraft({
      name: connection.name,
      host: connection.host,
      port: String(connection.port),
      username: connection.username,
      authType: connection.authType,
      secret: "",
      passphrase: "",
    });
    setOpen(true);
  };

  const runCommand = async (connection: SshConnectionRecord) => {
    const command = commandById[connection.id]?.trim();
    if (!command) return;
    setBusy(connection.id);
    try {
      const response = await authFetch(`/v1/ssh-connections/${encodeURIComponent(connection.id)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      const data = (await response.json()) as {
        result?: { ok: boolean; output?: string; error?: string; exitCode?: number | null };
        error?: string;
      };
      if (!response.ok) throw new Error(readError(data, "ssh-command-failed"));
      setOutputById((current) => ({ ...current, [connection.id]: data.result?.output ?? "" }));
      if (!data.result?.ok) throw new Error(data.result?.error ?? "ssh-command-failed");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ssh-command-failed");
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async (connection: SshConnectionRecord) => {
    setBusy(connection.id);
    try {
      const response = await authFetch(`/v1/ssh-connections/${encodeURIComponent(connection.id)}/test`, {
        method: "POST",
      });
      const data = (await response.json()) as { result?: { ok: boolean; output?: string; error?: string }; error?: string };
      if (!response.ok) throw new Error(readError(data, "ssh-test-failed"));
      if (!data.result?.ok) throw new Error(data.result?.error ?? "ssh-test-failed");
      toast.success(ar ? "اتصال SSH يعمل" : "SSH connection works");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ssh-test-failed");
    } finally {
      setBusy(null);
    }
  };

  const removeConnection = async (connection: SshConnectionRecord) => {
    setBusy(connection.id);
    try {
      const response = await authFetch(`/v1/ssh-connections/${encodeURIComponent(connection.id)}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(readError(data, "ssh-delete-failed"));
      await load();
      await onUpdated?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ssh-delete-failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="shadow-none">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{ar ? "اتصالات SSH" : "SSH Connections"}</CardTitle>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setEditingId(null);
            setDraft(EMPTY_DRAFT);
            setOpen((value) => !value);
          }}
        >
          <Plus className="size-4" />
          {ar ? "إضافة" : "Add"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {open && (
          <form onSubmit={save} className="grid gap-2 rounded-lg border p-3 md:grid-cols-2">
            <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={ar ? "الاسم" : "Name"} required />
            <Input value={draft.host} onChange={(e) => setDraft({ ...draft, host: e.target.value })} placeholder="Host" required />
            <Input value={draft.port} onChange={(e) => setDraft({ ...draft, port: e.target.value })} placeholder="Port" inputMode="numeric" required />
            <Input value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} placeholder={ar ? "اسم المستخدم" : "Username"} required />
            <select
              value={draft.authType}
              onChange={(e) => setDraft({ ...draft, authType: e.target.value === "password" ? "password" : "private-key" })}
              className="h-9 rounded-md border bg-background px-3 text-sm"
            >
              <option value="private-key">{ar ? "مفتاح خاص" : "Private key"}</option>
              <option value="password">{ar ? "كلمة مرور" : "Password"}</option>
            </select>
            {draft.authType === "private-key" ? (
              <textarea
                value={draft.secret}
                onChange={(e) => setDraft({ ...draft, secret: e.target.value })}
                placeholder={editingId ? (ar ? "مفتاح جديد؛ اتركه فارغاً للإبقاء على الحالي" : "New key; leave blank to keep current") : (ar ? "المفتاح الخاص" : "Private key")}
                className="min-h-28 rounded-md border bg-background px-3 py-2 text-sm md:col-span-2"
                required={credentialRequired}
              />
            ) : (
              <Input
                type="password"
                value={draft.secret}
                onChange={(e) => setDraft({ ...draft, secret: e.target.value })}
                required={credentialRequired}
                placeholder={editingId ? (ar ? "اتركه فارغاً للإبقاء على السر الحالي" : "Leave blank to keep current secret") : (ar ? "كلمة المرور" : "Password")}
              />
            )}
            {draft.authType === "private-key" && (
              <Input
                type="password"
                value={draft.passphrase}
                onChange={(e) => setDraft({ ...draft, passphrase: e.target.value })}
                placeholder={editingId ? (ar ? "عبارة جديدة؛ اتركها فارغة للإبقاء على الحالية" : "New passphrase; leave blank to keep current") : (ar ? "عبارة مرور المفتاح (اختياري)" : "Key passphrase (optional)")}
              />
            )}
            <Button type="submit" disabled={saving} className="md:col-span-2">
              {saving ? <RefreshCw className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {editingId ? (ar ? "تحديث" : "Update") : (ar ? "حفظ" : "Save")}
            </Button>
          </form>
        )}
        {connections.length === 0 ? (
          <p className="text-sm text-muted-foreground">{ar ? "لا توجد اتصالات SSH." : "No SSH connections."}</p>
        ) : (
          connections.map((connection) => (
            <div key={connection.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">{connection.name}</div>
                <div className="text-xs text-muted-foreground">{connection.username}@{connection.host}:{connection.port} · {connection.lastStatus}</div>
                {connection.lastOutput && <div className="mt-1 max-w-xl truncate font-mono text-xs">{connection.lastOutput}</div>}
              </div>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy === connection.id} onClick={() => editConnection(connection)}>
                  <Pencil className="size-4" />
                  {ar ? "تعديل" : "Edit"}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy === connection.id} onClick={() => void testConnection(connection)}>
                  <Terminal className="size-4" />
                  {ar ? "اختبار" : "Test"}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy === connection.id} onClick={() => void removeConnection(connection)}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <form className="flex w-full gap-2" onSubmit={(event) => {
                event.preventDefault();
                void runCommand(connection);
              }}>
                <Input
                  value={commandById[connection.id] ?? ""}
                  onChange={(event) => setCommandById((current) => ({ ...current, [connection.id]: event.target.value }))}
                  placeholder={ar ? "أدخل أمراً للتنفيذ على المضيف" : "Run a command on this host"}
                />
                <Button type="submit" size="sm" disabled={busy === connection.id || !(commandById[connection.id] ?? "").trim()}>
                  <Play className="size-4" />
                  {ar ? "تشغيل" : "Run"}
                </Button>
              </form>
              {outputById[connection.id] && (
                <pre className="max-h-48 w-full overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-xs">
                  {outputById[connection.id]}
                </pre>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
