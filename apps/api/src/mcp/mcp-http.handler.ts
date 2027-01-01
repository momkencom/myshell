import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type {
  McpGatewayRecord,
  OperationRisk,
  ScheduleKind,
  SecretScope,
  TrustLevel,
} from "@myshell/contracts";
import {
  executeToolkitTool,
  STANDALONE_TOOLKIT_TOOL_DEFINITIONS,
} from "@myshell/mcp-toolkit";
import {
  isMcpReadOnlyMode,
  MCP_SUITE_SCOPES,
  TERMALIN_MCP_PARITY_CATALOG,
  type TermalinParityToolSpec,
} from "@myshell/security";
import type { MyShellStore } from "../store/myshell.store.js";
import {
  getDiscoveredMcpToolForExecution,
  getMcpGatewayBySlug,
  listDeviceTaskRuns,
  listDiscoveredAssets,
  listEnabledRemoteReadOnlyMcpTools,
  listEnabledRemoteWriteMcpTools,
  listMcpServers,
  recordMcpGatewayLog,
} from "@myshell/database";
import { searchCatalogTools } from "@myshell/security";
import { consumeUserQuota } from "../services/subscriptions.js";
import { runGatewayFirewall } from "./gateway-firewall.service.js";
import { executeRemoteMcpTool } from "./mcp-registry.service.js";
import { executeMcpSuiteTool, type McpSuiteStore } from "./mcp-suite-executor.js";
import {
  ROUTER_META_TOOLS,
  ROUTER_META_TOOL_NAMES,
  runSafeWorkbenchTransform,
} from "./mcp-router-tools.js";
import {
  getUiResourceMeta,
  MYSHELL_UI_RESOURCES,
  TOOL_UI_TEMPLATE_MAP,
} from "./mcp-apps-ui.js";
import { MYSHELL_BUNDLED_SKILLS } from "./openai-plugin-pack.js";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_HTTP_SESSIONS = 500;
const HTTP_SESSION_TTL_MS = 30 * 60 * 1000;
const SSE_HEARTBEAT_MS = 20_000;
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);

interface McpHttpSession {
  userUid: string;
  tokenId: string | undefined;
  protocolVersion: string;
  lastSeenAt: number;
  sseClients: Set<Response>;
}

const activeHttpSessions = new Map<string, McpHttpSession>();

function pruneHttpSessions(): void {
  const cutoff = Date.now() - HTTP_SESSION_TTL_MS;
  for (const [sid, session] of activeHttpSessions.entries()) {
    if (session.lastSeenAt < cutoff) {
      for (const client of session.sseClients) client.end();
      activeHttpSessions.delete(sid);
    }
  }
  while (activeHttpSessions.size > MAX_HTTP_SESSIONS) {
    const oldestKey = activeHttpSessions.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldest = activeHttpSessions.get(oldestKey);
    if (oldest) {
      for (const client of oldest.sseClients) client.end();
    }
    activeHttpSessions.delete(oldestKey);
  }
}

export const MCP_SUPPORTED_SCOPES = MCP_SUITE_SCOPES;

type VerifiedMcpToken = Awaited<ReturnType<MyShellStore["verifyMcpToken"]>>;
type McpStore = Pick<MyShellStore, "verifyMcpToken" | "listDevices" | "getDevice"> &
  McpSuiteStore &
  Partial<
    Pick<
      MyShellStore,
      | "listJobs"
      | "getOverview"
      | "listServiceConnections"
      | "listVaultSecrets"
      | "createSecretRequest"
      | "createManualApprovalRequest"
      | "listSchedules"
      | "createSchedule"
      | "invokeServiceConnection"
      | "relay"
      | "getDecryptedVaultSecret"
      | "getDecryptedVaultSecretByPath"
    >
  >;
type JsonRpcRequest = { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: unknown };

export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

interface ToolEntry {
  scope: (typeof MCP_SUPPORTED_SCOPES)[number];
  offInReadOnly?: boolean;
  definition: {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    annotations?: McpToolAnnotations;
    _meta?: Record<string, unknown>;
  };
}

const CORE_TOOL_META: Record<
  string,
  { effect: "read" | "change"; risk: OperationRisk; idempotent?: boolean; openWorld?: boolean }
> = {
  "myshell.list_devices": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.get_device": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.get_device_metrics": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.get_account_limits": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.list_jobs": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.get_job": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.list_mcp_connections": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.list_discovered_assets": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.list_device_task_runs": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.list_vault_refs": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.request_secret": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.request_approval": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.list_schedules": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.propose_schedule": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.backup_verify": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.backup_job_run": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.tunnel_status": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "command_exec": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.command_exec": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "command_exec_many": { effect: "change", risk: "destructive", idempotent: false, openWorld: false },
  "myshell.command_exec_many": { effect: "change", risk: "destructive", idempotent: false, openWorld: false },
  "myshell.cli_exec": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.sandbox_run": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "myshell.desktop_type_secret": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "skills_list": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.skills_list": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "skills_load": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.skills_load": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "skills_install": { effect: "change", risk: "write", idempotent: true, openWorld: true },
  "myshell.skills_install": { effect: "change", risk: "write", idempotent: true, openWorld: true },
  "skills_uninstall": { effect: "change", risk: "destructive", idempotent: true, openWorld: false },
  "myshell.skills_uninstall": { effect: "change", risk: "destructive", idempotent: true, openWorld: false },
  "skills_check_updates": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "myshell.skills_check_updates": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "skills_update": { effect: "change", risk: "write", idempotent: false, openWorld: true },
  "myshell.skills_update": { effect: "change", risk: "write", idempotent: false, openWorld: true },
  "skills_search": { effect: "read", risk: "read", idempotent: true, openWorld: true },
  "myshell.skills_search": { effect: "read", risk: "read", idempotent: true, openWorld: true },
  "run_command": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "start_process": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "interact_with_process": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "read_process_output": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "list_sessions": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "force_terminate": { effect: "change", risk: "destructive", idempotent: true, openWorld: false },
  "list_processes": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "read_file": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "read_multiple_files": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "write_file": { effect: "change", risk: "write", idempotent: true, openWorld: false },
  "edit_block": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "move_file": { effect: "change", risk: "write", idempotent: false, openWorld: false },
  "create_directory": { effect: "change", risk: "write", idempotent: true, openWorld: false },
  "list_directory": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "get_file_info": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "download_file": { effect: "change", risk: "write", idempotent: true, openWorld: true },
  "open_file": { effect: "read", risk: "read", idempotent: true, openWorld: true },
  "search_files": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "start_search": { effect: "read", risk: "read", idempotent: false, openWorld: false },
  "get_more_search_results": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "stop_search": { effect: "read", risk: "read", idempotent: true, openWorld: false },
  "list_devices": { effect: "read", risk: "read", idempotent: true, openWorld: false },
};

const IDEMPOTENT_CHANGE_TOOLS = new Set([
  "myshell.job_stop",
  "myshell.files_mkdir",
  "myshell.files_delete",
  "myshell.session_close",
  "myshell.session_stop",
  "myshell.tunnel_close",
  "myshell.web_link_update",
  "myshell.web_link_delete",
]);

