CREATE TABLE IF NOT EXISTS app_accounts (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  auth_method TEXT NOT NULL DEFAULT 'oauth2',
  external_account_id TEXT,
  account_label TEXT NOT NULL,
  avatar_url TEXT,
  endpoint_url TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  access_token_ciphertext TEXT,
  access_token_iv TEXT,
  access_token_auth_tag TEXT,
  refresh_token_ciphertext TEXT,
  refresh_token_iv TEXT,
  refresh_token_auth_tag TEXT,
  token_masked TEXT,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  last_checked_at TEXT,
  last_status_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_accounts_user_uid ON app_accounts(user_uid);
CREATE INDEX IF NOT EXISTS idx_app_accounts_user_app ON app_accounts(user_uid, app_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_accounts_oauth_identity
  ON app_accounts(user_uid, app_id, external_account_id)
  WHERE external_account_id IS NOT NULL;
