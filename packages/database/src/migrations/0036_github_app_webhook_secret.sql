ALTER TABLE platform_oauth_configs ADD COLUMN webhook_secret_ciphertext TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN webhook_secret_iv TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN webhook_secret_auth_tag TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN webhook_secret_masked TEXT;
