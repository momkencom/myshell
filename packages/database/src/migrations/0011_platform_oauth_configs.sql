CREATE TABLE IF NOT EXISTS `platform_oauth_configs` (
	`app_id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`client_secret_ciphertext` text NOT NULL,
	`client_secret_iv` text NOT NULL,
	`client_secret_auth_tag` text NOT NULL,
	`client_secret_masked` text NOT NULL,
	`scopes_override` text,
	`enabled` integer DEFAULT 1 NOT NULL,
	`updated_by_uid` text,
	`updated_at` text NOT NULL
);
