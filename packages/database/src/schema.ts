import {
  index,
  integer,
  real,
  uniqueIndex,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export type DbRisk = "read" | "write" | "destructive" | "privileged";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  role: text("role").notNull().default("member"),
  passwordHash: text("password_hash"),
  createdAt: text("created_at").notNull().$defaultFn(() => new Date().toISOString()),
});

export const authRateLimits = sqliteTable("auth_rate_limits", {
  bucketKey: text("bucket_key").primaryKey(),
  attemptCount: integer("attempt_count").notNull(),
  resetAt: integer("reset_at").notNull(),
});

export const adminAuditEvents = sqliteTable("admin_audit_events", {
  id: text("id").primaryKey(),
  actorUid: text("actor_uid").notNull(),
  targetUid: text("target_uid").notNull(),
  action: text("action").notNull(),
  previousRole: text("previous_role").notNull(),
  newRole: text("new_role").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_admin_audit_events_created_at").on(table.createdAt),
  index("idx_admin_audit_events_target_uid").on(table.targetUid),
]);

export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const devices = sqliteTable("devices", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  hostname: text("hostname").notNull(),
  platform: text("platform").notNull(),
  status: text("status").notNull(),
  agentVersion: text("agent_version").notNull(),
  region: text("region").notNull(),
  lastHeartbeatAt: text("last_heartbeat_at").notNull(),
  enrolledAt: text("enrolled_at").notNull(),
  activeSessionsCount: integer("active_sessions_count").notNull().default(0),
  policyMode: text("policy_mode").notNull(),
  shellEnabled: integer("shell_enabled", { mode: "boolean" }).notNull().default(false),
  allowedPaths: text("allowed_paths", { mode: "json" }).$type<string[]>().notNull(),
  blockedCommands: text("blocked_commands", { mode: "json" }).$type<string[]>().notNull(),
  requireApprovalFor: text("require_approval_for", { mode: "json" }).$type<DbRisk[]>().notNull(),
  metricsJson: text("metrics_json", { mode: "json" }).$type<{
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
  }>(),
  metricsUpdatedAt: text("metrics_updated_at"),
  trustLevel: integer("trust_level"),
  publicKey: text("public_key"),
  publicKeyFingerprint: text("public_key_fingerprint"),
  verificationMethod: text("verification_method"),
});

export const pairingSessions = sqliteTable("pairing_sessions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  code: text("code").notNull().unique(),
  label: text("label").notNull(),
  targetPlatform: text("target_platform").notNull(),
  defaultMode: text("default_mode").notNull(),
  shellEnabled: integer("shell_enabled", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  repairDeviceId: text("repair_device_id"),
});

export const auditEvents = sqliteTable("audit_events", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  timestamp: text("timestamp").notNull(),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolGroup: text("tool_group").notNull(),
  action: text("action").notNull(),
  risk: text("risk").notNull(),
  command: text("command"),
  path: text("path"),
  decision: text("decision").notNull(),
  reason: text("reason").notNull(),
  actor: text("actor").notNull(),
  lifecycleState: text("lifecycle_state").notNull(),
});

export const approvalRequests = sqliteTable("approval_requests", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolName: text("tool_name").notNull(),
  risk: text("risk").notNull(),
  command: text("command"),
  path: text("path"),
  jobId: text("job_id"),
  payloadJson: text("payload_json", { mode: "json" }).$type<Record<string, unknown>>(),
  requestedBy: text("requested_by").notNull(),
  status: text("status").notNull(),
  reason: text("reason").notNull(),
  duration: text("duration"),
  expiresAt: text("expires_at"),
});

export const mcpTokens = sqliteTable("mcp_tokens", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
  createdAt: text("created_at").notNull(),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
  expiresAt: text("expires_at"),
  rateLimitPerMin: integer("rate_limit_per_min").notNull().default(60),
  trustLevel: integer("trust_level"),
  status: text("status").notNull(),
});

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolName: text("tool_name").notNull(),
  risk: text("risk").notNull(),
  status: text("status").notNull(),
  actor: text("actor").notNull(),
  summary: text("summary").notNull(),
  output: text("output"),
});

export const mcpToolGroups = sqliteTable("mcp_tool_groups", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  groupId: text("group_id").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  risk: text("risk").notNull(),
  toolsCount: integer("tools_count").notNull(),
  requiresApproval: integer("requires_approval", { mode: "boolean" }).notNull().default(false),
});

export const deviceCredentials = sqliteTable("device_credentials", {
  deviceId: text("device_id").primaryKey().references(() => devices.id, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

export const oauthClients = sqliteTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUris: text("redirect_uris", { mode: "json" }).$type<string[]>().notNull(),
  createdAt: text("created_at").notNull(),
});

export const oauthCodes = sqliteTable("oauth_codes", {
  code: text("code").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: text("expires_at").notNull(),
  used: integer("used", { mode: "boolean" }).notNull().default(false),
});

export const vaultSecrets = sqliteTable("vault_secrets", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  path: text("path").notNull().default("/"),
  environmentPrefix: text("environment_prefix").notNull().default("/"),
  description: text("description").notNull().default(""),
  scope: text("scope").notNull(),
  deviceId: text("device_id"),
  allowedDeviceIdsJson: text("allowed_device_ids_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => []),
  serviceId: text("service_id"),
  isOneTime: integer("is_one_time", { mode: "boolean" }).notNull().default(false),
  expiresAt: text("expires_at"),
  consumedAt: text("consumed_at"),
  createdByActor: text("created_by_actor"),
  version: integer("version").notNull().default(1),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  maskedHint: text("masked_hint").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_vault_secrets_user_uid").on(table.userUid),
  index("idx_vault_secrets_user_path").on(table.userUid, table.path),
  index("idx_vault_secrets_user_env").on(table.userUid, table.environmentPrefix),
]);

export const envVariables = sqliteTable("env_variables", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  key: text("key").notNull(),
  value: text("value").notNull().default(""),
  ciphertext: text("ciphertext"),
  iv: text("iv"),
  authTag: text("auth_tag"),
  isSecret: integer("is_secret", { mode: "boolean" }).notNull().default(false),
  vaultSecretId: text("vault_secret_id"),
  scope: text("scope").notNull(),
  targetId: text("target_id"),
  syncDirection: text("sync_direction").notNull().default("two-way"),
  syncStatus: text("sync_status").notNull().default("pending-push"),
  lastSyncedAt: text("last_synced_at"),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_env_variables_user_uid").on(table.userUid),
  index("idx_env_variables_key").on(table.userUid, table.key),
]);

