"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Layers,
  Plus,
  Trash2,
  Wand2,
} from "lucide-react";

export interface VisualToolParameter {
  key: string;
  type: "string" | "number" | "boolean" | "json";
  required: boolean;
  description: string;
}

export interface VisualToolDraft {
  id?: string;
  actionKey?: string;
  name: string;
  labelAr?: string;
  description: string;
  descriptionAr?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  riskLevel: "read" | "write" | "destructive" | "privileged";
  parameters: VisualToolParameter[];
  rawSchemaExtra?: Record<string, unknown>;
}

export interface SerializedMarketplaceTool {
  id?: string;
  actionKey?: string;
  name: string;
  labelAr?: string;
  description: string;
  descriptionAr?: string;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson: Record<string, unknown>;
}

function normalizeParamType(raw: unknown): VisualToolParameter["type"] {
  if (raw === "number" || raw === "integer") return "number";
  if (raw === "boolean") return "boolean";
  if (raw === "object" || raw === "array") return "json";
  return "string";
}

export function schemaToVisualParameters(schema: Record<string, unknown> | undefined): VisualToolParameter[] {
  if (!schema || typeof schema !== "object") return [];
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  const requiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );

  return Object.entries(props as Record<string, unknown>).map(([key, def]) => {
    const record = def && typeof def === "object" && !Array.isArray(def) ? (def as Record<string, unknown>) : {};
    return {
      key,
      type: normalizeParamType(record.type),
      required: requiredSet.has(key),
      description:
        typeof record.description === "string"
          ? record.description
          : typeof record.title === "string"
            ? record.title
            : "",
    };
  });
}

export function visualParametersToSchema(parameters: VisualToolParameter[]): Record<string, unknown> {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];

  for (const param of parameters) {
    const key = param.key.trim();
    if (!key) continue;
    const schemaType =
      param.type === "json" ? "object" : param.type === "number" ? "number" : param.type === "boolean" ? "boolean" : "string";
    properties[key] = {
      type: schemaType,
      ...(param.description.trim() ? { description: param.description.trim() } : {}),
    };
    if (param.required) required.push(key);
  }

  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

export function toVisualToolDraft(tool: {
  id?: string;
  actionKey?: string | null;
  name: string;
  labelAr?: string | null;
  description: string;
  descriptionAr?: string | null;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson?: Record<string, unknown>;
}): VisualToolDraft {
  const methodUpper = (tool.method || "GET").toUpperCase();
  const method = (["GET", "POST", "PUT", "PATCH", "DELETE"].includes(methodUpper)
    ? methodUpper
    : "POST") as VisualToolDraft["method"];
  const risk = (["read", "write", "destructive", "privileged"].includes(tool.riskLevel)
    ? tool.riskLevel
    : "read") as VisualToolDraft["riskLevel"];

  return {
    ...(tool.id ? { id: tool.id } : {}),
    ...(tool.actionKey ? { actionKey: tool.actionKey } : {}),
    name: tool.name || "",
    ...(tool.labelAr ? { labelAr: tool.labelAr } : {}),
    description: tool.description || "",
    ...(tool.descriptionAr ? { descriptionAr: tool.descriptionAr } : {}),
    method,
    path: tool.path || "/",
    riskLevel: risk,
    parameters: schemaToVisualParameters(tool.parametersSchemaJson),
  };
}

export function serializeVisualTools(drafts: VisualToolDraft[]): SerializedMarketplaceTool[] {
  return drafts
    .filter((d) => d.name.trim().length > 0)
    .map((d) => ({
      ...(d.id ? { id: d.id } : {}),
      ...(d.actionKey?.trim() ? { actionKey: d.actionKey.trim() } : {}),
      name: d.name.trim(),
      ...(d.labelAr?.trim() ? { labelAr: d.labelAr.trim() } : {}),
      description: d.description.trim() || d.name.trim(),
      ...(d.descriptionAr?.trim() ? { descriptionAr: d.descriptionAr.trim() } : {}),
      method: d.method,
      path: d.path.trim().startsWith("/") ? d.path.trim() : `/${d.path.trim()}`,
      riskLevel: d.riskLevel,
      parametersSchemaJson: visualParametersToSchema(d.parameters),
    }));
}

export function extractPathParams(pathTemplate: string): string[] {
  const names = new Set<string>();
  const braceMatches = pathTemplate.matchAll(/\{([a-zA-Z0-9_]+)\}/g);
  for (const m of braceMatches) {
    if (m[1]) names.add(m[1]);
  }
  const colonMatches = pathTemplate.matchAll(/(?:^|\/):([a-zA-Z0-9_]+)/g);
  for (const m of colonMatches) {
    if (m[1]) names.add(m[1]);
  }
  return Array.from(names);
}

