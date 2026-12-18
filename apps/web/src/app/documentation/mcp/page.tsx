"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale } from "@/components/providers";
import { ArrowLeft, BookOpen, CheckCircle2, Code2, Copy, ExternalLink, KeyRound, Play, RefreshCw, ShieldCheck, TerminalSquare } from "lucide-react";

const toolGroups = [
  { title: "Devices", tools: ["devices_list"] },
  { title: "Files", tools: ["files_list", "files_read", "files_search", "files_write_patch", "files_edit_block"] },
  { title: "Processes", tools: ["processes_list", "process_start", "process_output", "process_terminate"] },
  { title: "Jobs", tools: ["jobs_list", "jobs_start", "jobs_status"] },
  { title: "Terminal", tools: ["terminal_exec"] },
  { title: "Browser", tools: ["browser_navigate", "browser_extract", "browser_screenshot", "browser_click", "browser_type"] },
  { title: "Security", tools: ["security_evaluate"] },
];

const defaultPayload = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

export default function McpDocumentationPage() {
  const { locale, toggleLocale } = useLocale();
  const ar = locale === "ar";
  const [token, setToken] = React.useState("");
  const [payload, setPayload] = React.useState(JSON.stringify(defaultPayload, null, 2));
  const [response, setResponse] = React.useState("");
  const [httpStatus, setHttpStatus] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tools, setTools] = React.useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = React.useState<string | null>(null);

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
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3"><Link href="/" className="flex size-9 items-center justify-center rounded-xl border hover:bg-muted"><ArrowLeft className="size-4" /></Link><div><div className="font-bold">MyShell MCP</div><div className="text-[11px] text-muted-foreground">{ar ? "الوثائق ومختبر الطلبات" : "Documentation & request lab"}</div></div></div>
          <div className="flex items-center gap-2"><button onClick={toggleLocale} className="h-9 rounded-lg border px-3 text-xs font-semibold">{ar?"English":"العربية"}</button><Link href="/console" className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground">{ar?"لوحة التحكم":"Console"}<ExternalLink className="size-3.5" /></Link></div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:py-12">
        <section className="max-w-3xl"><div className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs font-semibold text-primary"><BookOpen className="size-3.5" />Streamable HTTP · JSON-RPC 2.0</div><h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">{ar?"وثائق خادم MyShell MCP":"MyShell MCP server documentation"}</h1><p className="mt-4 leading-7 text-muted-foreground">{ar?"مرجع الأدوات وواجهات الطلبات ومختبر تفاعلي لإرسال حمولات JSON-RPC الخام والتحقق من استجابة الخادم وتدفق المصادقة." : "Tool reference, request contracts and an interactive lab for sending raw JSON-RPC payloads, inspecting server responses and validating authenticated access."}</p></section>

        <section className="grid gap-6 lg:grid-cols-[.8fr_1.2fr]">
          <div className="space-y-5">
            <article className="rounded-2xl border bg-card p-5"><div className="flex items-center gap-2 font-semibold"><TerminalSquare className="size-4 text-primary" />{ar?"نقطة الاتصال":"Endpoint"}</div><div className="mt-3 rounded-lg bg-muted p-3 font-mono text-sm" dir="ltr">POST /mcp</div><p className="mt-3 text-sm leading-6 text-muted-foreground">{ar?"يستقبل الخادم طلبات JSON-RPC 2.0 عبر Streamable HTTP. استخدم رمز Bearer صالحاً للوصول إلى الأدوات المحمية." : "The gateway accepts JSON-RPC 2.0 requests over Streamable HTTP. Supply a valid Bearer token to access protected tools."}</p></article>
            <article className="rounded-2xl border bg-card p-5"><div className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-primary" />{ar?"المصادقة والأمان":"Authentication & security"}</div><ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground"><li>• OAuth 2.1 discovery and authorization flows</li><li>• Bearer credentials with scoped access</li><li>• Device-local policy remains authoritative</li><li>• Sensitive output is redacted and bounded</li><li>• Mutating operations require policy and approval gates</li></ul></article>
            <article className="rounded-2xl border bg-card p-5"><div className="flex items-center gap-2 font-semibold"><KeyRound className="size-4 text-primary" />{ar?"التحقق من الاتصال":"Connection check"}</div><p className="mt-2 text-sm leading-6 text-muted-foreground">{ar?"أدخل رمز عميل MCP ثم حدّث قائمة الأدوات. فشل المصادقة أو الصلاحيات يظهر في استجابة الخادم." : "Enter an MCP client token, then refresh the tool catalog. Authentication and scope failures are returned by the server."}</p><button onClick={refreshTools} disabled={busy} className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><RefreshCw className={"size-4 "+(busy?"animate-spin":"")} />{ar?"اختبار الاتصال وتحديث الأدوات":"Check connection & refresh tools"}</button></article>
          </div>

          <article className="overflow-hidden rounded-2xl border bg-card">
            <div className="flex items-center justify-between border-b px-5 py-4"><div><h2 className="font-semibold">{ar?"مختبر JSON-RPC":"JSON-RPC request lab"}</h2><p className="mt-1 text-xs text-muted-foreground">{ar?"أرسل طلباً خاماً إلى خادم MCP الفعلي.":"Send a raw request to the live MCP endpoint."}</p></div><span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">Live endpoint</span></div>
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

        <section><div className="mb-5 flex items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">{ar?"مرجع الأدوات":"Tool reference"}</p><h2 className="mt-2 text-2xl font-bold">{ar?"مجموعات الأدوات المتاحة":"Available tool groups"}</h2></div><span className="text-xs text-muted-foreground">{ar?"مخطط الأدوات الفعلي يظهر عبر tools/list":"Live schemas are returned by tools/list"}</span></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{toolGroups.map(group=><article key={group.title} className="rounded-xl border bg-card p-4"><h3 className="font-semibold">{group.title}</h3><div className="mt-3 space-y-2">{group.tools.map(tool=><div key={tool} className="flex items-center justify-between gap-2 border-t pt-2"><code className="text-xs">{tool}</code><CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" /></div>)}</div></article>)}</div></section>

        <section className="rounded-2xl border bg-muted/30 p-5 sm:p-7"><h2 className="text-lg font-bold">{ar?"مثال طلب JSON-RPC":"Example JSON-RPC request"}</h2><pre className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 text-xs leading-6 text-sky-100" dir="ltr">{JSON.stringify({jsonrpc:"2.0",id:42,method:"tools/call",params:{name:"devices_list",arguments:{}}},null,2)}</pre><p className="mt-3 text-xs leading-6 text-muted-foreground">{ar?"لا تشارك رموز الوصول في لقطات الشاشة أو سجلات الدعم. لا تُحفظ الرموز التي تدخلها في هذا المختبر في localStorage.":"Do not share access tokens in screenshots or support logs. Tokens entered in this lab are kept in component memory only and are not written to localStorage."}</p></section>
      </main>
    </div>
  );
}
