"use client";

import * as React from "react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface PrivateToolParameter {
  key: string;
  type: "string" | "number" | "boolean" | "json";
  required: boolean;
  description: string;
}

export interface PrivateToolDraft {
  id?: string;
  name: string;
  labelAr?: string;
  description: string;
  descriptionAr?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  riskLevel: "read" | "write" | "destructive" | "privileged";
  parameters: PrivateToolParameter[];
}

export interface SerializedPrivateTool {
  name: string;
  labelAr?: string;
  description: string;
  descriptionAr?: string;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson: Record<string, unknown>;
}

function normalizeParamType(raw: unknown): PrivateToolParameter["type"] {
  if (raw === "number" || raw === "integer") return "number";
  if (raw === "boolean") return "boolean";
  if (raw === "object" || raw === "array") return "json";
  return "string";
}

export function schemaToPrivateParameters(
  schema: Record<string, unknown> | undefined | null,
): PrivateToolParameter[] {
  if (!schema || typeof schema !== "object") return [];
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return [];
  const requiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );

  return Object.entries(props as Record<string, unknown>).map(([key, def]) => {
    const record =
      def && typeof def === "object" && !Array.isArray(def) ? (def as Record<string, unknown>) : {};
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

export function privateParametersToSchema(
  parameters: PrivateToolParameter[],
): Record<string, unknown> {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];

  for (const param of parameters) {
    const key = param.key.trim();
    if (!key) continue;
    const schemaType =
      param.type === "json"
        ? "object"
        : param.type === "number"
          ? "number"
          : param.type === "boolean"
            ? "boolean"
            : "string";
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

export function toPrivateToolDraft(tool: {
  id?: string;
  name: string;
  labelAr?: string | null;
  description?: string | null;
  descriptionAr?: string | null;
  method: string;
  path: string;
  riskLevel: string;
  parametersSchemaJson?: Record<string, unknown> | null;
}): PrivateToolDraft {
  const methodUpper = (tool.method || "GET").toUpperCase();
  const method = (["GET", "POST", "PUT", "PATCH", "DELETE"].includes(methodUpper)
    ? methodUpper
    : "POST") as PrivateToolDraft["method"];
  const risk = (["read", "write", "destructive", "privileged"].includes(tool.riskLevel)
    ? tool.riskLevel
    : "read") as PrivateToolDraft["riskLevel"];

  return {
    ...(tool.id ? { id: tool.id } : {}),
    name: tool.name || "",
    ...(tool.labelAr ? { labelAr: tool.labelAr } : {}),
    description: tool.description || "",
    ...(tool.descriptionAr ? { descriptionAr: tool.descriptionAr } : {}),
    method,
    path: tool.path || "/",
    riskLevel: risk,
    parameters: schemaToPrivateParameters(tool.parametersSchemaJson),
  };
}

export function serializePrivateTools(drafts: PrivateToolDraft[]): SerializedPrivateTool[] {
  return drafts
    .filter((d) => d.name.trim().length > 0)
    .map((d) => ({
      name: d.name.trim(),
      ...(d.labelAr?.trim() ? { labelAr: d.labelAr.trim() } : {}),
      description: d.description.trim() || d.name.trim(),
      ...(d.descriptionAr?.trim() ? { descriptionAr: d.descriptionAr.trim() } : {}),
      method: d.method,
      path: d.path.trim().startsWith("/") ? d.path.trim() : `/${d.path.trim()}`,
      riskLevel: d.riskLevel,
      parametersSchemaJson: privateParametersToSchema(d.parameters),
    }));
}

export function extractPrivatePathParams(pathTemplate: string): string[] {
  const names = new Set<string>();
  for (const m of pathTemplate.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    if (m[1]) names.add(m[1]);
  }
  for (const m of pathTemplate.matchAll(/(?:^|\/):([a-zA-Z0-9_]+)/g)) {
    if (m[1]) names.add(m[1]);
  }
  return Array.from(names);
}

interface PrivateToolBuilderProps {
  isAr: boolean;
  tools: PrivateToolDraft[];
  onChange: (next: PrivateToolDraft[]) => void;
  onInvalidJson: (message: string) => void;
}

export function PrivateToolBuilder({
  isAr,
  tools,
  onChange,
  onInvalidJson,
}: PrivateToolBuilderProps) {
  const [mode, setMode] = React.useState<"visual" | "json">("visual");
  const [expandedIdx, setExpandedIdx] = React.useState<number | null>(0);
  const [rawJsonDraft, setRawJsonDraft] = React.useState<string>(() =>
    JSON.stringify(serializePrivateTools(tools), null, 2),
  );

  const serializedPreview = React.useMemo(() => serializePrivateTools(tools), [tools]);

  const switchToJson = () => {
    setRawJsonDraft(JSON.stringify(serializedPreview, null, 2));
    setMode("json");
  };

  const switchToVisual = () => {
    try {
      const parsed = JSON.parse(rawJsonDraft) as unknown;
      if (!Array.isArray(parsed)) {
        onInvalidJson(isAr ? "يجب أن يكون JSON مصفوفة أدوات." : "Tools JSON must be an array.");
        return;
      }
      const next = parsed
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) =>
          toPrivateToolDraft({
            name: typeof item.name === "string" ? item.name : "tool",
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
      onInvalidJson(isAr ? "صيغة JSON غير صالحة." : "Invalid JSON syntax.");
    }
  };

  const updateTool = (idx: number, patch: Partial<PrivateToolDraft>) => {
    onChange(tools.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const addTool = () => {
    const nextIdx = tools.length;
    onChange([
      ...tools,
      {
        name: `action_${nextIdx + 1}`,
        description: "",
        method: "GET",
        path: "/v1/items",
        riskLevel: "read",
        parameters: [],
      },
    ]);
    setExpandedIdx(nextIdx);
  };

  const duplicateTool = (idx: number) => {
    const source = tools[idx];
    if (!source) return;
    const copy: PrivateToolDraft = {
      ...source,
      name: `${source.name}_copy`,
      parameters: source.parameters.map((p) => ({ ...p })),
    };
    delete copy.id;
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
    const pathVars = extractPrivatePathParams(tool.path);
    const existingKeys = new Set(tool.parameters.map((p) => p.key.trim()));
    const additions: PrivateToolParameter[] = pathVars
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
    <div className="space-y-3 rounded-lg border bg-muted/15 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {isAr ? "منشئ أدوات التطبيق (Visual Tool Builder)" : "Visual Tool Builder"}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            · {tools.length} {isAr ? "أداة" : "tools"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => (mode === "json" ? switchToVisual() : undefined)}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === "visual"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Layers className="size-3" aria-hidden="true" />
              <span>{isAr ? "مرئي" : "Visual"}</span>
            </button>
            <button
              type="button"
              onClick={() => (mode === "visual" ? switchToJson() : undefined)}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === "json"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Code2 className="size-3" aria-hidden="true" />
              <span>JSON</span>
            </button>
          </div>

          {mode === "visual" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={addTool}
              className="h-8 gap-1 text-xs whitespace-nowrap shrink-0"
            >
              <Plus className="size-3.5 text-primary" aria-hidden="true" />
              <span>{isAr ? "إضافة أداة" : "Add Tool"}</span>
            </Button>
          )}
        </div>
      </div>

      {mode === "json" ? (
        <div className="space-y-1.5">
          <textarea
            rows={10}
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
                        toPrivateToolDraft({
                          name: typeof item.name === "string" ? item.name : "tool",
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
                // Allow intermediate typing
              }
            }}
            className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground"
          />
          <p className="text-[11px] text-muted-foreground">
            {isAr
              ? "يُحدَّث العرض المرئي تلقائياً عندما تكون صيغة JSON صحيحة."
              : "Syncs automatically with the visual builder when valid JSON is entered."}
          </p>
        </div>
      ) : tools.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-background p-5 text-center space-y-2">
          <p className="text-xs font-medium text-foreground">
            {isAr ? "لا توجد أدوات معرفة بعد" : "No tools defined yet"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {isAr
              ? "أضف نقاط نهاية API يدوياً أو استوردها من OpenAPI لتظهر في قائمة الأدوات وبوابة MCP."
              : "Define REST endpoints visually or import from OpenAPI so you and MCP agents can execute them."}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={addTool} className="h-8 gap-1 text-xs">
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{isAr ? "إضافة أول أداة" : "Add First Tool"}</span>
          </Button>
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-background overflow-hidden">
          {tools.map((tool, idx) => {
            const expanded = expandedIdx === idx;
            const missingPathVars = extractPrivatePathParams(tool.path).filter(
              (v) => !tool.parameters.some((p) => p.key.trim() === v),
            );
            return (
              <div key={`${tool.id ?? "draft"}-${idx}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedIdx(expanded ? null : idx)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-start"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
                        aria-hidden="true"
                      />
                    )}
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-primary">
                      {tool.method}
                    </span>
                    <span className="truncate text-xs font-medium text-foreground">
                      {tool.name || (isAr ? "أداة بدون اسم" : "Unnamed tool")}
                    </span>
                    <span
                      dir="ltr"
                      className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline"
                    >
                      {tool.path}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="tabular-nums me-1">
                      {tool.riskLevel} · {tool.parameters.length}
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveTool(idx, -1)}
                      aria-label={isAr ? "نقل لأعلى" : "Move up"}
                      className="inline-flex size-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      <ArrowUp className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === tools.length - 1}
                      onClick={() => moveTool(idx, 1)}
                      aria-label={isAr ? "نقل لأسفل" : "Move down"}
                      className="inline-flex size-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      <ArrowDown className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateTool(idx)}
                      aria-label={isAr ? "نسخ" : "Duplicate"}
                      className="inline-flex size-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-foreground"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTool(idx)}
                      aria-label={isAr ? "حذف الأداة" : "Delete tool"}
                      className="inline-flex size-6.5 items-center justify-center rounded border border-border text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div className="space-y-3 border-t bg-muted/20 p-3">
                    <div className="grid gap-3 sm:grid-cols-4">
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {isAr ? "اسم الأداة" : "Tool Name"}
                        </label>
                        <Input
                          value={tool.name}
                          onChange={(e) => updateTool(idx, { name: e.target.value })}
                          placeholder="list_orders"
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {isAr ? "الطريقة HTTP" : "Method"}
                        </label>
                        <select
                          value={tool.method}
                          onChange={(e) =>
                            updateTool(idx, { method: e.target.value as PrivateToolDraft["method"] })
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
                          {isAr ? "الخطورة" : "Risk"}
                        </label>
                        <select
                          value={tool.riskLevel}
                          onChange={(e) =>
                            updateTool(idx, {
                              riskLevel: e.target.value as PrivateToolDraft["riskLevel"],
                            })
                          }
                          className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="read">read</option>
                          <option value="write">write</option>
                          <option value="destructive">destructive</option>
                          <option value="privileged">privileged</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {isAr ? "تسمية عربية (اختياري)" : "Arabic Label (opt.)"}
                        </label>
                        <Input
                          value={tool.labelAr ?? ""}
                          onChange={(e) => updateTool(idx, { labelAr: e.target.value })}
                          placeholder="عرض الطلبات"
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-[11px] font-medium text-foreground">
                            {isAr ? "المسار (Path Template)" : "Endpoint Path"}
                          </label>
                          {missingPathVars.length > 0 && (
                            <button
                              type="button"
                              onClick={() => syncPathParams(idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                            >
                              <Wand2 className="size-3" aria-hidden="true" />
                              <span>
                                {isAr
                                  ? `إضافة (${missingPathVars.join(", ")})`
                                  : `Add params (${missingPathVars.join(", ")})`}
                              </span>
                            </button>
                          )}
                        </div>
                        <Input
                          dir="ltr"
                          value={tool.path}
                          onChange={(e) => updateTool(idx, { path: e.target.value })}
                          placeholder="/v1/projects/{projectId}/items"
                          className="mt-1 h-8 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-foreground">
                          {isAr ? "وصف الأداة" : "Description"}
                        </label>
                        <Input
                          value={tool.description}
                          onChange={(e) => updateTool(idx, { description: e.target.value })}
                          placeholder={isAr ? "ما الذي تفعله هذه الأداة..." : "Describe what this tool does"}
                          className="mt-1 h-8 text-xs"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 border-t pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {isAr ? "المعاملات (Parameters)" : "Input Parameters"}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateTool(idx, {
                              parameters: [
                                ...tool.parameters,
                                { key: "", type: "string", required: false, description: "" },
                              ],
                            })
                          }
                          className="h-7 gap-1 px-2 text-[11px]"
                        >
                          <Plus className="size-3" aria-hidden="true" />
                          <span>{isAr ? "إضافة معامل" : "Add Param"}</span>
                        </Button>
                      </div>

                      {tool.parameters.length > 0 && (
                        <div className="space-y-2">
                          {tool.parameters.map((param, pIdx) => (
                            <div key={pIdx} className="grid gap-2 sm:grid-cols-12 sm:items-center">
                              <Input
                                dir="ltr"
                                value={param.key}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx ? { ...p, key: e.target.value } : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                placeholder="projectId"
                                className="h-7.5 font-mono text-xs sm:col-span-3"
                              />
                              <select
                                value={param.type}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx
                                      ? { ...p, type: e.target.value as PrivateToolParameter["type"] }
                                      : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                className="h-7.5 rounded-md border border-input bg-background px-2 text-xs sm:col-span-2"
                              >
                                <option value="string">string</option>
                                <option value="number">number</option>
                                <option value="boolean">boolean</option>
                                <option value="json">json</option>
                              </select>
                              <Input
                                value={param.description}
                                onChange={(e) => {
                                  const nextParams = tool.parameters.map((p, i) =>
                                    i === pIdx ? { ...p, description: e.target.value } : p,
                                  );
                                  updateTool(idx, { parameters: nextParams });
                                }}
                                placeholder={isAr ? "الوصف" : "Description"}
                                className="h-7.5 text-xs sm:col-span-5"
                              />
                              <div className="flex items-center justify-between gap-2 sm:col-span-2">
                                <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={param.required}
                                    onChange={(e) => {
                                      const nextParams = tool.parameters.map((p, i) =>
                                        i === pIdx ? { ...p, required: e.target.checked } : p,
                                      );
                                      updateTool(idx, { parameters: nextParams });
                                    }}
                                    className="size-3.5 accent-primary"
                                  />
                                  <span>{isAr ? "مطلوب" : "Req"}</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTool(idx, {
                                      parameters: tool.parameters.filter((_, i) => i !== pIdx),
                                    })
                                  }
                                  aria-label={isAr ? "إزالة" : "Remove"}
                                  className="inline-flex size-6.5 items-center justify-center rounded border border-border text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="size-3" aria-hidden="true" />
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
