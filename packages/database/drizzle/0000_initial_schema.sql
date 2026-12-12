CREATE TYPE "public"."membership_role" AS ENUM('owner', 'admin', 'member');
CREATE TYPE "public"."device_platform" AS ENUM('linux', 'windows', 'darwin');
CREATE TYPE "public"."device_status" AS ENUM('pending', 'online', 'offline', 'revoked');
CREATE TYPE "public"."policy_mode" AS ENUM('read-only', 'restricted', 'full');
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled', 'expired');
--> statement-breakpoint
CREATE TABLE "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(320) NOT NULL,
  "display_name" varchar(160),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(160) NOT NULL,
  "slug" varchar(80) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memberships" (
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" "membership_role" DEFAULT 'member' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "memberships_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "name" varchar(160) NOT NULL,
  "platform" "device_platform" NOT NULL,
  "status" "device_status" DEFAULT 'pending' NOT NULL,
  "credential_version" integer DEFAULT 1 NOT NULL,
  "last_seen_at" timestamptz,
  "enrolled_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pairing_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "code_hash" varchar(128) NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "failed_attempts" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL,
  "token_hash" varchar(128) NOT NULL,
  "expires_at" timestamptz,
  "last_used_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_policies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "device_id" uuid NOT NULL,
  "mode" "policy_mode" DEFAULT 'read-only' NOT NULL,
  "shell_enabled" boolean DEFAULT false NOT NULL,
  "allowed_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "blocked_commands" jsonb DEFAULT '["rm","rmdir","shutdown","reboot"]'::jsonb NOT NULL,
  "require_approval_for" jsonb DEFAULT '["write","destructive","privileged"]'::jsonb NOT NULL,
  "updated_by_user_id" uuid,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_clients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "client_id" varchar(200) NOT NULL,
  "client_name" varchar(160) NOT NULL,
  "redirect_uris" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "last_used_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "device_id" uuid NOT NULL,
  "requested_by_user_id" uuid NOT NULL,
  "action" varchar(120) NOT NULL,
  "status" "job_status" DEFAULT 'queued' NOT NULL,
  "request" jsonb NOT NULL,
  "result_summary" jsonb,
  "idempotency_key" varchar(160),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "started_at" timestamptz,
  "finished_at" timestamptz
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL,
  "actor_user_id" uuid,
  "device_id" uuid,
  "event_type" varchar(120) NOT NULL,
  "decision" varchar(40) NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "devices" ADD CONSTRAINT "devices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pairing_sessions" ADD CONSTRAINT "pairing_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pairing_sessions" ADD CONSTRAINT "pairing_sessions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "device_policies" ADD CONSTRAINT "device_policies_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "device_policies" ADD CONSTRAINT "device_policies_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mcp_clients" ADD CONSTRAINT "mcp_clients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");
CREATE UNIQUE INDEX "organizations_slug_unique" ON "organizations" USING btree ("slug");
CREATE INDEX "memberships_user_idx" ON "memberships" USING btree ("user_id");
CREATE INDEX "devices_org_status_idx" ON "devices" USING btree ("organization_id","status");
CREATE INDEX "devices_last_seen_idx" ON "devices" USING btree ("last_seen_at");
CREATE UNIQUE INDEX "pairing_sessions_code_hash_unique" ON "pairing_sessions" USING btree ("code_hash");
CREATE INDEX "pairing_sessions_org_expiry_idx" ON "pairing_sessions" USING btree ("organization_id","expires_at");
CREATE UNIQUE INDEX "device_credentials_device_unique" ON "device_credentials" USING btree ("device_id");
CREATE UNIQUE INDEX "device_credentials_token_hash_unique" ON "device_credentials" USING btree ("token_hash");
CREATE UNIQUE INDEX "device_policies_device_unique" ON "device_policies" USING btree ("device_id");
CREATE UNIQUE INDEX "mcp_clients_client_id_unique" ON "mcp_clients" USING btree ("client_id");
CREATE INDEX "mcp_clients_user_idx" ON "mcp_clients" USING btree ("user_id");
CREATE INDEX "jobs_org_status_created_idx" ON "jobs" USING btree ("organization_id","status","created_at");
CREATE INDEX "jobs_device_created_idx" ON "jobs" USING btree ("device_id","created_at");
CREATE UNIQUE INDEX "jobs_org_idempotency_unique" ON "jobs" USING btree ("organization_id","idempotency_key");
CREATE INDEX "audit_events_org_created_idx" ON "audit_events" USING btree ("organization_id","created_at");
CREATE INDEX "audit_events_device_created_idx" ON "audit_events" USING btree ("device_id","created_at");