function formatToolTitle(name: string): string {
  const cleaned = name.replace(/^myshell\./, "").replace(/^(util|data|time|net|ops)_/, "$1 ");
  return cleaned
    .split(/[._\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function buildToolAnnotations(
  name: string,
  meta: { effect: "read" | "change"; risk: OperationRisk; category?: string; openWorld?: boolean; idempotent?: boolean },
): McpToolAnnotations {
  const readOnlyHint = meta.effect === "read";
  const destructiveHint = !readOnlyHint && meta.risk === "destructive";
  const idempotentHint =
    meta.idempotent ?? (readOnlyHint || IDEMPOTENT_CHANGE_TOOLS.has(name));
  const openWorldHint =
    meta.openWorld ??
    (name.startsWith("net_") ||
      meta.category === "web_links" ||
      meta.category === "desktop" ||
      name === "myshell.checks_list" ||
      name === "myshell.account_checks_list");

  return {
    title: formatToolTitle(name),
    readOnlyHint,
    destructiveHint,
    idempotentHint,
    openWorldHint,
  };
}

const TOOL_CATALOG: ToolEntry[] = [
  {
    scope: "devices:read",
    definition: {
      name: "myshell.list_devices",
      description: "List devices owned by the authenticated MyShell workspace. Returns only non-secret device metadata.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    scope: "devices:read",
    definition: {
      name: "myshell.get_device",
      description: "Get non-secret status and metadata for one device owned by the authenticated MyShell workspace.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", minLength: 1, maxLength: 128 } },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "metrics:read",
    definition: {
      name: "myshell.get_device_metrics",
      description: "Get read-only CPU, RAM, disk, and uptime telemetry for a workspace device.",
      inputSchema: {
        type: "object",
        properties: { deviceId: { type: "string", minLength: 1, maxLength: 128 } },
        required: ["deviceId"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "metrics:read",
    definition: {
      name: "myshell.get_account_limits",
      description: "Get read-only workspace counts, pending approvals, secret requests, and schedule awaiting-confirmation counters.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    scope: "connections:read",
    definition: {
      name: "myshell.list_discovered_assets",
      description: "List locally discovered MCP servers (HTTP & stdio), SKILL.md modules, and CLI tools reported by agent-go. Items stay pending until approved by the workspace owner.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", maxLength: 128 },
          kind: { type: "string", enum: ["mcp_http", "mcp_stdio", "skill", "cli"] },
          status: { type: "string", enum: ["pending", "approved", "rejected", "disabled"] },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: {
          assets: { type: "array", items: { type: "object" } },
          total: { type: "integer" },
          pendingCount: { type: "integer" },
        },
      },
    },
  },
  {
    scope: "metrics:read",
    definition: {
      name: "myshell.list_device_task_runs",
      description: "List recent scheduled toolchain, MCP config validation, disk headroom, and agent health check runs recorded in client devices' local embedded databases.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", maxLength: 128 },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: {
          taskRuns: { type: "array", items: { type: "object" } },
          total: { type: "integer" },
        },
      },
    },
  },
  {
    scope: "jobs:read",
    definition: {
      name: "myshell.list_jobs",
      description: "List recent jobs in the workspace with status and actor attribution.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", maxLength: 128 },
          status: { type: "string", enum: ["queued", "running", "completed", "failed", "cancelled"] },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "jobs:read",
    definition: {
      name: "myshell.get_job",
      description: "Get read-only details and output status for a single workspace job.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", minLength: 1, maxLength: 128 },
          jobId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "connections:read",
    definition: {
      name: "myshell.list_mcp_connections",
      description: "Discover manually configured MCP connections and their allowlisted tool names (never tokens or secrets).",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    scope: "vault:metadata",
    definition: {
      name: "myshell.list_vault_refs",
      description: "List path-scoped Vault secret metadata (paths, versions, scopes, device allowlists). Never returns secret values.",
      inputSchema: {
        type: "object",
        properties: { prefix: { type: "string", maxLength: 128 } },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "secrets:request",
    definition: {
      name: "myshell.request_secret",
      description: "Create a secret-entry request and return a clickable web link so the user can enter credentials in the browser instead of chat.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 128 },
          path: { type: "string", maxLength: 160 },
          description: { type: "string", maxLength: 280 },
          scope: { type: "string", enum: ["workspace", "device", "service"] },
          allowedDeviceIds: { type: "array", items: { type: "string" } },
          isOneTime: { type: "boolean" },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "approvals:request",
    definition: {
      name: "myshell.request_approval",
      description: "Create a human-in-the-loop approval request and return a clickable web approval link directly in chat output where the owner can allow once, for 1 hour, always per device, or reject. Always display the returned link verbatim to the user.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          toolName: { type: "string", minLength: 1, maxLength: 128 },
          risk: { type: "string", enum: ["read", "write", "destructive", "privileged"] },
          command: { type: "string", maxLength: 280 },
          path: { type: "string", maxLength: 280 },
          reason: { type: "string", maxLength: 280 },
        },
        required: ["deviceId", "toolName"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "schedules:read",
    definition: {
      name: "myshell.list_schedules",
      description: "List workspace schedules, including paused schedules awaiting human confirmation.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    scope: "schedules:propose",
    definition: {
      name: "myshell.propose_schedule",
      description: "Propose a recurring cron/interval schedule strictly paused until a human confirms it in the MyShell dashboard.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 128 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          toolName: { type: "string", minLength: 1, maxLength: 128 },
          risk: { type: "string", enum: ["read", "write", "destructive", "privileged"] },
          kind: { type: "string", enum: ["cron", "interval"] },
          expression: { type: "string", minLength: 1, maxLength: 64 },
          timezone: { type: "string", maxLength: 64 },
          command: { type: "string", maxLength: 280 },
          path: { type: "string", maxLength: 280 },
          summary: { type: "string", maxLength: 280 },
          secretRefs: { type: "array", items: { type: "string" } },
        },
        required: ["name", "deviceId", "toolName", "kind", "expression"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "backups:read",
    definition: {
      name: "myshell.backup_verify",
      description:
        "Cryptographically verify an encrypted backup archive via the connected device agent (SHA-256 checksum & AES-256-GCM auth tag).",
      inputSchema: {
        type: "object",
        properties: {
          archiveId: { type: "string", minLength: 1, maxLength: 128 },
          id: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "backups:control",
    definition: {
      name: "myshell.backup_job_run",
      description:
        "Run an owner-confirmed automated backup job immediately on its connected MyShell device and apply retention pruning.",
      inputSchema: {
        type: "object",
        properties: {
          jobId: { type: "string", minLength: 1, maxLength: 128 },
          id: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "tunnels:control",
    definition: {
      name: "myshell.tunnel_status",
      description:
        "Inspect live loopback tunnel runtime metrics (assigned local port, active connections, forwarded bytes, TTL countdown) and optionally TCP-probe the target.",
      inputSchema: {
        type: "object",
        properties: {
          tunnelId: { type: "string", minLength: 1, maxLength: 128 },
          id: { type: "string", minLength: 1, maxLength: 128 },
          probe: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "command_exec",
      description:
        "Execute a CLI command on an enrolled MyShell device over its live WebSocket tunnel (enforces device policy, blockedCommands, allowedPaths cwd, and trust gates).",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
        },
        required: ["deviceId", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "myshell.command_exec",
      description:
        "Execute a CLI command on an enrolled MyShell device over its live WebSocket tunnel (enforces device policy, blockedCommands, allowedPaths cwd, and trust gates).",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
        },
        required: ["deviceId", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "command_exec_many",
      description:
        "Broadcast one CLI command across up to 10 enrolled MyShell devices with per-device policy, optional cwd, and trust checks.",
      inputSchema: {
        type: "object",
        properties: {
          deviceIds: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 128 },
            minItems: 1,
            maxItems: 10,
          },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
        },
        required: ["deviceIds", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "myshell.command_exec_many",
      description:
        "Broadcast one CLI command across up to 10 enrolled MyShell devices with per-device policy, optional cwd, and trust checks.",
      inputSchema: {
        type: "object",
        properties: {
          deviceIds: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 128 },
            minItems: 1,
            maxItems: 10,
          },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
        },
        required: ["deviceIds", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "myshell.cli_exec",
      description:
        "Execute a full-access or allowlist-gated CLI command on a connected MyShell device with optional cwd confinement.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
        },
        required: ["deviceId", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "commands:exec",
    definition: {
      name: "myshell.sandbox_run",
      description:
        "Execute a script or command inside an ephemeral, isolated Docker container (--rm, read-only rootfs, network disabled by default) on a connected device, with optional blind vaultEnv secret injection.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
          command: { type: "string", minLength: 1, maxLength: 4096 },
          image: { type: "string", minLength: 1, maxLength: 160 },
          timeoutSeconds: { type: "number", minimum: 5, maximum: 120 },
          memoryMb: { type: "number", minimum: 64, maximum: 1024 },
          allowNetwork: { type: "boolean" },
          vaultEnv: {
            type: "object",
            additionalProperties: { type: "string", maxLength: 160 },
          },
        },
        required: ["deviceId", "command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "desktop:control",
    definition: {
      name: "myshell.desktop_type_secret",
      description:
        "Blindly type a Vault secret into a remote desktop/browser input selector without ever exposing the plaintext secret in model context or audit logs.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", minLength: 1, maxLength: 128 },
          selector: { type: "string", minLength: 1, maxLength: 512 },
          secretRef: {
            type: "string",
            minLength: 1,
            maxLength: 160,
            description: "Vault path (vault:/prod/password) or secret ID.",
          },
        },
        required: ["sessionId", "selector", "secretRef"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "skills_list",
      description:
        "List installed Agent Skills in ~/.agents/skills on a connected MyShell device (names, descriptions, files, and metadata).",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "myshell.skills_list",
      description:
        "List installed Agent Skills in ~/.agents/skills on a connected MyShell device (names, descriptions, files, and metadata).",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "skills_load",
      description:
        "Load a specific Agent Skill's SKILL.md instructions (or a relative script/reference file) from ~/.agents/skills into LLM context.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          skillName: { type: "string", minLength: 1, maxLength: 80 },
          file: { type: "string", minLength: 1, maxLength: 160 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "myshell.skills_load",
      description:
        "Load a specific Agent Skill's SKILL.md instructions (or a relative script/reference file) from ~/.agents/skills into LLM context.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          skillName: { type: "string", minLength: 1, maxLength: 80 },
          file: { type: "string", minLength: 1, maxLength: 160 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "skills_install",
      description:
        "Install or update an Agent Skill into ~/.agents/skills from Markdown content, a file map, a validated HTTPS/github: source URL, or via npx skills add <source>.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          description: { type: "string", maxLength: 280 },
          content: { type: "string" },
          files: {
            type: "object",
            additionalProperties: { type: "string" },
          },
          source: { type: "string", minLength: 1, maxLength: 200 },
          sourceUrl: { type: "string", minLength: 8, maxLength: 1024 },
          useCli: { type: "boolean" },
          overwrite: { type: "boolean" },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "myshell.skills_install",
      description:
        "Install or update an Agent Skill into ~/.agents/skills from Markdown content, a file map, a validated HTTPS/github: source URL, or via npx skills add <source>.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          description: { type: "string", maxLength: 280 },
          content: { type: "string" },
          files: {
            type: "object",
            additionalProperties: { type: "string" },
          },
          source: { type: "string", minLength: 1, maxLength: 200 },
          sourceUrl: { type: "string", minLength: 8, maxLength: 1024 },
          useCli: { type: "boolean" },
          overwrite: { type: "boolean" },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "skills_uninstall",
      description:
        "Remove an installed Agent Skill directory from ~/.agents/skills on a connected MyShell device.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "myshell.skills_uninstall",
      description:
        "Remove an installed Agent Skill directory from ~/.agents/skills on a connected MyShell device.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "skills_check_updates",
      description:
        "Check for updates across installed Agent Skills using npx skills check or git commit hashes.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "myshell.skills_check_updates",
      description:
        "Check for updates across installed Agent Skills using npx skills check or git commit hashes.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "skills_update",
      description:
        "Update installed Agent Skills on a device using npx skills update or native fallback.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          source: { type: "string", minLength: 1, maxLength: 200 },
          sourceUrl: { type: "string", minLength: 8, maxLength: 1024 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    definition: {
      name: "myshell.skills_update",
      description:
        "Update installed Agent Skills on a device using npx skills update or native fallback.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          source: { type: "string", minLength: 1, maxLength: 200 },
          sourceUrl: { type: "string", minLength: 8, maxLength: 1024 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "skills_search",
      description:
        "Search or list discoverable AI agent skills from the skills.sh public catalog.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: 100 },
          q: { type: "string", maxLength: 100 },
          page: { type: "number", minimum: 0 },
          limit: { type: "number", minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    definition: {
      name: "myshell.skills_search",
      description:
        "Search or list discoverable AI agent skills from the skills.sh public catalog.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: 100 },
          q: { type: "string", maxLength: 100 },
          page: { type: "number", minimum: 0 },
          limit: { type: "number", minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
      },
    },
  },
  // ── 22 Paired-Computer Tools (with --readonly mode support) ────────────────
  {
    scope: "commands:exec",
    offInReadOnly: true,
    definition: {
      name: "run_command",
      description: "Run a command on a paired computer and get its output. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "sessions:control",
    offInReadOnly: true,
    definition: {
      name: "start_process",
      description:
        "Start a program that keeps running on a paired computer, such as a dev server, Python, Node, or ssh session. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          command: { type: "string", minLength: 1, maxLength: 4096 },
          cwd: { type: "string", minLength: 1, maxLength: 512 },
          timeoutMs: { type: "number", minimum: 100, maximum: 15000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["command"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "sessions:control",
    offInReadOnly: true,
    definition: {
      name: "interact_with_process",
      description:
        "Type input into a running program started by start_process and see what it answers. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", minLength: 1, maxLength: 128 },
          pid: { type: "number", minimum: 1 },
          input: { type: "string", maxLength: 16384 },
          text: { type: "string", maxLength: 16384 },
          timeoutMs: { type: "number", minimum: 100, maximum: 15000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "sessions:control",
    offInReadOnly: false,
    definition: {
      name: "read_process_output",
      description: "See what a running program started on a paired computer has printed since you last looked.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", minLength: 1, maxLength: 128 },
          pid: { type: "number", minimum: 1 },
          timeoutMs: { type: "number", minimum: 50, maximum: 10000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "sessions:control",
    offInReadOnly: false,
    definition: {
      name: "list_sessions",
      description: "List the programs MyShell started on a paired computer and whether they are still running.",
      inputSchema: {
        type: "object",
        properties: {
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "sessions:control",
    offInReadOnly: true,
    definition: {
      name: "force_terminate",
      description: "Stop a program MyShell started on a paired computer. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", minLength: 1, maxLength: 128 },
          pid: { type: "number", minimum: 1 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "monitoring:read",
    offInReadOnly: false,
    definition: {
      name: "list_processes",
      description: "Show the programs running on the paired computer, busiest first.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "number", minimum: 1, maximum: 200 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "read_file",
      description: "Read a text file from a paired computer (supports optional line offset and length).",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          offset: { type: "number" },
          length: { type: "number", minimum: 1, maximum: 2000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "read_multiple_files",
      description: "Read up to 20 text files in one go on a paired computer.",
      inputSchema: {
        type: "object",
        properties: {
          paths: {
            type: "array",
            items: { type: "string", minLength: 1, maxLength: 512 },
            minItems: 1,
            maxItems: 20,
          },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["paths"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    offInReadOnly: true,
    definition: {
      name: "write_file",
      description: "Create, overwrite, or add to a file on a paired computer. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          content: { type: "string" },
          mode: { type: "string", enum: ["rewrite", "append"] },
          append: { type: "boolean" },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    offInReadOnly: true,
    definition: {
      name: "edit_block",
      description: "Replace exact text inside a file on a paired computer. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          oldText: { type: "string", minLength: 1 },
          newText: { type: "string" },
          old_string: { type: "string", minLength: 1 },
          new_string: { type: "string" },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    offInReadOnly: true,
    definition: {
      name: "move_file",
      description: "Move or rename a file or folder on a paired computer. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", minLength: 1, maxLength: 512 },
          path: { type: "string", minLength: 1, maxLength: 512 },
          destination: { type: "string", minLength: 1, maxLength: 512 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["destination"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    offInReadOnly: true,
    definition: {
      name: "create_directory",
      description: "Create a folder on a paired computer. Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "list_directory",
      description: "List what is inside a folder on a paired computer, with optional recursive depth up to 10.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          depth: { type: "number", minimum: 1, maximum: 10 },
          limit: { type: "number", minimum: 1, maximum: 2000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "get_file_info",
      description: "Show a file's size, dates, and permissions on a paired computer.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:write",
    offInReadOnly: true,
    definition: {
      name: "download_file",
      description:
        "Download a file from any HTTP or HTTPS URL and save it to the paired computer (up to 500 MB). Off in read-only mode.",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", minLength: 8, maxLength: 2048 },
          path: { type: "string", minLength: 1, maxLength: 512 },
          destination: { type: "string", minLength: 1, maxLength: 512 },
          maxBytes: { type: "number", minimum: 1, maximum: 524288000 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "open_file",
      description: "Open a file or URL in the paired computer's default application.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          url: { type: "string", minLength: 8, maxLength: 2048 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "search_files",
      description: "Quick search by file name or by text inside files on a paired computer.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1, maxLength: 512 },
          pattern: { type: "string", minLength: 1, maxLength: 256 },
          query: { type: "string", minLength: 1, maxLength: 256 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "start_search",
      description: "Start a bigger search in the background with filters on a paired computer.",
      inputSchema: {
        type: "object",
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
        required: ["pattern"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "get_more_search_results",
      description: "Read the next page of results of a background search started by start_search.",
      inputSchema: {
        type: "object",
        properties: {
          searchId: { type: "string", minLength: 1, maxLength: 128 },
          offset: { type: "number", minimum: 0 },
          length: { type: "number", minimum: 1, maximum: 500 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["searchId"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "files:read",
    offInReadOnly: false,
    definition: {
      name: "stop_search",
      description: "Stop a background search that is still running on a paired computer.",
      inputSchema: {
        type: "object",
        properties: {
          searchId: { type: "string", minLength: 1, maxLength: 128 },
          deviceId: { type: "string", minLength: 1, maxLength: 128 },
        },
        required: ["searchId"],
        additionalProperties: false,
      },
    },
  },
  {
    scope: "devices:read",
    offInReadOnly: false,
    definition: {
      name: "list_devices",
      description: "List the computers paired to your account and whether they are online.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const CORE_TOOL_NAMES = new Set(TOOL_CATALOG.map((entry) => entry.definition.name));

function buildSuiteToolSchema(spec: TermalinParityToolSpec): Record<string, unknown> {
  const name = spec.myshellName;
  const obj = (
    properties: Record<string, unknown>,
    required?: string[],
  ): Record<string, unknown> => ({
    type: "object",
    properties,
    ...(required && required.length > 0 ? { required } : {}),
    additionalProperties: false,
  });

  if (name === "myshell.generate_password") {
    return obj({
      length: { type: "number", minimum: 12, maximum: 128 },
      includeSymbols: { type: "boolean" },
    });
  }

  // Commands
  if (name === "myshell.device_exec" || name === "myshell.terminal_run") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
      },
      ["deviceId", "command"],
    );
  }
  if (name === "myshell.device_exec_many" || name === "myshell.terminal_run_many") {
    return obj(
      {
        deviceIds: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 128 },
          minItems: 1,
          maxItems: 10,
        },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
      },
      ["deviceIds", "command"],
    );
  }

  // Background jobs
  if (name === "myshell.job_start") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", minLength: 1, maxLength: 4096 },
        cwd: { type: "string", minLength: 1, maxLength: 512 },
        summary: { type: "string", maxLength: 280 },
      },
      ["deviceId", "command"],
    );
  }
  if (name === "myshell.job_stop") {
    return obj({
      jobId: { type: "string", minLength: 1, maxLength: 128 },
      id: { type: "string", minLength: 1, maxLength: 128 },
    });
  }

  // Monitoring & account mirrors
  if (name === "myshell.metrics_history" || name === "myshell.account_server_metrics") {
    return obj({
      deviceId: { type: "string", maxLength: 128 },
      limit: { type: "number", minimum: 1, maximum: 200 },
    });
  }
  if (name === "myshell.alerts_list" || name === "myshell.account_alerts_list") {
    return obj({
      status: { type: "string", maxLength: 64 },
    });
  }
  if (name === "myshell.updates_list" || name === "myshell.account_updates_list") {
    return obj({
      deviceId: { type: "string", minLength: 1, maxLength: 128 },
      refresh: { type: "boolean" },
    });
  }
  if (
    name === "myshell.checks_list" ||
    name === "myshell.account_checks_list" ||
    name === "myshell.account_cron_list" ||
    name === "myshell.account_hosts_list" ||
    name === "myshell.terminal_hosts" ||
    name === "myshell.costs_summary" ||
    name === "myshell.account_costs_summary" ||
    name === "myshell.data_list" ||
    name === "myshell.session_list" ||
    name === "myshell.terminal_sessions" ||
    name === "myshell.tunnel_list" ||
    name === "myshell.web_link_list" ||
    name === "myshell.backup_list" ||
    name === "myshell.account_backup_list" ||
    name === "myshell.desktop_list"
  ) {
    return obj({});
  }

  // Logs & history
  if (name === "myshell.logs_search") {
    return obj({
      query: { type: "string", maxLength: 256 },
      deviceIds: {
        type: "array",
        items: { type: "string", minLength: 1, maxLength: 128 },
        maxItems: 10,
      },
      limit: { type: "number", minimum: 1, maximum: 200 },
    });
  }
  if (name === "myshell.mcp_history") {
    return obj({
      limit: { type: "number", minimum: 1, maximum: 200 },
    });
  }

  // Confined files
  if (name === "myshell.file_search") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        query: { type: "string", minLength: 1, maxLength: 256 },
      },
      ["deviceId", "path", "query"],
    );
  }
  if (
    name === "myshell.files_list" ||
    name === "myshell.files_get" ||
    name === "myshell.files_read" ||
    name === "myshell.files_mkdir" ||
    name === "myshell.files_delete"
  ) {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
      },
      ["deviceId", "path"],
    );
  }
  if (name === "myshell.files_write" || name === "myshell.files_put") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        content: { type: "string" },
      },
      ["deviceId", "path", "content"],
    );
  }
  if (name === "myshell.files_edit") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        oldText: { type: "string", minLength: 1 },
        newText: { type: "string" },
      },
      ["deviceId", "path", "oldText", "newText"],
    );
  }
  if (name === "myshell.files_rename") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        path: { type: "string", minLength: 1, maxLength: 512 },
        destination: { type: "string", minLength: 1, maxLength: 512 },
      },
      ["deviceId", "path", "destination"],
    );
  }

  // Read-only databases
  if (name === "myshell.data_query") {
    return obj(
      {
        connectionId: { type: "string", maxLength: 128 },
        sql: { type: "string", minLength: 1, maxLength: 4096 },
        explain: { type: "boolean" },
      },
      ["sql"],
    );
  }
  if (name === "myshell.data_schema") {
    return obj(
      {
        connectionId: { type: "string", maxLength: 128 },
        schema: { type: "string", maxLength: 128 },
        table: { type: "string", minLength: 1, maxLength: 128 },
      },
      ["table"],
    );
  }
  if (name === "myshell.data_tables") {
    return obj({
      connectionId: { type: "string", maxLength: 128 },
      schema: { type: "string", maxLength: 128 },
    });
  }

  // Sessions & console tabs
  if (
    name === "myshell.session_open" ||
    name === "myshell.session_start" ||
    name === "myshell.terminal_open"
  ) {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        program: { type: "string", maxLength: 48 },
        label: { type: "string", maxLength: 100 },
      },
      ["deviceId"],
    );
  }
  if (name === "myshell.session_exec" || name === "myshell.session_send") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        command: { type: "string", maxLength: 4096 },
        input: { type: "string", maxLength: 4096 },
      },
      ["sessionId"],
    );
  }
  if (
    name === "myshell.session_read" ||
    name === "myshell.session_close" ||
    name === "myshell.session_stop"
  ) {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
      },
      ["sessionId"],
    );
  }

  // Tunnels
  if (name === "myshell.tunnel_open") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        remotePort: {
          type: "number",
          minimum: 1024,
          maximum: 65535,
          description: "Target loopback port on the device (1024–65535; privileged ports blocked).",
        },
        localPort: {
          anyOf: [
            { type: "number", const: 0 },
            { type: "number", minimum: 1024, maximum: 65535 },
          ],
          description: "Local loopback port bound on 127.0.0.1 (0 for ephemeral, or 1024–65535).",
        },
        remoteHost: { type: "string", maxLength: 128 },
        ttlMinutes: { type: "number", minimum: 1, maximum: 240 },
        protocol: { type: "string", maxLength: 32 },
      },
      ["deviceId", "remotePort"],
    );
  }
  if (name === "myshell.tunnel_close") {
    return obj({
      tunnelId: { type: "string", minLength: 1, maxLength: 128 },
      id: { type: "string", minLength: 1, maxLength: 128 },
    });
  }

  // Internal web links
  if (name === "myshell.web_link_create") {
    return obj(
      {
        name: { type: "string", minLength: 1, maxLength: 120 },
        url: { type: "string", minLength: 1, maxLength: 2048 },
        deviceId: { type: "string", maxLength: 128 },
        category: { type: "string", maxLength: 48 },
        notes: { type: "string", maxLength: 400 },
      },
      ["name", "url"],
    );
  }
  if (name === "myshell.web_link_update") {
    return obj(
      {
        id: { type: "string", minLength: 1, maxLength: 128 },
        deviceId: { type: ["string", "null"], maxLength: 128 },
        name: { type: "string", maxLength: 120 },
        url: { type: "string", maxLength: 2048 },
        category: { type: "string", maxLength: 48 },
        notes: { type: "string", maxLength: 400 },
      },
      ["id"],
    );
  }
  if (name === "myshell.web_link_delete") {
    return obj(
      {
        id: { type: "string", minLength: 1, maxLength: 128 },
      },
      ["id"],
    );
  }

  // Backups
  if (name === "myshell.backup_job_create") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        name: { type: "string", minLength: 1, maxLength: 120 },
        engine: { type: "string", enum: ["filesystem", "sqlite", "postgres", "mysql"] },
        connectionId: { type: "string", maxLength: 128 },
        targetPath: { type: "string", maxLength: 300 },
        scheduleExpression: { type: "string", maxLength: 64 },
        encryptionRef: { type: "string", maxLength: 160 },
        retentionCount: { type: "number", minimum: 1, maximum: 90 },
      },
      ["deviceId", "name"],
    );
  }
  if (name === "myshell.backup_create") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        engine: { type: "string", enum: ["filesystem", "sqlite", "postgres", "mysql"] },
        connectionId: { type: "string", maxLength: 128 },
        targetPath: { type: "string", maxLength: 300 },
        jobId: { type: "string", maxLength: 128 },
        encryptionRef: { type: "string", maxLength: 160 },
        retentionCount: { type: "number", minimum: 1, maximum: 90 },
      },
      ["deviceId"],
    );
  }

  // Remote desktop
  if (name === "myshell.desktop_open") {
    return obj(
      {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
        url: { type: "string", maxLength: 2048 },
        label: { type: "string", maxLength: 100 },
        width: { type: "number", minimum: 320, maximum: 3840 },
        height: { type: "number", minimum: 240, maximum: 2160 },
      },
      ["deviceId"],
    );
  }
  if (name === "myshell.desktop_screenshot") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        url: { type: "string", maxLength: 2048 },
      },
      ["sessionId"],
    );
  }
  if (name === "myshell.desktop_wait") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        timeoutMs: { type: "number", minimum: 100, maximum: 5000 },
      },
      ["sessionId"],
    );
  }
  if (name === "myshell.desktop_click") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        x: { type: "number", minimum: 0, maximum: 7680 },
        y: { type: "number", minimum: 0, maximum: 4320 },
        selector: { type: "string", maxLength: 512 },
      },
      ["sessionId"],
    );
  }
  if (name === "myshell.desktop_move") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        x: { type: "number", minimum: 0, maximum: 7680 },
        y: { type: "number", minimum: 0, maximum: 4320 },
      },
      ["sessionId", "x", "y"],
    );
  }
  if (name === "myshell.desktop_type") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        text: { type: "string", maxLength: 1000 },
        selector: { type: "string", maxLength: 512 },
      },
      ["sessionId", "text"],
    );
  }
  if (name === "myshell.desktop_key") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        key: { type: "string", minLength: 1, maxLength: 64 },
      },
      ["sessionId", "key"],
    );
  }
  if (name === "myshell.desktop_scroll") {
    return obj(
      {
        sessionId: { type: "string", minLength: 1, maxLength: 128 },
        deltaY: { type: "number", minimum: -4000, maximum: 4000 },
        x: { type: "number", minimum: 0, maximum: 7680 },
        y: { type: "number", minimum: 0, maximum: 4320 },
      },
      ["sessionId", "deltaY"],
    );
  }

  return obj({});
}

for (const entry of TOOL_CATALOG) {
  const coreMeta = CORE_TOOL_META[entry.definition.name] ?? { effect: "read", risk: "read" as const };
  entry.definition.annotations = buildToolAnnotations(entry.definition.name, coreMeta);
  const uiSpec = TOOL_UI_TEMPLATE_MAP[entry.definition.name];
  if (uiSpec) {
    entry.definition._meta = {
      "openai/outputTemplate": uiSpec.uri,
      "openai/toolInvocation/invoking": uiSpec.invoking,
      "openai/toolInvocation/invoked": uiSpec.invoked,
      "openai/widgetAccessible": true,
      ui: {
        resourceUri: uiSpec.uri,
      },
    };
  }
}

for (const spec of TERMALIN_MCP_PARITY_CATALOG) {
  if (CORE_TOOL_NAMES.has(spec.myshellName)) continue;
  TOOL_CATALOG.push({
    scope: spec.scope,
    definition: {
      name: spec.myshellName,
      description: `${spec.description} (Termalin parity: ${spec.termalinName}, phase ${spec.phase}, risk: ${spec.risk})`,
      inputSchema: buildSuiteToolSchema(spec),
      annotations: buildToolAnnotations(spec.myshellName, {
        effect: spec.effect,
        risk: spec.risk,
        category: spec.category,
      }),
    },
  });
}

const TOOLKIT_TOOL_NAME_SET = new Set<string>();
for (const tool of STANDALONE_TOOLKIT_TOOL_DEFINITIONS) {
  if (TOOL_CATALOG.some((entry) => entry.definition.name === tool.name)) continue;
  TOOLKIT_TOOL_NAME_SET.add(tool.name);
  TOOL_CATALOG.push({
    scope: "toolkit:read",
    definition: {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: buildToolAnnotations(tool.name, {
        effect: "read",
        risk: "read",
        openWorld: tool.name.startsWith("net_"),
      }),
    },
  });
}

const TOOL_MAP = new Map<string, ToolEntry>(TOOL_CATALOG.map((entry) => [entry.definition.name, entry]));

export function isMcpToolEnabledInCurrentMode(entry: ToolEntry): boolean {
  if (!isMcpReadOnlyMode()) {
    return true;
  }
  if (entry.offInReadOnly === true) {
    return false;
  }
  if (entry.offInReadOnly === false) {
    return true;
  }
  return entry.definition.annotations?.readOnlyHint === true;
}

export function getMcpScopeCatalogMetadata(): {
  totalTools: number;
  activeToolsCount: number;
  readOnlyMode: boolean;
  scopes: Array<{
    scope: (typeof MCP_SUPPORTED_SCOPES)[number];
    toolCount: number;
    readOnlyCount: number;
    tools: string[];
  }>;
} {
  const grouped = new Map<
    (typeof MCP_SUPPORTED_SCOPES)[number],
    { tools: string[]; readOnlyCount: number }
  >();
  for (const scope of MCP_SUPPORTED_SCOPES) {
    grouped.set(scope, { tools: [], readOnlyCount: 0 });
  }
  for (const entry of TOOL_CATALOG) {
    const bucket = grouped.get(entry.scope);
    if (!bucket) continue;
    bucket.tools.push(entry.definition.name);
    if (entry.definition.annotations?.readOnlyHint) {
      bucket.readOnlyCount += 1;
    }
  }
  return {
    totalTools: TOOL_CATALOG.length,
    activeToolsCount: TOOL_CATALOG.filter((entry) => isMcpToolEnabledInCurrentMode(entry)).length,
    readOnlyMode: isMcpReadOnlyMode(),
    scopes: MCP_SUPPORTED_SCOPES.map((scope) => {
      const bucket = grouped.get(scope) ?? { tools: [], readOnlyCount: 0 };
      return {
        scope,
        toolCount: bucket.tools.length,
        readOnlyCount: bucket.readOnlyCount,
        tools: bucket.tools,
      };
    }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestOrigin(req: Request): string {
  const protocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.protocol;
  const host = req.get("x-forwarded-host")?.split(",")[0]?.trim() || req.get("host") || "";
  return host ? `${protocol}://${host}` : "";
}

const TRUSTED_PUBLIC_ORIGINS = new Set([
  "https://shell.momken.com",
  "https://shell.dev.momken.com",
]);

function getTrustedOrigins(): Set<string> {
  const origins = new Set(TRUSTED_PUBLIC_ORIGINS);
  const envUrl = process.env["APP_URL"]?.trim();
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed APP_URL values.
    }
  }
  return origins;
}

function hasValidOrigin(req: Request): boolean {
  const origin = req.get("origin");
  if (!origin) return req.get("sec-fetch-site") !== "cross-site";
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== requestOrigin(req)) return false;
    if (getTrustedOrigins().has(parsed.origin)) return true;
    const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    return process.env["NODE_ENV"] !== "production" && isLoopback;
  } catch {
    return false;
  }
}

function sendJson(res: Response, status: number, payload: unknown): void {
  res.status(status).set({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }).send(JSON.stringify(payload));
}

function rpcError(id: string | number | null, code: number, message: string, data?: Record<string, unknown>) {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function readBody(req: Request): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.byteLength;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(new Error("payload-too-large"));
        req.resume();
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (settled) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid-json"));
      }
    });
    req.on("error", (error) => {
      if (!settled) reject(error);
    });
  });
}

