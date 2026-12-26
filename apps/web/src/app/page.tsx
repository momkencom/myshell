"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useLocale } from "@/components/providers";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Blocks,
  Cloud,
  Code2,
  FileText,
  Fingerprint,
  Globe2,
  KeyRound,
  LockKeyhole,
  Moon,
  Network,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Sun,
  Webhook,
  Zap,
} from "lucide-react";

const features = [
  {
    index: "01",
    icon: ShieldCheck,
    en: "Local-first security",
    ar: "أمان يبدأ من الجهاز",
    enDesc:
      "Device-local policy is the final authority. Cloud settings can never weaken the local security ceiling.",
    arDesc:
      "سياسة الجهاز المحلية هي المرجع النهائي، ولا يمكن لإعدادات السحابة تجاوز حدود الأمان.",
    span: "md:col-span-2",
  },
  {
    index: "02",
    icon: Network,
    en: "Secure device connectivity",
    ar: "اتصال آمن بالأجهزة",
    enDesc:
      "Outbound encrypted agent tunnels connect your fleet without exposing inbound SSH ports.",
    arDesc: "أنفاق وكلاء مشفرة صادرة تربط أجهزتك دون كشف منافذ SSH الواردة.",
    span: "md:col-span-1",
  },
  {
    index: "03",
    icon: Blocks,
    en: "Model Context Protocol",
    ar: "بروتوكول سياق النماذج MCP",
    enDesc:
      "Manually configured MCP connections let you discover and govern tools from your own MCP servers.",
    arDesc:
      "اتصالات MCP اليدوية تتيح اكتشاف الأدوات والتحكم بها من خوادم MCP التي تضيفها.",
    span: "md:col-span-1",
  },
  {
    index: "04",
    icon: KeyRound,
    en: "OAuth 2.1 access",
    ar: "الوصول عبر OAuth 2.1",
    enDesc:
      "Scoped client credentials, authorization flows, and revocable access for integrations.",
    arDesc: "اعتمادات محددة النطاق وتدفقات تفويض وإمكانية إلغاء وصول التكاملات.",
    span: "md:col-span-1",
  },
  {
    index: "05",
    icon: Webhook,
    en: "Operational automation",
    ar: "أتمتة التشغيل والتنبيهات",
    enDesc:
      "Connect private MCP services and signed webhooks to your operational workflows.",
    arDesc: "اربط خوادم MCP الخاصة وإشعارات Webhook الموقّعة بسير العمل.",
    span: "md:col-span-1",
  },
];

const services = [
  {
    index: "01",
    icon: Server,
    en: "Device fleet",
    ar: "أسطول الأجهزة",
    descEn:
      "Enrollment, liveness telemetry, local policy enforcement, and browser automation lifecycle management.",
    descAr:
      "التسجيل ومراقبة الحالة وتطبيق السياسات المحلية وإدارة دورة حياة أتمتة المتصفح.",
  },
  {
    index: "02",
    icon: Activity,
    en: "Security & observability",
    ar: "الأمان والمراقبة",
    descEn:
      "Immutable audit trails, OAuth 2.1 activity, approval queues, and real-time operational signals.",
    descAr: "سجلات تدقيق واضحة ونشاط OAuth 2.1 وطوابير موافقات ومؤشرات تشغيل مباشرة.",
  },
];

