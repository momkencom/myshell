CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'free',
  monthly_quota INTEGER NOT NULL DEFAULT 500,
  current_calls INTEGER NOT NULL DEFAULT 0,
  burst_rate_limit INTEGER NOT NULL DEFAULT 30,
  renews_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uidx_subscriptions_user_uid ON subscriptions(user_uid);

CREATE TABLE IF NOT EXISTS marketplace_app_catalog (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  auth_type TEXT NOT NULL DEFAULT 'bearer_token',
  auth_config_json TEXT,
  base_url TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 0,
  icon_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_app_tool_definitions (
  id TEXT PRIMARY KEY NOT NULL,
  app_id TEXT NOT NULL REFERENCES marketplace_app_catalog(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'POST',
  path TEXT NOT NULL,
  parameters_schema_json TEXT,
  risk_level TEXT NOT NULL DEFAULT 'read'
);

CREATE INDEX IF NOT EXISTS idx_marketplace_app_tools_app_id ON marketplace_app_tool_definitions(app_id);
