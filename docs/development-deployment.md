# MyShell Development Deployment

The Development preview is a unified Next.js + NestJS application backed by SQLite.

## Coolify resource

- Domain: `https://shell.dev.momken.com`
- Compose file: `compose.yaml`
- Build Dockerfile: `Dockerfile.server`
- Container port: `3000`
- Health endpoint: `/v1/health`
- Database path: `/app/data/myshell.sqlite`
- Persistent volume: `myshell_sqlite_data`

Do not replace the existing Coolify resource configuration until the candidate commit has passed CI and a separate Development smoke test has been approved. Keep the SQLite volume across redeployments.

## Data cutover warning

The SQLite database is a new store; no PostgreSQL-to-SQLite data import is included. Existing PostgreSQL records are not copied automatically. Keep the old PostgreSQL volume untouched until data retention is confirmed. The Development rollout must not prune old volumes.

The current startup schema push is intended for this single-instance Development preview. Production needs reviewed versioned migrations and a tested backup/restore process.

## Smoke-test checklist

- [ ] `GET /v1/health` returns 200 and reports SQLite.
- [ ] Dashboard loads over HTTPS.
- [ ] Registration rejects invalid email and weak passwords.
- [ ] Registration and login set an HttpOnly, Secure, SameSite=Lax session cookie.
- [ ] `GET /v1/auth/me` restores the signed-in user after reload.
- [ ] Logout revokes the session and clears the cookie.
- [ ] Authenticated API routes reject missing and invalid sessions.
- [ ] A created account has no fabricated devices or activity.
- [ ] SQLite data survives a container recreation using the named volume.
- [ ] MCP and device execution remain disabled unless separately authorized and security-reviewed.

## Release boundary

This is a Development foundation, not a production release. Before production, complete OAuth/MCP end-to-end verification, authentication rate limiting and CSRF/origin tests, backup/restore drills, security review, and explicit production approval.
