"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authFetch } from "@/components/providers";
import { useAuth } from "@/components/providers";

export default function SetupPage() {
  const router = useRouter();
  const { user, authLoading, refreshUser } = useAuth();
  const [needsSetup, setNeedsSetup] = React.useState<boolean | null>(null);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let active = true;
    void authFetch("/v1/auth/setup/status", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json() as { needsSetup?: boolean };
        if (active) setNeedsSetup(Boolean(data.needsSetup));
      })
      .catch(() => { if (active) setError("Unable to check setup status. Refresh and try again."); });
    return () => { active = false; };
  }, []);

  React.useEffect(() => {
    if (!authLoading && user?.isAdmin) router.replace("/");
  }, [authLoading, user, router]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirm) { setError("Passwords do not match."); return; }
    setBusy(true);
    try {
      const response = await authFetch("/v1/auth/setup", {
        method: "POST",
        body: JSON.stringify({ displayName: name, email, password }),
      });
      const data = await response.json() as { user?: { isAdmin?: boolean }; error?: string; message?: string };
      if (!response.ok || !data.user?.isAdmin) {
        if (response.status === 409) setNeedsSetup(false);
        throw new Error(data.error ?? data.message ?? "Administrator setup failed.");
      }
      await refreshUser();
      router.replace("/");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Administrator setup failed.");
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-5">
      <section className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 sm:p-8 shadow-sm">
        <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="size-6" /></div>
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">MyShell · First run</p>
          <h1 className="text-2xl font-bold tracking-tight">Create administrator</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">Create the first owner account to secure and manage this MyShell workspace.</p>
        </div>
        {needsSetup === null ? <p className="text-sm text-muted-foreground">Checking setup availability…</p> : needsSetup ? (
          <form onSubmit={(event) => void submit(event)} className="space-y-3">
            <label className="block space-y-1.5 text-sm font-medium">Administrator name
              <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoComplete="name" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder="Your name" />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">Email address
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder="admin@example.com" />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder="At least 12 characters" />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">Confirm password
              <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder="Repeat your password" />
            </label>
            {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={busy} className="h-11 w-full">{busy ? "Creating administrator…" : "Create administrator account"}</Button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg border p-3 text-sm"><CheckCircle2 className="mt-0.5 size-5 text-emerald-600" /><p>Initial setup is already complete. Administrator registration is permanently closed.</p></div>
            <Button className="w-full" onClick={() => router.replace("/")}>Go to sign in</Button>
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">This page is available only before the first account is created.</p>
      </section>
    </main>
  );
}
