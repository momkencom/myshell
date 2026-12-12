import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const membershipRole = pgEnum("membership_role", ["owner", "admin", "member"]);
export const platform = pgEnum("device_platform", ["linux", "windows", "darwin"]);
export const deviceStatus = pgEnum("device_status", ["pending", "online", "offline", "revoked"]);
export const policyMode = pgEnum("policy_mode", ["read-only", "restricted", "full"]);
export const jobStatus = pgEnum("job_status", ["queued", "running", "succeeded", "failed", "cancelled", "expired"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  displayName: varchar("display_name", { length: 160 }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("users_email_unique").on(table.email)]);

export const organizations = pgTable("organizations", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  slug: varchar("slug", { length: 80 }).notNull(),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("organizations_slug_unique").on(table.slug)]);

export const memberships = pgTable("memberships", {
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: membershipRole("role").notNull().default("member"),
  createdAt: createdAt(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.userId] }),
  index("memberships_user_idx").on(table.userId),
]);

export const devices = pgTable("devices", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  platform: platform("platform").notNull(),
  status: deviceStatus("status").notNull().default("pending"),
  credentialVersion: integer("credential_version").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  enrolledAt: timestamp("enrolled_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  index("devices_org_status_idx").on(table.organizationId, table.status),
  index("devices_last_seen_idx").on(table.lastSeenAt),
]);

export const pairingSessions = pgTable("pairing_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  codeHash: varchar("code_hash", { length: 128 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("pairing_sessions_code_hash_unique").on(table.codeHash),
  index("pairing_sessions_org_expiry_idx").on(table.organizationId, table.expiresAt),
]);

export const deviceCredentials = pgTable("device_credentials", {
  id: uuid("id").defaultRandom().primaryKey(),
  deviceId: uuid("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 128 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("device_credentials_device_unique").on(table.deviceId),
  uniqueIndex("device_credentials_token_hash_unique").on(table.tokenHash),
]);

export const devicePolicies = pgTable("device_policies", {
  id: uuid("id").defaultRandom().primaryKey(),
  deviceId: uuid("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  mode: policyMode("mode").notNull().default("read-only"),
  shellEnabled: boolean("shell_enabled").notNull().default(false),
  allowedPaths: jsonb("allowed_paths").$type<string[]>().notNull().default([]),
  blockedCommands: jsonb("blocked_commands").$type<string[]>().notNull().default(["rm", "rmdir", "shutdown", "reboot"]),
  requireApprovalFor: jsonb("require_approval_for").$type<string[]>().notNull().default(["write", "destructive", "privileged"]),
  updatedByUserId: uuid("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("device_policies_device_unique").on(table.deviceId)]);

export const mcpClients = pgTable("mcp_clients", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: varchar("client_id", { length: 200 }).notNull(),
  clientName: varchar("client_name", { length: 160 }).notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex("mcp_clients_client_id_unique").on(table.clientId),
  index("mcp_clients_user_idx").on(table.userId),
]);

export const jobs = pgTable("jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").notNull().references(() => devices.id, { onDelete: "cascade" }),
  requestedByUserId: uuid("requested_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  action: varchar("action", { length: 120 }).notNull(),
  status: jobStatus("status").notNull().default("queued"),
  request: jsonb("request").$type<Record<string, unknown>>().notNull(),
  resultSummary: jsonb("result_summary").$type<Record<string, unknown>>(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }),
  createdAt: createdAt(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  index("jobs_org_status_created_idx").on(table.organizationId, table.status, table.createdAt),
  index("jobs_device_created_idx").on(table.deviceId, table.createdAt),
  uniqueIndex("jobs_org_idempotency_unique").on(table.organizationId, table.idempotencyKey),
]);

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
  eventType: varchar("event_type", { length: 120 }).notNull(),
  decision: varchar("decision", { length: 40 }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (table) => [
  index("audit_events_org_created_idx").on(table.organizationId, table.createdAt),
  index("audit_events_device_created_idx").on(table.deviceId, table.createdAt),
]);
