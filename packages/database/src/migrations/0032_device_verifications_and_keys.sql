ALTER TABLE devices ADD COLUMN public_key TEXT;
ALTER TABLE devices ADD COLUMN public_key_fingerprint TEXT;
ALTER TABLE devices ADD COLUMN verification_method TEXT;

CREATE TABLE IF NOT EXISTS device_verifications (
  id TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  device_code_hash TEXT NOT NULL UNIQUE,
  user_uid TEXT REFERENCES users(uid) ON DELETE CASCADE,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  label TEXT NOT NULL DEFAULT '',
  hostname TEXT NOT NULL,
  platform TEXT NOT NULL,
  arch TEXT NOT NULL DEFAULT 'amd64',
  ip_hint TEXT,
  public_key TEXT,
  public_key_fingerprint TEXT,
  challenge_nonce TEXT,
  challenge_expires_at TEXT,
  verification_method TEXT NOT NULL DEFAULT 'web_url',
  status TEXT NOT NULL DEFAULT 'pending',
  issued_agent_token_enc TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_verifications_status_expires
  ON device_verifications(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_device_verifications_user
  ON device_verifications(user_uid, created_at);

CREATE TABLE IF NOT EXISTS device_setup_keys (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  label TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  target_platform TEXT NOT NULL DEFAULT 'linux',
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_setup_keys_user
  ON device_setup_keys(user_uid, created_at);
