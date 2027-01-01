export type Platform = "linux" | "windows" | "darwin";
export type DeviceMode = "read-only" | "restricted" | "full";
export type OperationRisk = "read" | "write" | "destructive" | "privileged";

export interface CorrelationEnvelope<T> {
  requestId: string;
  deviceId: string;
  expiresAt: string;
  payload: T;
}

export type DeviceStatus = "online" | "offline" | "revoked";

export interface DevicePolicyConfig {
  mode: DeviceMode;
  shellEnabled: boolean;
  allowedPaths: string[];
  blockedCommands: string[];
  allowedCommands?: string[];
  requireApprovalFor: OperationRisk[];
}

export interface DeviceMetricsRecord {
  cpuPercent: number;
  cpuCores?: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryPercent: number;
  diskUsedGb?: number;
  diskTotalGb?: number;
  diskPercent?: number;
  loadAvg1m?: number;
  uptimeSeconds?: number;
  collectedAt: string;
}

export type TrustLevel = 1 | 2 | 3 | 4 | 5;

export type DeviceVerificationMethod =
  | "pairing_code"
  | "web_url"
  | "qr_code"
  | "setup_key"
  | "token"
  | "ed25519_challenge";

export type DeviceVerificationStatus =
  | "pending"
  | "approved"
  | "denied"
  | "expired"
  | "consumed";

export interface DeviceRecord {
  id: string;
  name: string;
  hostname: string;
  platform: Platform;
  status: DeviceStatus;
  agentVersion: string;
  region: string;
  lastHeartbeatAt: string;
  enrolledAt: string;
  activeSessionsCount: number;
  liveTunnelConnected?: boolean;
  tunnelLatencyMs?: number;
  tunnelLatencyHistory?: number[];
  metrics?: DeviceMetricsRecord;
  trustLevel?: TrustLevel | null;
  publicKeyFingerprint?: string | null;
  verificationMethod?: DeviceVerificationMethod | null;
  policy: DevicePolicyConfig;
}

export type PairingStatus = "pending" | "consumed" | "expired";

export interface PairingSessionRecord {
  id: string;
  code: string;
  label: string;
  targetPlatform: Platform;
  defaultMode: "full";
  shellEnabled: true;
  status: PairingStatus;
  createdAt: string;
  expiresAt: string;
  repairDeviceId?: string | null;
}

export interface DeviceVerificationRecord {
  id: string;
  userCode: string;
  label: string;
  hostname: string;
  platform: Platform;
  arch: string;
  ipHint?: string | null;
  publicKeyFingerprint?: string | null;
  verificationMethod: DeviceVerificationMethod;
  status: DeviceVerificationStatus;
  deviceId?: string | null;
  expiresAt: string;
  createdAt: string;
  approvedAt?: string | null;
}

export interface DeviceSetupKeyRecord {
  id: string;
  label: string;
  prefix: string;
  targetPlatform: Platform;
  maxUses: number;
  usesCount: number;
  status: "active" | "revoked" | "expired" | "exhausted";
  expiresAt: string;
  createdAt: string;
  lastUsedAt?: string | null;
}

export type AuditDecision = "permitted" | "denied";
export type LifecycleState = "completed" | "rejected" | "timed-out" | "unknown";

export interface AuditEventRecord {
  id: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  decision: AuditDecision;
  reason: string;
  actor: string;
  lifecycleState: LifecycleState;
}

export type McpGroupStatus = "enabled" | "policy-gated" | "disabled";

export interface McpToolGroupRecord {
  id: string;
  name: string;
  status: McpGroupStatus;
  risk: OperationRisk;
  toolsCount: number;
  requiresApproval: boolean;
}

export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type ApprovalDuration = "once" | "for_1h" | "always";

export interface ApprovalExecutionPayload {
  source?: "mcp" | "console" | "internal" | "remote_mcp";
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
  installationId?: string;
  marketplaceAction?: string;
  marketplaceToolName?: string;
  marketplaceArguments?: Record<string, unknown>;
  remoteMcpServerId?: string;
  remoteMcpToolId?: string;
  remoteMcpToolVersion?: string;
  remoteMcpArguments?: Record<string, unknown>;
  engine?: string;
  connectionId?: string;
  localPort?: number;
  remotePort?: number;
  ttlMinutes?: number;
  archivePath?: string;
}

