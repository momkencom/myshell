# Architecture

## Services
- Next.js web dashboard and NestJS API are hosted by the unified server.
- SQLite is the persistent store, accessed through Drizzle ORM and better-sqlite3.
- Manually configured MCP service connections are stored independently and support endpoint validation, dynamic tool discovery/refresh, and authorized invocation. No public MCP Gateway endpoint is exposed.
- The unified server exposes an authenticated outbound WebSocket relay at `/ws/agent`; the Agent package provides a reconnecting client.

## Trust boundaries
MCP clients are untrusted callers. Authenticate every request and authorize every tool. Cloud identity and routing cannot weaken device-local policy. Agents validate schemas, policy, approvals and resource limits before OS access. Treat tool output as untrusted, redact secrets and cap response size.

## Persistence
The SQLite database file is selected with `SQLITE_PATH`. Production-like Compose deployments mount a named volume at `/app/data`; SQLite uses WAL mode, foreign-key enforcement and a bounded busy timeout. Do not place the database on an ephemeral container filesystem.

## Device connection
Agent initiates an outbound WSS connection to `/ws/agent`, authenticates with its per-device bearer credential, and sends a heartbeat every 30 seconds. The server verifies the credential against its stored hash and binds the socket to the enrolled device. Commands carry correlation IDs and expiry; the Agent rejects expired or mismatched-device messages. The Agent caps WebSocket frames at 1 MiB and concurrent operations at four by default. It obtains its policy from a local policy provider rather than trusting the policy embedded in relay messages. The current client deliberately treats relay approval booleans as untrusted and keeps approval-gated operations denied until a locally verifiable approval proof is implemented.

## Operation lifecycle
received -> authenticated -> authorized -> policy_checked -> approved-if-required -> executed -> redacted -> audited.

Failures are fail-closed and distinguish rejected, timed out, unknown execution state and completed. Remote command execution is disabled in the current foundation build.
