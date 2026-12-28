ALTER TABLE `mcp_gateways` ADD COLUMN `routing_mode` text NOT NULL DEFAULT 'full';
--> statement-breakpoint
ALTER TABLE `mcp_gateways` ADD COLUMN `ai_firewall_enabled` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `mcp_gateways` ADD COLUMN `injection_mode` text NOT NULL DEFAULT 'sanitize';
--> statement-breakpoint
ALTER TABLE `mcp_gateways` ADD COLUMN `tool_router_config_json` text NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE `app_webhook_triggers` ADD COLUMN `target_type` text NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE `app_webhook_triggers` ADD COLUMN `target_url` text;
--> statement-breakpoint
ALTER TABLE `app_webhook_triggers` ADD COLUMN `target_device_id` text;
--> statement-breakpoint
ALTER TABLE `app_webhook_triggers` ADD COLUMN `event_filter_json` text NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE `app_webhook_triggers` ADD COLUMN `retry_max` integer NOT NULL DEFAULT 3;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_firewall_rules` (
  `id` text PRIMARY KEY NOT NULL,
  `user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
  `gateway_id` text,
  `name` text NOT NULL,
  `priority` integer NOT NULL DEFAULT 100,
  `enabled` integer NOT NULL DEFAULT 1,
  `stage` text NOT NULL DEFAULT 'deterministic',
  `direction` text NOT NULL DEFAULT 'both',
  `action` text NOT NULL DEFAULT 'block',
  `tool_pattern` text NOT NULL DEFAULT '*',
  `arg_rules_json` text NOT NULL DEFAULT '{}',
  `regex_pattern` text,
  `natural_language_policy` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_firewall_rules_user_uid` ON `mcp_firewall_rules` (`user_uid`, `enabled`, `priority`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_firewall_rules_gateway` ON `mcp_firewall_rules` (`gateway_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_firewall_events` (
  `id` text PRIMARY KEY NOT NULL,
  `user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
  `gateway_id` text,
  `rule_id` text,
  `rule_name` text NOT NULL,
  `tool_name` text NOT NULL,
  `direction` text NOT NULL,
  `decision` text NOT NULL,
  `matched_category` text NOT NULL,
  `redacted_count` integer NOT NULL DEFAULT 0,
  `details` text NOT NULL DEFAULT '',
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_firewall_events_user_created` ON `mcp_firewall_events` (`user_uid`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_firewall_events_gateway` ON `mcp_firewall_events` (`gateway_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_trigger_deliveries` (
  `id` text PRIMARY KEY NOT NULL,
  `user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
  `trigger_id` text NOT NULL REFERENCES `app_webhook_triggers`(`id`) ON DELETE CASCADE,
  `event_id` text NOT NULL,
  `event_type` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending',
  `attempt_count` integer NOT NULL DEFAULT 0,
  `http_status` integer,
  `latency_ms` integer NOT NULL DEFAULT 0,
  `payload_preview` text NOT NULL DEFAULT '',
  `response_preview` text NOT NULL DEFAULT '',
  `error_message` text,
  `next_retry_at` text,
  `created_at` text NOT NULL,
  `delivered_at` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_trigger_deliveries_user` ON `mcp_trigger_deliveries` (`user_uid`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_trigger_deliveries_trigger` ON `mcp_trigger_deliveries` (`trigger_id`, `created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uidx_mcp_trigger_deliveries_event` ON `mcp_trigger_deliveries` (`trigger_id`, `event_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `workspace_members` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
  `member_uid` text,
  `member_email` text NOT NULL,
  `role` text NOT NULL DEFAULT 'viewer',
  `allowed_gateway_ids_json` text NOT NULL DEFAULT '[]',
  `status` text NOT NULL DEFAULT 'active',
  `invited_by` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uidx_workspace_members_owner_email` ON `workspace_members` (`owner_uid`, `member_email`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_workspace_members_member_uid` ON `workspace_members` (`member_uid`, `status`);