export interface DbMarketplaceInstallStep {
  label: string;
  command: string;
  args: string[];
  workingSubdir?: string;
}

export interface DbMarketplaceLocalConfig {
  sourceType?: "catalog" | "github" | "package" | "local";
  sourceUrl?: string;
  sourceRef?: string;
  packageSpec?: string;
  localPath?: string;
  transport: "stdio-mcp" | "http-mcp" | "local-http" | "dual-http-mcp";
  installSteps?: DbMarketplaceInstallStep[];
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
  defaultRisk?: DbRisk;
  defaultAuthMode?: "none" | "bearer" | "api-key" | "basic" | "custom-headers" | "oauth2";
}

export interface DbMarketplacePromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface DbMarketplacePrompt {
  name: string;
  title?: string;
  description: string;
  arguments?: DbMarketplacePromptArgument[];
  template: string;
}

export interface DbMarketplaceResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  content: string;
}

export interface DbDiscoveredItemTool {
  toolName: string;
  namespacedName: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  risk: DbRisk;
  enabled: boolean;
  lastDiscoveredAt?: string;
}

export const appInstallations = sqliteTable("app_installations", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  deviceId: text("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  installMode: text("install_mode").notNull().default("remote-mcp"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  status: text("status").notNull().default("installed"),
  exposeViaMcp: integer("expose_via_mcp", { mode: "boolean" }).notNull().default(true),
  defaultRisk: text("default_risk").notNull().default("write"),
  endpointUrl: text("endpoint_url"),
  localConfigJson: text("local_config_json", { mode: "json" }).$type<DbMarketplaceLocalConfig | null>(),
  authMode: text("auth_mode").notNull().default("none"),
  authConfigJson: text("auth_config_json"),
  authSecretsJson: text("auth_secrets_json"),
  envConfigJson: text("env_config_json"),
  envSecretsJson: text("env_secrets_json"),
  promptOverridesJson: text("prompt_overrides_json"),
  discoveredToolsJson: text("discovered_tools_json", { mode: "json" }).$type<DbDiscoveredItemTool[] | null>(),
  lastHealthAt: text("last_health_at"),
  lastHealthMessage: text("last_health_message"),
  lastError: text("last_error"),
  lastLogsJson: text("last_logs_json"),
  installedAt: text("installed_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_app_installations_user_uid").on(table.userUid),
  index("idx_app_installations_user_device").on(table.userUid, table.deviceId),
  uniqueIndex("uq_app_installations_user_app_device").on(table.userUid, table.appId, table.deviceId),
]);

export const appAccounts = sqliteTable("app_accounts", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  authMethod: text("auth_method").notNull().default("oauth2"),
  externalAccountId: text("external_account_id"),
  installationId: text("installation_id"),
  selectedReposJson: text("selected_repos_json", { mode: "json" }).$type<string[]>(),
  accountLabel: text("account_label").notNull(),
  avatarUrl: text("avatar_url"),
  endpointUrl: text("endpoint_url").notNull(),
  scopesJson: text("scopes_json", { mode: "json" }).$type<string[]>().notNull(),
  accessTokenCiphertext: text("access_token_ciphertext"),
  accessTokenIv: text("access_token_iv"),
  accessTokenAuthTag: text("access_token_auth_tag"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  refreshTokenIv: text("refresh_token_iv"),
  refreshTokenAuthTag: text("refresh_token_auth_tag"),
  tokenMasked: text("token_masked"),
  expiresAt: text("expires_at"),
  lastRefreshedAt: text("last_refreshed_at"),
  mcpEnabled: integer("mcp_enabled", { mode: "boolean" }).notNull().default(true),
  allowedRisksJson: text("allowed_risks_json", { mode: "json" }).$type<DbRisk[]>().notNull(),
  requireApprovalForJson: text("require_approval_for_json", { mode: "json" }).$type<DbRisk[]>().notNull(),
  status: text("status").notNull().default("unknown"),
  lastCheckedAt: text("last_checked_at"),
  lastStatusMessage: text("last_status_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_app_accounts_user_uid").on(table.userUid),
  index("idx_app_accounts_user_app").on(table.userUid, table.appId),
]);

export const appWebhookTriggers = sqliteTable("app_webhook_triggers", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  accountId: text("account_id"),
  eventType: text("event_type").notNull(),
  name: text("name").notNull(),
  signingSecretCiphertext: text("signing_secret_ciphertext").notNull(),
  signingSecretIv: text("signing_secret_iv").notNull(),
  signingSecretAuthTag: text("signing_secret_auth_tag").notNull(),
  secretMasked: text("secret_masked").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  targetActionId: text("target_action_id"),
  targetType: text("target_type").notNull().default("none"),
  targetUrl: text("target_url"),
  targetDeviceId: text("target_device_id"),
  eventFilterJson: text("event_filter_json", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  retryMax: integer("retry_max").notNull().default(3),
  triggerCount: integer("trigger_count").notNull().default(0),
  lastTriggeredAt: text("last_triggered_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_app_webhook_triggers_user_uid").on(table.userUid),
  index("idx_app_webhook_triggers_user_app").on(table.userUid, table.appId),
]);

