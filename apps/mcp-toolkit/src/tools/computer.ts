import { callMyShellMcpTool } from "./operations.js";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

export const COMPUTER_OFF_IN_READONLY_TOOL_NAMES = new Set([
  "run_command",
  "start_process",
  "interact_with_process",
  "force_terminate",
  "write_file",
  "edit_block",
  "move_file",
  "create_directory",
  "download_file",
]);

export const COMPUTER_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "run_command",
    description: "Run a command on a paired computer and get its output. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["command"],
      properties: {
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "start_process",
    description: "Start a program that keeps running on a paired computer, such as a dev server, Python, Node, or ssh session. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["command"],
      properties: {
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
        timeoutMs: { type: "number", minimum: 100, maximum: 15000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "interact_with_process",
    description: "Type into a program started on a paired computer and see what it answers. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        pid: { type: "number", minimum: 1 },
        input: { type: "string", maxLength: 16384 },
        text: { type: "string", maxLength: 16384 },
        timeoutMs: { type: "number", minimum: 100, maximum: 15000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "read_process_output",
    description: "See what a running program started on a paired computer has printed since you last looked.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        pid: { type: "number", minimum: 1 },
        timeoutMs: { type: "number", minimum: 50, maximum: 10000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "list_sessions",
    description: "List the programs MyShell started on a paired computer and whether they are still running.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "force_terminate",
    description: "Stop a program MyShell started on a paired computer. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        pid: { type: "number", minimum: 1 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "list_processes",
    description: "Show the programs running on the paired computer, busiest first.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number", minimum: 1, maximum: 200 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "read_file",
    description: "Read a text file from a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        offset: { type: "number" },
        length: { type: "number", minimum: 1, maximum: 2000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "read_multiple_files",
    description: "Read up to 20 text files in one go on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["paths"],
      properties: {
        paths: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 512 },
          minItems: 1,
          maxItems: 20,
        },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "write_file",
    description: "Create, overwrite, or add to a file on a paired computer. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path", "content"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        content: { type: "string" },
        mode: { type: "string", enum: ["rewrite", "append"] },
        append: { type: "boolean" },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "edit_block",
    description: "Replace exact text inside a file on a paired computer. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        oldText: { type: "string", minLength: 1 },
        newText: { type: "string" },
        old_string: { type: "string", minLength: 1 },
        new_string: { type: "string" },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "move_file",
    description: "Move or rename a file or folder on a paired computer. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["destination"],
      properties: {
        source: { type: "string", minLength: 1, maxLength: 512 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        destination: { type: "string", minLength: 1, maxLength: 512 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "create_directory",
    description: "Create a folder on a paired computer. Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "list_directory",
    description: "List what is inside a folder on a paired computer, with optional recursive depth up to 10.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        depth: { type: "number", minimum: 1, maximum: 10 },
        limit: { type: "number", minimum: 1, maximum: 2000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "get_file_info",
    description: "Show a file's size, dates, and permissions on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "download_file",
    description: "Download a file from any HTTP or HTTPS URL and save it to the paired computer (up to 500 MB). Off in read-only mode.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: { type: "string", minLength: 8, maxLength: 2048 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        destination: { type: "string", minLength: 1, maxLength: 512 },
        maxBytes: { type: "number", minimum: 1, maximum: 524288000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "open_file",
    description: "Open a file or URL in the paired computer's default application.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        url: { type: "string", minLength: 8, maxLength: 2048 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "search_files",
    description: "Quick search by file name or by text inside files on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        pattern: { type: "string", minLength: 1, maxLength: 256 },
        query: { type: "string", minLength: 1, maxLength: 256 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "start_search",
    description: "Start a bigger search in the background with filters on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["pattern"],
      properties: {
        path: { type: "string", minLength: 1, maxLength: 512 },
        pattern: { type: "string", minLength: 1, maxLength: 256 },
        searchType: { type: "string", enum: ["files", "content", "both"] },
        filePattern: { type: "string", maxLength: 128 },
        ignoreCase: { type: "boolean" },
        literalSearch: { type: "boolean" },
        maxResults: { type: "number", minimum: 1, maximum: 5000 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "get_more_search_results",
    description: "Read the next page of results of a search on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["searchId"],
      properties: {
        searchId: { type: "string", minLength: 1, maxLength: 128 },
        offset: { type: "number", minimum: 0 },
        length: { type: "number", minimum: 1, maximum: 500 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "stop_search",
    description: "Stop a search that is still running on a paired computer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["searchId"],
      properties: {
        searchId: { type: "string", minLength: 1, maxLength: 128 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "list_devices",
    description: "List the computers paired to your account and whether they are online.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
];

const COMPUTER_TOOL_NAME_SET = new Set(COMPUTER_TOOL_DEFINITIONS.map((tool) => tool.name));

export async function executeComputerTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (!COMPUTER_TOOL_NAME_SET.has(name)) {
    return null;
  }
  return callMyShellMcpTool(name, args);
}