export interface ApprovalRequestRecord {
  id: string;
  createdAt: string;
  resolvedAt?: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  jobId?: string;
  payload?: ApprovalExecutionPayload;
  requestedBy: string;
  status: ApprovalStatus;
  reason: string;
  duration?: ApprovalDuration;
  expiresAt?: string;
  approvalUrl?: string;
}

export interface ApprovalGrantRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  duration: Exclude<ApprovalDuration, "once">;
  commandPattern?: string;
  grantedBy: string;
  createdAt: string;
  expiresAt?: string;
  revokedAt?: string;
  status: "active" | "expired" | "revoked";
}

export interface McpClientTokenRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  expiresAt?: string;
  rateLimitPerMin?: number;
  trustLevel?: TrustLevel | null;
  status: "active" | "revoked";
}

export interface AgentSkillSummary {
  name: string;
  description: string;
  path: string;
  hasScripts: boolean;
  hasReferences: boolean;
  files: string[];
  sourceUrl?: string;
  source?: string;
  installMethod?: "npx-skills" | "native" | "unknown";
  computedHash?: string;
  updateAvailable?: boolean;
  installedAt?: string;
  sizeBytes: number;
}

export interface AgentSkillDetail extends AgentSkillSummary {
  frontmatter: Record<string, string>;
  content: string;
  loadedFile?: string;
  redactedCount?: number;
}

export interface SkillsCatalogItem {
  id: string;
  source: string;
  skillId: string;
  name: string;
  installs: number;
  weeklyInstalls?: number[];
  isOfficial?: boolean;
  url: string;
  installUrl?: string;
}

export interface SkillSecurityAuditEntry {
  provider: string;
  slug: string;
  status: string;
  summary?: string;
  riskLevel?: string;
  auditedAt?: string;
}

export interface SkillsCatalogDetail {
  id: string;
  source: string;
  skillId: string;
  name: string;
  installs?: number;
  isOfficial?: boolean;
  url: string;
  description?: string;
  hash?: string | null;
  content: string;
  frontmatter: Record<string, string>;
  files: Array<{ path: string; sizeBytes?: number }>;
  audits: SkillSecurityAuditEntry[];
  resolvedSourceUrl?: string;
}

export interface MarketplaceDeviceSkillResult {
  deviceId: string;
  deviceName: string;
  ok: boolean;
  status: "succeeded" | "fallback-succeeded" | "failed" | "offline";
  methodUsed?: "npx-skills" | "native";
  output?: unknown;
  error?: string;
  durationMs: number;
}

export interface MarketplaceDeviceSkillBatchResult {
  operation: "install" | "update" | "remove" | "check";
  skillName: string;
  source?: string;
  results: MarketplaceDeviceSkillResult[];
}

export interface McpTokenPresetRecord {
  id: string;
  label: string;
  labelAr: string;
  description: string;
  descriptionAr: string;
  scopes: string[];
  defaultExpiryDays: number | null;
  defaultRateLimitPerMin: number;
}

export type AlertRuleMetric = "cpu" | "memory" | "disk" | "uptime_down";

export interface AlertRuleRecord {
  id: string;
  name: string;
  deviceId: string | null;
  metric: AlertRuleMetric;
  threshold: number;
  severity: "info" | "warning" | "critical";
  enabled: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceUpdatePackage {
  name: string;
  currentVersion?: string;
  availableVersion?: string;
  security?: boolean;
}

export interface DeviceUpdateScanRecord {
  id: string;
  deviceId: string;
  manager: string;
  pendingCount: number;
  securityCount: number;
  packages: DeviceUpdatePackage[];
  status: "ok" | "unavailable" | "error";
  scannedAt: string;
  error: string | null;
}

export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface JobRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  status: JobStatus;
  actor: string;
  summary: string;
  output?: string;
}

export type SecretScope = "workspace" | "device" | "service";

