"use client";

import * as React from "react";
import type {
  McpGatewayRecord,
  WorkspaceMemberRecord,
  WorkspaceMemberRole,
} from "@myshell/contracts";
import { Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SemanticStatus } from "./status-label";

export function WorkspaceRbacPanel() {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [members, setMembers] = React.useState<WorkspaceMemberRecord[]>([]);
  const [sharedWorkspaces, setSharedWorkspaces] = React.useState<WorkspaceMemberRecord[]>([]);
  const [gateways, setGateways] = React.useState<McpGatewayRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<WorkspaceMemberRole>("operator");
  const [scopedGatewayIds, setScopedGatewayIds] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [memRes, gwRes] = await Promise.all([
        authFetch("/v1/workspace/members", { cache: "no-store" }),
        authFetch("/v1/mcp/gateways", { cache: "no-store" }),
      ]);
      if (memRes.ok) {
        const d = (await memRes.json()) as {
          members?: WorkspaceMemberRecord[];
          sharedWorkspaces?: WorkspaceMemberRecord[];
        };
        setMembers(Array.isArray(d.members) ? d.members : []);
        setSharedWorkspaces(Array.isArray(d.sharedWorkspaces) ? d.sharedWorkspaces : []);
      }
      if (gwRes.ok) {
        const d = (await gwRes.json()) as { gateways?: McpGatewayRecord[] };
        setGateways(Array.isArray(d.gateways) ? d.gateways : []);
      }
    } catch {
      toast.error(ar ? "تعذر تحميل صلاحيات أعضاء مساحة العمل." : "Unable to load workspace RBAC members.");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSaving(true);
    try {
      const res = await authFetch("/v1/workspace/members", {
        method: "POST",
        body: JSON.stringify({
          memberEmail: email.trim(),
          role,
          allowedGatewayIds: scopedGatewayIds,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to add member");
      }
      setEmail("");
      setScopedGatewayIds([]);
      await loadAll();
      toast.success(ar ? "تمت إضافة/تحديث عضو مساحة العمل" : "Workspace member saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر الحفظ" : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/v1/workspace/members/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      await loadAll();
      toast.success(ar ? "تمت إزالة العضو" : "Member removed");
    } catch {
      toast.error(ar ? "تعذرت الإزالة" : "Remove failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="shadow-none lg:col-span-2" dir={dir}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Users className="size-4 text-primary shrink-0" aria-hidden="true" />
          <span>{ar ? "أعضاء مساحة العمل وصلاحيات البوابات (RBAC)" : "Workspace Team RBAC & Gateway Scoping"}</span>
        </CardTitle>
        <CardDescription className="text-xs">
          {ar
            ? "فوّض صلاحيات مشغّل أو مدقق أو مشاهد لأعضاء فريقك مع تقييد الوصول ببوابات افتراضية محددة."
            : "Delegate owner, operator, auditor, or viewer permissions per member with optional virtual-gateway allowlist scoping."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={(e) => void handleInvite(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
          <div className="space-y-1.5 sm:col-span-5">
            <Label htmlFor="rbac-email" className="text-xs font-medium">{ar ? "البريد الإلكتروني للعضو" : "Member Email"}</Label>
            <Input
              id="rbac-email"
              type="email"
              dir="ltr"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@company.com"
              className="min-h-[38px] text-xs"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-4">
            <Label htmlFor="rbac-role" className="text-xs font-medium">{ar ? "الدور" : "Role"}</Label>
            <Select value={role} onValueChange={(v) => setRole(v as WorkspaceMemberRole)}>
              <SelectTrigger id="rbac-role" className="min-h-[38px] w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="operator">operator ({ar ? "تشغيل البوابات والمحفّزات" : "Manage gateways & triggers"})</SelectItem>
                <SelectItem value="auditor">auditor ({ar ? "قراءة السجلات وجدار الحماية" : "Read audit logs & firewall"})</SelectItem>
                <SelectItem value="viewer">viewer ({ar ? "قراءة فقط" : "Read-only overview"})</SelectItem>
                <SelectItem value="owner">owner ({ar ? "تحكم كامل" : "Full workspace control"})</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-3">
            <Button type="submit" disabled={saving || !email.trim()} className="min-h-[38px] w-full whitespace-nowrap">
              <Plus className="size-4" aria-hidden="true" />
              <span>{saving ? (ar ? "جارٍ الحفظ..." : "Saving...") : ar ? "إضافة عضو" : "Save Member"}</span>
            </Button>
          </div>

          {gateways.length > 0 && (
            <div className="sm:col-span-12 space-y-1">
              <span className="text-[11px] text-muted-foreground">
                {ar ? "تقييد البوابات (اتركه غير محدد للسماح بكل البوابات):" : "Restrict to gateways (leave unchecked for all gateways):"}
              </span>
              <div className="flex flex-wrap gap-3 pt-1">
                {gateways.map((gw) => (
                  <label key={gw.id} className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={scopedGatewayIds.includes(gw.id)}
                      onChange={(e) => {
                        setScopedGatewayIds((prev) =>
                          e.target.checked ? [...prev, gw.id] : prev.filter((id) => id !== gw.id),
                        );
                      }}
                    />
                    <span className="font-mono">{gw.slug}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </form>

        {loading ? (
          <div className="h-20 animate-pulse rounded-lg border border-border bg-muted/20" />
        ) : members.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            {ar ? "لم تتم دعوة أي أعضاء لمساحة العمل بعد." : "No workspace members invited yet."}
          </div>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {members.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span dir="ltr" className="font-mono font-medium text-foreground truncate">{m.memberEmail}</span>
                    <SemanticStatus
                      tone={m.status === "active" ? "success" : "neutral"}
                      icon={m.status === "active" ? "check" : "offline"}
                      label={`${m.role} · ${m.status}`}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {m.allowedGatewayIds.length > 0
                      ? `${ar ? "البوابات المسموحة:" : "Gateways:"} ${m.allowedGatewayIds.join(", ")}`
                      : ar
                        ? "وصول لجميع بوابات مساحة العمل"
                        : "Access to all workspace gateways"}
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={busyId === m.id}
                  onClick={() => void handleRemove(m.id)}
                  aria-label={ar ? `إزالة ${m.memberEmail}` : `Remove ${m.memberEmail}`}
                  className="size-8 text-destructive hover:text-destructive shrink-0"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {sharedWorkspaces.length > 0 && (
          <div className="border-t border-border pt-3 space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">
              {ar ? "مساحات عمل مشاركة معك" : "Workspaces Shared With You"}
            </h4>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {sharedWorkspaces.map((sw) => (
                <li key={sw.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <span className="font-mono text-foreground">{sw.ownerUid}</span>
                  <span className="text-muted-foreground">{sw.role}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
