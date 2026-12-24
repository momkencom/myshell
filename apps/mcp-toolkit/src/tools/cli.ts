import { callMyShellMcpTool } from "./operations.js";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

const MAX_MULTI_DEVICES = 10;

export const CLI_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "command_exec",
    description:
      "Execute a CLI command on an enrolled MyShell device over its live WebSocket tunnel with optional cwd confinement.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "command"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "command_exec_many",
    description:
      "Broadcast one CLI command across up to 10 enrolled MyShell devices with per-device policy and optional cwd checks.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceIds", "command"],
      properties: {
        deviceIds: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 128 },
          minItems: 1,
          maxItems: MAX_MULTI_DEVICES,
        },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "cli_exec",
    description:
      "Alias for command_exec: run a full-access or allowlist-gated CLI command on a connected MyShell device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "command"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "device_list",
    description: "List enrolled MyShell devices, live tunnel status, and non-secret metadata.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "device_metrics",
    description: "Read live CPU, RAM, disk, and uptime telemetry for one MyShell device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "files_list",
    description: "List files and directories inside a device's allowedPaths.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "files_read",
    description: "Read a UTF-8 file inside a device's allowedPaths with automatic secret redaction.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "files_write",
    description: "Write UTF-8 content to a file inside a device's allowedPaths.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path", "content"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        content: { type: "string" },
      },
    },
  },
  {
    name: "files_edit",
    description: "Apply a unique exact text replacement inside a confined file on a device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path", "oldText", "newText"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        oldText: { type: "string", minLength: 1 },
        newText: { type: "string" },
      },
    },
  },
  {
    name: "files_delete",
    description: "Delete a confined file or empty directory on a device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
      },
    },
  },
  {
    name: "session_open",
    description: "Open a persistent policy-checked CLI shell session on a device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        program: { type: "string", maxLength: 48 },
        label: { type: "string", maxLength: 100 },
      },
    },
  },
  {
    name: "session_exec",
    description: "Execute a command inside an open persistent CLI session.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", maxLength: 4096 },
        input: { type: "string", maxLength: 4096 },
      },
    },
  },
  {
    name: "session_close",
    description: "Close an active persistent CLI session cleanly.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["sessionId"],
      properties: {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "job_start",
    description: "Start an asynchronous background CLI command job on a connected device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "command"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
        summary: { type: "string", maxLength: 280 },
      },
    },
  },
  {
    name: "job_list",
    description: "List background jobs in the workspace with status and actor attribution.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string", maxLength: 128 },
        status: { type: "string", enum: ["queued", "running", "completed", "failed", "cancelled"] },
      },
    },
  },
  {
    name: "job_stop",
    description: "Cancel or stop a running or queued background job.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        jobId: { type: "string", minLength: 1, maxLength: 128 },
        id: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "updates_list",
    description: "List pending OS/package security updates (and optionally run a live scan).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        refresh: { type: "boolean" },
      },
    },
  },
  {
    name: "logs_search",
    description: "Search redacted workspace audit and command execution logs.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: 256 },
        deviceIds: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 128 },
          maxItems: MAX_MULTI_DEVICES,
        },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    },
  },
];

function checkAllowedKeys(args: Record<string, unknown>, allowed: string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return `Unexpected argument '${key}'`;
  }
  return null;
}

function strArg(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  return typeof val === "string" ? val.trim() : "";
}

