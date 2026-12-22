export type AdminLocale = "en" | "ar";

export interface AdminAuthUser {
  uid: string;
  email: string;
  displayName?: string | null;
  role: "admin" | "member";
  isAdmin: boolean;
}

export interface OAuthProviderStatus {
  appId: string;
  name?: string;
  authStrategy?: "oauth2" | "github-app";
  isDynamic?: boolean;
  githubAppSlug?: string;
  configured: boolean;
  source?: "database" | "env" | "missing";
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  scopes: string[];
  callbackPath: string;
  setupUrl: string;
}

export interface AdminOverviewResponse {
  generatedAt: string;
  users: {
    total: number;
    admins: number;
    members: number;
    activeSessions: number;
  };
  devices: {
    total: number;
    online: number;
    offline: number;
    revoked: number;
    liveTunnels: number;
  };
  services: {
    total: number;
    healthy: number;
    unreachable: number;
  };
  apps: {
    installations: number;
    accountsTotal: number;
    accountsHealthy: number;
    accountsNeedsReconnect: number;
    accountsOAuth: number;
    accountsToken: number;
    triggersTotal: number;
    triggersEnabled: number;
    triggerEventsTotal: number;
  };
  executions: {
    total: number;
    success: number;
    error: number;
    denied: number;
    approvalRequired: number;
  };
  security: {
    pendingApprovals: number;
    totalApprovals: number;
    activeMcpTokens: number;
    revokedMcpTokens: number;
    auditEvents: number;
    deniedOps: number;
    vaultSecrets: number;
    envVars: number;
    secretEnvVars: number;
  };
  jobs: {
    total: number;
    running: number;
    queued: number;
    activePairingCodes: number;
  };
  mcpGateway?: {
    gatewaysTotal: number;
    gatewaysEnabled: number;
    serversBound: number;
    logsTotal: number;
    logsDenied: number;
  };
  system: {
    nodeVersion: string;
    uptimeSeconds: number;
    dbPath: string;
    dbSizeBytes: number;
    vaultKeyConfigured: boolean;
    vaultKeySource?: "env" | "local-file" | "unset";
    oauthConfiguredCount: number;
    oauthTotalCount: number;
    oauthProviders: OAuthProviderStatus[];
    tableCounts: Record<string, number>;
  };
}

export interface AdminManagedUser {
  uid: string;
  email: string;
  displayName: string | null;
  role: "admin" | "member";
  createdAt: string;
  deviceCount?: number;
  lastLoginAt?: string | null;
}

export interface AdminSessionRecord {
  id: string;
  userUid: string;
  userEmail: string;
  userName: string | null;
  userRole: string;
  createdAt: string;
  expiresAt: string;
  active: boolean;
}

export interface AdminDeviceMetrics {
  cpuPercent?: number;
  memoryPercent?: number;
  memoryUsedBytes?: number;
  memoryTotalBytes?: number;
  diskPercent?: number;
  loadAvg1m?: number;
  uptimeSeconds?: number;
}

export interface AdminDeviceRecord {
  id: string;
  userUid: string;
  ownerEmail: string;
  ownerName: string | null;
  name: string;
  hostname: string;
  platform: string;
  status: string;
  agentVersion: string;
  region: string;
  lastHeartbeatAt: string;
  enrolledAt: string;
  policyMode: "read-only" | "restricted" | "full";
  shellEnabled: boolean;
  liveTunnelConnected: boolean;
  metrics: AdminDeviceMetrics | null;
}

export interface AdminIntegrationsResponse {
  appAccounts: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    appId: string;
    authMethod: string;
    accountLabel: string;
    endpointUrl: string | null;
    tokenMasked: string | null;
    expiresAt: string | null;
    mcpEnabled: boolean;
    allowedRisks: string[];
    requireApprovalFor: string[];
    status: string;
    lastStatusMessage: string | null;
    updatedAt: string;
  }>;
  triggers: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    appId: string;
    eventType: string;
    name: string;
    secretMasked: string | null;
    enabled: boolean;
    triggerCount: number;
    lastTriggeredAt: string | null;
  }>;
  services: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    name: string;
    kind: string;
    transport: string;
    endpointUrl: string;
    tokenMasked: string | null;
    aiEnabled: boolean;
    status: string;
    lastCheckedAt: string | null;
  }>;
}

export interface AdminExecutionLogRecord {
  id: string;
  ownerEmail: string;
  appId: string;
  accountLabel: string | null;
  actionId: string;
  source: string;
  risk: string;
  status: string;
  httpStatus: number | null;
  durationMs: number | null;
  actor: string;
  paramsSummary: string | null;
  outputPreview: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface AdminPlatformAuditResponse {
  auditEvents: Array<{
    id: string;
    ownerEmail: string;
    timestamp: string;
    deviceId: string;
    deviceName: string;
    toolGroup: string;
    action: string;
    risk: string;
    decision: string;
    reason: string;
    actor: string;
    lifecycleState: string;
  }>;
  roleEvents: Array<{
    id: string;
    actorEmail: string;
    targetEmail: string;
    previousRole: string;
    newRole: string;
    createdAt: string;
  }>;
}

export interface AdminSecurityResponse {
  approvals: Array<{
    id: string;
    ownerEmail: string;
    createdAt: string;
    resolvedAt: string | null;
    deviceId: string;
    deviceName: string;
    toolName: string;
    risk: string;
    command: string;
    requestedBy: string;
    status: string;
    reason: string | null;
  }>;
  mcpTokens: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    name: string;
    prefix: string;
    scopes: string[];
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
    status: string;
  }>;
  vaultSecrets: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    name: string;
    scope: string;
    version: number;
    maskedHint: string | null;
    updatedAt: string;
  }>;
  envVariables: Array<{
    id: string;
    userUid: string;
    ownerEmail: string;
    key: string;
    isSecret: boolean;
    scope: string;
    syncDirection: string;
    syncStatus: string;
    updatedAt: string;
  }>;
}

