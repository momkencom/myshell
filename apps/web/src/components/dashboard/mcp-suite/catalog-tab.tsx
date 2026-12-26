"use client";

import * as React from "react";
import { Check, Copy, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { CatalogResponse, CatalogTool } from "./types";

interface CatalogTabProps {
  ar: boolean;
  catalog: CatalogResponse | null;
  copiedValue: string | null;
  onCopy: (value: string, label: string) => Promise<void>;
}

export function CatalogTab({ ar, catalog, copiedValue, onCopy }: CatalogTabProps) {
  const [search, setSearch] = React.useState("");
  const [phaseFilter, setPhaseFilter] = React.useState<"ALL" | "A" | "B" | "C" | "D">("ALL");
  const [effectFilter, setEffectFilter] = React.useState<"ALL" | "read" | "change">("ALL");
  const [inspectedTool, setInspectedTool] = React.useState<CatalogTool | null>(null);

  const filteredTools = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog?.tools ?? []).filter((tool) => {
      if (phaseFilter !== "ALL" && tool.phase !== phaseFilter) return false;
      if (effectFilter !== "ALL" && tool.effect !== effectFilter) return false;
      if (!q) return true;
      return (
        tool.myshellName.toLowerCase().includes(q) ||
        tool.termalinName.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.scope.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, search, phaseFilter, effectFilter]);

  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute top-2.5 start-3 size-4 text-muted-foreground" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ar ? "ابحث باسم الأداة أو الصلاحية..." : "Search tool name, equivalent, or scope..."}
            className="h-9 w-full rounded-md border border-border bg-background ps-9 pe-3 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(["ALL", "A", "B", "C", "D"] as const).map((phase) => (
            <button
              key={phase}
              type="button"
              onClick={() => setPhaseFilter(phase)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                phaseFilter === phase
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-background text-muted-foreground hover:text-foreground"
              }`}
            >
              {phase === "ALL" ? (ar ? "الكل" : "All") : `${ar ? "مرحلة" : "Phase"} ${phase}`}
            </button>
          ))}
          <select
            value={effectFilter}
            onChange={(e) => setEffectFilter(e.target.value as "ALL" | "read" | "change")}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs"
          >
            <option value="ALL">{ar ? "كل التأثيرات" : "All effects"}</option>
            <option value="read">{ar ? "قراءة فقط" : "Read-only"}</option>
            <option value="change">{ar ? "تغيير (محمي)" : "Change (gated)"}</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-start text-xs">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="py-2 pe-3 text-start font-medium">{ar ? "أداة MyShell" : "MyShell Tool"}</th>
              <th className="hidden lg:table-cell py-2 pe-3 text-start font-medium">{ar ? "البديل المكافئ" : "Parity Ref"}</th>
              <th className="py-2 pe-3 text-start font-medium whitespace-nowrap">{ar ? "المرحلة / المخاطر" : "Phase · Risk"}</th>
              <th className="py-2 pe-3 text-start font-medium whitespace-nowrap">{ar ? "الصلاحية" : "Scope"}</th>
              <th className="py-2 text-end font-medium">{ar ? "نسخ" : "Copy"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filteredTools.map((tool) => (
              <tr
                key={tool.myshellName}
                onClick={() => setInspectedTool(tool)}
                className="cursor-pointer align-top hover:bg-muted/30 transition-colors"
              >
                <td className="py-2.5 pe-3 min-w-0">
                  <div className="font-mono font-medium text-foreground">
                    <bdi dir="ltr">{tool.myshellName}</bdi>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    <bdi dir="ltr">{tool.description}</bdi>
                  </div>
                  <div className="mt-0.5 lg:hidden font-mono text-[10px] text-muted-foreground">
                    <bdi dir="ltr">ref: {tool.termalinName}</bdi>
                  </div>
                </td>
                <td className="hidden lg:table-cell py-2.5 pe-3 font-mono text-muted-foreground whitespace-nowrap">
                  <bdi dir="ltr">{tool.termalinName}</bdi>
                </td>
                <td className="py-2.5 pe-3 whitespace-nowrap text-muted-foreground">
                  <span className="font-mono tabular-nums">P{tool.phase}</span>
                  <span className="mx-1.5">·</span>
                  <span className={tool.effect === "change" ? "text-amber-600 dark:text-amber-400" : ""}>
                    {tool.risk}
                  </span>
                </td>
                <td className="py-2.5 pe-3 font-mono text-muted-foreground whitespace-nowrap">
                  <bdi dir="ltr">{tool.scope}</bdi>
                </td>
                <td className="py-2.5 text-end" onClick={(e) => e.stopPropagation()}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      void onCopy(tool.myshellName, ar ? "تم نسخ اسم الأداة" : "Tool name copied")
                    }
                    aria-label={`Copy ${tool.myshellName}`}
                  >
                    {copiedValue === tool.myshellName ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filteredTools.length === 0 && (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {ar ? "لا توجد أدوات مطابقة للبحث." : "No tools match your filters."}
        </p>
      )}

      <Sheet open={inspectedTool !== null} onOpenChange={(open) => !open && setInspectedTool(null)}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto p-6">
          <SheetHeader className="p-0">
            <SheetTitle className="font-mono text-sm">
              <bdi dir="ltr">{inspectedTool?.myshellName}</bdi>
            </SheetTitle>
            <SheetDescription>
              <bdi dir="ltr">{inspectedTool?.description}</bdi>
            </SheetDescription>
          </SheetHeader>
          {inspectedTool && (
            <div className="mt-4 space-y-3 text-xs">
              <dl className="divide-y divide-border rounded-md border border-border">
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "البديل المرجعي" : "Parity Ref"}</dt>
                  <dd className="font-mono"><bdi dir="ltr">{inspectedTool.termalinName}</bdi></dd>
                </div>
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "الفئة" : "Category"}</dt>
                  <dd>{inspectedTool.category}</dd>
                </div>
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "السطح" : "Surface"}</dt>
                  <dd className="font-mono">{inspectedTool.surface}</dd>
                </div>
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "التأثير والمخاطر" : "Effect & Risk"}</dt>
                  <dd>{inspectedTool.effect} · {inspectedTool.risk}</dd>
                </div>
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "الصلاحية المطلوبة" : "Required Scope"}</dt>
                  <dd className="font-mono"><bdi dir="ltr">{inspectedTool.scope}</bdi></dd>
                </div>
                <div className="flex justify-between gap-2 px-3 py-2">
                  <dt className="text-muted-foreground">{ar ? "المرحلة" : "Phase"}</dt>
                  <dd className="font-mono tabular-nums">Phase {inspectedTool.phase}</dd>
                </div>
              </dl>
            </div>
          )}
          <SheetFooter className="p-0 pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                inspectedTool &&
                void onCopy(inspectedTool.myshellName, ar ? "تم نسخ اسم الأداة" : "Tool name copied")
              }
            >
              <Copy className="size-3.5" />
              {ar ? "نسخ اسم الأداة" : "Copy Tool Name"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
