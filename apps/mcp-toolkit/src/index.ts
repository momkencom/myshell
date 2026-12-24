import { isMcpReadOnlyMode } from "@myshell/security";
import { CLI_TOOL_DEFINITIONS, executeCliTool } from "./tools/cli.js";
import {
  COMPUTER_OFF_IN_READONLY_TOOL_NAMES,
  COMPUTER_TOOL_DEFINITIONS,
  executeComputerTool,
} from "./tools/computer.js";
import { DATA_TOOL_DEFINITIONS, executeDataTool } from "./tools/data.js";
import { executeNetworkTool, NETWORK_TOOL_DEFINITIONS } from "./tools/network.js";
import { executeOperationsTool, OPERATIONS_TOOL_DEFINITIONS } from "./tools/operations.js";
import { executeSecurityTool, SECURITY_TOOL_DEFINITIONS, type ToolkitToolDefinition, type ToolkitToolResult } from "./tools/security.js";
import { executeSkillsTool, SKILLS_TOOL_DEFINITIONS } from "./tools/skills.js";
import { executeTimeTool, TIME_TOOL_DEFINITIONS } from "./tools/time.js";

export type { ToolkitToolDefinition, ToolkitToolResult };
export { CLI_TOOL_DEFINITIONS, COMPUTER_TOOL_DEFINITIONS, SKILLS_TOOL_DEFINITIONS };

export const TOOLKIT_SERVER_NAME = "myshell-mcp-toolkit" as const;
export const TOOLKIT_SERVER_VERSION = "0.2.0" as const;

export const TOOLKIT_TOOL_DEFINITIONS: readonly ToolkitToolDefinition[] = [
  ...SECURITY_TOOL_DEFINITIONS,
  ...DATA_TOOL_DEFINITIONS,
  ...TIME_TOOL_DEFINITIONS,
  ...NETWORK_TOOL_DEFINITIONS,
  ...OPERATIONS_TOOL_DEFINITIONS,
  ...CLI_TOOL_DEFINITIONS,
  ...SKILLS_TOOL_DEFINITIONS,
  ...COMPUTER_TOOL_DEFINITIONS,
];

const CLI_TOOL_NAME_SET = new Set<string>(CLI_TOOL_DEFINITIONS.map((tool) => tool.name));
const SKILLS_TOOL_NAME_SET = new Set<string>(SKILLS_TOOL_DEFINITIONS.map((tool) => tool.name));
const COMPUTER_TOOL_NAME_SET = new Set<string>(COMPUTER_TOOL_DEFINITIONS.map((tool) => tool.name));

export const STANDALONE_TOOLKIT_TOOL_DEFINITIONS: readonly ToolkitToolDefinition[] =
  TOOLKIT_TOOL_DEFINITIONS.filter(
    (tool) =>
      !tool.name.startsWith("backup_") &&
      !tool.name.startsWith("tunnel_") &&
      !CLI_TOOL_NAME_SET.has(tool.name) &&
      !SKILLS_TOOL_NAME_SET.has(tool.name) &&
      !COMPUTER_TOOL_NAME_SET.has(tool.name),
  );

export const TOOLKIT_TOOL_NAMES = new Set<string>(
  TOOLKIT_TOOL_DEFINITIONS.map((tool) => tool.name),
);

const TOOLKIT_OFF_IN_READONLY_NAMES = new Set<string>([
  ...COMPUTER_OFF_IN_READONLY_TOOL_NAMES,
  "command_exec",
  "command_exec_many",
  "cli_exec",
  "files_write",
  "files_edit",
  "files_delete",
  "session_open",
  "session_exec",
  "session_close",
  "job_start",
  "job_stop",
  "skills_install",
  "skills_uninstall",
]);

export function isToolkitToolEnabled(name: string): boolean {
  if (!TOOLKIT_TOOL_NAMES.has(name)) return false;
  if (!isMcpReadOnlyMode()) return true;
  return !TOOLKIT_OFF_IN_READONLY_NAMES.has(name);
}

export const TOOLKIT_REQUIRED_SCOPES: Record<string, string[]> = Object.fromEntries(
  TOOLKIT_TOOL_DEFINITIONS.map((tool) => {
    if (tool.name.startsWith("backup_")) {
      return [tool.name, ["backups:control", "backups:read"]];
    }
    if (tool.name.startsWith("tunnel_")) {
      return [tool.name, ["tunnels:control"]];
    }
    if (
      tool.name === "command_exec" ||
      tool.name === "command_exec_many" ||
      tool.name === "cli_exec" ||
      tool.name === "run_command"
    ) {
      return [tool.name, ["commands:exec"]];
    }
    if (tool.name === "device_list" || tool.name === "list_devices") {
      return [tool.name, ["devices:read"]];
    }
    if (tool.name === "device_metrics") {
      return [tool.name, ["metrics:read"]];
    }
    if (
      tool.name === "files_list" ||
      tool.name === "files_read" ||
      tool.name === "skills_list" ||
      tool.name === "skills_load" ||
      tool.name === "read_file" ||
      tool.name === "read_multiple_files" ||
      tool.name === "list_directory" ||
      tool.name === "get_file_info" ||
      tool.name === "open_file" ||
      tool.name === "search_files" ||
      tool.name === "start_search" ||
      tool.name === "get_more_search_results" ||
      tool.name === "stop_search"
    ) {
      return [tool.name, ["files:read"]];
    }
    if (
      tool.name === "files_write" ||
      tool.name === "files_edit" ||
      tool.name === "files_delete" ||
      tool.name === "skills_install" ||
      tool.name === "skills_uninstall" ||
      tool.name === "write_file" ||
      tool.name === "edit_block" ||
      tool.name === "move_file" ||
      tool.name === "create_directory" ||
      tool.name === "download_file"
    ) {
      return [tool.name, ["files:write"]];
    }
    if (
      tool.name.startsWith("session_") ||
      tool.name === "start_process" ||
      tool.name === "interact_with_process" ||
      tool.name === "read_process_output" ||
      tool.name === "list_sessions" ||
      tool.name === "force_terminate"
    ) {
      return [tool.name, ["sessions:control"]];
    }
    if (tool.name === "job_start" || tool.name === "job_stop") {
      return [tool.name, ["jobs:control"]];
    }
    if (tool.name === "job_list") {
      return [tool.name, ["jobs:read"]];
    }
    if (tool.name === "updates_list" || tool.name === "logs_search" || tool.name === "list_processes") {
      return [tool.name, ["monitoring:read"]];
    }
    return [tool.name, ["toolkit:read"]];
  }),
);

