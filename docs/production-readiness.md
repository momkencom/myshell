# Production Readiness and Operations

## Current release boundary

This branch targets the configured Development environment and is not an approved Production release. New workspaces/devices use full-trust policy defaults; device pairing, credential authentication and secure transport remain required. Do not promote this change to Production without explicit release authorization and operational/security review.

## SQLite deployment contract

- Use one application instance against one persistent local SQLite database file. Do not scale the web service horizontally or mount the same SQLite file over a network filesystem.
- Set `SQLITE_PATH` to a durable volume path (the Compose default is `/app/data/myshell.sqlite`).
- The application applies checked-in SQL files from `packages/database/src/migrations` transactionally on database open. Every applied migration is recorded in `_myshell_migrations` with a SHA-256 checksum. Never edit a migration after it has been applied; add a new numbered migration.
- A checksum mismatch or missing migration directory stops startup rather than silently changing the database.
- For an operator-initiated migration check, run `pnpm db:migrate` with the same `SQLITE_PATH` used by the application.
- Do not run `drizzle-kit push` against a Production database.

## Backup and restore

Create an online, transactionally consistent SQLite backup with:

```sh
SQLITE_PATH=/app/data/myshell.sqlite pnpm db:backup -- /backups/myshell-YYYYMMDD-HHMMSS.sqlite
```

The destination must not already exist. The command verifies SQLite integrity and applies restrictive file permissions. Mount `/backups` to a separate encrypted backup destination and copy backups off the application host; a backup stored only beside the live database does not protect against host or volume loss.

Before a Production release:
1. Configure automated backup scheduling and retention outside the application container.
2. Perform a restore drill into a separate volume/database.
3. Verify `PRAGMA integrity_check`, user/device counts, login/session behavior, and application health against the restored copy.
4. Record the recovery point and recovery time achieved.

Never run a restore over the live database without a maintenance window, a verified pre-restore backup, and an explicit operator approval.

## Legacy PostgreSQL retention and data migration

The previous PostgreSQL volume is retained for data-preservation purposes. The SQLite replacement does not currently include a PostgreSQL-to-SQLite data migration. Keep the legacy volume and service intact until an owner explicitly chooses and verifies one of:
- export and import of required accounts/devices/audit data using a reviewed migration tool, or
- documented archival/retention with an approved cutover to a fresh SQLite workspace.

Do not delete, prune, detach, or repurpose the legacy PostgreSQL volume as part of routine deployment.

## Account lifecycle and abuse controls

Local password login, one-time initial administrator setup, authenticated password change, and administrator account management are implemented. Administrators can list account metadata and promote/demote other accounts; password hashes and session tokens are never exposed. The API requires an administrator session, prevents self-demotion, and transactionally prevents demoting the final administrator. Every actual role change is recorded in the same SQLite transaction with actor, target, previous/new role, action, and timestamp; administrators can read the newest 250 events. No-op and rejected changes are not recorded. Password change verifies the current password, rotates the password hash, revokes every existing session, and issues one replacement session. A complete account lifecycle is not yet present. Before a public Production release, implement and test verified email ownership, secure password reset/recovery, and an MFA policy appropriate to the deployment. The login, registration, and password-change throttles are persisted as hashed-key buckets in SQLite and updated atomically, so restarts do not reset their windows. They coordinate requests that share the same SQLite database; they are not a substitute for an edge/WAF limiter against distributed traffic, and the application must remain a single instance using one local persistent SQLite file.

## Agent security gates

The Agent WebSocket transport is outbound-only and requires TLS for remote endpoints. It reads credentials through an OS credential-store interface; the current concrete implementation supports Linux Secret Service only. A complete managed Agent release still requires:
- a supported bootstrap/configuration command that provisions tokens without command-line arguments, environment variables, or plaintext files;
- verified credential-store integrations and lifecycle tests for every supported OS;
- durable local policy configuration with validation and fail-closed defaults;
- graceful service lifecycle, least-privilege service installation, and upgrade/uninstall behavior;
- a locally verifiable approval proof before any approval-gated operation can execute;
- race-safe descriptor-relative filesystem enforcement (canonical real-path checks exist but do not close TOCTOU races) and adversarial protocol tests.

Until those gates are complete, do not advertise or enable remote shell/write/destructive execution. A cloud-provided policy or `approvalGranted` boolean is never authoritative.

## Release checklist

- [ ] Decide PostgreSQL data export/import or approved archival.
- [ ] Run the SQLite restore drill against an isolated copy.
- [ ] Configure and test off-host encrypted backups and retention.
- [ ] Confirm one-instance SQLite deployment and durable volume semantics.
- [ ] Complete Agent bootstrap and OS credential stores.
- [ ] Complete local policy and approval-proof enforcement.
- [ ] Complete security review, dependency/secret scanning, and external penetration testing.
- [ ] Verify Production environment variables and reverse-proxy TLS/cookie behavior.
- [ ] Obtain explicit Production change approval and a rollback window.
