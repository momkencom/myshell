ALTER TABLE marketplace_app_catalog ADD COLUMN mcp_auth_token_ciphertext TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN mcp_auth_token_iv TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN mcp_auth_token_auth_tag TEXT;
ALTER TABLE marketplace_app_catalog ADD COLUMN mcp_auth_token_masked TEXT;
