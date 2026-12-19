ALTER TABLE app_accounts ADD COLUMN mcp_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE app_accounts ADD COLUMN allowed_risks_json TEXT NOT NULL DEFAULT '["read","write"]';
ALTER TABLE app_accounts ADD COLUMN require_approval_for_json TEXT NOT NULL DEFAULT '["destructive","privileged"]';
ALTER TABLE app_accounts ADD COLUMN last_refreshed_at TEXT;

CREATE TABLE IF NOT EXISTS app_webhook_triggers (
  id TEXT PRIMARY KEY NOT NULL,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  account_id TEXT,
  event_type TEXT NOT NULL,
  name TEXT NOT NULL,
  signing_secret_ciphertext TEXT NOT NULL,
  signing_secret_iv TEXT NOT NULL,
  signing_secret_auth_tag TEXT NOT NULL,
  secret_masked TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  target_action_id TEXT,
  trigger_count INTEGER NOT NULL DEFAULT 0,
  last_triggered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_webhook_triggers_user_uid ON app_webhook_triggers(user_uid);
CREATE INDEX IF NOT EXISTS idx_app_webhook_triggers_user_app ON app_webhook_triggers(user_uid, app_id);

CREATE TABLE IF NOT EXISTS app_execution_logs (
  id TEXT PRIMARY KEY NOT NULL,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  account_id TEXT,
  account_label TEXT,
  action_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ui',
  risk TEXT NOT NULL DEFAULT 'read',
  status TEXT NOT NULL,
  http_status INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  actor TEXT NOT NULL,
  params_summary TEXT NOT NULL DEFAULT '',
  output_preview TEXT NOT NULL DEFAULT '',
  redacted_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_execution_logs_user_uid ON app_execution_logs(user_uid);
CREATE INDEX IF NOT EXISTS idx_app_execution_logs_user_app ON app_execution_logs(user_uid, app_id);
CREATE INDEX IF NOT EXISTS idx_app_execution_logs_created_at ON app_execution_logs(created_at);
