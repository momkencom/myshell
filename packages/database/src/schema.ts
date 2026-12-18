import {
  index,
  integer,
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
