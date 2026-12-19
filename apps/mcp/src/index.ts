import type { Request, Response } from "express";
import type {
  AppAccountRecord,
  AppActionDefinition,
  AppExecutionSource,
  DeviceRecord,
  JobRecord,
  McpClientTokenRecord,
  McpToolGroupRecord,
  OperationRisk,
  ServiceConnectionRecord,
} from "@myshell/contracts";

export const MCP_TRANSPORT = "streamable-http" as const;
export const MCP_ENDPOINT = "/mcp" as const;
export const MCP_STATUS = "auth-and-policy-enforced" as const;

export interface McpGatewayBackend {
  verifyMcpToken(
    rawToken: string,
  ): Promise<{ token: McpClientTokenRecord; userUid: string } | undefined>;
  listDevices(userUid: string): Promise<DeviceRecord[]>;
  listJobs(
    userUid: string,
    filters?: { deviceId?: string; status?: string },
  ): Promise<JobRecord[]>;
  getJob(userUid: string, id: string): Promise<JobRecord | undefined>;
  listMcpToolGroups(userUid: string): Promise<McpToolGroupRecord[]>;
  listServiceConnections(
    userUid: string,
    filters?: { deviceId?: string; kind?: string },
  ): Promise<ServiceConnectionRecord[]>;
  invokeServiceConnection(
    userUid: string,
    id: string,
    input: {
      actor: string;
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      path?: string;
      mcpToolName?: string;
      mcpArguments?: Record<string, unknown>;
      body?: unknown;
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    executionMode?: "device-tunnel" | "direct-http" | "sandbox-preview";
    httpStatus?: number;
    output?: string;
    redactedCount: number;
  }>;
  listAppAccounts(userUid: string, appId?: string): Promise<AppAccountRecord[]>;
  listAppActions(appId: string): AppActionDefinition[];
  runAppAction(
    userUid: string,
    appId: string,
    actionId: string,
    input: {
      connectionId: string;
      params?: Record<string, unknown>;
      actor: string;
      source?: AppExecutionSource;
      approvalGranted?: boolean;
    },
  ): Promise<{
    ok: boolean;
    allowed: boolean;
    reason: string;
    approvalId?: string;
    action?: AppActionDefinition;
    executionMode?: "device-tunnel" | "direct-http" | "sandbox-preview";
    httpStatus?: number;
    output?: string;
    redactedCount: number;
  }>;
  listAiReadableEnvVariables(userUid: string): Promise<
    Array<{
      key: string;
      value: string;
      scope: string;
      targetId?: string;
      isSecret: boolean;
    }>
  >;
  evaluateOperation(
    userUid: string,
    deviceId: string,
    request: {
      risk: OperationRisk;
      command?: string;
      path?: string;
      approvalGranted?: boolean;
      toolGroup?: string;
      action?: string;
      actor?: string;
    },
  ): Promise<{ decision: { allowed: boolean; reason: string } } | undefined>;
  dispatchMcpToolCall(
    userUid: string,
    input: {
      deviceId: string;
      toolName: string;
      toolGroup: string;
      risk: OperationRisk;
      actor: string;
      command?: string;
      path?: string;
      content?: string;
      oldText?: string;
      newText?: string;
      query?: string;
      pattern?: string;
      processId?: string;
      url?: string;
      selector?: string;
      text?: string;
      sessionId?: string;
      fullPage?: boolean;
      approvalGranted?: boolean;
      simulatedOutput?: string;
      createJob?: boolean;
    },
  ): Promise<{
    allowed: boolean;
    reason: string;
    output?: string;
    imageBase64?: string;
    imageMimeType?: string;
    redactedCount: number;
    lifecycleState: string;
    approvalRequestId?: string;
    jobId?: string;
  }>;
}

const TOOL_DEFINITIONS = [
  {
    name: "devices_list",
    description: "List enrolled devices and their authoritative local policy modes.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "files_list",
    description: "List directory contents inside an allowlisted device folder.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "files_read",
    description: "Read a file inside a device allowlisted path. Output is size-bounded and secret-redacted.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "files_search",
    description: "Search files by filename pattern or text query inside an allowlisted directory.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
        pattern: { type: "string", maxLength: 120 },
        query: { type: "string", maxLength: 240 },
      },
    },
  },
  {
    name: "files_write_patch",
    description: "Write a file inside a device allowlist with automatic pre-change backup. Requires non-read-only mode and explicit approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path", "content"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
        content: { type: "string", maxLength: 8192 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "files_edit_block",
    description: "Surgically replace an exact text block in a file with automatic pre-change backup. Requires non-read-only mode and explicit approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "path", "oldText", "newText"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
        oldText: { type: "string", minLength: 1, maxLength: 4096 },
        newText: { type: "string", maxLength: 4096 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "processes_list",
    description: "Inspect active processes on an enrolled device (read-only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "process_start",
    description: "Start a tracked background process on a device if shellEnabled is true and approval is granted.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "command"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        command: { type: "string", minLength: 1, maxLength: 512 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "process_output",
    description: "Read buffered stdout/stderr and status of a tracked background process.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "processId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        processId: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "process_terminate",
    description: "Send SIGTERM to terminate a tracked background process (approval gated).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "processId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        processId: { type: "string", minLength: 1 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "jobs_list",
    description: "List tracked background jobs across devices.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string" },
      },
    },
  },
  {
    name: "jobs_start",
    description: "Start a tracked background operation and return a correlation job ID.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "toolName"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        toolName: { type: "string", minLength: 1, maxLength: 120 },
        path: { type: "string" },
      },
    },
  },
  {
    name: "jobs_status",
    description: "Query the lifecycle status and redacted output of a job ID.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["jobId"],
      properties: {
        jobId: { type: "string", minLength: 1 },
      },
    },
  },
  {
    name: "terminal_exec",
    description: "Execute a command on a device if shellEnabled is true, command is not blocked, and approval is granted.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "command"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        command: { type: "string", minLength: 1, maxLength: 512 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "browser_navigate",
    description: "Navigate a Playwright headless browser session on the device to an https/http URL (SSRF-guarded).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "url"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        url: { type: "string", minLength: 8, maxLength: 2048 },
        sessionId: { type: "string", maxLength: 64 },
      },
    },
  },
  {
    name: "browser_extract",
    description: "Extract bounded, secret-redacted visible text from the active Playwright page or a CSS selector.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        url: { type: "string", maxLength: 2048 },
        selector: { type: "string", maxLength: 256 },
        sessionId: { type: "string", maxLength: 64 },
      },
    },
  },
  {
    name: "browser_screenshot",
    description: "Capture a Playwright PNG screenshot of the active browser session (returned as MCP image or saved to an allowlisted path).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        url: { type: "string", maxLength: 2048 },
        path: { type: "string" },
        sessionId: { type: "string", maxLength: 64 },
        fullPage: { type: "boolean" },
      },
    },
  },
  {
    name: "browser_click",
    description: "Click a CSS selector in the active Playwright browser session. Requires non-read-only mode and explicit approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "selector"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        selector: { type: "string", minLength: 1, maxLength: 256 },
        sessionId: { type: "string", maxLength: 64 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "browser_type",
    description: "Fill text into an input selector in the active Playwright browser session. Requires non-read-only mode and explicit approval.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "selector", "text"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        selector: { type: "string", minLength: 1, maxLength: 256 },
        text: { type: "string", maxLength: 2048 },
        sessionId: { type: "string", maxLength: 64 },
        approvalGranted: { type: "boolean" },
      },
    },
  },
  {
    name: "security_evaluate",
    description: "Dry-run the fail-closed device policy engine for a candidate operation.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "risk"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        risk: { type: "string", enum: ["read", "write", "destructive", "privileged"] },
        command: { type: "string" },
        path: { type: "string" },
      },
    },
  },
  {
    name: "services_list",
    description: "List AI-enabled API, MCP, Coolify, Docker, and database proxy connections registered in MyShell.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string" },
        kind: { type: "string" },
      },
    },
  },
  {
    name: "services_invoke",
    description: "Invoke an API endpoint or MCP tool through a registered MyShell proxy connection with server-side Vault auth injection.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["serviceId"],
      properties: {
        serviceId: { type: "string", minLength: 1 },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        path: { type: "string", maxLength: 1024 },
        mcpToolName: { type: "string", maxLength: 128 },
        mcpArguments: { type: "object" },
        body: {},
      },
    },
  },
  {
    name: "app_actions_list",
    description: "List registered provider tool actions available for a marketplace toolkit app.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["appId"],
      properties: {
        appId: { type: "string", minLength: 1, maxLength: 64 },
      },
    },
  },
  {
    name: "app_action_invoke",
    description: "Execute a validated provider action through a linked MyShell service connection.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["appId", "actionId", "connectionId"],
      properties: {
        appId: { type: "string", minLength: 1, maxLength: 64 },
        actionId: { type: "string", minLength: 1, maxLength: 128 },
        connectionId: { type: "string", minLength: 1 },
        params: { type: "object" },
      },
    },
  },
  {
    name: "env_list_scoped",
    description: "Read workspace/device environment variables authorized for AI agent scope (secrets are strictly redacted).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "docker_inspect",
    description: "Inspect Docker containers, images, or container logs on an enrolled device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "action"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        action: { type: "string", enum: ["ps", "images", "logs"] },
        containerId: { type: "string", maxLength: 128 },
      },
    },
  },
  {
    name: "nginx_status",
    description: "Inspect Nginx service status, enabled vhosts, or configuration syntax test (`nginx -t`) on a device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "action"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        action: { type: "string", enum: ["status", "sites", "test"] },
      },
    },
  },
  {
    name: "systemctl_status",
    description: "List systemd service units or check a specific unit status on a device.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1 },
        unit: { type: "string", maxLength: 128 },
      },
    },
  },
] as const;

