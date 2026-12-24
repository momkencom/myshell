-- Automated database backup metadata and ephemeral loopback port-forwarding lifecycle columns

ALTER TABLE backup_jobs ADD COLUMN engine TEXT NOT NULL DEFAULT 'filesystem';
ALTER TABLE backup_jobs ADD COLUMN connection_id TEXT;
ALTER TABLE backup_jobs ADD COLUMN next_run_at TEXT;
ALTER TABLE backup_jobs ADD COLUMN last_archive_id TEXT;
ALTER TABLE backup_jobs ADD COLUMN last_error TEXT;

ALTER TABLE backup_archives ADD COLUMN engine TEXT NOT NULL DEFAULT 'filesystem';
ALTER TABLE backup_archives ADD COLUMN connection_id TEXT;
ALTER TABLE backup_archives ADD COLUMN archive_path TEXT;
ALTER TABLE backup_archives ADD COLUMN retention_expires_at TEXT;
ALTER TABLE backup_archives ADD COLUMN verified_at TEXT;
ALTER TABLE backup_archives ADD COLUMN error_message TEXT;

ALTER TABLE active_tunnels ADD COLUMN ttl_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE active_tunnels ADD COLUMN expires_at TEXT;
ALTER TABLE active_tunnels ADD COLUMN bytes_forwarded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE active_tunnels ADD COLUMN active_connections INTEGER NOT NULL DEFAULT 0;
ALTER TABLE active_tunnels ADD COLUMN last_activity_at TEXT;
ALTER TABLE active_tunnels ADD COLUMN error_message TEXT;
