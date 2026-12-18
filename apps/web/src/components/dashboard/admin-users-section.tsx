"use client";

import * as React from "react";
import { CalendarClock, ShieldCheck, UserRound } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";

type ManagedUser = {
  uid: string;
  email: string;
  displayName: string | null;
  role: "admin" | "member";
  createdAt: string;
};

type AdminAuditEvent = {
  id: string;
  actorUid: string;
  targetUid: string;
  action: "user.role_changed";
  previousRole: "admin" | "member";
  newRole: "admin" | "member";
  createdAt: string;
};

export function AdminUsersSection() {
  const { user: currentUser } = useAuth();
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const [users, setUsers] = React.useState<ManagedUser[]>([]);
  const [events, setEvents] = React.useState<AdminAuditEvent[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [auditLoading, setAuditLoading] = React.useState(true);
  const [usersError, setUsersError] = React.useState(false);
  const [auditError, setAuditError] = React.useState(false);
  const [busyUid, setBusyUid] = React.useState<string | null>(null);
  const [confirmUid, setConfirmUid] = React.useState<string | null>(null);

  const loadUsers = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await authFetch("/v1/admin/users", { cache: "no-store" });
      const data = await response.json() as { users?: ManagedUser[]; error?: string };
      if (!response.ok || !Array.isArray(data.users)) {
        throw new Error(data.error ?? (isAr ? "تعذر تحميل الحسابات." : "Could not load accounts."));
      }
      setUsers(data.users);
      setUsersError(false);
    } catch (error) {
      setUsersError(true);
      toast.error(error instanceof Error ? error.message : (isAr ? "تعذر تحميل الحسابات." : "Could not load accounts."));
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  const loadAuditEvents = React.useCallback(async () => {
    setAuditLoading(true);
    try {
      const response = await authFetch("/v1/admin/audit-events?limit=100", { cache: "no-store" });
      const data = await response.json() as { events?: AdminAuditEvent[]; error?: string };
      if (!response.ok || !Array.isArray(data.events)) {
        throw new Error(data.error ?? (isAr ? "تعذر تحميل سجل المسؤولين." : "Could not load administrator activity."));
      }
      setEvents(data.events);
      setAuditError(false);
    } catch (error) {
      setAuditError(true);
      toast.error(error instanceof Error ? error.message : (isAr ? "تعذر تحميل سجل المسؤولين." : "Could not load administrator activity."));
    } finally {
      setAuditLoading(false);
    }
  }, [isAr]);

  const refresh = React.useCallback(() => {
    void Promise.all([loadUsers(), loadAuditEvents()]);
  }, [loadAuditEvents, loadUsers]);

  React.useEffect(() => { refresh(); }, [refresh]);

  const changeRole = async (target: ManagedUser) => {
    const nextRole = target.role === "admin" ? "member" : "admin";
    if (target.uid === currentUser?.uid && nextRole !== "admin") return;

    setBusyUid(target.uid);
    try {
      const response = await authFetch(`/v1/admin/users/${encodeURIComponent(target.uid)}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) {
        const messages: Record<string, string> = {
          "last-admin-required": isAr ? "يجب أن يظل هناك مسؤول واحد على الأقل." : "At least one administrator must remain.",
          "cannot-demote-self": isAr ? "لا يمكنك إزالة صلاحية المسؤول عن حسابك." : "You cannot remove your own administrator role.",
          "user-not-found": isAr ? "الحساب غير موجود." : "Account not found.",
        };
        throw new Error(messages[data.error ?? ""] ?? (isAr ? "تعذر تحديث صلاحية الحساب." : "Could not update account role."));
      }
      setConfirmUid(null);
      toast.success(
        nextRole === "admin"
          ? (isAr ? "تم منح صلاحية المسؤول." : "Administrator access granted.")
          : (isAr ? "تمت إزالة صلاحية المسؤول." : "Administrator access removed."),
      );
      await Promise.all([loadUsers(), loadAuditEvents()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (isAr ? "تعذر تحديث صلاحية الحساب." : "Could not update account role."));
    } finally {
      setBusyUid(null);
    }
  };

  const accountLabel = (uid: string) => {
    const account = users.find((item) => item.uid === uid);
    return account?.email ?? `${isAr ? "حساب" : "Account"} ${uid.slice(0, 8)}`;
  };

  const roleLabel = (role: "admin" | "member") =>
    isAr ? (role === "admin" ? "مسؤول" : "عضو") : role;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{isAr ? "الحسابات" : "Accounts"}</h2>
          <p className="text-sm text-muted-foreground">
            {isAr ? "إدارة أعضاء مساحة العمل وصلاحيات المسؤولين." : "Manage workspace members and administrator access."}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="min-h-[38px] shrink-0" onClick={refresh} disabled={loading || auditLoading}
          aria-busy={loading || auditLoading}>
          {isAr ? "تحديث" : "Refresh"}
        </Button>
      </div>

      {loading ? (
        <div role="status" aria-live="polite" className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {isAr ? "جاري تحميل الحسابات…" : "Loading accounts…"}
        </div>
      ) : usersError ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-destructive/30 p-8 text-center">
          <p className="text-sm text-muted-foreground">{isAr ? "تعذر تحميل الحسابات. تحقق من الاتصال ثم أعد المحاولة." : "Accounts could not be loaded. Check your connection and try again."}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadUsers()} className="min-h-[38px]">
            {isAr ? "إعادة المحاولة" : "Try again"}
          </Button>
        </div>
      ) : users.length === 0 ? (
        <div role="status" className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {isAr ? "لا توجد حسابات." : "No accounts found."}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="hidden grid-cols-[minmax(0,1fr)_130px_210px] gap-3 border-b bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground sm:grid">
            <span>{isAr ? "الحساب" : "Account"}</span>
            <span>{isAr ? "الصلاحية" : "Role"}</span>
            <span className="text-end">{isAr ? "الوصول" : "Access"}</span>
          </div>
          <div className="divide-y">
            {users.map((account) => {
              const isSelf = account.uid === currentUser?.uid;
              const confirming = confirmUid === account.uid;
              return (
                <div key={account.uid} className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_130px_210px] sm:items-center">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{account.displayName || account.email}</div>
                    <div dir="ltr" className="truncate text-xs text-muted-foreground text-start">{account.email}</div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {account.role === "admin" ? <ShieldCheck className="size-4 shrink-0 text-primary" /> : <UserRound className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="capitalize">{roleLabel(account.role)}</span>
                    {isSelf && <span className="text-muted-foreground">{isAr ? "(أنت)" : "(you)"}</span>}
                  </div>
                  <div className="flex flex-wrap items-center justify-start gap-2 sm:justify-end">
                    {confirming ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant={account.role === "admin" ? "destructive" : "default"}
                          disabled={busyUid === account.uid}
                          aria-busy={busyUid === account.uid}
                          onClick={() => void changeRole(account)}
                          className="min-h-[38px] whitespace-nowrap"
                        >
                          {busyUid === account.uid
                            ? (isAr ? "جاري الحفظ…" : "Saving…")
                            : (isAr ? "تأكيد" : "Confirm")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyUid === account.uid}
                          onClick={() => setConfirmUid(null)}
                          className="min-h-[38px] whitespace-nowrap"
                        >
                          {isAr ? "إلغاء" : "Cancel"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyUid === account.uid || isSelf}
                        onClick={() => setConfirmUid(account.uid)}
                        className="min-h-[38px] whitespace-nowrap"
                      >
                        {account.role === "admin"
                          ? (isAr ? "تحويل لعضو" : "Make member")
                          : (isAr ? "ترقية لمسؤول" : "Make admin")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {isAr
          ? "لا يمكنك إزالة صلاحية المسؤول عن حسابك هنا. يظل المسؤول الأخير محمياً دائماً."
          : "Your own administrator role cannot be removed here. The final administrator is always protected."}
      </p>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{isAr ? "نشاط المسؤولين" : "Administrator activity"}</h3>
            <p className="text-xs text-muted-foreground">
              {isAr ? "أحدث تغييرات صلاحيات الحسابات." : "Recent account-role changes, newest first."}
            </p>
          </div>
        </div>
        {auditLoading ? (
          <div role="status" aria-live="polite" className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
            {isAr ? "جاري تحميل نشاط المسؤولين…" : "Loading administrator activity…"}
          </div>
        ) : auditError ? (
          <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-destructive/30 p-6 text-center">
            <p className="text-sm text-muted-foreground">{isAr ? "تعذر تحميل سجل نشاط المسؤولين." : "Administrator activity could not be loaded."}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadAuditEvents()} className="min-h-[38px]">
              {isAr ? "إعادة المحاولة" : "Try again"}
            </Button>
          </div>
        ) : events.length === 0 ? (
          <div role="status" className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
            {isAr ? "لا توجد تغييرات مسجلة بعد." : "No administrator changes recorded yet."}
          </div>
        ) : (
          <div className="divide-y rounded-xl border bg-card">
            {events.map((event) => (
              <div key={event.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm break-words">
                  <span className="font-medium">{accountLabel(event.actorUid)}</span>
                  <span className="text-muted-foreground">{isAr ? " غيّر صلاحية " : " changed "}</span>
                  <span className="font-medium">{accountLabel(event.targetUid)}</span>
                  <span className="text-muted-foreground">{isAr ? " من " : " from "}</span>
                  <span className="capitalize">{roleLabel(event.previousRole)}</span>
                  <span className="text-muted-foreground">{isAr ? " إلى " : " to "}</span>
                  <span className="font-medium capitalize">{roleLabel(event.newRole)}</span>
                </div>
                <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={event.createdAt}>
                  {new Date(event.createdAt).toLocaleString(isAr ? "ar-SA" : "en-US")}
                </time>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
