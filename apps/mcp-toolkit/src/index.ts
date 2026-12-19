import { DATA_TOOL_DEFINITIONS, executeDataTool } from "./tools/data.js";
import { executeNetworkTool, NETWORK_TOOL_DEFINITIONS } from "./tools/network.js";
import {
  executeSecurityTool,
  SECURITY_TOOL_DEFINITIONS,
  type ToolkitToolDefinition,
  type ToolkitToolResult,
} from "./tools/security.js";
import { executeTimeTool, TIME_TOOL_DEFINITIONS } from "./tools/time.js";

export type { ToolkitToolDefinition, ToolkitToolResult };

export const TOOLKIT_SERVER_NAME = "myshell-mcp-toolkit" as const;
export const TOOLKIT_SERVER_VERSION = "0.1.0" as const;

export const TOOLKIT_TOOL_DEFINITIONS: readonly ToolkitToolDefinition[] = [
  ...SECURITY_TOOL_DEFINITIONS,
  ...DATA_TOOL_DEFINITIONS,
  ...TIME_TOOL_DEFINITIONS,
  ...NETWORK_TOOL_DEFINITIONS,
];

export const TOOLKIT_TOOL_NAMES = new Set<string>(
  TOOLKIT_TOOL_DEFINITIONS.map((tool) => tool.name),
);

export const TOOLKIT_REQUIRED_SCOPES: Record<string, string[]> = Object.fromEntries(
  TOOLKIT_TOOL_DEFINITIONS.map((tool) => [
    tool.name,
    ["toolkit:read", "devices:read", "services:read", "security:read"],
  ]),
);

export const TOOLKIT_GATEWAY_META: Record<string, { toolGroup: string; risk: "read" }> =
  Object.fromEntries(
    TOOLKIT_TOOL_DEFINITIONS.map((tool) => [tool.name, { toolGroup: "toolkit", risk: "read" }]),
  );

export function isToolkitTool(name: string): boolean {
  return TOOLKIT_TOOL_NAMES.has(name);
}

export function listToolkitTools(): ToolkitToolDefinition[] {
  return [...TOOLKIT_TOOL_DEFINITIONS];
}

export async function executeToolkitTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  const sec = executeSecurityTool(name, args);
  if (sec !== null) return sec;

  const data = executeDataTool(name, args);
  if (data !== null) return data;

  const time = executeTimeTool(name, args);
  if (time !== null) return time;

  const net = await executeNetworkTool(name, args);
  if (net !== null) return net;

  return null;
}
