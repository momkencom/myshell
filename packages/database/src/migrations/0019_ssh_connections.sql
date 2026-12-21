CREATE TABLE IF NOT EXISTS ssh_connections (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 22,
  username TEXT NOT NULL,
  auth_type TEXT NOT NULL DEFAULT 'password',
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  secret_auth_tag TEXT NOT NULL,
  secret_masked TEXT NOT NULL,
  passphrase_ciphertext TEXT,
  passphrase_iv TEXT,
  passphrase_auth_tag TEXT,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  platform TEXT NOT NULL DEFAULT 'linux',
  install_service INTEGER NOT NULL DEFAULT 1,
  use_sudo INTEGER NOT NULL DEFAULT 0,
  last_action TEXT,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  last_message TEXT,
  last_output TEXT,
  last_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ssh_connections_user_uid
  ON ssh_connections (user_uid);

CREATE INDEX IF NOT EXISTS idx_ssh_connections_device_id
  ON ssh_connections (device_id);

ALTER TABLE marketplace_app_catalog ADD COLUMN logo_url TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN source_repo TEXT;
