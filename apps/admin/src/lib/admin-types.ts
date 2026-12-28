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
    marketplace?: {
      catalogTotal: number;
      catalogPublished: number;
      catalogFeatured: number;
      installationsTotal: number;
      installationsActive: number;
    };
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
  tunnelLatencyMs?: number;
  tunnelLatencyHistory?: number[];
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
  webhookSecretMasked?: string | null;
  defaultScopes: string[];
  scopesOverride: string | null;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  redirectUri: string;
  socialLoginSupported?: boolean;
  socialRedirectUri?: string | null;
  setupUrl: string;
  updatedAt: string | null;
}

export interface AdminOAuthVerificationResult {
  appId: string;
  name: string;
  valid: boolean;
  configured: boolean;
  enabled: boolean;
  source: "database" | "env" | "missing";
  authStrategy: "oauth2" | "github-app";
  vaultDecryptOk: boolean;
  webhookSecretConfigured?: boolean;
  webhookSecretDecryptOk?: boolean;
  endpointsValid: boolean;
  endpointErrors: string[];
  redirectUri: string;
  socialRedirectUri: string | null;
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

export type MarketplaceItemType = "mcp-server" | "skill" | "agent" | "extension";
export type MarketplaceInstallMode = "remote-mcp" | "local-mcp" | "npx-skills" | "custom";
export type MarketplaceTransport =
  | "streamable-http"
  | "stdio"
  | "direct-http"
  | "sse"
  | "device-tunnel";
export type MarketplaceAuthType =
  | "none"
  | "bearer_token"
  | "api_key"
  | "oauth2"
  | "github_app"
  | "basic";
export type MarketplaceRiskLevel = "read" | "write" | "destructive" | "privileged";

export interface AdminMarketplaceToolView {
  id: string;
  appId: string;
  actionKey: string | null;
  name: string;
  labelAr: string | null;
  description: string;
  descriptionAr: string | null;
  method: string;
  path: string;
  parametersSchemaJson: Record<string, unknown> | null;
  riskLevel: MarketplaceRiskLevel;
}

export interface AdminMarketplaceLocalConfigView {
  sourceType?: "catalog" | "github" | "package" | "local";
  sourceUrl?: string;
  sourceRef?: string;
  packageSpec?: string;
  localPath?: string;
  transport: "stdio-mcp" | "http-mcp" | "local-http" | "dual-http-mcp";
  command?: string;
  args?: string[];
  suggestedEnvKeys?: string[];
  defaultRisk?: MarketplaceRiskLevel;
  defaultAuthMode?: "none" | "bearer" | "api-key" | "basic" | "custom-headers" | "oauth2";
}

export interface AdminMarketplaceCatalogItemView {
  id: string;
  ownerUid: string | null;
  ownerEmail: string | null;
  visibility: "global" | "private";
  slug: string;
  name: string;
  publisher: string;
  category: string;
  description: string;
  docsUrl: string | null;
  protocols: string[];
  authMethods: string[];
  capabilities: string[];
  featured: boolean;
  recommendedTransport: MarketplaceTransport;
  authType: MarketplaceAuthType;
  authHeaderName: string | null;
  baseUrl: string;
  isPublished: boolean;
  iconUrl: string | null;
  logoUrl: string | null;
  sourceRepo: string | null;
  plannedTriggers: string[];
  itemType: MarketplaceItemType;
  installMode: MarketplaceInstallMode;
  localConfig: AdminMarketplaceLocalConfigView | null;
  instructionsMarkdown: string | null;
  isBuiltinPreset: boolean;
  installationCount: number;
  tools: AdminMarketplaceToolView[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminOfficialMcpServerView {
  id: string;
  name: string;
  vendor: string;
  category: string;
  description: string;
  transport: string;
  icon: string;
  isOfficial: boolean;
  packageOrImage: string;
  docUrl: string;
  recommendedEnv: string[];
  capabilities: string[];
  status: "available-manual" | "roadmap-phase-2";
}

export interface AdminMarketplaceInstallationView {
  id: string;
  userUid: string;
  ownerEmail: string;
  appId: string;
  deviceId: string;
  deviceName: string;
  deviceStatus: string;
  installMode: string;
  enabled: boolean;
  status: string;
  exposeViaMcp: boolean;
  defaultRisk: string;
  endpointUrl: string | null;
  authMode: string;
  hasAuthSecrets: boolean;
  hasEnvSecrets: boolean;
  envKeysCount: number;
  discoveredToolCount: number;
  lastHealthAt: string | null;
  lastHealthMessage: string | null;
  lastError: string | null;
  installedAt: string;
  updatedAt: string;
}

export interface AdminSkillsFeedStatus {
  catalogEntries: number;
  detailEntries: number;
  lastClearedAt: string | null;
  skillsApiTokenConfigured: boolean;
  vercelOidcConfigured: boolean;
}

export interface AdminMarketplaceTargetDeviceView {
  id: string;
  userUid: string;
  ownerEmail: string;
  name: string;
  hostname: string;
  platform: string;
  status: string;
  policyMode: string;
  liveTunnelConnected: boolean;
  agentVersion: string;
  lastHeartbeatAt: string;
}

export interface AdminSkillTestDeployResult {
  deviceId: string;
  deviceName: string;
  ok: boolean;
  status: "succeeded" | "fallback-succeeded" | "failed" | "offline";
  methodUsed?: "npx-skills" | "native";
  output?: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

export interface AdminSkillTestDeployResponse {
  ok: boolean;
  operation: "install" | "update" | "remove" | "check";
  skillName: string;
  source?: string;
  testedAt: string;
  results: AdminSkillTestDeployResult[];
}

export interface AdminMarketplaceOverviewResponse {
  summary: {
    catalogTotal: number;
    publishedCount: number;
    featuredCount: number;
    globalCount: number;
    privateCount: number;
    officialMcpCount: number;
    installationsTotal: number;
    activeInstallationsCount: number;
  };
  catalog: AdminMarketplaceCatalogItemView[];
  officialMcpServers: AdminOfficialMcpServerView[];
  installations: AdminMarketplaceInstallationView[];
  devices: AdminMarketplaceTargetDeviceView[];
  skillsFeed: AdminSkillsFeedStatus;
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