export const appExecutionLogs = sqliteTable("app_execution_logs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  accountId: text("account_id"),
  accountLabel: text("account_label"),
  actionId: text("action_id").notNull(),
  source: text("source").notNull().default("ui"),
  risk: text("risk").notNull().default("read"),
  status: text("status").notNull(),
  httpStatus: integer("http_status"),
  durationMs: integer("duration_ms").notNull().default(0),
  actor: text("actor").notNull(),
  paramsSummary: text("params_summary").notNull().default(""),
  outputPreview: text("output_preview").notNull().default(""),
  redactedCount: integer("redacted_count").notNull().default(0),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_app_execution_logs_user_uid").on(table.userUid),
  index("idx_app_execution_logs_user_app").on(table.userUid, table.appId),
  index("idx_app_execution_logs_created_at").on(table.createdAt),
]);

export const serviceConnections = sqliteTable("service_connections", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  appId: text("app_id"),
  deviceId: text("device_id"),
  transport: text("transport").notNull(),
  endpointUrl: text("endpoint_url").notNull(),
  stdioCommand: text("stdio_command"),
  stdioArgs: text("stdio_args_json", { mode: "json" }).$type<string[]>(),
  stdioCwd: text("stdio_cwd"),
  host: text("host"),
  port: integer("port"),
  authType: text("auth_type").notNull().default("bearer"),
  authHeaderName: text("auth_header_name"),
  vaultSecretId: text("vault_secret_id"),
  tokenCiphertext: text("token_ciphertext"),
  tokenIv: text("token_iv"),
  tokenAuthTag: text("token_auth_tag"),
  tokenMasked: text("token_masked"),
  aiEnabled: integer("ai_enabled", { mode: "boolean" }).notNull().default(true),
  allowedTools: text("allowed_tools", { mode: "json" }).$type<string[]>().notNull(),
  description: text("description"),
  status: text("status").notNull().default("unknown"),
  lastCheckedAt: text("last_checked_at"),
  lastStatusMessage: text("last_status_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_service_connections_user_uid").on(table.userUid),
]);

export const platformOAuthConfigs = sqliteTable("platform_oauth_configs", {
  appId: text("app_id").primaryKey(),
  providerName: text("provider_name"),
  authStrategy: text("auth_strategy").notNull().default("oauth2"),
  clientId: text("client_id").notNull(),
  clientSecretCiphertext: text("client_secret_ciphertext").notNull(),
  clientSecretIv: text("client_secret_iv").notNull(),
  clientSecretAuthTag: text("client_secret_auth_tag").notNull(),
  clientSecretMasked: text("client_secret_masked").notNull(),
  authorizeUrl: text("authorize_url"),
  tokenUrl: text("token_url"),
  profileUrl: text("profile_url"),
  apiBaseUrl: text("api_base_url"),
  scopeSeparator: text("scope_separator").default(" "),
  tokenAuthStyle: text("token_auth_style").default("body"),
  usePkce: integer("use_pkce", { mode: "boolean" }).notNull().default(false),
  extraParamsJson: text("extra_params_json", { mode: "json" }).$type<Record<string, string>>(),
  githubAppSlug: text("github_app_slug"),
  githubAppId: text("github_app_id"),
  privateKeyCiphertext: text("private_key_ciphertext"),
  privateKeyIv: text("private_key_iv"),
  privateKeyAuthTag: text("private_key_auth_tag"),
  privateKeyMasked: text("private_key_masked"),
  webhookSecretCiphertext: text("webhook_secret_ciphertext"),
  webhookSecretIv: text("webhook_secret_iv"),
  webhookSecretAuthTag: text("webhook_secret_auth_tag"),
  webhookSecretMasked: text("webhook_secret_masked"),
  scopesOverride: text("scopes_override"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  updatedByUid: text("updated_by_uid"),
  updatedAt: text("updated_at").notNull(),
});

export interface DbGatewayDiscoveredTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  risk?: DbRisk;
}

export const mcpGateways = sqliteTable("mcp_gateways", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  authMode: text("auth_mode").notNull().default("oauth-or-bearer"),
  defaultDecision: text("default_decision").notNull().default("allow"),
  maxRisk: text("max_risk").notNull().default("write"),
  requireApprovalForJson: text("require_approval_for_json", { mode: "json" }).$type<DbRisk[]>().notNull(),
  rateLimitPerMin: integer("rate_limit_per_min").notNull().default(120),
  allowedTokenIdsJson: text("allowed_token_ids_json", { mode: "json" }).$type<string[]>().notNull(),
  includeBuiltInGroupsJson: text("include_built_in_groups_json", { mode: "json" }).$type<string[]>().notNull(),
  includeAppIdsJson: text("include_app_ids_json", { mode: "json" }).$type<string[]>().notNull(),
  routingMode: text("routing_mode").notNull().default("full"),
  aiFirewallEnabled: integer("ai_firewall_enabled", { mode: "boolean" }).notNull().default(false),
  injectionMode: text("injection_mode").notNull().default("sanitize"),
  toolRouterConfigJson: text("tool_router_config_json", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_mcp_gateways_user_slug").on(table.userUid, table.slug),
  index("idx_mcp_gateways_user_uid").on(table.userUid),
]);

