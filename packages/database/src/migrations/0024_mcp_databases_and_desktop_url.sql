-- Registry for Vault-referenced read-only databases (never stores plaintext credentials)
-- and optional browser URL target on remote desktop sessions.

CREATE TABLE IF NOT EXISTS read_only_databases (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  engine TEXT NOT NULL,
  vault_secret_id TEXT NOT NULL,
  vault_secret_path TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_read_only_databases_user ON read_only_databases(user_uid);

ALTER TABLE desktop_sessions ADD COLUMN url TEXT;
