CREATE TABLE IF NOT EXISTS mcp_oauth_configs (
  server_id TEXT PRIMARY KEY REFERENCES mcp_servers(id) ON DELETE CASCADE,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  grant_type TEXT NOT NULL CHECK (grant_type IN ('client_credentials', 'authorization_code')),
  authorization_endpoint TEXT,
  token_endpoint TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret_ciphertext TEXT,
  client_secret_iv TEXT,
  client_secret_auth_tag TEXT,
  scopes TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT,
  access_token_ciphertext TEXT,
  access_token_iv TEXT,
  access_token_auth_tag TEXT,
  refresh_token_ciphertext TEXT,
  refresh_token_iv TEXT,
  refresh_token_auth_tag TEXT,
  expires_at TEXT,
  state_hash TEXT,
  code_verifier_ciphertext TEXT,
  code_verifier_iv TEXT,
  code_verifier_auth_tag TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_configs_user
  ON mcp_oauth_configs(user_uid, server_id);
