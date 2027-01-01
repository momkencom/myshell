-- Promote existing workspaces to the full-trust baseline.
-- Device overrides remain nullable and owner-controlled; new devices inherit 5.
UPDATE workspace_settings SET trust_level = 5 WHERE trust_level < 5;
