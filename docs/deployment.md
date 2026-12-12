# Deployment

Cloud is the target hosting model; production deployment is intentionally not configured in Phase 1.

Release sequence: local development; CI tests and scans; staging with synthetic agents; security review; explicit production approval; monitored rollout with migrations, rollback and backups.

Never deploy because a build merely succeeds. Never commit secrets, private keys or real user data.
