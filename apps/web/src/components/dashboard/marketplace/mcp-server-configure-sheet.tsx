"use client";

import * as React from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plug,
  Server,
  Terminal,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { authFetch, useAuth, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export interface CuratedMcpServerPreview {
  id: string;
  name: string;
  vendor: string;
  category: string;
  description: string;
  transport: string;
  icon?: string;
  isOfficial: boolean;
  packageOrImage: string;
  docUrl: string;
  recommendedEnv: string[];
  capabilities: string[];
  status: "available-manual" | "roadmap-phase-2";
}

export interface RegisteredMcpServerSummary {
  id: string;
  name: string;
  transport: string;
  endpoint: string;
  stdioCommand?: string | null;
  stdioArgs?: string[];
  status: string;
  enabled: boolean;
}

interface McpServerConfigureSheetProps {
  server: CuratedMcpServerPreview | null;
  initialTab?: "overview" | "configure" | undefined;
  registeredMatch?: RegisteredMcpServerSummary | null | undefined;
  onClose: () => void;
  onRegistered: () => Promise<void> | void;
  onNavigateToMcpConnections?: (() => void) | undefined;
}

const MCP_SERVER_AR_DESCRIPTIONS: Record<string, string> = {
  "mcp-github":
    "ابحث في المستودعات، اقرأ الملفات، افحص الالتزامات، وأدر طلبات الدمج والمشكلات عبر مؤسسات GitHub مباشرة عبر MCP.",
  "mcp-postgres":
    "اتصل بأمان بقواعد بيانات PostgreSQL مع فحص القراءة فقط، واستعلامات SQL الآمنة، واستكشاف المخطط.",
  "mcp-brave-search":
    "بحث ويب فوري عالي الخصوصية واستعلامات الأماكن المحلية دون تتبع أو تسريب بيانات.",
  "mcp-filesystem":
    "وصول منضبط ومعزول لنظام الملفات محصور حصراً في مجلدات مساحة العمل المصرح بها.",
  "mcp-sqlite":
    "محرك استعلام SQLite مدمج مع اكتشاف المخطط للقراءة فقط وتحليل الجداول والاستعلامات التحليلية الآمنة.",
  "mcp-slack":
    "أرسل الإشعارات، واقرأ رسائل القنوات، واستعلم عن سلاسل محادثات فريق العمل بصلاحيات بوت محددة.",
};

function deriveStdioDefaults(server: CuratedMcpServerPreview): {
  command: string;
  args: string;
} {
  const pkg = server.packageOrImage.trim();
  if (pkg.startsWith("ghcr.io/") || pkg.startsWith("docker.io/") || pkg.includes(":")) {
    return {
      command: "docker",
      args: ["run", "-i", "--rm", pkg].join("\n"),
    };
  }
  return {
    command: "npx",
    args: ["-y", pkg].join("\n"),
  };
}

function formatRunPreview(server: CuratedMcpServerPreview): string {
  const pkg = server.packageOrImage.trim();
  if (pkg.startsWith("ghcr.io/") || pkg.startsWith("docker.io/") || pkg.includes(":")) {
    return `docker run -i --rm ${pkg}`;
  }
  return `npx -y ${pkg}`;
}

export function McpServerConfigureSheet({
  server,
  initialTab = "overview",
  registeredMatch,
  onClose,
  onRegistered,
  onNavigateToMcpConnections,
}: McpServerConfigureSheetProps) {
  const { locale, dir } = useLocale();
  const { user } = useAuth();
  const ar = locale === "ar";

  const [tab, setTab] = React.useState<"overview" | "configure">(initialTab);
  const [copiedCmd, setCopiedCmd] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  const [name, setName] = React.useState("");
  const [transport, setTransport] = React.useState<"streamable-http" | "sse" | "stdio">("streamable-http");
  const [endpoint, setEndpoint] = React.useState("");
  const [stdioCommand, setStdioCommand] = React.useState("");
  const [stdioArgs, setStdioArgs] = React.useState("");
  const [stdioCwd, setStdioCwd] = React.useState("");
  const [credentialRef, setCredentialRef] = React.useState("");

  React.useEffect(() => {
    if (!server) return;
    setTab(initialTab);
    setName(server.name);
    const preferStdio = server.transport === "stdio" && Boolean(user?.isAdmin);
    const resolvedTransport: "streamable-http" | "sse" | "stdio" = preferStdio
      ? "stdio"
      : server.transport === "sse"
        ? "sse"
        : "streamable-http";
    setTransport(resolvedTransport);
    setEndpoint("");
    const defaults = deriveStdioDefaults(server);
    setStdioCommand(defaults.command);
    setStdioArgs(defaults.args);
    setStdioCwd("");
    setCredentialRef("");
    setCopiedCmd(false);
  }, [server, initialTab, user?.isAdmin]);

  const handleCopyCommand = () => {
    if (!server) return;
    void navigator.clipboard.writeText(formatRunPreview(server));
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!server) return;
    setSubmitting(true);
    try {
      const payload =
        transport === "stdio"
          ? {
              name: name.trim(),
              transport: "stdio",
              stdioCommand: stdioCommand.trim(),
              stdioArgs: stdioArgs
                .split("\n")
                .map((item) => item.trim())
                .filter(Boolean),
              ...(stdioCwd.trim() ? { stdioCwd: stdioCwd.trim() } : {}),
            }
          : {
              name: name.trim(),
              transport,
              endpoint: endpoint.trim(),
              ...(credentialRef.trim() ? { credentialRef: credentialRef.trim() } : {}),
            };

      const response = await authFetch("/v1/mcp/servers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? "mcp-server-registration-failed");
      }

      toast.success(
        ar
          ? `تم تسجيل "${name.trim()}" في بوابة MCP بنجاح`
          : `Registered "${name.trim()}" in MCP Gateway`,
      );
      await onRegistered();
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : ar
            ? "تعذر تسجيل خادم MCP"
            : "Failed to register MCP server",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={server !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side={ar ? "left" : "right"} className="sm:max-w-xl w-full flex flex-col p-0">
        {server && (
          <>
            <SheetHeader className="p-6 pb-4 border-b border-border">
              <div className="flex items-start justify-between gap-4 pe-6">
                <div className="min-w-0 space-y-1">
                  <SheetTitle className="text-base font-bold text-foreground truncate flex items-center gap-2">
                    <Server className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate">{server.name}</span>
                  </SheetTitle>
                  <SheetDescription className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                    <span dir="ltr" className="font-mono">{server.vendor}</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-mono">{server.transport}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {server.isOfficial
                        ? ar
                          ? "رسمي موثق"
                          : "Official"
                        : ar
                          ? "مجتمعي"
                          : "Community"}
                    </span>
                  </SheetDescription>
                </div>

                <a
                  href={server.docUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted transition-colors whitespace-nowrap shrink-0"
                >
                  <span>{ar ? "الوثائق" : "Docs"}</span>
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              </div>
            </SheetHeader>

            <Tabs
              dir={dir}
              value={tab}
              onValueChange={(v) => setTab(v as "overview" | "configure")}
              className="flex-1 flex flex-col min-h-0"
            >
              <div className="border-b border-border px-6">
                <TabsList variant="line" className="h-10 gap-2">
                  <TabsTrigger value="overview" className="min-h-[36px] px-3 text-xs whitespace-nowrap shrink-0">
                    <Wrench className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "المواصفات والأدوات" : "Specs & Tools"}</span>
                  </TabsTrigger>
                  <TabsTrigger value="configure" className="min-h-[36px] px-3 text-xs whitespace-nowrap shrink-0">
                    <Plug className="size-3.5" aria-hidden="true" />
                    <span>{ar ? "إضافة إلى بوابة MCP" : "Connect to Gateway"}</span>
                  </TabsTrigger>
                </TabsList>
              </div>

              <div className="flex-1 overflow-y-auto p-6">
                <TabsContent value="overview" className="space-y-5 mt-0">
                  {registeredMatch && (
                    <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-500/10 px-4 py-3 text-xs">
                      <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium">
                        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                        <span>
                          {ar
                            ? `متصل في بوابة MCP باسم "${registeredMatch.name}"`
                            : `Registered in gateway as "${registeredMatch.name}"`}
                        </span>
                      </div>
                      {onNavigateToMcpConnections && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            onClose();
                            onNavigateToMcpConnections();
                          }}
                          className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
                        >
                          <span>{ar ? "إدارة الاتصال" : "Manage"}</span>
                          <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-foreground">
                      {ar ? "نظرة عامة" : "Overview"}
                    </h4>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {ar
                        ? MCP_SERVER_AR_DESCRIPTIONS[server.id] ?? server.description
                        : server.description}
                    </p>
                  </div>

                  <div className="space-y-2 border-t border-border pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Terminal className="size-3.5 text-primary" aria-hidden="true" />
                        <span>{ar ? "الحزمة وأمر التشغيل:" : "Package & Launch Command:"}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleCopyCommand}
                        className="h-8 px-2.5 text-xs whitespace-nowrap shrink-0"
                      >
                        {copiedCmd ? (
                          <>
                            <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                            <span>{ar ? "تم النسخ" : "Copied"}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" aria-hidden="true" />
                            <span>{ar ? "نسخ" : "Copy"}</span>
                          </>
                        )}
                      </Button>
                    </div>
                    <div
                      dir="ltr"
                      className="rounded-md bg-muted/50 px-3 py-2.5 font-mono text-xs text-foreground break-all select-all"
                    >
                      {formatRunPreview(server)}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <KeyRound className="size-3.5 text-primary" aria-hidden="true" />
                        <span>{ar ? "متغيرات البيئة والمفاتيح المطلوبة" : "Recommended Credentials & Env"}</span>
                      </h4>
                      <Link
                        href="/vault"
                        className="text-xs font-medium text-primary hover:underline whitespace-nowrap shrink-0"
                      >
                        {ar ? "إدارة في الخزنة" : "Manage in Vault"}
                      </Link>
                    </div>
                    <div className="divide-y divide-border">
                      {server.recommendedEnv.map((envVar) => (
                        <div key={envVar} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <code dir="ltr" className="font-mono text-foreground">{envVar}</code>
                          <span className="text-muted-foreground">
                            {ar ? "يُمرر كمرجع مشفّر" : "Secret / Env ref"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-4">
                    <h4 className="text-xs font-semibold text-foreground">
                      {ar ? "الأدوات والقدرات المعلنة" : "Declared MCP Capabilities"}
                      <span className="ms-1.5 font-mono tabular-nums text-muted-foreground">
                        ({server.capabilities.length})
                      </span>
                    </h4>
                    <div className="grid gap-1.5 sm:grid-cols-2" dir="ltr">
                      {server.capabilities.map((cap) => (
                        <div
                          key={cap}
                          className="rounded-md bg-muted/40 px-2.5 py-2 font-mono text-xs text-foreground truncate"
                        >
                          {cap}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-border pt-4 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      {server.status === "available-manual"
                        ? ar
                          ? "جاهز للتسجيل المباشر في بوابة MyShell MCP."
                          : "Ready for direct registration in MyShell MCP Gateway."
                        : ar
                          ? "مدعوم عبر الربط اليدوي المخصص حالياً."
                          : "Supported today via custom endpoint or stdio configuration."}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setTab("configure")}
                      className="h-9 px-4 text-xs whitespace-nowrap shrink-0"
                    >
                      <Plug className="size-3.5" aria-hidden="true" />
                      <span>{ar ? "إعداد الاتصال الآن" : "Configure Connection"}</span>
                    </Button>
                  </div>
                </TabsContent>

                <TabsContent value="configure" className="mt-0">
                  <form onSubmit={(e) => void handleRegister(e)} className="space-y-4">
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {ar
                        ? "سجّل هذا الخادم الرسمي مباشرة في بوابة MyShell MCP. تبقى جميع الأدوات المكتشفة معطّلة افتراضياً حتى تصنّفها وتفعّلها من لوحة التحكم."
                        : "Register this official server directly in the MyShell MCP Gateway. Discovered tools remain disabled by default until you review and approve their risk policy."}
                    </p>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1.5 text-xs font-medium block">
                        <span>{ar ? "اسم الخادم" : "Server Name"}</span>
                        <input
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={server.name}
                          className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </label>

                      <label className="space-y-1.5 text-xs font-medium block">
                        <span>{ar ? "بروتوكول النقل" : "Transport Protocol"}</span>
                        <select
                          value={transport}
                          onChange={(e) =>
                            setTransport(e.target.value as "streamable-http" | "sse" | "stdio")
                          }
                          className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          <option value="streamable-http">Streamable HTTP</option>
                          <option value="sse">SSE</option>
                          <option value="stdio" disabled={!user?.isAdmin}>
                            {ar ? "Stdio (للمسؤول فقط)" : "Stdio (Admin only)"}
                          </option>
                        </select>
                      </label>
                    </div>

                    {transport === "stdio" ? (
                      <div className="space-y-3 border-t border-border pt-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="space-y-1.5 text-xs font-medium block">
                            <span>{ar ? "أمر التشغيل" : "Executable Command"}</span>
                            <input
                              required
                              value={stdioCommand}
                              onChange={(e) => setStdioCommand(e.target.value)}
                              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                              dir="ltr"
                            />
                          </label>
                          <label className="space-y-1.5 text-xs font-medium block">
                            <span>{ar ? "مجلد العمل (اختياري)" : "Working Directory (optional)"}</span>
                            <input
                              value={stdioCwd}
                              onChange={(e) => setStdioCwd(e.target.value)}
                              placeholder="/app/workspace"
                              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                              dir="ltr"
                            />
                          </label>
                        </div>
                        <label className="space-y-1.5 text-xs font-medium block">
                          <span>{ar ? "وسائط الأمر (وسيط واحد بكل سطر)" : "Command Arguments (one per line)"}</span>
                          <textarea
                            rows={3}
                            value={stdioArgs}
                            onChange={(e) => setStdioArgs(e.target.value)}
                            className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                            dir="ltr"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="space-y-3 border-t border-border pt-3">
                        <label className="space-y-1.5 text-xs font-medium block">
                          <span>{ar ? "عنوان نقطة نهاية MCP" : "MCP Endpoint URL"}</span>
                          <input
                            required
                            type="url"
                            value={endpoint}
                            onChange={(e) => setEndpoint(e.target.value)}
                            placeholder="https://mcp.example.com/mcp"
                            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                            dir="ltr"
                          />
                        </label>

                        <label className="space-y-1.5 text-xs font-medium block">
                          <span>
                            {ar
                              ? "مرجع الاعتماد في الخزنة (اختياري)"
                              : "Vault Credential Reference (optional)"}
                          </span>
                          <input
                            value={credentialRef}
                            onChange={(e) => setCredentialRef(e.target.value)}
                            placeholder={
                              server.recommendedEnv[0]
                                ? `vault:/mcp/${server.recommendedEnv[0].toLowerCase()}`
                                : "vault:/mcp/token"
                            }
                            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                            dir="ltr"
                          />
                        </label>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setTab("overview")}
                        className="h-9 px-3 text-xs whitespace-nowrap shrink-0"
                      >
                        {ar ? "رجوع للمواصفات" : "Back to Specs"}
                      </Button>

                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          submitting ||
                          !name.trim() ||
                          (transport === "stdio" ? !stdioCommand.trim() : !endpoint.trim())
                        }
                        className="h-9 px-4 text-xs whitespace-nowrap shrink-0"
                      >
                        {submitting && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                        <span>
                          {submitting
                            ? ar
                              ? "جارٍ التسجيل..."
                              : "Registering..."
                            : ar
                              ? "تسجيل في بوابة MCP"
                              : "Register in MCP Gateway"}
                        </span>
                      </Button>
                    </div>
                  </form>
                </TabsContent>
              </div>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
