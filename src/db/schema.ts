import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export type DbRisk = "read" | "write" | "destructive" | "privileged";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  uid: text("uid").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const devices = pgTable("devices", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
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
  shellEnabled: boolean("shell_enabled").notNull().default(false),
  allowedPaths: jsonb("allowed_paths").$type<string[]>().notNull(),
  blockedCommands: jsonb("blocked_commands").$type<string[]>().notNull(),
  requireApprovalFor: jsonb("require_approval_for").$type<DbRisk[]>().notNull(),
});

export const pairingSessions = pgTable("pairing_sessions", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull().unique(),
  label: text("label").notNull(),
  targetPlatform: text("target_platform").notNull(),
  defaultMode: text("default_mode").notNull(),
  shellEnabled: boolean("shell_enabled").notNull().default(false),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const auditEvents = pgTable("audit_events", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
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

export const approvalRequests = pgTable("approval_requests", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
  deviceId: text("device_id").notNull(),
  deviceName: text("device_name").notNull(),
  toolName: text("tool_name").notNull(),
  risk: text("risk").notNull(),
  command: text("command"),
  path: text("path"),
  requestedBy: text("requested_by").notNull(),
  status: text("status").notNull(),
  reason: text("reason").notNull(),
});

export const mcpTokens = pgTable("mcp_tokens", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  createdAt: text("created_at").notNull(),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
  status: text("status").notNull(),
});

export const jobs = pgTable("jobs", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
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

export const mcpToolGroups = pgTable("mcp_tool_groups", {
  id: text("id").primaryKey(),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  groupId: text("group_id").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull(),
  risk: text("risk").notNull(),
  toolsCount: integer("tools_count").notNull(),
  requiresApproval: boolean("requires_approval").notNull().default(false),
});

export const deviceCredentials = pgTable("device_credentials", {
  deviceId: text("device_id")
    .primaryKey()
    .references(() => devices.id, { onDelete: "cascade" }),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: text("created_at").notNull(),
});

export const oauthCodes = pgTable("oauth_codes", {
  code: text("code").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userUid: text("user_uid")
    .notNull()
    .references(() => users.uid, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: text("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
});

