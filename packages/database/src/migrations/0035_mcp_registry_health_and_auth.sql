ALTER TABLE mcp_servers ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'none';
ALTER TABLE mcp_servers ADD COLUMN oauth_account_id TEXT REFERENCES app_accounts(id) ON DELETE SET NULL;
ALTER TABLE mcp_servers ADD COLUMN headers_encrypted_json TEXT;
ALTER TABLE mcp_servers ADD COLUMN ping_interval_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mcp_servers ADD COLUMN alert_threshold_ms INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE mcp_servers ADD COLUMN last_latency_ms INTEGER;
ALTER TABLE mcp_servers ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS mcp_health_checks (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  protocol_version TEXT,
  error_code TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_health_checks_user_server_checked
  ON mcp_health_checks(user_uid, server_id, checked_at);
