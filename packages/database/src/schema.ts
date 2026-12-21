import {
  index,
  integer,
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
  description: text("description").notNull().default(""),
  scope: text("scope").notNull(),
  deviceId: text("device_id"),
  serviceId: text("service_id"),
  version: integer("version").notNull().default(1),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  maskedHint: text("masked_hint").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_vault_secrets_user_uid").on(table.userUid),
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

export const appInstallations = sqliteTable("app_installations", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  installedAt: text("installed_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_app_installations_user_uid").on(table.userUid),
  uniqueIndex("uq_app_installations_user_app").on(table.userUid, table.appId),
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
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_marketplace_catalog_owner_uid").on(table.ownerUid),
  index("idx_marketplace_catalog_visibility").on(table.visibility, table.isPublished),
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

export const devicePlugins = sqliteTable("device_plugins", {
  id: text("id").primaryKey(),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  recipeId: text("recipe_id"),
  sourceType: text("source_type").notNull(),
  sourceUrl: text("source_url"),
  sourceRef: text("source_ref"),
  packageSpec: text("package_spec"),
  localPath: text("local_path"),
  transport: text("transport").notNull(),
  installStepsJson: text("install_steps_json"),
  command: text("command"),
  argsJson: text("args_json"),
  workingSubdir: text("working_subdir"),
  httpHost: text("http_host").default("127.0.0.1"),
  httpPort: integer("http_port"),
  healthPath: text("health_path").default("/health"),
  mcpCommand: text("mcp_command"),
  mcpArgsJson: text("mcp_args_json"),
  mcpEndpointPath: text("mcp_endpoint_path").default("/mcp"),
  authMode: text("auth_mode").notNull().default("none"),
  authConfigJson: text("auth_config_json"),
  authSecretsJson: text("auth_secrets_json"),
  envConfigJson: text("env_config_json"),
  envSecretsJson: text("env_secrets_json"),
  defaultRisk: text("default_risk").notNull().default("write"),
  exposeViaMcp: integer("expose_via_mcp", { mode: "boolean" }).notNull().default(true),
  status: text("status").notNull().default("not-installed"),
  lastHealthAt: text("last_health_at"),
  lastHealthMessage: text("last_health_message"),
  lastError: text("last_error"),
  lastLogsJson: text("last_logs_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_device_plugins_device_slug").on(table.deviceId, table.slug),
  index("idx_device_plugins_user_device").on(table.userUid, table.deviceId),
]);

export const devicePluginTools = sqliteTable("device_plugin_tools", {
  id: text("id").primaryKey(),
  pluginId: text("plugin_id").notNull().references(() => devicePlugins.id, { onDelete: "cascade" }),
  userUid: text("user_uid").notNull().references(() => users.uid, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  toolName: text("tool_name").notNull(),
  namespacedName: text("namespaced_name").notNull(),
  description: text("description").notNull().default(""),
  inputSchemaJson: text("input_schema_json"),
  risk: text("risk").notNull().default("write"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  lastDiscoveredAt: text("last_discovered_at").notNull(),
}, (table) => [
  uniqueIndex("uidx_device_plugin_tools_plugin_name").on(table.pluginId, table.toolName),
  index("idx_device_plugin_tools_user_enabled").on(table.userUid, table.enabled),
]);

export const devicePluginRecipes = sqliteTable("device_plugin_recipes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default("mcp"),
  descriptionEn: text("description_en").notNull(),
  descriptionAr: text("description_ar").notNull(),
  repoUrl: text("repo_url"),
  defaultBranch: text("default_branch"),
  sourceType: text("source_type").notNull().default("recipe"),
  transport: text("transport").notNull().default("stdio-mcp"),
  prerequisitesJson: text("prerequisites_json").notNull().default("[]"),
  installStepsJson: text("install_steps_json").notNull().default("[]"),
  command: text("command"),
  argsJson: text("args_json").notNull().default("[]"),
  workingSubdir: text("working_subdir"),
  httpHost: text("http_host").notNull().default("127.0.0.1"),
  httpPort: integer("http_port"),
  healthPath: text("health_path").notNull().default("/health"),
  mcpCommand: text("mcp_command"),
  mcpArgsJson: text("mcp_args_json").notNull().default("[]"),
  mcpEndpointPath: text("mcp_endpoint_path").notNull().default("/mcp"),
  defaultRisk: text("default_risk").notNull().default("write"),
  defaultAuthMode: text("default_auth_mode").notNull().default("none"),
  suggestedEnvKeysJson: text("suggested_env_keys_json").notNull().default("[]"),
  docsUrl: text("docs_url"),
  warningEn: text("warning_en"),
  warningAr: text("warning_ar"),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_device_plugin_recipes_enabled").on(table.enabled, table.category),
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

