ALTER TABLE service_connections ADD COLUMN app_id TEXT;

CREATE INDEX IF NOT EXISTS idx_service_connections_user_app
  ON service_connections(user_uid, app_id);