export interface SecretVaultRecord {
  id: string;
  name: string;
  path: string;
  environmentPrefix: string;
  description: string;
  scope: SecretScope;
  deviceId?: string;
  allowedDeviceIds: string[];
  serviceId?: string;
  isOneTime: boolean;
  expiresAt?: string;
  consumedAt?: string;
  createdByActor?: string;
  version: number;
  maskedHint: string;
  createdAt: string;
  updatedAt: string;
}

export interface SecretVaultVersionRecord {
  id: string;
  secretId: string;
  version: number;
  maskedHint: string;
  createdBy: string;
  note?: string;
  createdAt: string;
}

export type SecretRequestStatus = "pending" | "fulfilled" | "cancelled" | "expired";

export interface SecretRequestRecord {
  id: string;
  name: string;
  path: string;
  description: string;
  scope: SecretScope;
  allowedDeviceIds: string[];
  isOneTime: boolean;
  status: SecretRequestStatus;
  requestedBy: string;
  secretId?: string;
  entryUrl?: string;
  expiresAt: string;
  createdAt: string;
  fulfilledAt?: string;
}

export type ScheduleKind = "cron" | "interval";
export type ScheduleStatus = "awaiting_confirmation" | "active" | "paused";
export type ScheduleOutcome =
  | "completed"
  | "failed"
  | "skipped-overlap"
  | "skipped-missed"
  | "awaiting-approval";

export interface ScheduleRecord {
  id: string;
  name: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  summary: string;
  secretRefs: string[];
  kind: ScheduleKind;
  expression: string;
  timezone: string;
  status: ScheduleStatus;
  createdByActor: string;
  confirmedAt?: string;
  confirmedByUid?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  lastOutcome?: ScheduleOutcome;
  missedCount: number;
  lastJobId?: string;
  createdAt: string;
  updatedAt: string;
  confirmUrl?: string;
}

export type EnvScope = "workspace" | "device" | "service" | "ai-readable";
export type EnvSyncDirection = "two-way" | "push-only" | "pull-only";
export type EnvSyncStatus = "synced" | "pending-push" | "pending-pull" | "conflict";

export interface EnvVariableRecord {
  id: string;
  key: string;
  value: string;
  isSecret: boolean;
  vaultSecretId?: string;
  scope: EnvScope;
  targetId?: string;
  syncDirection: EnvSyncDirection;
  syncStatus: EnvSyncStatus;
  lastSyncedAt?: string;
  updatedAt: string;
}

export type AppProtocol = "rest" | "mcp";
export type AppAuthMethod = "api-key" | "bearer-token" | "oauth2" | "basic" | "none";

export type MarketplaceItemType = "agent" | "mcp-server" | "skill" | "extension";
export type MarketplaceInstallMode = "local-device" | "remote-mcp" | "agent-bundle" | "skill-bundle";
export type MarketplaceLocalTransport = "stdio-mcp" | "http-mcp" | "local-http" | "dual-http-mcp";
export type MarketplaceInstallStatus =
  | "not-installed"
  | "pending-approval"
  | "installing"
  | "installed"
  | "running"
  | "stopped"
  | "error";

export interface MarketplaceInstallStep {
  label: string;
  command: string;
  args: string[];
  workingSubdir?: string;
}

export interface MarketplaceLocalConfig {
  sourceType?: "catalog" | "github" | "package" | "local";
  sourceUrl?: string;
  sourceRef?: string;
  packageSpec?: string;
  localPath?: string;
  transport: MarketplaceLocalTransport;
  installSteps?: MarketplaceInstallStep[];
  prerequisites?: string[];
  command?: string;
  args?: string[];
  workingSubdir?: string;
  httpHost?: string;
  httpPort?: number;
  healthPath?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpEndpointPath?: string;
  suggestedEnvKeys?: string[];
  defaultRisk?: OperationRisk;
  defaultAuthMode?: "none" | "bearer" | "api-key" | "basic" | "custom-headers" | "oauth2";
}

export interface MarketplacePromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface MarketplacePromptDefinition {
  name: string;
  title?: string;
  description: string;
  arguments?: MarketplacePromptArgument[];
  template: string;
}

