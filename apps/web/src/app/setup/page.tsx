"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authFetch, useAuth, useLocale } from "@/components/providers";

export default function SetupPage() {
  const router = useRouter();
  const { user, authLoading, refreshUser } = useAuth();
  const { locale, toggleLocale, t } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const isAr = locale === "ar";
  const [mounted, setMounted] = React.useState(false);

  const [needsSetup, setNeedsSetup] = React.useState<boolean | null>(null);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [setupPassword, setSetupPassword] = React.useState("");
  const [showSetupPassword, setShowSetupPassword] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirm, setShowConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    let active = true;
    void authFetch("/v1/auth/setup/status", { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as { needsSetup?: boolean };
        if (active) setNeedsSetup(Boolean(data.needsSetup));
      })
      .catch(() => {
        if (active) {
          setError(
            isAr
              ? "تعذر التحقق من حالة الإعداد. حدّث الصفحة وحاول مرة أخرى."
              : "Unable to check setup status. Refresh and try again.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [isAr]);

  React.useEffect(() => {
    if (!authLoading && user?.isAdmin) router.replace("/console");
  }, [authLoading, user, router]);

  const isDark = mounted && resolvedTheme === "dark";
  const setupPasswordInvalid = setupPassword.length > 0 && setupPassword.length !== 9;
  const passwordTooShort = password.length > 0 && password.length < 12;
  const passwordsMismatch = confirm.length > 0 && password !== confirm;

  function formatSetupError(code?: string): string {
    if (code === "admin-setup-password-not-configured") {
      return isAr
        ? "لم يتم ضبط كلمة مرور إعداد المسؤول (9 أرقام) في الخادم."
        : "Administrator setup password (9 digits) is not configured on the server.";
    }
    if (code === "invalid-admin-setup-password") {
      return isAr
        ? "كلمة مرور إعداد المسؤول غير صحيحة."
        : "Invalid administrator setup password.";
    }
    if (code === "too-many-attempts") {
      return isAr
        ? "محاولات كثيرة جداً. انتظر قليلاً ثم حاول مرة أخرى."
        : "Too many attempts. Please wait and try again.";
    }
    if (code === "setup-already-completed") {
      return isAr
        ? "اكتمل الإعداد الأولي بالفعل."
        : "Initial setup has already been completed.";
    }
    return code || (isAr ? "تعذر إعداد حساب المسؤول." : "Administrator setup failed.");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!/^\d{9}$/.test(setupPassword)) {
      setError(
        isAr
          ? "يجب أن تتكون كلمة مرور إعداد المسؤول من 9 أرقام."
          : "Administrator setup password must be exactly 9 digits.",
      );
      return;
    }
    if (password.length < 12) {
      setError(
        isAr
          ? "يجب أن تتكون كلمة المرور من 12 حرفاً على الأقل."
          : "Password must be at least 12 characters long.",
      );
      return;
    }
    if (password !== confirm) {
      setError(isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const response = await authFetch("/v1/auth/setup", {
        method: "POST",
        headers: { "x-myshell-setup-password": setupPassword },
        body: JSON.stringify({ displayName: name, email, password }),
      });
      const data = (await response.json()) as {
        user?: { isAdmin?: boolean };
        error?: string;
        message?: string;
      };
      if (!response.ok || !data.user?.isAdmin) {
        if (response.status === 409) setNeedsSetup(false);
        throw new Error(formatSetupError(data.error ?? data.message));
      }
      setSetupPassword("");
      await refreshUser();
      router.replace("/console");
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : isAr
            ? "تعذر إعداد حساب المسؤول."
            : "Administrator setup failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  const principles = [
    {
      index: "01",
      title: isAr ? "إعداد لمرة واحدة فقط" : "One-time workspace claim",
      desc: isAr
        ? "تُغلق هذه الصفحة تلقائياً ونهائياً بمجرد إنشاء أول حساب مسؤول."
        : "This route closes permanently as soon as the first administrator account is saved.",
    },
    {
      index: "02",
      title: isAr ? "سياسة أمان محلية أولاً" : "Local-first policy authority",
      desc: isAr
        ? "تبدأ الأجهزة المرتبطة بوضع القراءة فقط ولا يمكن للسحابة تجاوز حدود الجهاز."
        : "Paired devices start read-only, and cloud rules can never weaken local guardrails.",
    },
    {
      index: "03",
      title: isAr ? "وصول موحد للوحة والتحكم" : "Unified console & control plane",
      desc: isAr
        ? "يدير حسابك مساحة عمل الأجهزة واتصالات MCP اليدوية ولوحة المشرف العام."
        : "Your administrator account unlocks the tenant console, manual MCP connections, and admin plane.",
    },
  ];

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="relative min-h-screen bg-background text-foreground flex flex-col">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 surface-grid opacity-55 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_78%)]"
      />

      <header className="relative z-10 flex h-16 items-center justify-between gap-4 border-b border-border/80 bg-background/85 px-4 sm:px-6 lg:px-10 backdrop-blur-md">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Shield className="size-4" aria-hidden="true" />
          </span>
          <span className="text-base font-bold tracking-tight">MyShell</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleLocale}
            className="min-h-[38px] gap-1.5"
          >
            <Globe className="size-3.5" aria-hidden="true" />
            <span>{isAr ? "English" : "العربية"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={isDark ? t.actions.toggleThemeLight : t.actions.toggleThemeDark}
            className="size-[38px]"
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </header>

      <main className="relative z-10 flex-1 mx-auto flex w-full max-w-5xl items-center px-4 py-10 sm:px-6 lg:py-16">
        <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center lg:gap-14">
          <div className="hidden lg:block lg:col-span-6 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-primary">
                MyShell · {isAr ? "الإعداد الأولي" : "Initial setup"}
              </p>
              <h1 className="text-4xl font-bold tracking-tight leading-[1.15] text-foreground">
                {isAr
                  ? "أمّن مساحة عملك وابدأ إدارة أجهزتك."
                  : "Claim your workspace and secure your fleet."}
              </h1>
              <p className="max-w-lg text-base leading-7 text-muted-foreground">
                {isAr
                  ? "أنشئ حساب المالك الأول للوصول إلى وحدة التحكم المركزية، وربط الأجهزة عبر وكلاء مشفرين، وإدارة اتصالات MCP اليدوية."
                  : "Create the first administrator account to manage paired devices, manual MCP connections, and the admin plane."}
              </p>
            </div>

            <div className="divide-y divide-border/80 border-t border-border/80">
              {principles.map((item) => (
                <div key={item.index} className="flex gap-4 py-4">
                  <span dir="ltr" className="font-mono text-xs font-semibold text-primary tabular-nums pt-0.5 shrink-0">
                    {item.index}.
                  </span>
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-foreground">{item.title}</h2>
                    <p className="text-xs leading-6 text-muted-foreground">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <section
            aria-labelledby="setup-title"
            className="w-full max-w-md mx-auto lg:max-w-none lg:col-span-6 rounded-xl border border-border bg-card p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-primary lg:hidden">
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>MyShell · {isAr ? "الإعداد الأولي" : "Initial setup"}</span>
              </div>
              <h2 id="setup-title" className="text-xl sm:text-2xl font-bold tracking-tight">
                {isAr ? "إنشاء حساب المسؤول" : "Create administrator"}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {isAr
                  ? "تتوفر هذه الخطوة مرة واحدة فقط قبل إنشاء الحساب الأول."
                  : "Available once before the first administrator account is created."}
              </p>
            </div>

            {needsSetup === null ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-3 py-10 text-sm text-muted-foreground"
              >
                <RefreshCw className="size-5 animate-spin text-primary" aria-hidden="true" />
                <p>{isAr ? "جارٍ التحقق من حالة الإعداد..." : "Checking setup availability..."}</p>
                {error ? (
                  <p
                    role="alert"
                    className="w-full rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
                  >
                    {error}
                  </p>
                ) : null}
              </div>
            ) : needsSetup ? (
              <form onSubmit={(event) => void submit(event)} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="setup-name" className="block text-xs font-medium text-foreground">
                    {isAr ? "اسم المسؤول" : "Administrator name"}
                  </label>
                  <Input
                    id="setup-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    maxLength={100}
                    autoComplete="name"
                    className="h-11"
                    placeholder={t.auth.displayNamePlaceholder}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setup-email" className="block text-xs font-medium text-foreground">
                    {t.auth.emailPlaceholder}
                  </label>
                  <Input
                    id="setup-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    className="h-11"
                    placeholder="admin@company.com"
                    dir="ltr"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setup-admin-password" className="block text-xs font-medium text-foreground">
                    {isAr ? "كلمة مرور إعداد المسؤول (9 أرقام)" : "Administrator setup password (9 digits)"}
                  </label>
                  <div className="relative">
                    <Input
                      id="setup-admin-password"
                      type={showSetupPassword ? "text" : "password"}
                      inputMode="numeric"
                      pattern="[0-9]{9}"
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value.replace(/\D/g, "").slice(0, 9))}
                      required
                      minLength={9}
                      maxLength={9}
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={setupPasswordInvalid || undefined}
                      className="h-11 pe-11 font-mono placeholder:font-sans tabular-nums tracking-widest"
                      placeholder={isAr ? "أدخل 9 أرقام" : "Enter 9 digits"}
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSetupPassword((prev) => !prev)}
                      aria-label={
                        showSetupPassword
                          ? isAr
                            ? "إخفاء كلمة مرور إعداد المسؤول"
                            : "Hide setup password"
                          : isAr
                            ? "إظهار كلمة مرور إعداد المسؤول"
                            : "Show setup password"
                      }
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      {showSetupPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <p className={`text-[11px] tabular-nums ${setupPasswordInvalid ? "text-destructive" : "text-muted-foreground"}`}>
                    {setupPasswordInvalid
                      ? isAr
                        ? `يتطلب 9 أرقام (${setupPassword.length}/9)`
                        : `${9 - setupPassword.length} more digit${9 - setupPassword.length === 1 ? "" : "s"} required`
                      : isAr
                        ? "تُضبط MYSHELL_ADMIN_SETUP_PASSWORD في متغيرات بيئة الخادم فقط (9 أرقام)."
                        : "Set MYSHELL_ADMIN_SETUP_PASSWORD in server environment only (9 digits)."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setup-password" className="block text-xs font-medium text-foreground">
                    {t.auth.passwordPlaceholder}
                  </label>
                  <div className="relative">
                    <Input
                      id="setup-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={12}
                      maxLength={256}
                      autoComplete="new-password"
                      aria-invalid={passwordTooShort || undefined}
                      className="h-11 pe-11"
                      placeholder={isAr ? "12 حرفاً على الأقل" : "At least 12 characters"}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword
                          ? isAr
                            ? "إخفاء كلمة المرور"
                            : "Hide password"
                          : isAr
                            ? "إظهار كلمة المرور"
                            : "Show password"
                      }
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <p className={`text-[11px] tabular-nums ${passwordTooShort ? "text-destructive" : "text-muted-foreground"}`}>
                    {passwordTooShort
                      ? isAr
                        ? `متبقٍ ${12 - password.length} حرفاً`
                        : `${12 - password.length} more characters required`
                      : isAr
                        ? "استخدم 12 حرفاً على الأقل لحماية حساب المالك."
                        : "Use at least 12 characters to protect the owner account."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setup-confirm" className="block text-xs font-medium text-foreground">
                    {isAr ? "تأكيد كلمة المرور" : "Confirm password"}
                  </label>
                  <div className="relative">
                    <Input
                      id="setup-confirm"
                      type={showConfirm ? "text" : "password"}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      required
                      minLength={12}
                      maxLength={256}
                      autoComplete="new-password"
                      aria-invalid={passwordsMismatch || undefined}
                      className="h-11 pe-11"
                      placeholder={isAr ? "أعد إدخال كلمة المرور" : "Repeat your password"}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((prev) => !prev)}
                      aria-label={
                        showConfirm
                          ? isAr
                            ? "إخفاء تأكيد كلمة المرور"
                            : "Hide confirmation password"
                          : isAr
                            ? "إظهار تأكيد كلمة المرور"
                            : "Show confirmation password"
                      }
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  {passwordsMismatch ? (
                    <p className="text-[11px] text-destructive">
                      {isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match."}
                    </p>
                  ) : null}
                </div>

                {error ? (
                  <p
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
                  >
                    {error}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  size="lg"
                  disabled={busy}
                  aria-busy={busy}
                  className="h-11 w-full font-semibold"
                >
                  {busy ? (
                    <>
                      <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
                      <span>{isAr ? "جارٍ إنشاء حساب المسؤول..." : "Creating administrator..."}</span>
                    </>
                  ) : isAr ? (
                    "إنشاء حساب المسؤول"
                  ) : (
                    "Create administrator account"
                  )}
                </Button>
              </form>
            ) : (
              <div className="space-y-4">
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-lg border border-border bg-surface-sunken/70 p-4 text-sm"
                >
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
                  <p className="leading-relaxed text-foreground">
                    {isAr
                      ? "اكتمل الإعداد الأولي بالفعل. تم إغلاق تسجيل حساب المسؤول نهائياً."
                      : "Initial setup is already complete. Administrator registration is permanently closed."}
                  </p>
                </div>
                <Button className="w-full h-11 font-semibold" onClick={() => router.replace("/console")}>
                  {isAr ? "الانتقال إلى تسجيل الدخول" : "Go to sign in"}
                </Button>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
