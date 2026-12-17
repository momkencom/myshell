"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

export function PasswordChangeDialog() {
  const [open, setOpen] = React.useState(false);
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const reset = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword.length < 12) {
      toast.error("New password must be at least 12 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("The new passwords do not match.");
      return;
    }
    setSaving(true);
    try {
      const response = await authFetch("/v1/auth/password/change", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json() as { error?: string; message?: string };
      if (!response.ok) {
        const code = data.error ?? data.message ?? "password-change-failed";
        if (code === "invalid-current-password") throw new Error("Current password is incorrect.");
        if (code === "weak-password") throw new Error("New password must be at least 12 characters.");
        throw new Error("Could not change password. Please try again.");
      }
      reset();
      setOpen(false);
      toast.success("Password changed. Other active sessions have been signed out.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change password.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={() => setOpen(true)}
        aria-label="Change password"
        title="Change password"
        className="min-h-[44px] min-w-[40px] lg:size-9 lg:min-h-0 lg:min-w-0 shrink-0 text-muted-foreground hover:text-foreground"
      >
        <KeyRound className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) reset(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>
              Choose a new password. For your security, all other active sessions will be signed out.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void submit(event)} className="min-w-0 space-y-3">
            <Input
              type="password"
              autoComplete="current-password"
              required
              maxLength={256}
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              placeholder="Current password"
              className="min-h-[44px]"
            />
            <Input
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={256}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="New password (at least 12 characters)"
              className="min-h-[44px]"
            />
            <Input
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={256}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Confirm new password"
              className="min-h-[44px]"
            />
            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-[44px]" disabled={saving} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" className="min-h-[44px]" disabled={saving || !currentPassword || !newPassword || !confirmPassword}>
                {saving ? "Saving…" : "Update password"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
