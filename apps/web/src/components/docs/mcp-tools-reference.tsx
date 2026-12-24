"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale } from "@/components/providers";
import { ArrowLeft, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import type { McpDocTool, McpToolsReferenceData } from "@/lib/mcp-tools-docs";
import { CodeBlock, CopyButton, McpDocsShell } from "./mcp-docs-shell";
import { McpTryItPanel } from "./mcp-try-it-panel";

const CATEGORY_LABELS: Record<string, { en: string; ar: string }> = {
  core: { en: "Core & Approvals", ar: "الأساسيات والموافقات" },
  servers: { en: "Servers & Passwords", ar: "الأجهزة وكلمات المرور" },
  commands: { en: "Commands", ar: "الأوامر" },
  jobs: { en: "Background Jobs", ar: "المهام الخلفية" },
  monitoring: { en: "Monitoring", ar: "المراقبة" },
  logs: { en: "Logs & History", ar: "السجلات والتاريخ" },
  files: { en: "Confined Files", ar: "الملفات المقيدة" },
  databases: { en: "Read-Only Databases", ar: "قواعد البيانات" },
  sessions: { en: "Sessions", ar: "الجلسات" },
  tunnels: { en: "Tunnels", ar: "الأنفاق" },
  terminal: { en: "Console Tabs", ar: "تبويبات الطرفية" },
  web_links: { en: "Web Links", ar: "الروابط الداخلية" },
  backups: { en: "Encrypted Backups", ar: "النسخ الاحتياطي" },
  desktop: { en: "Remote Desktop", ar: "سطح المكتب" },
  account: { en: "Account Mirrors", ar: "مرايا مساحة العمل" },
};

const RISK_LABEL_CLASS: Record<McpDocTool["risk"], string> = {
  read: "text-success",
  write: "text-info",
  destructive: "text-warning",
  privileged: "text-destructive",
};

interface McpToolsReferenceProps {
  data: McpToolsReferenceData;
}

export function McpToolsReference({ data }: McpToolsReferenceProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [query, setQuery] = React.useState("");
  const [effectFilter, setEffectFilter] = React.useState<"all" | "read" | "change">("all");
  const [riskFilter, setRiskFilter] = React.useState<string>("all");
  const [scopeFilter, setScopeFilter] = React.useState<string>("all");
  const [phaseFilter, setPhaseFilter] = React.useState<string>("all");
  const [tryItToken, setTryItToken] = React.useState("");
  const [expanded, setExpanded] = React.useState<Set<string>>(
    () => new Set(["myshell.list_devices", "myshell.data_query"]),
  );

  const toggleExpanded = React.useCallback((name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const filteredTools = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.tools.filter((tool) => {
      if (effectFilter !== "all" && tool.effect !== effectFilter) return false;
      if (riskFilter !== "all" && tool.risk !== riskFilter) return false;
      if (scopeFilter !== "all" && tool.scope !== scopeFilter) return false;
      if (phaseFilter !== "all" && tool.phase !== phaseFilter) return false;
      if (!q) return true;
      return (
        tool.name.toLowerCase().includes(q) ||
        (tool.termalinName ?? "").toLowerCase().includes(q) ||
        tool.scope.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.descriptionEn.toLowerCase().includes(q) ||
        tool.descriptionAr.toLowerCase().includes(q) ||
        tool.params.some((param) => param.name.toLowerCase().includes(q))
      );
    });
  }, [data.tools, effectFilter, phaseFilter, query, riskFilter, scopeFilter]);

  const grouped = React.useMemo(() => {
    const map = new Map<string, McpDocTool[]>();
    for (const tool of filteredTools) {
      const list = map.get(tool.category);
      if (list) list.push(tool);
      else map.set(tool.category, [tool]);
    }
    return data.categories
      .map((category) => ({
        category,
        label: ar
          ? (CATEGORY_LABELS[category]?.ar ?? category)
          : (CATEGORY_LABELS[category]?.en ?? category),
        tools: map.get(category) ?? [],
      }))
      .filter((entry) => entry.tools.length > 0);
  }, [ar, data.categories, filteredTools]);

  const hasActiveFilters =
    query.trim() !== "" ||
    effectFilter !== "all" ||
    riskFilter !== "all" ||
    scopeFilter !== "all" ||
    phaseFilter !== "all";

  const clearFilters = () => {
    setQuery("");
    setEffectFilter("all");
    setRiskFilter("all");
    setScopeFilter("all");
    setPhaseFilter("all");
  };

  return (
    <McpDocsShell active="tools">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
        {/* Header */}
        <section className="border-b border-border pb-8 space-y-5">
          <Link
            href="/documentation/mcp"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
            <span>{ar ? "العودة إلى وثائق MCP" : "Back to MCP Documentation"}</span>
          </Link>

          <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-7 space-y-2.5">
              <h1 className="text-[clamp(1.9rem,3.4vw,2.75rem)] font-bold leading-[1.14] tracking-tight">
                {ar ? "مرجع أدوات MCP" : "MCP Tools Reference"}
              </h1>
              <p className="max-w-2xl text-sm sm:text-base leading-7 text-muted-foreground">
                {ar
                  ? "الدليل الكامل لجميع الأدوات المتاحة عبر نقطة /mcp مع الصلاحية المطلوبة ومستوى المخاطرة والمعاملات وأمثلة الاستدعاء بصيغة JSON-RPC."
                  : "Complete reference for every tool exposed on /mcp, including required scope, risk level, input parameters, constraints, and copy-ready JSON-RPC payloads."}
              </p>
            </div>

            <dl className="lg:col-span-5 grid grid-cols-4 gap-3 border-t border-border pt-5 lg:border-t-0 lg:border-s lg:pt-0 lg:ps-6">
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "الإجمالي" : "Total"}</dt>
                <dd className="mt-0.5 font-mono text-xl font-bold tabular-nums">{data.summary.totalTools}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "قراءة" : "Read"}</dt>
                <dd className="mt-0.5 font-mono text-xl font-bold tabular-nums">{data.summary.readTools}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "تعديل" : "Change"}</dt>
                <dd className="mt-0.5 font-mono text-xl font-bold tabular-nums">{data.summary.changeTools}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{ar ? "صلاحيات" : "Scopes"}</dt>
                <dd className="mt-0.5 font-mono text-xl font-bold tabular-nums">{data.summary.totalScopes}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Filter Bar */}
        <section className="sticky top-16 z-30 border-b border-border bg-background/95 py-4 backdrop-blur">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search
                className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  ar
                    ? "ابحث بالاسم أو الصلاحية أو المعامل..."
                    : "Search tool, parity name, scope, or param..."
                }
                aria-label={ar ? "بحث في الأدوات" : "Search tools"}
                className="h-9 w-full rounded-md border border-border bg-card ps-9 pe-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label={ar ? "تصفية حسب التأثير" : "Filter by effect"}
                className="inline-flex items-center gap-1 rounded-md bg-muted p-0.5"
              >
                {(
                  [
                    ["all", ar ? "الكل" : "All"],
                    ["read", ar ? "قراءة" : "Read"],
                    ["change", ar ? "تعديل" : "Change"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setEffectFilter(value)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      effectFilter === value
                        ? "bg-card text-foreground fluent-shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                value={phaseFilter}
                onChange={(e) => setPhaseFilter(e.target.value)}
                aria-label={ar ? "تصفية حسب المجموعة" : "Filter by phase"}
                className="h-9 rounded-md border border-border bg-card px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              >
                <option value="all">{ar ? "كل المراحل" : "All phases"}</option>
                <option value="core">{ar ? "أساسية (Core)" : "Core native"}</option>
                <option value="A">Phase A</option>
                <option value="B">Phase B</option>
                <option value="C">Phase C</option>
                <option value="D">Phase D</option>
              </select>

              <select
                value={riskFilter}
                onChange={(e) => setRiskFilter(e.target.value)}
                aria-label={ar ? "تصفية حسب المخاطرة" : "Filter by risk"}
                className="h-9 rounded-md border border-border bg-card px-2.5 text-xs text-foreground focus:border-ring focus:outline-none"
              >
                <option value="all">{ar ? "كل المخاطر" : "All risks"}</option>
                <option value="read">read</option>
                <option value="write">write</option>
                <option value="destructive">destructive</option>
                <option value="privileged">privileged</option>
              </select>

              <select
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                aria-label={ar ? "تصفية حسب الصلاحية" : "Filter by scope"}
                className="h-9 rounded-md border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
              >
                <option value="all">{ar ? "كل الصلاحيات" : "All scopes"}</option>
                {data.scopes.map((s) => (
                  <option key={s.scope} value={s.scope}>
                    {s.scope} ({s.toolCount})
                  </option>
                ))}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors whitespace-nowrap"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  <span>{ar ? "مسح" : "Clear"}</span>
                </button>
              )}
            </div>
          </div>

          <p className="mt-2.5 text-xs text-muted-foreground tabular-nums">
            {ar
              ? `عرض ${filteredTools.length} من أصل ${data.summary.totalTools} أداة`
              : `Showing ${filteredTools.length} of ${data.summary.totalTools} tools`}
          </p>
        </section>

        {/* Main Content Grid */}
        <div className="mt-8 grid gap-10 lg:grid-cols-12">
          <aside className="hidden lg:block lg:col-span-3">
            <nav
              aria-label={ar ? "فئات الأدوات" : "Tool categories"}
              className="sticky top-44 space-y-0.5 text-xs"
            >
              <p className="mb-2.5 text-xs font-semibold text-foreground">
                {ar ? "الفئات" : "Categories"}
              </p>
              {grouped.map((group) => (
                <a
                  key={group.category}
                  href={`#cat-${group.category}`}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                >
                  <span className="truncate">{group.label}</span>
                  <span className="font-mono tabular-nums text-[11px]">
                    {group.tools.length}
                  </span>
                </a>
              ))}
            </nav>
          </aside>

          <main className="lg:col-span-9 min-w-0">
            {grouped.length === 0 ? (
              <div className="rounded-lg border border-border bg-card px-6 py-14 text-center space-y-3">
                <p className="text-sm font-medium text-foreground">
                  {ar ? "لا توجد أدوات تطابق معايير البحث الحالية." : "No tools match your current filters."}
                </p>
                <p className="text-xs text-muted-foreground">
                  {ar
                    ? "جرّب إزالة بعض الفلاتر أو البحث بكلمة مختلفة."
                    : "Try broadening your search query or resetting the active filters."}
                </p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  {ar ? "إعادة ضبط الفلاتر" : "Clear filters"}
                </button>
              </div>
            ) : (
              <div className="space-y-12">
                {grouped.map((group) => (
                  <section
                    key={group.category}
                    id={`cat-${group.category}`}
                    className="scroll-mt-44 space-y-3"
                  >
                    <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2.5">
                      <h2 className="text-lg font-bold tracking-tight text-foreground">
                        {group.label}
                      </h2>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {group.tools.length}{" "}
                        {ar
                          ? group.tools.length === 1 ? "أداة" : "أدوات"
                          : group.tools.length === 1 ? "tool" : "tools"}
                      </span>
                    </div>

                    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                      {group.tools.map((tool) => {
                        const isOpen = expanded.has(tool.name);
                        const rpcPayload = JSON.stringify(
                          {
                            jsonrpc: "2.0",
                            id: 1,
                            method: "tools/call",
                            params: {
                              name: tool.name,
                              arguments: tool.exampleArgs,
                            },
                          },
                          null,
                          2,
                        );

                        return (
                          <article key={tool.name} className="bg-card">
                            <div className="flex items-start justify-between gap-3 px-4 py-4 sm:px-5">
                              <button
                                type="button"
                                onClick={() => toggleExpanded(tool.name)}
                                aria-expanded={isOpen}
                                className="flex flex-1 items-start gap-2.5 text-start min-w-0"
                              >
                                {isOpen ? (
                                  <ChevronDown className="mt-0.5 size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="mt-0.5 size-4 text-muted-foreground shrink-0 rtl:rotate-180" aria-hidden="true" />
                                )}
                                <div className="min-w-0 space-y-1">
                                  <h3
                                    dir="ltr"
                                    className="font-mono text-sm font-semibold text-foreground break-all text-left"
                                  >
                                    {tool.name}
                                  </h3>
                                  <p className="text-xs text-muted-foreground leading-5">
                                    <span>{ar ? tool.descriptionAr : tool.descriptionEn}</span>
                                  </p>
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11.5px] text-muted-foreground">
                                    <span className="font-mono text-foreground">{tool.scope}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className={`font-medium ${RISK_LABEL_CLASS[tool.risk]}`}>
                                      {tool.risk}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{tool.effect}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{tool.phase === "core" ? "Core" : `Phase ${tool.phase}`}</span>
                                    {tool.termalinName && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>
                                          {ar ? "بديل" : "parity"}:{" "}
                                          <code className="font-mono">{tool.termalinName}</code>
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </button>

                              <CopyButton
                                value={tool.name}
                                label={ar ? "نسخ الاسم" : "Copy"}
                                className="mt-0.5"
                              />
                            </div>

                            {isOpen && (
                              <div className="border-t border-border bg-surface-mica/35 px-4 py-5 sm:px-5 space-y-5">
                                <div className="space-y-2.5">
                                  <h4 className="text-xs font-semibold text-foreground">
                                    {ar ? "المعاملات (Input Schema)" : "Parameters"}
                                  </h4>
                                  {tool.params.length === 0 ? (
                                    <p className="text-xs text-muted-foreground">
                                      {ar
                                        ? "لا تقبل هذه الأداة أي معاملات ({})."
                                        : "This tool accepts no arguments ({})."}
                                    </p>
                                  ) : (
                                    <div className="overflow-x-auto rounded-md border border-border bg-card">
                                      <table className="w-full text-xs border-collapse">
                                        <thead>
                                          <tr className="border-b border-border bg-surface-mica/50 text-muted-foreground font-semibold">
                                            <th className="px-3 py-2 text-start">{ar ? "المعامل" : "Name"}</th>
                                            <th className="px-3 py-2 text-start">{ar ? "النوع" : "Type"}</th>
                                            <th className="px-3 py-2 text-start">{ar ? "مطلوب" : "Required"}</th>
                                            <th className="px-3 py-2 text-start">{ar ? "القيود / الوصف" : "Constraints & description"}</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-border">
                                          {tool.params.map((param) => (
                                            <tr key={param.name}>
                                              <td className="px-3 py-2 font-mono text-foreground whitespace-nowrap">
                                                {param.name}
                                              </td>
                                              <td className="px-3 py-2 font-mono text-muted-foreground whitespace-nowrap">
                                                {param.type}
                                              </td>
                                              <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                                                {param.required
                                                  ? (ar ? "مطلوب" : "required")
                                                  : (ar ? "اختياري" : "optional")}
                                              </td>
                                              <td className="px-3 py-2 text-muted-foreground leading-5">
                                                <span>{ar ? param.descriptionAr : param.descriptionEn}</span>
                                                {param.constraints && (
                                                  <span className="ms-1.5 font-mono text-[11px] text-foreground/80">
                                                    ({param.constraints})
                                                  </span>
                                                )}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                </div>

                                <CodeBlock
                                  title={ar ? "مثال استدعاء JSON-RPC" : "Example tools/call request"}
                                  code={rpcPayload}
                                  lang="json"
                                />

                                <McpTryItPanel
                                  compact
                                  token={tryItToken}
                                  onTokenChange={setTryItToken}
                                  defaultToolName={tool.name}
                                  defaultArgsJson={JSON.stringify(tool.exampleArgs, null, 2)}
                                />
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </main>
        </div>
      </div>
    </McpDocsShell>
  );
}
