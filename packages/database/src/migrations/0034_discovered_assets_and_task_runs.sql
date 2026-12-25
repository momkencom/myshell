CREATE TABLE IF NOT EXISTS discovered_assets (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  asset_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  source_path TEXT NOT NULL,
  source_label TEXT NOT NULL,
  transport TEXT,
  endpoint_host TEXT,
  endpoint_url TEXT,
  command TEXT,
  args_json TEXT,
  env_key_names_json TEXT,
  header_names_json TEXT,
  version TEXT,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  linked_server_id TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_discovered_assets_user_device_key
  ON discovered_assets(user_uid, device_id, asset_key);

CREATE INDEX IF NOT EXISTS idx_discovered_assets_user_status
  ON discovered_assets(user_uid, status, kind);

CREATE INDEX IF NOT EXISTS idx_discovered_assets_device
  ON discovered_assets(user_uid, device_id, status);

CREATE TABLE IF NOT EXISTS device_task_runs (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  schedule_id TEXT NOT NULL,
  schedule_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  findings_json TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_task_runs_user_device
  ON device_task_runs(user_uid, device_id, finished_at);
