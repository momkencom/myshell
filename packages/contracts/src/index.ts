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
  metrics?: DeviceMetricsRecord;
  policy: DevicePolicyConfig;
}

export type PairingStatus = "pending" | "consumed" | "expired";

export interface PairingSessionRecord {
  id: string;
  code: string;
  label: string;
  targetPlatform: Platform;
  defaultMode: "read-only";
  shellEnabled: false;
  status: PairingStatus;
  createdAt: string;
  expiresAt: string;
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

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface ApprovalExecutionPayload {
  source?: "mcp" | "console" | "internal";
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
}

export interface McpClientTokenRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  status: "active" | "revoked";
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
  description: string;
  scope: SecretScope;
  deviceId?: string;
  serviceId?: string;
  version: number;
  maskedHint: string;
  createdAt: string;
  updatedAt: string;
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

export interface AppWebhookTriggerRecord {
  id: string;
  appId: string;
  accountId?: string;
  eventType: string;
  name: string;
  secretMasked: string;
  enabled: boolean;
  targetActionId?: string;
  triggerCount: number;
  lastTriggeredAt?: string;
  createdAt: string;
  updatedAt: string;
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
export type ServiceTransport = "device-tunnel" | "direct-http";
export type ServiceAuthType = "none" | "bearer" | "api-key" | "basic";
export type ServiceConnectionStatus = "unknown" | "healthy" | "unreachable" | "error";

export interface ServiceConnectionRecord {
  id: string;
  name: string;
  kind: ServiceConnectionKind;
  appId?: string;
  deviceId?: string;
  transport: ServiceTransport;
  endpointUrl: string;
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

export type McpGatewayAuthMode = "bearer" | "oauth-or-bearer";
export type McpGatewayDefaultDecision = "allow" | "deny";
export type McpGatewayUpstreamType = "mcp-server" | "app-toolkit" | "device-group" | "gateway";
export type McpGatewayPolicyDecision = "permitted" | "denied" | "approval-required";
export type McpGatewayLogStatus = "success" | "error" | "denied" | "approval-required";

export interface McpGatewayDiscoveredTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  risk?: OperationRisk;
}

export interface McpGatewayServerBindingRecord {
  id: string;
  gatewayId: string;
  serviceId: string;
  serviceName: string;
  serviceKind: ServiceConnectionKind;
  serviceTransport: ServiceTransport;
  serviceEndpointUrl: string;
  serviceStatus: ServiceConnectionStatus;
  aiEnabled: boolean;
  toolPrefix: string;
  enabled: boolean;
  discoveredTools: McpGatewayDiscoveredTool[];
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
  authMode: McpGatewayAuthMode;
  defaultDecision: McpGatewayDefaultDecision;
  maxRisk: OperationRisk;
  requireApprovalFor: OperationRisk[];
  rateLimitPerMin: number;
  allowedTokenIds: string[];
  includeBuiltInGroups: string[];
  includeAppIds: string[];
  servers: McpGatewayServerBindingRecord[];
  totalCalls: number;
  deniedCalls: number;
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
  upstreamType: McpGatewayUpstreamType;
  upstreamId?: string;
  upstreamName: string;
  toolName: string;
  originalToolName: string;
  risk: OperationRisk;
  decision: McpGatewayPolicyDecision;
  policyReason: string;
  status: McpGatewayLogStatus;
  httpStatus: number;
  latencyMs: number;
  redactedCount: number;
  argsPreview: string;
  resultPreview: string;
  createdAt: string;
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

export interface AgentReleaseFallbackTier {
  id: "npm" | "github-release" | "server";
  label: string;
  configured: boolean;
  target: string;
  probeStatus: "ready" | "reachable" | "not-found" | "not-configured" | "error";
  httpStatus?: number;
  notes: string;
}

export interface AgentDistributionStatus {
  version: string;
  sha256: string;
  sizeBytes: number;
  generatedAt: string;
  installerSha256: {
    unix: string;
    powershell: string;
  };
  fallbackChain: AgentReleaseFallbackTier[];
  activeGithubRepo: string;
  activeNpmPackage: string;
  releaseTag: string;
}

export type SshAuthType = "password" | "private-key";
export type SshActionType = "test" | "install" | "repair" | "upgrade";
export type SshConnectionStatus = "unknown" | "connected" | "success" | "error";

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
  installService: boolean;
  useSudo: boolean;
  lastAction?: SshActionType;
  lastStatus: SshConnectionStatus;
  lastMessage?: string;
  lastOutput?: string;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SshActionExecutionResult {
  ok: boolean;
  action: SshActionType;
  connection: SshConnectionRecord;
  deviceId?: string;
  agentVersion?: string;
  sha256?: string;
  exitCode?: number;
  output: string;
  error?: string;
}


