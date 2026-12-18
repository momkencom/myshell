CREATE TABLE IF NOT EXISTS app_installations (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  installed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_uid, app_id)
);

CREATE INDEX IF NOT EXISTS idx_app_installations_user_uid
  ON app_installations(user_uid);

CREATE INDEX IF NOT EXISTS idx_app_installations_user_app
  ON app_installations(user_uid, app_id);
