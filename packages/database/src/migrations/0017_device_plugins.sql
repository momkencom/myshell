CREATE TABLE IF NOT EXISTS device_plugins (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  recipe_id TEXT,
  source_type TEXT NOT NULL,
  source_url TEXT,
  source_ref TEXT,
  package_spec TEXT,
  local_path TEXT,
  transport TEXT NOT NULL,
  install_steps_json TEXT,
  command TEXT,
  args_json TEXT,
  working_subdir TEXT,
  http_host TEXT DEFAULT '127.0.0.1',
  http_port INTEGER,
  health_path TEXT DEFAULT '/health',
  mcp_command TEXT,
  mcp_args_json TEXT,
  mcp_endpoint_path TEXT DEFAULT '/mcp',
  auth_mode TEXT NOT NULL DEFAULT 'none',
  auth_config_json TEXT,
  auth_secrets_json TEXT,
  env_config_json TEXT,
  env_secrets_json TEXT,
  default_risk TEXT NOT NULL DEFAULT 'write',
  expose_via_mcp INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'not-installed',
  last_health_at TEXT,
  last_health_message TEXT,
  last_error TEXT,
  last_logs_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_device_plugins_device_slug
  ON device_plugins(device_id, slug);
CREATE INDEX IF NOT EXISTS idx_device_plugins_user_device
  ON device_plugins(user_uid, device_id);

CREATE TABLE IF NOT EXISTS device_plugin_tools (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL REFERENCES device_plugins(id) ON DELETE CASCADE,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  namespaced_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  input_schema_json TEXT,
  risk TEXT NOT NULL DEFAULT 'write',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_discovered_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_device_plugin_tools_plugin_name
  ON device_plugin_tools(plugin_id, tool_name);
CREATE INDEX IF NOT EXISTS idx_device_plugin_tools_user_enabled
  ON device_plugin_tools(user_uid, enabled);
