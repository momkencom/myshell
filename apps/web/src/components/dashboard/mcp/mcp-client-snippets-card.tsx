"use client";

import * as React from "react";
import type { McpGatewayRecord } from "@myshell/contracts";
import { Check, Copy, Download, ExternalLink, FileCode2, Globe, Sparkles, Terminal } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type SnippetKind = "chatgpt" | "codex" | "claude" | "gemini" | "http" | "stdio";

export function McpClientSnippetsCard() {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [snippetTab, setSnippetTab] = React.useState<SnippetKind>("chatgpt");
  const [snippetReadOnly, setSnippetReadOnly] = React.useState(false);
  const [gateways, setGateways] = React.useState<McpGatewayRecord[]>([]);
  const [selectedGatewayId, setSelectedGatewayId] = React.useState<string>("default");
  const [metaToolsHeader, setMetaToolsHeader] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [origin, setOrigin] = React.useState("https://shell.momken.com");

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOrigin(window.location.origin);
    }
    let mounted = true;
    void (async () => {
      try {
        const res = await authFetch("/v1/mcp/gateways", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { gateways?: McpGatewayRecord[] };
        if (mounted && Array.isArray(data.gateways)) {
          setGateways(data.gateways);
        }
      } catch {
        // Non-fatal; default endpoint still works
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const selectedGateway = React.useMemo(
    () => gateways.find((g) => g.id === selectedGatewayId) ?? null,
    [gateways, selectedGatewayId],
  );

  const effectiveMetaTools = selectedGateway
    ? selectedGateway.routingMode === "meta-tools" || metaToolsHeader
    : metaToolsHeader;

  const mcpUrl = selectedGateway
    ? `${origin}/mcp/gw/${selectedGateway.slug}`
    : `${origin}/mcp`;

  const snippets: Record<SnippetKind, { title: string; hint: string; code: string }> = React.useMemo(
    () => ({
      chatgpt: {
        title: "ChatGPT Apps / Connectors",
        hint: ar
          ? "في ChatGPT: الإعدادات ← Apps & Connectors ← إنشاء موصل. تعرض واجهات ui:// التفاعلية تلقائياً داخل المحادثة."
          : "In ChatGPT Settings -> Apps & Connectors -> Create Connector, enter this endpoint URL and your Bearer token for live ui:// widgets.",
        code: JSON.stringify(
          {
            name: selectedGateway ? `MyShell (${selectedGateway.name})` : "MyShell",
            server_url: mcpUrl,
            auth_header: "Authorization: Bearer <YOUR_MYSHELL_MCP_TOKEN>",
            ...(effectiveMetaTools
              ? { extra_headers: { "X-MyShell-Tool-Router": "meta-tools" } }
              : {}),
            protocol_version: "2025-11-25",
          },
          null,
          2,
        ),
      },
      codex: {
        title: "~/.codex/config.toml",
        hint: ar
          ? "أضف الإعداد التالي إلى ~/.codex/config.toml مع ضبط المتغير MYSHELL_MCP_TOKEN."
          : "Add to ~/.codex/config.toml and export MYSHELL_MCP_TOKEN, or extract the downloadable plugin ZIP.",
        code: [
          `[mcp_servers.${selectedGateway ? `myshell_${selectedGateway.slug.replace(/[^a-z0-9_]/gi, "_")}` : "myshell"}]`,
          `url = "${mcpUrl}"`,
          `bearer_token_env_var = "MYSHELL_MCP_TOKEN"`,
          ...(effectiveMetaTools
            ? [`http_headers = { "X-MyShell-Tool-Router" = "meta-tools" }`]
            : []),
          `startup_timeout_sec = 20`,
        ].join("\n"),
      },
      claude: {
        title: "Claude Desktop & Claude Code",
        hint: ar
          ? "أضف إلى إعدادات Claude Desktop أو شغّل claude mcp add --transport http myshell."
          : "Paste into Claude Desktop config or register with Claude Code HTTP transport.",
        code: JSON.stringify(
          {
            mcpServers: {
              myshell: {
                type: "http",
                url: mcpUrl,
                headers: {
                  Authorization: "Bearer <YOUR_MYSHELL_MCP_TOKEN>",
                  ...(effectiveMetaTools ? { "X-MyShell-Tool-Router": "meta-tools" } : {}),
                },
              },
            },
          },
          null,
          2,
        ),
      },
      gemini: {
        title: "~/.gemini/settings.json",
        hint: ar
          ? "ادمج الإدخال التالي داخل ~/.gemini/settings.json تحت mcpServers."
          : "Merge into ~/.gemini/settings.json under mcpServers.",
        code: JSON.stringify(
          {
            mcpServers: {
              myshell: {
                httpUrl: mcpUrl,
                headers: {
                  Authorization: "Bearer <YOUR_MYSHELL_MCP_TOKEN>",
                  Accept: "application/json, text/event-stream",
                  ...(effectiveMetaTools ? { "X-MyShell-Tool-Router": "meta-tools" } : {}),
                },
              },
            },
          },
          null,
          2,
        ),
      },
      http: {
        title: "Streamable HTTP (All MCP Clients)",
        hint: ar
          ? "يعمل مع أي عميل متوافق مع بروتوكول MCP عبر نقطة /mcp أو /mcp/gw/:slug."
          : "Works with Cursor, VS Code, Windsurf, and any standard MCP Streamable HTTP client.",
        code: JSON.stringify(
          {
            mcpServers: {
              myshell: {
                type: "streamable-http",
                url: mcpUrl,
                headers: {
                  Authorization: "Bearer <YOUR_MYSHELL_MCP_TOKEN>",
                  Accept: "application/json, text/event-stream",
                  "MCP-Protocol-Version": "2025-11-25",
                  ...(effectiveMetaTools ? { "X-MyShell-Tool-Router": "meta-tools" } : {}),
                },
              },
            },
          },
          null,
          2,
        ),
      },
      stdio: {
        title: "Local stdio Bridge",
        hint: ar
          ? "تشغيل محلي مباشر عبر الأمر stdio لبيئات التطوير المحلية."
          : "Run the MyShell MCP toolkit directly over local stdio transport.",
        code: JSON.stringify(
          {
            mcpServers: {
              "myshell-toolkit": {
                command: "npx",
                args: [
                  "tsx",
                  "apps/mcp-toolkit/src/server.ts",
                  "--transport=stdio",
                  ...(snippetReadOnly ? ["--readonly"] : []),
                ],
              },
            },
          },
          null,
          2,
        ),
      },
    }),
    [ar, effectiveMetaTools, mcpUrl, selectedGateway, snippetReadOnly],
  );

  const current = snippets[snippetTab];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      toast.success(ar ? "تم نسخ الإعداد" : "Configuration copied");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error(ar ? "تعذر النسخ إلى الحافظة" : "Could not copy to clipboard");
    }
  };

  const bundledItems = [
    {
      name: "plugin.json & .codex-plugin/plugin.json",
      detail: ar ? "بيانات إضافة OpenAI / Codex + .well-known/ai-plugin.json" : "OpenAI, Codex, and portable MCP plugin manifests",
    },
    {
      name: "skills/*/SKILL.md (3 playbooks)",
      detail: ar ? "مهارات إدارة الأسطول ومراجعة الاكتشاف وتشخيص الأعطال" : "myshell-fleet, myshell-discovery, and myshell-diagnostics",
    },
    {
      name: "widgets/*.html (ui:// MCP Apps)",
      detail: ar ? "واجهات HTML تفاعلية متوافقة مع ChatGPT Apps وMCP Apps" : "Interactive device-fleet, discovery-review, and health-checks UI widgets",
    },
    {
      name: "clients/* (ChatGPT · Codex · Claude · Gemini)",
      detail: ar ? "ملفات إعداد جاهزة لكل عميل مدعوم" : "Ready-to-drop client configuration files",
    },
  ];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "إعدادات اتصال عملاء MCP" : "MCP client setup configurations"}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">{current.hint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Select value={selectedGatewayId} onValueChange={setSelectedGatewayId}>
              <SelectTrigger aria-label={ar ? "نقطة البوابة" : "Gateway endpoint"} className="h-8 w-[210px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  {ar ? "البوابة الافتراضية (/mcp)" : "Default Workspace (/mcp)"}
                </SelectItem>
                {gateways.map((gw) => (
                  <SelectItem key={gw.id} value={gw.id}>
                    {gw.name} (/mcp/gw/{gw.slug})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {snippetTab !== "stdio" && (
              <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={effectiveMetaTools}
                  disabled={selectedGateway?.routingMode === "meta-tools"}
                  onChange={(e) => setMetaToolsHeader(e.target.checked)}
                />
                <span>{ar ? "وضع Router (4 أدوات)" : "Meta-Tools Router"}</span>
              </label>
            )}
            {snippetTab === "stdio" && (
              <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={snippetReadOnly}
                  onChange={(e) => setSnippetReadOnly(e.target.checked)}
                />
                <span className="font-mono">--readonly</span>
              </label>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()} className="whitespace-nowrap">
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              <span>{copied ? (ar ? "تم النسخ" : "Copied") : (ar ? "نسخ الإعداد" : "Copy snippet")}</span>
            </Button>
          </div>
        </div>

        <Tabs dir={dir} value={snippetTab} onValueChange={(v) => setSnippetTab(v as SnippetKind)}>
          <TabsList className="flex flex-wrap h-auto w-full sm:w-fit justify-start gap-1">
            <TabsTrigger value="chatgpt" className="min-h-[34px]">ChatGPT</TabsTrigger>
            <TabsTrigger value="codex" className="min-h-[34px]">Codex</TabsTrigger>
            <TabsTrigger value="claude" className="min-h-[34px]">Claude</TabsTrigger>
            <TabsTrigger value="gemini" className="min-h-[34px]">Gemini</TabsTrigger>
            <TabsTrigger value="http" className="min-h-[34px]">
              <Globe className="size-3.5" aria-hidden="true" />
              HTTP
            </TabsTrigger>
            <TabsTrigger value="stdio" className="min-h-[34px]">
              <Terminal className="size-3.5" aria-hidden="true" />
              stdio
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="overflow-hidden rounded-lg border border-border bg-muted/35">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2 text-[11px] font-medium text-muted-foreground">
            <span className="font-mono truncate" dir="ltr">{current.title}</span>
            <span className="font-mono tabular-nums truncate" dir="ltr">{mcpUrl}</span>
          </div>
          <pre className="max-h-64 overflow-x-auto p-3.5 text-xs font-mono leading-relaxed" dir="ltr">
            {current.code}
          </pre>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-foreground">
                {ar ? "حزمة إضافة OpenAI ومهارات SKILL.md والواجهات التفاعلية" : "OpenAI Plugin Pack, Bundled SKILL.md & UI Widgets"}
              </h3>
            </div>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "نزّل أرشيف ZIP الجاهز للدمج مع ChatGPT Apps وCodex وClaude وGemini."
                : "Download a single ZIP bundle containing plugin manifests, client configs, 3 SKILL.md playbooks, and ui:// widgets."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button asChild size="sm">
              <a href="/v1/mcp/plugin-pack.zip" download="myshell-mcp-plugin.zip">
                <Download className="size-3.5" aria-hidden="true" />
                {ar ? "تنزيل حزمة Plugin (.zip)" : "Download Plugin Pack (.zip)"}
              </a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href="/v1/mcp/plugin-manifest" target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" aria-hidden="true" />
                {ar ? "عرض البيان" : "Manifest JSON"}
              </a>
            </Button>
          </div>
        </div>
        <ul className="divide-y divide-border">
          {bundledItems.map((item) => (
            <li key={item.name} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-medium font-mono text-foreground" dir="ltr">
                <FileCode2 className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                {item.name}
              </span>
              <span className="text-xs text-muted-foreground">{item.detail}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
