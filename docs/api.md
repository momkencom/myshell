# API Contract (Phase 1)

Version prefix: `/v1`

## Local authentication
- POST `/v1/auth/register` — creates an account and HttpOnly session cookie.
- POST `/v1/auth/login` — verifies email/password and creates a new session.
- POST `/v1/auth/logout` — revokes the current session and clears its cookie.
- GET `/v1/auth/me` — returns the current user or `{ "user": null }`.

Cookies are HttpOnly, SameSite=Lax and Secure in production. Login and registration have in-memory per-IP and per-email rate limits. Sessions are opaque random values; only SHA-256 digests are stored in SQLite.

## Protected resources
- GET `/v1/overview`
- GET `/v1/devices` and GET `/v1/devices/:id`
- POST `/v1/devices/:id/revoke` — revokes the device and closes its live relay connection.
- POST `/v1/devices/:id/rotate-token` — replaces the device credential; the returned token is shown once and the current live connection is closed so the agent must reconnect.
- POST `/v1/agents/enroll` — narrowly scoped enrollment exchange; pairing codes are single-use and expire after 10 minutes.
- POST `/v1/agents/heartbeat` — agent-token authenticated heartbeat.

Device liveness:
- Agents should send `POST /v1/agents/heartbeat` at least every 30 seconds with their bearer agent token.
- The API marks an enrolled device `offline` after 90 seconds without a successful heartbeat; a background sweep runs every 30 seconds.
- A heartbeat cannot transition a revoked device back to online. Revoked credentials remain invalid.
- Pairing, policy, audit, token and job routes under `/v1`

Protected API routes resolve the session and scope repository queries by authenticated user UID. Remote command execution is disabled in the current foundation build.

## MCP server

- POST `/mcp` — stateless, OAuth-protected MCP Streamable HTTP endpoint.
- Protected-resource discovery: `/.well-known/oauth-protected-resource/mcp`.
- Initial scope: `devices:read`.
- Initial tools: `myshell.list_devices` and `myshell.get_device`; both are read-only and tenant-scoped.

See [MCP server documentation](./mcp-server.md) for transport, authentication, and security details.
