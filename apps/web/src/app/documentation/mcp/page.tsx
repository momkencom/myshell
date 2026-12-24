"use client";

import { useTheme } from "next-themes";
import Link from "next/link";
import { useLocale } from "@/components/providers";
import { ArrowLeft, Blocks, CheckCircle2, Globe, Moon, ShieldCheck, Sun, Wifi } from "lucide-react";

export default function McpDocumentationPage() {
  const { locale, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const ar = locale === "ar";
  const dark = resolvedTheme === "dark";

  const steps = ar
    ? [
        ["أضف عنوان الخادم", "من لوحة التحكم افتح «اتصالات MCP»، ثم أضف اسم الاتصال وعنوان HTTP الكامل الذي يوفره خادم MCP."],
        ["اختر مسار الشبكة", "استخدم Direct HTTP لنقطة عامة يمكن للخادم الوصول إليها. استخدم Device tunnel لنقطة خاصة أو localhost يمكن لجهاز MyShell متصل الوصول إليها."],
        ["اضبط المصادقة", "يمكنك استخدام Bearer token أو API key أو Basic. تُخزّن بيانات الاعتماد مشفّرة ولا تُعرض مرة أخرى."],
        ["اكتشف الأدوات وحدد المسموح", "شغّل Discover tools لمزامنة مخطط الأدوات، ثم فعّل الأدوات المطلوبة فقط من قائمة السماح لكل اتصال."],
      ]
    : [
        ["Add the endpoint", "Open MCP Connections in the console, then add a connection name and the full HTTP endpoint URL exposed by your MCP server."],
        ["Choose the network path", "Use Direct HTTP for a public endpoint reachable by the server. Use Device tunnel for private or localhost endpoints reachable from an online MyShell device."],
        ["Configure authentication", "Choose Bearer token, API key, Basic, or no authentication. Credentials are encrypted at rest and are not shown again."],
        ["Discover and allow tools", "Run Discover tools to refresh the tool schema, then explicitly enable only the tools you want in that connection's allow-list."],
      ];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/console" aria-label={ar ? "العودة إلى لوحة التحكم" : "Back to console"} className="flex size-9 items-center justify-center rounded-md border hover:bg-accent"><ArrowLeft className="size-4 rtl:rotate-180" /></Link>
            <div><div className="font-bold">MyShell MCP</div><div className="text-[11px] text-muted-foreground">{ar ? "دليل الاتصالات اليدوية" : "Manual connection guide"}</div></div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleLocale} className="h-9 rounded-md border px-3 text-xs font-medium hover:bg-accent">{ar ? "EN" : "عربي"}</button>
            <button type="button" onClick={() => setTheme(dark ? "light" : "dark")} aria-label={dark ? "Light mode" : "Dark mode"} className="flex size-9 items-center justify-center rounded-md border hover:bg-accent">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:px-6">
        <section className="rounded-xl border bg-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="size-4 text-primary" />
            {ar ? "نقطة اتصال MyShell المدمجة (/mcp)" : "Built-in MyShell MCP Server (/mcp)"}
          </div>
          <p className="text-sm leading-6 text-muted-foreground">
            {ar
              ? "يوفر MyShell نقطة Streamable HTTP مدمجة على المسار /mcp تضم 71 أداة لإدارة الأجهزة، الفحوصات، قواعد البيانات للقراءة فقط، النسخ الاحتياطية، والروابط الداخلية. أصدر رمز Bearer محدد الصلاحيات من تبويب «رموز العميل و /mcp»، وتُحرس العمليات الحساسة ببوابة مستوى الثقة (1 إلى 5) وروابط الموافقة والأسرار عبر الويب."
              : "MyShell exposes a built-in Streamable HTTP server at /mcp with all 71 workspace, monitoring, read-only database, backup, and remote-session tools. Issue scoped Bearer tokens from Client Tokens & /mcp, and every mutating call respects the 5-level trust slider with clickable web approval and Vault secret-entry links."}
          </p>
        </section>
        <section className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-primary"><Blocks className="size-4" />{ar ? "اتصالات MCP اليدوية" : "Manual MCP connections"}</div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{ar ? "اربط خوادم MCP التي تديرها بنفسك" : "Connect MCP servers you manage"}</h1>
          <p className="text-sm leading-7 text-muted-foreground">{ar ? "يدعم MyShell اتصالات MCP التي تضيفها يدوياً إلى جانب الخادم المدمج؛ كل اتصال مستقل وله بيانات اعتماد مشفرة وقائمة أدوات مسموح بها." : "Alongside the built-in server, MyShell supports external MCP endpoints you configure manually; each connection is isolated with encrypted credentials and an explicit tool allow-list."}</p>
          <Link href="/mcp-connections" className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Blocks className="size-4" />{ar ? "إدارة اتصالات MCP" : "Manage MCP connections"}</Link>
        </section>
        <section className="grid gap-4 md:grid-cols-2">
          {steps.map(([title, description], index) => (
            <article key={title} className="rounded-xl border bg-card p-5">
              <div className="flex items-center gap-2"><span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{index + 1}</span><h2 className="text-sm font-semibold">{title}</h2></div>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
            </article>
          ))}
        </section>
        <section className="grid gap-4 md:grid-cols-2">
          <article className="rounded-xl border bg-card p-5">
            <div className="flex items-center gap-2 text-sm font-semibold"><Wifi className="size-4 text-primary" />{ar ? "Direct HTTP" : "Direct HTTP"}</div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{ar ? "مناسب لنقاط HTTPS العامة. يخضع العنوان لفحوصات SSRF، ولا يُسمح بعناوين الشبكة الخاصة في هذا المسار." : "For public HTTPS endpoints. The destination is SSRF-checked; private network addresses are not allowed on this path."}</p>
          </article>
          <article className="rounded-xl border bg-card p-5">
            <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-primary" />{ar ? "Device tunnel" : "Device tunnel"}</div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{ar ? "مناسب لخوادم الشبكة الخاصة أو localhost. اختر جهاز MyShell متصلاً يستطيع الوصول إلى عنوان MCP." : "For private-network or localhost MCP servers. Select an online MyShell device that can reach the configured endpoint."}</p>
          </article>
        </section>
        <p className="text-xs leading-6 text-muted-foreground">{ar ? "ملاحظة أمنية: اكتشاف الأدوات لا يمنحها الإذن تلقائياً. يجب تفعيل كل أداة مطلوبة صراحةً، ويمكنك إلغاء الإذن في أي وقت." : "Security note: tool discovery does not grant permission. Explicitly enable each tool you need; you can revoke access at any time."}</p>
      </main>
    </div>
  );
}
