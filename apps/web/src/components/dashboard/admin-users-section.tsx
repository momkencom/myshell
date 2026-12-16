"use client";

import * as React from "react";
import { ShieldCheck, UserRound, Users } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";

type ManagedUser = {
  uid: string;
  email: string;
  displayName: string | null;
  role: "admin" | "member";
  createdAt: string;
};

export function AdminUsersSection() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = React.useState<ManagedUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyUid, setBusyUid] = React.useState<string | null>(null);

  const loadUsers = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await authFetch("/v1/admin/users", { cache: "no-store" });
      const data = await response.json() as { users?: ManagedUser[]; error?: string };
      if (!response.ok || !Array.isArray(data.users)) {
        throw new Error(data.error ?? "Could not load accounts.");
      }
      setUsers(data.users);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => { void loadUsers(); }, [loadUsers]);

  const changeRole = async (target: ManagedUser) => {
    const nextRole = target.role === "admin" ? "member" : "admin";
    if (target.uid === currentUser?.uid && nextRole !== "admin") return;
    const confirmed = window.confirm(
      nextRole === "admin"
        ? `Grant administrator access to ${target.email}?`
        : `Remove administrator access from ${target.email}?`,
    );
    if (!confirmed) return;

    setBusyUid(target.uid);
    try {
      const response = await authFetch(`/v1/admin/users/${encodeURIComponent(target.uid)}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) {
        const messages: Record<string, string> = {
          "last-admin-required": "At least one administrator must remain.",
          "cannot-demote-self": "You cannot remove your own administrator role.",
          "user-not-found": "Account not found.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Could not update account role.");
      }
      toast.success(nextRole === "admin" ? "Administrator access granted." : "Administrator access removed.");
      await loadUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update account role.");
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Accounts</h2>
          <p className="text-sm text-muted-foreground">Manage workspace members and administrator access.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadUsers()} disabled={loading}>
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">Loading accounts…</div>
      ) : users.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">No accounts found.</div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="hidden grid-cols-[minmax(0,1fr)_130px_190px] gap-3 border-b bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground sm:grid">
            <span>Account</span><span>Role</span><span className="text-end">Access</span>
          </div>
          <div className="divide-y">
            {users.map((account) => (
              <div key={account.uid} className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_130px_190px] sm:items-center">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{account.displayName || account.email}</div>
                  <div className="truncate text-xs text-muted-foreground">{account.email}</div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {account.role === "admin" ? <ShieldCheck className="size-4 text-primary" /> : <UserRound className="size-4 text-muted-foreground" />}
                  <span className="capitalize">{account.role}</span>
                  {account.uid === currentUser?.uid && <span className="text-muted-foreground">(you)</span>}
                </div>
                <div className="flex justify-start sm:justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyUid === account.uid || account.uid === currentUser?.uid}
                    onClick={() => void changeRole(account)}
                  >
                    {busyUid === account.uid ? "Saving…" : account.role === "admin" ? "Make member" : "Make admin"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Your own administrator role cannot be removed here. The final administrator is always protected.</p>
    </section>
  );
}
