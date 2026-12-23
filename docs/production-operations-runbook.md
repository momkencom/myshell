# MyShell Production Operations Runbook

This runbook covers routine deployment verification, incident triage, and rollback for the MyShell production application.

## Deployment gate

1. Confirm the target commit is on `main`.
2. Confirm the GitHub Actions CI run for that exact commit completed successfully.
3. Deploy the `main` branch through Coolify. Do not start a second deployment while one is already running.
4. Wait for the deployment to finish before checking the public application.
5. Keep persistent database volumes intact during deploys and rollbacks.

## Post-deployment checks

Run these checks against the public application:

- `GET /` returns HTTP 200 and the MyShell page title.
- `GET /mcp-connections` returns HTTP 200.
- `GET /v1/health` returns a healthy status and reports the active SQLite database.
- `GET /v1/auth/setup/status` reports that initial administrator setup is closed.
- Anonymous `GET /v1/auth/me` does not return an authenticated user.

Verify the following response headers on HTTPS responses:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security` is present only when the request is served over HTTPS in production.

## Container checks

In Coolify, confirm the application services are running:

- `web`: the combined Backend API and Browser MCP container is healthy. Its health check requires both `/v1/health` and the private loopback listener on port 8931 to respond.
- `db`: database health check succeeds when the configured Compose database service is enabled.

Browser MCP runs inside the backend container, binds only to `127.0.0.1:8931`, and is not published as a host port or exposed as a separate service.

## Agent and MCP checks

- Confirm the Agent heartbeat and device online state in the dashboard.
- Confirm pairing and re-pairing work for an authorized test device.
- Confirm manual MCP connections can be tested and tools discovered.
- Tool discovery refreshes automatically every 10 minutes while the manual MCP connections page is open and visible; manual refresh remains available.
- Keep per-connection tool allow-lists explicit. Do not expose saved credentials in logs or UI.

## Log triage

- Check Coolify deployment logs first for build or rollout failures.
- Check the `web` container logs for Backend API startup/runtime errors and Browser MCP process startup/restart failures. Both processes write to the same container log stream.
- Treat malformed Next.js Server Action identifiers as untrusted request input until correlated with a legitimate client failure. Do not suppress or weaken request validation without evidence.
- Never copy secrets, session cookies, access tokens, or environment values into issue reports or chat logs.

## Backup and rollback

1. Use the application's supported SQLite backup flow and verify the resulting backup before relying on it.
2. CI verifies the migration ledger and backup/restore behavior; keep this check green before deployment.
3. If the new release is unhealthy, use Coolify deployment history to redeploy the last known-good commit.
4. Do not delete or recreate persistent volumes as a rollback shortcut.
5. After rollback, repeat the health, route, security-header, and container checks above.

## Product and security boundaries

The production scope intentionally retains the MyShell Agent runtime, outbound relay, device pairing/heartbeat, manual MCP connections, Browser MCP, and encrypted SSH connection records.

The following remain out of scope: Marketplace/catalog/install workflows, public MCP Gateway, Agent Distribution, and SSH Agent Provisioning/Fleet Repair.

The Agent currently rejects arbitrary `terminal.exec` requests. Do not bypass that local guard or add unrestricted shell execution without a separate security design covering interactive sessions, local policy enforcement, approval binding, command isolation, and auditability.