export interface MarketplaceResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  content: string;
}

export interface MarketplaceInstalledToolRecord {
  toolName: string;
  namespacedName: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  risk: OperationRisk;
  enabled: boolean;
  lastDiscoveredAt?: string;
}

export interface AppManifestRecord {
  id: string;
  name: string;
  publisher: string;
  category: string;
  description: string;
  icon: string;
  protocols: AppProtocol[];
  authMethods: AppAuthMethod[];
  plannedAuthMethods?: AppAuthMethod[];
  capabilities: string[];
  featured: boolean;
  defaultBaseUrl?: string;
  docsUrl?: string;
  recommendedTransport?: "device-tunnel" | "direct-http";
  plannedTriggers?: string[];
  visibility?: "global" | "private";
  isPrivate?: boolean;
  ownerUid?: string | null;
  authHeaderName?: string;
  authType?: string;
  authStrategy?: "oauth2" | "github-app" | "token" | "api-key" | "basic" | "none";
  isOfficialOAuth?: boolean;
  oauthReady?: boolean;
  isDynamic?: boolean;
  isPublished?: boolean;
  toolsCount?: number;
  logoUrl?: string;
  sourceRepo?: string;
  packageName?: string;
  itemType?: MarketplaceItemType;
  installMode?: MarketplaceInstallMode;
  localConfig?: MarketplaceLocalConfig | null;
  instructionsMarkdown?: string | null;
  prompts?: MarketplacePromptDefinition[];
  resources?: MarketplaceResourceDefinition[];
  promptsCount?: number;
  resourcesCount?: number;
  installedDevicesCount?: number;
}

export interface AppInstallationRecord {
  id: string;
  appId: string;
  deviceId: string;
  deviceName?: string;
  itemType?: MarketplaceItemType;
  itemName?: string;
  itemSlug?: string;
  itemIcon?: string;
  installMode: MarketplaceInstallMode;
  enabled: boolean;
  status: MarketplaceInstallStatus;
  exposeViaMcp: boolean;
  defaultRisk: OperationRisk;
  endpointUrl?: string;
  localConfig?: MarketplaceLocalConfig | null;
  authMode?: string;
  auth?: DevicePluginAuthPublic;
  env?: DevicePluginEnvPublic[];
  promptOverrides?: Record<string, string>;
  discoveredTools?: MarketplaceInstalledToolRecord[];
  lastHealthAt?: string;
  lastHealthMessage?: string;
  lastError?: string;
  lastLogs?: string[];
  promptsCount?: number;
  resourcesCount?: number;
  installedAt: string;
  updatedAt: string;
}

export type AppAccountAuthMethod = "oauth2" | "token";
export type AppAccountStatus = "healthy" | "error" | "expired" | "unknown";

