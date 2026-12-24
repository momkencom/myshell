-- Per-client/token editable AI trust level override (1-5, NULL inherits device/workspace trust)
ALTER TABLE mcp_tokens ADD COLUMN trust_level INTEGER;
