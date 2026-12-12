# MyShell

Your AI. Your Machines. Your Control.

Cloud-hosted MCP platform connecting AI clients to user-owned Linux, Windows and macOS devices through outbound authenticated agent connections. Device-side policy is authoritative and cannot be weakened by cloud requests.

**Status:** Phase 1 foundation; not production-ready. No production deployment is configured.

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