export default function HomePage() {
  const { locale, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const router = useRouter();
  const ar = locale === "ar";
  const [mounted, setMounted] = React.useState(false);
  const [redirectingToSetup, setRedirectingToSetup] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  React.useEffect(() => {
    let active = true;
    void fetch("/v1/auth/setup/status", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? (res.json() as Promise<{ needsSetup?: boolean }>) : null))
      .then((data) => {
        if (!active || !data?.needsSetup) return;
        setRedirectingToSetup(true);
        router.replace("/setup");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  if (redirectingToSetup) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <RefreshCw className="size-4 animate-spin text-primary" aria-hidden="true" />
          <span>{ar ? "جارٍ التوجيه إلى الإعداد الأولي..." : "Redirecting to initial setup..."}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border/80 fluent-mica">
        <div className="mx-auto flex h-16 max-w-7xl 2xl:max-w-[1440px] items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-8 2xl:px-10">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-base font-bold tracking-tight whitespace-nowrap shrink-0"
          >
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground fluent-shadow-sm">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span>MyShell</span>
          </Link>

          <nav
            aria-label={ar ? "التنقل الرئيسي" : "Primary navigation"}
            className="hidden items-center gap-7 text-sm font-medium text-muted-foreground md:flex"
          >
            <a href="#platform" className="inline-flex min-h-[40px] items-center hover:text-foreground hover:underline underline-offset-4 whitespace-nowrap shrink-0 transition-colors">
              {ar ? "المنصة" : "Platform"}
            </a>
            <a href="#services" className="inline-flex min-h-[40px] items-center hover:text-foreground hover:underline underline-offset-4 whitespace-nowrap shrink-0 transition-colors">
              {ar ? "الخدمات" : "Services"}
            </a>
            <a href="#security" className="inline-flex min-h-[40px] items-center hover:text-foreground hover:underline underline-offset-4 whitespace-nowrap shrink-0 transition-colors">
              {ar ? "الأمان" : "Security"}
            </a>
            <Link href="/documentation/mcp" className="inline-flex min-h-[40px] items-center hover:text-foreground hover:underline underline-offset-4 whitespace-nowrap shrink-0 transition-colors">
              MCP
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 sm:px-3 text-xs font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap shrink-0 fluent-shadow-sm"
              aria-label={ar ? "Switch language to English" : "تغيير اللغة إلى العربية"}
            >
              <Globe2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{ar ? "EN" : "عربي"}</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={
                isDark
                  ? ar
                    ? "تبديل إلى الوضع الفاتح"
                    : "Switch to light mode"
                  : ar
                    ? "تبديل إلى الوضع الداكن"
                    : "Switch to dark mode"
              }
              className="inline-flex size-9 items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-accent transition-colors shrink-0 fluent-shadow-sm"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
            <Link
              href="/console"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 sm:px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap shrink-0 fluent-shadow-sm"
            >
              <span>{ar ? "دخول المنصة" : "Open console"}</span>
              <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border/80">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 surface-grid opacity-55 [mask-image:radial-gradient(ellipse_at_top,black_25%,transparent_75%)]"
          />
          <div className="relative mx-auto grid max-w-7xl 2xl:max-w-[1440px] gap-10 sm:gap-12 px-4 py-14 sm:px-6 md:py-20 lg:grid-cols-12 lg:items-center lg:gap-14 lg:px-8 2xl:px-10 2xl:py-24">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-xs font-medium text-primary">
                {ar
                  ? "MyShell · منصة موحدة للتحكم الآمن بالبنية التحتية"
                  : "MyShell · Unified control plane for secure operations"}
              </p>
              <h1 className="text-[clamp(2.15rem,4.2vw,3.6rem)] font-bold leading-[1.12] tracking-tight text-foreground">
                {ar ? (
                  <>
                    أجهزتك وتطبيقاتك وذكاؤك الاصطناعي،{" "}
                    <span className="text-primary">في منصة واحدة.</span>
                  </>
                ) : (
                  <>
                    Your devices, apps and AI —{" "}
                    <span className="text-primary">one control plane.</span>
                  </>
                )}
              </h1>
              <p className="max-w-xl text-base leading-8 text-muted-foreground sm:text-lg">
                {ar
                  ? "منصة تشغيل وإدارة عن بُعد تربط عملاء MCP بأجهزتك وتطبيقاتك عبر وكلاء مشفرين، وسياسات محلية صارمة، وأدوات تشغيل ومراقبة موحدة."
                  : "A secure remote operations platform connecting MCP clients to your devices and apps through encrypted outbound agents, strict local policies, and a unified console."}
              </p>
              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
                <Link
                  href="/console"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap"
                >
                  <span>{ar ? "ابدأ إدارة أجهزتك" : "Manage your fleet"}</span>
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                </Link>
                <Link
                  href="/documentation/mcp"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap"
                >
                  <Code2 className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>{ar ? "استكشف أدوات MCP" : "Explore MCP docs"}</span>
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <LockKeyhole className="size-3.5 text-primary" aria-hidden="true" />
                  {ar ? "أمان محلي أولاً" : "Local-first security"}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="size-3.5 text-primary" aria-hidden="true" />
                  {ar ? "اتصال صادر مشفر" : "Encrypted outbound tunnels"}
                </span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <Fingerprint className="size-3.5 text-primary" aria-hidden="true" />
                  OAuth 2.1
                </span>
              </div>
            </div>

            {/* Clean architectural request flow panel (zero nested boxes or fake pills) */}
            <div className="lg:col-span-5">
              <div className="overflow-hidden rounded-lg border border-border bg-card fluent-card">
                <div className="flex items-center justify-between border-b border-border/80 bg-surface-mica/70 px-5 py-3.5 text-xs">
                  <span className="font-medium text-foreground">
                    {ar ? "مسار التنفيذ والتحكم" : "Execution flow"}
                  </span>
                  <span className="text-muted-foreground">
                    {ar ? "اتصالات MCP اليدوية" : "Manual MCP connections"}
                  </span>
                </div>
                <div className="divide-y divide-border/80">
                  {[
                    {
                      step: "01",
                      title: ar ? "عميل الذكاء الاصطناعي" : "AI / MCP Client",
                      meta: "ChatGPT · Claude · Cursor",
                    },
                    {
                      step: "02",
                      title: ar ? "بوابة المصادقة والسياسات" : "OAuth 2.1 & Policy Gate",
                      meta: ar
                        ? "نطاقات محددة · موافقات · تدقيق"
                        : "Scoped tokens · Approvals · Audit",
                    },
                    {
                      step: "03",
                      title: ar ? "الوكيل المحلي أو التطبيق" : "Device Agent / App Action",
                      meta: ar
                        ? "نفق WebSocket مشفر · Fail-Closed"
                        : "Outbound WebSocket · Fail-closed",
                    },
                    {
                      step: "04",
                      title: ar ? "مخرجات منقّحة ومحدودة" : "Redacted, Bounded Output",
                      meta: ar
                        ? "حجب الأسرار · تسجيل كامل للعملية"
                        : "Secret redaction · Logged trace",
                    },
                  ].map((row) => (
                    <div key={row.step} className="flex items-start gap-4 px-5 py-4">
                      <span className="font-mono text-xs font-semibold text-primary tabular-nums pt-0.5 shrink-0">
                        {row.step}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-foreground">{row.title}</div>
                        <div className="text-xs text-muted-foreground">{row.meta}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Platform capabilities — asymmetric editorial bento */}
        <section id="platform" className="py-14 sm:py-20 lg:py-24">
          <div className="mx-auto max-w-7xl 2xl:max-w-[1440px] px-4 sm:px-6 lg:px-8 2xl:px-10">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-primary">
                {ar ? "منصة متكاملة" : "Unified platform"}
              </p>
              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                {ar ? "كل طبقات التشغيل في مكان واحد" : "Every layer of operations, in one place"}
              </h2>
              <p className="text-base leading-7 text-muted-foreground">
                {ar
                  ? "من الاتصال الآمن بالأجهزة إلى أدوات MCP المحكومة وسجلات التدقيق، تعمل MyShell كطبقة تحكم موحدة."
                  : "From secure device connectivity to governed MCP tools and audit trails, MyShell brings your operational workflows together."}
              </p>
            </div>

            <div className="mt-10 sm:mt-12 grid gap-4 md:grid-cols-3">
              {features.map((f) => {
                const Icon = f.icon;
                const isWide = f.span.includes("col-span-2");
                return (
                  <article
                    key={f.en}
                    className={`rounded-lg border border-border bg-card p-6 fluent-card transition-colors duration-150 hover:border-primary/40 flex flex-col justify-between ${f.span}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <span dir="ltr" className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                          {f.index}.
                        </span>
                        <Icon className="size-4 text-primary shrink-0" aria-hidden="true" />
                      </div>
                      <h3 className="mt-5 text-base font-semibold text-foreground">
                        {ar ? f.ar : f.en}
                      </h3>
                      <p className="mt-2 text-sm leading-7 text-muted-foreground max-w-2xl">
                        {ar ? f.arDesc : f.enDesc}
                      </p>
                    </div>
                    {isWide && (
                      <div className="mt-6 pt-4 border-t border-border/80 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                        <div>
                          <div className="font-medium text-foreground">
                            {ar ? "وضع البداية" : "Default posture"}
                          </div>
                          <div className="text-muted-foreground mt-0.5">
                            {ar ? "قراءة فقط عند الإقران" : "Read-only on enrollment"}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-foreground">
                            {ar ? "الإجراءات الحساسة" : "Sensitive actions"}
                          </div>
                          <div className="text-muted-foreground mt-0.5">
                            {ar ? "موافقة بشرية صريحة" : "Explicit human approval"}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-foreground">
                            {ar ? "السياسة السحابية" : "Cloud policy ceiling"}
                          </div>
                          <div className="text-muted-foreground mt-0.5">
                            {ar ? "تقييد فقط ولا توسيع" : "Can tighten, never expand"}
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Services — balanced 2-column architectural band */}
        <section id="services" className="border-t border-border/80 bg-surface-mica/55 py-14 sm:py-20 lg:py-24">
          <div className="mx-auto max-w-7xl 2xl:max-w-[1440px] px-4 sm:px-6 lg:px-8 2xl:px-10">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <p className="text-xs font-medium text-primary">{ar ? "الخدمات" : "Services"}</p>
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  {ar ? "خدمات مصممة لفرق التشغيل" : "Built for modern operations teams"}
                </h2>
              </div>
              <Link
                href="/console"
                className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-semibold text-primary hover:underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                <span>{ar ? "افتح مساحة العمل" : "Open workspace"}</span>
                <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-10 grid gap-8 md:grid-cols-2">
              {services.map((s) => {
                const Icon = s.icon;
                const bullets =
                  s.index === "01"
                    ? ar
                      ? [
                          "تشفير كامل عبر أنفاق WebSocket الصادرة",
                          "التحقق الثنائي لمفاتيح Ed25519 عند كل اتصال",
                          "فرض المسارات المسموحة وأمر التنفيذ محلياً",
                        ]
                      : [
                          "Encrypted outbound WebSocket relay tunnels",
                          "Per-connection Ed25519 key challenge proof",
                          "Local enforcement of allowed workspace roots",
                        ]
                    : ar
                      ? [
                          "طابور موافقات للعمليات عالية الخطورة",
                          "تخزين الأسرار داخل الخزنة وحقنها وقت التنفيذ",
                          "تتبع نشاط OAuth 2.1 وإدارة الجلسات الفعالة",
                        ]
                      : [
                          "Approval queue for high-impact operations",
                          "Vault secret storage injected strictly at runtime",
                          "OAuth 2.1 token scoping and active session audit",
                        ];
                return (
                  <div key={s.en} className="border-t border-border pt-6 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <span dir="ltr" className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                        {s.index}.
                      </span>
                      <Icon className="size-5 text-primary shrink-0" aria-hidden="true" />
                    </div>
                    <h3 className="text-lg font-semibold text-foreground">{ar ? s.ar : s.en}</h3>
                    <p className="text-sm leading-7 text-muted-foreground">
                      {ar ? s.descAr : s.descEn}
                    </p>
                    <ul className="pt-2 space-y-1.5 text-xs text-muted-foreground">
                      {bullets.map((b) => (
                        <li key={b} className="flex items-center gap-2">
                          <span className="text-primary font-semibold" aria-hidden="true">·</span>
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Security band */}
        <section
          id="security"
          className="border-y border-border/80 bg-[#18202c] py-14 text-[#f5f5f5] dark:bg-surface-mica dark:text-foreground sm:py-20 lg:py-24"
        >
          <div className="mx-auto grid max-w-7xl 2xl:max-w-[1440px] gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:items-center lg:px-8 2xl:px-10">
            <div className="lg:col-span-6 space-y-4">
              <p className="text-xs font-medium text-[#6cb8f6] dark:text-primary">
                {ar ? "الأمان والحوكمة" : "Security & governance"}
              </p>
              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                {ar
                  ? "السياسة المحلية هي خط الدفاع الأخير"
                  : "Your local policy is the final line of defense"}
              </h2>
              <p className="max-w-xl text-base leading-8 text-[#c7d1de] dark:text-muted-foreground">
                {ar
                  ? "تُقيّم العمليات على الجهاز نفسه. تبدأ الأجهزة الجديدة بوضع القراءة فقط، وتبقى العمليات الحساسة خاضعة للموافقة، ولا تستطيع السياسة السحابية توسيع صلاحيات الجهاز المحلية."
                  : "Operations are evaluated on the device itself. New devices start read-only, sensitive actions remain approval-gated, and cloud policy cannot expand local device permissions."}
              </p>
            </div>

            <div className="lg:col-span-6 grid divide-y divide-white/10 dark:divide-border border-t border-white/10 sm:grid-cols-2 sm:divide-y-0 sm:border-t-0 sm:gap-px sm:bg-white/10 dark:sm:bg-border sm:border sm:border-white/10 dark:sm:border-border rounded-lg overflow-hidden">
              {[
                { i: LockKeyhole, t: ar ? "سياسة Fail-Closed" : "Fail-closed policy" },
                { i: Fingerprint, t: ar ? "اعتمادات محددة النطاق" : "Scoped credentials" },
                { i: FileText, t: ar ? "سجل تدقيق شامل" : "Immutable audit trail" },
                { i: Webhook, t: ar ? "تنبيهات أمنية موقّعة" : "Signed security alerts" },
              ].map((x) => {
                const Icon = x.i;
                return (
                  <div
                    key={x.t}
                    className="flex items-center gap-3 bg-[#18202c] dark:bg-card px-5 py-5"
                  >
                    <Icon className="size-4 text-[#6cb8f6] dark:text-primary shrink-0" aria-hidden="true" />
                    <span className="text-sm font-medium">{x.t}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="py-20">
          <div className="mx-auto max-w-3xl px-4 text-center sm:px-6 space-y-5">
            <span className="mx-auto flex size-11 items-center justify-center rounded-xl border border-border bg-card text-primary">
              <Cloud className="size-5" aria-hidden="true" />
            </span>
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              {ar
                ? "ابدأ ببناء بيئة تشغيل أكثر ترابطاً"
                : "Bring your operations into one secure workspace"}
            </h2>
            <p className="mx-auto max-w-xl text-base leading-7 text-muted-foreground">
              {ar
                ? "اربط أول جهاز وأضف اتصال MCP يدوياً وابدأ إدارة أجهزتك وأدواتك من لوحة موحدة."
                : "Connect your first device, add a manual MCP server connection, and manage your fleet from one workspace."}
            </p>
            <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
              <Link
                href="/console"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap"
              >
                <span>{ar ? "افتح لوحة التحكم" : "Open the console"}</span>
                <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
              </Link>
              <Link
                href="/documentation/mcp"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border bg-card px-6 text-sm font-medium hover:bg-accent transition-colors whitespace-nowrap"
              >
                <span>{ar ? "وثائق MCP" : "MCP documentation"}</span>
                <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border/80 bg-surface-mica/55">
        <div className="mx-auto flex max-w-7xl 2xl:max-w-[1440px] flex-col gap-4 px-4 py-7 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8 2xl:px-10">
          <span>
            © {new Date().getFullYear()} MyShell. {ar ? "جميع الحقوق محفوظة." : "All rights reserved."}
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/documentation/mcp" className="inline-flex min-h-[40px] items-center hover:text-foreground transition-colors">
              {ar ? "وثائق MCP" : "MCP Docs"}
            </Link>
            <Link href="/documentation/mcp/tools" className="inline-flex min-h-[40px] items-center hover:text-foreground transition-colors">
              {ar ? "أدوات MCP" : "MCP Tools"}
            </Link>
            <Link href="/console" className="inline-flex min-h-[40px] items-center hover:text-foreground transition-colors">
              {ar ? "لوحة التحكم" : "Console"}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
