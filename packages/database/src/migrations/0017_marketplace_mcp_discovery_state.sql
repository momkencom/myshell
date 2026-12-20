ALTER TABLE marketplace_app_catalog
  ADD COLUMN mcp_discovery_status TEXT NOT NULL DEFAULT 'pending';

ALTER TABLE marketplace_app_catalog
  ADD COLUMN mcp_discovered_at TEXT;

ALTER TABLE marketplace_app_catalog
  ADD COLUMN mcp_discovery_error TEXT;
