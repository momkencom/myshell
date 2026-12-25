-- Persistent workspace-scoped MCP server registry, discovered tool catalog and version history.
CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  connector_id TEXT,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  transport TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  protocol_version TEXT,
  credential_ref TEXT,
  status TEXT NOT NULL DEFAULT 'registered',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_health_at TEXT,
  last_discovered_at TEXT,
  disabled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_servers_user_status ON mcp_servers(user_uid, status, enabled);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mcp_servers_user_name ON mcp_servers(user_uid, name);

CREATE TABLE IF NOT EXISTS mcp_discovered_tools (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  connector_id TEXT,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  input_schema_json TEXT NOT NULL,
  output_schema_json TEXT,
  version TEXT NOT NULL DEFAULT '1',
  status TEXT NOT NULL DEFAULT 'available',
  permissions_json TEXT NOT NULL DEFAULT '[]',
  execution_timeout_ms INTEGER NOT NULL DEFAULT 30000,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_discovered_at TEXT NOT NULL,
  UNIQUE(user_uid, server_id, name)
);
CREATE INDEX IF NOT EXISTS idx_mcp_discovered_tools_user_server ON mcp_discovered_tools(user_uid, server_id, status);
CREATE INDEX IF NOT EXISTS idx_mcp_discovered_tools_device ON mcp_discovered_tools(user_uid, device_id, status);

CREATE TABLE IF NOT EXISTS mcp_tool_versions (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  tool_id TEXT NOT NULL REFERENCES mcp_discovered_tools(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  input_schema_json TEXT NOT NULL,
  output_schema_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_uid, tool_id, version)
);
CREATE INDEX IF NOT EXISTS idx_mcp_tool_versions_tool ON mcp_tool_versions(user_uid, tool_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mcp_tool_executions (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  tool_id TEXT NOT NULL REFERENCES mcp_discovered_tools(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  arguments_redacted_json TEXT NOT NULL DEFAULT '{}',
  result_redacted_json TEXT,
  error_code TEXT,
  duration_ms INTEGER,
  started_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_tool_executions_user_started ON mcp_tool_executions(user_uid, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_tool_executions_server_tool ON mcp_tool_executions(user_uid, server_id, tool_id, started_at DESC);
