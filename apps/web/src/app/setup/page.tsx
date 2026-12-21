"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authFetch } from "@/components/providers";
import { useAuth, useLocale } from "@/components/providers";

export default function SetupPage() {
  const router = useRouter();
  const { user, authLoading, refreshUser } = useAuth();
  const { locale, toggleLocale, t } = useLocale();
  const isAr = locale === "ar";
  const [needsSetup, setNeedsSetup] = React.useState<boolean | null>(null);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [setupKey, setSetupKey] = React.useState("");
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
      .catch(() => { if (active) setError(isAr ? "تعذر التحقق من حالة الإعداد. حدّث الصفحة وحاول مرة أخرى." : "Unable to check setup status. Refresh and try again."); });
    return () => { active = false; };
  }, [isAr]);

  React.useEffect(() => {
    if (!authLoading && user?.isAdmin) router.replace("/");
  }, [authLoading, user, router]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirm) { setError(isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match."); return; }
    setBusy(true);
    try {
      const response = await authFetch("/v1/auth/setup", {
        method: "POST",
        headers: { "x-myshell-setup-key": setupKey },
        body: JSON.stringify({ displayName: name, email, password }),
      });
      const data = await response.json() as { user?: { isAdmin?: boolean }; error?: string; message?: string };
      if (!response.ok || !data.user?.isAdmin) {
        if (response.status === 409) setNeedsSetup(false);
        throw new Error(data.error ?? data.message ?? (isAr ? "تعذر إعداد حساب المسؤول." : "Administrator setup failed."));
      }
      setSetupKey("");
      await refreshUser();
      router.replace("/");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (isAr ? "تعذر إعداد حساب المسؤول." : "Administrator setup failed."));
    } finally { setBusy(false); }
  }

  return (
    <main dir={locale === "ar" ? "rtl" : "ltr"} className="min-h-screen bg-background text-foreground flex items-center justify-center p-5">
      <section aria-labelledby="setup-title" className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-3"><div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="size-6" aria-hidden="true" /></div><Button type="button" variant="outline" size="sm" onClick={toggleLocale} className="min-h-[40px]">{isAr ? "English" : "العربية"}</Button></div>
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">MyShell · {isAr ? "الإعداد الأولي" : "First run"}</p>
          <h1 id="setup-title" className="text-2xl font-bold tracking-tight">{isAr ? "إنشاء حساب المسؤول" : "Create administrator"}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{isAr ? "أنشئ حساب المالك الأول لتأمين مساحة عمل MyShell وإدارتها." : "Create the first owner account to secure and manage this MyShell workspace."}</p>
        </div>
        {needsSetup === null ? <div role="status" aria-live="polite" className="space-y-2 text-sm text-muted-foreground"><p>{isAr ? "جارٍ التحقق من إمكانية الإعداد…" : "Checking setup availability…"}</p>{error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-destructive">{error}</p>}</div> : needsSetup ? (
          <form onSubmit={(event) => void submit(event)} className="space-y-3">
            <label htmlFor="setup-name" className="block space-y-1.5 text-sm font-medium">{isAr ? "اسم المسؤول" : "Administrator name"}
              <input id="setup-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoComplete="name" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder={t.auth.displayNamePlaceholder} />
            </label>
            <label htmlFor="setup-email" className="block space-y-1.5 text-sm font-medium">{t.auth.emailPlaceholder}
              <input id="setup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder="admin@example.com" dir="ltr" />
            </label>
            <label htmlFor="setup-key" className="block space-y-1.5 text-sm font-medium">{isAr ? "مفتاح إعداد المدير (API Key)" : "Administrator setup API key"}
              <input id="setup-key" type="password" value={setupKey} onChange={(e) => setSetupKey(e.target.value)} required minLength={32} maxLength={512} autoComplete="off" spellCheck={false} className="h-11 w-full rounded-lg border bg-background px-3 font-normal font-mono" placeholder={isAr ? "أدخل المفتاح الذي أعددته في الخادم" : "Enter the key configured on the server"} dir="ltr" />
              <span className="block text-xs font-normal text-muted-foreground">{isAr ? "يُضبط MYSHELL_ADMIN_SETUP_KEY في متغيرات بيئة الخادم فقط، ولا يُخزن في المتصفح." : "Set MYSHELL_ADMIN_SETUP_KEY in server environment only. The key is never stored in the browser."}</span>
            </label>
            <label htmlFor="setup-password" className="block space-y-1.5 text-sm font-medium">{t.auth.passwordPlaceholder}
              <input id="setup-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder={isAr ? "12 حرفاً على الأقل" : "At least 12 characters"} />
            </label>
            <label htmlFor="setup-confirm" className="block space-y-1.5 text-sm font-medium">{isAr ? "تأكيد كلمة المرور" : "Confirm password"}
              <input id="setup-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password" className="h-11 w-full rounded-lg border bg-background px-3 font-normal" placeholder={isAr ? "أعد إدخال كلمة المرور" : "Repeat your password"} />
            </label>
            {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={busy} aria-busy={busy} className="h-11 w-full">{busy ? (isAr ? "جارٍ إنشاء حساب المسؤول…" : "Creating administrator…") : (isAr ? "إنشاء حساب المسؤول" : "Create administrator account")}</Button>
          </form>
        ) : (
          <div className="space-y-4">
            <div role="status" className="flex items-start gap-2 rounded-lg border p-3 text-sm"><CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden="true" /><p>{isAr ? "اكتمل الإعداد الأولي بالفعل. تم إغلاق تسجيل حساب المسؤول نهائياً." : "Initial setup is already complete. Administrator registration is permanently closed."}</p></div>
            <Button className="w-full min-h-[44px]" onClick={() => router.replace("/")}>{isAr ? "الانتقال إلى تسجيل الدخول" : "Go to sign in"}</Button>
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">{isAr ? "تتوفر هذه الصفحة قبل إنشاء الحساب الأول فقط." : "This page is available only before the first account is created."}</p>
      </section>
    </main>
  );
}
