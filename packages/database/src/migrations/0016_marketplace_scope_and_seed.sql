CREATE TABLE IF NOT EXISTS _myshell_seed_state (
  seed_key TEXT PRIMARY KEY NOT NULL,
  seeded_at TEXT NOT NULL
);

CREATE TABLE marketplace_app_catalog_new (
  id TEXT PRIMARY KEY NOT NULL,
  owner_uid TEXT REFERENCES users(uid) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'global',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  publisher TEXT NOT NULL DEFAULT 'MyShell',
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  docs_url TEXT,
  protocols_json TEXT NOT NULL DEFAULT '["rest","mcp"]',
  auth_methods_json TEXT NOT NULL DEFAULT '["bearer-token"]',
  capabilities_json TEXT NOT NULL DEFAULT '["http.request"]',
  featured INTEGER NOT NULL DEFAULT 0,
  recommended_transport TEXT NOT NULL DEFAULT 'direct-http',
  auth_type TEXT NOT NULL DEFAULT 'bearer_token',
  auth_header_name TEXT,
  auth_config_json TEXT,
  base_url TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 0,
  icon_url TEXT,
  planned_triggers_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO marketplace_app_catalog_new (
  id, owner_uid, visibility, slug, name, publisher, category, description,
  docs_url, protocols_json, auth_methods_json, capabilities_json, featured,
  recommended_transport, auth_type, auth_header_name, auth_config_json,
  base_url, is_published, icon_url, planned_triggers_json, created_at, updated_at
)
SELECT
  id,
  NULL,
  'global',
  slug,
  name,
  'Marketplace Admin',
  category,
  description,
  NULL,
  '["rest","mcp"]',
  CASE auth_type
    WHEN 'oauth2' THEN '["oauth2"]'
    WHEN 'github_app' THEN '["oauth2"]'
    WHEN 'api_key' THEN '["api-key"]'
    WHEN 'basic' THEN '["basic"]'
    WHEN 'none' THEN '["none"]'
    ELSE '["bearer-token"]'
  END,
  '["http.request"]',
  1,
  'direct-http',
  auth_type,
  NULL,
  auth_config_json,
  base_url,
  is_published,
  icon_url,
  NULL,
  created_at,
  updated_at
FROM marketplace_app_catalog;

CREATE TABLE marketplace_app_tool_definitions_new (
  id TEXT PRIMARY KEY NOT NULL,
  app_id TEXT NOT NULL REFERENCES marketplace_app_catalog_new(id) ON DELETE CASCADE,
  action_key TEXT,
  name TEXT NOT NULL,
  label_ar TEXT,
  description TEXT NOT NULL,
  description_ar TEXT,
  method TEXT NOT NULL DEFAULT 'POST',
  path TEXT NOT NULL,
  parameters_schema_json TEXT,
  risk_level TEXT NOT NULL DEFAULT 'read'
);

INSERT INTO marketplace_app_tool_definitions_new (
  id, app_id, action_key, name, label_ar, description, description_ar,
  method, path, parameters_schema_json, risk_level
)
SELECT
  id,
  app_id,
  NULL,
  name,
  name,
  description,
  description,
  method,
  path,
  parameters_schema_json,
  risk_level
FROM marketplace_app_tool_definitions;

DROP TABLE marketplace_app_tool_definitions;
DROP TABLE marketplace_app_catalog;

ALTER TABLE marketplace_app_catalog_new RENAME TO marketplace_app_catalog;
ALTER TABLE marketplace_app_tool_definitions_new RENAME TO marketplace_app_tool_definitions;

CREATE UNIQUE INDEX IF NOT EXISTS uidx_marketplace_global_slug
  ON marketplace_app_catalog(slug) WHERE owner_uid IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uidx_marketplace_private_owner_slug
  ON marketplace_app_catalog(owner_uid, slug) WHERE owner_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_marketplace_catalog_owner_uid
  ON marketplace_app_catalog(owner_uid);
CREATE INDEX IF NOT EXISTS idx_marketplace_catalog_visibility
  ON marketplace_app_catalog(visibility, is_published);
CREATE INDEX IF NOT EXISTS idx_marketplace_app_tools_app_id
  ON marketplace_app_tool_definitions(app_id);
