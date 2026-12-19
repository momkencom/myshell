CREATE TABLE IF NOT EXISTS `mcp_gateways` (
	`id` text PRIMARY KEY NOT NULL,
	`user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`auth_mode` text DEFAULT 'oauth-or-bearer' NOT NULL,
	`default_decision` text DEFAULT 'allow' NOT NULL,
	`max_risk` text DEFAULT 'write' NOT NULL,
	`require_approval_for_json` text DEFAULT '["destructive","privileged"]' NOT NULL,
	`rate_limit_per_min` integer DEFAULT 120 NOT NULL,
	`allowed_token_ids_json` text DEFAULT '[]' NOT NULL,
	`include_built_in_groups_json` text DEFAULT '[]' NOT NULL,
	`include_app_ids_json` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uidx_mcp_gateways_user_slug` ON `mcp_gateways` (`user_uid`, `slug`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateways_user_uid` ON `mcp_gateways` (`user_uid`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_gateway_servers` (
	`id` text PRIMARY KEY NOT NULL,
	`gateway_id` text NOT NULL REFERENCES `mcp_gateways`(`id`) ON DELETE CASCADE,
	`user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
	`service_id` text NOT NULL REFERENCES `service_connections`(`id`) ON DELETE CASCADE,
	`tool_prefix` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`discovered_tools_json` text DEFAULT '[]' NOT NULL,
	`allowed_tools_json` text DEFAULT '[]' NOT NULL,
	`blocked_tools_json` text DEFAULT '[]' NOT NULL,
	`require_approval_tools_json` text DEFAULT '[]' NOT NULL,
	`max_risk` text DEFAULT 'write' NOT NULL,
	`last_synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uidx_mcp_gateway_servers_gw_svc` ON `mcp_gateway_servers` (`gateway_id`, `service_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateway_servers_gateway` ON `mcp_gateway_servers` (`gateway_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateway_servers_user` ON `mcp_gateway_servers` (`user_uid`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_gateway_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_uid` text NOT NULL REFERENCES `users`(`uid`) ON DELETE CASCADE,
	`gateway_id` text NOT NULL,
	`gateway_slug` text NOT NULL,
	`gateway_name` text NOT NULL,
	`token_id` text,
	`token_name` text NOT NULL,
	`token_prefix` text,
	`client_agent` text DEFAULT 'mcp-client' NOT NULL,
	`rpc_method` text NOT NULL,
	`upstream_type` text NOT NULL,
	`upstream_id` text,
	`upstream_name` text NOT NULL,
	`tool_name` text NOT NULL,
	`original_tool_name` text NOT NULL,
	`risk` text DEFAULT 'read' NOT NULL,
	`decision` text NOT NULL,
	`policy_reason` text NOT NULL,
	`status` text NOT NULL,
	`http_status` integer DEFAULT 200 NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`redacted_count` integer DEFAULT 0 NOT NULL,
	`args_preview` text DEFAULT '' NOT NULL,
	`result_preview` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateway_logs_user_uid` ON `mcp_gateway_logs` (`user_uid`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateway_logs_gateway` ON `mcp_gateway_logs` (`gateway_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_mcp_gateway_logs_created_at` ON `mcp_gateway_logs` (`created_at`);