function safeDevice(device: Awaited<ReturnType<MyShellStore["getDevice"]>>) {
  if (!device) return undefined;
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    status: device.status,
    hostname: device.hostname,
    agentVersion: device.agentVersion,
    lastHeartbeatAt: device.lastHeartbeatAt,
    enrolledAt: device.enrolledAt,
    liveTunnelConnected: device.liveTunnelConnected,
  };
}

function textResult(payload: unknown, isError = false) {
  const isStructured = !isError && payload !== null && typeof payload === "object" && !Array.isArray(payload);
  return {
    content: [{ type: "text" as const, text: typeof payload === "string" ? payload : JSON.stringify(payload) }],
    ...(isStructured ? { structuredContent: payload as Record<string, unknown> } : {}),
    ...(isError ? { isError: true } : {}),
  };
}

function linkResult(text: string, structuredContent: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent,
  };
}

function formatInlineValue(value: string): string {
  return value.replace(/[\r\n`]+/g, " ").trim();
}

function safeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function resolvePublicBaseUrl(origin: string): string {
  if (origin) return origin.replace(/\/+$/, "");
  const envUrl = process.env["APP_URL"]?.trim().replace(/\/+$/, "");
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
  return "";
}

async function executeTool(
  store: McpStore,
  uid: string,
  origin: string,
  tokenName: string,
  name: string,
  args: Record<string, unknown>,
  clientTrustLevel?: TrustLevel | null,
) {
  const baseUrl = resolvePublicBaseUrl(origin);

  if (name === "myshell.list_devices" || name === "list_devices") {
    const devices = await store.listDevices(uid);
    return textResult({
      devices: devices.slice(0, 100).map((device) => safeDevice(device)),
      total: devices.length,
      onlineCount: devices.filter((device) => device.status === "online").length,
      truncated: devices.length > 100,
    });
  }

  if (name === "myshell.get_device") {
    const id = typeof args.id === "string" ? args.id.trim() : "";
    if (!id || id.length > 128) return textResult("Invalid device id.", true);
    const device = await store.getDevice(uid, id);
    if (!device) return textResult("Device not found.", true);
    return textResult({ device: safeDevice(device) });
  }

  if (name === "myshell.list_discovered_assets") {
    const deviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : undefined;
    const kind =
      args.kind === "mcp_http" || args.kind === "mcp_stdio" || args.kind === "skill" || args.kind === "cli"
        ? args.kind
        : undefined;
    const status =
      args.status === "pending" || args.status === "approved" || args.status === "rejected" || args.status === "disabled"
        ? args.status
        : undefined;
    const assets = listDiscoveredAssets(uid, {
      ...(deviceId ? { deviceId } : {}),
      ...(kind ? { kind } : {}),
      ...(status ? { status } : {}),
    });
    return textResult({
      assets,
      total: assets.length,
      pendingCount: assets.filter((a) => a.status === "pending").length,
    });
  }

  if (name === "myshell.list_device_task_runs") {
    const deviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : undefined;
    const limit = typeof args.limit === "number" ? Math.max(1, Math.min(100, Math.floor(args.limit))) : 25;
    const taskRuns = listDeviceTaskRuns(uid, deviceId || undefined, limit);
    return textResult({
      taskRuns,
      total: taskRuns.length,
    });
  }

  if (name === "myshell.get_device_metrics") {
    const deviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
    if (!deviceId || deviceId.length > 128) return textResult("Invalid deviceId.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);
    let metrics: unknown = device.metrics ?? null;
    let source: "live" | "cached" = "cached";
    if (store.dispatchMcpToolCall && device.status === "online") {
      try {
        const liveRes = await store.dispatchMcpToolCall(uid, {
          deviceId: device.id,
          toolName: "metrics.snapshot",
          toolGroup: "monitoring",
          risk: "read",
          actor: tokenName || "mcp-client",
          approvalGranted: true,
          source: "mcp",
        });
        if (liveRes.allowed && liveRes.output) {
          metrics = JSON.parse(liveRes.output) as unknown;
          source = "live";
        }
      } catch {
        // Fall back to last cached device metrics.
      }
    }
    return textResult({
      deviceId: device.id,
      name: device.name,
      status: device.status,
      liveTunnelConnected: Boolean(device.liveTunnelConnected),
      lastHeartbeatAt: device.lastHeartbeatAt,
      source,
      metrics,
    });
  }

  if (name === "myshell.get_account_limits") {
    if (!store.getOverview) return textResult("Account limits unavailable.", true);
    const ov = await store.getOverview(uid);
    return textResult({
      totalDevices: ov.totalDevices,
      onlineDevices: ov.onlineDevices,
      runningJobs: ov.runningJobs,
      pendingApprovals: ov.pendingApprovals,
      pendingSecretRequests: ov.pendingSecretRequests ?? 0,
      activeApprovalGrants: ov.activeApprovalGrants ?? 0,
      schedulesAwaitingConfirmation: ov.schedulesAwaitingConfirmation ?? 0,
      workspaceTrustLevel: ov.workspaceTrustLevel ?? 5,
      totalVaultSecrets: ov.totalVaultSecrets ?? 0,
    });
  }

  if (name === "myshell.list_jobs") {
    if (!store.listJobs) return textResult("Jobs store unavailable.", true);
    const filters: { deviceId?: string; status?: string } = {};
    if (typeof args.deviceId === "string" && args.deviceId.trim()) filters.deviceId = args.deviceId.trim();
    if (typeof args.status === "string" && args.status.trim()) filters.status = args.status.trim();
    const jobs = await store.listJobs(uid, filters);
    return textResult({
      jobs: jobs.slice(0, 50).map((job) => ({
        id: job.id,
        deviceId: job.deviceId,
        deviceName: job.deviceName,
        toolName: job.toolName,
        risk: job.risk,
        status: job.status,
        actor: job.actor,
        summary: job.summary,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      })),
      total: jobs.length,
    });
  }

  if (name === "myshell.get_job") {
    if (!store.listJobs) return textResult("Jobs store unavailable.", true);
    const id =
      typeof args.id === "string" && args.id.trim()
        ? args.id.trim()
        : typeof args.jobId === "string"
          ? args.jobId.trim()
          : "";
    if (!id) return textResult("Invalid job id.", true);
    const jobs = await store.listJobs(uid);
    const job = jobs.find((j) => j.id === id);
    if (!job) return textResult("Job not found.", true);
    return textResult({ job });
  }

  if (name === "myshell.list_mcp_connections") {
    if (!store.listServiceConnections) return textResult("Connections store unavailable.", true);
    const connections = await store.listServiceConnections(uid, { kind: "mcp" });
    return textResult({
      connections: connections.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        transport: c.transport,
        deviceId: c.deviceId ?? null,
        status: c.status,
        aiEnabled: c.aiEnabled,
        allowedTools: c.allowedTools,
        lastCheckedAt: c.lastCheckedAt ?? null,
      })),
      total: connections.length,
    });
  }

  if (name === "myshell.list_vault_refs") {
    if (!store.listVaultSecrets) return textResult("Vault store unavailable.", true);
    const prefix = typeof args.prefix === "string" ? args.prefix.trim() : undefined;
    const secrets = await store.listVaultSecrets(uid, prefix ? { pathPrefix: prefix } : undefined);
    // Strict guarantee: metadata only, never values or ciphertext.
    return textResult({
      secrets: secrets.map((s) => ({
        id: s.id,
        name: s.name,
        path: s.path,
        environmentPrefix: s.environmentPrefix,
        scope: s.scope,
        allowedDeviceIds: s.allowedDeviceIds,
        isOneTime: s.isOneTime,
        consumedAt: s.consumedAt ?? null,
        expiresAt: s.expiresAt ?? null,
        version: s.version,
        updatedAt: s.updatedAt,
      })),
      total: secrets.length,
    });
  }

  if (name === "myshell.request_secret") {
    if (!store.createSecretRequest) return textResult("Secret request store unavailable.", true);
    const secretName = typeof args.name === "string" ? args.name.trim() : "";
    if (!secretName) return textResult("Secret name is required.", true);
    const reqRecord = await store.createSecretRequest(uid, {
      name: secretName,
      ...(typeof args.path === "string" && args.path.trim() ? { path: args.path.trim() } : {}),
      ...(typeof args.description === "string" ? { description: args.description } : {}),
      ...(typeof args.scope === "string" ? { scope: args.scope as SecretScope } : {}),
      ...(Array.isArray(args.allowedDeviceIds)
        ? { allowedDeviceIds: args.allowedDeviceIds.filter((v): v is string => typeof v === "string") }
        : {}),
      isOneTime: Boolean(args.isOneTime),
      requestedBy: tokenName || "mcp-client",
    });
    const entryUrl = `${baseUrl}/vault?request=${encodeURIComponent(reqRecord.id)}`;
    return textResult({
      requestId: reqRecord.id,
      path: reqRecord.path,
      status: reqRecord.status,
      expiresAt: reqRecord.expiresAt,
      entryUrl,
      message: "Do NOT paste the secret into chat. Open entryUrl in your browser to enter it directly into the encrypted Vault.",
    });
  }

  if (name === "myshell.request_approval") {
    if (!store.createManualApprovalRequest) return textResult("Approval store unavailable.", true);
    const deviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
    const toolName = typeof args.toolName === "string" ? args.toolName.trim() : "";
    if (!deviceId || !toolName) return textResult("deviceId and toolName are required.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);
    if (device.policy?.mode === "full") {
      return textResult({
        requiresApproval: false,
        status: "not_required",
        deviceId,
        toolName,
        reason: "full-policy",
        message: "Approval is not required while the device policy is Full.",
      });
    }
    const approval = await store.createManualApprovalRequest(uid, {
      deviceId,
      toolName,
      ...(typeof args.risk === "string" ? { risk: args.risk as OperationRisk } : {}),
      ...(typeof args.command === "string" ? { command: args.command } : {}),
      ...(typeof args.path === "string" ? { path: args.path } : {}),
      ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
      requestedBy: tokenName || "mcp-client",
    });
    if (!approval) return textResult("Device not found.", true);
    const approvalUrl = `${baseUrl}/audit?approval=${encodeURIComponent(approval.id)}`;
    const mdUrl = safeMarkdownUrl(approvalUrl);
    const deviceLabel =
      "deviceName" in approval && typeof approval.deviceName === "string" && approval.deviceName.trim()
        ? `${formatInlineValue(approval.deviceName)} (\`${formatInlineValue(approval.deviceId)}\`)`
        : `\`${formatInlineValue(approval.deviceId)}\``;
    const message = "Open the approval link in your browser to allow once, for 1 hour, or always for this device, or reject.";
    const lines = [
      `Approval required for \`${formatInlineValue(approval.toolName)}\` on ${deviceLabel} (risk: \`${formatInlineValue(approval.risk)}\`).`,
      "",
      `[Review & approve in MyShell](${mdUrl})`,
      approvalUrl,
      "",
      `Approval ID: \`${formatInlineValue(approval.id)}\` · Status: \`${formatInlineValue(approval.status)}\``,
      message,
    ];
    if (typeof args.command === "string" && args.command.trim()) {
      lines.splice(1, 0, `Command: \`${formatInlineValue(args.command.trim())}\``);
    } else if (typeof args.path === "string" && args.path.trim()) {
      lines.splice(1, 0, `Path: \`${formatInlineValue(args.path.trim())}\``);
    }
    return linkResult(lines.join("\n"), {
      approvalId: approval.id,
      status: approval.status,
      deviceId: approval.deviceId,
      toolName: approval.toolName,
      risk: approval.risk,
      approvalUrl,
      message,
    });
  }

  if (name === "myshell.list_schedules") {
    if (!store.listSchedules) return textResult("Schedules store unavailable.", true);
    const schedules = await store.listSchedules(uid);
    return textResult({ schedules, total: schedules.length });
  }

  if (name === "myshell.propose_schedule") {
    if (!store.createSchedule) return textResult("Schedules store unavailable.", true);
    const schedName = typeof args.name === "string" ? args.name.trim() : "";
    const deviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
    const toolName = typeof args.toolName === "string" ? args.toolName.trim() : "";
    const kind = args.kind === "cron" || args.kind === "interval" ? (args.kind as ScheduleKind) : null;
    const expression = typeof args.expression === "string" ? args.expression.trim() : "";
    if (!schedName || !deviceId || !toolName || !kind || !expression) {
      return textResult("name, deviceId, toolName, kind, and expression are required.", true);
    }
    const created = await store.createSchedule(uid, {
      name: schedName,
      deviceId,
      toolName,
      kind,
      expression,
      ...(typeof args.risk === "string" ? { risk: args.risk as OperationRisk } : {}),
      ...(typeof args.timezone === "string" ? { timezone: args.timezone } : {}),
      ...(typeof args.command === "string" ? { command: args.command } : {}),
      ...(typeof args.path === "string" ? { path: args.path } : {}),
      ...(typeof args.summary === "string" ? { summary: args.summary } : {}),
      ...(Array.isArray(args.secretRefs)
        ? { secretRefs: args.secretRefs.filter((v): v is string => typeof v === "string") }
        : {}),
      createdByActor: tokenName || "mcp-client",
      // Always paused until a human explicitly confirms in the dashboard
      requireConfirmation: true,
    });
    if (created.error || !created.schedule) {
      return textResult(created.error ?? "Failed to propose schedule.", true);
    }
    const confirmUrl = `${baseUrl}/schedules?confirm=${encodeURIComponent(created.schedule.id)}`;
    return textResult({
      schedule: created.schedule,
      confirmUrl,
      message: "Schedule created paused in awaiting_confirmation state. Open confirmUrl to review and activate it.",
    });
  }

  if (TOOLKIT_TOOL_NAME_SET.has(name)) {
    const toolkitResult = await executeToolkitTool(name, args);
    if (toolkitResult) {
      return textResult(toolkitResult.text, Boolean(toolkitResult.isError || !toolkitResult.ok));
    }
  }

  const suiteResult = await executeMcpSuiteTool({
    store,
    uid,
    baseUrl,
    tokenName,
    name,
    args,
    ...(clientTrustLevel !== undefined ? { clientTrustLevel } : {}),
  });
  if (suiteResult) return suiteResult;

  return textResult("Unknown tool.", true);
}

async function authenticate(store: McpStore, req: Request): Promise<VerifiedMcpToken> {
  const header = req.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return undefined;
  const token = header.slice(7).trim();
  if (!token || token.length > 512) return undefined;
  return store.verifyMcpToken(token);
}

const tokenRateBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const DEFAULT_MCP_RATE_LIMIT = 180;
const MAX_MCP_RATE_LIMIT = 3000;

function checkTokenRateLimit(
  tokenId: string,
  limitPerMin: number,
  now = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSeconds: number; resetEpochSeconds: number; resetAt: string } {
  const limit = Math.max(5, Math.min(MAX_MCP_RATE_LIMIT, Math.floor(limitPerMin || DEFAULT_MCP_RATE_LIMIT)));
  const cutoff = now - RATE_WINDOW_MS;
  const existing = (tokenRateBuckets.get(tokenId) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= limit) {
    tokenRateBuckets.set(tokenId, existing);
    const oldest = existing[0] ?? now;
    const resetMs = oldest + RATE_WINDOW_MS;
    const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      resetEpochSeconds: Math.ceil(resetMs / 1000),
      resetAt: new Date(resetMs).toISOString(),
    };
  }
  existing.push(now);
  tokenRateBuckets.set(tokenId, existing);
  if (tokenRateBuckets.size > 1000) {
    for (const [key, timestamps] of tokenRateBuckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) tokenRateBuckets.delete(key);
      else tokenRateBuckets.set(key, fresh);
    }
  }
  const oldest = existing[0] ?? now;
  const resetMs = oldest + RATE_WINDOW_MS;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.length),
    retryAfterSeconds: 0,
    resetEpochSeconds: Math.ceil(resetMs / 1000),
    resetAt: new Date(resetMs).toISOString(),
  };
}