export const mcpGatewayServers = sqliteTable("mcp_gateway_servers", {
  id: text("id").primaryKey(),
  gatewayId: text("gateway_id").notNull().references(() => mcpGateways.id, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  serviceId: text("service_id").notNull().references(() => serviceConnections.id, { onDelete: "cascade" }),
  toolPrefix: text("tool_prefix").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  discoveredToolsJson: text("discovered_tools_json", { mode: "json" }).$type<DbGatewayDiscoveredTool[]>().notNull(),
  allowedToolsJson: text("allowed_tools_json", { mode: "json" }).$type<string[]>().notNull(),
  blockedToolsJson: text("blocked_tools_json", { mode: "json" }).$type<string[]>().notNull(),
  requireApprovalToolsJson: text("require_approval_tools_json", { mode: "json" }).$type<string[]>().notNull(),
  maxRisk: text("max_risk").notNull().default("write"),
  lastSyncedAt: text("last_synced_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_mcp_gateway_servers_gw_svc").on(table.gatewayId, table.serviceId),
  index("idx_mcp_gateway_servers_gateway").on(table.gatewayId),
  index("idx_mcp_gateway_servers_user").on(table.userUid),
]);

export const mcpGatewayLogs = sqliteTable("mcp_gateway_logs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  gatewayId: text("gateway_id").notNull(),
  gatewaySlug: text("gateway_slug").notNull(),
  gatewayName: text("gateway_name").notNull(),
  tokenId: text("token_id"),
  tokenName: text("token_name").notNull(),
  tokenPrefix: text("token_prefix"),
  clientAgent: text("client_agent").notNull().default("mcp-client"),
  rpcMethod: text("rpc_method").notNull(),
  upstreamType: text("upstream_type").notNull(),
  upstreamId: text("upstream_id"),
  upstreamName: text("upstream_name").notNull(),
  toolName: text("tool_name").notNull(),
  originalToolName: text("original_tool_name").notNull(),
  risk: text("risk").notNull().default("read"),
  decision: text("decision").notNull(),
  policyReason: text("policy_reason").notNull(),
  status: text("status").notNull(),
  httpStatus: integer("http_status").notNull().default(200),
  latencyMs: integer("latency_ms").notNull().default(0),
  redactedCount: integer("redacted_count").notNull().default(0),
  argsPreview: text("args_preview").notNull().default(""),
  resultPreview: text("result_preview").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_mcp_gateway_logs_user_uid").on(table.userUid),
  index("idx_mcp_gateway_logs_gateway").on(table.gatewayId),
  index("idx_mcp_gateway_logs_created_at").on(table.createdAt),
]);

export const subscriptions = sqliteTable("subscriptions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  tier: text("tier").notNull().default("free"),
  monthlyQuota: integer("monthly_quota").notNull().default(500),
  currentCalls: integer("current_calls").notNull().default(0),
  burstRateLimit: integer("burst_rate_limit").notNull().default(30),
  renewsAt: text("renews_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_subscriptions_user_uid").on(table.userUid),
]);

export const marketplaceAppCatalog = sqliteTable("marketplace_app_catalog", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").references(() => users.uid, { onDelete: "cascade" }),
  visibility: text("visibility").notNull().default("global"),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  publisher: text("publisher").notNull().default("MyShell"),
  category: text("category").notNull(),
  description: text("description").notNull(),
  docsUrl: text("docs_url"),
  protocolsJson: text("protocols_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => ["rest", "mcp"]),
  authMethodsJson: text("auth_methods_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => ["bearer-token"]),
  capabilitiesJson: text("capabilities_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => ["http.request"]),
  featured: integer("featured", { mode: "boolean" }).notNull().default(false),
  recommendedTransport: text("recommended_transport").notNull().default("direct-http"),
  authType: text("auth_type").notNull().default("bearer_token"),
  authHeaderName: text("auth_header_name"),
  authConfigJson: text("auth_config_json", { mode: "json" }).$type<Record<string, unknown>>(),
  baseUrl: text("base_url").notNull(),
  isPublished: integer("is_published", { mode: "boolean" }).notNull().default(false),
  iconUrl: text("icon_url"),
  logoUrl: text("logo_url"),
  sourceRepo: text("source_repo"),
  plannedTriggersJson: text("planned_triggers_json", { mode: "json" }).$type<string[]>(),
  itemType: text("item_type").notNull().default("mcp-server"),
  installMode: text("install_mode").notNull().default("remote-mcp"),
  localConfigJson: text("local_config_json", { mode: "json" }).$type<DbMarketplaceLocalConfig | null>(),
  instructionsMarkdown: text("instructions_markdown"),
  promptsJson: text("prompts_json", { mode: "json" }).$type<DbMarketplacePrompt[] | null>(),
  resourcesJson: text("resources_json", { mode: "json" }).$type<DbMarketplaceResource[] | null>(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_marketplace_catalog_owner_uid").on(table.ownerUid),
  index("idx_marketplace_catalog_visibility").on(table.visibility, table.isPublished),
  index("idx_marketplace_catalog_item_type").on(table.itemType, table.installMode, table.isPublished),
]);

export const marketplaceAppToolDefinitions = sqliteTable("marketplace_app_tool_definitions", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull().references(() => marketplaceAppCatalog.id, { onDelete: "cascade" }),
  actionKey: text("action_key"),
  name: text("name").notNull(),
  labelAr: text("label_ar"),
  description: text("description").notNull(),
  descriptionAr: text("description_ar"),
  method: text("method").notNull().default("POST"),
  path: text("path").notNull(),
  parametersSchemaJson: text("parameters_schema_json", { mode: "json" }).$type<Record<string, unknown>>(),
  riskLevel: text("risk_level").notNull().default("read"),
}, (table) => [
  index("idx_marketplace_app_tools_app_id").on(table.appId),
]);

export const webauthnCredentials = sqliteTable("webauthn_credentials", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  label: text("label").notNull(),
  publicKeySpki: text("public_key_spki").notNull(),
  algorithm: integer("algorithm").notNull(),
  counter: integer("counter").notNull().default(0),
  transportsJson: text("transports_json", { mode: "json" }).$type<string[]>(),
  createdAt: text("created_at").notNull(),
  lastUsedAt: text("last_used_at"),
}, (table) => [
  index("idx_webauthn_credentials_user_uid").on(table.userUid),
]);

export const sshConnections = sqliteTable("ssh_connections", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull().default(22),
  username: text("username").notNull(),
  authType: text("auth_type").notNull().default("password"),
  secretCiphertext: text("secret_ciphertext").notNull(),
  secretIv: text("secret_iv").notNull(),
  secretAuthTag: text("secret_auth_tag").notNull(),
  secretMasked: text("secret_masked").notNull(),
  passphraseCiphertext: text("passphrase_ciphertext"),
  passphraseIv: text("passphrase_iv"),
  passphraseAuthTag: text("passphrase_auth_tag"),
  deviceId: text("device_id").references(() => devices.id, { onDelete: "set null" }),
  platform: text("platform").notNull().default("linux"),
  installService: integer("install_service", { mode: "boolean" }).notNull().default(true),
  useSudo: integer("use_sudo", { mode: "boolean" }).notNull().default(false),
  lastAction: text("last_action"),
  lastStatus: text("last_status").notNull().default("unknown"),
  lastMessage: text("last_message"),
  lastOutput: text("last_output"),
  lastRunAt: text("last_run_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_ssh_connections_user_uid").on(table.userUid),
  index("idx_ssh_connections_device_id").on(table.deviceId),
]);

