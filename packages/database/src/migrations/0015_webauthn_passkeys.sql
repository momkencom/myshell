CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id text PRIMARY KEY NOT NULL,
  user_uid text NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  label text NOT NULL,
  public_key_spki text NOT NULL,
  algorithm integer NOT NULL,
  counter integer NOT NULL DEFAULT 0,
  transports_json text,
  created_at text NOT NULL,
  last_used_at text
);

CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user_uid
  ON webauthn_credentials(user_uid);
