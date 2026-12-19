ALTER TABLE platform_oauth_configs ADD COLUMN provider_name TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN auth_strategy TEXT NOT NULL DEFAULT 'oauth2';
ALTER TABLE platform_oauth_configs ADD COLUMN authorize_url TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN token_url TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN profile_url TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN api_base_url TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN scope_separator TEXT DEFAULT ' ';
ALTER TABLE platform_oauth_configs ADD COLUMN token_auth_style TEXT DEFAULT 'body';
ALTER TABLE platform_oauth_configs ADD COLUMN use_pkce INTEGER NOT NULL DEFAULT 0;
ALTER TABLE platform_oauth_configs ADD COLUMN extra_params_json TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN github_app_slug TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN github_app_id TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN private_key_ciphertext TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN private_key_iv TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN private_key_auth_tag TEXT;
ALTER TABLE platform_oauth_configs ADD COLUMN private_key_masked TEXT;

ALTER TABLE app_accounts ADD COLUMN installation_id TEXT;
ALTER TABLE app_accounts ADD COLUMN selected_repos_json TEXT;
