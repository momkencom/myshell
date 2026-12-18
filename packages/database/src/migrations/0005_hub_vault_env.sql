CREATE TABLE IF NOT EXISTS vault_secrets (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL,
  device_id TEXT,
  service_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  masked_hint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vault_secrets_user_uid ON vault_secrets(user_uid);

CREATE TABLE IF NOT EXISTS env_variables (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  ciphertext TEXT,
  iv TEXT,
  auth_tag TEXT,
  is_secret INTEGER NOT NULL DEFAULT 0,
  vault_secret_id TEXT,
  scope TEXT NOT NULL,
  target_id TEXT,
  sync_direction TEXT NOT NULL DEFAULT 'two-way',
  sync_status TEXT NOT NULL DEFAULT 'pending-push',
  last_synced_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_env_variables_user_uid ON env_variables(user_uid);
CREATE INDEX IF NOT EXISTS idx_env_variables_key ON env_variables(user_uid, key);

CREATE TABLE IF NOT EXISTS service_connections (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  device_id TEXT,
  transport TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  host TEXT,
  port INTEGER,
  auth_type TEXT NOT NULL DEFAULT 'bearer',
  auth_header_name TEXT,
  vault_secret_id TEXT,
  token_ciphertext TEXT,
  token_iv TEXT,
  token_auth_tag TEXT,
  token_masked TEXT,
  ai_enabled INTEGER NOT NULL DEFAULT 1,
  allowed_tools TEXT NOT NULL DEFAULT '[]',
  description TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  last_checked_at TEXT,
  last_status_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_service_connections_user_uid ON service_connections(user_uid);