export function resetMcpRateLimits(): void {
  tokenRateBuckets.clear();
}

export function resetMcpTokenRateLimit(tokenId: string): void {
  tokenRateBuckets.delete(tokenId);
}

function isRateLimitExemptMcpRequest(req: Request): boolean {
  if (req.method === "DELETE") return true;
  if (req.method === "POST" && req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    const method = (req.body as { method?: unknown }).method;
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return true;
    }
  }
  return false;
}

export function createMcpHttpHandler(store: McpStore): RequestHandler {
  return (req: Request, res: Response, _next: NextFunction) => {
    void (async () => {
      if (!hasValidOrigin(req)) {
        sendJson(res, 403, rpcError(null, -32000, "Forbidden origin."));
        return;
      }
      const pathname = (req.originalUrl || req.url).split("?")[0]?.replace(/\/$/, "") || "/";
      const pathMatch = /^\/mcp(?:\/gw\/([a-z0-9][a-z0-9_-]{1,63}))?$/.exec(pathname);
      if (!pathMatch) {
        sendJson(res, 404, { error: "not-found" });
        return;
      }
      const gatewaySlug = pathMatch[1];

      const verified = await authenticate(store, req);
      if (!verified) {
        const origin = requestOrigin(req);
        res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
        sendJson(res, 401, rpcError(null, -32001, "Unauthorized. A valid MyShell MCP Bearer token is required."));
        return;
      }

      const tokenLimit = (verified.token as { rateLimitPerMin?: number }).rateLimitPerMin ?? DEFAULT_MCP_RATE_LIMIT;
      const tokenId = (verified.token as { id?: string }).id ?? (verified.token.prefix ? `${verified.userUid}:${verified.token.prefix}` : undefined);

      let activeGateway: McpGatewayRecord | null = null;
      if (gatewaySlug) {
        activeGateway = getMcpGatewayBySlug(verified.userUid, gatewaySlug);
        if (!activeGateway) {
          sendJson(res, 404, rpcError(null, -32000, `Virtual gateway "${gatewaySlug}" not found.`));
          return;
        }
        if (!activeGateway.enabled) {
          sendJson(res, 403, rpcError(null, -32000, `Virtual gateway "${gatewaySlug}" is disabled.`));
          return;
        }
        if (
          activeGateway.allowedTokenIds.length > 0 &&
          (!tokenId || !activeGateway.allowedTokenIds.includes(tokenId))
        ) {
          sendJson(res, 403, rpcError(null, -32003, `Token is not authorized for gateway "${gatewaySlug}".`));
          return;
        }
      }

      const effectiveLimit = activeGateway
        ? Math.min(tokenLimit, activeGateway.rateLimitPerMin)
        : tokenLimit;
      const rateBucketKey = activeGateway && tokenId ? `gw:${activeGateway.id}:${tokenId}` : tokenId;

      if (rateBucketKey && !isRateLimitExemptMcpRequest(req)) {
        const rate = checkTokenRateLimit(rateBucketKey, effectiveLimit);
        res.setHeader("X-RateLimit-Limit", String(effectiveLimit));
        res.setHeader("X-RateLimit-Remaining", String(rate.remaining));
        res.setHeader("X-RateLimit-Reset", String(rate.resetEpochSeconds));
        if (!rate.allowed) {
          res.setHeader("Retry-After", String(rate.retryAfterSeconds));
          sendJson(
            res,
            429,
            {
              ...rpcError(
                null,
                -32005,
                `RATE_LIMITED: Rate limit exceeded (${effectiveLimit}/min). Retry in ${rate.retryAfterSeconds}s.`,
                {
                  code: "RATE_LIMITED",
                  retryAfterSeconds: rate.retryAfterSeconds,
                  limit: effectiveLimit,
                  remaining: 0,
                  resetAt: rate.resetAt,
                },
              ),
            },
          );
          return;
        }
      }

      pruneHttpSessions();

      const incomingSessionId = req.get("mcp-session-id")?.trim();

      if (req.method === "DELETE") {
        if (!incomingSessionId) {
          sendJson(res, 400, rpcError(null, -32600, "MCP-Session-Id header is required."));
          return;
        }
        const session = activeHttpSessions.get(incomingSessionId);
        if (!session || session.userUid !== verified.userUid || (session.tokenId && tokenId && session.tokenId !== tokenId)) {
          sendJson(res, 404, rpcError(null, -32000, "Session not found or expired."));
          return;
        }
        for (const client of session.sseClients) client.end();
        activeHttpSessions.delete(incomingSessionId);
        res.status(204).end();
        return;
      }

      if (req.method === "GET") {
        const accept = (req.get("accept") || "").toLowerCase();
        if (!accept.includes("text/event-stream")) {
          sendJson(res, 406, rpcError(null, -32600, "Accept must include text/event-stream."));
          return;
        }
        if (!incomingSessionId) {
          sendJson(res, 400, rpcError(null, -32600, "MCP-Session-Id header is required for SSE stream."));
          return;
        }
        const session = activeHttpSessions.get(incomingSessionId);
        if (!session || session.userUid !== verified.userUid || (session.tokenId && tokenId && session.tokenId !== tokenId)) {
          sendJson(res, 404, rpcError(null, -32000, "Session not found or expired."));
          return;
        }
        session.lastSeenAt = Date.now();
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "MCP-Session-Id": incomingSessionId,
          "MCP-Protocol-Version": session.protocolVersion,
        });
        res.write(": connected\n\n");
        session.sseClients.add(res);
        const heartbeat = setInterval(() => {
          if (res.writableEnded || res.destroyed) return;
          res.write(": keepalive\n\n");
        }, SSE_HEARTBEAT_MS);
        req.on("close", () => {
          clearInterval(heartbeat);
          session.sseClients.delete(res);
        });
        return;
      }

      if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST, DELETE");
        sendJson(res, 405, rpcError(null, -32600, "Streamable HTTP MCP endpoint supports GET, POST, and DELETE."));
        return;
      }

      const accept = (req.get("accept") || "").toLowerCase();
      if (!accept.includes("application/json") || !accept.includes("text/event-stream")) {
        sendJson(res, 406, rpcError(null, -32600, "Accept must include application/json and text/event-stream."));
        return;
      }
      if (!req.is("application/json")) {
        sendJson(res, 415, rpcError(null, -32700, "Content-Type must be application/json."));
        return;
      }

      let body: unknown;
      try {
        body = await readBody(req);
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === "payload-too-large";
        sendJson(res, tooLarge ? 413 : 400, rpcError(null, -32700, tooLarge ? "Request body too large." : "Invalid JSON."));
        return;
      }
      if (!isRecord(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
        sendJson(res, 400, rpcError(null, -32600, "Invalid JSON-RPC request."));
        return;
      }

      const rpc = body as JsonRpcRequest;
      if (
        rpc.id === null ||
        (rpc.id !== undefined && typeof rpc.id !== "string" && typeof rpc.id !== "number")
      ) {
        sendJson(res, 400, rpcError(null, -32600, "Invalid JSON-RPC request id."));
        return;
      }
      const id = typeof rpc.id === "string" || typeof rpc.id === "number" ? rpc.id : null;
      const method = rpc.method as string;
      if (method !== "initialize") {
        if (incomingSessionId) {
          const session = activeHttpSessions.get(incomingSessionId);
          if (!session || session.userUid !== verified.userUid || (session.tokenId && tokenId && session.tokenId !== tokenId)) {
            sendJson(res, 404, rpcError(id, -32000, "Session not found or expired."));
            return;
          }
          session.lastSeenAt = Date.now();
          res.setHeader("MCP-Session-Id", incomingSessionId);
        }
        const protocolVersion = req.get("mcp-protocol-version");
        if (!protocolVersion || !SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) {
          sendJson(res, 400, rpcError(id, -32600, "Missing or unsupported MCP-Protocol-Version header."));
          return;
        }
      }
      if (method === "notifications/initialized" && rpc.id === undefined) {
        res.status(202).end();
        return;
      }

      if (method === "initialize") {
        const params = isRecord(rpc.params) ? rpc.params : null;
        const clientInfo = params && isRecord(params.clientInfo) ? params.clientInfo : null;
        if (
          !params ||
          typeof params.protocolVersion !== "string" ||
          !isRecord(params.capabilities) ||
          !clientInfo ||
          typeof clientInfo.name !== "string" ||
          typeof clientInfo.version !== "string" ||
          rpc.id === undefined
        ) {
          sendJson(res, 400, rpcError(id, -32602, "Invalid initialize parameters."));
          return;
        }
        const requestedVersion = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : "2025-11-25";
        const sessionId = randomUUID();
        activeHttpSessions.set(sessionId, {
          userUid: verified.userUid,
          tokenId,
          protocolVersion,
          lastSeenAt: Date.now(),
          sseClients: new Set(),
        });
        res.setHeader("MCP-Session-Id", sessionId);
        res.setHeader("MCP-Protocol-Version", protocolVersion);
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: { name: "myshell", version: "0.3.0" },
            instructions:
              "Scoped MyShell workspace MCP server: devices, telemetry, jobs, approval-gated local discovery (HTTP/stdio MCPs, skills, CLIs), scheduled health check runs from each client's local database, Vault metadata refs, human-in-the-loop approval links, bundled SKILL.md prompts, and interactive ui:// widgets for ChatGPT Apps & MCP Apps hosts. Never exposes secret values.",
          },
        });
        return;
      }

      if (rpc.id === undefined) {
        res.status(202).end();
        return;
      }

      if (method === "ping") {
        sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
        return;
      }

      const grantedScopes = new Set(verified.token.scopes);
      const tokenName = (verified.token as { name?: string }).name ?? "mcp-client";
      const tokenPrefix = (verified.token as { prefix?: string }).prefix;
      const clientAgent = req.get("user-agent")?.slice(0, 80) || "mcp-client";

      const isBuiltInToolIncludedInGateway = (entry: ToolEntry): boolean => {
        if (!activeGateway || activeGateway.includeBuiltInGroups.length === 0) return true;
        if (activeGateway.includeBuiltInGroups.includes("all") || activeGateway.includeBuiltInGroups.includes("*")) {
          return true;
        }
        const scopeGroup = entry.scope.split(":")[0] ?? "";
        return activeGateway.includeBuiltInGroups.some(
          (g) => g === entry.scope || g === scopeGroup || entry.definition.name.startsWith(`myshell.${g}`),
        );
      };

      const collectEligibleFullTools = () => {
        const list = TOOL_CATALOG.filter(
          (entry) =>
            grantedScopes.has(entry.scope) &&
            isMcpToolEnabledInCurrentMode(entry) &&
            isBuiltInToolIncludedInGateway(entry),
        ).map((entry) => entry.definition);

        if (grantedScopes.has("connections:read")) {
          const remoteTools = listEnabledRemoteReadOnlyMcpTools(verified.userUid).map(({ tool, server }) => ({
            name: `myshell.remote_mcp.${server.id}.${tool.id}`,
            description: `Read-only remote MCP tool ${tool.name} from ${server.name}. ${tool.description}`.slice(0, 4000),
            inputSchema: tool.inputSchema,
            annotations: buildToolAnnotations(tool.name, { effect: "read", risk: "read", idempotent: false, openWorld: true }),
          }));
          list.push(...remoteTools);

          if (grantedScopes.has("connections:execute")) {
            const remoteWriteTools = listEnabledRemoteWriteMcpTools(verified.userUid).map(({ tool, server }) => ({
              name: `myshell.remote_mcp.${server.id}.${tool.id}`,
              description: `Owner-approved remote MCP ${tool.risk} tool ${tool.name} from ${server.name}. ${tool.description}`.slice(0, 4000),
              inputSchema: tool.inputSchema,
              annotations: buildToolAnnotations(tool.name, { effect: "change", risk: tool.risk as OperationRisk, idempotent: false, openWorld: true }),
            }));
            list.push(...remoteWriteTools);
          }

          if (activeGateway?.servers && activeGateway.servers.length > 0) {
            for (const binding of activeGateway.servers) {
              if (!binding.enabled) continue;
              const blockedSet = new Set(binding.blockedTools);
              const allowedSet = new Set(binding.allowedTools);
              const toolNames =
                binding.discoveredTools.length > 0
                  ? binding.discoveredTools.map((t) => ({
                      name: t.name,
                      description: t.description ?? `Bound service tool ${t.name}`,
                      inputSchema: t.inputSchema ?? { type: "object", additionalProperties: true },
                      risk: (t.risk as OperationRisk) || "write",
                    }))
                  : binding.allowedTools.map((t) => ({
                      name: t,
                      description: `Bound service tool ${t}`,
                      inputSchema: { type: "object", additionalProperties: true },
                      risk: "write" as OperationRisk,
                    }));

              for (const bt of toolNames) {
                if (blockedSet.has(bt.name)) continue;
                if (allowedSet.size > 0 && !allowedSet.has(bt.name)) continue;
                if (bt.risk !== "read" && !grantedScopes.has("connections:execute")) continue;
                list.push({
                  name: `${binding.toolPrefix}.${bt.name}`,
                  description: `${binding.serviceName ?? binding.toolPrefix}: ${bt.description}`.slice(0, 4000),
                  inputSchema: bt.inputSchema,
                  annotations: buildToolAnnotations(bt.name, {
                    effect: bt.risk === "read" ? "read" : "change",
                    risk: bt.risk,
                    openWorld: true,
                  }),
                });
              }
            }
          }
        }
        return list;
      };

      if (method === "tools/list") {
        const useMetaTools =
          activeGateway?.routingMode === "meta-tools" ||
          req.get("x-myshell-tool-router")?.toLowerCase() === "meta-tools";
        const tools = useMetaTools ? [...ROUTER_META_TOOLS] : collectEligibleFullTools();
        if (tools.length === 0) {
          sendJson(res, 403, rpcError(id, -32003, "Insufficient scope. Required: devices:read or another MyShell MCP scope."));
          return;
        }
        sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools } });
        return;
      }

      if (method === "tools/call") {
        const params = isRecord(rpc.params) ? rpc.params : {};
        const name = typeof params.name === "string" ? params.name : "";
        const args = isRecord(params.arguments) ? params.arguments : {};
        const origin = requestOrigin(req);
        const callStartedAt = Date.now();

        // Enforce workspace monthly quota across /mcp and /mcp/gw/:slug
        try {
          const quota = consumeUserQuota(verified.userUid, 1);
          res.setHeader("X-Quota-Limit", String(quota.usage.monthlyQuota));
          res.setHeader("X-Quota-Remaining", String(Math.max(0, quota.usage.monthlyQuota - quota.usage.currentCalls)));
          if (!quota.allowed) {
            try {
              recordMcpGatewayLog(verified.userUid, {
                gatewayId: activeGateway?.id ?? "default",
                gatewaySlug: activeGateway?.slug ?? "default",
                gatewayName: activeGateway?.name ?? "Default Workspace MCP",
                ...(tokenId ? { tokenId } : {}),
                tokenName,
                ...(tokenPrefix ? { tokenPrefix } : {}),
                clientAgent,
                rpcMethod: "tools/call",
                upstreamType: "quota",
                upstreamName: "subscription-quota",
                toolName: name,
                originalToolName: name,
                risk: "read",
                decision: "block",
                policyReason: "monthly-quota-exceeded",
                status: "blocked",
                httpStatus: 429,
                latencyMs: Date.now() - callStartedAt,
                redactedCount: 0,
                argsPreview: JSON.stringify(args).slice(0, 500),
                resultPreview: "Monthly quota exceeded",
              });
            } catch {
              // Non-fatal logging guard
            }
            sendJson(
              res,
              429,
              rpcError(
                id,
                -32005,
                `QUOTA_EXCEEDED: Monthly tool quota (${quota.usage.monthlyQuota}) exhausted.`,
                { code: "QUOTA_EXCEEDED", quota: quota.usage },
              ),
            );
            return;
          }
        } catch {
          // If synthetic test user lacks DB row, don't fail closed on quota init error
        }

        const safeLogCall = (entry: {
          upstreamType: string;
          upstreamId?: string;
          upstreamName: string;
          originalToolName: string;
          risk?: OperationRisk;
          decision: string;
          policyReason: string;
          status: string;
          httpStatus: number;
          redactedCount?: number;
          resultPreview?: string;
        }) => {
          try {
            recordMcpGatewayLog(verified.userUid, {
              gatewayId: activeGateway?.id ?? "default",
              gatewaySlug: activeGateway?.slug ?? "default",
              gatewayName: activeGateway?.name ?? "Default Workspace MCP",
              ...(tokenId ? { tokenId } : {}),
              tokenName,
              ...(tokenPrefix ? { tokenPrefix } : {}),
              clientAgent,
              rpcMethod: "tools/call",
              upstreamType: entry.upstreamType,
              ...(entry.upstreamId ? { upstreamId: entry.upstreamId } : {}),
              upstreamName: entry.upstreamName,
              toolName: name,
              originalToolName: entry.originalToolName,
              risk: entry.risk ?? "read",
              decision: entry.decision,
              policyReason: entry.policyReason,
              status: entry.status,
              httpStatus: entry.httpStatus,
              latencyMs: Date.now() - callStartedAt,
              redactedCount: entry.redactedCount ?? 0,
              argsPreview: JSON.stringify(args).slice(0, 500),
              resultPreview: (entry.resultPreview ?? "").slice(0, 500),
            });
          } catch {
            // Do not break RPC responses on telemetry failure
          }
        };

        const dispatchSingleTool = async (
          toolName: string,
          toolArgs: Record<string, unknown>,
          allowBatchRecursion = true,
        ): Promise<{ rpcPayload?: Record<string, unknown>; result?: Record<string, unknown>; httpStatus?: number }> => {
          if (ROUTER_META_TOOL_NAMES.has(toolName)) {
            if (toolName === "myshell.router_search") {
              const q = typeof toolArgs["query"] === "string" ? toolArgs["query"] : "";
              const limit = typeof toolArgs["limit"] === "number" ? toolArgs["limit"] : 12;
              const catalog = collectEligibleFullTools();
              const matches = searchCatalogTools(catalog, q, limit).map((m) => ({
                name: m.tool.name,
                description: m.tool.description,
                score: m.score,
                inputSchema: m.tool.inputSchema,
              }));
              const resObj = textResult({ query: q, totalEligible: catalog.length, matches });
              return { result: resObj };
            }

            if (toolName === "myshell.router_workbench") {
              const out = runSafeWorkbenchTransform(toolArgs);
              return { result: textResult(out) };
            }

            if (toolName === "myshell.router_auth") {
              const filter = typeof toolArgs["filter"] === "string" ? toolArgs["filter"].toLowerCase().trim() : "";
              const services = store.listServiceConnections
                ? await store.listServiceConnections(verified.userUid)
                : [];
              let servers: ReturnType<typeof listMcpServers> = [];
              try {
                servers = listMcpServers(verified.userUid);
              } catch {
                servers = [];
              }
              const items = [
                ...services.map((s) => ({
                  kind: "service",
                  id: s.id,
                  name: s.name,
                  transport: s.transport,
                  authType: s.authType,
                  hasToken: s.hasToken,
                  status: s.status,
                })),
                ...servers.map((s) => ({
                  kind: "mcp-server",
                  id: s.id,
                  name: s.name,
                  transport: s.transport,
                  authType: s.authMode,
                  enabled: s.enabled,
                  status: s.status,
                })),
              ].filter((item) => !filter || item.name.toLowerCase().includes(filter));
              return { result: textResult({ connections: items, total: items.length }) };
            }

            if (toolName === "myshell.router_batch") {
              if (!allowBatchRecursion) {
                return { result: textResult("Nested myshell.router_batch calls are disallowed.", true) };
              }
              const calls = Array.isArray(toolArgs["calls"]) ? toolArgs["calls"].slice(0, 25) : [];
              if (calls.length === 0) {
                return { result: textResult("calls array must contain at least 1 tool call.", true) };
              }
              const results = await Promise.all(
                calls.map(async (item, index) => {
                  if (!isRecord(item) || typeof item["name"] !== "string") {
                    return { index, ok: false, error: "invalid-batch-item" };
                  }
                  const subName = item["name"];
                  const subArgs = isRecord(item["arguments"]) ? item["arguments"] : {};
                  const subOut = await dispatchSingleTool(subName, subArgs, false);
                  if (subOut.rpcPayload?.["error"]) {
                    return { index, name: subName, ok: false, error: subOut.rpcPayload["error"] };
                  }
                  return {
                    index,
                    name: subName,
                    ok: !subOut.result?.["isError"],
                    result: subOut.result,
                  };
                }),
              );
              return { result: textResult({ count: results.length, results }) };
            }
          }

          // Inbound Hybrid Firewall check (rules + DLP + injection)
          const inboundFw = await runGatewayFirewall({
            userUid: verified.userUid,
            gateway: activeGateway,
            toolName,
            direction: "inbound",
            args: toolArgs,
          });
          if (inboundFw.decision === "block") {
            return {
              httpStatus: 403,
              result: textResult(`FIREWALL_BLOCKED (${inboundFw.stage}): ${inboundFw.reason}`, true),
            };
          }
          if (inboundFw.decision === "ask") {
            return {
              result: textResult(`FIREWALL_APPROVAL_REQUIRED (${inboundFw.stage}): ${inboundFw.reason}`, true),
            };
          }

          // Bound gateway service tool (`<prefix>.<toolName>`)
          if (activeGateway?.servers && activeGateway.servers.length > 0 && store.invokeServiceConnection) {
            const matchedBinding = activeGateway.servers.find(
              (b) => b.enabled && toolName.startsWith(`${b.toolPrefix}.`),
            );
            if (matchedBinding) {
              const rawSvcTool = toolName.slice(matchedBinding.toolPrefix.length + 1);
              if (matchedBinding.blockedTools.includes(rawSvcTool)) {
                return { result: textResult(`Tool '${rawSvcTool}' is blocked by gateway policy.`, true) };
              }
              if (
                matchedBinding.allowedTools.length > 0 &&
                !matchedBinding.allowedTools.includes(rawSvcTool)
              ) {
                return { result: textResult(`Tool '${rawSvcTool}' is not allowlisted on this gateway.`, true) };
              }
              if (!grantedScopes.has("connections:read") || !grantedScopes.has("connections:execute")) {
                return {
                  httpStatus: 403,
                  rpcPayload: rpcError(id, -32003, "Insufficient scope for bound service tool."),
                };
              }
              const invoked = await store.invokeServiceConnection(verified.userUid, matchedBinding.serviceId, {
                actor: tokenName,
                mcpToolName: rawSvcTool,
                mcpArguments: toolArgs,
              });
              if (!invoked.allowed) {
                return { result: textResult(invoked.reason, true) };
              }
              const rawOut = invoked.output ?? "";
              const outboundFw = await runGatewayFirewall({
                userUid: verified.userUid,
                gateway: activeGateway,
                toolName,
                direction: "outbound",
                payloadText: rawOut,
              });
              if (outboundFw.decision === "block") {
                return { result: textResult(`FIREWALL_OUTPUT_BLOCKED: ${outboundFw.reason}`, true) };
              }
              return {
                result: textResult(
                  outboundFw.decision === "sanitize" && outboundFw.sanitizedText !== undefined
                    ? outboundFw.sanitizedText
                    : rawOut,
                ),
              };
            }
          }

          // Remote MCP tool
          const remoteMatch = /^myshell\.remote_mcp\.([0-9a-f-]{36})\.([0-9a-f-]{36})$/i.exec(toolName);
          if (remoteMatch) {
            const remoteRecord = getDiscoveredMcpToolForExecution(verified.userUid, remoteMatch[1]!, remoteMatch[2]!);
            if (!remoteRecord) {
              return { result: textResult("mcp-tool-not-found", true) };
            }
            const isReadOnly = remoteRecord.tool.risk === "read";
            if (!grantedScopes.has("connections:read") || (!isReadOnly && !grantedScopes.has("connections:execute"))) {
              return {
                httpStatus: 403,
                rpcPayload: rpcError(
                  id,
                  -32003,
                  isReadOnly
                    ? "Insufficient scope. Required: connections:read."
                    : "Insufficient scope. Required: connections:read and connections:execute.",
                ),
              };
            }
            try {
              const result = await executeRemoteMcpTool(
                verified.userUid,
                remoteMatch[1]!,
                remoteMatch[2]!,
                toolArgs,
                async (uid, ref) =>
                  ref.startsWith("vault:/")
                    ? store.getDecryptedVaultSecretByPath?.(uid, ref)
                    : store.getDecryptedVaultSecret?.(uid, ref),
                {
                  ...(store.createManualApprovalRequest
                    ? { approvalStore: { createManualApprovalRequest: store.createManualApprovalRequest.bind(store) } }
                    : {}),
                  ...(process.env["APP_URL"]?.trim() ? { approvalBaseUrl: process.env["APP_URL"].trim() } : {}),
                  requestedBy: tokenName,
                },
              );
              const serialized = JSON.stringify(result);
              const outboundFw = await runGatewayFirewall({
                userUid: verified.userUid,
                gateway: activeGateway,
                toolName,
                direction: "outbound",
                payloadText: serialized,
              });
              if (outboundFw.decision === "block") {
                return { result: textResult(`FIREWALL_OUTPUT_BLOCKED: ${outboundFw.reason}`, true) };
              }
              if (outboundFw.decision === "sanitize" && outboundFw.sanitizedText !== undefined) {
                return {
                  result: {
                    content: [{ type: "text", text: outboundFw.sanitizedText }],
                  },
                };
              }
              return {
                result: {
                  content: [{ type: "text", text: serialized }],
                  structuredContent: result,
                },
              };
            } catch (error) {
              const message = error instanceof Error ? error.message : "mcp-tool-execution-failed";
              return { result: textResult(message, true) };
            }
          }

          // Built-in / Suite / Toolkit tool
          const entry = TOOL_MAP.get(toolName);
          if (!entry) {
            return { rpcPayload: rpcError(id, -32601, "Unknown tool.") };
          }
          if (!isBuiltInToolIncludedInGateway(entry)) {
            return {
              httpStatus: 403,
              rpcPayload: rpcError(id, -32003, `Tool '${toolName}' is not enabled on virtual gateway '${activeGateway?.slug}'.`),
            };
          }
          if (!isMcpToolEnabledInCurrentMode(entry)) {
            return { rpcPayload: rpcError(id, -32601, `Tool '${toolName}' is switched off in --readonly mode.`) };
          }
          if (!grantedScopes.has(entry.scope)) {
            return {
              httpStatus: 403,
              rpcPayload: rpcError(id, -32003, `Insufficient scope. Required: ${entry.scope}.`),
            };
          }
          const clientTrustLevel = (verified.token as { trustLevel?: TrustLevel | null }).trustLevel;
          const rawResult = await executeTool(
            store,
            verified.userUid,
            origin,
            tokenName,
            toolName,
            toolArgs,
            clientTrustLevel,
          );

          const textChunk = rawResult?.content?.[0]?.text;
          if (typeof textChunk === "string" && textChunk.length > 0) {
            const outboundFw = await runGatewayFirewall({
              userUid: verified.userUid,
              gateway: activeGateway,
              toolName,
              direction: "outbound",
              payloadText: textChunk,
            });
            if (outboundFw.decision === "block") {
              return { result: textResult(`FIREWALL_OUTPUT_BLOCKED: ${outboundFw.reason}`, true) };
            }
            if (
              outboundFw.decision === "sanitize" &&
              outboundFw.sanitizedText !== undefined &&
              (outboundFw.redactedCount > 0 || outboundFw.injectionFindings.length > 0)
            ) {
              return {
                result: {
                  ...rawResult,
                  content: [{ type: "text", text: outboundFw.sanitizedText }],
                },
              };
            }
          }

          return { result: rawResult as Record<string, unknown> };
        };

        const dispatched = await dispatchSingleTool(name, args);
        if (dispatched.rpcPayload) {
          const code = dispatched.httpStatus ?? 200;
          safeLogCall({
            upstreamType: "mcp",
            upstreamName: "gateway",
            originalToolName: name,
            decision: code === 403 ? "block" : "error",
            policyReason: String((dispatched.rpcPayload["error"] as { message?: string } | undefined)?.message ?? "rpc-error"),
            status: code === 403 ? "blocked" : "error",
            httpStatus: code,
          });
          sendJson(res, code, dispatched.rpcPayload);
          return;
        }

        const isError = Boolean(dispatched.result?.["isError"]);
        const firstText = Array.isArray(dispatched.result?.["content"])
          ? String(((dispatched.result?.["content"] as Array<{ text?: unknown }>)[0]?.text) ?? "")
          : "";
        const blockedByFw = firstText.startsWith("FIREWALL_BLOCKED") || firstText.startsWith("FIREWALL_OUTPUT_BLOCKED");
        safeLogCall({
          upstreamType: ROUTER_META_TOOL_NAMES.has(name) ? "router" : "built-in",
          upstreamName: activeGateway ? `gw:${activeGateway.slug}` : "myshell",
          originalToolName: name,
          decision: blockedByFw ? "block" : "allow",
          policyReason: blockedByFw ? firstText.slice(0, 120) : "permitted",
          status: blockedByFw ? "blocked" : isError ? "error" : "ok",
          httpStatus: blockedByFw ? 403 : 200,
          resultPreview: firstText.slice(0, 500),
        });
        sendJson(res, 200, { jsonrpc: "2.0", id, result: dispatched.result });
        return;
      }

      if (method === "resources/list") {
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            resources: MYSHELL_UI_RESOURCES.map((r) => ({
              uri: r.uri,
              name: r.name,
              description: r.description,
              mimeType: r.mimeType,
              _meta: getUiResourceMeta(r.uri),
            })),
          },
        });
        return;
      }

      if (method === "resources/read") {
        const params = isRecord(rpc.params) ? rpc.params : {};
        const uri = typeof params.uri === "string" ? params.uri : "";
        const resource = MYSHELL_UI_RESOURCES.find((r) => r.uri === uri);
        if (!resource) {
          sendJson(res, 200, rpcError(id, -32002, `Resource not found: ${uri}`));
          return;
        }
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri: resource.uri,
                mimeType: resource.mimeType,
                text: resource.html,
                _meta: getUiResourceMeta(resource.uri),
              },
            ],
          },
        });
        return;
      }

      if (method === "prompts/list") {
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            prompts: MYSHELL_BUNDLED_SKILLS.map((s) => ({
              name: s.slug,
              description: s.description,
            })),
          },
        });
        return;
      }

      if (method === "prompts/get") {
        const params = isRecord(rpc.params) ? rpc.params : {};
        const promptName = typeof params.name === "string" ? params.name : "";
        const skill = MYSHELL_BUNDLED_SKILLS.find((s) => s.slug === promptName);
        if (!skill) {
          sendJson(res, 200, rpcError(id, -32602, `Prompt not found: ${promptName}`));
          return;
        }
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            description: skill.description,
            messages: [
              {
                role: "user",
                content: { type: "text", text: skill.markdown },
              },
            ],
          },
        });
        return;
      }

      sendJson(res, 200, rpcError(id, -32601, `Method not found: ${method}`));
    })().catch(() => {
      if (!res.headersSent) sendJson(res, 500, rpcError(null, -32603, "Internal MCP server error."));
      else res.end();
    });
  };
}
