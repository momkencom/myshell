-- Token governance (expiry + per-token rate limit), alert rules, and OS update scans

ALTER TABLE mcp_tokens ADD COLUMN expires_at TEXT;
ALTER TABLE mcp_tokens ADD COLUMN rate_limit_per_min INTEGER NOT NULL DEFAULT 60;

CREATE TABLE IF NOT EXISTS alert_rules (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  device_id TEXT,
  metric TEXT NOT NULL,
  threshold REAL NOT NULL DEFAULT 85,
  severity TEXT NOT NULL DEFAULT 'warning',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_triggered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_rules_user ON alert_rules(user_uid, enabled);

CREATE TABLE IF NOT EXISTS device_update_scans (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  manager TEXT NOT NULL DEFAULT 'unknown',
  pending_count INTEGER NOT NULL DEFAULT 0,
  security_count INTEGER NOT NULL DEFAULT 0,
  packages_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ok',
  scanned_at TEXT NOT NULL,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_update_scans_user_device ON device_update_scans(user_uid, device_id, scanned_at);
