"use client";

import * as React from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useLocale } from "@/components/providers";
import { ArrowLeft, BookOpen, CheckCircle2, Copy, ExternalLink, KeyRound, Moon, Play, RefreshCw, ShieldCheck, Sun, TerminalSquare } from "lucide-react";

const toolGroups = [
  { title: "Devices", tools: ["devices_list"] },
  { title: "Jobs", tools: ["jobs_list", "jobs_start", "jobs_status"] },
  { title: "Browser", tools: ["browser_navigate", "browser_extract", "browser_screenshot", "browser_click", "browser_type"] },
  { title: "Security", tools: ["security_evaluate"] },
];

const defaultPayload = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

export default function McpDocumentationPage() {
  const { locale, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const ar = locale === "ar";
  const [mounted, setMounted] = React.useState(false);
  const [token, setToken] = React.useState("");
  const [payload, setPayload] = React.useState(JSON.stringify(defaultPayload, null, 2));
  const [response, setResponse] = React.useState("");
  const [httpStatus, setHttpStatus] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tools, setTools] = React.useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = React.useState<string | null>(null);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  const send = async (body?: unknown) => {
    setBusy(true); setError("");
    try {
      const parsed = body ?? JSON.parse(payload);
      const headers: HeadersInit = { "Content-Type": "application/json" };
      if (token.trim()) headers.Authorization = "Bearer " + token.trim();
      const res = await fetch("/mcp", { method: "POST", headers, body: JSON.stringify(parsed) });
      const text = await res.text();
      setHttpStatus(res.status);
      let formatted = text;
      try { formatted = JSON.stringify(JSON.parse(text), null, 2); } catch {}
      setResponse(formatted);
      if (!res.ok) setError("HTTP " + res.status + " — " + res.statusText);
      try {
        const json = JSON.parse(text);
        const list = json?.result?.tools;
        if (Array.isArray(list)) { setTools(list.map((item: { name?: string }) => item.name ?? "").filter(Boolean)); setLastUpdated(new Date().toLocaleString()); }
      } catch {}
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally { setBusy(false); }
  };

  const refreshTools = () => {
    const request = { jsonrpc: "2.0", id: Date.now(), method: "tools/list", params: {} };
    setPayload(JSON.stringify(request, null, 2));
    void send(request);
  };

  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); } catch { setError(ar ? "تعذر النسخ إلى الحافظة." : "Clipboard access is unavailable."); } };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/80 fluent-mica">
        <div className="mx-auto flex h-16 max-w-7xl 2xl:max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/" aria-label={ar ? "العودة للرئيسية" : "Back to home"} className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-card hover:bg-accent transition-colors fluent-shadow-sm"><ArrowLeft className="size-4 rtl:rotate-180" /></Link>
            <div className="min-w-0"><div className="font-bold tracking-tight truncate">MyShell MCP</div><div className="text-[11px] text-muted-foreground truncate">{ar ? "الوثائق ومختبر الطلبات" : "Documentation & request lab"}</div></div>
          </div>
          <div className="flex items-center gap-2 shrink-0"><button type="button" onClick={toggleLocale} className="h-9 rounded-md border border-border bg-card px-3 text-xs font-medium hover:bg-accent transition-colors whitespace-nowrap fluent-shadow-sm">{ar?"EN":"عربي"}</button><button type="button" onClick={() => setTheme(isDark ? "light" : "dark")} aria-label={isDark ? (ar ? "تبديل للوضع الفاتح" : "Light mode") : (ar ? "تبديل للوضع الداكن" : "Dark mode")} className="inline-flex size-9 items-center justify-center rounded-md border border-border bg-card hover:bg-accent transition-colors shrink-0 fluent-shadow-sm">{isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}</button><Link href="/console" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap fluent-shadow-sm">{ar?"لوحة التحكم":"Console"}<ExternalLink className="size-3.5 rtl:-scale-x-100" /></Link></div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl 2xl:max-w-[1440px] space-y-10 px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <section className="max-w-3xl space-y-3"><p className="inline-flex items-center gap-2 text-xs font-medium text-primary"><BookOpen className="size-3.5" aria-hidden="true" /><span>Streamable HTTP · JSON-RPC 2.0</span></p><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{ar?"وثائق خادم MyShell MCP":"MyShell MCP server documentation"}</h1><p className="text-base leading-7 text-muted-foreground">{ar?"مرجع الأدوات وواجهات الطلبات ومختبر تفاعلي لإرسال حمولات JSON-RPC الخام والتحقق من استجابة الخادم وتدفق المصادقة." : "Tool reference, request contracts and an interactive lab for sending raw JSON-RPC payloads, inspecting server responses and validating authenticated access."}</p></section>

        <section className="grid gap-6 lg:grid-cols-[.8fr_1.2fr]">
          <div className="space-y-4">
            <article className="rounded-lg border border-border bg-card p-5 fluent-card"><div className="flex items-center gap-2 font-semibold text-sm"><TerminalSquare className="size-4 text-primary" />{ar?"نقطة الاتصال":"Endpoint"}</div><div className="mt-3 rounded-md bg-surface-sunken border border-border/70 p-3 font-mono text-sm" dir="ltr">POST /mcp</div><p className="mt-3 text-sm leading-6 text-muted-foreground">{ar?"يستقبل الخادم طلبات JSON-RPC 2.0 عبر Streamable HTTP. استخدم رمز Bearer صالحاً للوصول إلى الأدوات المحمية." : "The gateway accepts JSON-RPC 2.0 requests over Streamable HTTP. Supply a valid Bearer token to access protected tools."}</p></article>
            <article className="rounded-lg border border-border bg-card p-5 fluent-card">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <ShieldCheck className="size-4 text-primary" />
                {ar ? "المصادقة والأمان" : "Authentication & security"}
              </div>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                {(ar
                  ? [
                      "تدفقات اكتشاف وتفويض OAuth 2.1",
                      "اعتمادات Bearer بنطاقات وصول محددة",
                      "السياسة المحلية للجهاز هي المرجع النهائي",
                      "تنقيح وتحديد حجم المخرجات الحساسة",
                      "العمليات المعدّلة تخضع للسياسة وبوابات الموافقة",
                    ]
                  : [
                      "OAuth 2.1 discovery and authorization flows",
                      "Bearer credentials with scoped access",
                      "Device-local policy remains authoritative",
                      "Sensitive output is redacted and bounded",
                      "Mutating operations require policy and approval gates",
                    ]
                ).map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary/70" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </article>
            <article className="rounded-xl border border-border bg-card p-5"><div className="flex items-center gap-2 font-semibold text-sm"><KeyRound className="size-4 text-primary" />{ar?"التحقق من الاتصال":"Connection check"}</div><p className="mt-2 text-sm leading-6 text-muted-foreground">{ar?"أدخل رمز عميل MCP ثم حدّث قائمة الأدوات. فشل المصادقة أو الصلاحيات يظهر في استجابة الخادم." : "Enter an MCP client token, then refresh the tool catalog. Authentication and scope failures are returned by the server."}</p><button onClick={refreshTools} disabled={busy} className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50"><RefreshCw className={"size-4 "+(busy?"animate-spin":"")} />{ar?"اختبار الاتصال وتحديث الأدوات":"Check connection & refresh tools"}</button></article>
          </div>

          <article className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border/80 bg-surface-sunken/70 px-5 py-3.5"><div><h2 className="font-semibold text-sm">{ar?"مختبر JSON-RPC":"JSON-RPC request lab"}</h2><p className="mt-0.5 text-xs text-muted-foreground">{ar?"أرسل طلباً خاماً إلى خادم MCP الفعلي.":"Send a raw request to the live MCP endpoint."}</p></div><span className="text-xs font-medium text-primary whitespace-nowrap">{ar?"نقطة فعلية":"Live endpoint"}</span></div>
            <div className="space-y-4 p-5">
              <label className="block space-y-1.5"><span className="text-xs font-semibold">{ar?"رمز Bearer":"Bearer token"}</span><input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} placeholder="msh_tok_…" className="h-11 w-full rounded-lg border bg-background px-3 font-mono text-xs" dir="ltr" /></label>
              <div className="flex flex-wrap gap-2"><button onClick={refreshTools} disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50"><RefreshCw className="size-3.5" />tools/list</button><button onClick={()=>{const p={jsonrpc:"2.0",id:Date.now(),method:"ping",params:{}};setPayload(JSON.stringify(p,null,2));void send(p);}} disabled={busy} className="h-9 rounded-lg border px-3 text-xs font-semibold hover:bg-muted">ping</button><button onClick={()=>void copy(payload)} className="inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold hover:bg-muted"><Copy className="size-3.5" />{ar?"نسخ الطلب":"Copy request"}</button></div>
              <label className="block space-y-1.5"><span className="text-xs font-semibold">{ar?"حمولة الطلب":"Raw JSON payload"}</span><textarea spellCheck={false} value={payload} onChange={e=>setPayload(e.target.value)} rows={12} className="w-full resize-y rounded-lg border bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none focus:ring-2 focus:ring-primary" dir="ltr" /></label>
              <button onClick={()=>void send()} disabled={busy} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Play className="size-4" />{busy?(ar?"جارٍ الإرسال…":"Sending…"):(ar?"إرسال طلب JSON-RPC":"Send JSON-RPC request")}</button>
              {error&&<div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{error}</div>}
              {response&&<div className="overflow-hidden rounded-xl border"><div className="flex items-center justify-between border-b bg-muted/50 px-3 py-2"><div className="flex items-center gap-2 text-xs font-semibold">{ar?"استجابة الخادم":"Server response"}{httpStatus!==null&&<span className={"rounded px-2 py-0.5 font-mono "+(httpStatus<400?"bg-emerald-500/10 text-emerald-600":"bg-destructive/10 text-destructive")}>HTTP {httpStatus}</span>}</div><button onClick={()=>void copy(response)} className="text-xs text-muted-foreground hover:text-foreground"><Copy className="inline size-3.5" /></button></div><pre className="max-h-80 overflow-auto bg-slate-950 p-4 text-[11px] leading-5 text-emerald-200" dir="ltr">{response}</pre></div>}
              {tools.length>0&&<div className="rounded-xl border p-3"><div className="flex items-center justify-between text-xs font-semibold"><span>{ar?"الأدوات المكتشفة":"Discovered tools"} ({tools.length})</span><span className="text-muted-foreground">{lastUpdated}</span></div><div className="mt-3 flex flex-wrap gap-1.5">{tools.map(name=><code key={name} className="rounded-md bg-muted px-2 py-1 text-[10px]">{name}</code>)}</div></div>}
            </div>
          </article>
        </section>

        <section><div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div className="space-y-1.5"><p className="text-xs font-medium text-primary">{ar?"مرجع الأدوات":"Tool reference"}</p><h2 className="text-2xl font-bold tracking-tight">{ar?"مجموعات الأدوات المتاحة":"Available tool groups"}</h2></div><span className="text-xs text-muted-foreground">{ar?"مخطط الأدوات الفعلي يظهر عبر tools/list":"Live schemas are returned by tools/list"}</span></div><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{toolGroups.map(group=><article key={group.title} className="rounded-xl border border-border bg-card p-5"><h3 className="text-sm font-semibold">{group.title}</h3><div className="mt-3 divide-y divide-border/80 border-t border-border/80">{group.tools.map(tool=><div key={tool} className="flex items-center justify-between gap-2 py-2.5"><code className="font-mono text-xs">{tool}</code><CheckCircle2 className="size-3.5 shrink-0 text-success" /></div>)}</div></article>)}</div></section>

        <section className="rounded-xl border border-border bg-surface-sunken/50 p-5 sm:p-7"><h2 className="text-base font-semibold">{ar?"مثال طلب JSON-RPC":"Example JSON-RPC request"}</h2><pre className="mt-4 overflow-x-auto rounded-lg bg-[oklch(0.14_0.018_258)] p-4 font-mono text-xs leading-6 text-sky-100" dir="ltr">{JSON.stringify({jsonrpc:"2.0",id:42,method:"tools/call",params:{name:"devices_list",arguments:{}}},null,2)}</pre><p className="mt-3 text-xs leading-6 text-muted-foreground">{ar?"لا تشارك رموز الوصول في لقطات الشاشة أو سجلات الدعم. لا تُحفظ الرموز التي تدخلها في هذا المختبر في localStorage.":"Do not share access tokens in screenshots or support logs. Tokens entered in this lab are kept in component memory only and are not written to localStorage."}</p></section>
      </main>
    </div>
  );
}