export interface AdminOAuthProviderConfigView {
  appId: string;
  name: string;
  authStrategy?: "oauth2" | "github-app";
  isDynamic?: boolean;
  configured: boolean;
  source: "database" | "env" | "missing";
  enabled: boolean;
  clientIdMasked: string | null;
  clientSecretMasked: string | null;
  authorizeUrl?: string | null;
  tokenUrl?: string | null;
  profileUrl?: string | null;
  apiBaseUrl?: string | null;
  scopeSeparator?: string;
  tokenAuthStyle?: "body" | "basic";
  usePkce?: boolean;
  githubAppSlug?: string | null;
  githubAppId?: string | null;
  privateKeyMasked?: string | null;
  defaultScopes: string[];
  scopesOverride: string | null;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  redirectUri: string;
  setupUrl: string;
  updatedAt: string | null;
}

export interface AdminBackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AdminTableInspectResponse {
  table: string;
  total: number;
  limit: number;
  offset: number;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface AdminMcpGatewayRecord {
  id: string;
  userUid: string;
  ownerEmail: string;
  slug: string;
  name: string;
  enabled: boolean;
  defaultDecision: string;
  maxRisk: string;
  rateLimitPerMin: number;
  serversCount: number;
  updatedAt: string;
}

export interface AdminMcpGatewayLogRecord {
  id: string;
  ownerEmail: string;
  gatewayId: string;
  gatewaySlug: string;
  gatewayName: string;
  tokenName: string;
  clientAgent: string;
  rpcMethod: string;
  upstreamType: string;
  upstreamName: string;
  toolName: string;
  originalToolName: string;
  risk: string;
  decision: string;
  policyReason: string;
  status: string;
  httpStatus: number;
  latencyMs: number;
  redactedCount: number;
  argsPreview: string;
  resultPreview: string;
  createdAt: string;
}

export interface AdminMcpGatewaysResponse {
  gateways: AdminMcpGatewayRecord[];
  logs: AdminMcpGatewayLogRecord[];
}

export interface SubscriptionTierPreset {
  tier: "free" | "pro" | "enterprise";
  monthlyQuota: number;
  burstRateLimit: number;
  labelEn: string;
  labelAr: string;
}

export interface AdminSubscriptionRecord {
  id: string;
  userUid: string;
  userEmail: string;
  userName: string | null;
  userRole: string;
  tier: "free" | "pro" | "enterprise";
  monthlyQuota: number;
  currentCalls: number;
  burstRateLimit: number;
  percentUsed: number;
  warning: boolean;
  exceeded: boolean;
  renewsAt: string;
  updatedAt: string;
}

export interface AdminSubscriptionsResponse {
  subscriptions: AdminSubscriptionRecord[];
  tiers: SubscriptionTierPreset[];
}

export interface AdminStreamJobRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: string;
  status: string;
  actor: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminDeviceResourceAlert {
  id: string;
  deviceId: string;
  deviceName: string;
  ownerEmail: string;
  kind: "cpu" | "memory" | "disk" | "offline" | "tunnel";
  severity: "warning" | "critical";
  value: number | null;
  threshold: number | null;
  message: string;
  detectedAt: string;
}

export interface AdminOperationalStatus {
  health: "operational" | "degraded" | "critical";
  liveTunnels: number;
  onlineDevices: number;
  offlineDevices: number;
  totalDevices: number;
  pendingApprovals: number;
  runningJobs: number;
  queuedJobs: number;
  criticalAlerts: number;
  warningAlerts: number;
  uptimeSeconds: number;
  dbSizeBytes: number;
  vaultKeyConfigured: boolean;
  checkedAt: string;
}

export interface AdminStreamAuditEvent {
  id: string;
  ownerEmail: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: string;
  decision: string;
  reason: string;
  actor: string;
  lifecycleState: string;
}

export interface AdminStreamSnapshot {
  jobs: AdminStreamJobRecord[];
  alerts: AdminDeviceResourceAlert[];
  status: AdminOperationalStatus;
  auditEvents: AdminStreamAuditEvent[];
  timestamp: string;
}

export async function adminFetch<T>(
  input: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    const res = await fetch(input, {
      ...init,
      credentials: "include",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      const errObj = parsed as { error?: string; message?: string } | null;
      return {
        ok: false,
        status: res.status,
        error: errObj?.error || errObj?.message || `HTTP ${res.status}`,
      };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "network-error",
    };
  }
}
