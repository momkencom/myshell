-- Gateway-inspired controls: path-scoped Vault secrets + versions + secret requests,
-- approval durations + revocable device grants, 5-level workspace/device trust,
-- and human-confirmed schedules.

ALTER TABLE devices ADD COLUMN trust_level INTEGER;

ALTER TABLE approval_requests ADD COLUMN duration TEXT;
ALTER TABLE approval_requests ADD COLUMN expires_at TEXT;

ALTER TABLE vault_secrets ADD COLUMN path TEXT NOT NULL DEFAULT '/';
ALTER TABLE vault_secrets ADD COLUMN environment_prefix TEXT NOT NULL DEFAULT '/';
ALTER TABLE vault_secrets ADD COLUMN allowed_device_ids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE vault_secrets ADD COLUMN is_one_time INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vault_secrets ADD COLUMN expires_at TEXT;
ALTER TABLE vault_secrets ADD COLUMN consumed_at TEXT;
ALTER TABLE vault_secrets ADD COLUMN created_by_actor TEXT;

CREATE INDEX IF NOT EXISTS idx_vault_secrets_user_path ON vault_secrets(user_uid, path);
CREATE INDEX IF NOT EXISTS idx_vault_secrets_user_env ON vault_secrets(user_uid, environment_prefix);

CREATE TABLE IF NOT EXISTS workspace_settings (
  user_uid TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  trust_level INTEGER NOT NULL DEFAULT 3,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_secret_versions (
  id TEXT PRIMARY KEY,
  secret_id TEXT NOT NULL REFERENCES vault_secrets(id) ON DELETE CASCADE,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  masked_hint TEXT NOT NULL,
  created_by TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vault_secret_versions_secret ON vault_secret_versions(secret_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_vault_secret_versions_user ON vault_secret_versions(user_uid);

CREATE TABLE IF NOT EXISTS vault_secret_requests (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'workspace',
  allowed_device_ids_json TEXT NOT NULL DEFAULT '[]',
  is_one_time INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_by TEXT NOT NULL,
  secret_id TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  fulfilled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_vault_secret_requests_user ON vault_secret_requests(user_uid, status);

CREATE TABLE IF NOT EXISTS approval_grants (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  risk TEXT NOT NULL,
  duration TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_approval_grants_user_device ON approval_grants(user_uid, device_id, status);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  risk TEXT NOT NULL DEFAULT 'read',
  command TEXT,
  path TEXT,
  summary TEXT NOT NULL DEFAULT '',
  secret_refs_json TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL DEFAULT 'interval',
  expression TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'awaiting_confirmation',
  created_by_actor TEXT NOT NULL,
  confirmed_at TEXT,
  confirmed_by_uid TEXT,
  last_run_at TEXT,
  next_run_at TEXT,
  last_outcome TEXT,
  missed_count INTEGER NOT NULL DEFAULT 0,
  last_job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_schedules_user_status ON schedules(user_uid, status);
CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(status, next_run_at);