export const authPasswordResets = sqliteTable("auth_password_resets", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_auth_password_resets_user_uid").on(table.userUid),
  index("idx_auth_password_resets_expires_at").on(table.expiresAt),
]);

export const workspaceSettings = sqliteTable("workspace_settings", {
  userUid: text("user_uid").primaryKey().references(() => users.uid, { onDelete: "cascade" }),
  trustLevel: integer("trust_level").notNull().default(5),
  allowedRoots: text("allowed_roots", { mode: "json" }).$type<string[]>().notNull().default([]),
  allowedRootsMode: text("allowed_roots_mode").notNull().default("paths"),
  updatedAt: text("updated_at").notNull(),
});

export const vaultSecretVersions = sqliteTable("vault_secret_versions", {
  id: text("id").primaryKey(),
  secretId: text("secret_id").notNull().references(() => vaultSecrets.id, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  maskedHint: text("masked_hint").notNull(),
  createdBy: text("created_by").notNull(),
  note: text("note"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_vault_secret_versions_secret").on(table.secretId, table.version),
  index("idx_vault_secret_versions_user").on(table.userUid),
]);

export const vaultSecretRequests = sqliteTable("vault_secret_requests", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  path: text("path").notNull(),
  description: text("description").notNull().default(""),
  scope: text("scope").notNull().default("workspace"),
  allowedDeviceIdsJson: text("allowed_device_ids_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => []),
  isOneTime: integer("is_one_time", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull().default("pending"),
  requestedBy: text("requested_by").notNull(),
  secretId: text("secret_id"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  fulfilledAt: text("fulfilled_at"),
}, (table) => [
  index("idx_vault_secret_requests_user").on(table.userUid, table.status),
]);

export const approvalGrants = sqliteTable("approval_grants", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolName: text("tool_name").notNull(),
  risk: text("risk").notNull(),
  duration: text("duration").notNull(),
  commandPattern: text("command_pattern"),
  grantedBy: text("granted_by").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at"),
  revokedAt: text("revoked_at"),
  status: text("status").notNull().default("active"),
}, (table) => [
  index("idx_approval_grants_user_device").on(table.userUid, table.deviceId, table.status),
]);

export const schedules = sqliteTable("schedules", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolName: text("tool_name").notNull(),
  risk: text("risk").notNull().default("read"),
  command: text("command"),
  path: text("path"),
  summary: text("summary").notNull().default(""),
  secretRefsJson: text("secret_refs_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => []),
  kind: text("kind").notNull().default("interval"),
  expression: text("expression").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  status: text("status").notNull().default("awaiting_confirmation"),
  createdByActor: text("created_by_actor").notNull(),
  confirmedAt: text("confirmed_at"),
  confirmedByUid: text("confirmed_by_uid"),
  lastRunAt: text("last_run_at"),
  nextRunAt: text("next_run_at"),
  lastOutcome: text("last_outcome"),
  missedCount: integer("missed_count").notNull().default(0),
  lastJobId: text("last_job_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_schedules_user_status").on(table.userUid, table.status),
  index("idx_schedules_due").on(table.status, table.nextRunAt),
]);

export const deviceMetricsHistory = sqliteTable("device_metrics_history", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  cpuPercent: real("cpu_percent").notNull(),
  memoryPercent: real("memory_percent").notNull(),
  diskPercent: real("disk_percent"),
  loadAvg1m: real("load_avg_1m"),
  uptimeSeconds: integer("uptime_seconds"),
  collectedAt: text("collected_at").notNull(),
}, (table) => [
  index("idx_metrics_history_user_device_time").on(table.userUid, table.deviceId, table.collectedAt),
]);

export const monitoringAlerts = sqliteTable("monitoring_alerts", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id"),
  deviceName: text("device_name"),
  source: text("source").notNull().default("monitoring"),
  severity: text("severity").notNull().default("warning"),
  title: text("title").notNull(),
  message: text("message").notNull().default(""),
  status: text("status").notNull().default("open"),
  createdAt: text("created_at").notNull(),
  clearedAt: text("cleared_at"),
}, (table) => [
  index("idx_monitoring_alerts_user_status").on(table.userUid, table.status, table.createdAt),
]);

export const uptimeChecks = sqliteTable("uptime_checks", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  targetUrl: text("target_url").notNull(),
  kind: text("kind").notNull().default("http"),
  intervalSeconds: integer("interval_seconds").notNull().default(300),
  lastStatus: text("last_status").notNull().default("unknown"),
  lastStatusCode: integer("last_status_code"),
  lastLatencyMs: integer("last_latency_ms"),
  lastCheckedAt: text("last_checked_at"),
  lastError: text("last_error"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_uptime_checks_user").on(table.userUid),
]);

export const serverCosts = sqliteTable("server_costs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id"),
  label: text("label").notNull(),
  provider: text("provider").notNull().default(""),
  monthlyAmount: real("monthly_amount").notNull(),
  currency: text("currency").notNull().default("USD"),
  billingCycle: text("billing_cycle").notNull().default("monthly"),
  renewalNote: text("renewal_note"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_server_costs_user").on(table.userUid),
]);

