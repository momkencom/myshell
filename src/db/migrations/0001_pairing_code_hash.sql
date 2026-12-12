-- One-time transition from plaintext pairing codes to SHA-256 hashes.
-- Run this migration before deploying the application version that uses code_hash.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE pairing_sessions
  ADD COLUMN code_hash text;

UPDATE pairing_sessions
SET code_hash = encode(digest(upper(btrim(code)), 'sha256'), 'hex');

ALTER TABLE pairing_sessions
  ALTER COLUMN code_hash SET NOT NULL;

ALTER TABLE pairing_sessions
  DROP COLUMN code;

ALTER TABLE pairing_sessions
  ADD CONSTRAINT pairing_sessions_code_hash_unique UNIQUE (code_hash);

COMMIT;
