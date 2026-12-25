-- Persist workspace-wide filesystem allow-lists introduced after gateway controls.
ALTER TABLE workspace_settings
  ADD COLUMN allowed_roots TEXT NOT NULL DEFAULT '["/app/applet", "/"]';

ALTER TABLE workspace_settings
  ADD COLUMN allowed_roots_mode TEXT NOT NULL DEFAULT 'all';