export interface AppAccountRecord {
  id: string;
  appId: string;
  authMethod: AppAccountAuthMethod;
  externalAccountId?: string;
  installationId?: string;
  selectedRepos?: string[];
  accountLabel: string;
  avatarUrl?: string;
  endpointUrl: string;
  scopes: string[];
  hasToken: boolean;
  hasRefreshToken?: boolean;
  tokenMasked?: string;
  expiresAt?: string;
  lastRefreshedAt?: string;
  mcpEnabled: boolean;
  allowedRisks: OperationRisk[];
  requireApprovalFor: OperationRisk[];
  needsReconnect?: boolean;
  status: AppAccountStatus;
  lastCheckedAt?: string;
  lastStatusMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export type TriggerTargetType = "none" | "webhook" | "device_job" | "mcp_tool";
export type TriggerDeliveryStatus = "pending" | "delivered" | "retrying" | "failed" | "filtered";

export interface AppWebhookTriggerRecord {
  id: string;
  appId: string;
  accountId?: string;
  eventType: string;
  name: string;
  secretMasked: string;
  enabled: boolean;
  targetActionId?: string;
  targetType: TriggerTargetType;
  targetUrl?: string;
  targetDeviceId?: string;
  eventFilter: Record<string, unknown>;
  retryMax: number;
  triggerCount: number;
  lastTriggeredAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TriggerDeliveryRecord {
  id: string;
  triggerId: string;
  eventId: string;
  eventType: string;
  status: TriggerDeliveryStatus;
  attemptCount: number;
  httpStatus?: number;
  latencyMs: number;
  payloadPreview: string;
  responsePreview: string;
  errorMessage?: string;
  nextRetryAt?: string;
  createdAt: string;
  deliveredAt?: string;
}

export type AppExecutionSource = "ui" | "mcp" | "webhook";
export type AppExecutionStatus = "success" | "error" | "denied" | "approval-required";

export interface AppExecutionLogRecord {
  id: string;
  appId: string;
  accountId?: string;
  accountLabel?: string;
  actionId: string;
  source: AppExecutionSource;
  risk: OperationRisk;
  status: AppExecutionStatus;
  httpStatus?: number;
  durationMs: number;
  actor: string;
  paramsSummary: string;
  outputPreview: string;
  redactedCount: number;
  errorMessage?: string;
  createdAt: string;
}

export type AppOAuthStrategy = "oauth2" | "github-app";

export interface AppOAuthProviderStatus {
  appId: string;
  name?: string;
  authStrategy?: AppOAuthStrategy;
  configured: boolean;
  source?: "database" | "env" | "missing";
  isDynamic?: boolean;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  scopes: string[];
  githubAppSlug?: string;
  callbackPath: string;
  setupUrl: string;
}

export interface AppActionParam {
  key: string;
  labelEn: string;
  labelAr: string;
  placeholder?: string;
  required: boolean;
  multiline?: boolean;
}

export interface AppActionDefinition {
  id: string;
  appId: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  risk: OperationRisk;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  defaultPath: string;
  params: AppActionParam[];
}

export type ServiceConnectionKind = "coolify" | "docker" | "database" | "nginx" | "api" | "mcp" | "other";
export type ServiceTransport = "device-tunnel" | "direct-http" | "streamable-http" | "stdio";
export type ServiceAuthType = "none" | "bearer" | "api-key" | "basic";
export type ServiceConnectionStatus = "unknown" | "healthy" | "unreachable" | "error";

export interface ServiceConnectionRecord {
  id: string;
  name: string;
  kind: ServiceConnectionKind;
  deviceId?: string;
  transport: ServiceTransport;
  endpointUrl: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioCwd?: string;
  host?: string;
  port?: number;
  authType: ServiceAuthType;
  authHeaderName?: string;
  vaultSecretId?: string;
  hasToken: boolean;
  tokenMasked?: string;
  aiEnabled: boolean;
  allowedTools: string[];
  description?: string;
  status: ServiceConnectionStatus;
  lastCheckedAt?: string;
  lastStatusMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformOverviewResponse {
  totalDevices: number;
  onlineDevices: number;
  readOnlyDevices: number;
  activePairingCodes: number;
  totalAuditEvents: number;
  deniedOperations: number;
  pendingApprovals: number;
  runningJobs: number;
  totalServices?: number;
  healthyServices?: number;
  totalVaultSecrets?: number;
  totalEnvVars?: number;
  pendingSecretRequests?: number;
  activeApprovalGrants?: number;
  schedulesAwaitingConfirmation?: number;
  workspaceTrustLevel?: TrustLevel;
  devices: DeviceRecord[];
  pairingSessions: PairingSessionRecord[];
  recentAuditEvents: AuditEventRecord[];
  mcpToolGroups: McpToolGroupRecord[];
  approvalRequests: ApprovalRequestRecord[];
  mcpTokens: McpClientTokenRecord[];
  jobs: JobRecord[];
}

export type LocalMcpSourceType = "catalog" | "github" | "package" | "local";
export type DevicePluginSourceType = LocalMcpSourceType;
export type DevicePluginTransport = "stdio-mcp" | "http-mcp" | "local-http" | "dual-http-mcp";
export type DevicePluginAuthMode = "none" | "bearer" | "api-key" | "basic" | "custom-headers";
export type DevicePluginStatus = MarketplaceInstallStatus;
export type DevicePluginInstallStep = MarketplaceInstallStep;

export interface DevicePluginCustomHeaderPublic {
  name: string;
  hasValue: boolean;
  maskedHint?: string;
  vaultSecretId?: string;
}

export interface DevicePluginAuthPublic {
  mode: DevicePluginAuthMode;
  hasToken?: boolean;
  tokenMasked?: string;
  tokenVaultSecretId?: string;
  apiKeyName?: string;
  apiKeyIn?: "header" | "query";
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  apiKeyVaultSecretId?: string;
  basicUsername?: string;
  hasBasicPassword?: boolean;
  basicPasswordMasked?: string;
  basicPasswordVaultSecretId?: string;
  customHeaders?: DevicePluginCustomHeaderPublic[];
}

export interface DevicePluginEnvPublic {
  key: string;
  isSecret: boolean;
  value?: string;
  hasValue: boolean;
  maskedHint?: string;
  vaultSecretId?: string;
}

export interface LocalMcpRuntimePayload {
  pluginId: string;
  slug: string;
  sourceType: LocalMcpSourceType;
  sourceUrl?: string;
  sourceRef?: string;
  packageSpec?: string;
  localPath?: string;
  transport: DevicePluginTransport;
  prerequisites?: string[];
  installSteps?: MarketplaceInstallStep[];
  command?: string;
  args?: string[];
  workingSubdir?: string;
  httpHost?: string;
  httpPort?: number;
  healthPath?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpEndpointPath?: string;
  authMode: DevicePluginAuthMode;
  resolvedHeaders?: Record<string, string>;
  resolvedQueryParams?: Record<string, string>;
  resolvedEnv?: Record<string, string>;
  toolName?: string;
  toolArguments?: Record<string, unknown>;
  httpMethod?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  httpPath?: string;
  httpBody?: unknown;
}

export interface DevicePluginPrerequisiteCheckItem {
  name: string;
  found: boolean;
  path?: string;
}

export interface DevicePluginPrerequisiteReport {
  checkedAt: string;
  allFound: boolean;
  items: DevicePluginPrerequisiteCheckItem[];
}

export type DiscoveredLocalServiceSource = "mcp-config" | "loopback-port" | "local-install" | "runtime";

export interface DiscoveredLocalService {
  id: string;
  name: string;
  slug: string;
  source: DiscoveredLocalServiceSource;
  sourceLabel: string;
  sourcePath?: string;
  localPath?: string;
  transport: DevicePluginTransport;
  command?: string;
  args: string[];
  mcpCommand?: string;
  mcpArgs?: string[];
  httpHost?: string;
  httpPort?: number;
  healthPath?: string;
  mcpEndpointPath?: string;
  detectedAuthMode: DevicePluginAuthMode;
  suggestedEnvKeys: string[];
  headerNames: string[];
  matchedRecipeId?: string;
  alreadyConfigured?: boolean;
  statusHint?: "running" | "configured";
  summary?: string;
}

export interface DeviceLocalDiscoveryReport {
  scannedAt: string;
  discovered: DiscoveredLocalService[];
  runtimes: DevicePluginPrerequisiteCheckItem[];
  configSourcesChecked: Array<{
    label: string;
    path: string;
    exists: boolean;
    serverCount: number;
  }>;
  warnings: string[];
}

export type DevicePluginRuntimePayload = LocalMcpRuntimePayload;

export type SshConnectionStatus = "unknown" | "success" | "connected" | "error";
export type SshAuthType = "password" | "private-key";
export interface SshConnectionRecord {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  secretMasked: string;
  hasPassphrase: boolean;
  deviceId?: string;
  platform: Platform;
  lastStatus: SshConnectionStatus;
  lastAction?: string;
  lastMessage?: string;
  lastOutput?: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type DiscoveredAssetKind = "mcp_http" | "mcp_stdio" | "skill" | "cli";
export type DiscoveredAssetStatus = "pending" | "approved" | "rejected" | "disabled";

export interface DiscoveredAssetRecord {
  id: string;
  deviceId: string;
  assetKey: string;
  kind: DiscoveredAssetKind;
  name: string;
  sourcePath: string;
  sourceLabel: string;
  transport?: "streamable-http" | "sse" | "stdio" | null;
  endpointHost?: string | null;
  endpointUrl?: string | null;
  command?: string | null;
  args?: string[];
  envKeyNames?: string[];
  headerNames?: string[];
  version?: string | null;
  summary?: string | null;
  status: DiscoveredAssetStatus;
  linkedServerId?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceTaskScheduleRecord {
  id: string;
  name: string;
  kind: "toolchain" | "mcp_configs" | "disk" | "agent_health" | "discovery";
  intervalMinutes: number;
  enabled: boolean;
  lastRunAt?: string | null;
  lastStatus?: "ok" | "warn" | "fail" | null;
  nextRunAt?: string | null;
}

export interface DeviceTaskRunRecord {
  id: string;
  deviceId: string;
  scheduleId: string;
  scheduleName: string;
  kind: string;
  status: "ok" | "warn" | "fail";
  summary: string;
  durationMs: number;
  findings: Array<{ label: string; status: "ok" | "warn" | "fail"; detail?: string }>;
  startedAt: string;
  finishedAt: string;
}

export interface DeviceLogEntryRecord {
  timestamp: string;
  level: "info" | "warn" | "error";
  component: string;
  message: string;
}

export interface DeviceDiscoveryIngestPayload {
  scannedAt: string;
  assets: Array<{
    assetKey: string;
    kind: DiscoveredAssetKind;
    name: string;
    sourcePath: string;
    sourceLabel: string;
    transport?: "streamable-http" | "sse" | "stdio";
    endpointHost?: string;
    endpointUrl?: string;
    command?: string;
    args?: string[];
    envKeyNames?: string[];
    headerNames?: string[];
    version?: string;
    summary?: string;
  }>;
  taskRuns?: Array<{
    id: string;
    scheduleId: string;
    scheduleName: string;
    kind: string;
    status: "ok" | "warn" | "fail";
    summary: string;
    durationMs: number;
    findings?: Array<{ label: string; status: "ok" | "warn" | "fail"; detail?: string }>;
    startedAt: string;
    finishedAt: string;
  }>;
}

const PATTERN_CONTROL_OR_CHAIN_RE = /[\x00-\x1f\x7f;&|`<>()$\n\r]/;

export function validateCommandPattern(
  rawPattern: string,
): { ok: true; pattern: string } | { ok: false; reason: string } {
  const normalized = rawPattern.trim().replace(/\s+/g, " ");
  if (!normalized) return { ok: false, reason: "command-pattern-empty" };
  if (normalized.length > 200) return { ok: false, reason: "command-pattern-too-long" };
  if (PATTERN_CONTROL_OR_CHAIN_RE.test(normalized)) {
    return { ok: false, reason: "command-pattern-unsafe-characters" };
  }
  const tokens = normalized.split(" ");
  if (tokens[0] === "*" || tokens[0]!.includes("*")) {
    return { ok: false, reason: "command-pattern-executable-cannot-be-wildcard" };
  }
  return { ok: true, pattern: normalized };
}

export function suggestCommandPattern(command?: string | null): string | undefined {
  if (!command) return undefined;
  const trimmed = command.trim().replace(/\s+/g, " ");
  if (!trimmed || PATTERN_CONTROL_OR_CHAIN_RE.test(trimmed)) return undefined;
  const tokens = trimmed.split(" ").filter(Boolean);
  if (tokens.length === 0) return undefined;
  const first = tokens[0]!;
  if (
    (first === "sudo" ||
      first === "docker" ||
      first === "systemctl" ||
      first === "git" ||
      first === "npm" ||
      first === "kubectl") &&
    tokens.length >= 2 &&
    !tokens[1]!.startsWith("-")
  ) {
    const candidate = `${first} ${tokens[1]} *`;
    return validateCommandPattern(candidate).ok ? candidate : undefined;
  }
  const candidate = `${first} *`;
  return validateCommandPattern(candidate).ok ? candidate : undefined;
}

export type GatewayRoutingMode = "full" | "meta-tools";
export type GatewayInjectionMode = "sanitize" | "warn" | "block";
export type GatewayAuthMode = "oauth-or-bearer" | "bearer-only" | "oauth-only";
export type GatewayDefaultDecision = "allow" | "ask" | "block";

export interface McpGatewayServerBindingRecord {
  id: string;
  gatewayId: string;
  serviceId: string;
  serviceName?: string;
  toolPrefix: string;
  enabled: boolean;
  discoveredTools: Array<{
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    risk?: OperationRisk;
  }>;
  allowedTools: string[];
  blockedTools: string[];
  requireApprovalTools: string[];
  maxRisk: OperationRisk;
  lastSyncedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpGatewayRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  enabled: boolean;
  authMode: GatewayAuthMode;
  defaultDecision: GatewayDefaultDecision;
  maxRisk: OperationRisk;
  requireApprovalFor: OperationRisk[];
  rateLimitPerMin: number;
  allowedTokenIds: string[];
  includeBuiltInGroups: string[];
  includeAppIds: string[];
  routingMode: GatewayRoutingMode;
  aiFirewallEnabled: boolean;
  injectionMode: GatewayInjectionMode;
  toolRouterConfig: Record<string, unknown>;
  servers?: McpGatewayServerBindingRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface McpGatewayLogRecord {
  id: string;
  gatewayId: string;
  gatewaySlug: string;
  gatewayName: string;
  tokenId?: string;
  tokenName: string;
  tokenPrefix?: string;
  clientAgent: string;
  rpcMethod: string;
  upstreamType: string;
  upstreamId?: string;
  upstreamName: string;
  toolName: string;
  originalToolName: string;
  risk: OperationRisk;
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

export type FirewallStage = "deterministic" | "ai";
export type FirewallDirection = "inbound" | "outbound" | "both";
export type FirewallAction = "allow" | "ask" | "block" | "sanitize";
export type FirewallMatchCategory =
  | "rbac"
  | "args"
  | "pii_dlp"
  | "prompt_injection"
  | "ai_policy"
  | "none";

export interface McpFirewallRuleRecord {
  id: string;
  gatewayId?: string;
  name: string;
  priority: number;
  enabled: boolean;
  stage: FirewallStage;
  direction: FirewallDirection;
  action: FirewallAction;
  toolPattern: string;
  argRules: Record<string, unknown>;
  regexPattern?: string;
  naturalLanguagePolicy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpFirewallEventRecord {
  id: string;
  gatewayId?: string;
  ruleId?: string;
  ruleName: string;
  toolName: string;
  direction: FirewallDirection;
  decision: FirewallAction;
  matchedCategory: FirewallMatchCategory;
  redactedCount: number;
  details: string;
  createdAt: string;
}

export interface FirewallSimulationResult {
  decision: FirewallAction;
  stage: FirewallStage;
  matchedRuleId?: string;
  matchedRuleName?: string;
  matchedCategory: FirewallMatchCategory;
  reason: string;
  redactedCount: number;
  sanitizedText?: string;
  injectionFindings: string[];
  dlpFindings: string[];
  aiEvaluated: boolean;
}

export interface GatewayAnalyticsResponse {
  windowHours: number;
  totalCalls: number;
  errorCalls: number;
  errorRatePercent: number;
  blockedCalls: number;
  redactionsTotal: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  byGateway: Array<{
    gatewayId: string;
    gatewaySlug: string;
    gatewayName: string;
    calls: number;
    errors: number;
    blocked: number;
    p95LatencyMs: number;
  }>;
  byTool: Array<{
    toolName: string;
    calls: number;
    errors: number;
    avgLatencyMs: number;
  }>;
  timeline: Array<{
    bucket: string;
    calls: number;
    errors: number;
    blocked: number;
  }>;
}

export type WorkspaceMemberRole = "owner" | "operator" | "auditor" | "viewer";
export type WorkspaceMemberStatus = "active" | "suspended";

export interface WorkspaceMemberRecord {
  id: string;
  ownerUid: string;
  memberUid?: string;
  memberEmail: string;
  role: WorkspaceMemberRole;
  allowedGatewayIds: string[];
  status: WorkspaceMemberStatus;
  invitedBy: string;
  createdAt: string;
  updatedAt: string;
}

