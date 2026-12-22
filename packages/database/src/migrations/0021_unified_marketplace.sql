-- Drop legacy Plugin Recipes and Device Plugins tables (no data migration per product decision)
DROP TABLE IF EXISTS device_plugin_tools;
DROP TABLE IF EXISTS device_plugins;
DROP TABLE IF EXISTS device_plugin_recipes;

-- Evolve marketplace_app_catalog for unified Marketplace items (agents, mcp-server, skill, extension)
ALTER TABLE marketplace_app_catalog ADD COLUMN item_type TEXT NOT NULL DEFAULT 'mcp-server';
ALTER TABLE marketplace_app_catalog ADD COLUMN install_mode TEXT NOT NULL DEFAULT 'remote-mcp';
ALTER TABLE marketplace_app_catalog ADD COLUMN local_config_json TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN instructions_markdown TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN prompts_json TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN resources_json TEXT;

CREATE INDEX IF NOT EXISTS idx_marketplace_catalog_item_type
  ON marketplace_app_catalog (item_type, install_mode, is_published);

-- Recreate app_installations as strictly device-scoped (user_uid + app_id + device_id)
DROP TABLE IF EXISTS app_installations;
CREATE TABLE app_installations (
  id TEXT PRIMARY KEY NOT NULL,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  install_mode TEXT NOT NULL DEFAULT 'remote-mcp',
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'installed',
  expose_via_mcp INTEGER NOT NULL DEFAULT 1,
  default_risk TEXT NOT NULL DEFAULT 'write',
  endpoint_url TEXT,
  local_config_json TEXT,
  auth_mode TEXT NOT NULL DEFAULT 'none',
  auth_config_json TEXT,
  auth_secrets_json TEXT,
  env_config_json TEXT,
  env_secrets_json TEXT,
  prompt_overrides_json TEXT,
  discovered_tools_json TEXT,
  last_health_at TEXT,
  last_health_message TEXT,
  last_error TEXT,
  last_logs_json TEXT,
  installed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_installations_user_uid
  ON app_installations (user_uid);
CREATE INDEX IF NOT EXISTS idx_app_installations_user_device
  ON app_installations (user_uid, device_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_installations_user_app_device
  ON app_installations (user_uid, app_id, device_id);
