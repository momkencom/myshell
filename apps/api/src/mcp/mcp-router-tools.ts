import type { McpToolAnnotations } from "./mcp-http.handler.js";

export interface RouterMetaToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

export const ROUTER_META_TOOL_NAMES = new Set([
  "myshell.router_search",
  "myshell.router_batch",
  "myshell.router_auth",
  "myshell.router_workbench",
]);

export const ROUTER_META_TOOLS: RouterMetaToolDefinition[] = [
  {
    name: "myshell.router_search",
    description:
      "Search across all eligible MyShell, device, and remote MCP tools in this gateway by keyword and load only matching tool schemas on demand.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 200 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Router Tool Search",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "myshell.router_batch",
    description:
      "Execute up to 25 independent tool calls in parallel inside one bounded batch with per-call firewall and scope enforcement.",
    inputSchema: {
      type: "object",
      properties: {
        calls: {
          type: "array",
          minItems: 1,
          maxItems: 25,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 160 },
              arguments: { type: "object" },
            },
            required: ["name"],
            additionalProperties: false,
          },
        },
      },
      required: ["calls"],
      additionalProperties: false,
    },
    annotations: {
      title: "Router Parallel Batch",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "myshell.router_auth",
    description:
      "Inspect connection readiness, health status, and scope/auth metadata for upstream MCP servers and connected service integrations (never exposes secret values).",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", maxLength: 120 },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Router Connection Auth Status",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "myshell.router_workbench",
    description:
      "Perform safe in-memory JSON transformations (filter, pick fields, count, groupBy, sort) on large tool outputs without touching disk or shell.",
    inputSchema: {
      type: "object",
      properties: {
        items: { type: "array", items: { type: "object" } },
        where: { type: "object" },
        pick: { type: "array", items: { type: "string" } },
        sortBy: { type: "string", maxLength: 80 },
        descending: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
        groupBy: { type: "string", maxLength: 80 },
      },
      required: ["items"],
      additionalProperties: false,
    },
    annotations: {
      title: "Router Data Workbench",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

export function runSafeWorkbenchTransform(args: Record<string, unknown>): Record<string, unknown> {
  const rawItems = Array.isArray(args["items"]) ? args["items"] : [];
  let rows = rawItems.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry),
  );

  const where =
    args["where"] && typeof args["where"] === "object" && !Array.isArray(args["where"])
      ? (args["where"] as Record<string, unknown>)
      : undefined;

  if (where) {
    const predicates = Object.entries(where);
    rows = rows.filter((row) =>
      predicates.every(([k, expected]) => {
        const actual = row[k];
        if (typeof expected === "string" && expected.startsWith("contains:")) {
          return (
            typeof actual === "string" &&
            actual.toLowerCase().includes(expected.slice(9).toLowerCase())
          );
        }
        return actual === expected;
      }),
    );
  }

  const groupBy = typeof args["groupBy"] === "string" ? args["groupBy"].trim() : "";
  if (groupBy) {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const key = String(row[groupBy] ?? "undefined");
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return { totalMatched: rows.length, groupBy, counts };
  }

  const sortBy = typeof args["sortBy"] === "string" ? args["sortBy"].trim() : "";
  if (sortBy) {
    const desc = Boolean(args["descending"]);
    rows = [...rows].sort((a, b) => {
      const av = String(a[sortBy] ?? "");
      const bv = String(b[sortBy] ?? "");
      return desc ? bv.localeCompare(av) : av.localeCompare(bv);
    });
  }

  const limit =
    typeof args["limit"] === "number" && Number.isFinite(args["limit"])
      ? Math.max(1, Math.min(500, Math.floor(args["limit"])))
      : 100;
  rows = rows.slice(0, limit);

  const pick = Array.isArray(args["pick"])
    ? args["pick"].filter((f): f is string => typeof f === "string" && f.length > 0)
    : undefined;
  if (pick && pick.length > 0) {
    rows = rows.map((row) => {
      const projected: Record<string, unknown> = {};
      for (const field of pick) {
        if (field in row) projected[field] = row[field];
      }
      return projected;
    });
  }

  return {
    totalMatched: rows.length,
    items: rows,
  };
}
