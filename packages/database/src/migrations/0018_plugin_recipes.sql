CREATE TABLE IF NOT EXISTS device_plugin_recipes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'mcp',
  description_en TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  repo_url TEXT,
  default_branch TEXT,
  source_type TEXT NOT NULL DEFAULT 'recipe',
  transport TEXT NOT NULL DEFAULT 'stdio-mcp',
  prerequisites_json TEXT NOT NULL DEFAULT '[]',
  install_steps_json TEXT NOT NULL DEFAULT '[]',
  command TEXT,
  args_json TEXT NOT NULL DEFAULT '[]',
  working_subdir TEXT,
  http_host TEXT NOT NULL DEFAULT '127.0.0.1',
  http_port INTEGER,
  health_path TEXT NOT NULL DEFAULT '/health',
  mcp_command TEXT,
  mcp_args_json TEXT NOT NULL DEFAULT '[]',
  mcp_endpoint_path TEXT NOT NULL DEFAULT '/mcp',
  default_risk TEXT NOT NULL DEFAULT 'write',
  default_auth_mode TEXT NOT NULL DEFAULT 'none',
  suggested_env_keys_json TEXT NOT NULL DEFAULT '[]',
  docs_url TEXT,
  warning_en TEXT,
  warning_ar TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_plugin_recipes_enabled
  ON device_plugin_recipes (enabled, category);