export async function executeCliTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (name === "command_exec" || name === "cli_exec") {
    const err = checkAllowedKeys(args, ["deviceId", "command", "cwd"]);
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    if (err || !deviceId || !command) {
      return { ok: false, isError: true, text: err ?? "deviceId and command are required" };
    }
    return callMyShellMcpTool(
      name === "cli_exec" ? "myshell.cli_exec" : "myshell.command_exec",
      {
        deviceId,
        command,
        ...(cwd ? { cwd } : {}),
      },
    );
  }

  if (name === "command_exec_many") {
    const err = checkAllowedKeys(args, ["deviceIds", "command", "cwd"]);
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    const deviceIds = Array.isArray(args["deviceIds"])
      ? args["deviceIds"]
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
          .slice(0, MAX_MULTI_DEVICES)
      : [];
    if (err || deviceIds.length === 0 || !command) {
      return { ok: false, isError: true, text: err ?? "deviceIds (1-10) and command are required" };
    }
    return callMyShellMcpTool("myshell.command_exec_many", {
      deviceIds,
      command,
      ...(cwd ? { cwd } : {}),
    });
  }

  if (name === "device_list") {
    const err = checkAllowedKeys(args, []);
    if (err) return { ok: false, isError: true, text: err };
    return callMyShellMcpTool("myshell.list_devices", {});
  }

  if (name === "device_metrics") {
    const err = checkAllowedKeys(args, ["deviceId"]);
    const deviceId = strArg(args, "deviceId");
    if (err || !deviceId) {
      return { ok: false, isError: true, text: err ?? "deviceId is required" };
    }
    return callMyShellMcpTool("myshell.get_device_metrics", { deviceId });
  }

  if (name === "files_list" || name === "files_read" || name === "files_delete") {
    const err = checkAllowedKeys(args, ["deviceId", "path"]);
    const deviceId = strArg(args, "deviceId");
    const targetPath = strArg(args, "path");
    if (err || !deviceId || !targetPath) {
      return { ok: false, isError: true, text: err ?? "deviceId and path are required" };
    }
    return callMyShellMcpTool(`myshell.${name}`, { deviceId, path: targetPath });
  }

  if (name === "files_write") {
    const err = checkAllowedKeys(args, ["deviceId", "path", "content"]);
    const deviceId = strArg(args, "deviceId");
    const targetPath = strArg(args, "path");
    if (err || !deviceId || !targetPath || typeof args["content"] !== "string") {
      return { ok: false, isError: true, text: err ?? "deviceId, path, and content are required" };
    }
    return callMyShellMcpTool("myshell.files_write", {
      deviceId,
      path: targetPath,
      content: args["content"],
    });
  }

  if (name === "files_edit") {
    const err = checkAllowedKeys(args, ["deviceId", "path", "oldText", "newText"]);
    const deviceId = strArg(args, "deviceId");
    const targetPath = strArg(args, "path");
    if (
      err ||
      !deviceId ||
      !targetPath ||
      typeof args["oldText"] !== "string" ||
      !args["oldText"] ||
      typeof args["newText"] !== "string"
    ) {
      return {
        ok: false,
        isError: true,
        text: err ?? "deviceId, path, oldText, and newText are required",
      };
    }
    return callMyShellMcpTool("myshell.files_edit", {
      deviceId,
      path: targetPath,
      oldText: args["oldText"],
      newText: args["newText"],
    });
  }

  if (name === "session_open") {
    const err = checkAllowedKeys(args, ["deviceId", "program", "label"]);
    const deviceId = strArg(args, "deviceId");
    if (err || !deviceId) {
      return { ok: false, isError: true, text: err ?? "deviceId is required" };
    }
    const program = strArg(args, "program");
    const label = strArg(args, "label");
    return callMyShellMcpTool("myshell.session_open", {
      deviceId,
      ...(program ? { program } : {}),
      ...(label ? { label } : {}),
    });
  }

  if (name === "session_exec") {
    const err = checkAllowedKeys(args, ["sessionId", "command", "input"]);
    const sessionId = strArg(args, "sessionId");
    if (err || !sessionId) {
      return { ok: false, isError: true, text: err ?? "sessionId is required" };
    }
    const command = strArg(args, "command");
    const input = strArg(args, "input");
    return callMyShellMcpTool("myshell.session_exec", {
      sessionId,
      ...(command ? { command } : {}),
      ...(input ? { input } : {}),
    });
  }

  if (name === "session_close") {
    const err = checkAllowedKeys(args, ["sessionId"]);
    const sessionId = strArg(args, "sessionId");
    if (err || !sessionId) {
      return { ok: false, isError: true, text: err ?? "sessionId is required" };
    }
    return callMyShellMcpTool("myshell.session_close", { sessionId });
  }

  if (name === "job_start") {
    const err = checkAllowedKeys(args, ["deviceId", "command", "cwd", "summary"]);
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    const summary = strArg(args, "summary");
    if (err || !deviceId || !command) {
      return { ok: false, isError: true, text: err ?? "deviceId and command are required" };
    }
    return callMyShellMcpTool("myshell.job_start", {
      deviceId,
      command,
      ...(cwd ? { cwd } : {}),
      ...(summary ? { summary } : {}),
    });
  }

  if (name === "job_list") {
    const err = checkAllowedKeys(args, ["deviceId", "status"]);
    if (err) return { ok: false, isError: true, text: err };
    const deviceId = strArg(args, "deviceId");
    const status = strArg(args, "status");
    return callMyShellMcpTool("myshell.list_jobs", {
      ...(deviceId ? { deviceId } : {}),
      ...(status ? { status } : {}),
    });
  }

  if (name === "job_stop") {
    const err = checkAllowedKeys(args, ["jobId", "id"]);
    if (err) return { ok: false, isError: true, text: err };
    const jobId = strArg(args, "jobId") || strArg(args, "id");
    if (!jobId) return { ok: false, isError: true, text: "jobId or id is required" };
    return callMyShellMcpTool("myshell.job_stop", { jobId });
  }

  if (name === "updates_list") {
    const err = checkAllowedKeys(args, ["deviceId", "refresh"]);
    if (err) return { ok: false, isError: true, text: err };
    const deviceId = strArg(args, "deviceId");
    return callMyShellMcpTool("myshell.updates_list", {
      ...(deviceId ? { deviceId } : {}),
      ...(typeof args["refresh"] === "boolean" ? { refresh: args["refresh"] } : {}),
    });
  }

  if (name === "logs_search") {
    const err = checkAllowedKeys(args, ["query", "deviceIds", "limit"]);
    if (err) return { ok: false, isError: true, text: err };
    const query = strArg(args, "query");
    const deviceIds = Array.isArray(args["deviceIds"])
      ? args["deviceIds"]
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
          .slice(0, MAX_MULTI_DEVICES)
      : undefined;
    return callMyShellMcpTool("myshell.logs_search", {
      ...(query ? { query } : {}),
      ...(deviceIds && deviceIds.length > 0 ? { deviceIds } : {}),
      ...(typeof args["limit"] === "number" ? { limit: args["limit"] } : {}),
    });
  }

  return null;
}
