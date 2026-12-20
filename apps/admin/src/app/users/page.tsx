"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Plus, Search, Shield, Users, X } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import {
  EmptyState,
  InlineConfirmButton,
  LoadingBlock,
  PageHeader,
  StatusDot,
  SurfaceCard,
} from "@/components/admin-ui";
import {
  adminFetch,
  type AdminManagedUser,
  type AdminSessionRecord,
} from "@/lib/admin-types";
import { formatDateTime, formatRelativeTime } from "@/lib/utils";

export default function AdminUsersPage() {
  const { ar, user: currentUser, refreshNonce } = useAdmin();
  const [users, setUsers] = useState<AdminManagedUser[]>([]);
  const [sessions, setSessions] = useState<AdminSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);

  // Create user form state
  const [showCreate, setShowCreate] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"member" | "admin">("member");
  const [creating, setCreating] = useState(false);

  // Reset password target state
  const [resetTarget, setResetTarget] = useState<AdminManagedUser | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");
  const [resetting, setResetting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    const [uRes, sRes] = await Promise.all([
      adminFetch<{ users: AdminManagedUser[] }>("/v1/admin/users"),
      adminFetch<{ sessions: AdminSessionRecord[] }>("/v1/admin/sessions"),
    ]);
    if (uRes.ok) setUsers(uRes.data.users ?? []);
    else toast.error(uRes.error);
    if (sRes.ok) setSessions(sRes.data.sessions ?? []);
    else toast.error(sRes.error);
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, [refreshNonce]);

  const activeSessionCountByUid = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sessions) {
      if (s.active) map.set(s.userUid, (map.get(s.userUid) ?? 0) + 1);
    }
    return map;
  }, [sessions]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        (u.displayName ?? "").toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q),
    );
  }, [users, search]);

  const activeSessions = useMemo(
    () => sessions.filter((s) => s.active),
    [sessions],
  );

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 12) {
      toast.error(ar ? "كلمة المرور يجب أن تكون 12 حرفاً على الأقل" : "Password must be at least 12 characters");
      return;
    }
    setCreating(true);
    const res = await adminFetch<{ ok: boolean; user?: AdminManagedUser; error?: string }>("/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({
        email: newEmail.trim(),
        displayName: newDisplayName.trim() || undefined,
        password: newPassword,
        role: newRole,
      }),
    });
    setCreating(false);
    if (!res.ok) {
      const msg =
        res.error === "email-already-registered"
          ? ar
            ? "البريد الإلكتروني مسجل بالفعل"
            : "Email is already registered"
          : res.error === "weak-password"
            ? ar
              ? "كلمة المرور ضعيفة (12 حرفاً على الأقل)"
              : "Password must be at least 12 characters"
            : res.error;
      toast.error(msg);
      return;
    }
    toast.success(ar ? `تم إنشاء الحساب ${newEmail.trim()}` : `Created user ${newEmail.trim()}`);
    setNewEmail("");
    setNewDisplayName("");
    setNewPassword("");
    setNewRole("member");
    setShowCreate(false);
    void loadData();
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPasswordVal.length < 12) {
      toast.error(ar ? "كلمة المرور الجديدة 12 حرفاً على الأقل" : "New password must be at least 12 characters");
      return;
    }
    setResetting(true);
    const res = await adminFetch<{ ok: boolean; revokedSessions?: number }>(
      `/v1/admin/users/${encodeURIComponent(resetTarget.uid)}/reset-password`,
      {
        method: "POST",
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      },
    );
    setResetting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم تعيين كلمة مرور جديدة لـ ${resetTarget.email} وإنهاء ${res.data.revokedSessions ?? 0} جلسة`
        : `Password reset for ${resetTarget.email} (${res.data.revokedSessions ?? 0} session(s) revoked)`,
    );
    setResetTarget(null);
    setResetPasswordVal("");
    void loadData();
  };

  const handleDeleteUser = async (target: AdminManagedUser) => {
    setBusyUid(target.uid);
    const res = await adminFetch(`/v1/admin/users/${encodeURIComponent(target.uid)}`, {
      method: "DELETE",
    });
    setBusyUid(null);
    if (!res.ok) {
      const msg =
        res.error === "cannot-delete-self"
          ? ar
            ? "لا يمكنك حذف حسابك الحالي"
            : "Cannot delete your own account"
          : res.error === "last-admin-required"
            ? ar
              ? "لا يمكن حذف آخر مشرف في المنصة"
              : "Cannot delete the last admin"
            : res.error;
      toast.error(msg);
      return;
    }
    toast.success(ar ? `تم حذف الحساب ${target.email}` : `Deleted user ${target.email}`);
    void loadData();
  };

  const handleRoleToggle = async (target: AdminManagedUser) => {
    const nextRole = target.role === "admin" ? "member" : "admin";
    setBusyUid(target.uid);
    const res = await adminFetch<{ ok: boolean; error?: string }>(
      `/v1/admin/users/${encodeURIComponent(target.uid)}/role`,
      {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      },
    );
    setBusyUid(null);
    if (!res.ok) {
      const msg =
        res.error === "cannot-demote-self"
          ? ar
            ? "لا يمكنك خفض صلاحية حسابك الحالي"
            : "You cannot demote your own admin account"
          : res.error === "last-admin-required"
            ? ar
              ? "يجب أن يبقى مشرف واحد على الأقل في المنصة"
              : "At least one admin must remain on the platform"
            : res.error;
      toast.error(msg);
      return;
    }
    toast.success(
      ar
        ? `تم تغيير دور ${target.email} إلى ${nextRole}`
        : `Updated ${target.email} role to ${nextRole}`,
    );
    void loadData();
  };

  const handleRevokeUserSessions = async (target: AdminManagedUser) => {
    setBusyUid(target.uid);
    const res = await adminFetch<{ ok: boolean; revokedCount: number }>(
      `/v1/admin/users/${encodeURIComponent(target.uid)}/sessions`,
      { method: "DELETE" },
    );
    setBusyUid(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      ar
        ? `تم إنهاء ${res.data.revokedCount} جلسة لـ ${target.email}`
        : `Revoked ${res.data.revokedCount} session(s) for ${target.email}`,
    );
    void loadData();
  };

  const handleRevokeSession = async (session: AdminSessionRecord) => {
    setBusySessionId(session.id);
    const res = await adminFetch(`/v1/admin/sessions/${encodeURIComponent(session.id)}`, {
      method: "DELETE",
    });
    setBusySessionId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(ar ? "تم إنهاء الجلسة بنجاح" : "Session terminated");
    void loadData();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={ar ? "الهوية والصلاحيات" : "Identity & Access"}
        title={ar ? "إدارة المستخدمين والجلسات النشطة" : "Users & Active Sessions"}
        description={
          ar
            ? "إنشاء الحسابات وإعادة تعيين كلمات المرور وترقية الأدوار والحذف الآمن مع إدارة الجلسات الحية."
            : "Create accounts, reset passwords, manage admin/member roles, delete accounts safely, and force-revoke active sessions."
        }
        actions={
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            {showCreate ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>
              {showCreate
                ? ar
                  ? "إغلاق"
                  : "Close"
                : ar
                  ? "إضافة مستخدم"
                  : "Create User"}
            </span>
          </button>
        }
      />

      {showCreate ? (
        <SurfaceCard
          title={ar ? "إنشاء حساب مستخدم جديد" : "Create Platform User"}
          description={
            ar
              ? "يُحفظ المرور بتشفير scrypt مباشرة في قاعدة البيانات."
              : "Passwords are hashed with scrypt server-side and require at least 12 characters."
          }
        >
          <form onSubmit={handleCreateUser} className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="new-user-email" className="block text-xs font-medium text-foreground">
                {ar ? "البريد الإلكتروني" : "Email"}
              </label>
              <input
                id="new-user-email"
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="operator@company.com"
                className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-user-name" className="block text-xs font-medium text-foreground">
                {ar ? "الاسم (اختياري)" : "Display Name"}
              </label>
              <input
                id="new-user-name"
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder={ar ? "اسم العضو" : "Ops Operator"}
                className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-user-pass" className="block text-xs font-medium text-foreground">
                {ar ? "كلمة المرور (12+ حرف)" : "Password (12+ chars)"}
              </label>
              <input
                id="new-user-pass"
                type="password"
                required
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••••••"
                className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-user-role" className="block text-xs font-medium text-foreground">
                {ar ? "الصلاحية" : "Role"}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <select
                  id="new-user-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as "member" | "admin")}
                  className="h-8.5 flex-1 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="submit"
                  disabled={creating}
                  className="h-8.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {creating ? "..." : ar ? "إنشاء" : "Create"}
                </button>
              </div>
            </div>
          </form>
        </SurfaceCard>
      ) : null}

      {resetTarget ? (
        <SurfaceCard
          title={
            ar
              ? `إعادة تعيين كلمة مرور: ${resetTarget.email}`
              : `Reset Password: ${resetTarget.email}`
          }
          description={
            ar
              ? "سيتم إنهاء جميع جلسات هذا المستخدم تلقائياً عند الحفظ."
              : "All active sessions for this user will be immediately invalidated."
          }
          actions={
            <button
              type="button"
              onClick={() => {
                setResetTarget(null);
                setResetPasswordVal("");
              }}
              className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {ar ? "إلغاء" : "Cancel"}
            </button>
          }
        >
          <form onSubmit={handleResetPasswordSubmit} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
            <div className="flex-1 sm:max-w-sm">
              <label htmlFor="reset-pass-input" className="block text-xs font-medium text-foreground">
                {ar ? "كلمة المرور الجديدة (12 حرفاً على الأقل)" : "New Password (min 12 chars)"}
              </label>
              <input
                id="reset-pass-input"
                type="password"
                required
                minLength={12}
                value={resetPasswordVal}
                onChange={(e) => setResetPasswordVal(e.target.value)}
                placeholder="••••••••••••"
                className="mt-1 h-8.5 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={resetting}
              className="h-8.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {resetting
                ? "..."
                : ar
                  ? "تأكيد إعادة التعيين"
                  : "Save & Revoke Sessions"}
            </button>
          </form>
        </SurfaceCard>
      ) : null}

      <SurfaceCard
        title={ar ? `الحسابات المسجلة (${users.length})` : `Registered Accounts (${users.length})`}
        actions={
          <div className="relative w-56">
            <Search className="pointer-events-none absolute start-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "بحث بالبريد أو الاسم..." : "Filter by email or name..."}
              className="h-7.5 w-full rounded-md border border-input bg-background pe-2.5 ps-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
            />
          </div>
        }
      >
        {loading ? (
          <LoadingBlock rows={4} />
        ) : filteredUsers.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={ar ? "لا توجد حسابات مطابقة" : "No matching users"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "المستخدم" : "User"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الدور" : "Role"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الجلسات النشطة" : "Active Sessions"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "تاريخ الإنشاء" : "Created"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراءات" : "Actions"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredUsers.map((u) => {
                  const isSelf = currentUser?.uid === u.uid;
                  const count = activeSessionCountByUid.get(u.uid) ?? 0;
                  const isBusy = busyUid === u.uid;
                  return (
                    <tr key={u.uid} className="hover:bg-accent/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">
                          {u.displayName || u.email.split("@")[0]}
                          {isSelf ? (
                            <span className="ms-2 text-[11px] font-normal text-primary">
                              ({ar ? "أنت" : "you"})
                            </span>
                          ) : null}
                        </p>
                        <p dir="ltr" className="font-mono text-[11px] text-muted-foreground rtl:text-right">
                          {u.email}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusDot
                          tone={u.role === "admin" ? "info" : "neutral"}
                          label={u.role === "admin" ? (ar ? "مشرف عام" : "admin") : ar ? "عضو" : "member"}
                        />
                      </td>
                      <td className="px-4 py-3 tabular-nums text-foreground">{count}</td>
                      <td className="px-4 py-3 tabular-nums text-muted-foreground">
                        {formatDateTime(u.createdAt, ar)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <InlineConfirmButton
                            destructive={u.role === "admin"}
                            disabled={isBusy || (isSelf && u.role === "admin")}
                            label={
                              u.role === "admin"
                                ? ar
                                  ? "خفض لعضو"
                                  : "Demote"
                                : ar
                                  ? "ترقية لمشرف"
                                  : "Make admin"
                            }
                            confirmLabel={ar ? "تأكيد" : "Confirm"}
                            onConfirm={() => handleRoleToggle(u)}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPasswordVal("");
                            }}
                            className="inline-flex items-center rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                          >
                            {ar ? "تعيين كلمة مرور" : "Reset password"}
                          </button>
                          <InlineConfirmButton
                            disabled={isBusy || count === 0}
                            label={ar ? "إنهاء الجلسات" : "Revoke sessions"}
                            confirmLabel={ar ? "تأكيد الإنهاء" : "Confirm"}
                            onConfirm={() => handleRevokeUserSessions(u)}
                          />
                          <InlineConfirmButton
                            disabled={isBusy || isSelf}
                            label={ar ? "حذف" : "Delete"}
                            confirmLabel={ar ? "تأكيد الحذف" : "Confirm delete"}
                            onConfirm={() => handleDeleteUser(u)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>

      <SurfaceCard
        title={
          ar
            ? `الجلسات النشطة (${activeSessions.length})`
            : `Active Sessions (${activeSessions.length})`
        }
        description={
          ar
            ? "جلسات المصادقة المحفوظة في SQLite والصالحة حالياً."
            : "Currently valid HttpOnly authentication sessions stored in SQLite."
        }
      >
        {loading ? (
          <LoadingBlock rows={3} />
        ) : activeSessions.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-6 w-6" />}
            title={ar ? "لا توجد جلسات نشطة" : "No active sessions"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-start text-xs">
              <thead className="border-b border-border/80 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الحساب" : "Account"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "معرف الجلسة" : "Session ID"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "الدور" : "Role"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "أُنشئت" : "Created"}</th>
                  <th className="px-4 py-2.5 text-start font-medium">{ar ? "تنتهي" : "Expires"}</th>
                  <th className="px-4 py-2.5 text-end font-medium">{ar ? "إجراء" : "Action"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {activeSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-accent/40">
                    <td className="px-4 py-2.5 font-medium text-foreground">{s.userEmail}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                      {s.id.slice(0, 14)}…
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Shield className="h-3 w-3" />
                        {s.userRole}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                      {formatRelativeTime(s.createdAt, ar)}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                      {formatDateTime(s.expiresAt, ar)}
                    </td>
                    <td className="px-4 py-2.5 text-end">
                      <InlineConfirmButton
                        disabled={busySessionId === s.id}
                        label={ar ? "طرد" : "Revoke"}
                        confirmLabel={ar ? "تأكيد" : "Confirm"}
                        onConfirm={() => handleRevokeSession(s)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