interface MarketplaceToolBuilderProps {
  ar: boolean;
  tools: VisualToolDraft[];
  onChange: (next: VisualToolDraft[]) => void;
  onInvalidJsonError: (msg: string) => void;
}

export function MarketplaceToolBuilder({
  ar,
  tools,
  onChange,
  onInvalidJsonError,
}: MarketplaceToolBuilderProps) {
  const [mode, setMode] = useState<"visual" | "json">("visual");
  const [expandedIdx, setExpandedIdx] = useState<number | null>(0);
  const [rawJsonDraft, setRawJsonDraft] = useState<string>(() =>
    JSON.stringify(serializeVisualTools(tools), null, 2),
  );

  const serializedPreview = useMemo(() => serializeVisualTools(tools), [tools]);

  const switchToJson = () => {
    setRawJsonDraft(JSON.stringify(serializedPreview, null, 2));
    setMode("json");
  };

  const switchToVisual = () => {
    try {
      const parsed = JSON.parse(rawJsonDraft) as unknown;
      if (!Array.isArray(parsed)) {
        onInvalidJsonError(ar ? "يجب أن يكون JSON مصفوفة أدوات" : "Tools JSON must be an array");
        return;
      }
      const next = parsed
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) =>
          toVisualToolDraft({
            name: typeof item.name === "string" ? item.name : "unnamed_tool",
            actionKey: typeof item.actionKey === "string" ? item.actionKey : null,
            labelAr: typeof item.labelAr === "string" ? item.labelAr : null,
            description: typeof item.description === "string" ? item.description : "",
            descriptionAr: typeof item.descriptionAr === "string" ? item.descriptionAr : null,
            method: typeof item.method === "string" ? item.method : "GET",
            path: typeof item.path === "string" ? item.path : "/",
            riskLevel: typeof item.riskLevel === "string" ? item.riskLevel : "read",
            parametersSchemaJson:
              item.parametersSchemaJson && typeof item.parametersSchemaJson === "object"
                ? (item.parametersSchemaJson as Record<string, unknown>)
                : {},
          }),
        );
      onChange(next);
      setMode("visual");
    } catch {
      onInvalidJsonError(ar ? "صيغة JSON غير صالحة" : "Invalid JSON syntax");
    }
  };

  const updateTool = (idx: number, patch: Partial<VisualToolDraft>) => {
    onChange(tools.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const addTool = () => {
    const nextIdx = tools.length;
    onChange([
      ...tools,
      {
        name: `tool_${nextIdx + 1}`,
        labelAr: "",
        description: "",
        descriptionAr: "",
        method: "GET",
        path: "/v1/resource",
        riskLevel: "read",
        parameters: [],
      },
    ]);
    setExpandedIdx(nextIdx);
  };

  const duplicateTool = (idx: number) => {
    const source = tools[idx];
    if (!source) return;
    const copy: VisualToolDraft = {
      ...source,
      name: `${source.name}_copy`,
      parameters: source.parameters.map((p) => ({ ...p })),
    };
    delete copy.id;
    delete copy.actionKey;
    const next = [...tools];
    next.splice(idx + 1, 0, copy);
    onChange(next);
    setExpandedIdx(idx + 1);
  };

  const moveTool = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= tools.length) return;
    const next = [...tools];
    const [moved] = next.splice(idx, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    onChange(next);
    setExpandedIdx(target);
  };

  const removeTool = (idx: number) => {
    onChange(tools.filter((_, i) => i !== idx));
    if (expandedIdx === idx) setExpandedIdx(null);
  };

  const syncPathParams = (idx: number) => {
    const tool = tools[idx];
    if (!tool) return;
    const pathVars = extractPathParams(tool.path);
    const existingKeys = new Set(tool.parameters.map((p) => p.key.trim()));
    const additions: VisualToolParameter[] = pathVars
      .filter((k) => !existingKeys.has(k))
      .map((k) => ({
        key: k,
        type: "string",
        required: true,
        description: `Path parameter {${k}}`,
      }));
    if (additions.length > 0) {
      updateTool(idx, { parameters: [...tool.parameters, ...additions] });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {ar ? "منشئ أدوات التطبيق (MCP Tools)" : "Visual Tool Builder"}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            · {tools.length} {ar ? "أداة" : "tools"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => (mode === "json" ? switchToVisual() : undefined)}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === "visual"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Layers className="h-3 w-3" />
              <span>{ar ? "المحرر المرئي" : "Visual"}</span>
            </button>
            <button
              type="button"
              onClick={() => (mode === "visual" ? switchToJson() : undefined)}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === "json"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Code2 className="h-3 w-3" />
              <span>JSON</span>
            </button>
          </div>

          {mode === "visual" && (
            <button
              type="button"
              onClick={addTool}
              className="inline-flex h-7.5 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 text-primary" />
              <span>{ar ? "إضافة أداة" : "Add Tool"}</span>
            </button>
          )}
        </div>
      </div>

      {mode === "json" ? (
        <div className="space-y-2">
          <textarea
            rows={12}
            dir="ltr"
            value={rawJsonDraft}
            onChange={(e) => {
              setRawJsonDraft(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value) as unknown;
                if (Array.isArray(parsed)) {
                  onChange(
                    parsed
                      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
                      .map((item) =>
                        toVisualToolDraft({
                          name: typeof item.name === "string" ? item.name : "tool",
                          actionKey: typeof item.actionKey === "string" ? item.actionKey : null,
                          labelAr: typeof item.labelAr === "string" ? item.labelAr : null,
                          description: typeof item.description === "string" ? item.description : "",
                          descriptionAr: typeof item.descriptionAr === "string" ? item.descriptionAr : null,
                          method: typeof item.method === "string" ? item.method : "GET",
                          path: typeof item.path === "string" ? item.path : "/",
                          riskLevel: typeof item.riskLevel === "string" ? item.riskLevel : "read",
                          parametersSchemaJson:
                            item.parametersSchemaJson && typeof item.parametersSchemaJson === "object"
                              ? (item.parametersSchemaJson as Record<string, unknown>)
                              : {},
                        }),
                      ),
                  );
                }
              } catch {
                // Allow intermediate typing while editing JSON
              }
            }}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs text-foreground"
          />
          <p className="text-[11px] text-muted-foreground">
            {ar
              ? "يتم تحديث المحرر المرئي تلقائياً عند صحة JSON."
              : "Changes sync back to the visual builder automatically when valid JSON is entered."}
          </p>
        </div>
      ) : tools.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 p-6 text-center">
          <p className="text-xs font-medium text-foreground">
            {ar ? "لا توجد أدوات مضافة بعد" : "No tools defined yet"}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {ar
              ? "أضف أداة يدوياً أو استورد نقاط النهاية من OpenAPI."
              : "Add your first endpoint visually or import operations from OpenAPI."}
          </p>
          <button
            type="button"
            onClick={addTool}
            className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{ar ? "إضافة أول أداة" : "Add First Tool"}</span>
          </button>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
          {tools.map((tool, idx) => {
            const expanded = expandedIdx === idx;
            const detectedPathVars = extractPathParams(tool.path);
            const missingPathVars = detectedPathVars.filter(
              (v) => !tool.parameters.some((p) => p.key.trim() === v),
            );

            return (
              <div key={`${tool.id ?? "draft"}-${idx}`} className="bg-background">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedIdx(expanded ? null : idx)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-start"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground rtl:rotate-180" />
                    )}
                    <span className="font-mono text-[11px] font-semibold text-primary shrink-0">
                      {tool.method}
                    </span>
                    <span className="truncate text-xs font-medium text-foreground">
                      {tool.name || (ar ? "أداة بدون اسم" : "Unnamed tool")}
                    </span>
                    <span className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline" dir="ltr">
                      {tool.path}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-muted-foreground">
                    <span className="tabular-nums">
                      {tool.riskLevel} · {tool.parameters.length} {ar ? "معامل" : "params"}
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveTool(idx, -1)}
                      title={ar ? "تحريك لأعلى" : "Move up"}
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === tools.length - 1}
                      onClick={() => moveTool(idx, 1)}
                      title={ar ? "تحريك لأسفل" : "Move down"}
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateTool(idx)}
                      title={ar ? "نسخ الأداة" : "Duplicate tool"}
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTool(idx)}
                      title={ar ? "حذف الأداة" : "Delete tool"}
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded border border-border text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="space-y-3 border-t border-border/70 bg-muted/20 p-3.5">
                    <div className="grid gap-3 sm:grid-cols-4">
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "اسم الأداة (EN)" : "Tool Name"}
                        </label>
                        <input
                          type="text"
                          value={tool.name}
                          onChange={(e) => updateTool(idx, { name: e.target.value })}
                          placeholder="list_issues"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "التسمية العربية" : "Arabic Label"}
                        </label>
                        <input
                          type="text"
                          value={tool.labelAr ?? ""}
                          onChange={(e) => updateTool(idx, { labelAr: e.target.value })}
                          placeholder="عرض التذاكر"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "الطريقة HTTP" : "HTTP Method"}
                        </label>
                        <select
                          value={tool.method}
                          onChange={(e) =>
                            updateTool(idx, { method: e.target.value as VisualToolDraft["method"] })
                          }
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground"
                        >
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                          <option value="PUT">PUT</option>
                          <option value="PATCH">PATCH</option>
                          <option value="DELETE">DELETE</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "مستوى الخطورة" : "Risk Level"}
                        </label>
                        <select
                          value={tool.riskLevel}
                          onChange={(e) =>
                            updateTool(idx, { riskLevel: e.target.value as VisualToolDraft["riskLevel"] })
                          }
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="read">{ar ? "قراءة (read)" : "read"}</option>
                          <option value="write">{ar ? "كتابة (write)" : "write"}</option>
                          <option value="destructive">{ar ? "حذف/خطر (destructive)" : "destructive"}</option>
                          <option value="privileged">{ar ? "امتياز عالٍ (privileged)" : "privileged"}</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="sm:col-span-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-[11px] font-medium text-foreground">
                            {ar ? "قالب المسار (Path Template)" : "Endpoint Path Template"}
                          </label>
                          {missingPathVars.length > 0 && (
                            <button
                              type="button"
                              onClick={() => syncPathParams(idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                            >
                              <Wand2 className="h-3 w-3" />
                              <span>
                                {ar
                                  ? `إضافة معاملات المسار (${missingPathVars.join(", ")})`
                                  : `Add path params (${missingPathVars.join(", ")})`}
                              </span>
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          dir="ltr"
                          value={tool.path}
                          onChange={(e) => updateTool(idx, { path: e.target.value })}
                          placeholder="/repos/{owner}/{repo}/issues"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "معرف الإجراء (اختياري)" : "Action Key (optional)"}
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={tool.actionKey ?? ""}
                          onChange={(e) => updateTool(idx, { actionKey: e.target.value })}
                          placeholder="github.issues.list"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "الوصف (EN)" : "Description (EN)"}
                        </label>
                        <input
                          type="text"
                          value={tool.description}
                          onChange={(e) => updateTool(idx, { description: e.target.value })}
                          placeholder="List issues for a repository"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {ar ? "الوصف (AR)" : "Description (AR)"}
                        </label>
                        <input
                          type="text"
                          value={tool.descriptionAr ?? ""}
                          onChange={(e) => updateTool(idx, { descriptionAr: e.target.value })}
                          placeholder="عرض التذاكر في المستودع"
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-border/60 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {ar ? "معاملات الإدخال (Parameters)" : "Input Parameters"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateTool(idx, {
                              parameters: [
                                ...tool.parameters,
                                { key: "", type: "string", required: false, description: "" },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
                        >
                          <Plus className="h-3 w-3" />
                          <span>{ar ? "إضافة معامل" : "Add Param"}</span>
                        </button>
                      </div>

                      {tool.parameters.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                          {ar ? "لا توجد معاملات — ستعمل الأداة بدون مدخلات إضافية." : "No parameters defined for this tool."}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {tool.parameters.map((param, pIdx) => (
                            <div
                              key={pIdx}
                              className="grid gap-2 sm:grid-cols-12 sm:items-center"
                            >
                              <input
                                type="text"
                                dir="ltr"
                                value={param.key}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx ? { ...p, key: e.target.value } : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                placeholder="owner"
                                className="h-7.5 rounded border border-input bg-background px-2 font-mono text-xs sm:col-span-3"
                              />
                              <select
                                value={param.type}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx
                                      ? { ...p, type: e.target.value as VisualToolParameter["type"] }
                                      : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                className="h-7.5 rounded border border-input bg-background px-2 text-xs sm:col-span-2"
                              >
                                <option value="string">string</option>
                                <option value="number">number</option>
                                <option value="boolean">boolean</option>
                                <option value="json">json</option>
                              </select>
                              <input
                                type="text"
                                value={param.description}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx ? { ...p, description: e.target.value } : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                placeholder={ar ? "وصف المعامل أو المثال" : "Description / example"}
                                className="h-7.5 rounded border border-input bg-background px-2 text-xs sm:col-span-5"
                              />
                              <div className="flex items-center justify-between gap-2 sm:col-span-2">
                                <label className="inline-flex items-center gap-1 text-[11px] text-foreground cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={param.required}
                                    onChange={(e) => {
                                      const nextParams = tool.parameters.map((p, i) =>
                                        i === pIdx ? { ...p, required: e.target.checked } : p,
                                      );
                                      updateTool(idx, { parameters: nextParams });
                                    }}
                                    className="h-3.5 w-3.5 rounded border-input accent-primary"
                                  />
                                  <span>{ar ? "إلزامي" : "Req"}</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTool(idx, {
                                      parameters: tool.parameters.filter((_, i) => i !== pIdx),
                                    })
                                  }
                                  className="inline-flex h-6.5 w-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-destructive"
                                  aria-label={ar ? "حذف المعامل" : "Remove param"}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
