-- Full MCP Tool Suite persistence: telemetry history, alerts, uptime checks,
-- monthly server costs, internal web links, encrypted backup jobs/archives,
-- persistent/interactive sessions, loopback port forwards, and desktop sessions.

CREATE TABLE IF NOT EXISTS device_metrics_history (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  cpu_percent REAL NOT NULL,
  memory_percent REAL NOT NULL,
  disk_percent REAL,
  load_avg_1m REAL,
  uptime_seconds INTEGER,
  collected_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metrics_history_user_device_time
  ON device_metrics_history(user_uid, device_id, collected_at DESC);

CREATE TABLE IF NOT EXISTS monitoring_alerts (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT,
  device_name TEXT,
  source TEXT NOT NULL DEFAULT 'monitoring',
  severity TEXT NOT NULL DEFAULT 'warning',
  title TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  cleared_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_monitoring_alerts_user_status
  ON monitoring_alerts(user_uid, status, created_at DESC);

CREATE TABLE IF NOT EXISTS uptime_checks (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_url TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'http',
  interval_seconds INTEGER NOT NULL DEFAULT 300,
  last_status TEXT NOT NULL DEFAULT 'unknown',
  last_status_code INTEGER,
  last_latency_ms INTEGER,
  last_checked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uptime_checks_user ON uptime_checks(user_uid);

CREATE TABLE IF NOT EXISTS server_costs (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT,
  label TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  monthly_amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  renewal_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_server_costs_user ON server_costs(user_uid);

CREATE TABLE IF NOT EXISTS internal_web_links (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'internal',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_internal_web_links_user ON internal_web_links(user_uid);

CREATE TABLE IF NOT EXISTS backup_jobs (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  name TEXT NOT NULL,
  target_path TEXT NOT NULL,
  schedule_expression TEXT NOT NULL,
  encryption_ref TEXT NOT NULL DEFAULT 'vault:/backups/default-key',
  retention_count INTEGER NOT NULL DEFAULT 7,
  status TEXT NOT NULL DEFAULT 'awaiting_confirmation',
  created_by_actor TEXT NOT NULL,
  confirmed_at TEXT,
  last_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backup_jobs_user ON backup_jobs(user_uid, status);

CREATE TABLE IF NOT EXISTS backup_archives (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  job_id TEXT,
  target_path TEXT NOT NULL,
  archive_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  checksum_sha256 TEXT,
  encrypted INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  created_by_actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backup_archives_user ON backup_archives(user_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS interactive_sessions (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'persistent',
  program TEXT NOT NULL DEFAULT 'shell',
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  output_buffer TEXT NOT NULL DEFAULT '',
  created_by_actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_interactive_sessions_user ON interactive_sessions(user_uid, status);

CREATE TABLE IF NOT EXISTS active_tunnels (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  local_port INTEGER NOT NULL,
  remote_host TEXT NOT NULL DEFAULT '127.0.0.1',
  remote_port INTEGER NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'local',
  status TEXT NOT NULL DEFAULT 'active',
  created_by_actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_active_tunnels_user ON active_tunnels(user_uid, status);

CREATE TABLE IF NOT EXISTS desktop_sessions (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready',
  width INTEGER NOT NULL DEFAULT 1280,
  height INTEGER NOT NULL DEFAULT 720,
  last_screenshot_base64 TEXT,
  last_screenshot_at TEXT,
  last_action TEXT,
  created_by_actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desktop_sessions_user ON desktop_sessions(user_uid, status);