const TOOL_REQUIRED_SCOPES: Record<string, string[]> = {
  devices_list: ["devices:read"],
  files_list: ["files:read"],
  files_read: ["files:read"],
  files_search: ["files:read"],
  files_write_patch: ["files:write"],
  files_edit_block: ["files:write"],
  processes_list: ["processes:read", "devices:read"],
  process_start: ["terminal:exec"],
  process_output: ["processes:read", "devices:read"],
  process_terminate: ["terminal:exec"],
  jobs_list: ["jobs:read", "devices:read"],
  jobs_start: ["jobs:write"],
  jobs_status: ["jobs:read", "devices:read"],
  terminal_exec: ["terminal:exec"],
  browser_navigate: ["browser:read", "browser:write"],
  browser_extract: ["browser:read", "browser:write"],
  browser_screenshot: ["browser:read", "browser:write"],
  browser_click: ["browser:write"],
  browser_type: ["browser:write"],
  security_evaluate: ["security:read"],
  services_list: ["services:read", "devices:read"],
  services_invoke: ["services:invoke"],
  app_actions_list: ["services:read", "devices:read"],
  app_action_invoke: ["services:invoke"],
  env_list_scoped: ["env:read", "devices:read"],
  docker_inspect: ["docker:read", "devices:read"],
  nginx_status: ["nginx:read", "devices:read"],
  systemctl_status: ["systemctl:read", "devices:read"],
};

