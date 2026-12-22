# ADR 0001: Initial MyShell Platform Architecture

- **Status:** Accepted for the current Development foundation
- **Date:** 2026-12-13
- **Decision owners:** MyShell product and engineering

## Context
MyShell needs a secure cloud control plane, independently connected customer agents, manually configured MCP service connections, and a responsive dashboard. The system must remain operable without requiring inbound ports on customer machines. Initial development capacity and operational simplicity favor a modular monolith, while MCP and agent execution need separate trust boundaries.

## Decision
- Use a NestJS/TypeScript modular monolith for the control plane.
- Host the web dashboard and API alongside the outbound Agent relay for the Development foundation. MCP remains connection-scoped; no public MCP Gateway endpoint is part of the current product scope.
- Use Drizzle ORM with SQLite for the current single-instance Development deployment.
- Persist SQLite at `SQLITE_PATH` on a durable named volume, with WAL and foreign-key enforcement.
- Keep cloud authorization and device-local policy independent; both must allow an operation.
- Keep remote command execution disabled until agent authorization, policy enforcement, approvals and security tests are complete.
- Do not add Redis or PostgreSQL to the current deployment.

## Alternatives considered
- **PostgreSQL + Redis:** deferred because the current deployment is a single-instance foundation and SQLite avoids additional stateful services.
- **Microservices from day one:** rejected due to operational complexity without demonstrated scale.
- **Cloud-only MCP subprocess execution:** rejected because local tools and private network services must remain on customer machines.
- **Custom command execution before local policy enforcement:** rejected because it would cross the device trust boundary prematurely.

## Consequences
Positive: fewer services to operate, simple durable persistence, explicit trust boundaries and a smaller Development footprint. Negative: SQLite is a single-writer database and is not a substitute for a multi-instance PostgreSQL architecture; backups and restore tests are mandatory.

## Follow-up
- Test SQLite persistence, WAL recovery and backup/restore.
- Add authentication rate limiting, CSRF/origin tests and session cleanup.
- Verify OAuth token exchange end-to-end before exposing MCP to external clients.
- Define wire-protocol schemas and compatibility policy before agent dispatch.
- Revisit PostgreSQL only when multi-instance concurrency or operational requirements justify it.
