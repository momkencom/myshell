# MyShell

Your AI. Your Machines. Your Control.

Cloud-hosted MCP platform connecting AI clients to user-owned Linux, Windows and macOS devices through outbound authenticated agent connections. Device-side policy is authoritative and cannot be weakened by cloud requests.

**Status:** Phase 1 foundation in active development; not production-ready. No production deployment is configured. The MCP foundation currently exposes only two read-only tools; OAuth, tenant authorization, device relay and execution are not implemented.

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

## Development
Requirements: Node.js 24+, pnpm 10+, PostgreSQL and Redis for full local integration.
Run: corepack enable; pnpm install; pnpm typecheck; pnpm test.

Secrets belong in environment variables and must never be committed. New devices default to read-only. Shell execution is disabled until explicitly enabled by device owner policy.


## Implemented foundation
- Streamable HTTP MCP handler built on the official TypeScript SDK v2.
- Read-only MCP tools: myshell_status and security_policy_preview.
- OAuth 2.1 resource-server bearer gate with RFC 9728 challenges, required scope checks, exact audience validation, and JOSE JWT verification against remote JWKS.
- Fail-closed device policy defaults; shell disabled.
- Cross-platform lexical path allowlist checks for POSIX and Windows paths.
- PostgreSQL/Drizzle schema for users, organizations, memberships, devices, pairing sessions, hashed device credentials, policies, MCP clients, jobs and audit events.
- Vitest coverage for MCP initialization, tool discovery, schema defaults and policy edge cases.

## Current release gates
- [ ] OAuth 2.1 resource-server validation and tenant authorization.
- [ ] API persistence/repositories and migration review.
- [ ] Secure outbound relay and device enrollment.
- [ ] Linux, Windows and macOS agent integration tests.
- [ ] Browser/desktop adapters and dashboard.
- [ ] Threat-model review, dependency/secret scanning and penetration testing.

The MCP handler is a library-level handler only and is not mounted on a public listener. Never expose it until authentication and authorization middleware is implemented and verified.
