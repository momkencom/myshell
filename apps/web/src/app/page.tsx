"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "@/components/providers";
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, Blocks, CheckCircle2,
  Cloud, Code2, FileText, Fingerprint, FolderKanban, Globe2, KeyRound,
  LockKeyhole, Network, Server, ShieldCheck, TerminalSquare, Webhook, Zap,
} from "lucide-react";

const features = [
  { icon: ShieldCheck, en: "Local-first security", ar: "أمان يبدأ من الجهاز", enDesc: "Device-local policy is the final authority. Cloud settings can never weaken the local security ceiling.", arDesc: "سياسة الجهاز المحلية هي المرجع النهائي، ولا يمكن لإعدادات السحابة تجاوز حدود الأمان." },
  { icon: Network, en: "Secure device connectivity", ar: "اتصال آمن بالأجهزة", enDesc: "Outbound encrypted agent tunnels connect your fleet without exposing inbound SSH ports.", arDesc: "أنفاق وكلاء مشفرة صادرة تربط أجهزتك دون كشف منافذ SSH الواردة." },
  { icon: Blocks, en: "Model Context Protocol", ar: "بروتوكول سياق النماذج MCP", enDesc: "A Streamable HTTP gateway exposes governed tools to ChatGPT, Claude, Cursor and MCP clients.", arDesc: "بوابة Streamable HTTP تتيح أدوات محكومة لـ ChatGPT وClaude وCursor وعملاء MCP." },
  { icon: KeyRound, en: "OAuth 2.1 access", ar: "الوصول عبر OAuth 2.1", enDesc: "Scoped client credentials, authorization flows and revocable access for integrations.", arDesc: "اعتمادات محددة النطاق وتدفقات تفويض وإمكانية إلغاء وصول التكاملات." },
  { icon: Webhook, en: "Operational automation", ar: "أتمتة التشغيل والتنبيهات", enDesc: "Connect services, jobs and webhook notifications to your operational workflows.", arDesc: "اربط الخدمات والمهام وإشعارات Webhook بسير العمل التشغيلي." },
];

const services = [
  { icon: Server, en: "Device fleet", ar: "أسطول الأجهزة", descEn: "Enrollment, health, policy and lifecycle management.", descAr: "التسجيل والصحة والسياسات وإدارة دورة حياة الأجهزة." },
  { icon: Activity, en: "Security & observability", ar: "الأمان والمراقبة", descEn: "Audit events, OAuth activity and operational signals.", descAr: "سجل التدقيق ونشاط OAuth ومؤشرات التشغيل." },
];

