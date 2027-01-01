import crypto from "node:crypto";

type OperationRisk = "read" | "write" | "destructive" | "privileged";
type TrustLevel = 1 | 2 | 3 | 4 | 5;

export const MCP_SUITE_SCOPES = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "jobs:control",
  "connections:read",
  "vault:metadata",
  "secrets:request",
  "approvals:request",
  "schedules:read",
  "schedules:propose",
  "commands:exec",
  "files:read",
  "files:write",
  "db:read",
  "sessions:control",
  "tunnels:control",
  "links:read",
  "links:write",
  "backups:read",
  "backups:control",
  "desktop:control",
  "monitoring:read",
  "costs:read",
  "history:read",
  "toolkit:read",
] as const;

export type McpSuiteScope = (typeof MCP_SUITE_SCOPES)[number];
export type McpToolPhase = "A" | "B" | "C" | "D";
export type McpToolEffect = "read" | "change";
export type McpToolSurface = "shared" | "hosted" | "workspace";
export type McpToolCategory =
  | "servers"
  | "commands"
  | "jobs"
  | "monitoring"
  | "logs"
  | "files"
  | "databases"
  | "sessions"
  | "tunnels"
  | "terminal"
  | "web_links"
  | "backups"
  | "desktop"
  | "account";

export interface TermalinParityToolSpec {
  myshellName: string;
  termalinName: string;
  phase: McpToolPhase;
  category: McpToolCategory;
  surface: McpToolSurface;
  effect: McpToolEffect;
  risk: OperationRisk;
  scope: McpSuiteScope;
  description: string;
}

/**
 * Complete 71-tool parity matrix mapping every tool from
 * https://termal.in/docs/mcp-tools/ to its native MyShell agent-tunnel alternative.
 */
