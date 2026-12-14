# Deployment

The current target is a single-instance Development deployment using Docker Compose and Coolify. It is not a production release.

## Runtime
- Build: `Dockerfile.server`
- Compose: `compose.yaml`
- HTTP port: `3000`
- Health check: `GET /v1/health`
- Database: SQLite at `/app/data/myshell.sqlite`
- Persistent volume: `myshell_sqlite_data:/app/data`
- Runtime user: unprivileged `node`
- `NODE_ENV=production` enables Secure session cookies; terminate TLS at the trusted proxy.

## Release sequence
1. CI typecheck, web build, API/database/security tests and dependency checks pass.
2. Build and smoke-test the exact commit in Development.
3. Verify health, registration, login, logout, session restore and SQLite persistence.
4. Back up the SQLite database and confirm a restore procedure.
5. Review authentication, OAuth, CSRF, authorization and device enrollment controls.
6. Obtain explicit approval before production deployment.

Never deploy because a build merely succeeds. Never commit secrets, private keys or real user data. Do not remove old database volumes as part of an application rollout.
