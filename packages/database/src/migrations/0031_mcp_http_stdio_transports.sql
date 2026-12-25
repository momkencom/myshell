-- Add optional structured stdio launch fields for Manual MCP service connections and dynamic MCP registry servers.
ALTER TABLE service_connections ADD COLUMN stdio_command TEXT;
ALTER TABLE service_connections ADD COLUMN stdio_args_json TEXT;
ALTER TABLE service_connections ADD COLUMN stdio_cwd TEXT;

ALTER TABLE mcp_servers ADD COLUMN stdio_command TEXT;
ALTER TABLE mcp_servers ADD COLUMN stdio_args_json TEXT;
ALTER TABLE mcp_servers ADD COLUMN stdio_cwd TEXT;
