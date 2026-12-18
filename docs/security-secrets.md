# Secret storage and vault key operations

## Encryption at rest

MyShell encrypts Vault values, direct Service authentication tokens, and secret environment-variable values with AES-256-GCM before writing them to SQLite. The database stores ciphertext, a fresh 96-bit IV, and the authentication tag. API list/create/update responses expose masked metadata rather than plaintext values.

## Required persistent key

Set MYSHELL_VAULT_KEY to a high-entropy, persistent value before creating or resolving encrypted secrets. Generate a value once with:

    openssl rand -hex 32

Store it in the deployment platform secret/environment configuration and in an approved secure backup location. Do not commit the value to Git, place it in logs, or regenerate it on each deployment.

The application deliberately fails closed if the key is absent. It does not create a process-local fallback key: such a key would silently make existing data unreadable after a restart.

## Key rotation and recovery

Changing or losing MYSHELL_VAULT_KEY makes ciphertext encrypted under the previous key undecryptable. Secret-value rotation in the Vault UI is different: it replaces a secret value and increments that record's version; it does not rotate the encryption key.

Automated encryption-key rotation/re-encryption is not implemented. Keep the existing key stable until a dedicated migration can decrypt each record with the old key and re-encrypt it with the new key atomically. Never change the deployment key as an improvised rotation procedure.

## Failure behavior

A missing or corrupt Vault reference, missing ciphertext component, absent key, or failed authentication-tag check stops secret resolution. Environment synchronization must not silently substitute an empty value, and service authentication must not silently fall back to an unauthenticated request when a configured secret cannot be resolved.
