CREATE TABLE IF NOT EXISTS admin_audit_events (
  id TEXT PRIMARY KEY,
  actor_uid TEXT NOT NULL,
  target_uid TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action = 'user.role_changed'),
  previous_role TEXT NOT NULL CHECK (previous_role IN ('admin', 'member')),
  new_role TEXT NOT NULL CHECK (new_role IN ('admin', 'member')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_created_at
  ON admin_audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_target_uid
  ON admin_audit_events(target_uid);
