# Architecture

## Services
- Next.js web dashboard and NestJS API are hosted by the unified server.
- SQLite is the persistent store, accessed through Drizzle ORM and better-sqlite3.
- The MCP gateway exposes the read-only foundation capabilities.
- The relay and cross-platform agent define the future outbound device connection boundary.

## Trust boundaries
MCP clients are untrusted callers. Authenticate every request and authorize every tool. Cloud identity and routing cannot weaken device-local policy. Agents validate schemas, policy, approvals and resource limits before OS access. Treat tool output as untrusted, redact secrets and cap response size.

## Persistence
The SQLite database file is selected with `SQLITE_PATH`. Production-like Compose deployments mount a named volume at `/app/data`; SQLite uses WAL mode, foreign-key enforcement and a bounded busy timeout. Do not place the database on an ephemeral container filesystem.

## Device connection
Agent initiates outbound TLS, authenticates with per-device credentials and sends heartbeats. Requests are correlated, expire and cannot be replayed after uncertain execution. Device policy is evaluated locally before every operation.

## Operation lifecycle
received -> authenticated -> authorized -> policy_checked -> approved-if-required -> executed -> redacted -> audited.

Failures are fail-closed and distinguish rejected, timed out, unknown execution state and completed. Remote command execution is disabled in the current foundation build.
