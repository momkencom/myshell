-- Replace the legacy implicit workspace-wide default with an empty scoped allowlist.
-- Explicit owner-selected Allow All grants use allowed_roots=["/"] and are preserved.
UPDATE workspace_settings
SET allowed_roots = '[]',
    allowed_roots_mode = 'paths'
WHERE allowed_roots = '["/app/applet", "/"]'
  AND allowed_roots_mode = 'all';
