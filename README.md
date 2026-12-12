# MyShell

Your AI. Your Machines. Your Control.

Cloud-hosted MCP platform connecting AI clients to user-owned Linux, Windows and macOS devices through outbound authenticated agent connections. Device-side policy is authoritative and cannot be weakened by cloud requests.

**Status:** Phase 1 foundation in active development; not production-ready. No production deployment is configured. The MCP foundation exposes two read-only tools and an OAuth 2.1 resource-server validation wrapper. The authorization server, complete tenant authorization, public pairing API, database migrations, device relay and execution are not implemented.

## Monorepo
- apps/api — account, device, policy and job API
- apps/mcp — remote MCP Streamable HTTP endpoint
- apps/agent — cross-platform device agent
- apps/web — SaaS dashboard
- packages/contracts — shared protocol types
- packages/security — local policy primitives
- packages/database — Drizzle schema and migrations
- packages/relay — authenticated cloud/device relay
- packages/platform-adapters — OS adapters
- docs — architecture and security decisions

## Engineering documentation
- [Product requirements](docs/product-requirements.md)
- [System architecture](docs/architecture.md)
- [Domain model and persistence](docs/domain-model.md)
- [API contracts](docs/api.md)
- [MCP integration](docs/mcp-integration.md)
- [Agent runtime](docs/agent-architecture.md)
- [Threat model](docs/threat-model.md)
- [Architecture decision record 0001](docs/adr/0001-platform-architecture.md)
- [Implementation roadmap](docs/implementation-roadmap.md)

## Development
Requirements: Node.js 24+, pnpm 10+, PostgreSQL and Redis for full local integration.
Run: corepack enable; pnpm install; pnpm typecheck; pnpm test.

Secrets belong in environment variables and must never be committed. New devices default to read-only. Shell execution is disabled until explicitly enabled by device owner policy.


## Implemented foundation
- Streamable HTTP MCP handler built on the official TypeScript SDK v2.
- Read-only MCP tools: myshell_status and security_policy_preview.
- OAuth 2.1 resource-server bearer gate with RFC 9728 challenges, required scope checks, exact audience validation, and JOSE JWT verification against remote JWKS.
- Secure pairing-code primitives: 60-bit cryptographic codes, peppered HMAC-SHA256 digests and constant-time verification.
- Fail-closed device policy defaults; shell disabled.
- Cross-platform lexical path allowlist checks for POSIX and Windows paths.
- PostgreSQL/Drizzle schema for users, organizations, memberships, devices, pairing sessions, hashed device credentials, policies, MCP clients, jobs and audit events.
- Session-bound pairing lifecycle service and PostgreSQL store adapter with owner/admin session creation, row-locked one-time claims, failed-attempt accounting, atomic device/policy/credential/audit writes, and constant-time digest comparison.
- Vitest coverage for MCP initialization, tool discovery, schema defaults and policy edge cases.

## Current release gates
- [x] OAuth 2.1 resource-server validation wrapper and JWT/JWKS verification.
- [ ] OAuth authorization-server integration, tenant authorization and end-to-end client interoperability.
- [ ] API persistence/repositories and migration review.
- [ ] PostgreSQL migration generation/review and real-database integration tests for concurrent pairing claims and rollback.
- [ ] Authenticated pairing API, IP rate limiting, credential rotation/revocation and secure outbound relay.
- [ ] Linux, Windows and macOS agent integration tests.
- [ ] Browser/desktop adapters and dashboard.
- [ ] Threat-model review, dependency/secret scanning and penetration testing.

The MCP handler is a library-level handler only and is not mounted on a public listener. Never expose it until authentication and authorization middleware is implemented and verified.