export const internalWebLinks = sqliteTable("internal_web_links", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id"),
  name: text("name").notNull(),
  url: text("url").notNull(),
  category: text("category").notNull().default("internal"),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_internal_web_links_user").on(table.userUid),
]);

export const backupJobs = sqliteTable("backup_jobs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  name: text("name").notNull(),
  engine: text("engine").notNull().default("filesystem"),
  connectionId: text("connection_id"),
  targetPath: text("target_path").notNull(),
  scheduleExpression: text("schedule_expression").notNull(),
  encryptionRef: text("encryption_ref").notNull().default("vault:/backups/default-key"),
  retentionCount: integer("retention_count").notNull().default(7),
  status: text("status").notNull().default("awaiting_confirmation"),
  createdByActor: text("created_by_actor").notNull(),
  confirmedAt: text("confirmed_at"),
  lastRunAt: text("last_run_at"),
  nextRunAt: text("next_run_at"),
  lastArchiveId: text("last_archive_id"),
  lastError: text("last_error"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_backup_jobs_user").on(table.userUid, table.status),
]);

export const backupArchives = sqliteTable("backup_archives", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  jobId: text("job_id"),
  engine: text("engine").notNull().default("filesystem"),
  connectionId: text("connection_id"),
  targetPath: text("target_path").notNull(),
  archiveName: text("archive_name").notNull(),
  archivePath: text("archive_path"),
  sizeBytes: integer("size_bytes").notNull().default(0),
  checksumSha256: text("checksum_sha256"),
  encrypted: integer("encrypted").notNull().default(1),
  status: text("status").notNull().default("pending"),
  retentionExpiresAt: text("retention_expires_at"),
  verifiedAt: text("verified_at"),
  errorMessage: text("error_message"),
  createdByActor: text("created_by_actor").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_backup_archives_user").on(table.userUid, table.createdAt),
]);

export const interactiveSessions = sqliteTable("interactive_sessions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  kind: text("kind").notNull().default("persistent"),
  program: text("program").notNull().default("shell"),
  label: text("label").notNull().default(""),
  status: text("status").notNull().default("open"),
  outputBuffer: text("output_buffer").notNull().default(""),
  createdByActor: text("created_by_actor").notNull(),
  createdAt: text("created_at").notNull(),
  lastActivityAt: text("last_activity_at").notNull(),
  closedAt: text("closed_at"),
}, (table) => [
  index("idx_interactive_sessions_user").on(table.userUid, table.status),
]);

export const activeTunnels = sqliteTable("active_tunnels", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  localPort: integer("local_port").notNull(),
  remoteHost: text("remote_host").notNull().default("127.0.0.1"),
  remotePort: integer("remote_port").notNull(),
  protocol: text("protocol").notNull().default("local"),
  status: text("status").notNull().default("active"),
  ttlMinutes: integer("ttl_minutes").notNull().default(15),
  expiresAt: text("expires_at"),
  bytesForwarded: integer("bytes_forwarded").notNull().default(0),
  activeConnections: integer("active_connections").notNull().default(0),
  lastActivityAt: text("last_activity_at"),
  errorMessage: text("error_message"),
  createdByActor: text("created_by_actor").notNull(),
  createdAt: text("created_at").notNull(),
  closedAt: text("closed_at"),
}, (table) => [
  index("idx_active_tunnels_user").on(table.userUid, table.status),
]);

export const desktopSessions = sqliteTable("desktop_sessions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  label: text("label").notNull().default(""),
  url: text("url"),
  status: text("status").notNull().default("ready"),
  width: integer("width").notNull().default(1280),
  height: integer("height").notNull().default(720),
  lastScreenshotBase64: text("last_screenshot_base64"),
  lastScreenshotAt: text("last_screenshot_at"),
  lastAction: text("last_action"),
  createdByActor: text("created_by_actor").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_desktop_sessions_user").on(table.userUid, table.status),
]);

export const readOnlyDatabases = sqliteTable("read_only_databases", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  engine: text("engine").notNull(),
  vaultSecretId: text("vault_secret_id").notNull(),
  vaultSecretPath: text("vault_secret_path").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_read_only_databases_user").on(table.userUid),
]);

export const alertRules = sqliteTable("alert_rules", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  deviceId: text("device_id"),
  metric: text("metric").notNull(),
  threshold: real("threshold").notNull().default(85),
  severity: text("severity").notNull().default("warning"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  lastTriggeredAt: text("last_triggered_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_alert_rules_user").on(table.userUid, table.enabled),
]);

export const deviceUpdateScans = sqliteTable("device_update_scans", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull(),
  manager: text("manager").notNull().default("unknown"),
  pendingCount: integer("pending_count").notNull().default(0),
  securityCount: integer("security_count").notNull().default(0),
  packagesJson: text("packages_json").notNull().default("[]"),
  status: text("status").notNull().default("ok"),
  scannedAt: text("scanned_at").notNull(),
  error: text("error"),
}, (table) => [
  index("idx_device_update_scans_user_device").on(table.userUid, table.deviceId, table.scannedAt),
]);

