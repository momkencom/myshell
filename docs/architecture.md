# Architecture

## Services
Web dashboard; NestJS API; OAuth-protected MCP Gateway using Streamable HTTP; relay; cross-platform agent; PostgreSQL; Redis.

## Trust boundaries
MCP clients are untrusted callers. Authenticate every request and authorize every tool. Cloud identity and routing cannot weaken device-local policy. Agents validate schemas, policy, approvals and resource limits before OS access. Treat tool output as untrusted, redact secrets and cap response size.

## Device connection
Agent initiates outbound TLS, authenticates with per-device credentials and sends heartbeats. Requests are correlated, expire and cannot be replayed after uncertain execution. Device policy is evaluated locally before every operation.

## Operation lifecycle
received -> authenticated -> authorized -> policy_checked -> approved-if-required -> executed -> redacted -> audited.

Failures are fail-closed and distinguish rejected, timed out, unknown execution state and completed.
