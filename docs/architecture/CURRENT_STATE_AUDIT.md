# MyShell Current-State Audit

> **Historical snapshot:** this audit predates the Go-only connector-agent migration. The legacy TypeScript agent described below has been removed. For the current implementation and supported runtime guarantees, see [Architecture](../architecture.md) and [Connector Agent Runtime](../agents/AGENT_RUNTIME.md).

**Audit branch:** `feat/unified-mcp-skills`  
**Baseline:** existing `main` snapshot used to create this branch (no merge or deployment performed).  
**Scope:** repository structure and source-level inspection; runtime and production checks are explicitly not inferred from source review.

## Executive summary

MyShell is already a TypeScript/pnpm monorepo with a NestJS API, Next.js web/admin applications, a Node.js device agent, an MCP toolkit, SQLite/Drizzle persistence, shared security packages, and a relay package. The repository contains substantial device, command, file, session, monitoring, backup, browser, database-inspection, and MCP tool-suite functionality.

The main architectural gap is not the absence of every tool. It is fragmentation: tool definitions, aliases, permissions, risk metadata, read-only filtering, and execution routing are spread across the toolkit, API MCP handler, MCP suite executor, agent, and UI. There is no demonstrated end-to-end dynamic registry that persists arbitrary remote MCP server discovery and binds each discovered tool to a connector/device identity with lifecycle and health state.

## Repository structure

| Area | Existing implementation |
|---|---|
| `apps/api` | NestJS API, MCP HTTP handler, MCP suite controller/executor, monitoring and backup runners, database inspection, tunnel broker |
| `apps/agent` | Node.js/TypeScript device agent, CLI, WebSocket client, runtime, credentials, command/files, processes, browser adapter, metrics, backup, tunnels, skills |
| `apps/mcp-toolkit` | Standalone MCP JSON-RPC HTTP server and tool modules for CLI, computer, data, network, operations, security, skills and time |
| `apps/web` | Next.js web application |
| `apps/admin` | Next.js admin dashboard with devices, logs, security, users and subscriptions views |
| `packages/database` | SQLite + Drizzle schema, SQL migrations, vault crypto and database access |
| `packages/security` | policy, approval tokens, pairing lifecycle, path policy, redaction and MCP suite controls |
| `packages/relay` | WebSocket relay implementation and tests |
| `packages/platform-adapters` | platform adapter abstractions |
| root | pnpm workspace, Dockerfiles, browser Dockerfile, CI workflow, operational scripts |

## Stack and build conventions

- Node.js >=22, TypeScript, ESM and pnpm 10 workspace.
- NestJS API; Next.js/React web and admin applications.
- SQLite with Drizzle ORM and sequential SQL migrations.
- Vitest-based package tests.
- Existing build scripts: workspace builds, typecheck, and workspace tests.
- Existing container definitions include server and browser-MCP images.
- CI is defined in `.github/workflows/ci.yml`; source inspection does not establish a successful current run or production deployment state.

## Existing MCP and agent architecture

1. `apps/mcp-toolkit/src/server.ts` serves MCP JSON-RPC over HTTP at `/mcp`, with initialize, ping, tools/list and tools/call handling.
2. `apps/mcp-toolkit/src/index.ts` aggregates static tool definitions and routes execution to domain modules.
3. `apps/api/src/mcp/mcp-http.handler.ts` exposes the API-side MCP endpoint and tool definitions/metadata.
4. `apps/api/src/mcp/mcp-suite-executor.ts` dispatches device MCP suite operations through policy and approval controls.
5. `packages/security/src/mcp-suite.ts` holds a separate Termalin parity catalog and scope metadata.
6. `apps/agent/src` contains the device-side runtime and actual adapters for commands, files, processes, browser, metrics, backups, sessions and tunnels.

## Persistence

The current database is SQLite/Drizzle, not a second ORM. Existing migrations include device metrics history, monitoring alerts, uptime checks, internal links, backup jobs/archives, interactive sessions, active tunnels, desktop sessions, MCP tool-suite tables, read-only database connections, vault-related controls, and MCP client trust metadata.

The inspected migrations do **not** demonstrate a complete normalized dynamic MCP registry for arbitrary remote servers, discovered tool versions, connector/device bindings, tool execution records and durable generic jobs. Existing domain-specific tables should be reused where appropriate rather than duplicated.

## Security observations

- Existing controls include workspace/user ownership, device pairing, policy checks, read-only mode, approval tokens, command/path restrictions, SSRF-aware URL validation, vault encryption helpers, output redaction and audit history.
- Skills install/uninstall are disabled in toolkit read-only mode.
- Skills uninstall is classified destructive in toolkit gateway metadata and API executor metadata; its current token scope is `files:write`, consistent with the existing scope vocabulary. Do not introduce a new scope without updating token issuance, authorization and migration paths together.
- Never expose private SSH credentials or vault secret values through tool discovery or execution output.
- The existence of policy code does not prove all runtime paths are covered; each new provider adapter must use the same enforcement boundary.

## Confirmed gaps and risks

1. Tool metadata is duplicated across toolkit index, API MCP handler, suite executor and parity catalog.
2. Agent and toolkit each implement Agent Skills operations, duplicating validation, remote fetch and filesystem logic.
3. The standalone toolkit currently builds its tool list from local static definitions; remote server discovery and persistent registry lifecycle are not evidenced.
4. The toolkit HTTP server implements a minimal JSON-RPC method surface; protocol lifecycle, negotiated version behavior, notifications and transport conformance need dedicated tests.
5. Existing database support is explicitly read-only for SQLite/PostgreSQL/MySQL introspection; do not label database writes, Redis or MongoDB as implemented.
6. Browser automation exists in the agent/browser adapter and browser container artifacts, but isolated multi-tenant browser runtime behavior must be verified end-to-end.
7. Several requested domains (desktop OS control, generic connector installation, arbitrary MCP server management, multi-agent leases/handover, deployment orchestration, TallyPrime) are not established as production-ready by inspected code.
8. Dashboard routes are not yet a complete catalog for all requested domains.

## Operational status and safety

This audit is source-based. No production environment was modified, no deployment was initiated, no production secrets were read, and no claim is made that remote hosts or browser containers are currently healthy. Branch protection remains unverified because the connected GitHub integration lacks repository administration access.

## Recommended implementation order

1. Introduce one canonical tool metadata/policy registry and parity tests.
2. Consolidate Agent Skills implementation behind one shared module and make install/update transactional.
3. Add persistent MCP server and discovered-tool registry using the existing Drizzle/SQLite layer.
4. Add authenticated server lifecycle, discovery refresh, schema validation and execution history.
5. Add generic execution/job lifecycle by reusing existing agent, session, backup and monitoring services.
6. Expose real availability and policy metadata in the existing admin dashboard.
7. Extend providers group-by-group only when backed by real adapters and integration tests.