export const mcpServers = sqliteTable("mcp_servers", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  connectorId: text("connector_id"),
  deviceId: text("device_id").references(() => devices.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  transport: text("transport").notNull(),
  endpoint: text("endpoint").notNull(),
  stdioCommand: text("stdio_command"),
  stdioArgs: text("stdio_args_json", { mode: "json" }).$type<string[]>(),
  stdioCwd: text("stdio_cwd"),
  protocolVersion: text("protocol_version"),
  credentialRef: text("credential_ref"),
  authMode: text("auth_mode").notNull().default("none"),
  oauthAccountId: text("oauth_account_id").references(() => appAccounts.id, { onDelete: "set null" }),
  headersEncryptedJson: text("headers_encrypted_json"),
  pingIntervalMinutes: integer("ping_interval_minutes").notNull().default(0),
  alertThresholdMs: integer("alert_threshold_ms").notNull().default(1000),
  lastLatencyMs: integer("last_latency_ms"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  status: text("status").notNull().default("registered"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  lastHealthAt: text("last_health_at"),
  lastDiscoveredAt: text("last_discovered_at"),
  disabledAt: text("disabled_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_mcp_servers_user_status").on(table.userUid, table.status, table.enabled),
  uniqueIndex("uq_mcp_servers_user_name").on(table.userUid, table.name),
]);

export const mcpOAuthConfigs = sqliteTable("mcp_oauth_configs", {
  serverId: text("server_id").primaryKey().references(() => mcpServers.id, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  grantType: text("grant_type").notNull(),
  authorizationEndpoint: text("authorization_endpoint"),
  tokenEndpoint: text("token_endpoint").notNull(),
  clientId: text("client_id").notNull(),
  clientSecretCiphertext: text("client_secret_ciphertext"),
  clientSecretIv: text("client_secret_iv"),
  clientSecretAuthTag: text("client_secret_auth_tag"),
  scopes: text("scopes").notNull().default(""),
  redirectUri: text("redirect_uri"),
  accessTokenCiphertext: text("access_token_ciphertext"),
  accessTokenIv: text("access_token_iv"),
  accessTokenAuthTag: text("access_token_auth_tag"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  refreshTokenIv: text("refresh_token_iv"),
  refreshTokenAuthTag: text("refresh_token_auth_tag"),
  expiresAt: text("expires_at"),
  stateHash: text("state_hash"),
  codeVerifierCiphertext: text("code_verifier_ciphertext"),
  codeVerifierIv: text("code_verifier_iv"),
  codeVerifierAuthTag: text("code_verifier_auth_tag"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_mcp_oauth_configs_user").on(table.userUid, table.serverId),
]);

export const mcpHealthChecks = sqliteTable("mcp_health_checks", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  serverId: text("server_id").notNull().references(() => mcpServers.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  latencyMs: integer("latency_ms"),
  protocolVersion: text("protocol_version"),
  errorCode: text("error_code"),
  source: text("source").notNull().default("manual"),
  checkedAt: text("checked_at").notNull(),
}, (table) => [
  index("idx_mcp_health_checks_user_server_checked").on(table.userUid, table.serverId, table.checkedAt),
]);

export const mcpDiscoveredTools = sqliteTable("mcp_discovered_tools", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  serverId: text("server_id").notNull().references(() => mcpServers.id, { onDelete: "cascade" }),
  connectorId: text("connector_id"),
  deviceId: text("device_id").references(() => devices.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  inputSchema: text("input_schema_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  outputSchema: text("output_schema_json", { mode: "json" }).$type<Record<string, unknown>>(),
  version: text("version").notNull().default("1"),
  status: text("status").notNull().default("available"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  risk: text("risk").notNull().default("unknown"),
  permissions: text("permissions_json", { mode: "json" }).$type<string[]>().notNull(),
  executionTimeoutMs: integer("execution_timeout_ms").notNull().default(30000),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastDiscoveredAt: text("last_discovered_at").notNull(),
}, (table) => [
  uniqueIndex("uq_mcp_discovered_tools_server_name").on(table.userUid, table.serverId, table.name),
  index("idx_mcp_discovered_tools_user_server").on(table.userUid, table.serverId, table.status),
  index("idx_mcp_discovered_tools_device").on(table.userUid, table.deviceId, table.status),
]);

export const mcpToolVersions = sqliteTable("mcp_tool_versions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  toolId: text("tool_id").notNull().references(() => mcpDiscoveredTools.id, { onDelete: "cascade" }),
  version: text("version").notNull(),
  inputSchema: text("input_schema_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  outputSchema: text("output_schema_json", { mode: "json" }).$type<Record<string, unknown>>(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("uq_mcp_tool_versions_tool_version").on(table.userUid, table.toolId, table.version),
  index("idx_mcp_tool_versions_tool").on(table.userUid, table.toolId, table.createdAt),
]);

export const mcpToolExecutions = sqliteTable("mcp_tool_executions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  serverId: text("server_id").notNull().references(() => mcpServers.id, { onDelete: "cascade" }),
  toolId: text("tool_id").notNull().references(() => mcpDiscoveredTools.id, { onDelete: "cascade" }),
  deviceId: text("device_id").references(() => devices.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  argumentsRedacted: text("arguments_redacted_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  resultRedacted: text("result_redacted_json", { mode: "json" }).$type<Record<string, unknown>>(),
  errorCode: text("error_code"),
  durationMs: integer("duration_ms"),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
}, (table) => [
  index("idx_mcp_tool_executions_user_started").on(table.userUid, table.startedAt),
  index("idx_mcp_tool_executions_server_tool").on(table.userUid, table.serverId, table.toolId, table.startedAt),
]);

export const deviceVerifications = sqliteTable("device_verifications", {
  id: text("id").primaryKey(),
  userCode: text("user_code").notNull().unique(),
  deviceCodeHash: text("device_code_hash").notNull().unique(),
  userUid: text("user_uid").references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").references(() => devices.id, { onDelete: "set null" }),
  label: text("label").notNull().default(""),
  hostname: text("hostname").notNull(),
  platform: text("platform").notNull(),
  arch: text("arch").notNull().default("amd64"),
  ipHint: text("ip_hint"),
  publicKey: text("public_key"),
  publicKeyFingerprint: text("public_key_fingerprint"),
  challengeNonce: text("challenge_nonce"),
  challengeExpiresAt: text("challenge_expires_at"),
  verificationMethod: text("verification_method").notNull().default("web_url"),
  status: text("status").notNull().default("pending"),
  issuedAgentTokenEnc: text("issued_agent_token_enc"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  approvedAt: text("approved_at"),
  consumedAt: text("consumed_at"),
}, (table) => [
  index("idx_device_verifications_status_expires").on(table.status, table.expiresAt),
  index("idx_device_verifications_user").on(table.userUid, table.createdAt),
]);

export const deviceSetupKeys = sqliteTable("device_setup_keys", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  label: text("label").notNull(),
  prefix: text("prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  targetPlatform: text("target_platform").notNull().default("linux"),
  maxUses: integer("max_uses").notNull().default(1),
  usesCount: integer("uses_count").notNull().default(0),
  revokedAt: text("revoked_at"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  lastUsedAt: text("last_used_at"),
}, (table) => [
  index("idx_device_setup_keys_user").on(table.userUid, table.createdAt),
]);

export const discoveredAssets = sqliteTable("discovered_assets", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  assetKey: text("asset_key").notNull(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  sourcePath: text("source_path").notNull(),
  sourceLabel: text("source_label").notNull(),
  transport: text("transport"),
  endpointHost: text("endpoint_host"),
  endpointUrl: text("endpoint_url"),
  command: text("command"),
  args: text("args_json", { mode: "json" }).$type<string[]>(),
  envKeyNames: text("env_key_names_json", { mode: "json" }).$type<string[]>(),
  headerNames: text("header_names_json", { mode: "json" }).$type<string[]>(),
  version: text("version"),
  summary: text("summary"),
  status: text("status").notNull().default("pending"),
  linkedServerId: text("linked_server_id"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: text("reviewed_at"),
  lastSeenAt: text("last_seen_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uq_discovered_assets_user_device_key").on(table.userUid, table.deviceId, table.assetKey),
  index("idx_discovered_assets_user_status").on(table.userUid, table.status, table.kind),
  index("idx_discovered_assets_device").on(table.userUid, table.deviceId, table.status),
]);

export const deviceTaskRuns = sqliteTable("device_task_runs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  scheduleId: text("schedule_id").notNull(),
  scheduleName: text("schedule_name").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull(),
  summary: text("summary").notNull(),
  durationMs: integer("duration_ms").notNull().default(0),
  findings: text("findings_json", { mode: "json" }).$type<
    Array<{ label: string; status: "ok" | "warn" | "fail"; detail?: string }>
  >(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at").notNull(),
}, (table) => [
  index("idx_device_task_runs_user_device").on(table.userUid, table.deviceId, table.finishedAt),
]);

export const mcpFirewallRules = sqliteTable("mcp_firewall_rules", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  gatewayId: text("gateway_id"),
  name: text("name").notNull(),
  priority: integer("priority").notNull().default(100),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  stage: text("stage").notNull().default("deterministic"),
  direction: text("direction").notNull().default("both"),
  action: text("action").notNull().default("block"),
  toolPattern: text("tool_pattern").notNull().default("*"),
  argRulesJson: text("arg_rules_json", { mode: "json" }).$type<Record<string, unknown>>().notNull().$defaultFn(() => ({})),
  regexPattern: text("regex_pattern"),
  naturalLanguagePolicy: text("natural_language_policy"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_mcp_firewall_rules_user_uid").on(table.userUid, table.enabled, table.priority),
  index("idx_mcp_firewall_rules_gateway").on(table.gatewayId),
]);

export const mcpFirewallEvents = sqliteTable("mcp_firewall_events", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  gatewayId: text("gateway_id"),
  ruleId: text("rule_id"),
  ruleName: text("rule_name").notNull(),
  toolName: text("tool_name").notNull(),
  direction: text("direction").notNull(),
  decision: text("decision").notNull(),
  matchedCategory: text("matched_category").notNull(),
  redactedCount: integer("redacted_count").notNull().default(0),
  details: text("details").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("idx_mcp_firewall_events_user_created").on(table.userUid, table.createdAt),
  index("idx_mcp_firewall_events_gateway").on(table.gatewayId, table.createdAt),
]);

export const mcpTriggerDeliveries = sqliteTable("mcp_trigger_deliveries", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  triggerId: text("trigger_id").notNull().references(() => appWebhookTriggers.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull(),
  status: text("status").notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  httpStatus: integer("http_status"),
  latencyMs: integer("latency_ms").notNull().default(0),
  payloadPreview: text("payload_preview").notNull().default(""),
  responsePreview: text("response_preview").notNull().default(""),
  errorMessage: text("error_message"),
  nextRetryAt: text("next_retry_at"),
  createdAt: text("created_at").notNull(),
  deliveredAt: text("delivered_at"),
}, (table) => [
  index("idx_mcp_trigger_deliveries_user").on(table.userUid, table.createdAt),
  index("idx_mcp_trigger_deliveries_trigger").on(table.triggerId, table.createdAt),
  uniqueIndex("uidx_mcp_trigger_deliveries_event").on(table.triggerId, table.eventId),
]);

export const workspaceMembers = sqliteTable("workspace_members", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  memberUid: text("member_uid"),
  memberEmail: text("member_email").notNull(),
  role: text("role").notNull().default("viewer"),
  allowedGatewayIdsJson: text("allowed_gateway_ids_json", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => []),
  status: text("status").notNull().default("active"),
  invitedBy: text("invited_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_workspace_members_owner_email").on(table.ownerUid, table.memberEmail),
  index("idx_workspace_members_member_uid").on(table.memberUid, table.status),
]);