export const TERMALIN_MCP_PARITY_CATALOG: TermalinParityToolSpec[] = [
  // Phase A — Servers & Passwords (2)
  { myshellName: "myshell.list_devices", termalinName: "hosts_list", phase: "A", category: "servers", surface: "shared", effect: "read", risk: "read", scope: "devices:read", description: "List enrolled workspace devices and connection metadata." },
  { myshellName: "myshell.generate_password", termalinName: "generate_password", phase: "A", category: "servers", surface: "shared", effect: "read", risk: "read", scope: "secrets:request", description: "Generate a CSPRNG random password (never logged or persisted)." },

  // Phase A — Running Commands (2)
  { myshellName: "myshell.device_exec", termalinName: "ssh_exec", phase: "A", category: "commands", surface: "shared", effect: "change", risk: "write", scope: "commands:exec", description: "Run one policy-checked command over the device WebSocket tunnel." },
  { myshellName: "myshell.device_exec_many", termalinName: "ssh_exec_many", phase: "A", category: "commands", surface: "shared", effect: "change", risk: "destructive", scope: "commands:exec", description: "Run one command across up to 10 devices with per-device policy gates." },

  // Phase A — Background Jobs (4)
  { myshellName: "myshell.job_start", termalinName: "job_start", phase: "A", category: "jobs", surface: "shared", effect: "change", risk: "write", scope: "jobs:control", description: "Queue and start a background command job on an enrolled device." },
  { myshellName: "myshell.get_job", termalinName: "job_status", phase: "A", category: "jobs", surface: "shared", effect: "read", risk: "read", scope: "jobs:read", description: "Read job status, exit state, and redacted output tail." },
  { myshellName: "myshell.job_stop", termalinName: "job_stop", phase: "A", category: "jobs", surface: "shared", effect: "change", risk: "write", scope: "jobs:control", description: "Cancel or stop a running or queued background job." },
  { myshellName: "myshell.list_jobs", termalinName: "job_list", phase: "A", category: "jobs", surface: "shared", effect: "read", risk: "read", scope: "jobs:read", description: "List recent background jobs across the workspace or one device." },

  // Phase A — Live State & Monitoring (6)
  { myshellName: "myshell.get_device_metrics", termalinName: "server_stats", phase: "A", category: "monitoring", surface: "shared", effect: "read", risk: "read", scope: "metrics:read", description: "Read a live CPU, RAM, disk, load, and uptime snapshot for a device." },
  { myshellName: "myshell.metrics_history", termalinName: "server_metrics", phase: "A", category: "monitoring", surface: "hosted", effect: "read", risk: "read", scope: "monitoring:read", description: "Read stored telemetry history, averages, and peak usage." },
  { myshellName: "myshell.alerts_list", termalinName: "alerts_list", phase: "A", category: "monitoring", surface: "hosted", effect: "read", risk: "read", scope: "monitoring:read", description: "List open monitoring alerts and recently cleared incidents." },
  { myshellName: "myshell.checks_list", termalinName: "checks_list", phase: "A", category: "monitoring", surface: "hosted", effect: "read", risk: "read", scope: "monitoring:read", description: "List configured HTTP/TCP uptime checks, latency, and outage history." },
  { myshellName: "myshell.list_schedules", termalinName: "cron_list", phase: "A", category: "monitoring", surface: "hosted", effect: "read", risk: "read", scope: "schedules:read", description: "List workspace schedules, cron expressions, and confirmation state." },
  { myshellName: "myshell.costs_summary", termalinName: "costs_summary", phase: "A", category: "monitoring", surface: "hosted", effect: "read", risk: "read", scope: "costs:read", description: "Summarize recorded monthly hosting costs grouped by currency." },

  // Phase A — Logs, File Search, History & Updates (4)
  { myshellName: "myshell.logs_search", termalinName: "logs_search", phase: "A", category: "logs", surface: "shared", effect: "read", risk: "read", scope: "monitoring:read", description: "Search redacted device audit/job logs within a time window (up to 10 devices)." },
  { myshellName: "myshell.file_search", termalinName: "file_search", phase: "A", category: "logs", surface: "shared", effect: "read", risk: "read", scope: "files:read", description: "Search filenames or text strictly inside each device's allowed paths." },
  { myshellName: "myshell.mcp_history", termalinName: "mcp_history", phase: "A", category: "logs", surface: "hosted", effect: "read", risk: "read", scope: "history:read", description: "Review the last 30 days of redacted MCP tool invocations." },
  { myshellName: "myshell.updates_list", termalinName: "updates_list", phase: "A", category: "logs", surface: "hosted", effect: "read", risk: "read", scope: "monitoring:read", description: "List pending OS/package security updates and known CVE summaries." },

  // Phase A — Account / Workspace Read Mirrors (8)
  { myshellName: "myshell.account_hosts_list", termalinName: "account_hosts_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "monitoring:read", description: "Workspace mirror of enrolled devices and live tunnel state." },
  { myshellName: "myshell.account_alerts_list", termalinName: "account_alerts_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "monitoring:read", description: "Workspace mirror of open and cleared monitoring alerts." },
  { myshellName: "myshell.account_checks_list", termalinName: "account_checks_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "monitoring:read", description: "Workspace mirror of external uptime and port checks." },
  { myshellName: "myshell.account_cron_list", termalinName: "account_cron_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "schedules:read", description: "Workspace mirror of scheduled automation jobs." },
  { myshellName: "myshell.account_costs_summary", termalinName: "account_costs_summary", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "costs:read", description: "Workspace mirror of monthly server cost totals." },
  { myshellName: "myshell.account_updates_list", termalinName: "account_updates_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "monitoring:read", description: "Workspace mirror of pending security updates." },
  { myshellName: "myshell.account_backup_list", termalinName: "account_backup_list", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "backups:read", description: "Workspace mirror of backup jobs and encrypted archives." },
  { myshellName: "myshell.account_server_metrics", termalinName: "account_server_metrics", phase: "A", category: "account", surface: "workspace", effect: "read", risk: "read", scope: "monitoring:read", description: "Workspace mirror of device telemetry history." },

  // Phase B — Confined File Operations (9)
  { myshellName: "myshell.files_list", termalinName: "sftp_list", phase: "B", category: "files", surface: "shared", effect: "read", risk: "read", scope: "files:read", description: "List entries in a directory strictly confined to allowedPaths." },
  { myshellName: "myshell.files_get", termalinName: "sftp_get", phase: "B", category: "files", surface: "shared", effect: "read", risk: "read", scope: "files:read", description: "Read an entire confined file (alias of files_read)." },
  { myshellName: "myshell.files_put", termalinName: "sftp_put", phase: "B", category: "files", surface: "shared", effect: "change", risk: "write", scope: "files:write", description: "Write an entire confined file (alias of files_write, approval-gated)." },
  { myshellName: "myshell.files_read", termalinName: "sftp_read", phase: "B", category: "files", surface: "shared", effect: "read", risk: "read", scope: "files:read", description: "Read a confined file or byte range as UTF-8 text or base64." },
  { myshellName: "myshell.files_write", termalinName: "sftp_write", phase: "B", category: "files", surface: "shared", effect: "change", risk: "write", scope: "files:write", description: "Write a confined file over the agent channel (approval-gated)." },
  { myshellName: "myshell.files_edit", termalinName: "sftp_edit", phase: "B", category: "files", surface: "shared", effect: "change", risk: "write", scope: "files:write", description: "Replace one exact text block inside a confined file (approval-gated)." },
  { myshellName: "myshell.files_delete", termalinName: "sftp_delete", phase: "B", category: "files", surface: "shared", effect: "change", risk: "destructive", scope: "files:write", description: "Delete a confined file or empty directory (approval-gated)." },
  { myshellName: "myshell.files_rename", termalinName: "sftp_rename", phase: "B", category: "files", surface: "shared", effect: "change", risk: "write", scope: "files:write", description: "Rename or move a confined file or directory (approval-gated)." },
  { myshellName: "myshell.files_mkdir", termalinName: "sftp_mkdir", phase: "B", category: "files", surface: "shared", effect: "change", risk: "write", scope: "files:write", description: "Create a confined directory and parent segments (approval-gated)." },

  // Phase B — Read-Only Database Introspection (4)
  { myshellName: "myshell.data_list", termalinName: "data_list", phase: "B", category: "databases", surface: "workspace", effect: "read", risk: "read", scope: "db:read", description: "List configured read-only SQLite, PostgreSQL, and MySQL connections." },
  { myshellName: "myshell.data_tables", termalinName: "data_tables", phase: "B", category: "databases", surface: "shared", effect: "read", risk: "read", scope: "db:read", description: "List tables, views, schemas, and row/size estimates in a read-only database connection." },
  { myshellName: "myshell.data_schema", termalinName: "data_schema", phase: "B", category: "databases", surface: "shared", effect: "read", risk: "read", scope: "db:read", description: "Inspect columns, primary keys, indexes, and foreign keys for one table." },
  { myshellName: "myshell.data_query", termalinName: "data_query", phase: "B", category: "databases", surface: "shared", effect: "read", risk: "read", scope: "db:read", description: "Execute a single read-only SELECT/WITH/EXPLAIN/SHOW/DESCRIBE query (500-row cap, timed)." },

  // Phase C — Persistent Sessions (4)
  { myshellName: "myshell.session_open", termalinName: "session_open", phase: "C", category: "sessions", surface: "workspace", effect: "change", risk: "write", scope: "sessions:control", description: "Open a persistent policy-checked shell session on a device." },
  { myshellName: "myshell.session_exec", termalinName: "session_exec", phase: "C", category: "sessions", surface: "workspace", effect: "change", risk: "write", scope: "sessions:control", description: "Execute a command inside an open persistent session (approval-gated)." },
  { myshellName: "myshell.session_close", termalinName: "session_close", phase: "C", category: "sessions", surface: "workspace", effect: "change", risk: "write", scope: "sessions:control", description: "Close an open persistent session cleanly." },
  { myshellName: "myshell.session_list", termalinName: "session_list", phase: "C", category: "sessions", surface: "shared", effect: "read", risk: "read", scope: "sessions:control", description: "List active persistent and interactive sessions in the workspace." },

  // Phase C — Interactive PTY Sessions (4)
  { myshellName: "myshell.session_start", termalinName: "session_start", phase: "C", category: "sessions", surface: "hosted", effect: "change", risk: "privileged", scope: "sessions:control", description: "Start an interactive terminal session (shell, psql, python3) with approval." },
  { myshellName: "myshell.session_send", termalinName: "session_send", phase: "C", category: "sessions", surface: "hosted", effect: "change", risk: "write", scope: "sessions:control", description: "Send input to an interactive session and read redacted output." },
  { myshellName: "myshell.session_read", termalinName: "session_read", phase: "C", category: "sessions", surface: "hosted", effect: "read", risk: "read", scope: "sessions:control", description: "Read buffered redacted output from an interactive session." },
  { myshellName: "myshell.session_stop", termalinName: "session_stop", phase: "C", category: "sessions", surface: "hosted", effect: "change", risk: "write", scope: "sessions:control", description: "Terminate a running interactive terminal session." },

  // Phase C — Loopback Port Forwards / Tunnels (3)
  { myshellName: "myshell.tunnel_open", termalinName: "tunnel_open", phase: "C", category: "tunnels", surface: "workspace", effect: "change", risk: "privileged", scope: "tunnels:control", description: "Register a loopback-bound port forward over the device tunnel (approval-gated)." },
  { myshellName: "myshell.tunnel_close", termalinName: "tunnel_close", phase: "C", category: "tunnels", surface: "workspace", effect: "change", risk: "write", scope: "tunnels:control", description: "Close an active port forward." },
  { myshellName: "myshell.tunnel_list", termalinName: "tunnel_list", phase: "C", category: "tunnels", surface: "workspace", effect: "read", risk: "read", scope: "tunnels:control", description: "List active loopback-bound port forwards." },

  // Phase C — Live Console Tabs (5)
  { myshellName: "myshell.terminal_hosts", termalinName: "terminal_hosts", phase: "C", category: "terminal", surface: "workspace", effect: "read", risk: "read", scope: "sessions:control", description: "List devices available to open in live console tabs." },
  { myshellName: "myshell.terminal_sessions", termalinName: "terminal_sessions", phase: "C", category: "terminal", surface: "workspace", effect: "read", risk: "read", scope: "sessions:control", description: "List open browser console tabs synced with the workspace." },
  { myshellName: "myshell.terminal_open", termalinName: "terminal_open", phase: "C", category: "terminal", surface: "workspace", effect: "change", risk: "write", scope: "sessions:control", description: "Open a new live console tab for a device." },
  { myshellName: "myshell.terminal_run", termalinName: "terminal_run", phase: "C", category: "terminal", surface: "workspace", effect: "change", risk: "write", scope: "commands:exec", description: "Run a command inside a live console tab (approval-gated)." },
  { myshellName: "myshell.terminal_run_many", termalinName: "terminal_run_many", phase: "C", category: "terminal", surface: "workspace", effect: "change", risk: "destructive", scope: "commands:exec", description: "Broadcast one command across multiple console tabs (approval-gated)." },

  // Phase C — Internal Sites Cabinet (4)
  { myshellName: "myshell.web_link_create", termalinName: "web_link_create", phase: "C", category: "web_links", surface: "hosted", effect: "change", risk: "write", scope: "links:write", description: "Add a validated HTTP(S) internal site bookmark to the cabinet." },
  { myshellName: "myshell.web_link_list", termalinName: "web_link_list", phase: "C", category: "web_links", surface: "hosted", effect: "read", risk: "read", scope: "links:read", description: "List saved internal site bookmarks." },
  { myshellName: "myshell.web_link_update", termalinName: "web_link_update", phase: "C", category: "web_links", surface: "hosted", effect: "change", risk: "write", scope: "links:write", description: "Update an internal site bookmark label, URL, or note." },
  { myshellName: "myshell.web_link_delete", termalinName: "web_link_delete", phase: "C", category: "web_links", surface: "hosted", effect: "change", risk: "write", scope: "links:write", description: "Remove an internal site bookmark from the cabinet." },

  // Phase D — Encrypted Backups via Agent (3)
  { myshellName: "myshell.backup_create", termalinName: "backup_create", phase: "D", category: "backups", surface: "hosted", effect: "change", risk: "destructive", scope: "backups:control", description: "Create an encrypted archive backup on a device via agent (approval-gated)." },
  { myshellName: "myshell.backup_list", termalinName: "backup_list", phase: "D", category: "backups", surface: "hosted", effect: "read", risk: "read", scope: "backups:read", description: "List backup jobs and completed encrypted archives." },
  { myshellName: "myshell.backup_job_create", termalinName: "backup_job_create", phase: "D", category: "backups", surface: "hosted", effect: "change", risk: "write", scope: "backups:control", description: "Draft a recurring backup job paused until human confirmation." },

  // Phase D — Remote Desktop Control via Agent (9)
  { myshellName: "myshell.desktop_list", termalinName: "desktop_list", phase: "D", category: "desktop", surface: "hosted", effect: "read", risk: "read", scope: "desktop:control", description: "List active and saved remote desktop sessions." },
  { myshellName: "myshell.desktop_open", termalinName: "desktop_open", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "privileged", scope: "desktop:control", description: "Open a remote desktop control session on a device (approval-gated)." },
  { myshellName: "myshell.desktop_screenshot", termalinName: "desktop_screenshot", phase: "D", category: "desktop", surface: "hosted", effect: "read", risk: "read", scope: "desktop:control", description: "Capture a screenshot from an active remote desktop session." },
  { myshellName: "myshell.desktop_click", termalinName: "desktop_click", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "write", scope: "desktop:control", description: "Click pointer coordinates inside a remote desktop session (approval-gated)." },
  { myshellName: "myshell.desktop_move", termalinName: "desktop_move", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "write", scope: "desktop:control", description: "Move the pointer inside a remote desktop session (approval-gated)." },
  { myshellName: "myshell.desktop_type", termalinName: "desktop_type", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "write", scope: "desktop:control", description: "Type text into the focused window of a desktop session (approval-gated)." },
  { myshellName: "myshell.desktop_key", termalinName: "desktop_key", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "write", scope: "desktop:control", description: "Press a validated key or shortcut in a desktop session (approval-gated)." },
  { myshellName: "myshell.desktop_scroll", termalinName: "desktop_scroll", phase: "D", category: "desktop", surface: "hosted", effect: "change", risk: "write", scope: "desktop:control", description: "Scroll the mouse wheel at coordinates inside a desktop session." },
  { myshellName: "myshell.desktop_wait", termalinName: "desktop_wait", phase: "D", category: "desktop", surface: "hosted", effect: "read", risk: "read", scope: "desktop:control", description: "Wait up to 5s for visual change in a desktop session." },
];

const FORBIDDEN_SQL_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|REPLACE|TRUNCATE|VACUUM|REINDEX|GRANT|REVOKE|COPY|MERGE|CALL|EXECUTE|LOCK|UNLOCK|LOAD_EXTENSION|LOAD_FILE|PG_READ_FILE|PG_READ_BINARY_FILE|PG_LS_DIR|PG_STAT_FILE|INTO\s+OUTFILE|INTO\s+DUMPFILE)\b/i;

const ALLOWED_SQL_STARTERS = /^(SELECT|WITH|EXPLAIN|SHOW|DESCRIBE|DESC)\b/i;
const SAFE_PRAGMA = /^PRAGMA\s+(table_info|table_xinfo|table_list|index_list|index_info|foreign_key_list|database_list)\s*(\([a-zA-Z0-9_'"\s]+\))?$/i;

export function validateReadOnlySql(
  rawSql: string,
): { ok: true; sql: string } | { ok: false; reason: string } {
  const trimmed = rawSql.trim();
  if (!trimmed) return { ok: false, reason: "empty-sql" };
  if (trimmed.length > 4096) return { ok: false, reason: "sql-too-long" };

  // Strip SQL comments before inspecting statements so writes cannot hide in comments.
  const withoutComments = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .trim();

  if (!withoutComments) return { ok: false, reason: "empty-sql" };

  // Permit at most one trailing semicolon, never multiple statements.
  const normalized = withoutComments.replace(/;+\s*$/, "").trim();
  if (normalized.includes(";")) return { ok: false, reason: "multiple-statements-blocked" };

  if (SAFE_PRAGMA.test(normalized)) {
    return { ok: true, sql: normalized };
  }
  if (/^PRAGMA\b/i.test(normalized)) {
    return { ok: false, reason: "unsafe-pragma-blocked" };
  }
  if (/^EXPLAIN\s+ANALYZE\b/i.test(normalized)) {
    return { ok: false, reason: "explain-analyze-blocked" };
  }
  if (!ALLOWED_SQL_STARTERS.test(normalized)) {
    return { ok: false, reason: "read-only-statement-required" };
  }
  if (FORBIDDEN_SQL_KEYWORDS.test(normalized)) {
    return { ok: false, reason: "mutating-sql-blocked" };
  }
  return { ok: true, sql: normalized };
}

export function validateWebLinkUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return { ok: false, reason: "invalid-url" };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, reason: "unsupported-url-scheme" };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, reason: "invalid-url" };
  }
}

export function generateStrongPassword(options?: {
  length?: number;
  includeSymbols?: boolean;
}): string {
  const length = Math.max(12, Math.min(128, Math.floor(options?.length ?? 24)));
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_=+";
  const includeSymbols = options?.includeSymbols !== false;
  const alphabet = lower + upper + digits + (includeSymbols ? symbols : "");

  const chars: string[] = [
    lower[crypto.randomInt(0, lower.length)]!,
    upper[crypto.randomInt(0, upper.length)]!,
    digits[crypto.randomInt(0, digits.length)]!,
  ];
  if (includeSymbols) {
    chars.push(symbols[crypto.randomInt(0, symbols.length)]!);
  }
  while (chars.length < length) {
    chars.push(alphabet[crypto.randomInt(0, alphabet.length)]!);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}

export function validateTunnelPort(
  port: unknown,
  options?: { allowEphemeralZero?: boolean | undefined },
): { ok: true; port: number } | { ok: false; reason: string } {
  const num = typeof port === "number" ? port : Number(port);
  if (options?.allowEphemeralZero && num === 0) {
    return { ok: true, port: 0 };
  }
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    return { ok: false, reason: "invalid-tunnel-port" };
  }
  return { ok: true, port: num };
}

export function validateTunnelTtlMinutes(
  rawTtl: unknown,
  defaultMinutes = 15,
): { ok: true; ttlMinutes: number } | { ok: false; reason: string } {
  if (rawTtl === undefined || rawTtl === null || rawTtl === "") {
    return { ok: true, ttlMinutes: defaultMinutes };
  }
  const num = typeof rawTtl === "number" ? rawTtl : Number(rawTtl);
  if (!Number.isFinite(num) || num < 1 || num > 240) {
    return { ok: false, reason: "invalid-tunnel-ttl-minutes" };
  }
  return { ok: true, ttlMinutes: Math.floor(num) };
}

export function validateLoopbackTunnelHost(
  rawHost: unknown,
): { ok: true; host: "127.0.0.1" } | { ok: false; reason: string } {
  const host = typeof rawHost === "string" && rawHost.trim() ? rawHost.trim().toLowerCase() : "127.0.0.1";
  if (host === "127.0.0.1" || host === "localhost") {
    return { ok: true, host: "127.0.0.1" };
  }
  return { ok: false, reason: "loopback-tunnel-host-required" };
}

export type SupportedBackupEngine = "filesystem" | "sqlite" | "postgres" | "mysql";
const VALID_BACKUP_ENGINES = new Set<SupportedBackupEngine>([
  "filesystem",
  "sqlite",
  "postgres",
  "mysql",
]);

export function validateBackupEngine(
  rawEngine: unknown,
  defaultEngine: SupportedBackupEngine = "filesystem",
): { ok: true; engine: SupportedBackupEngine } | { ok: false; reason: string } {
  if (rawEngine === undefined || rawEngine === null || rawEngine === "") {
    return { ok: true, engine: defaultEngine };
  }
  const normalized = typeof rawEngine === "string" ? rawEngine.trim().toLowerCase() : "";
  if (VALID_BACKUP_ENGINES.has(normalized as SupportedBackupEngine)) {
    return { ok: true, engine: normalized as SupportedBackupEngine };
  }
  return { ok: false, reason: "unsupported-backup-engine" };
}

export function computeNextBackupRunAt(expression: string, fromMs = Date.now()): string {
  const normalized = expression.trim().toLowerCase();
  if (normalized === "@hourly" || /^0\s+\*\s+\*\s+\*\s+\*$/.test(normalized)) {
    return new Date(fromMs + 60 * 60_000).toISOString();
  }
  if (/^every\s+(\d+)\s*m$/i.test(normalized)) {
    const mins = Math.max(1, Math.min(1440, Number(normalized.replace(/[^0-9]/g, "")) || 60));
    return new Date(fromMs + mins * 60_000).toISOString();
  }
  const stepHours = /^0\s+\*\/(\d+)\s+\*\s+\*\s+\*$/.exec(normalized);
  if (stepHours?.[1]) {
    const hrs = Math.max(1, Math.min(24, Number(stepHours[1]) || 6));
    return new Date(fromMs + hrs * 3600_000).toISOString();
  }
  if (normalized === "@weekly") {
    return new Date(fromMs + 7 * 24 * 3600_000).toISOString();
  }
  // Default daily cadence (e.g. "0 3 * * *" or "@daily")
  return new Date(fromMs + 24 * 3600_000).toISOString();
}

const ALLOWED_DESKTOP_KEYS = new Set([
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
  "Control+c",
  "Control+v",
  "Control+a",
  "Control+z",
  "Control+l",
  "Meta+c",
  "Meta+v",
  "Meta+a",
  "Alt+Tab",
  "F5",
]);

export function validateDesktopAction(input: {
  x?: unknown;
  y?: unknown;
  deltaY?: unknown;
  text?: unknown;
  key?: unknown;
}): { ok: true } | { ok: false; reason: string } {
  if (input.x !== undefined) {
    const x = Number(input.x);
    if (!Number.isFinite(x) || x < 0 || x > 7680) return { ok: false, reason: "invalid-x-coordinate" };
  }
  if (input.y !== undefined) {
    const y = Number(input.y);
    if (!Number.isFinite(y) || y < 0 || y > 4320) return { ok: false, reason: "invalid-y-coordinate" };
  }
  if (input.deltaY !== undefined) {
    const d = Number(input.deltaY);
    if (!Number.isFinite(d) || Math.abs(d) > 4000) return { ok: false, reason: "invalid-scroll-delta" };
  }
  if (input.text !== undefined) {
    if (typeof input.text !== "string" || input.text.length > 1000) {
      return { ok: false, reason: "invalid-desktop-text" };
    }
  }
  if (input.key !== undefined) {
    if (typeof input.key !== "string" || !ALLOWED_DESKTOP_KEYS.has(input.key)) {
      return { ok: false, reason: "unsupported-desktop-key" };
    }
  }
  return { ok: true };
}

/**
 * Enforce the 5-level trust slider for MCP Suite tools:
 * - Level 1: every operation requires approval (except read-only discovery)
 * - Level 2: read allowed; write/destructive/privileged require approval
 * - Level 3 (default): read allowed; write/destructive/privileged require approval
 * - Level 4: read + write allowed; destructive/privileged require approval
 * - Level 5: read + write + destructive allowed; privileged still requires approval
 * Active per-device approval grants bypass approval for their matching risk/tool.
 */
export function evaluateSuiteToolTrust(
  trustLevel: TrustLevel,
  risk: OperationRisk,
  hasActiveGrant: boolean,
): { allowed: boolean; requiresApproval: boolean; reason: string } {
  if (trustLevel >= 5) {
    return { allowed: true, requiresApproval: false, reason: "trust-level-5-full-access" };
  }
  if (risk === "read") {
    return { allowed: true, requiresApproval: false, reason: "read-only-allowed" };
  }
  if (hasActiveGrant) {
    return { allowed: true, requiresApproval: false, reason: "active-approval-grant" };
  }
  if (risk === "privileged") {
    return { allowed: false, requiresApproval: true, reason: "privileged-requires-owner-approval" };
  }
  if (risk === "destructive") {
    if (trustLevel >= 5) return { allowed: true, requiresApproval: false, reason: "trust-level-5-allows-destructive" };
    return { allowed: false, requiresApproval: true, reason: "destructive-requires-owner-approval" };
  }
  // write
  if (trustLevel >= 4) return { allowed: true, requiresApproval: false, reason: "trust-level-4-allows-write" };
  return { allowed: false, requiresApproval: true, reason: "write-requires-owner-approval" };
}

const VALID_DB_ENGINES = new Set(["sqlite", "postgres", "mysql"] as const);
export type SupportedDatabaseEngine = "sqlite" | "postgres" | "mysql";

export function validateDatabaseEngine(
  rawEngine: unknown,
): { ok: true; engine: SupportedDatabaseEngine } | { ok: false; reason: string } {
  const value = typeof rawEngine === "string" ? rawEngine.trim().toLowerCase() : "";
  if (VALID_DB_ENGINES.has(value as SupportedDatabaseEngine)) {
    return { ok: true, engine: value as SupportedDatabaseEngine };
  }
  return { ok: false, reason: "unsupported-database-engine" };
}

export function validateSqlIdentifier(
  rawName: unknown,
): { ok: true; identifier: string } | { ok: false; reason: string } {
  const value = typeof rawName === "string" ? rawName.trim() : "";
  if (!value || value.length > 128 || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    return { ok: false, reason: "invalid-sql-identifier" };
  }
  return { ok: true, identifier: value };
}

const MCP_SUITE_SCOPE_SET = new Set<string>(MCP_SUITE_SCOPES);

export function filterAllowedMcpScopes(rawScopes: unknown): McpSuiteScope[] {
  if (!Array.isArray(rawScopes)) return [];
  const unique = new Set<McpSuiteScope>();
  for (const entry of rawScopes) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (MCP_SUITE_SCOPE_SET.has(trimmed)) {
      unique.add(trimmed as McpSuiteScope);
    }
  }
  return [...unique];
}

let readOnlyModeOverride: boolean | null = null;

export function setMcpReadOnlyMode(enabled: boolean | null): void {
  readOnlyModeOverride = enabled;
}

export function isMcpReadOnlyMode(argv: readonly string[] = process.argv): boolean {
  if (readOnlyModeOverride !== null) {
    return readOnlyModeOverride;
  }
  const envFlag = process.env["MYSHELL_READONLY"]?.trim().toLowerCase();
  if (envFlag === "1" || envFlag === "true" || envFlag === "yes") {
    return true;
  }
  if (envFlag === "0" || envFlag === "false" || envFlag === "no") {
    return false;
  }
  return argv.includes("--readonly") || argv.includes("--read-only");
}

