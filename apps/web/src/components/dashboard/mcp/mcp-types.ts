export type McpAuthMode = "none" | "vault-bearer" | "oauth-account" | "custom-headers" | "mixed";
export type McpRisk = "unknown" | "read" | "write" | "destructive";
export type RowDensity = "compact" | "normal" | "relaxed";

export interface McpHeaderView {
  name: string;
  masked: string;
  configured: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  transport: string;
  endpoint: string;
  stdioCommand?: string | null;
  stdioArgs?: string[] | null;
  stdioCwd?: string | null;
  connectorId?: string | null;
  deviceId?: string | null;
  protocolVersion?: string | null;
  authMode?: McpAuthMode;
  hasCredentialRef?: boolean;
  credentialRefPath?: string | null;
  oauthAccountId?: string | null;
  oauthAccountLabel?: string | null;
  headerNames?: string[];
  headers?: McpHeaderView[];
  pingIntervalMinutes?: number;
  alertThresholdMs?: number;
  lastLatencyMs?: number | null;
  consecutiveFailures?: number;
  latencyHistory?: number[];
  discoveredToolsCount?: number;
  enabledToolsCount?: number;
  status: string;
  enabled: boolean;
  lastHealthAt?: string | null;
  lastDiscoveredAt?: string | null;
  disabledAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface McpTool {
  id: string;
  serverId?: string;
  connectorId?: string | null;
  deviceId?: string | null;
  name: string;
  description: string;
  status: string;
  enabled: boolean;
  risk: McpRisk;
  version: string;
  permissions: string[];
  executionTimeoutMs: number;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown> | null;
  lastDiscoveredAt: string;
}

export interface McpExecution {
  id: string;
  serverId?: string;
  serverName?: string;
  toolId: string;
  toolName?: string;
  toolRisk?: string;
  status: string;
  argumentsRedacted?: Record<string, unknown>;
  resultRedacted?: Record<string, unknown> | null;
  errorCode?: string | null;
  durationMs?: number | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface McpHealthCheck {
  id: string;
  serverId: string;
  status: "ok" | "degraded" | "timeout" | "error";
  latencyMs: number | null;
  protocolVersion?: string | null;
  errorCode?: string | null;
  source: "manual" | "scheduled";
  checkedAt: string;
}

export interface McpAlert {
  id: string;
  severity: string;
  title: string;
  message: string;
  status: string;
  createdAt: string;
  clearedAt?: string | null;
}

export interface McpHealthSummary {
  serverId: string;
  pingIntervalMinutes: number;
  alertThresholdMs: number;
  lastLatencyMs: number | null;
  consecutiveFailures: number;
  uptimePercent: number | null;
  totalChecks: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  maxLatencyMs: number | null;
  checks: McpHealthCheck[];
  alerts: McpAlert[];
}

export interface McpAuthOptions {
  vaultSecrets: Array<{
    id: string;
    name: string;
    vaultRef: string;
    maskedHint: string;
    expiresAt?: string | null;
  }>;
  oauthAccounts: Array<{
    id: string;
    appId: string;
    accountLabel: string;
    status: string;
    expiresAt?: string | null;
    tokenMasked?: string | null;
  }>;
}

export interface McpJsonCandidate {
  name: string;
  transport: string;
  endpoint?: string;
  stdioCommand?: string;
  headerNames: string[];
  hasInlineSecrets: boolean;
  envKeyNames: string[];
  conflict: "none" | "exists";
  existingServerId?: string;
  valid: boolean;
  error?: string;
}

export const DENSITY_STORAGE_KEY = "myshell:mcp-table-density";

export function errorMessage(data: unknown, fallback: string): string {
  return data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
    ? (data as { error: string }).error
    : fallback;
}

export function formatRelativeTime(iso: string | null | undefined, ar: boolean): string {
  if (!iso) return ar ? "لم يتم بعد" : "Never";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return ar ? "غير معروف" : "Unknown";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return ar ? "الآن" : "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return ar ? `منذ ${diffMin} د` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return ar ? `منذ ${diffHr} س` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return ar ? `منذ ${diffDay} ي` : `${diffDay}d ago`;
}

export function serverStatusDotClass(server: { enabled: boolean; status: string }): string {
  if (!server.enabled || server.status === "disabled") return "bg-muted-foreground/45";
  if (server.status === "ready" || server.status === "healthy" || server.status === "connected") {
    return "bg-emerald-500";
  }
  if (server.status === "degraded" || server.status === "error" || server.status === "unreachable") {
    return "bg-rose-500";
  }
  return "bg-amber-500";
}

export function densityRowClass(density: RowDensity): string {
  if (density === "compact") return "h-9 py-1.5";
  if (density === "relaxed") return "h-14 py-3.5";
  return "h-11 py-2.5";
}

export function authModeSummary(server: McpServer, ar: boolean): string {
  const parts: string[] = [];
  if (server.oauthAccountId) {
    parts.push(server.oauthAccountLabel ? `OAuth (${server.oauthAccountLabel})` : "OAuth");
  }
  if (server.hasCredentialRef) {
    parts.push(server.credentialRefPath ? "Vault" : ar ? "سر Vault" : "Vault");
  }
  const hCount = server.headerNames?.length ?? 0;
  if (hCount > 0) {
    parts.push(ar ? `${hCount} رؤوس` : `${hCount} hdr`);
  }
  return parts.length > 0 ? parts.join(" · ") : ar ? "بدون" : "None";
}
