export interface CatalogTool {
  myshellName: string;
  termalinName: string;
  phase: "A" | "B" | "C" | "D";
  category: string;
  surface: string;
  effect: "read" | "change";
  risk: string;
  scope: string;
  description: string;
}

export interface CatalogResponse {
  totalParityTools: number;
  scopes: string[];
  summary: {
    byPhase: Record<"A" | "B" | "C" | "D", number>;
    byEffect: Record<"read" | "change", number>;
    byCategory: Record<string, number>;
  };
  tools: CatalogTool[];
}

export interface TokenPreset {
  id: string;
  label: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  scopes: string[];
  defaultExpiryDays: number | null;
  defaultRateLimitPerMin: number;
}

export interface AlertRow {
  id: string;
  deviceName: string | null;
  severity: string;
  title: string;
  message: string;
  status: string;
  createdAt: string;
}

export interface CheckRow {
  id: string;
  name: string;
  targetUrl: string;
  lastStatus: string;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface AlertRuleRow {
  id: string;
  name: string;
  deviceId: string | null;
  metric: "cpu" | "memory" | "disk" | "uptime_down";
  threshold: number;
  severity: "info" | "warning" | "critical";
  enabled: boolean;
  lastTriggeredAt: string | null;
}

export interface UpdateScanRow {
  id: string;
  deviceId: string;
  manager: string;
  pendingCount: number;
  securityCount: number;
  status: string;
  scannedAt: string;
  error: string | null;
}

export interface CostRow {
  id: string;
  label: string;
  provider: string;
  monthlyAmount: number;
  currency: string;
  billingCycle: string;
}

export interface WebLinkRow {
  id: string;
  name: string;
  url: string;
  category: string;
  notes: string;
}

export interface BackupJobRow {
  id: string;
  deviceId: string;
  deviceName: string;
  name: string;
  engine: "filesystem" | "sqlite" | "postgres" | "mysql" | string;
  connectionId: string | null;
  targetPath: string;
  scheduleExpression: string;
  retentionCount: number;
  status: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastArchiveId: string | null;
  lastError: string | null;
}

export interface BackupArchiveRow {
  id: string;
  deviceName: string;
  engine: string;
  connectionId: string | null;
  targetPath: string;
  archiveName: string;
  sizeBytes: number;
  checksumSha256: string | null;
  status: string;
  verifiedAt: string | null;
  retentionExpiresAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface SessionRow {
  id: string;
  deviceName: string;
  kind: string;
  program: string;
  label: string;
  status: string;
  lastActivityAt: string;
}

export interface TunnelRow {
  id: string;
  deviceName: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  protocol: string;
  status: string;
  ttlMinutes: number;
  expiresAt: string | null;
  bytesForwarded: number;
  activeConnections: number;
  lastActivityAt: string | null;
  errorMessage: string | null;
}

export interface DesktopRow {
  id: string;
  deviceName: string;
  label: string;
  url?: string | null;
  status: string;
  width: number;
  height: number;
  lastAction: string | null;
  lastScreenshotBase64: string | null;
  lastScreenshotAt: string | null;
}

export interface DatabaseConnectionRow {
  id: string;
  name: string;
  engine: "sqlite" | "postgres" | "mysql";
  readOnly: boolean;
  builtin: boolean;
  vaultSecretPath: string | null;
  notes: string;
  createdAt: string | null;
}

export interface DatabaseTableRow {
  name: string;
  type: "table" | "view" | string;
  schema?: string;
  estimatedRows?: number | null;
  sizeBytes?: number | null;
}

export interface DatabaseColumnRow {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue?: string | null;
}

export interface DatabaseIndexRow {
  name: string;
  unique: boolean;
  primary?: boolean;
  columns: string[];
  definition?: string | null;
}

export interface DatabaseForeignKeyRow {
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate: string | null;
  onDelete: string | null;
}

export interface DatabaseTestStatus {
  ok: boolean;
  engine: "sqlite" | "postgres" | "mysql";
  version: string;
  database?: string | null;
  readOnlyVerified: boolean;
  latencyMs: number;
}

export interface HistoryRow {
  id: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: string;
  decision: string;
  actor: string;
  reason: string;
  command?: string | null;
  path?: string | null;
}

export type SuiteTab =
  | "catalog"
  | "oauth-client"
  | "tokens"
  | "databases"
  | "monitoring"
  | "costs"
  | "backups"
  | "sessions";

export const READ_ONLY_PRESET = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "connections:read",
  "vault:metadata",
  "schedules:read",
  "monitoring:read",
  "history:read",
  "db:read",
  "files:read",
  "costs:read",
  "links:read",
  "backups:read",
  "toolkit:read",
];

export const STANDARD_PRESET = [
  ...READ_ONLY_PRESET,
  "approvals:request",
  "secrets:request",
  "schedules:propose",
  "links:write",
];

export function formatArchiveSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