function hasUnknownKeys(obj: Record<string, unknown>, allowedKeys: string[]): boolean {
  return Object.keys(obj).some((k) => !allowedKeys.includes(k));
}

function hasScope(token: McpClientTokenRecord, requiredAny: string[]): boolean {
  if (token.scopes.includes("mcp:*") || token.scopes.includes("admin:*")) return true;
  return requiredAny.some((scope) => token.scopes.includes(scope));
}

export function createMcpHttpHandler(backend: McpGatewayBackend) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      const rawToken =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice(7).trim()
          : "";

      const authMatch = await backend.verifyMcpToken(rawToken);
      if (!authMatch) {
        const protoHeader = req.headers["x-forwarded-proto"];
        const proto =
          typeof protoHeader === "string"
            ? protoHeader.split(",")[0]?.trim() || "https"
            : req.protocol;
        const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host ?? "127.0.0.1:3000";
        const host =
          typeof hostHeader === "string" ? hostHeader.split(",")[0]?.trim() : "127.0.0.1:3000";
        res.setHeader(
          "WWW-Authenticate",
          `Bearer resource_metadata="${proto}://${host}/.well-known/oauth-protected-resource"`,
        );
        res.status(401).json({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Unauthorized: valid MCP Bearer token required" },
        });
        return;
      }

      const { token: verifiedToken, userUid } = authMatch;

      if (req.method === "GET") {
        const toolGroups = await backend.listMcpToolGroups(userUid);
        res.status(200).json({
          transport: MCP_TRANSPORT,
          endpoint: MCP_ENDPOINT,
          status: MCP_STATUS,
          client: verifiedToken.name,
          scopes: verifiedToken.scopes,
          toolGroups,
        });
        return;
      }

      if (req.method !== "POST") {
        res.status(405).json({ error: "method-not-allowed" });
        return;
      }

      const body = req.body as
        | {
            jsonrpc?: string;
            id?: string | number | null;
            method?: string;
            params?: Record<string, unknown>;
          }
        | undefined;

      const id = body?.id ?? null;
      if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
        res.status(400).json({
          jsonrpc: "2.0",
          id,
          error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
        });
        return;
      }

      if (body.method === "notifications/initialized") {
        res.status(202).end();
        return;
      }

      if (body.method === "ping") {
        res.status(200).json({ jsonrpc: "2.0", id, result: {} });
        return;
      }

      if (body.method === "initialize") {
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "myshell-mcp", version: "0.2.0" },
          },
        });
        return;
      }

      if (body.method === "tools/list") {
        const baseTools = TOOL_DEFINITIONS.filter((tool) =>
          hasScope(verifiedToken, TOOL_REQUIRED_SCOPES[tool.name] ?? []),
        );
        const dynamicTools: Array<Record<string, unknown>> = [];
        if (hasScope(verifiedToken, ["services:invoke"])) {
          try {
            const accounts = await backend.listAppAccounts(userUid);
            const seenToolNames = new Set<string>();
            for (const acc of accounts) {
              if (!acc.mcpEnabled || acc.status === "expired") continue;
              const actions = backend.listAppActions(acc.appId);
              for (const action of actions) {
                if (!acc.allowedRisks.includes(action.risk)) continue;
                const safeToolName = `app_${action.id.replace(/[^a-zA-Z0-9_]/g, "_")}`.slice(0, 64);
                if (seenToolNames.has(safeToolName)) continue;
                seenToolNames.add(safeToolName);
                const properties: Record<string, unknown> = {
                  accountId: {
                    type: "string",
                    description: `Optional connected account ID (defaults to ${acc.accountLabel})`,
                  },
                };
                const required: string[] = [];
                for (const p of action.params) {
                  properties[p.key] = { type: "string", description: p.labelEn };
                  if (p.required) required.push(p.key);
                }
                const approvalNote = acc.requireApprovalFor.includes(action.risk)
                  ? " [Requires Owner Approval]"
                  : "";
                dynamicTools.push({
                  name: safeToolName,
                  description: `[${acc.appId} · ${acc.accountLabel}] ${action.labelEn}: ${action.descriptionEn}${approvalNote}`,
                  inputSchema: {
                    type: "object",
                    properties,
                    required,
                    additionalProperties: false,
                  },
                });
              }
            }
          } catch {
            // Keep static tools working if dynamic discovery encounters a transient error
          }
        }
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: { tools: [...baseTools, ...dynamicTools] },
        });
        return;
      }

      if (body.method === "tools/call") {
        const toolName = body.params?.name;
        const args = (body.params?.arguments ?? {}) as Record<string, unknown>;

        if (typeof toolName !== "string") {
          res.status(400).json({
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Tool name is required" },
          });
          return;
        }

        if (toolName === "devices_list") {
          if (!hasScope(verifiedToken, ["devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: devices:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, [])) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Unknown arguments rejected by closed schema" },
            });
            return;
          }
          const devices = (await backend.listDevices(userUid)).map((d) => ({
            id: d.id,
            name: d.name,
            platform: d.platform,
            status: d.status,
            liveTunnelConnected: Boolean(d.liveTunnelConnected),
            mode: d.policy.mode,
            shellEnabled: d.policy.shellEnabled,
          }));
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(devices, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "files_list") {
          if (!hasScope(verifiedToken, ["files:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: files:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "path"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.path !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for files_list" },
            });
            return;
          }
          const result = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: "files.list",
            toolGroup: "files",
            risk: "read",
            actor: verifiedToken.name,
            path: args.path,
            simulatedOutput: "[SIMULATED PREVIEW ONLY — no device filesystem was accessed]\n[dir] config\n[file] access.log\n[file] error.log",
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "files_read") {
          if (!hasScope(verifiedToken, ["files:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: files:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "path"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.path !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for files_read" },
            });
            return;
          }
          const result = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: "files.read",
            toolGroup: "files",
            risk: "read",
            actor: verifiedToken.name,
            path: args.path,
            simulatedOutput: "[SIMULATED PREVIEW ONLY — no device file was read]\nSample file content for " + args.path + "\nAUTHORIZATION=Bearer preview-secret-123456",
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? `${result.output ?? ""}\n[redacted_secrets=${result.redactedCount}]`
                    : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "files_search") {
          if (!hasScope(verifiedToken, ["files:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: files:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "path", "pattern", "query"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.path !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for files_search" },
            });
            return;
          }
          const searchPayload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "files.search",
            toolGroup: "files",
            risk: "read",
            actor: verifiedToken.name,
            path: args.path,
            simulatedOutput: "[SIMULATED PREVIEW ONLY — no device search was performed]\n" + args.path + "/service.log:14\n" + args.path + "/worker.conf:4",
          };
          if (typeof args.pattern === "string") searchPayload.pattern = args.pattern;
          if (typeof args.query === "string") searchPayload.query = args.query;
          const result = await backend.dispatchMcpToolCall(userUid, searchPayload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "files_write_patch") {
          if (!hasScope(verifiedToken, ["files:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: files:write required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "path", "content", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.path !== "string" ||
            typeof args.content !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for files_write_patch" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "files.write_patch",
            toolGroup: "files",
            risk: "write",
            actor: verifiedToken.name,
            path: args.path,
            content: args.content,
            createJob: true,
          };
          if (typeof args.approvalGranted === "boolean") {
            payload.approvalGranted = args.approvalGranted;
          }
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? "Patch applied")
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "files_edit_block") {
          if (!hasScope(verifiedToken, ["files:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: files:write required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "path", "oldText", "newText", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.path !== "string" ||
            typeof args.oldText !== "string" ||
            typeof args.newText !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for files_edit_block" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "files.edit_block",
            toolGroup: "files",
            risk: "write",
            actor: verifiedToken.name,
            path: args.path,
            oldText: args.oldText,
            newText: args.newText,
            createJob: true,
          };
          if (typeof args.approvalGranted === "boolean") {
            payload.approvalGranted = args.approvalGranted;
          }
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? "Block edited with pre-change backup")
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "processes_list") {
          if (!hasScope(verifiedToken, ["processes:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: {
                code: -32003,
                message: "Insufficient scope: devices:read or processes:read required",
              },
            });
            return;
          }
          if (hasUnknownKeys(args, ["deviceId"]) || typeof args.deviceId !== "string") {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for processes_list" },
            });
            return;
          }
          const result = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: "processes.list",
            toolGroup: "processes",
            risk: "read",
            actor: verifiedToken.name,
            simulatedOutput:
              "PID 101 node myshell-agent (rss=42MB)\nPID 214 nginx worker (rss=18MB)",
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "process_start") {
          if (!hasScope(verifiedToken, ["terminal:exec"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: terminal:exec required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "command", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.command !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for process_start" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "process.start",
            toolGroup: "processes",
            risk: "privileged",
            actor: verifiedToken.name,
            command: args.command,
            createJob: true,
          };
          if (typeof args.approvalGranted === "boolean") {
            payload.approvalGranted = args.approvalGranted;
          }
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? "Process started")
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "process_output") {
          if (!hasScope(verifiedToken, ["processes:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: processes:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "processId"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.processId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for process_output" },
            });
            return;
          }
          const result = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: "process.output",
            toolGroup: "processes",
            risk: "read",
            actor: verifiedToken.name,
            processId: args.processId,
            simulatedOutput: JSON.stringify({
              processId: args.processId,
              status: "running",
              output: "Listening on 127.0.0.1:8080",
            }),
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "process_terminate") {
          if (!hasScope(verifiedToken, ["terminal:exec"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: terminal:exec required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "processId", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.processId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for process_terminate" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "process.terminate",
            toolGroup: "processes",
            risk: "destructive",
            actor: verifiedToken.name,
            processId: args.processId,
            createJob: true,
          };
          if (typeof args.approvalGranted === "boolean") {
            payload.approvalGranted = args.approvalGranted;
          }
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? "Terminated")
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "jobs_list") {
          if (!hasScope(verifiedToken, ["jobs:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: jobs:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, ["deviceId"])) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for jobs_list" },
            });
            return;
          }
          const filters = typeof args.deviceId === "string" ? { deviceId: args.deviceId } : undefined;
          const jobs = await backend.listJobs(userUid, filters);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(jobs, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "jobs_start") {
          if (!hasScope(verifiedToken, ["jobs:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: jobs:write required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "toolName", "path"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.toolName !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for jobs_start" },
            });
            return;
          }
          const dispatchPayload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: args.toolName,
            toolGroup: "jobs",
            risk: "read",
            actor: verifiedToken.name,
            createJob: true,
          };
          if (typeof args.path === "string") dispatchPayload.path = args.path;
          const result = await backend.dispatchMcpToolCall(userUid, dispatchPayload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? `Job created: ${result.jobId ?? "unknown"}\n${result.output ?? ""}`
                    : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "jobs_status") {
          if (!hasScope(verifiedToken, ["jobs:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: jobs:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, ["jobId"]) || typeof args.jobId !== "string") {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for jobs_status" },
            });
            return;
          }
          const job = await backend.getJob(userUid, args.jobId);
          if (!job) {
            res.status(200).json({
              jsonrpc: "2.0",
              id,
              result: {
                content: [{ type: "text", text: `Job '${args.jobId}' not found` }],
                isError: true,
              },
            });
            return;
          }
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(job, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "terminal_exec") {
          if (!hasScope(verifiedToken, ["terminal:exec"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: terminal:exec required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "command", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.command !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for terminal_exec" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "terminal.exec",
            toolGroup: "terminal",
            risk: "privileged",
            actor: verifiedToken.name,
            command: args.command,
            createJob: true,
          };
          if (typeof args.approvalGranted === "boolean") {
            payload.approvalGranted = args.approvalGranted;
          }
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? "Executed")
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "browser_navigate") {
          if (!hasScope(verifiedToken, ["browser:read", "browser:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: browser:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "url", "sessionId"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.url !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for browser_navigate" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "browser.navigate",
            toolGroup: "browser",
            risk: "read",
            actor: verifiedToken.name,
            url: args.url,
            simulatedOutput: JSON.stringify({
              sessionId: typeof args.sessionId === "string" ? args.sessionId : "default",
              url: args.url,
              status: 200,
              mode: "sandbox-ready (connect live device agent for Playwright Chromium)",
            }),
          };
          if (typeof args.sessionId === "string") payload.sessionId = args.sessionId;
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "browser_extract") {
          if (!hasScope(verifiedToken, ["browser:read", "browser:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: browser:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "url", "selector", "sessionId"]) ||
            typeof args.deviceId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for browser_extract" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "browser.extract",
            toolGroup: "browser",
            risk: "read",
            actor: verifiedToken.name,
            simulatedOutput: JSON.stringify({
              sessionId: typeof args.sessionId === "string" ? args.sessionId : "default",
              url: typeof args.url === "string" ? args.url : "about:blank",
              text: "Playwright DOM extract ready — connect device agent for live Chromium DOM",
            }),
          };
          if (typeof args.url === "string") payload.url = args.url;
          if (typeof args.selector === "string") payload.selector = args.selector;
          if (typeof args.sessionId === "string") payload.sessionId = args.sessionId;
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed ? (result.output ?? "") : `Denied (${result.reason})`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "browser_screenshot") {
          if (!hasScope(verifiedToken, ["browser:read", "browser:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: browser:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "url", "path", "sessionId", "fullPage"]) ||
            typeof args.deviceId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for browser_screenshot" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "browser.screenshot",
            toolGroup: "browser",
            risk: "read",
            actor: verifiedToken.name,
            simulatedOutput: JSON.stringify({
              sessionId: typeof args.sessionId === "string" ? args.sessionId : "default",
              url: typeof args.url === "string" ? args.url : "about:blank",
              note: "Connect live device agent for real Playwright PNG screenshot",
            }),
          };
          if (typeof args.url === "string") payload.url = args.url;
          if (typeof args.path === "string") payload.path = args.path;
          if (typeof args.sessionId === "string") payload.sessionId = args.sessionId;
          if (typeof args.fullPage === "boolean") payload.fullPage = args.fullPage;
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          const content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> = [];
          if (result.allowed && result.imageBase64) {
            content.push({
              type: "image",
              data: result.imageBase64,
              mimeType: result.imageMimeType ?? "image/png",
            });
          }
          content.push({
            type: "text",
            text: result.allowed ? (result.output ?? "Screenshot captured") : `Denied (${result.reason})`,
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content,
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "browser_click") {
          if (!hasScope(verifiedToken, ["browser:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: browser:write required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "selector", "sessionId", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.selector !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for browser_click" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "browser.click",
            toolGroup: "browser",
            risk: "write",
            actor: verifiedToken.name,
            selector: args.selector,
            createJob: true,
          };
          if (typeof args.sessionId === "string") payload.sessionId = args.sessionId;
          if (typeof args.approvalGranted === "boolean") payload.approvalGranted = args.approvalGranted;
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? `Clicked ${args.selector}`)
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "browser_type") {
          if (!hasScope(verifiedToken, ["browser:write"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: browser:write required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "selector", "text", "sessionId", "approvalGranted"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.selector !== "string" ||
            typeof args.text !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for browser_type" },
            });
            return;
          }
          const payload: Parameters<McpGatewayBackend["dispatchMcpToolCall"]>[1] = {
            deviceId: args.deviceId,
            toolName: "browser.type",
            toolGroup: "browser",
            risk: "write",
            actor: verifiedToken.name,
            selector: args.selector,
            text: args.text,
            createJob: true,
          };
          if (typeof args.sessionId === "string") payload.sessionId = args.sessionId;
          if (typeof args.approvalGranted === "boolean") payload.approvalGranted = args.approvalGranted;
          const result = await backend.dispatchMcpToolCall(userUid, payload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: result.allowed
                    ? (result.output ?? `Typed into ${args.selector}`)
                    : `Denied (${result.reason})${result.approvalRequestId ? ` — queued approval ${result.approvalRequestId}` : ""}`,
                },
              ],
              isError: !result.allowed,
              meta: result,
            },
          });
          return;
        }

        if (toolName === "security_evaluate") {
          if (!hasScope(verifiedToken, ["security:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: security:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "risk", "command", "path"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.risk !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for security_evaluate" },
            });
            return;
          }
          const evalPayload: Parameters<McpGatewayBackend["evaluateOperation"]>[2] = {
            risk: args.risk as OperationRisk,
            toolGroup: "security",
            action: "security.evaluate",
            actor: verifiedToken.name,
          };
          if (typeof args.command === "string") evalPayload.command = args.command;
          if (typeof args.path === "string") evalPayload.path = args.path;
          const evalRes = await backend.evaluateOperation(userUid, args.deviceId, evalPayload);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: evalRes
                    ? JSON.stringify(evalRes.decision, null, 2)
                    : "Device not found",
                },
              ],
              isError: !evalRes,
            },
          });
          return;
        }

        if (toolName === "services_list") {
          if (!hasScope(verifiedToken, ["devices:read", "services:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: devices:read or services:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, ["deviceId", "kind"])) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for services_list" },
            });
            return;
          }
          const filters: { deviceId?: string; kind?: string } = {};
          if (typeof args.deviceId === "string") filters.deviceId = args.deviceId;
          if (typeof args.kind === "string") filters.kind = args.kind;
          const all = await backend.listServiceConnections(userUid, filters);
          const aiReady = all
            .filter((s) => s.aiEnabled)
            .map((s) => ({
              id: s.id,
              name: s.name,
              kind: s.kind,
              transport: s.transport,
              deviceId: s.deviceId ?? null,
              endpointUrl: s.endpointUrl,
              authType: s.authType,
              hasToken: s.hasToken,
              status: s.status,
              allowedTools: s.allowedTools,
            }));
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(aiReady, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "services_invoke") {
          if (!hasScope(verifiedToken, ["services:invoke"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope for services_invoke" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["serviceId", "method", "path", "mcpToolName", "mcpArguments", "body"]) ||
            typeof args.serviceId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for services_invoke" },
            });
            return;
          }
          const invokeRes = await backend.invokeServiceConnection(userUid, args.serviceId, {
            actor: verifiedToken.name,
            ...(typeof args.method === "string"
              ? { method: args.method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE" }
              : {}),
            ...(typeof args.path === "string" ? { path: args.path } : {}),
            ...(typeof args.mcpToolName === "string" ? { mcpToolName: args.mcpToolName } : {}),
            ...(args.mcpArguments && typeof args.mcpArguments === "object"
              ? { mcpArguments: args.mcpArguments as Record<string, unknown> }
              : {}),
            ...(args.body !== undefined ? { body: args.body } : {}),
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: invokeRes.allowed
                    ? (invokeRes.output ?? `HTTP ${invokeRes.httpStatus ?? 200}`)
                    : `Denied (${invokeRes.reason})`,
                },
              ],
              isError: !invokeRes.allowed,
              meta: invokeRes,
            },
          });
          return;
        }

        if (toolName === "app_actions_list") {
          if (!hasScope(verifiedToken, ["devices:read", "services:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: devices:read or services:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, ["appId"]) || typeof args.appId !== "string") {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for app_actions_list" },
            });
            return;
          }
          const actions = backend.listAppActions(args.appId);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(actions, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "app_action_invoke") {
          if (!hasScope(verifiedToken, ["services:invoke"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope for app_action_invoke" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["appId", "actionId", "connectionId", "params"]) ||
            typeof args.appId !== "string" ||
            typeof args.actionId !== "string" ||
            typeof args.connectionId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for app_action_invoke" },
            });
            return;
          }
          const actionRes = await backend.runAppAction(userUid, args.appId, args.actionId, {
            connectionId: args.connectionId,
            params: args.params && typeof args.params === "object" ? (args.params as Record<string, unknown>) : {},
            actor: verifiedToken.name,
            source: "mcp",
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: actionRes.allowed
                    ? (actionRes.output ?? `HTTP ${actionRes.httpStatus ?? 200}`)
                    : `Denied (${actionRes.reason}${actionRes.approvalId ? ` · approvalId=${actionRes.approvalId}` : ""})`,
                },
              ],
              isError: !actionRes.ok,
              meta: actionRes,
            },
          });
          return;
        }

        // Dynamic MCP tool routing for connected first-party app accounts (e.g., app_github_repos_list)
        if (toolName.startsWith("app_")) {
          if (!hasScope(verifiedToken, ["services:invoke"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: services:invoke required" },
            });
            return;
          }
          const accounts = await backend.listAppAccounts(userUid);
          let matched: { account: AppAccountRecord; action: AppActionDefinition } | undefined;
          const requestedAccountId =
            typeof args.accountId === "string" && args.accountId.trim()
              ? args.accountId.trim()
              : undefined;
          for (const acc of accounts) {
            if (requestedAccountId && acc.id !== requestedAccountId) continue;
            if (!acc.mcpEnabled) continue;
            const foundAction = backend
              .listAppActions(acc.appId)
              .find((a) => `app_${a.id.replace(/[^a-zA-Z0-9_]/g, "_")}`.slice(0, 64) === toolName);
            if (foundAction) {
              matched = { account: acc, action: foundAction };
              break;
            }
          }
          if (!matched) {
            res.status(404).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: `Connected app tool not found or disabled: ${toolName}` },
            });
            return;
          }
          const actionParams: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(args)) {
            if (k !== "accountId") actionParams[k] = v;
          }
          const actionRes = await backend.runAppAction(
            userUid,
            matched.account.appId,
            matched.action.id,
            {
              connectionId: matched.account.id,
              params: actionParams,
              actor: verifiedToken.name,
              source: "mcp",
            },
          );
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: actionRes.allowed
                    ? (actionRes.output ?? `HTTP ${actionRes.httpStatus ?? 200}`)
                    : actionRes.reason === "approval-required"
                      ? `Approval required before running ${matched.action.id}. Approve request ${actionRes.approvalId ?? ""} in the MyShell dashboard.`
                      : `Denied (${actionRes.reason})`,
                },
              ],
              isError: !actionRes.ok,
              meta: actionRes,
            },
          });
          return;
        }

        if (toolName === "env_list_scoped") {
          if (!hasScope(verifiedToken, ["devices:read", "env:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: devices:read or env:read required" },
            });
            return;
          }
          if (hasUnknownKeys(args, [])) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for env_list_scoped" },
            });
            return;
          }
          const vars = await backend.listAiReadableEnvVariables(userUid);
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(vars, null, 2) }],
              isError: false,
            },
          });
          return;
        }

        if (toolName === "docker_inspect") {
          if (!hasScope(verifiedToken, ["docker:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: docker:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "action", "containerId"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.action !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for docker_inspect" },
            });
            return;
          }
          const subTool =
            args.action === "images"
              ? "docker.images"
              : args.action === "logs"
                ? "docker.logs"
                : "docker.ps";
          const resExec = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: subTool,
            toolGroup: "docker",
            risk: "read",
            actor: verifiedToken.name,
            ...(typeof args.containerId === "string" ? { command: args.containerId } : {}),
            simulatedOutput: `Docker ${args.action} preview on ${args.deviceId}`,
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: resExec.allowed ? (resExec.output ?? "") : `Denied (${resExec.reason})`,
                },
              ],
              isError: !resExec.allowed,
              meta: resExec,
            },
          });
          return;
        }

        if (toolName === "nginx_status") {
          if (!hasScope(verifiedToken, ["nginx:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: nginx:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "action"]) ||
            typeof args.deviceId !== "string" ||
            typeof args.action !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for nginx_status" },
            });
            return;
          }
          const subTool =
            args.action === "sites"
              ? "nginx.sites"
              : args.action === "test"
                ? "nginx.test"
                : "nginx.status";
          const resExec = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: subTool,
            toolGroup: "nginx",
            risk: "read",
            actor: verifiedToken.name,
            simulatedOutput: `Nginx ${args.action} OK`,
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: resExec.allowed ? (resExec.output ?? "") : `Denied (${resExec.reason})`,
                },
              ],
              isError: !resExec.allowed,
              meta: resExec,
            },
          });
          return;
        }

        if (toolName === "systemctl_status") {
          if (!hasScope(verifiedToken, ["systemctl:read", "devices:read"])) {
            res.status(403).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32003, message: "Insufficient scope: devices:read required" },
            });
            return;
          }
          if (
            hasUnknownKeys(args, ["deviceId", "unit"]) ||
            typeof args.deviceId !== "string"
          ) {
            res.status(400).json({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Invalid arguments for systemctl_status" },
            });
            return;
          }
          const isUnit = typeof args.unit === "string" && args.unit.trim().length > 0;
          const resExec = await backend.dispatchMcpToolCall(userUid, {
            deviceId: args.deviceId,
            toolName: isUnit ? "systemctl.status" : "systemctl.list",
            toolGroup: "systemctl",
            risk: "read",
            actor: verifiedToken.name,
            ...(isUnit ? { command: String(args.unit) } : {}),
            simulatedOutput: isUnit
              ? `● ${String(args.unit)} - Active: active (running)`
              : "nginx.service active running\ndocker.service active running",
          });
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                {
                  type: "text",
                  text: resExec.allowed ? (resExec.output ?? "") : `Denied (${resExec.reason})`,
                },
              ],
              isError: !resExec.allowed,
              meta: resExec,
            },
          });
          return;
        }

        res.status(400).json({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool '${toolName}' denied fail-closed` },
        });
        return;
      }

      res.status(400).json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unsupported MCP method '${body.method}'` },
      });
    } catch (error) {
      console.error("MCP gateway error:", error);
      res.status(500).json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: "Internal gateway error. Please try again later." },
      });
    }
  };
}