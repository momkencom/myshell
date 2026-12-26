-- Rebuild workspace settings with closed-by-default filesystem policy columns.
-- The exact legacy sentinel was the implicit default. Preserve explicit Allow All grants
-- (stored as ["/"] with mode "all") and all other owner-configured roots.
CREATE TABLE workspace_settings_new (
  user_uid TEXT PRIMARY KEY NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  trust_level INTEGER NOT NULL DEFAULT 3,
  allowed_roots TEXT NOT NULL DEFAULT '[]',
  allowed_roots_mode TEXT NOT NULL DEFAULT 'paths',
  updated_at TEXT NOT NULL
);

INSERT INTO workspace_settings_new (
  user_uid,
  trust_level,
  allowed_roots,
  allowed_roots_mode,
  updated_at
)
SELECT
  user_uid,
  trust_level,
  CASE
    WHEN allowed_roots = '["/app/applet", "/"]' AND allowed_roots_mode = 'all' THEN '[]'
    ELSE allowed_roots
  END,
  CASE
    WHEN allowed_roots = '["/app/applet", "/"]' AND allowed_roots_mode = 'all' THEN 'paths'
    ELSE allowed_roots_mode
  END,
  updated_at
FROM workspace_settings;

DROP TABLE workspace_settings;
ALTER TABLE workspace_settings_new RENAME TO workspace_settings;
