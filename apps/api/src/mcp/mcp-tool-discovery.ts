export interface NormalizedRemoteMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export type NormalizeRemoteMcpToolDefinitionsResult =
  | { ok: true; tools: NormalizedRemoteMcpTool[]; skippedCount: number }
  | { ok: false; error: string };

/**
 * Normalizes untrusted tools/list entries. A malformed individual tool must not
 * take down discovery for every other valid tool returned by the MCP server.
 */
export function normalizeRemoteMcpToolDefinitions(
  value: unknown,
  maxTools = 1000,
): NormalizeRemoteMcpToolDefinitionsResult {
  if (!Array.isArray(value)) return { ok: false, error: "mcp-tools-list-invalid" };
  if (value.length > maxTools) return { ok: false, error: "mcp-tool-count-limit-exceeded" };

  const tools: NormalizedRemoteMcpTool[] = [];
  const seen = new Set<string>();
  let skippedCount = 0;

  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      skippedCount += 1;
      continue;
    }
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const schema = item.inputSchema;
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(name) ||
      seen.has(name) ||
      !schema ||
      typeof schema !== "object" ||
      Array.isArray(schema)
    ) {
      skippedCount += 1;
      continue;
    }

    let inputSchema: Record<string, unknown> = {};
    try {
      const serialized = JSON.stringify(schema);
      if (serialized && serialized.length <= 16_384) {
        inputSchema = JSON.parse(serialized) as Record<string, unknown>;
      }
    } catch {
      skippedCount += 1;
      continue;
    }

    const tool: NormalizedRemoteMcpTool = {
      name,
      description: typeof item.description === "string" ? item.description.slice(0, 2_000) : "",
      inputSchema,
    };
    if (item.outputSchema && typeof item.outputSchema === "object" && !Array.isArray(item.outputSchema)) {
      try {
        const serialized = JSON.stringify(item.outputSchema);
        if (serialized && serialized.length <= 16_384) {
          tool.outputSchema = JSON.parse(serialized) as Record<string, unknown>;
        }
      } catch {
        // Optional output schemas are ignored when malformed.
      }
    }
    seen.add(name);
    tools.push(tool);
  }

  return { ok: true, tools, skippedCount };
}
