"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale } from "@/components/providers";
import { ArrowRight, ArrowUpRight, Download, FileCode2, Sparkles } from "lucide-react";
import type { McpDocScopeInfo, McpToolsReferenceData } from "@/lib/mcp-tools-docs";
import { CodeBlock, McpDocsShell } from "./mcp-docs-shell";
import { McpTryItPanel } from "./mcp-try-it-panel";

interface McpDocsContentProps {
  scopes: McpDocScopeInfo[];
  summary: McpToolsReferenceData["summary"];
}

type ClientTab = "chatgpt" | "cursor" | "codex" | "claude" | "gemini" | "gateway" | "generic" | "curl" | "fetch";

export function McpDocsContent({ scopes, summary }: McpDocsContentProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [clientTab, setClientTab] = React.useState<ClientTab>("chatgpt");
  const [tryItToken, setTryItToken] = React.useState("");
  const [origin, setOrigin] = React.useState("https://your-myshell-host");

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOrigin(window.location.origin);
    }
  }, []);

  const endpoint = `${origin}/mcp`;

  const toc = [
    { id: "quickstart", label: ar ? "البداية السريعة" : "Quickstart" },
    { id: "try-it", label: ar ? "جرّب مباشرة" : "Live Try It" },
    { id: "clients", label: ar ? "إعداد العملاء" : "Client Setup" },
    { id: "protocol", label: ar ? "البروتوكول والترويسات" : "Protocol & Headers" },
    { id: "scopes", label: ar ? "الصلاحيات (Scopes)" : "Scopes & Access" },
    { id: "trust", label: ar ? "مستوى الثقة والموافقات" : "Trust & Approvals" },
    { id: "guardrails", label: ar ? "ضوابط الأمان" : "Security Guardrails" },
    { id: "manual", label: ar ? "الاتصالات اليدوية" : "Manual Connections" },
    { id: "errors", label: ar ? "الأخطاء وحل المشكلات" : "Errors & Troubleshooting" },
  ];

  const curlExample = `curl -X POST ${endpoint} \\
  -H "Authorization: Bearer msh_tok_YOUR_TOKEN" \\
  -H "Accept: application/json, text/event-stream" \\
  -H "Content-Type: application/json" \\
  -H "MCP-Protocol-Version: 2025-11-25" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'`;

  const chatgptConfig = JSON.stringify(
    {
      name: "MyShell",
      server_url: endpoint,
      auth_header: "Authorization: Bearer msh_tok_YOUR_TOKEN",
      protocol_version: "2025-11-25",
    },
    null,
    2,
  );

  const codexConfig = `[mcp_servers.myshell]
url = "${endpoint}"
bearer_token_env_var = "MYSHELL_MCP_TOKEN"
startup_timeout_sec = 20`;

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        myshell: {
          type: "http",
          url: endpoint,
          headers: {
            Authorization: "Bearer msh_tok_YOUR_TOKEN",
          },
        },
      },
    },
    null,
    2,
  );

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        myshell: {
          url: endpoint,
          headers: {
            Authorization: "Bearer msh_tok_YOUR_TOKEN",
          },
        },
      },
    },
    null,
    2,
  );

  const gatewayManifestConfig = JSON.stringify(
    {
      gatewayFeatures: {
        blindVaultInjection: {
          syntax: "{{vault:/prod/api_key}}",
          behavior: "Decrypted only on target device inside live envelope; scrubbed dynamically from output and logs.",
        },
        ephemeralDockerSandbox: {
          tool: "myshell.sandbox_run",
          isolation: ["--rm", "--read-only", "--network=none", "--tmpfs /tmp:rw,noexec,nosuid"],
          vaultEnv: {
            API_KEY: "vault:/prod/api_key",
          },
        },
        stepUpCommandGrants: {
          syntax: "sudo systemctl *",
          scopes: "Allows targeted subcommands for 1 hour without opening arbitrary root shell.",
        },
      },
    },
    null,
    2,
  );

  const geminiConfig = JSON.stringify(
    {
      mcpServers: {
        myshell: {
          httpUrl: endpoint,
          headers: {
            Authorization: "Bearer msh_tok_YOUR_TOKEN",
            Accept: "application/json, text/event-stream",
          },
        },
      },
    },
    null,
    2,
  );

  const jsonConfigExample = JSON.stringify(
    {
      mcpServers: {
        myshell: {
          type: "streamable-http",
          url: endpoint,
          headers: {
            Authorization: "Bearer msh_tok_YOUR_TOKEN",
            Accept: "application/json, text/event-stream",
            "MCP-Protocol-Version": "2025-11-25",
          },
        },
      },
    },
    null,
    2,
  );

  const bundledSkills = [
    {
      slug: "myshell-fleet",
      path: "skills/myshell-fleet/SKILL.md",
      desc: ar
        ? "استعراض الأجهزة المتصلة ومقاييس الأداء وحالة الأنفاق."
        : "Inspect connected hosts, telemetry, jobs, and active tunnel status.",
    },
    {
      slug: "myshell-discovery",
      path: "skills/myshell-discovery/SKILL.md",
      desc: ar
        ? "مراجعة خوادم MCP والمهارات وأدوات CLI المكتشفة قبل تفعيلها."
        : "Review locally discovered HTTP/stdio MCP servers, skills, and CLIs before approval.",
    },
    {
      slug: "myshell-diagnostics",
      path: "skills/myshell-diagnostics/SKILL.md",
      desc: ar
        ? "تشخيص الفحوصات المجدولة للأدوات وإعدادات MCP والمساحة وصحة الوكيل."
        : "Inspect scheduled toolchain, MCP config, disk, and agent health runs.",
    },
  ];

  const fetchExample = `const response = await fetch("${endpoint}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer msh_tok_YOUR_TOKEN",
    "Accept": "application/json, text/event-stream",
    "Content-Type": "application/json",
    "MCP-Protocol-Version": "2025-11-25",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "myshell.list_devices",
      arguments: {},
    },
  }),
});

const data = await response.json();
console.log(data.result);`;

  const trustLevels = ar
    ? [
        ["1", "مقيد بالكامل", "تتطلب كل العمليات باستثناء القراءة البسيطة موافقة المالك عبر رابط ويب."],
        ["2", "قراءة فقط", "يُسمح بأدوات القراءة؛ كل تعديل أو حذف أو عملية حساسة تتطلب موافقة."],
        ["3 (افتراضي)", "متوازن", "القراءة مسموحة؛ الكتابة والحذف والعمليات الحساسة تتطلب رابط موافقة."],
        ["4", "تشغيل موثوق", "تُنفّذ عمليات القراءة والكتابة؛ الحذف والعمليات الحساسة تتطلب موافقة."],
        ["5", "وصول متقدم", "القراءة والكتابة والحذف مسموحة؛ تبقى العمليات الحساسة (privileged) محمية بالموافقة دائماً."],
      ]
    : [
        ["1", "Strict", "Only read-only discovery runs automatically; all changes require owner approval."],
        ["2", "Read-only", "Read tools run freely; writes, destructive actions, and privileged tools require approval."],
        ["3 (default)", "Balanced", "Reads allowed; write, destructive, and privileged calls return clickable approval links."],
        ["4", "Trusted ops", "Read and write tools run directly; destructive and privileged actions still require approval."],
        ["5", "Autonomous", "Read, write, and destructive actions allowed; privileged tools still require explicit approval."],
      ];

  const errorRows = ar
    ? [
        ["HTTP 401", "-32001", "رمز Bearer مفقود أو غير صالح أو ملغى.", "تحقق من ترويسة Authorization: Bearer msh_tok_... وأعد إصدار الرمز من صفحة الاتصالات."],
        ["HTTP 403", "-32000", "ترويسة Origin غير موثوقة.", "أرسل الطلب من نفس النطاق الموثوق أو اضبط APP_URL للخادم المستضاف."],
        ["HTTP 403", "-32003", "الصلاحية المطلوبة غير ممنوحة لهذا الرمز.", "افتح تبويب الرموز وأضف الصلاحية المطابقة للأداة المطلوبة."],
        ["HTTP 405", "-32600", "الطريقة HTTP غير مدعومة.", "نقطة /mcp عديمة الحالة وتقبل POST فقط."],
        ["HTTP 406", "-32600", "ترويسة Accept ناقصة.", "ضمّن application/json و text/event-stream معاً."],
        ["HTTP 415", "-32700", "نوع المحتوى غير صحيح.", "استخدم Content-Type: application/json."],
        ["HTTP 400", "-32600", "إصدار MCP-Protocol-Version مفقود أو غير مدعوم.", "مرّر 2025-11-25 أو 2025-06-18 أو 2025-03-26 بعد initialize."],
        ["HTTP 413", "-32700", "حجم الطلب يتجاوز 256 KB.", "قلّص حجم المعاملات أو قسّم الملفات الكبيرة."],
        ["HTTP 429", "-32005", "تجاوز حد الطلبات في الدقيقة لهذا الرمز.", "انتظر المدة المحددة في ترويسة Retry-After أو ارفع حد الرمز."],
      ]
    : [
        ["HTTP 401", "-32001", "Missing, invalid, or revoked Bearer token.", "Check Authorization: Bearer msh_tok_... or rotate the token in MCP Connections."],
        ["HTTP 403", "-32000", "Untrusted request Origin header.", "Send from a trusted same-origin host or configure APP_URL for hosted deployments."],
        ["HTTP 403", "-32003", "Token is missing the scope required by this tool.", "Re-issue or update the token with the exact scope shown in Tools Reference."],
        ["HTTP 405", "-32600", "Unsupported HTTP method.", "The stateless /mcp endpoint accepts POST requests only."],
        ["HTTP 406", "-32600", "Missing Accept media types.", "Include both application/json and text/event-stream in Accept."],
        ["HTTP 415", "-32700", "Unsupported Content-Type.", "Set Content-Type: application/json on every POST request."],
        ["HTTP 400", "-32600", "Missing or unsupported MCP-Protocol-Version.", "Send 2025-11-25, 2025-06-18, or 2025-03-26 on non-initialize calls."],
        ["HTTP 413", "-32700", "Request body exceeds 256 KB limit.", "Reduce payload size or split large file writes."],
        ["HTTP 429", "-32005", "Per-token requests-per-minute limit exceeded.", "Wait for Retry-After seconds or raise the token rate limit in MCP Connections."],
      ];

  const guardrails = ar
    ? [
        ["فحص قواعد البيانات للقراءة فقط", "استعلامات SELECT وWITH وEXPLAIN وSHOW وDESCRIBE فقط، بحد أقصى 500 صف وحظر الجداول الحساسة والكتابات."],
        ["تقييد المسارات والملفات", "كل عمليات الملفات محصورة داخل allowedPaths لكل جهاز مع منع الخروج عبر الروابط الرمزية وحد أقصى 512 KB."],
        ["أنفاق Loopback فقط", "ترتبط أنفاق المنافذ المؤقتة بـ 127.0.0.1 فقط مع مهلة انتهاء تلقائية (1–240 دقيقة) وحظر المنافذ المميزة أقل من 1024."],
        ["النسخ الاحتياطي المشفّر", "أرشيفات مشفّرة بـ AES-256-GCM مع تحقق SHA-256 وتدوير تلقائي حسب عدد النسخ المحتفظ بها."],
        ["تنقيح المخرجات والأسرار", "تُحجب الرموز والمفاتيح الحساسة من المخرجات وسجلات التدقيق، ولا تعيد أدوات الخزنة قيم الأسرار أبداً."],
        ["كلمات مرور CSPRNG", "توليد كلمات المرور يتم محلياً عبر مولّد عشوائي تشفيري ولا يُحفظ أو يُسجَّل أبداً."],
      ]
    : [
        ["Read-only database inspection", "Only single SELECT, WITH, EXPLAIN, SHOW, and DESCRIBE statements run, capped at 500 rows with restricted tables blocked."],
        ["Confined file operations", "Every read, write, edit, rename, delete, and search stays inside device allowedPaths, resists symlink escapes, and caps files at 512 KB."],
        ["Loopback-only port forwards", "Ephemeral tunnels bind strictly to 127.0.0.1, auto-expire in 1–240 minutes, and reject privileged ports below 1024."],
        ["Encrypted backups", "Backups use AES-256-GCM authenticated encryption, SHA-256 integrity checks, and configurable retention pruning."],
        ["Redacted output & Vault metadata", "Sensitive tokens are scrubbed from tool output and audit history; Vault reference tools return paths and versions only."],
        ["CSPRNG password generation", "Generated passwords come from a cryptographic RNG and are never stored or written to audit logs."],
      ];

  const manualSteps = ar
    ? [
        ["أضف عنوان الخادم", "من صفحة اتصالات MCP، أدخل اسماً واضحاً وعنوان HTTP الكامل الذي يوفره خادم MCP الخارجي."],
        ["اختر مسار الشبكة", "استخدم Direct HTTP لنقطة HTTPS عامة، أو Device tunnel لنقطة داخلية أو localhost يمكن لجهاز MyShell متصل الوصول إليها."],
        ["اضبط المصادقة", "اختر Bearer token أو API key أو Basic أو بدون مصادقة. تُخزّن بيانات الاعتماد مشفرة ولا تُعرض مرة أخرى."],
        ["اكتشف الأدوات وحدد المسموح", "شغّل Discover tools لمزامنة مخطط الأدوات، ثم فعّل فقط الأدوات المطلوبة في قائمة السماح."],
      ]
    : [
        ["Add the endpoint", "In MCP Connections, enter a name and the full HTTP endpoint URL exposed by your external MCP server."],
        ["Choose the network path", "Use Direct HTTP for public HTTPS endpoints, or Device tunnel for private/localhost endpoints reachable from an online MyShell device."],
        ["Configure authentication", "Select Bearer token, API key, Basic, or none. Credentials are encrypted at rest and never shown again."],
        ["Discover and allow tools", "Run Discover tools to refresh tool schemas, then explicitly enable only the tools needed in that connection's allow-list."],
      ];

  return (
    <McpDocsShell active="overview">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        {/* Hero */}
        <section className="border-b border-border pb-10">
          <p className="text-xs font-medium text-primary">
            {ar
              ? "بروتوكول سياق النماذج · Streamable HTTP"
              : "Model Context Protocol · Streamable HTTP"}
          </p>
          <div className="mt-3 grid gap-8 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8 space-y-4">
              <h1 className="text-[clamp(2rem,3.6vw,3rem)] font-bold leading-[1.14] tracking-tight">
                {ar
                  ? "وثائق MyShell MCP"
                  : "MyShell MCP Documentation"}
              </h1>
              <p className="max-w-2xl text-base leading-7 text-muted-foreground">
                {ar
                  ? "اربط عملاء الذكاء الاصطناعي بأجهزتك عبر نقطة /mcp المدمجة عديمة الحالة. تحكم بالصلاحيات عبر رموز Bearer محددة النطاق، ومستوى الثقة من 1 إلى 5، وروابط الموافقة والأسرار عبر الويب."
                  : "Connect AI clients to your devices through the stateless /mcp Streamable HTTP endpoint. Govern every action with scoped Bearer tokens, a 5-level trust slider, and clickable web approval and Vault secret-entry links."}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/documentation/mcp/tools"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap"
                >
                  <span>
                    {ar
                      ? `تصفح مرجع الأدوات (${summary.totalTools})`
                      : `Browse Tools Reference (${summary.totalTools})`}
                  </span>
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                </Link>
                <Link
                  href="/mcp-connections"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap"
                >
                  <span>{ar ? "إدارة الرموز والاتصالات" : "Manage Tokens & Connections"}</span>
                  <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <dl className="lg:col-span-4 grid grid-cols-3 gap-4 border-t border-border pt-6 lg:border-t-0 lg:border-s lg:pt-0 lg:ps-8">
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "الأدوات" : "Tools"}</dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{summary.totalTools}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "الصلاحيات" : "Scopes"}</dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{summary.totalScopes}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "الفئات" : "Categories"}</dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{summary.totalCategories}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Body with sticky sidebar outline */}
        <div className="mt-10 grid gap-10 lg:grid-cols-12">
          <aside className="hidden lg:block lg:col-span-3">
            <nav
              aria-label={ar ? "محتويات الصفحة" : "On this page"}
              className="sticky top-24 space-y-1 text-sm"
            >
              <p className="mb-3 text-xs font-semibold text-foreground">
                {ar ? "في هذه الصفحة" : "On this page"}
              </p>
              {toc.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="block py-1.5 text-muted-foreground hover:text-foreground transition-colors"
                >
                  {item.label}
                </a>
              ))}
              <div className="mt-6 border-t border-border pt-4">
                <Link
                  href="/documentation/mcp/tools"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline underline-offset-4"
                >
                  <span>{ar ? "مرجع جميع الأدوات" : "All tools reference"}</span>
                  <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden="true" />
                </Link>
              </div>
            </nav>
          </aside>

          <main className="lg:col-span-9 space-y-14 min-w-0">
            {/* 1. Quickstart */}
            <section id="quickstart" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "1. البداية السريعة" : "1. Quickstart"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "أصدر رمز وصول مخصصاً من لوحة التحكم، ثم وجّه عميل MCP إلى نقطة /mcp مع ترويسات Streamable HTTP المطلوبة."
                    : "Issue a least-privilege Bearer token from the dashboard, then point any Streamable HTTP MCP client at /mcp."}
                </p>
              </div>

              <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
                {[
                  [
                    ar ? "01. أصدر رمز Bearer" : "01. Create a Bearer token",
                    ar
                      ? "من «الاتصالات» أنشئ رمزاً يبدأ بـ msh_tok_ واختر أقل الصلاحيات المطلوبة."
                      : "In MCP Connections, mint an msh_tok_ token with only the scopes your client needs.",
                  ],
                  [
                    ar ? "02. وجّه العميل إلى /mcp" : "02. Point client to /mcp",
                    ar
                      ? `أضف العنوان ${endpoint} واستخدم POST فقط مع MCP-Protocol-Version.`
                      : `Configure ${endpoint} using POST with MCP-Protocol-Version set to 2025-11-25.`,
                  ],
                  [
                    ar ? "03. اعتمد العمليات عبر الويب" : "03. Approve changes in browser",
                    ar
                      ? "العمليات الحساسة تعيد رابط موافقة أو إدخال سر مباشرة بدلاً من تمرير الأسرار بالمحادثة."
                      : "Approval-gated calls return clickable web links instead of asking for secrets in chat.",
                  ],
                ].map(([title, body]) => (
                  <div key={title} className="bg-card p-5 space-y-2">
                    <h3 className="text-sm font-semibold text-foreground">{title}</h3>
                    <p className="text-sm leading-6 text-muted-foreground">{body}</p>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-mica/60 px-4 py-2.5 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {ar ? "نقطة النهاية المدمجة" : "Built-in Endpoint"}
                  </span>
                  <span className="text-muted-foreground">
                    {ar ? "POST فقط · عديمة الحالة" : "POST only · Stateless"}
                  </span>
                </div>
                <div className="px-4 py-3.5 font-mono text-sm text-foreground break-all" dir="ltr">
                  {endpoint}
                </div>
              </div>
            </section>

            {/* Live Try It */}
            <section id="try-it" className="scroll-mt-24 space-y-4">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "جرّب نقطة /mcp مباشرة" : "Live Try It"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "الصق رمز Bearer نشط لاختبار initialize أو tools/list أو استدعاء أي أداة مباشرة من هذه الصفحة."
                    : "Paste an active Bearer token to send live initialize, tools/list, ping, or tools/call requests directly to /mcp."}
                </p>
              </div>
              <McpTryItPanel token={tryItToken} onTokenChange={setTryItToken} />
            </section>

            {/* 2. Client Setup */}
            <section id="clients" className="scroll-mt-24 space-y-5">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <h2 className="text-2xl font-bold tracking-tight">
                    {ar ? "2. إعداد عملاء MCP" : "2. Client Setup"}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {ar
                      ? "إعدادات جاهزة لـ ChatGPT وCodex وClaude وGemini وأي عميل MCP يدعم Streamable HTTP."
                      : "Copy-ready configurations for ChatGPT, Codex, Claude, Gemini, and any Streamable HTTP MCP client."}
                  </p>
                </div>

                <div
                  role="tablist"
                  aria-label={ar ? "اختر العميل" : "Select MCP client"}
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1"
                >
                  {(
                    [
                      ["chatgpt", "ChatGPT"],
                      ["cursor", "Cursor"],
                      ["codex", "Codex"],
                      ["claude", "Claude"],
                      ["gemini", "Gemini"],
                      ["gateway", ar ? "مزايا Gateway" : "Gateway Parity"],
                      ["generic", ar ? "كل العملاء" : "All MCP"],
                      ["curl", "curl"],
                      ["fetch", "Node / fetch"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={clientTab === key}
                      onClick={() => setClientTab(key)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        clientTab === key
                          ? "bg-card text-foreground fluent-shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {clientTab === "chatgpt" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "في ChatGPT: الإعدادات ← Apps & Connectors ← إنشاء موصل. أدخل عنوان /mcp ورمز Bearer؛ تُعرض واجهات ui:// التفاعلية تلقائياً داخل المحادثة."
                      : "In ChatGPT Settings → Apps & Connectors → Create Connector, enter the /mcp URL and your Bearer token. Interactive ui:// widgets render directly inside chat."}
                  </p>
                  <CodeBlock title="ChatGPT Apps / Connector · Streamable HTTP" code={chatgptConfig} lang="json" />
                </div>
              )}
              {clientTab === "cursor" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "أضف هذا الإعداد داخل ملف .cursor/mcp.json في مشروعك؛ يدعم بروتوكول Streamable HTTP مباشرة."
                      : "Paste this snippet into your project's .cursor/mcp.json file. Cursor supports Streamable HTTP out of the box."}
                  </p>
                  <CodeBlock title=".cursor/mcp.json" code={cursorConfig} lang="json" />
                </div>
              )}
              {clientTab === "codex" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "أضف الإعداد التالي إلى ~/.codex/config.toml مع ضبط المتغير MYSHELL_MCP_TOKEN، أو حمّل حزمة الإضافة بالأسفل."
                      : "Add this entry to ~/.codex/config.toml and export MYSHELL_MCP_TOKEN, or install the downloadable Codex plugin pack below."}
                  </p>
                  <CodeBlock title="~/.codex/config.toml" code={codexConfig} lang="toml" />
                </div>
              )}
              {clientTab === "claude" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "مناسب لـ Claude Desktop أو عبر الأمر: claude mcp add --transport http myshell"
                      : "Paste into Claude Desktop MCP config or add via Claude Code with HTTP transport."}
                  </p>
                  <CodeBlock title="Claude Desktop / Claude Code" code={claudeConfig} lang="json" />
                </div>
              )}
              {clientTab === "gateway" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "مزايا مستوحاة من trygateway.sh: حقن أسرار الخزنة العمياء (Blind Vault Injection)، حاويات Docker الرملية المعزولة (Sandbox Run)، وتصاريح الأوامر المحددة (Command Patterns)."
                      : "Gateway-grade capabilities: Blind Vault secret injection, ephemeral isolated Docker sandbox execution, and scoped command pattern approvals."}
                  </p>
                  <CodeBlock title="Gateway Parity · Sandbox, Blind Vault & Sudo Grants" code={gatewayManifestConfig} lang="json" />
                </div>
              )}
              {clientTab === "gemini" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar
                      ? "ادمج الإدخال التالي داخل ~/.gemini/settings.json تحت القسم mcpServers."
                      : "Merge this entry into ~/.gemini/settings.json under mcpServers."}
                  </p>
                  <CodeBlock title="~/.gemini/settings.json" code={geminiConfig} lang="json" />
                </div>
              )}
              {clientTab === "generic" && (
                <CodeBlock title="mcp.json · Streamable HTTP" code={jsonConfigExample} lang="json" />
              )}
              {clientTab === "curl" && (
                <CodeBlock title="curl · tools/list" code={curlExample} lang="bash" />
              )}
              {clientTab === "fetch" && (
                <CodeBlock title="Node.js · tools/call" code={fetchExample} lang="typescript" />
              )}

              {/* OpenAI / Codex Plugin Pack & Bundled Skills */}
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-col gap-3 border-b border-border bg-surface-mica/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Sparkles className="size-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-foreground">
                        {ar
                          ? "حزمة إضافة OpenAI / Codex ومهارات SKILL.md"
                          : "OpenAI / Codex Plugin Pack & Bundled Skills"}
                      </h3>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {ar
                        ? "تشمل plugin.json و.codex-plugin/plugin.json و.mcp.json و3 مهارات SKILL.md وواجهات ui:// التفاعلية."
                        : "Includes plugin.json, .codex-plugin/plugin.json, .mcp.json, 3 SKILL.md playbooks, and interactive ui:// widgets."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href="/v1/mcp/plugin-pack.zip"
                      download="myshell-mcp-plugin.zip"
                      className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap"
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      {ar ? "تنزيل الحزمة (.zip)" : "Download Plugin Pack (.zip)"}
                    </a>
                    <a
                      href="/v1/mcp/plugin-manifest"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap"
                    >
                      {ar ? "عرض البيان" : "Manifest JSON"}
                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
                <ul className="divide-y divide-border">
                  {bundledSkills.map((skill) => (
                    <li key={skill.slug} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                          <FileCode2 className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                          <span className="font-mono">{skill.slug}</span>
                          <span className="font-normal text-muted-foreground">· {skill.desc}</span>
                        </div>
                      </div>
                      <code className="font-mono text-[11px] text-muted-foreground shrink-0" dir="ltr">
                        {skill.path}
                      </code>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* 3. Protocol & Required Headers */}
            <section id="protocol" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "3. البروتوكول والترويسات المطلوبة" : "3. Protocol & Required Headers"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "تطبّق نقطة /mcp معيار MCP Streamable HTTP عديم الحالة ولا تُصدر معرفات جلسات (mcp-session-id). تُقبل الطلبات بصيغة JSON-RPC 2.0 فقط."
                    : "The /mcp endpoint implements stateless MCP Streamable HTTP and does not mint session IDs (mcp-session-id). All requests use JSON-RPC 2.0 over POST."}
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-surface-mica/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">{ar ? "الترويسة" : "Header"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "مطلوبة" : "Required"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "القيمة / الملاحظة" : "Value / Notes"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    <tr>
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">Authorization</td>
                      <td className="px-4 py-3 text-xs">{ar ? "نعم" : "Yes"}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        <code className="font-mono text-foreground">Bearer msh_tok_...</code>{" "}
                        {ar ? "بصلاحيات محددة." : "issued from MCP Connections."}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">Accept</td>
                      <td className="px-4 py-3 text-xs">{ar ? "نعم" : "Yes"}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground font-mono" dir="ltr">
                        application/json, text/event-stream
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">Content-Type</td>
                      <td className="px-4 py-3 text-xs">{ar ? "نعم" : "Yes"}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground font-mono" dir="ltr">
                        application/json
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">MCP-Protocol-Version</td>
                      <td className="px-4 py-3 text-xs">{ar ? "بعد initialize" : "Non-initialize"}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        <span className="font-mono text-foreground">2025-11-25</span> ·{" "}
                        <span className="font-mono text-foreground">2025-06-18</span> ·{" "}
                        <span className="font-mono text-foreground">2025-03-26</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">
                  {ar ? "طرق JSON-RPC المدعومة:" : "Supported JSON-RPC methods:"}
                </p>
                <p className="leading-7">
                  <code className="font-mono text-xs text-foreground">initialize</code>{" "}
                  · <code className="font-mono text-xs text-foreground">notifications/initialized</code>{" "}
                  (HTTP <span className="font-mono tabular-nums">202</span>) ·{" "}
                  <code className="font-mono text-xs text-foreground">ping</code>{" "}
                  · <code className="font-mono text-xs text-foreground">tools/list</code>{" "}
                  · <code className="font-mono text-xs text-foreground">tools/call</code>{" "}
                  · <code className="font-mono text-xs text-foreground">resources/list</code>{" "}
                  · <code className="font-mono text-xs text-foreground">resources/read</code>{" "}
                  · <code className="font-mono text-xs text-foreground">prompts/list</code>{" "}
                  · <code className="font-mono text-xs text-foreground">prompts/get</code>
                </p>
              </div>
            </section>

            {/* 4. Scopes */}
            <section id="scopes" className="scroll-mt-24 space-y-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div className="space-y-1.5">
                  <h2 className="text-2xl font-bold tracking-tight">
                    {ar ? "4. الصلاحيات ونطاق الوصول" : "4. Scopes & Access Control"}
                  </h2>
                  <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                    {ar
                      ? `لا تظهر أي أداة في tools/list ما لم يحمل الرمز الصلاحية المطابقة لها من أصل ${summary.totalScopes} صلاحية متاحة.`
                      : `Tools only appear in tools/list when the caller's Bearer token grants their exact scope (${summary.totalScopes} total scopes).`}
                  </p>
                </div>
                <Link
                  href="/documentation/mcp/tools"
                  className="text-xs font-semibold text-primary hover:underline underline-offset-4 whitespace-nowrap"
                >
                  {ar ? "تصفية الأدوات حسب الصلاحية" : "Filter tools by scope"}
                </Link>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-surface-mica/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">{ar ? "الصلاحية" : "Scope"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "المجموعة" : "Group"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الوصف" : "Description"}</th>
                      <th className="px-4 py-3 text-end">{ar ? "الأدوات" : "Tools"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {scopes.map((item) => (
                      <tr key={item.scope} className="hover:bg-accent/40 transition-colors">
                        <td className="px-4 py-2.5 font-mono text-xs text-foreground whitespace-nowrap">
                          {item.scope}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                          {item.group}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">
                          {ar ? item.descriptionAr : item.descriptionEn}
                        </td>
                        <td className="px-4 py-2.5 text-end font-mono text-xs tabular-nums text-foreground">
                          {item.toolCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 5. Trust Slider */}
            <section id="trust" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "5. مستوى الثقة والموافقات البشرية" : "5. Trust Slider & Human Approvals"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "تُقيّم الأدوات المعدّلة مقابل مستوى الثقة لكل جهاز (1 إلى 5) ومنح الموافقة النشطة. عند الحاجة للموافقة، يعيد MyShell رابطاً مباشراً يتيح السماح مرة واحدة أو لمدة ساعة أو دائماً أو الرفض."
                    : "Mutating tools are checked against the device trust level (1–5) and active approval grants. When approval is required, MyShell returns a clickable browser link to allow once, for 1 hour, always for that device, or reject."}
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-surface-mica/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">{ar ? "المستوى" : "Level"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الوضع" : "Mode"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "السلوك" : "Behavior"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {trustLevels.map(([lvl, mode, behavior]) => (
                      <tr key={lvl}>
                        <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                          {lvl}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-foreground whitespace-nowrap">
                          {mode}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">{behavior}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 6. Security Guardrails */}
            <section id="guardrails" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "6. ضوابط الأمان المدمجة" : "6. Security Guardrails"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "تُفرض جميع الحدود الأمنية داخل الخادم ووكيل الجهاز نفسه قبل تنفيذ أي أداة."
                    : "Safety boundaries are enforced server-side and on the device agent before any tool executes."}
                </p>
              </div>

              <div className="grid gap-x-8 gap-y-6 border-t border-border pt-6 sm:grid-cols-2">
                {guardrails.map(([title, body]) => (
                  <div key={title} className="space-y-1.5">
                    <h3 className="text-sm font-semibold text-foreground">{title}</h3>
                    <p className="text-sm leading-6 text-muted-foreground">{body}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* 7. Manual External Connections */}
            <section id="manual" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "7. اتصالات MCP اليدوية الخارجية" : "7. Manual External MCP Connections"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "إلى جانب الخادم المدمج /mcp، يمكنك ربط خوادم MCP خارجية تديرها بنفسك بعزل كامل وقائمة سماح صريحة لكل أداة."
                    : "Alongside the built-in /mcp endpoint, you can attach external MCP servers you operate with isolated encrypted credentials and explicit per-tool allow-lists."}
                </p>
              </div>

              <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
                {manualSteps.map(([title, body], idx) => (
                  <div key={title} className="bg-card p-5 space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground tabular-nums">
                      0{idx + 1}.
                    </p>
                    <h3 className="text-sm font-semibold text-foreground">{title}</h3>
                    <p className="text-sm leading-6 text-muted-foreground">{body}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* 8. Errors & Troubleshooting */}
            <section id="errors" className="scroll-mt-24 space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold tracking-tight">
                  {ar ? "8. رموز الأخطاء وحل المشكلات" : "8. Errors & Troubleshooting"}
                </h2>
                <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                  {ar
                    ? "تعود أخطاء البروتوكول بصيغة JSON-RPC 2.0، بينما تعود أخطاء التنفيذ داخل الأداة بـ result.isError = true مع سبب واضح."
                    : "Protocol errors use standard JSON-RPC 2.0 error responses. Tool-level failures return HTTP 200 with result.isError = true and an explicit reason."}
                </p>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-surface-mica/60 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">HTTP</th>
                      <th className="px-4 py-3 text-start">JSON-RPC</th>
                      <th className="px-4 py-3 text-start">{ar ? "السبب" : "Cause"}</th>
                      <th className="px-4 py-3 text-start">{ar ? "الحل" : "Resolution"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {errorRows.map(([http, rpc, cause, fix]) => (
                      <tr key={`${http}-${rpc}-${cause}`}>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums whitespace-nowrap">{http}</td>
                        <td className="px-4 py-2.5 font-mono text-xs tabular-nums whitespace-nowrap">{rpc}</td>
                        <td className="px-4 py-2.5 text-xs text-foreground">{cause}</td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">{fix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6">
                <p className="text-sm text-muted-foreground">
                  {ar
                    ? "تحتاج تفاصيل المعاملات وأمثلة الاستدعاء لكل أداة؟"
                    : "Need parameter tables and copy-ready payloads for every tool?"}
                </p>
                <Link
                  href="/documentation/mcp/tools"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors whitespace-nowrap"
                >
                  <span>{ar ? "افتح مرجع الأدوات" : "Open Tools Reference"}</span>
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                </Link>
              </div>
            </section>
          </main>
        </div>
      </div>
    </McpDocsShell>
  );
}