export const TOOLKIT_GATEWAY_META: Record<string, { toolGroup: string; risk: "read" | "write" | "destructive" }> =
  Object.fromEntries(
    TOOLKIT_TOOL_DEFINITIONS.map((tool) => {
      if (tool.name.startsWith("backup_")) {
        return [tool.name, { toolGroup: "backups", risk: "write" }];
      }
      if (tool.name.startsWith("tunnel_")) {
        return [tool.name, { toolGroup: "tunnels", risk: "write" }];
      }
      if (
        tool.name === "command_exec" ||
        tool.name === "cli_exec" ||
        tool.name === "run_command" ||
        tool.name === "start_process" ||
        tool.name === "interact_with_process"
      ) {
        return [tool.name, { toolGroup: "terminal", risk: "write" }];
      }
      if (tool.name === "command_exec_many" || tool.name === "force_terminate") {
        return [tool.name, { toolGroup: "terminal", risk: "destructive" }];
      }
      if (tool.name === "read_process_output" || tool.name === "list_sessions") {
        return [tool.name, { toolGroup: "terminal", risk: "read" }];
      }
      if (tool.name === "device_list" || tool.name === "list_devices") {
        return [tool.name, { toolGroup: "devices", risk: "read" }];
      }
      if (
        tool.name === "device_metrics" ||
        tool.name === "updates_list" ||
        tool.name === "logs_search" ||
        tool.name === "list_processes"
      ) {
        return [tool.name, { toolGroup: "monitoring", risk: "read" }];
      }
      if (
        tool.name === "files_list" ||
        tool.name === "files_read" ||
        tool.name === "skills_list" ||
        tool.name === "skills_load" ||
        tool.name === "read_file" ||
        tool.name === "read_multiple_files" ||
        tool.name === "list_directory" ||
        tool.name === "get_file_info" ||
        tool.name === "open_file" ||
        tool.name === "search_files" ||
        tool.name === "start_search" ||
        tool.name === "get_more_search_results" ||
        tool.name === "stop_search"
      ) {
        return [tool.name, { toolGroup: "files", risk: "read" }];
      }
      if (
        tool.name === "files_write" ||
        tool.name === "files_edit" ||
        tool.name === "skills_install" ||
        tool.name === "write_file" ||
        tool.name === "edit_block" ||
        tool.name === "move_file" ||
        tool.name === "create_directory" ||
        tool.name === "download_file"
      ) {
        return [tool.name, { toolGroup: "files", risk: "write" }];
      }
      if (tool.name === "files_delete" || tool.name === "skills_uninstall") {
        return [tool.name, { toolGroup: "files", risk: "destructive" }];
      }
      if (tool.name.startsWith("session_")) {
        return [tool.name, { toolGroup: "sessions", risk: "write" }];
      }
      if (tool.name === "job_start" || tool.name === "job_stop") {
        return [tool.name, { toolGroup: "jobs", risk: "write" }];
      }
      if (tool.name === "job_list") {
        return [tool.name, { toolGroup: "jobs", risk: "read" }];
      }
      return [tool.name, { toolGroup: "toolkit", risk: "read" }];
    }),
  );

export function isToolkitTool(name: string): boolean {
  return TOOLKIT_TOOL_NAMES.has(name);
}

export function listToolkitTools(): ToolkitToolDefinition[] {
  return TOOLKIT_TOOL_DEFINITIONS.filter((tool) => isToolkitToolEnabled(tool.name));
}

export async function executeToolkitTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (TOOLKIT_TOOL_NAMES.has(name) && !isToolkitToolEnabled(name)) {
    return {
      ok: false,
      isError: true,
      text: `Tool '${name}' is switched off in --readonly mode.`,
    };
  }

  const sec = executeSecurityTool(name, args);
  if (sec !== null) return sec;

  const data = executeDataTool(name, args);
  if (data !== null) return data;

  const time = executeTimeTool(name, args);
  if (time !== null) return time;

  const net = await executeNetworkTool(name, args);
  if (net !== null) return net;

  const ops = await executeOperationsTool(name, args);
  if (ops !== null) return ops;

  const cli = await executeCliTool(name, args);
  if (cli !== null) return cli;

  const skill = await executeSkillsTool(name, args);
  if (skill !== null) return skill;

  const computer = await executeComputerTool(name, args);
  if (computer !== null) return computer;

  return null;
}