export default function HomePage() {
  const { locale, toggleLocale } = useLocale();
  const router = useRouter();
  const ar = locale === "ar";
  const [redirectingToSetup, setRedirectingToSetup] = React.useState(false);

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
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        {ar ? "جارٍ التوجيه إلى الإعداد الأولي..." : "Redirecting to initial setup..."}
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-hidden bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground"><ShieldCheck className="size-5" /></span>
            <span className="text-lg font-bold tracking-tight">MyShell</span>
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex">
            <a href="#platform" className="hover:text-foreground">{ar ? "المنصة" : "Platform"}</a>
            <a href="#services" className="hover:text-foreground">{ar ? "الخدمات" : "Services"}</a>
            <a href="#security" className="hover:text-foreground">{ar ? "الأمان" : "Security"}</a>
            <Link href="/documentation/mcp" className="hover:text-foreground">MCP</Link>
          </nav>
          <div className="flex items-center gap-2">
            <button onClick={toggleLocale} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted" aria-label={ar ? "تغيير اللغة إلى الإنجليزية" : "Switch language to Arabic"}><Globe2 className="size-4" />{ar ? "English" : "العربية"}</button>
            <Link href="/console" className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm hover:opacity-90">{ar ? "دخول المنصة" : "Open console"}<ArrowUpRight className="size-4" /></Link>
          </div>
        </div>
        <nav aria-label={ar ? "التنقل في الصفحة" : "Page navigation"} className="border-t px-4 py-2 md:hidden">
          <div className="mx-auto flex max-w-7xl items-center gap-2 overflow-x-auto pb-1 text-xs font-medium text-muted-foreground [scrollbar-width:thin]">
            <a href="#platform" className="shrink-0 rounded-full px-3 py-2 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{ar ? "المنصة" : "Platform"}</a>
            <a href="#services" className="shrink-0 rounded-full px-3 py-2 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{ar ? "الخدمات" : "Services"}</a>
            <a href="#security" className="shrink-0 rounded-full px-3 py-2 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{ar ? "الأمان" : "Security"}</a>
            <Link href="/documentation/mcp" className="shrink-0 rounded-full px-3 py-2 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">MCP</Link>
          </div>
        </nav>
      </header>

      <main>
        <section className="relative isolate">
          <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,var(--tw-gradient-stops))] from-primary/15 via-background to-background" />
          <div className="mx-auto grid max-w-7xl gap-14 px-4 pb-20 pt-20 sm:px-6 md:pt-28 lg:grid-cols-[1.08fr_.92fr] lg:items-center lg:px-8 lg:pb-28">
            <div className="max-w-3xl">
              <div className="mb-7 inline-flex items-center gap-2 rounded-full border bg-card/80 px-3 py-1.5 text-xs font-semibold text-muted-foreground shadow-sm"><span className="size-2 rounded-full bg-emerald-500" />{ar ? "منصة موحدة للتحكم الآمن بالبنية التحتية" : "One control plane for secure infrastructure operations"}</div>
              <h1 className="text-balance text-4xl font-bold leading-[1.12] tracking-tight sm:text-5xl lg:text-6xl">{ar ? <>أجهزتك وخدماتك وذكاؤك الاصطناعي، <span className="text-primary">في منصة واحدة.</span></> : <>Your machines, services and AI — <span className="text-primary">one control plane.</span></>}</h1>
              <p className="mt-7 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">{ar ? "MyShell منصة تشغيل وإدارة عن بُعد تربط عملاء MCP بأجهزتك وخدماتك عبر وكلاء مشفرين، وسياسات محلية صارمة، وأدوات تشغيل ومراقبة موحدة." : "MyShell is a secure remote operations platform connecting MCP clients to your devices and services through encrypted agents, strict local policies, and a unified operational workspace."}</p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <Link href="/console" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/15 hover:opacity-90">{ar ? "ابدأ إدارة أجهزتك" : "Manage your fleet"}<ArrowRight className="size-4" /></Link>
                <Link href="/documentation/mcp" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border bg-card px-6 text-sm font-semibold hover:bg-muted"><Code2 className="size-4" />{ar ? "استكشف أدوات MCP" : "Explore MCP tools"}</Link>
              </div>
              <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs text-muted-foreground"><span className="inline-flex items-center gap-2"><LockKeyhole className="size-4 text-primary" />{ar ? "أمان محلي أولاً" : "Local-first security"}</span><span className="inline-flex items-center gap-2"><Zap className="size-4 text-primary" />{ar ? "اتصال صادر مشفر" : "Encrypted outbound tunnels"}</span><span className="inline-flex items-center gap-2"><Fingerprint className="size-4 text-primary" />OAuth 2.1</span></div>
            </div>
            <div className="relative mx-auto w-full max-w-xl">
              <div className="absolute -inset-5 rounded-[2rem] bg-primary/10 blur-3xl" />
              <div className="relative overflow-hidden rounded-2xl border bg-card shadow-2xl shadow-black/10">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4"><div className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-red-400" /><span className="size-2.5 rounded-full bg-amber-400" /><span className="size-2.5 rounded-full bg-emerald-500" /></div><span className="font-mono text-xs text-muted-foreground">myshell / control-plane</span><span className="rounded-full border bg-muted/60 px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">{ar ? "بيانات توضيحية · معاينة فقط" : "Sample data · preview only"}</span></div>
                <div className="space-y-5 p-5 sm:p-7">
                  <div className="flex items-center justify-between"><div><p className="text-xs text-muted-foreground">{ar ? "نظرة عامة على المنصة" : "Platform overview"}</p><h2 className="mt-1 text-xl font-bold">{ar ? "حالة البنية التحتية" : "Infrastructure health"}</h2></div><span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-600">{ar ? "نشط" : "Operational"}</span></div>
                  <div className="grid grid-cols-3 gap-3">{[{v:"24",l:ar?"الأجهزة":"Devices"},{v:"99.9%",l:ar?"التوفر":"Availability"},{v:"19+",l:ar?"أدوات MCP":"MCP tools"}].map((x)=><div key={x.l} className="rounded-xl border bg-muted/30 p-3"><div className="text-xl font-bold tabular-nums">{x.v}</div><div className="mt-1 text-[11px] text-muted-foreground">{x.l}</div></div>)}</div>
                  <div className="space-y-3 rounded-xl border p-4"><div className="flex items-center justify-between text-xs font-semibold"><span>{ar ? "اتصالات الوكلاء" : "Agent connections"}</span><span className="text-emerald-600">● {ar ? "متصل" : "Connected"}</span></div>{["production-api-01","edge-worker-02","database-node-01"].map((n,i)=><div key={n} className="flex items-center justify-between gap-3 border-t pt-3"><div className="flex min-w-0 items-center gap-3"><span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Server className="size-4" /></span><span className="truncate font-mono text-xs">{n}</span></div><span className="text-[11px] text-muted-foreground">{i===0?"Linux":"Agent online"}</span></div>)}</div>
                  <div className="rounded-xl border bg-muted/20 p-4"><div className="mb-3 flex items-center gap-2 text-xs font-semibold"><Blocks className="size-4 text-primary" />MCP gateway</div><div className="flex items-center justify-between gap-3 rounded-lg bg-card p-3 font-mono text-[11px]"><span className="truncate text-muted-foreground">POST /mcp · tools/call</span><CheckCircle2 className="size-4 shrink-0 text-emerald-500" /></div></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="platform" className="border-y bg-card/50 py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8"><div className="max-w-2xl"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">{ar ? "منصة متكاملة" : "Unified platform"}</p><h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{ar ? "كل طبقات التشغيل في مكان واحد" : "Every layer of operations, in one place"}</h2><p className="mt-4 leading-7 text-muted-foreground">{ar ? "من الاتصال الآمن بالأجهزة إلى أدوات MCP المحكومة وسجلات التدقيق، تعمل MyShell كطبقة تحكم موحدة." : "From secure device connectivity to governed MCP tools and audit trails, MyShell brings your operational workflows together."}</p></div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{features.map((f)=><article key={f.en} className="group rounded-2xl border bg-background p-6 transition-all hover:-translate-y-1 hover:shadow-lg"><span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><f.icon className="size-5" /></span><h3 className="mt-5 text-base font-bold">{ar?f.ar:f.en}</h3><p className="mt-2 text-sm leading-7 text-muted-foreground">{ar?f.arDesc:f.enDesc}</p></article>)}</div>
          </div>
        </section>

        <section id="services" className="py-16 sm:py-20"><div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8"><div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">{ar?"الخدمات":"Services"}</p><h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{ar?"خدمات مصممة لفرق التشغيل":"Built for modern operations teams"}</h2></div><Link href="/console" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">{ar?"افتح مساحة العمل":"Open workspace"}<ArrowUpRight className="size-4" /></Link></div><div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{services.map((s)=><div key={s.en} className="rounded-2xl border p-5"><s.icon className="size-6 text-primary" /><h3 className="mt-4 font-bold">{ar?s.ar:s.en}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{ar?s.descAr:s.descEn}</p></div>)}</div></div></section>

        <section id="security" className="bg-slate-950 py-16 text-white sm:py-20"><div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:items-center lg:px-8"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-sky-300">{ar?"الأمان والحوكمة":"Security & governance"}</p><h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{ar?"السياسة المحلية هي خط الدفاع الأخير":"Your local policy is the final line of defense"}</h2><p className="mt-5 leading-8 text-slate-300">{ar?"تُقيّم العمليات على الجهاز نفسه. تبدأ الأجهزة الجديدة بوضع القراءة فقط، وتبقى العمليات الحساسة خاضعة للموافقة، ولا تستطيع السياسة السحابية توسيع صلاحيات الجهاز المحلية." : "Operations are evaluated on the device itself. New devices start read-only, sensitive actions remain approval-gated, and cloud policy cannot expand local device permissions."}</p></div><div className="grid gap-3 sm:grid-cols-2">{[{i:LockKeyhole,t:ar?"سياسة Fail-Closed":"Fail-closed policy"},{i:Fingerprint,t:ar?"اعتمادات محددة النطاق":"Scoped credentials"},{i:FileText,t:ar?"سجل تدقيق":"Audit trail"},{i:Webhook,t:ar?"تنبيهات أمنية":"Security alerts"}].map(x=><div key={x.t} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-4"><x.i className="size-5 text-sky-300" /><span className="text-sm font-semibold">{x.t}</span></div>)}</div></div></section>

        <section className="py-20"><div className="mx-auto max-w-5xl px-4 text-center sm:px-6"><span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Cloud className="size-6" /></span><h2 className="mt-6 text-3xl font-bold tracking-tight sm:text-4xl">{ar?"ابدأ ببناء بيئة تشغيل أكثر ترابطاً":"Bring your operations into one secure workspace"}</h2><p className="mx-auto mt-4 max-w-2xl leading-7 text-muted-foreground">{ar?"اربط أول جهاز، أنشئ اعتماد MCP، وابدأ إدارة أجهزتك وأدواتك من لوحة موحدة." : "Connect your first device, provision an MCP client credential, and manage your device fleet from one workspace."}</p><div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row"><Link href="/console" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">{ar?"افتح لوحة التحكم":"Open the console"}<ArrowRight className="size-4" /></Link><Link href="/documentation/mcp" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border px-6 text-sm font-semibold hover:bg-muted">{ar?"وثائق MCP":"MCP documentation"}<ArrowUpRight className="size-4" /></Link></div></div></section>
      </main>
      <footer className="border-t bg-card/50"><div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-7 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8"><span>© {new Date().getFullYear()} MyShell. {ar?"جميع الحقوق محفوظة.":"All rights reserved."}</span><div className="flex gap-5"><Link href="/documentation/mcp" className="hover:text-foreground">MCP</Link><Link href="/console" className="hover:text-foreground">{ar?"لوحة التحكم":"Console"}</Link></div></div></footer>
    </div>
  );
}
