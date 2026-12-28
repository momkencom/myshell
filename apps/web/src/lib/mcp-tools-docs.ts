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

interface ParityCatalogSpec {
  myshellName: string;
  termalinName: string;
  phase: "A" | "B" | "C" | "D";
  category: string;
  surface: string;
  effect: "read" | "change";
  risk: "read" | "write" | "destructive" | "privileged";
  scope: McpSuiteScope;
  description: string;
}

const TERMALIN_MCP_PARITY_CATALOG: ParityCatalogSpec[] = [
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

export interface McpDocParam {
  name: string;
  type: string;
  required: boolean;
  constraints?: string;
  descriptionEn: string;
  descriptionAr: string;
}

export interface McpDocTool {
  name: string;
  termalinName?: string;
  category: string;
  phase: "core" | "A" | "B" | "C" | "D";
  effect: "read" | "change";
  risk: "read" | "write" | "destructive" | "privileged";
  scope: McpSuiteScope;
  surface: string;
  descriptionEn: string;
  descriptionAr: string;
  params: McpDocParam[];
  exampleArgs: Record<string, unknown>;
}

export interface McpDocScopeInfo {
  scope: McpSuiteScope;
  group: string;
  descriptionEn: string;
  descriptionAr: string;
  toolCount: number;
}

export interface McpToolsReferenceData {
  tools: McpDocTool[];
  scopes: McpDocScopeInfo[];
  categories: string[];
  summary: {
    totalTools: number;
    coreTools: number;
    parityTools: number;
    readTools: number;
    changeTools: number;
    totalScopes: number;
    totalCategories: number;
  };
}

const p = (
  name: string,
  type: string,
  required: boolean,
  descriptionEn: string,
  descriptionAr: string,
  constraints?: string,
): McpDocParam => ({
  name,
  type,
  required,
  descriptionEn,
  descriptionAr,
  ...(constraints ? { constraints } : {}),
});

const DEVICE_ID = p("deviceId", "string", true, "Workspace device identifier.", "معرّف الجهاز داخل مساحة العمل.", "1–128 chars");
const SESSION_ID = p("sessionId", "string", true, "Active session identifier.", "معرّف الجلسة النشطة.", "1–128 chars");
const PATH_ARG = p("path", "string", true, "Path strictly confined to device allowedPaths.", "مسار مقيد داخل المسارات المسموحة للجهاز.", "1–512 chars");
const CMD_ARG = p("command", "string", true, "Command string evaluated by trust & device policy.", "الأمر المطلوب تنفيذه بعد فحص مستوى الثقة وسياسة الجهاز.", "1–4096 chars");

const TOOL_PARAMS: Record<string, McpDocParam[]> = {
  "myshell.list_devices": [],
  "myshell.get_device": [p("id", "string", true, "Device identifier.", "معرّف الجهاز.", "1–128 chars")],
  "myshell.get_device_metrics": [DEVICE_ID],
  "myshell.get_account_limits": [],
  "myshell.list_jobs": [
    p("deviceId", "string", false, "Filter jobs by device.", "تصفية المهام حسب الجهاز.", "max 128 chars"),
    p("status", "string", false, "Filter by job state.", "تصفية حسب حالة المهمة.", "queued | running | completed | failed | cancelled"),
  ],
  "myshell.get_job": [
    p("id", "string", false, "Job identifier (alias of jobId).", "معرّف المهمة (بديل عن jobId).", "1–128 chars"),
    p("jobId", "string", false, "Job identifier (alias of id).", "معرّف المهمة (بديل عن id).", "1–128 chars"),
  ],
  "myshell.list_mcp_connections": [],
  "myshell.list_vault_refs": [
    p("prefix", "string", false, "Optional Vault path prefix filter.", "بادئة مسار الخزنة للتصفية.", "max 128 chars"),
  ],
  "myshell.request_secret": [
    p("name", "string", true, "Secret reference label.", "اسم مرجع السر.", "1–128 chars"),
    p("path", "string", false, "Target Vault path.", "المسار داخل الخزنة.", "max 160 chars"),
    p("description", "string", false, "Human context shown on the browser form.", "وصف يظهر في نموذج الإدخال بالمتصفح.", "max 280 chars"),
    p("scope", "string", false, "Secret visibility scope.", "نطاق إتاحة السر.", "workspace | device | service"),
    p("allowedDeviceIds", "string[]", false, "Restrict usage to specific devices.", "تقييد الاستخدام بأجهزة محددة."),
    p("isOneTime", "boolean", false, "Consume secret after first use.", "حذف الصلاحية بعد أول استخدام."),
  ],
  "myshell.request_approval": [
    DEVICE_ID,
    p("toolName", "string", true, "Tool name requesting approval.", "اسم الأداة الطالبة للموافقة.", "1–128 chars"),
    p("risk", "string", false, "Risk classification.", "تصنيف المخاطرة.", "read | write | destructive | privileged"),
    p("command", "string", false, "Command preview for reviewer.", "معاينة الأمر للمراجع.", "max 280 chars"),
    p("path", "string", false, "Target path preview.", "معاينة المسار المستهدف.", "max 280 chars"),
    p("reason", "string", false, "Justification for approval request.", "سبب طلب الموافقة.", "max 280 chars"),
  ],
  "myshell.list_schedules": [],
  "myshell.propose_schedule": [
    p("name", "string", true, "Schedule name.", "اسم الجدول.", "1–128 chars"),
    DEVICE_ID,
    p("toolName", "string", true, "Tool to run on each tick.", "الأداة التي تُشغَّل في كل دورة.", "1–128 chars"),
    p("kind", "string", true, "Schedule cadence type.", "نوع التكرار.", "cron | interval"),
    p("expression", "string", true, "Cron or interval expression (e.g. 1h).", "تعبير cron أو فاصل زمني (مثل 1h).", "1–64 chars"),
    p("risk", "string", false, "Risk tier of the scheduled tool.", "مستوى مخاطرة الأداة المجدولة.", "read | write | destructive | privileged"),
    p("timezone", "string", false, "IANA timezone name.", "المنطقة الزمنية IANA.", "max 64 chars"),
    p("command", "string", false, "Optional command payload.", "أمر اختياري.", "max 280 chars"),
    p("path", "string", false, "Optional target path.", "مسار اختياري.", "max 280 chars"),
    p("summary", "string", false, "Human-readable schedule summary.", "وصف مختصر للجدول.", "max 280 chars"),
    p("secretRefs", "string[]", false, "Referenced Vault secret paths.", "مراجع أسرار الخزنة المستخدمة."),
  ],
  "myshell.backup_verify": [
    p("archiveId", "string", false, "Backup archive identifier (alias of id).", "معرّف أرشيف النسخة الاحتياطية.", "1–128 chars"),
    p("id", "string", false, "Alias of archiveId.", "بديل عن archiveId.", "1–128 chars"),
  ],
  "myshell.backup_job_run": [
    p("jobId", "string", false, "Confirmed backup job identifier (alias of id).", "معرّف مهمة النسخ المؤكّدة.", "1–128 chars"),
    p("id", "string", false, "Alias of jobId.", "بديل عن jobId.", "1–128 chars"),
  ],
  "myshell.tunnel_status": [
    p("tunnelId", "string", false, "Tunnel identifier (alias of id).", "معرّف النفق.", "1–128 chars"),
    p("id", "string", false, "Alias of tunnelId.", "بديل عن tunnelId.", "1–128 chars"),
    p("probe", "boolean", false, "Run a live TCP reachability probe on the target.", "تشغيل فحص اتصال TCP حي على الهدف."),
  ],
  "myshell.generate_password": [
    p("length", "number", false, "Password length generated via CSPRNG.", "طول كلمة المرور المولدة عشوائياً.", "12–128, default 24"),
    p("includeSymbols", "boolean", false, "Include punctuation symbols.", "تضمين الرموز الخاصة.", "default true"),
  ],
  "myshell.device_exec": [
    DEVICE_ID,
    CMD_ARG,
    p("cwd", "string", false, "Optional working directory confined inside device allowedPaths.", "مجلد العمل الاختياري المقيد داخل المسارات المسموحة.", "1–512 chars"),
  ],
  "myshell.terminal_run": [
    DEVICE_ID,
    CMD_ARG,
    p("cwd", "string", false, "Optional working directory confined inside device allowedPaths.", "مجلد العمل الاختياري المقيد داخل المسارات المسموحة.", "1–512 chars"),
  ],
  "myshell.device_exec_many": [
    p("deviceIds", "string[]", true, "Target device identifiers.", "قائمة معرّفات الأجهزة المستهدفة.", "1–10 items"),
    CMD_ARG,
    p("cwd", "string", false, "Optional working directory confined inside each device's allowedPaths.", "مجلد العمل الاختياري المقيد داخل المسارات المسموحة.", "1–512 chars"),
  ],
  "myshell.terminal_run_many": [
    p("deviceIds", "string[]", true, "Target device identifiers.", "قائمة معرّفات الأجهزة المستهدفة.", "1–10 items"),
    CMD_ARG,
    p("cwd", "string", false, "Optional working directory confined inside each device's allowedPaths.", "مجلد العمل الاختياري المقيد داخل المسارات المسموحة.", "1–512 chars"),
  ],
  "myshell.job_start": [
    DEVICE_ID,
    CMD_ARG,
    p("cwd", "string", false, "Optional working directory confined inside device allowedPaths.", "مجلد العمل الاختياري المقيد داخل المسارات المسموحة.", "1–512 chars"),
    p("summary", "string", false, "Short summary for the job list.", "ملخص قصير للمهمة.", "max 280 chars"),
  ],
  "myshell.job_stop": [
    p("jobId", "string", false, "Running or queued job ID.", "معرّف المهمة الجارية أو المنتظرة.", "1–128 chars"),
    p("id", "string", false, "Alias of jobId.", "بديل عن jobId.", "1–128 chars"),
  ],
  "myshell.metrics_history": [
    p("deviceId", "string", false, "Optional device filter.", "تصفية اختيارية حسب الجهاز.", "max 128 chars"),
    p("limit", "number", false, "Maximum telemetry samples returned.", "الحد الأقصى للعينات.", "1–200, default 50"),
  ],
  "myshell.account_server_metrics": [
    p("deviceId", "string", false, "Optional device filter.", "تصفية اختيارية حسب الجهاز.", "max 128 chars"),
    p("limit", "number", false, "Maximum telemetry samples returned.", "الحد الأقصى للعينات.", "1–200, default 50"),
  ],
  "myshell.alerts_list": [p("status", "string", false, "Filter alerts by status (e.g. open).", "تصفية التنبيهات حسب الحالة.", "max 64 chars")],
  "myshell.account_alerts_list": [p("status", "string", false, "Filter alerts by status (e.g. open).", "تصفية التنبيهات حسب الحالة.", "max 64 chars")],
  "myshell.logs_search": [
    p("query", "string", false, "Case-insensitive text filter.", "نص البحث غير الحساس لحالة الأحرف.", "max 256 chars"),
    p("deviceIds", "string[]", false, "Optional list of devices to scope search.", "قائمة أجهزة لتضييق البحث.", "max 10 items"),
    p("limit", "number", false, "Maximum log entries returned.", "الحد الأقصى لعدد السجلات.", "1–200, default 50"),
  ],
  "myshell.mcp_history": [
    p("limit", "number", false, "Maximum 30-day history entries.", "الحد الأقصى لسجلات آخر 30 يوماً.", "1–200, default 100"),
  ],
  "myshell.file_search": [
    DEVICE_ID,
    PATH_ARG,
    p("query", "string", true, "Filename or UTF-8 text substring (max 200 files scanned, symlinks blocked).", "جزء من اسم الملف أو نص داخله مع منع الخروج عبر الروابط الرمزية.", "1–256 chars"),
  ],
  "myshell.files_list": [DEVICE_ID, PATH_ARG],
  "myshell.files_get": [DEVICE_ID, PATH_ARG],
  "myshell.files_read": [DEVICE_ID, PATH_ARG],
  "myshell.files_mkdir": [DEVICE_ID, PATH_ARG],
  "myshell.files_delete": [DEVICE_ID, PATH_ARG],
  "myshell.files_write": [
    DEVICE_ID,
    PATH_ARG,
    p("content", "string", true, "UTF-8 file content to write.", "محتوى الملف بصيغة UTF-8.", "max 512 KB"),
  ],
  "myshell.files_put": [
    DEVICE_ID,
    PATH_ARG,
    p("content", "string", true, "UTF-8 file content to write.", "محتوى الملف بصيغة UTF-8.", "max 512 KB"),
  ],
  "myshell.files_edit": [
    DEVICE_ID,
    PATH_ARG,
    p("oldText", "string", true, "Exact unique block to replace (must match once).", "النص الأصلي الفريد المطلوب استبداله.", "min 1 char"),
    p("newText", "string", true, "Replacement UTF-8 text.", "النص الجديد البديل.", "result max 512 KB"),
  ],
  "myshell.files_rename": [
    DEVICE_ID,
    PATH_ARG,
    p("destination", "string", true, "Target path within allowedPaths.", "المسار الجديد داخل المسارات المسموحة.", "1–512 chars"),
  ],
  "myshell.data_list": [],
  "myshell.data_tables": [
    p("connectionId", "string", false, "Read-only database connection ID.", "معرّف اتصال قاعدة البيانات.", "max 128 chars"),
    p("schema", "string", false, "Optional schema name (Postgres/MySQL).", "اسم المخطط إن وجد.", "max 128 chars"),
  ],
  "myshell.data_schema": [
    p("connectionId", "string", false, "Read-only database connection ID.", "معرّف اتصال قاعدة البيانات.", "max 128 chars"),
    p("schema", "string", false, "Optional schema name.", "اسم المخطط إن وجد.", "max 128 chars"),
    p("table", "string", true, "Table identifier to inspect.", "اسم الجدول المطلوب فحصه.", "1–128 chars"),
  ],
  "myshell.data_query": [
    p("connectionId", "string", false, "Read-only database connection ID.", "معرّف اتصال قاعدة البيانات.", "max 128 chars"),
    p("sql", "string", true, "Single read-only SELECT, WITH, EXPLAIN, SHOW, or DESCRIBE statement.", "استعلام قراءة فقط واحد.", "1–4096 chars"),
    p("explain", "boolean", false, "Return query execution plan instead of rows.", "إرجاع خطة التنفيذ بدلاً من الصفوف."),
  ],
  "myshell.session_open": [
    DEVICE_ID,
    p("program", "string", false, "Program label (default shell).", "البرنامج المطلوب (الافتراضي shell).", "max 48 chars"),
    p("label", "string", false, "Human-readable session label.", "تسمية الجلسة.", "max 100 chars"),
  ],
  "myshell.session_start": [
    DEVICE_ID,
    p("program", "string", false, "Interactive program (shell, psql, python3).", "البرنامج التفاعلي.", "max 48 chars"),
    p("label", "string", false, "Human-readable session label.", "تسمية الجلسة.", "max 100 chars"),
  ],
  "myshell.terminal_open": [
    DEVICE_ID,
    p("program", "string", false, "Optional console program.", "البرنامج الاختياري.", "max 48 chars"),
    p("label", "string", false, "Tab label in console.", "عنوان التبويب.", "max 100 chars"),
  ],
  "myshell.session_exec": [
    SESSION_ID,
    p("command", "string", false, "Command to execute (or use input).", "الأمر المراد تنفيذه.", "max 4096 chars"),
    p("input", "string", false, "Alias of command.", "بديل عن command.", "max 4096 chars"),
  ],
  "myshell.session_send": [
    SESSION_ID,
    p("input", "string", false, "Input text to send (or use command).", "النص المراد إرساله.", "max 4096 chars"),
    p("command", "string", false, "Alias of input.", "بديل عن input.", "max 4096 chars"),
  ],
  "myshell.session_read": [SESSION_ID],
  "myshell.session_close": [SESSION_ID],
  "myshell.session_stop": [SESSION_ID],
  "myshell.tunnel_open": [
    DEVICE_ID,
    p("remotePort", "number", true, "Target port on the device loopback interface.", "المنفذ الهدف على واجهة loopback في الجهاز.", "1024–65535 (privileged ports blocked)"),
    p("localPort", "number", false, "Local port bound to 127.0.0.1 (0 picks ephemeral).", "المنفذ المحلي المرتبط بـ 127.0.0.1.", "0 or 1024–65535"),
    p("remoteHost", "string", false, "Loopback host only.", "مضيف loopback فقط.", "127.0.0.1 | localhost"),
    p("ttlMinutes", "number", false, "Automatic expiry duration.", "مدة انتهاء النفق تلقائياً.", "1–240, default 15"),
    p("protocol", "string", false, "Tunnel mode label.", "نوع النفق.", "default local"),
  ],
  "myshell.tunnel_close": [
    p("tunnelId", "string", false, "Active tunnel identifier.", "معرّف النفق النشط.", "1–128 chars"),
    p("id", "string", false, "Alias of tunnelId.", "بديل عن tunnelId.", "1–128 chars"),
  ],
  "myshell.web_link_create": [
    p("name", "string", true, "Bookmark display name.", "اسم الرابط.", "1–120 chars"),
    p("url", "string", true, "Validated HTTP(S) URL.", "عنوان HTTP أو HTTPS صالح.", "1–2048 chars"),
    p("deviceId", "string", false, "Optional associated device.", "جهاز مرتبط اختيارياً.", "max 128 chars"),
    p("category", "string", false, "Category label.", "فئة الرابط.", "max 48 chars"),
    p("notes", "string", false, "Optional short note.", "ملاحظات مختصرة.", "max 400 chars"),
  ],
  "myshell.web_link_update": [
    p("id", "string", true, "Bookmark identifier.", "معرّف الرابط.", "1–128 chars"),
    p("deviceId", "string | null", false, "Update or clear associated device.", "تحديث أو إزالة الجهاز المرتبط.", "max 128 chars"),
    p("name", "string", false, "Updated display name.", "الاسم الجديد.", "max 120 chars"),
    p("url", "string", false, "Updated HTTP(S) URL.", "العنوان الجديد.", "max 2048 chars"),
    p("category", "string", false, "Updated category.", "الفئة الجديدة.", "max 48 chars"),
    p("notes", "string", false, "Updated notes.", "الملاحظات الجديدة.", "max 400 chars"),
  ],
  "myshell.web_link_delete": [p("id", "string", true, "Bookmark identifier.", "معرّف الرابط.", "1–128 chars")],
  "myshell.backup_job_create": [
    DEVICE_ID,
    p("name", "string", true, "Backup job label.", "اسم مهمة النسخ الاحتياطي.", "1–120 chars"),
    p("engine", "string", false, "Source backup engine.", "محرك النسخ الاحتياطي.", "filesystem | sqlite | postgres | mysql"),
    p("connectionId", "string", false, "Read-only DB connection ID (for DB engines).", "معرّف اتصال قاعدة البيانات.", "max 128 chars"),
    p("targetPath", "string", false, "Path or DB target descriptor.", "المسار أو هدف النسخ.", "max 300 chars"),
    p("scheduleExpression", "string", false, "Recurring cron or preset (e.g. @hourly).", "تعبير الجدولة (مثل @hourly).", "max 64 chars"),
    p("encryptionRef", "string", false, "Vault key reference for AES-256-GCM.", "مرجع مفتاح التشفير في الخزنة.", "max 160 chars"),
    p("retentionCount", "number", false, "Archives kept before pruning.", "عدد النسخ المحتفظ بها.", "1–90, default 7"),
  ],
  "myshell.backup_create": [
    DEVICE_ID,
    p("engine", "string", false, "Source backup engine.", "محرك النسخ الاحتياطي.", "filesystem | sqlite | postgres | mysql"),
    p("connectionId", "string", false, "Read-only DB connection ID (for DB engines).", "معرّف اتصال قاعدة البيانات.", "max 128 chars"),
    p("targetPath", "string", false, "Path or DB target descriptor.", "المسار أو هدف النسخ.", "max 300 chars"),
    p("jobId", "string", false, "Optional parent backup job ID.", "معرّف مهمة النسخ الأب.", "max 128 chars"),
    p("encryptionRef", "string", false, "Vault key reference for AES-256-GCM.", "مرجع مفتاح التشفير في الخزنة.", "max 160 chars"),
    p("retentionCount", "number", false, "Archives kept before pruning.", "عدد النسخ المحتفظ بها.", "1–90, default 7"),
  ],
  "myshell.desktop_open": [
    DEVICE_ID,
    p("url", "string", false, "Optional HTTP(S) URL to open in browser mode.", "عنوان HTTP(S) اختياري للفتح.", "max 2048 chars"),
    p("label", "string", false, "Session label.", "تسمية الجلسة.", "max 100 chars"),
    p("width", "number", false, "Viewport width in pixels.", "عرض النافذة بالبكسل.", "320–3840, default 1280"),
    p("height", "number", false, "Viewport height in pixels.", "ارتفاع النافذة بالبكسل.", "240–2160, default 720"),
  ],
  "myshell.desktop_screenshot": [
    SESSION_ID,
    p("url", "string", false, "Optional HTTP(S) URL override.", "عنوان بديل اختياري.", "max 2048 chars"),
  ],
  "myshell.desktop_wait": [
    SESSION_ID,
    p("timeoutMs", "number", false, "Bounded wait duration in milliseconds.", "مدة الانتظار بالمللي ثانية.", "100–5000, default 500"),
  ],
  "myshell.desktop_click": [
    SESSION_ID,
    p("selector", "string", false, "CSS selector required for live agent browser clicks.", "محدد CSS مطلوب للنقر عبر وكيل المتصفح.", "max 512 chars"),
    p("x", "number", false, "Pointer X coordinate.", "إحداثي X.", "0–7680"),
    p("y", "number", false, "Pointer Y coordinate.", "إحداثي Y.", "0–4320"),
  ],
  "myshell.desktop_move": [
    SESSION_ID,
    p("x", "number", true, "Pointer X coordinate.", "إحداثي X.", "0–7680"),
    p("y", "number", true, "Pointer Y coordinate.", "إحداثي Y.", "0–4320"),
  ],
  "myshell.desktop_type": [
    SESSION_ID,
    p("text", "string", true, "Text to type into the focused element.", "النص المطلوب كتابته.", "max 1000 chars"),
    p("selector", "string", false, "CSS selector required for live agent browser typing.", "محدد CSS مطلوب للكتابة عبر وكيل المتصفح.", "max 512 chars"),
  ],
  "myshell.desktop_key": [
    SESSION_ID,
    p("key", "string", true, "Allowlisted key name or shortcut (e.g. Enter, Control+l).", "اسم المفتاح أو الاختصار المسموح.", "1–64 chars"),
  ],
  "myshell.desktop_scroll": [
    SESSION_ID,
    p("deltaY", "number", true, "Vertical scroll delta.", "مقدار التمرير العمودي.", "-4000–4000"),
    p("x", "number", false, "Pointer X coordinate.", "إحداثي X.", "0–7680"),
    p("y", "number", false, "Pointer Y coordinate.", "إحداثي Y.", "0–4320"),
  ],
};

const CORE_ONLY_TOOLS: McpDocTool[] = [
  {
    name: "myshell.get_device",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "devices:read",
    surface: "workspace",
    descriptionEn: "Get non-secret status and metadata for one device owned by the authenticated workspace.",
    descriptionAr: "قراءة بيانات وحالة جهاز واحد مملوك لمساحة العمل دون كشف أي أسرار.",
    params: TOOL_PARAMS["myshell.get_device"] ?? [],
    exampleArgs: { id: "dev-prod-01" },
  },
  {
    name: "myshell.get_account_limits",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "metrics:read",
    surface: "workspace",
    descriptionEn: "Read workspace counts, pending approvals, secret requests, trust level, and schedule confirmation counters.",
    descriptionAr: "قراءة إحصاءات مساحة العمل، الموافقات المعلقة، طلبات الأسرار، ومستوى الثقة.",
    params: [],
    exampleArgs: {},
  },
  {
    name: "myshell.list_mcp_connections",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "connections:read",
    surface: "workspace",
    descriptionEn: "Discover manually configured external MCP connections and their allowlisted tool names (never tokens).",
    descriptionAr: "استعراض اتصالات MCP الخارجية المضافة يدوياً وأسماء الأدوات المسموحة فقط دون الرموز.",
    params: [],
    exampleArgs: {},
  },
  {
    name: "myshell.list_vault_refs",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "vault:metadata",
    surface: "workspace",
    descriptionEn: "List path-scoped Vault secret metadata (paths, versions, scopes, device allowlists). Never returns values.",
    descriptionAr: "قراءة البيانات الوصفية لأسرار الخزنة (المسارات والإصدارات والنطاقات) دون إرجاع القيم أبداً.",
    params: TOOL_PARAMS["myshell.list_vault_refs"] ?? [],
    exampleArgs: { prefix: "/prod" },
  },
  {
    name: "myshell.request_secret",
    category: "core",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "secrets:request",
    surface: "workspace",
    descriptionEn: "Create a secret-entry request and return a clickable web link so the user enters credentials directly in the Vault.",
    descriptionAr: "إنشاء طلب إدخال سر وإرجاع رابط ويب مباشر لإدخال القيمة بأمان داخل الخزنة بدلاً من المحادثة.",
    params: TOOL_PARAMS["myshell.request_secret"] ?? [],
    exampleArgs: { name: "OPENAI_API_KEY", path: "/prod/openai-key" },
  },
  {
    name: "myshell.request_approval",
    category: "core",
    phase: "core",
    effect: "change",
    risk: "read",
    scope: "approvals:request",
    surface: "workspace",
    descriptionEn: "Create a human-in-the-loop approval request and return a clickable review link (allow once, 1h, always, or reject).",
    descriptionAr: "إنشاء طلب موافقة بشرية وإرجاع رابط مباشر للسماح مرة واحدة أو لساعة أو دائماً أو للرفض.",
    params: TOOL_PARAMS["myshell.request_approval"] ?? [],
    exampleArgs: { deviceId: "dev-prod-01", toolName: "myshell.device_exec", command: "systemctl restart nginx" },
  },
  {
    name: "myshell.propose_schedule",
    category: "core",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "schedules:propose",
    surface: "workspace",
    descriptionEn: "Propose a recurring cron or interval schedule paused in awaiting_confirmation until the owner activates it.",
    descriptionAr: "اقتراح مهمة مجدولة تُحفظ متوقفة حتى يراجعها المالك ويفعّلها من لوحة التحكم.",
    params: TOOL_PARAMS["myshell.propose_schedule"] ?? [],
    exampleArgs: { name: "Hourly Check", deviceId: "dev-prod-01", toolName: "metrics.snapshot", kind: "interval", expression: "1h" },
  },
  {
    name: "myshell.backup_verify",
    category: "backups",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "backups:read",
    surface: "workspace",
    descriptionEn: "Cryptographically verify an encrypted backup archive via the connected device agent (SHA-256 & AES-256-GCM tag).",
    descriptionAr: "التحقق التشفيري من سلامة أرشيف النسخة الاحتياطية عبر وكيل الجهاز (SHA-256 وAES-256-GCM).",
    params: TOOL_PARAMS["myshell.backup_verify"] ?? [],
    exampleArgs: { archiveId: "barc-123456" },
  },
  {
    name: "myshell.backup_job_run",
    category: "backups",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "backups:control",
    surface: "workspace",
    descriptionEn: "Execute an owner-confirmed automated backup job immediately on its connected device and prune old archives.",
    descriptionAr: "تشغيل مهمة نسخ احتياطي مؤكّدة فوراً على الجهاز المتصل وتطبيق سياسة الاحتفاظ.",
    params: TOOL_PARAMS["myshell.backup_job_run"] ?? [],
    exampleArgs: { jobId: "bjob-123456" },
  },
  {
    name: "myshell.tunnel_status",
    category: "tunnels",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "tunnels:control",
    surface: "workspace",
    descriptionEn: "Inspect live loopback tunnel runtime metrics (local port, active streams, bytes, TTL) and optionally TCP-probe the target.",
    descriptionAr: "فحص حالة نفق loopback الحي (المنفذ المحلي، الاتصالات، البايتات، المهلة) مع خيار فحص TCP.",
    params: TOOL_PARAMS["myshell.tunnel_status"] ?? [],
    exampleArgs: { tunnelId: "tun-123456", probe: true },
  },
  {
    name: "myshell.router_search",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "devices:read",
    surface: "workspace",
    descriptionEn: "Search across all eligible gateway tools by keyword and load schemas on demand (enabled automatically when Meta-Tools routing mode is active on /mcp/gw/:slug).",
    descriptionAr: "البحث بالكلمات المفتاحية عبر كافة أدوات البوابة المسموحة وتحميل المخططات عند الطلب في وضع Meta-Tools.",
    params: [
      p("query", "string", false, "Keyword or intent query.", "كلمة البحث أو الهدف.", "max 200 chars"),
      p("limit", "number", false, "Max matched tools returned.", "الحد الأقصى للنتائج.", "1–50, default 12"),
    ],
    exampleArgs: { query: "list devices", limit: 8 },
  },
  {
    name: "myshell.router_batch",
    category: "core",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "devices:read",
    surface: "workspace",
    descriptionEn: "Execute up to 25 independent MCP tool calls in parallel inside one bounded batch with per-call firewall inspection.",
    descriptionAr: "تنفيذ حتى 25 أداة MCP مستقلة بالتوازي ضمن دفعة واحدة مع فحص جدار الحماية لكل استدعاء.",
    params: [
      p("calls", "array", true, "Array of { name, arguments } objects.", "مصفوفة من { name, arguments }.", "1–25 calls"),
    ],
    exampleArgs: { calls: [{ name: "myshell.list_devices", arguments: {} }] },
  },
  {
    name: "myshell.router_auth",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "connections:read",
    surface: "workspace",
    descriptionEn: "Inspect connection readiness, health status, and auth metadata for upstream MCP servers and connected services without exposing secrets.",
    descriptionAr: "فحص جاهزية الاتصال وحالة الصحة للخدمات وخوادم MCP المرتبطة دون كشف أي أسرار.",
    params: [
      p("filter", "string", false, "Optional name filter.", "تصفية بالاسم اختيارياً.", "max 120 chars"),
    ],
    exampleArgs: { filter: "github" },
  },
  {
    name: "myshell.router_workbench",
    category: "core",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "devices:read",
    surface: "workspace",
    descriptionEn: "Perform safe in-memory JSON transformations (where, pick, groupBy, sortBy, limit) on tool outputs.",
    descriptionAr: "إجراء تحويلات JSON آمنة في الذاكرة (تصفية واختيار وتجميع وفرز) على مخرجات الأدوات.",
    params: [
      p("items", "array", true, "Array of JSON objects to transform.", "مصفوفة كائنات JSON.", "max 500 items"),
      p("pick", "string[]", false, "Fields to retain per item.", "الحقول المراد الإبقاء عليها.", "array of keys"),
    ],
    exampleArgs: { items: [{ id: "dev-1", name: "Alpha", status: "online" }], pick: ["id", "name"] },
  },
  // Full-Access CLI & Command Execution aliases exposed natively on /mcp
  {
    name: "command_exec",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Execute a CLI command on an enrolled MyShell device over its live WebSocket tunnel with policy, blockedCommands, and optional cwd confinement.",
    descriptionAr: "تنفيذ أمر سطر أوامر على جهاز متصل عبر نفق WebSocket مع فحص السياسة والأوامر المحظورة ومجلد العمل cwd.",
    params: [
      DEVICE_ID,
      CMD_ARG,
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
    ],
    exampleArgs: { deviceId: "dev-prod-01", command: "uptime" },
  },
  {
    name: "myshell.command_exec",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Namespaced alias for command_exec: run a policy-checked CLI command on a connected device with optional cwd.",
    descriptionAr: "الاسم البديل لأداة command_exec لتنفيذ أوامر سطر الأوامر على جهاز متصل مع دعم cwd.",
    params: [
      DEVICE_ID,
      CMD_ARG,
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
    ],
    exampleArgs: { deviceId: "dev-prod-01", command: "uptime" },
  },
  {
    name: "command_exec_many",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "destructive",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Broadcast one CLI command across up to 10 enrolled devices with per-device policy, optional cwd, and trust gates.",
    descriptionAr: "تشغيل أمر سطر أوامر واحد عبر ما يصل إلى 10 أجهزة مع فحص سياسة كل جهاز.",
    params: [
      p("deviceIds", "string[]", true, "Target device identifiers.", "معرّفات الأجهزة المستهدفة.", "1–10 items"),
      CMD_ARG,
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
    ],
    exampleArgs: { deviceIds: ["dev-prod-01"], command: "uptime" },
  },
  {
    name: "myshell.command_exec_many",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "destructive",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Namespaced alias for command_exec_many: broadcast a CLI command across up to 10 devices.",
    descriptionAr: "الاسم البديل لأداة command_exec_many لبث أمر سطر أوامر عبر عدة أجهزة.",
    params: [
      p("deviceIds", "string[]", true, "Target device identifiers.", "معرّفات الأجهزة المستهدفة.", "1–10 items"),
      CMD_ARG,
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
    ],
    exampleArgs: { deviceIds: ["dev-prod-01"], command: "uptime" },
  },
  {
    name: "myshell.cli_exec",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Execute a full-access or allowlist-gated CLI command on a connected device with optional cwd confinement.",
    descriptionAr: "تنفيذ أمر سطر أوامر في وضع الوصول الكامل أو المقيد على جهاز متصل.",
    params: [
      DEVICE_ID,
      CMD_ARG,
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
    ],
    exampleArgs: { deviceId: "dev-prod-01", command: "node -v" },
  },
  {
    name: "myshell.sandbox_run",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Run a command or script inside an ephemeral isolated Docker container (--rm, read-only rootfs, network=none by default) with optional blind Vault env injection.",
    descriptionAr: "تشغيل أمر أو سكربت داخل حاوية Docker مؤقتة معزولة تماماً (تُحذف تلقائياً، شبكة معطّلة افتراضياً) مع دعم حقن أسرار الخزنة الأعمى.",
    params: [
      DEVICE_ID,
      CMD_ARG,
      p("image", "string", false, "Docker image tag (default alpine:3.20).", "صورة Docker (الافتراضي alpine:3.20).", "1–160 chars"),
      p("timeoutSeconds", "number", false, "Execution TTL in seconds (5–120).", "المهلة الزمنية بالثواني (5–120).", "30"),
      p("memoryMb", "number", false, "Container memory limit in MiB (64–1024).", "حد الذاكرة بالميجابايت (64–1024).", "256"),
      p("allowNetwork", "boolean", false, "Enable bridge network access (requires privileged approval).", "تفعيل اتصال الشبكة (يتطلب موافقة عالية).", "false"),
    ],
    exampleArgs: { deviceId: "dev-prod-01", image: "node:22-alpine", command: "node -v" },
  },
  {
    name: "myshell.desktop_type_secret",
    category: "desktop",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "desktop:control",
    surface: "hosted",
    descriptionEn: "Blindly inject and type a Vault secret into a remote desktop/browser selector without exposing the plaintext secret in model context.",
    descriptionAr: "إدخال وكتابة سر من الخزنة مباشرة داخل متصفح/سطح مكتب بعيد دون كشف قيمته للوكيل.",
    params: [
      p("sessionId", "string", true, "Active desktop session ID.", "معرّف جلسة سطح المكتب النشطة.", "1–128 chars"),
      p("selector", "string", true, "Target input selector.", "مُحدّد حقل الإدخال المستهدف.", "1–512 chars"),
      p("secretRef", "string", true, "Vault secret path (vault:/prod/pass) or ID.", "مسار السر في الخزنة أو معرّفه.", "1–160 chars"),
    ],
    exampleArgs: { sessionId: "desk-01", selector: "input[type='password']", secretRef: "vault:/prod/admin_password" },
  },
  // Agent Skills (~/.agents/skills)
  {
    name: "skills_list",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "List installed Agent Skills in ~/.agents/skills on an enrolled device (names, descriptions, and bundled files).",
    descriptionAr: "عرض المهارات المثبتة للوكيل في ~/.agents/skills على جهاز متصل (الأسماء والأوصاف والملفات).",
    params: [p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars")],
    exampleArgs: {},
  },
  {
    name: "myshell.skills_list",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Namespaced alias for skills_list: list installed Agent Skills in ~/.agents/skills.",
    descriptionAr: "الاسم البديل لأداة skills_list لعرض مهارات الوكيل المثبتة.",
    params: [p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars")],
    exampleArgs: {},
  },
  {
    name: "skills_load",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Load a skill's SKILL.md instructions (or a confined relative file) from ~/.agents/skills into LLM context.",
    descriptionAr: "تحميل ملف SKILL.md أو ملف مرجعي لمهارة من ~/.agents/skills إلى سياق النموذج اللغوي.",
    params: [
      p("name", "string", true, "Installed skill directory name.", "اسم مجلد المهارة المثبتة.", "1–80 chars"),
      p("file", "string", false, "Optional relative file inside the skill directory.", "ملف نسبي اختياري داخل مجلد المهارة.", "e.g. references/guide.md"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops" },
  },
  {
    name: "myshell.skills_load",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Namespaced alias for skills_load: load SKILL.md or a confined skill file from ~/.agents/skills.",
    descriptionAr: "الاسم البديل لأداة skills_load لتحميل تعليمات مهارة إلى سياق الذكاء الاصطناعي.",
    params: [
      p("name", "string", true, "Installed skill directory name.", "اسم مجلد المهارة المثبتة.", "1–80 chars"),
      p("file", "string", false, "Optional relative file inside the skill directory.", "ملف نسبي اختياري داخل مجلد المهارة.", "e.g. references/guide.md"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops" },
  },
  {
    name: "skills_install",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Install or update an Agent Skill in ~/.agents/skills from Markdown content, a file map, or an HTTPS/github: source URL.",
    descriptionAr: "تثبيت أو تحديث مهارة وكيل في ~/.agents/skills من نص Markdown أو ملفات أو رابط HTTPS/github: موثق.",
    params: [
      p("name", "string", true, "Target skill identifier.", "اسم المهارة المستهدفة.", "1–80 chars"),
      p("description", "string", false, "Short summary for YAML frontmatter.", "وصف مختصر للمهارة.", "max 280 chars"),
      p("content", "string", false, "Raw SKILL.md Markdown body.", "محتوى SKILL.md النصي."),
      p("sourceUrl", "string", false, "Validated public HTTPS URL or github:owner/repo/path.", "رابط HTTPS عام أو اختصار github:.", "8–1024 chars"),
      p("overwrite", "boolean", false, "Overwrite an existing skill directory.", "استبدال المهارة إن كانت موجودة.", "default false"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops", content: "---\nname: docker-ops\ndescription: Docker checks\n---\n\nRun docker ps." },
  },
  {
    name: "myshell.skills_install",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Namespaced alias for skills_install: install or update an Agent Skill into ~/.agents/skills.",
    descriptionAr: "الاسم البديل لأداة skills_install لتثبيت مهارة جديدة في ~/.agents/skills.",
    params: [
      p("name", "string", true, "Target skill identifier.", "اسم المهارة المستهدفة.", "1–80 chars"),
      p("description", "string", false, "Short summary for YAML frontmatter.", "وصف مختصر للمهارة.", "max 280 chars"),
      p("content", "string", false, "Raw SKILL.md Markdown body.", "محتوى SKILL.md النصي."),
      p("sourceUrl", "string", false, "Validated public HTTPS URL or github:owner/repo/path.", "رابط HTTPS عام أو اختصار github:.", "8–1024 chars"),
      p("overwrite", "boolean", false, "Overwrite an existing skill directory.", "استبدال المهارة إن كانت موجودة.", "default false"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops", sourceUrl: "github:example/skills/docker-ops" },
  },
  {
    name: "skills_uninstall",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "destructive",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Remove an installed Agent Skill directory from ~/.agents/skills on an enrolled device.",
    descriptionAr: "حذف مجلد مهارة مثبتة من ~/.agents/skills على الجهاز المتصل.",
    params: [
      p("name", "string", true, "Installed skill directory name to remove.", "اسم المهارة المراد حذفها.", "1–80 chars"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops" },
  },
  {
    name: "myshell.skills_uninstall",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "destructive",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Namespaced alias for skills_uninstall: remove a skill from ~/.agents/skills.",
    descriptionAr: "الاسم البديل لأداة skills_uninstall لحذف مهارة من ~/.agents/skills.",
    params: [
      p("name", "string", true, "Installed skill directory name to remove.", "اسم المهارة المراد حذفها.", "1–80 chars"),
      p("deviceId", "string", false, "Target device identifier (defaults to live online device).", "معرّف الجهاز المستهدف (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { name: "docker-ops" },
  },
  // Standalone read-only utility toolkit tools auto-loaded onto /mcp
  {
    name: "util_hash_digest",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Compute a cryptographic hash (sha256, sha384, sha512, sha1, md5) or HMAC digest for text input.",
    descriptionAr: "حساب بصمة تجزئة تشفيرية أو توقيع HMAC للمدخلات النصية.",
    params: [
      p("text", "string", true, "Input text to hash.", "النص المراد حساب بصمته.", "max 128 KB"),
      p("algorithm", "string", false, "Hash algorithm.", "خوارزمية التجزئة.", "sha256 | sha384 | sha512 | sha1 | md5"),
      p("hmacKey", "string", false, "Optional HMAC secret key.", "مفتاح HMAC السري اختيارياً.", "max 4096 chars"),
      p("encoding", "string", false, "Digest output encoding.", "ترميز النتيجة.", "hex | base64 | base64url"),
    ],
    exampleArgs: { text: "myshell", algorithm: "sha256" },
  },
  {
    name: "util_uuid_generate",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Generate cryptographically random UUID v4 values or URL-safe random tokens.",
    descriptionAr: "توليد معرّفات UUID v4 عشوائية آمنة أو رموز عشوائية صالحة للروابط.",
    params: [
      p("mode", "string", false, "Output mode.", "وضع التوليد.", "uuid | token | hex"),
      p("count", "number", false, "Number of values.", "عدد القيم.", "1–20, default 1"),
      p("bytes", "number", false, "Byte length for token/hex mode.", "طول البايتات للرموز.", "16–64, default 32"),
    ],
    exampleArgs: { mode: "uuid", count: 3 },
  },
  {
    name: "util_base64",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Encode or decode UTF-8 text using standard Base64 or URL-safe Base64URL.",
    descriptionAr: "ترميز أو فك ترميز النصوص بصيغة Base64 أو Base64URL.",
    params: [
      p("action", "string", true, "Operation to perform.", "العملية المطلوبة.", "encode | decode"),
      p("input", "string", true, "Text input.", "النص المدخل.", "max 128 KB"),
      p("urlSafe", "boolean", false, "Use URL-safe Base64URL alphabet.", "استخدام Base64URL.", "default false"),
    ],
    exampleArgs: { action: "encode", input: "hello myshell" },
  },
  {
    name: "util_jwt_decode",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Decode a JWT header and payload claims without verifying its cryptographic signature, reporting expiry status.",
    descriptionAr: "فك تشفير ترويسة ومحتوى JWT دون التحقق من التوقيع مع عرض حالة الانتهاء.",
    params: [p("token", "string", true, "JWT string to decode.", "رمز JWT المراد فك محتواه.", "max 16384 chars")],
    exampleArgs: { token: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.sig" },
  },
  {
    name: "util_secret_scan",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Scan text, configs, or diffs for leaked tokens, private keys, and credential assignments (returns redacted summary only).",
    descriptionAr: "فحص النصوص والملفات لاكتشاف الأسرار والمفاتيح المسربة مع إرجاع ملخص منقّح فقط.",
    params: [p("text", "string", true, "Text or config snippet to inspect.", "النص المراد فحصه.", "max 128 KB")],
    exampleArgs: { text: "PORT=3000" },
  },
  {
    name: "util_password_entropy",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Estimate entropy bits, character classes, and strength grade of a password or key without echoing the raw value.",
    descriptionAr: "تقدير قوة كلمة المرور ومستوى العشوائية دون إعادة عرض القيمة الأصلية.",
    params: [p("value", "string", true, "Candidate password or secret.", "كلمة المرور المراد تقييمها.", "max 512 chars")],
    exampleArgs: { value: "CorrectHorse!99" },
  },
  {
    name: "data_json_query",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Validate, pretty-print, summarize top-level keys, or query a nested dot/bracket path inside a JSON string.",
    descriptionAr: "التحقق من صحة JSON وتنسيقه والاستعلام عن مسار متداخل بداخله.",
    params: [
      p("json", "string", true, "Raw JSON string.", "نص JSON.", "max 128 KB"),
      p("path", "string", false, "Optional dot/index path.", "مسار اختياري مثل items[0].id.", "max 256 chars"),
      p("pretty", "boolean", false, "Format with 2-space indentation.", "تنسيق بمسافتين.", "default true"),
    ],
    exampleArgs: { json: "{\"items\":[{\"name\":\"alpha\"}]}", path: "items[0].name" },
  },
  {
    name: "data_text_diff",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Produce a unified line-by-line diff between two text snippets with added and removed counts.",
    descriptionAr: "توليد فرق موحد سطراً بسطر بين نصين مع إحصاء الإضافات والحذوفات.",
    params: [
      p("before", "string", true, "Original text.", "النص الأصلي.", "max 128 KB"),
      p("after", "string", true, "Updated text.", "النص المعدّل.", "max 128 KB"),
      p("labelBefore", "string", false, "Optional label for original.", "عنوان اختياري للنص الأصلي.", "max 80 chars"),
      p("labelAfter", "string", false, "Optional label for updated.", "عنوان اختياري للنص المعدّل.", "max 80 chars"),
    ],
    exampleArgs: { before: "line 1\nline 2", after: "line 1\nline 3" },
  },
  {
    name: "data_regex_test",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Safely test a regular expression against sample text with ReDoS guards and list match indices and capture groups.",
    descriptionAr: "اختبار تعبير نمطي بأمان مع حماية ضد التراجع البطيء وعرض التطابقات.",
    params: [
      p("pattern", "string", true, "Regular expression pattern.", "التعبير النمطي.", "1–256 chars"),
      p("text", "string", true, "Sample text to test.", "النص التجريبي.", "max 32 KB"),
      p("flags", "string", false, "Regex flags.", "الأعلام المسموحة.", "g, i, m, s, u"),
      p("maxMatches", "number", false, "Maximum matches returned.", "الحد الأقصى للنتائج.", "1–100"),
    ],
    exampleArgs: { pattern: "dev-([0-9]+)", flags: "g", text: "dev-01 dev-02" },
  },
  {
    name: "data_url_parse",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Parse a URL into components and classify whether its host is public or private/loopback/metadata.",
    descriptionAr: "تحليل الرابط إلى مكوناته وتصنيف المضيف كعام أو داخلي أو محلي.",
    params: [p("url", "string", true, "URL to parse and classify.", "الرابط المراد تحليله.", "max 4096 chars")],
    exampleArgs: { url: "https://example.com:8443/status?full=1" },
  },
  {
    name: "ops_cron_explain",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Parse a 5-field cron expression and compute the next 1–10 UTC run timestamps.",
    descriptionAr: "تفسير تعبير cron من 5 حقول وحساب مواعيد التشغيل القادمة بتوقيت UTC.",
    params: [
      p("expression", "string", true, "5-field cron expression.", "تعبير cron من 5 حقول.", "5–100 chars"),
      p("count", "number", false, "Number of upcoming runs.", "عدد المواعيد القادمة.", "1–10, default 5"),
    ],
    exampleArgs: { expression: "*/15 * * * *", count: 3 },
  },
  {
    name: "ops_time_convert",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Convert between ISO 8601, Unix seconds, Unix milliseconds, and a named IANA timezone.",
    descriptionAr: "التحويل بين ISO 8601 وطوابع Unix والمناطق الزمنية القياسية IANA.",
    params: [
      p("input", "string", false, "ISO timestamp or Unix epoch.", "طابع زمني ISO أو Unix.", "defaults to now"),
      p("timezone", "string", false, "IANA timezone name.", "اسم المنطقة الزمنية.", "e.g. UTC, Asia/Riyadh"),
    ],
    exampleArgs: { timezone: "UTC" },
  },
  {
    name: "net_dns_lookup",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Resolve DNS records (A, AAAA, MX, TXT, CNAME, NS) for a public domain name. Rejects internal/private hostnames.",
    descriptionAr: "استعلام سجلات DNS لنطاق عام مع رفض العناوين الداخلية والخاصة.",
    params: [
      p("hostname", "string", true, "Public domain name.", "اسم نطاق عام.", "1–253 chars"),
      p("recordType", "string", false, "DNS record type.", "نوع سجل DNS.", "A | AAAA | MX | TXT | CNAME | NS"),
    ],
    exampleArgs: { hostname: "example.com", recordType: "A" },
  },
  {
    name: "net_tls_inspect",
    category: "toolkit",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "toolkit:read",
    surface: "workspace",
    descriptionEn: "Inspect the TLS certificate, issuer, SANs, protocol version, and days remaining for a public HTTPS hostname.",
    descriptionAr: "فحص شهادة TLS والجهة المصدّرة وبروتوكول التشفير والأيام المتبقية لنطاق عام.",
    params: [
      p("hostname", "string", true, "Public HTTPS hostname.", "اسم مضيف HTTPS عام.", "1–253 chars"),
      p("port", "number", false, "TLS port.", "منفذ TLS.", "1–65535, default 443"),
    ],
    exampleArgs: { hostname: "example.com", port: 443 },
  },
  // 22 Paired-Computer Tools (with --readonly mode support)
  {
    name: "run_command",
    category: "commands",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "commands:exec",
    surface: "shared",
    descriptionEn: "Run a command on a paired computer and get its output. Off in read-only mode (--readonly).",
    descriptionAr: "تشغيل أمر على جهاز مقترن والحصول على مخرجاته. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("command", "string", true, "Command string to execute.", "الأمر المطلوب تنفيذه.", "1–4096 chars"),
      p("cwd", "string", false, "Optional working directory confined inside allowedPaths.", "مجلد العمل الاختياري المقيد داخل allowedPaths.", "1–512 chars"),
      p("deviceId", "string", false, "Target paired computer ID (defaults to online device).", "معرّف الجهاز المقترن (اختياري).", "1–128 chars"),
    ],
    exampleArgs: { command: "uptime" },
  },
  {
    name: "start_process",
    category: "sessions",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "sessions:control",
    surface: "shared",
    descriptionEn: "Start a program that keeps running on a paired computer (dev server, Python, Node, ssh). Off in read-only mode (--readonly).",
    descriptionAr: "بدء برنامج يستمر في التشغيل على الجهاز المقترن مثل خادم تطوير أو جلسة Python/Node/ssh. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("command", "string", true, "Command to start the long-running program.", "الأمر لبدء البرنامج.", "1–4096 chars"),
      p("cwd", "string", false, "Confined working directory.", "مجلد العمل المقيد.", "1–512 chars"),
      p("timeoutMs", "number", false, "Initial output wait window in ms.", "مهلة انتظار المخرجات الأولية بالمللي ثانية.", "100–15000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { command: "node -i" },
  },
  {
    name: "interact_with_process",
    category: "sessions",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "sessions:control",
    surface: "shared",
    descriptionEn: "Type input into a program started by start_process and see what it answers. Off in read-only mode (--readonly).",
    descriptionAr: "إدخال نص إلى برنامج قيد التشغيل بدأ عبر start_process وقراءة رده. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("sessionId", "string", false, "Managed session identifier.", "معرّف الجلسة المُدارة.", "1–128 chars"),
      p("pid", "number", false, "Managed process PID.", "رقم العملية PID.", "min 1"),
      p("input", "string", false, "Input text written to stdin.", "النص المرسل إلى الإدخال القياسي.", "max 16384 chars"),
      p("timeoutMs", "number", false, "Wait window for response output in ms.", "مهلة انتظار الرد بالمللي ثانية.", "100–15000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { sessionId: "proc-123456", input: "1 + 1\n" },
  },
  {
    name: "read_process_output",
    category: "sessions",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "sessions:control",
    surface: "shared",
    descriptionEn: "See what a running program started on a paired computer has printed since you last looked.",
    descriptionAr: "عرض ما طبعه البرنامج قيد التشغيل منذ آخر قراءة.",
    params: [
      p("sessionId", "string", false, "Managed session identifier.", "معرّف الجلسة المُدارة.", "1–128 chars"),
      p("pid", "number", false, "Managed process PID.", "رقم العملية PID.", "min 1"),
      p("timeoutMs", "number", false, "Optional wait window before returning.", "مهلة انتظار اختيارية.", "50–10000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { sessionId: "proc-123456" },
  },
  {
    name: "list_sessions",
    category: "sessions",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "sessions:control",
    surface: "shared",
    descriptionEn: "List the programs MyShell started on a paired computer and whether they are still running.",
    descriptionAr: "عرض البرامج التي بدأها MyShell على الجهاز المقترن وحالة تشغيلها.",
    params: [
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: {},
  },
  {
    name: "force_terminate",
    category: "sessions",
    phase: "core",
    effect: "change",
    risk: "destructive",
    scope: "sessions:control",
    surface: "shared",
    descriptionEn: "Stop a program MyShell started on a paired computer. Off in read-only mode (--readonly).",
    descriptionAr: "إيقاف برنامج بدأه MyShell على الجهاز المقترن قسراً. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("sessionId", "string", false, "Managed session identifier.", "معرّف الجلسة المُدارة.", "1–128 chars"),
      p("pid", "number", false, "Managed process PID.", "رقم العملية PID.", "min 1"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { sessionId: "proc-123456" },
  },
  {
    name: "list_processes",
    category: "monitoring",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "monitoring:read",
    surface: "shared",
    descriptionEn: "Show the programs running on the paired computer, sorted busiest first by CPU and memory.",
    descriptionAr: "عرض البرامج العاملة على الجهاز المقترن مرتبة من الأكثر استهلاكاً للمعالج والذاكرة.",
    params: [
      p("limit", "number", false, "Maximum processes returned.", "الحد الأقصى للعمليات.", "1–200"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { limit: 25 },
  },
  {
    name: "read_file",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Read a text file from a paired computer with optional line offset and length.",
    descriptionAr: "قراءة ملف نصي من الجهاز المقترن مع دعم إزاحة السطور والطول.",
    params: [
      PATH_ARG,
      p("offset", "number", false, "Starting line offset (negative reads from EOF).", "بداية السطور (القيمة السالبة تقرأ من النهاية)."),
      p("length", "number", false, "Maximum lines to read.", "عدد السطور الأقصى للقراءة.", "1–2000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/README.md", offset: 0, length: 200 },
  },
  {
    name: "read_multiple_files",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Read up to 20 text files in one go from a paired computer.",
    descriptionAr: "قراءة ما يصل إلى 20 ملفاً نصياً دفعة واحدة من الجهاز المقترن.",
    params: [
      p("paths", "string[]", true, "Confined file paths to read.", "قائمة مسارات الملفات المقيدة.", "1–20 items"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { paths: ["/tmp/package.json", "/tmp/README.md"] },
  },
  {
    name: "write_file",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Create, overwrite, or append to a file on a paired computer. Off in read-only mode (--readonly).",
    descriptionAr: "إنشاء أو استبدال أو الإلحاق بملف على الجهاز المقترن. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      PATH_ARG,
      p("content", "string", true, "UTF-8 file content to write.", "محتوى الملف النصي."),
      p("mode", "string", false, "Write mode.", "وضع الكتابة.", "rewrite | append"),
      p("append", "boolean", false, "Set true to append instead of overwrite.", "تفعيل للإلحاق بنهاية الملف."),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/notes.txt", content: "hello\n", mode: "rewrite" },
  },
  {
    name: "edit_block",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Replace exact text inside a file on a paired computer. Off in read-only mode (--readonly).",
    descriptionAr: "استبدال نص مطابق تماماً داخل ملف على الجهاز المقترن. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      PATH_ARG,
      p("oldText", "string", false, "Exact unique block to replace (or old_string).", "النص الأصلي المطلوب استبداله.", "min 1 char"),
      p("newText", "string", false, "Replacement text (or new_string).", "النص البديل."),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/config.env", oldText: "PORT=3000", newText: "PORT=8080" },
  },
  {
    name: "move_file",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Move or rename a file or folder on a paired computer. Off in read-only mode (--readonly).",
    descriptionAr: "نقل أو إعادة تسمية ملف أو مجلد على الجهاز المقترن. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("source", "string", false, "Source path inside allowedPaths (or path).", "المسار المصدر داخل allowedPaths.", "1–512 chars"),
      p("destination", "string", true, "Destination path inside allowedPaths.", "المسار الهدف داخل allowedPaths.", "1–512 chars"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { source: "/tmp/old.txt", destination: "/tmp/new.txt" },
  },
  {
    name: "create_directory",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Create a folder on a paired computer. Off in read-only mode (--readonly).",
    descriptionAr: "إنشاء مجلد على الجهاز المقترن. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      PATH_ARG,
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/my-folder" },
  },
  {
    name: "list_directory",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "List what is inside a folder on a paired computer, with optional recursive depth up to 10.",
    descriptionAr: "عرض محتويات مجلد على الجهاز المقترن مع دعم العمق المتكرر حتى 10 مستويات.",
    params: [
      p("path", "string", false, "Confined directory path (defaults to first allowed path).", "مسار المجلد المقيد.", "1–512 chars"),
      p("depth", "number", false, "Recursive traversal depth.", "عمق الاستعراض المتكرر.", "1–10"),
      p("limit", "number", false, "Maximum entries returned.", "الحد الأقصى للعناصر.", "1–2000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp", depth: 2 },
  },
  {
    name: "get_file_info",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Show a file's size, modified/created dates, type, line count, and permissions on a paired computer.",
    descriptionAr: "عرض حجم الملف وتواريخ الإنشاء والتعديل وعدد الأسطر والأذونات على الجهاز المقترن.",
    params: [
      PATH_ARG,
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/README.md" },
  },
  {
    name: "download_file",
    category: "files",
    phase: "core",
    effect: "change",
    risk: "write",
    scope: "files:write",
    surface: "shared",
    descriptionEn: "Download a file from any HTTP or HTTPS URL and save it to the paired computer (up to 500 MB) with SSRF guards. Off in read-only mode (--readonly).",
    descriptionAr: "تنزيل ملف من رابط HTTP أو HTTPS وحفظه على الجهاز المقترن (حتى 500 ميجابايت) مع حماية SSRF. يُعطّل في وضع القراءة فقط (--readonly).",
    params: [
      p("url", "string", true, "Public HTTP or HTTPS download URL.", "رابط التنزيل HTTP أو HTTPS العام.", "8–2048 chars"),
      p("path", "string", false, "Destination file path (or destination).", "مسار الحفظ على الجهاز.", "1–512 chars"),
      p("maxBytes", "number", false, "Maximum allowed download bytes.", "الحد الأقصى لحجم التنزيل بالبايت.", "max 524288000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { url: "https://example.com/archive.tar.gz", path: "/tmp/archive.tar.gz" },
  },
  {
    name: "open_file",
    category: "files",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Open a confined file path or HTTP(S) URL in the paired computer's default application.",
    descriptionAr: "فتح ملف مقيد أو رابط HTTP(S) في التطبيق الافتراضي على الجهاز المقترن.",
    params: [
      p("path", "string", false, "Confined local file or folder path.", "مسار ملف أو مجلد محلي مقيد.", "1–512 chars"),
      p("url", "string", false, "HTTP or HTTPS URL to open.", "رابط HTTP أو HTTPS للفتح.", "8–2048 chars"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp/report.pdf" },
  },
  {
    name: "search_files",
    category: "logs",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Quick search by file name or by text inside files on a paired computer.",
    descriptionAr: "بحث سريع بالاسم أو النص داخل الملفات على الجهاز المقترن.",
    params: [
      p("path", "string", false, "Confined root directory to search.", "المجلد الجذري المقيد للبحث.", "1–512 chars"),
      p("pattern", "string", false, "Filename or text query substring (or query).", "نص البحث أو اسم الملف.", "1–256 chars"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp", pattern: "TODO" },
  },
  {
    name: "start_search",
    category: "logs",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Start a bigger search in the background with filters on a paired computer.",
    descriptionAr: "بدء بحث أوسع في الخلفية مع عوامل تصفية على الجهاز المقترن.",
    params: [
      p("pattern", "string", true, "Search pattern (text or regex).", "نمط البحث.", "1–256 chars"),
      p("path", "string", false, "Confined root directory.", "المجلد الجذري المقيد.", "1–512 chars"),
      p("searchType", "string", false, "Search mode.", "نوع البحث.", "files | content | both"),
      p("filePattern", "string", false, "Filter filenames matching glob/pattern.", "مرشح أسماء الملفات.", "max 128 chars"),
      p("ignoreCase", "boolean", false, "Case-insensitive matching.", "تجاهل حالة الأحرف."),
      p("literalSearch", "boolean", false, "Treat pattern as literal text.", "معاملة النمط كنص حرفي."),
      p("maxResults", "number", false, "Maximum matches retained.", "الحد الأقصى للنتائج.", "1–5000"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { path: "/tmp", pattern: "DATABASE_URL", searchType: "content", ignoreCase: true },
  },
  {
    name: "get_more_search_results",
    category: "logs",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Read the next page of results from a background search started by start_search.",
    descriptionAr: "قراءة الصفحة التالية من نتائج البحث الخلفي الذي بدأ عبر start_search.",
    params: [
      p("searchId", "string", true, "Search session ID.", "معرّف جلسة البحث.", "1–128 chars"),
      p("offset", "number", false, "Zero-based result offset.", "موضع البداية.", "min 0"),
      p("length", "number", false, "Page size of results.", "عدد النتائج في الصفحة.", "1–500"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { searchId: "srch-123456", offset: 0, length: 50 },
  },
  {
    name: "stop_search",
    category: "logs",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "files:read",
    surface: "shared",
    descriptionEn: "Stop a background search that is still running on a paired computer.",
    descriptionAr: "إيقاف بحث خلفي لا يزال قيد التشغيل على الجهاز المقترن.",
    params: [
      p("searchId", "string", true, "Search session ID.", "معرّف جلسة البحث.", "1–128 chars"),
      p("deviceId", "string", false, "Target paired computer ID.", "معرّف الجهاز المقترن.", "1–128 chars"),
    ],
    exampleArgs: { searchId: "srch-123456" },
  },
  {
    name: "list_devices",
    category: "servers",
    phase: "core",
    effect: "read",
    risk: "read",
    scope: "devices:read",
    surface: "shared",
    descriptionEn: "List the computers paired to your account and whether they are online.",
    descriptionAr: "عرض الحواسيب المقترنة بحسابك وحالة اتصالها.",
    params: [],
    exampleArgs: {},
  },
];

const PARITY_AR_DESC: Record<string, string> = {
  servers: "إدارة الأجهزة المسجلة وأدوات التوليد الآمنة.",
  commands: "تنفيذ أوامر محكومة بالسياسة ومستوى الثقة عبر نفق الوكيل.",
  jobs: "تشغيل ومتابعة وإيقاف المهام الخلفية على الأجهزة.",
  monitoring: "مراقبة الأداء والتنبيهات وفحوصات الجاهزية والتكاليف.",
  logs: "البحث في السجلات والملفات ومراجعة سجل استدعاءات MCP.",
  files: "تصفح وقراءة وتعديل الملفات حصرياً داخل المسارات المسموحة.",
  databases: "استكشاف قواعد بيانات SQLite وPostgreSQL وMySQL للقراءة فقط.",
  sessions: "فتح وإدارة الجلسات المستمرة والتفاعلية على الأجهزة.",
  tunnels: "إنشاء وإدارة أنفاق loopback المؤقتة والمشفرة.",
  terminal: "عرض الأجهزة والجلسات وتشغيل أوامر تبويبات الطرفية.",
  web_links: "حفظ وتنظيم روابط المواقع الداخلية بروابط HTTP(S) موثقة.",
  backups: "إنشاء وجدولة النسخ الاحتياطية المشفرة والتحقق من سلامتها.",
  desktop: "التحكم عن بُعد والتقاط لقطات الشاشة عبر جلسات الوكيل.",
  account: "مرايا قراءة موحدة لبيانات وحالة مساحة العمل.",
  toolkit: "أدوات مساعدة آمنة للقراءة فقط (التجزئة، النصوص، الوقت، DNS وTLS).",
};

const SCOPE_META: Record<McpSuiteScope, { group: string; en: string; ar: string }> = {
  "devices:read": { group: "Devices", en: "List and inspect non-secret metadata for workspace devices.", ar: "عرض وفحص البيانات غير السرية لأجهزة مساحة العمل." },
  "metrics:read": { group: "Monitoring", en: "Read live device CPU, RAM, disk snapshots and account counts.", ar: "قراءة لقطات الأداء الحية وإحصاءات مساحة العمل." },
  "monitoring:read": { group: "Monitoring", en: "Read telemetry history, alerts, uptime checks, logs, and updates.", ar: "قراءة تاريخ القياسات والتنبيهات والفحوصات والسجلات والتحديثات." },
  "costs:read": { group: "Monitoring", en: "Read monthly hosting cost summaries grouped by currency.", ar: "قراءة ملخص التكاليف الشهرية مجمّعة حسب العملة." },
  "history:read": { group: "Monitoring", en: "Read the last 30 days of redacted MCP tool invocations.", ar: "قراءة سجل استدعاءات MCP المنقّح لآخر 30 يوماً." },
  "jobs:read": { group: "Jobs", en: "List and inspect background jobs and redacted output.", ar: "عرض وفحص المهام الخلفية ومخرجاتها المنقحة." },
  "jobs:control": { group: "Jobs", en: "Start or stop background jobs (trust & approval gated).", ar: "تشغيل أو إيقاف المهام الخلفية بموافقة السياسة." },
  "connections:read": { group: "Connections", en: "Discover manually configured external MCP connections.", ar: "استعراض اتصالات MCP الخارجية اليدوية وأدواتها." },
  "vault:metadata": { group: "Vault", en: "List secret paths and versions without exposing values.", ar: "عرض مسارات وإصدارات الخزنة دون كشف القيم." },
  "secrets:request": { group: "Vault", en: "Generate CSPRNG passwords and request browser Vault secret entry.", ar: "توليد كلمات مرور آمنة وإنشاء روابط إدخال الأسرار." },
  "approvals:request": { group: "Governance", en: "Create clickable human-in-the-loop web approval links.", ar: "إنشاء روابط موافقة بشرية مباشرة عبر الويب." },
  "schedules:read": { group: "Schedules", en: "List workspace schedules and cron expressions.", ar: "عرض الجداول الزمنية ومهام cron." },
  "schedules:propose": { group: "Schedules", en: "Propose paused schedules awaiting owner confirmation.", ar: "اقتراح جداول متوقفة بانتظار تأكيد المالك." },
  "commands:exec": { group: "Execution", en: "Run single or multi-device commands gated by trust level.", ar: "تنفيذ الأوامر الفردية أو المتعددة وفق مستوى الثقة." },
  "files:read": { group: "Files", en: "List, read, and search files within device allowedPaths.", ar: "قراءة والبحث في الملفات داخل المسارات المسموحة فقط." },
  "files:write": { group: "Files", en: "Write, edit, rename, mkdir, or delete confined files.", ar: "كتابة وتعديل وإعادة تسمية وحذف الملفات داخل المسارات المسموحة." },
  "db:read": { group: "Databases", en: "Inspect schemas and run read-only queries (500-row cap).", ar: "استكشاف المخططات وتشغيل استعلامات القراءة فقط." },
  "sessions:control": { group: "Sessions", en: "Open, read, send input to, and close interactive sessions.", ar: "فتح وقراءة وإدارة الجلسات التفاعلية." },
  "tunnels:control": { group: "Tunnels", en: "Open, inspect, probe, and close loopback port forwards.", ar: "فتح وفحص وإغلاق أنفاق loopback المؤقتة." },
  "links:read": { group: "Links", en: "List saved internal HTTP(S) web links.", ar: "عرض روابط المواقع الداخلية المحفوظة." },
  "links:write": { group: "Links", en: "Create, update, and delete validated internal web links.", ar: "إنشاء وتحديث وحذف الروابط الداخلية." },
  "backups:read": { group: "Backups", en: "List backup jobs/archives and verify archive integrity.", ar: "عرض مهام وأرشيفات النسخ الاحتياطي والتحقق منها." },
  "backups:control": { group: "Backups", en: "Create encrypted backups, draft paused jobs, and run confirmed jobs.", ar: "إنشاء النسخ المشفرة وجدولتها وتشغيل المهام المؤكدة." },
  "desktop:control": { group: "Desktop", en: "Manage remote desktop sessions, screenshots, and actions.", ar: "إدارة جلسات سطح المكتب عن بُعد ولقطات الشاشة." },
  "toolkit:read": { group: "Toolkit", en: "Run stateless utility tools (hash, UUID, JWT decode, JSON query, diff, regex, cron, DNS, TLS).", ar: "تشغيل الأدوات المساعدة الآمنة للقراءة فقط (التجزئة، النصوص، الوقت، DNS وTLS)." },
};

function buildExampleArgs(name: string, params: McpDocParam[]): Record<string, unknown> {
  const examples: Record<string, unknown> = {};
  for (const param of params) {
    if (!param.required) continue;
    switch (param.name) {
      case "deviceId": examples[param.name] = "dev-prod-01"; break;
      case "deviceIds": examples[param.name] = ["dev-prod-01"]; break;
      case "sessionId": examples[param.name] = "ses-123456"; break;
      case "id": examples[param.name] = "item-123456"; break;
      case "command": examples[param.name] = "uptime"; break;
      case "path": examples[param.name] = "/var/log"; break;
      case "destination": examples[param.name] = "/var/log/archive.log"; break;
      case "query": examples[param.name] = "timeout"; break;
      case "content": examples[param.name] = "PORT=3000\n"; break;
      case "oldText": examples[param.name] = "PORT=3000"; break;
      case "newText": examples[param.name] = "PORT=8080"; break;
      case "sql": examples[param.name] = "SELECT id, name FROM devices LIMIT 10"; break;
      case "table": examples[param.name] = "devices"; break;
      case "name": examples[param.name] = "Internal Docs"; break;
      case "url": examples[param.name] = "https://internal.example.local"; break;
      case "remotePort": examples[param.name] = 5432; break;
      case "x": examples[param.name] = 120; break;
      case "y": examples[param.name] = 240; break;
      case "deltaY": examples[param.name] = 300; break;
      case "text": examples[param.name] = "hello"; break;
      case "key": examples[param.name] = "Enter"; break;
      default: examples[param.name] = "value";
    }
  }
  if (name === "myshell.generate_password") return { length: 24, includeSymbols: true };
  if (name === "myshell.data_query") return { connectionId: "workspace-sqlite-ro", sql: "SELECT 1 AS ok" };
  if (name === "myshell.tunnel_open") return { deviceId: "dev-prod-01", localPort: 0, remotePort: 5432, ttlMinutes: 15 };
  if (name === "myshell.backup_job_create") return { deviceId: "dev-prod-01", name: "Nightly SQLite", engine: "sqlite", connectionId: "workspace-sqlite-ro", scheduleExpression: "@daily", retentionCount: 7 };
  if (name === "myshell.backup_create") return { deviceId: "dev-prod-01", engine: "sqlite", connectionId: "workspace-sqlite-ro" };
  return examples;
}

export function getMcpToolsReferenceData(): McpToolsReferenceData {
  const parityTools: McpDocTool[] = TERMALIN_MCP_PARITY_CATALOG.map((spec) => {
    const params = TOOL_PARAMS[spec.myshellName] ?? [];
    return {
      name: spec.myshellName,
      termalinName: spec.termalinName,
      category: spec.category,
      phase: spec.phase,
      effect: spec.effect,
      risk: spec.risk,
      scope: spec.scope,
      surface: spec.surface,
      descriptionEn: spec.description,
      descriptionAr: PARITY_AR_DESC[spec.category] ?? spec.description,
      params,
      exampleArgs: buildExampleArgs(spec.myshellName, params),
    };
  });

  const existingNames = new Set(parityTools.map((t) => t.name));
  const coreExtras = CORE_ONLY_TOOLS.filter((t) => !existingNames.has(t.name));
  const tools = [...coreExtras, ...parityTools];

  const countByScope = new Map<McpSuiteScope, number>();
  const categorySet = new Set<string>();
  let readTools = 0;
  let changeTools = 0;

  for (const tool of tools) {
    countByScope.set(tool.scope, (countByScope.get(tool.scope) ?? 0) + 1);
    categorySet.add(tool.category);
    if (tool.effect === "read") readTools += 1;
    else changeTools += 1;
  }

  const scopes: McpDocScopeInfo[] = MCP_SUITE_SCOPES.map((scope) => {
    const meta = SCOPE_META[scope];
    return {
      scope,
      group: meta.group,
      descriptionEn: meta.en,
      descriptionAr: meta.ar,
      toolCount: countByScope.get(scope) ?? 0,
    };
  });

  return {
    tools,
    scopes,
    categories: Array.from(categorySet),
    summary: {
      totalTools: tools.length,
      coreTools: coreExtras.length,
      parityTools: parityTools.length,
      readTools,
      changeTools,
      totalScopes: scopes.length,
      totalCategories: categorySet.size,
    },
  };
}
