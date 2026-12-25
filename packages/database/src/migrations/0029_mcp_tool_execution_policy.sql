-- Remote tools are denied by default until a workspace owner explicitly classifies them.
ALTER TABLE mcp_discovered_tools ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mcp_discovered_tools ADD COLUMN risk TEXT NOT NULL DEFAULT 'unknown';
CREATE INDEX IF NOT EXISTS idx_mcp_discovered_tools_execution_policy ON mcp_discovered_tools(user_uid, server_id, enabled, risk);
