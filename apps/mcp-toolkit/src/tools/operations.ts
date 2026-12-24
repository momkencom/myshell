import {
  redactSensitiveOutput,
  validateBackupEngine,
  validateTunnelPort,
  validateTunnelTtlMinutes,
} from "@myshell/security";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

const BLOCKED_API_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
]);

export const OPERATIONS_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "backup_database_create",
    description:
      "Trigger an immediate encrypted database or directory backup on a connected MyShell device via the authenticated control plane.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        engine: {
          type: "string",
          enum: ["filesystem", "sqlite", "postgres", "mysql"],
          description: "Backup engine (defaults to sqlite)",
        },
        connectionId: { type: "string", maxLength: 128 },
        targetPath: { type: "string", maxLength: 300 },
        encryptionRef: { type: "string", maxLength: 160 },
        retentionCount: { type: "integer", minimum: 1, maximum: 90 },
      },
    },
  },
  {
    name: "backup_job_schedule",
    description:
      "Draft an automated encrypted backup job paused in awaiting_confirmation state until the workspace owner confirms it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "name"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        name: { type: "string", minLength: 1, maxLength: 120 },
        engine: {
          type: "string",
          enum: ["filesystem", "sqlite", "postgres", "mysql"],
        },
        connectionId: { type: "string", maxLength: 128 },
        targetPath: { type: "string", maxLength: 300 },
        scheduleExpression: { type: "string", maxLength: 64 },
        encryptionRef: { type: "string", maxLength: 160 },
        retentionCount: { type: "integer", minimum: 1, maximum: 90 },
      },
    },
  },
  {
    name: "tunnel_forward_open",
    description:
      "Open a loopback-only (127.0.0.1) ephemeral port forward on a connected MyShell device with automatic TTL expiry.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["deviceId", "remotePort"],
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        localPort: {
          type: "integer",
          minimum: 0,
          maximum: 65535,
          description: "0 for OS ephemeral port or 1024..65535",
        },
        remotePort: { type: "integer", minimum: 1024, maximum: 65535 },
        ttlMinutes: { type: "integer", minimum: 1, maximum: 240 },
      },
    },
  },
  {
    name: "tunnel_forward_close",
    description:
      "Close an active ephemeral loopback port forward on a connected MyShell device and release its local port.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["tunnelId"],
      properties: {
        tunnelId: { type: "string", minLength: 1, maxLength: 128 },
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

export function resolveToolkitControlPlaneConfig():
  | { ok: true; endpoint: string; token: string }
  | { ok: false; error: string } {
  const rawUrl = (process.env["MYSHELL_API_URL"] ?? "http://127.0.0.1:3000").trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Invalid MYSHELL_API_URL configuration" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "MYSHELL_API_URL must use http:// or https://" };
  }
  if (BLOCKED_API_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "Blocked metadata host in MYSHELL_API_URL" };
  }
  const token = (process.env["MYSHELL_API_TOKEN"] ?? process.env["MYSHELL_MCP_TOKEN"] ?? "").trim();
  if (!token) {
    return {
      ok: false,
      error: "MYSHELL_API_TOKEN (or MYSHELL_MCP_TOKEN) is required to call live MyShell operations.",
    };
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const endpoint = basePath.endsWith("/mcp")
    ? `${parsed.origin}${basePath}`
    : `${parsed.origin}${basePath}/mcp`;
  return { ok: true, endpoint, token };
}

export async function callMyShellMcpTool(
  toolName: string,
  toolArgs: Record<string, unknown>,
): Promise<ToolkitToolResult> {
  const cfg = resolveToolkitControlPlaneConfig();
  if (!cfg.ok) {
    return { ok: false, isError: true, text: cfg.error };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const response = await fetch(cfg.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: `tk_${Date.now()}`,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: toolArgs,
        },
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    const payload = (await response.json()) as {
      error?: { message?: string };
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
    };
    if (!response.ok || payload.error) {
      return {
        ok: false,
        isError: true,
        text: payload.error?.message ?? `MyShell API HTTP ${response.status}`,
      };
    }

    const rawText = payload.result?.content?.[0]?.text ?? JSON.stringify(payload.result ?? {});
    const redacted = redactSensitiveOutput(rawText);
    const isErr = Boolean(payload.result?.isError);
    return {
      ok: !isErr,
      isError: isErr,
      redactedCount: redacted.redactedCount,
      text: redacted.text,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to invoke MyShell control plane";
    return { ok: false, isError: true, text: message };
  }
}

export async function executeOperationsTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (name === "backup_database_create") {
    const err = checkAllowedKeys(args, [
      "deviceId",
      "engine",
      "connectionId",
      "targetPath",
      "encryptionRef",
      "retentionCount",
    ]);
    if (err || typeof args["deviceId"] !== "string" || !args["deviceId"].trim()) {
      return { ok: false, isError: true, text: err ?? "deviceId is required" };
    }
    const engineCheck = validateBackupEngine(args["engine"] ?? "sqlite");
    if (!engineCheck.ok) {
      return { ok: false, isError: true, text: engineCheck.reason };
    }
    if (
      typeof args["connectionId"] !== "string" &&
      (typeof args["targetPath"] !== "string" || !args["targetPath"].trim())
    ) {
      return {
        ok: false,
        isError: true,
        text: "Provide connectionId or targetPath for backup_database_create",
      };
    }
    return callMyShellMcpTool("myshell.backup_create", {
      deviceId: args["deviceId"].trim(),
      engine: engineCheck.engine,
      ...(typeof args["connectionId"] === "string" && args["connectionId"].trim()
        ? { connectionId: args["connectionId"].trim() }
        : {}),
      ...(typeof args["targetPath"] === "string" && args["targetPath"].trim()
        ? { targetPath: args["targetPath"].trim() }
        : {}),
      ...(typeof args["encryptionRef"] === "string" && args["encryptionRef"].trim()
        ? { encryptionRef: args["encryptionRef"].trim() }
        : {}),
      ...(typeof args["retentionCount"] === "number" ? { retentionCount: args["retentionCount"] } : {}),
    });
  }

  if (name === "backup_job_schedule") {
    const err = checkAllowedKeys(args, [
      "deviceId",
      "name",
      "engine",
      "connectionId",
      "targetPath",
      "scheduleExpression",
      "encryptionRef",
      "retentionCount",
    ]);
    if (
      err ||
      typeof args["deviceId"] !== "string" ||
      !args["deviceId"].trim() ||
      typeof args["name"] !== "string" ||
      !args["name"].trim()
    ) {
      return { ok: false, isError: true, text: err ?? "deviceId and name are required" };
    }
    const engineCheck = validateBackupEngine(args["engine"] ?? "sqlite");
    if (!engineCheck.ok) {
      return { ok: false, isError: true, text: engineCheck.reason };
    }
    return callMyShellMcpTool("myshell.backup_job_create", {
      deviceId: args["deviceId"].trim(),
      name: args["name"].trim(),
      engine: engineCheck.engine,
      ...(typeof args["connectionId"] === "string" && args["connectionId"].trim()
        ? { connectionId: args["connectionId"].trim() }
        : {}),
      ...(typeof args["targetPath"] === "string" && args["targetPath"].trim()
        ? { targetPath: args["targetPath"].trim() }
        : {}),
      ...(typeof args["scheduleExpression"] === "string" && args["scheduleExpression"].trim()
        ? { scheduleExpression: args["scheduleExpression"].trim() }
        : {}),
      ...(typeof args["encryptionRef"] === "string" && args["encryptionRef"].trim()
        ? { encryptionRef: args["encryptionRef"].trim() }
        : {}),
      ...(typeof args["retentionCount"] === "number" ? { retentionCount: args["retentionCount"] } : {}),
    });
  }

  if (name === "tunnel_forward_open") {
    const err = checkAllowedKeys(args, ["deviceId", "localPort", "remotePort", "ttlMinutes"]);
    if (err || typeof args["deviceId"] !== "string" || !args["deviceId"].trim()) {
      return { ok: false, isError: true, text: err ?? "deviceId is required" };
    }
    const localCheck = validateTunnelPort(args["localPort"] ?? 0, { allowEphemeralZero: true });
    if (!localCheck.ok) {
      return { ok: false, isError: true, text: localCheck.reason };
    }
    const remoteCheck = validateTunnelPort(args["remotePort"], { allowEphemeralZero: false });
    if (!remoteCheck.ok) {
      return { ok: false, isError: true, text: remoteCheck.reason };
    }
    const ttlCheck = validateTunnelTtlMinutes(args["ttlMinutes"], 15);
    if (!ttlCheck.ok) {
      return { ok: false, isError: true, text: ttlCheck.reason };
    }
    return callMyShellMcpTool("myshell.tunnel_open", {
      deviceId: args["deviceId"].trim(),
      localPort: localCheck.port,
      remotePort: remoteCheck.port,
      ttlMinutes: ttlCheck.ttlMinutes,
    });
  }

  if (name === "tunnel_forward_close") {
    const err = checkAllowedKeys(args, ["tunnelId"]);
    if (err || typeof args["tunnelId"] !== "string" || !args["tunnelId"].trim()) {
      return { ok: false, isError: true, text: err ?? "tunnelId is required" };
    }
    return callMyShellMcpTool("myshell.tunnel_close", {
      tunnelId: args["tunnelId"].trim(),
    });
  }

  return null;
}
