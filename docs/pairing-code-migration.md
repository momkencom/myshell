# Pairing-code storage migration

This migration replaces plaintext pairing codes with SHA-256 hashes. Apply it **before deploying** the application revision that reads `pairing_sessions.code_hash`.

## Before running

1. Take a database backup.
2. Confirm the PostgreSQL role used for the migration can install the `pgcrypto` extension, or ask the database administrator to install it.
3. Schedule a brief maintenance window: the migration takes an exclusive schema lock while it updates and removes the old code column.

## Apply

Run the SQL file against the same database configured for MyShell:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/migrations/0001_pairing_code_hash.sql
```

If your deployment does not use `DATABASE_URL`, connect with the host, database, and administrator credentials configured for the application.

## Verify

After the migration, confirm that `pairing_sessions.code_hash` exists, is non-null and unique, and that the old `code` column no longer exists. Do not export or log pairing-code hashes.

New pairing codes contain 80 bits of cryptographic randomness. The application returns the raw code only from the create-session endpoint. List and overview responses omit it. Existing pending codes remain valid because the migration hashes their normalized values before dropping the plaintext column.

## Rollback

There is intentionally no automatic rollback that reconstructs plaintext codes. Restore the pre-migration database backup if rollback is required; do not attempt to derive the original codes from hashes.
