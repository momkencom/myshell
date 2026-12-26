# MyShell MCP Architecture (Target)

## Principles

- Existing MyShell API, agent, toolkit, database, security package and dashboard remain the product boundary.
- No separate MCP Gateway, marketplace, agent distribution or SSH provisioning product.
- One canonical tool metadata contract governs names, schemas, aliases, provider binding, permissions, risk, idempotency, timeout and availability.
- Remote MCP tools are discovered from real connected servers and persisted; static built-in tools are registered through the same catalog interface.
- Tool discovery is not authorization. Every call re-checks tenant, connector, device, tool scope, risk and approval at execution time.
- Unsupported providers are omitted or reported unavailable; never synthesize successful results.

## Logical components

1. **MCP Server Registry** — workspace-scoped server identity, transport, endpoint reference, status and lifecycle.
2. **Discovery Service** — initialize handshake, protocol-version negotiation, tools/list, schema validation, refresh and health.
3. **Tool Catalog** — canonical normalized tool record with server/connector/device bindings and version history.
4. **Execution Dispatcher** — resolves the registered provider, validates arguments, authorizes, applies approvals/timeouts/idempotency, persists execution state and redacts output.
5. **Agent Runtime** — existing enrolled MyShell agent provides device-bound command, file, process, browser, session, metric and backup capabilities.
6. **Durable Job Layer** — persists long-running execution state and recovers queued/running work according to idempotency and provider recovery contracts.
7. **Admin UI** — displays only discovered/registered runtime records and their actual availability.

## Canonical tool record

`id, server_id, connector_id, device_id, name, description, input_schema, output_schema, version, status, permissions, risk, execution_timeout, discovered_at, created_at, updated_at`

The unique identity should be scoped to a server and normalized tool name (and device/connector binding where a server exposes per-device capabilities). Schema/version changes create a new tool version instead of silently overwriting history.

## Lifecycle

`registered -> connecting -> ready -> discovering -> ready/degraded -> disconnected/disabled`

Tool execution lifecycle:

`queued -> authorized -> running -> completed | failed | cancelled | timed_out`

All state transitions must be persisted and tenant-scoped. A retry must respect provider idempotency; non-idempotent commands must not be replayed automatically.

## Transport and protocol

Use the MCP SDK/protocol already compatible with the repository's dependency policy where possible. Support only transports actually implemented and tested. Negotiate protocol version during initialize, expose tools/list and tools/call, and test errors, notifications and session behavior for each supported transport. Do not claim support for an unimplemented transport.

## Security boundary

- Resolve server credentials from encrypted vault references, never from model-visible tool arguments or outputs.
- Validate remote endpoints against SSRF policy at registration and connection time.
- Validate discovered schemas and enforce request size, timeout and rate limits.
- Apply workspace isolation, connector/device allowlists, scopes, risk classification and approval checks on every call.
- Keep audit events redacted and avoid logging credentials, private keys, raw tokens or connection strings.

## Migration strategy

Extend the existing SQLite/Drizzle schema with reversible, additive migrations. Preserve existing domain tables and link them to registry/execution records rather than duplicating them. Add unique constraints and indexes for tenant/server/tool identity and execution lookup. Back up persistent data before any migration that changes existing records.

## Delivery gates

A capability is visible as ready only after provider discovery and health checks succeed. Code merge requires typecheck, unit/integration tests, build, security checks and human review. Production rollout remains a separate explicitly authorized action.


## Implemented remote registry slice

The first remote-provider slice is implemented in `apps/api/src/mcp/mcp-registry.service.ts` and `mcp-registry.controller.ts`:

- Workspace-scoped server registration/list/disable and manual refresh are available under `/v1/mcp/servers`.
- Streamable HTTP and legacy HTTP+SSE initialization negotiate supported protocol versions and persist paginated `tools/list` snapshots plus schema versions. Direct HTTP requests use DNS pinning, SSRF validation, redirect blocking and abort propagation.
- Discovered tools default to `enabled=false`, `risk=unknown`. Only an authenticated administrator can change tool policy. Write/destructive calls are gated by exact owner grants scoped to the server, tool version and risk; a queued write revalidates its grant immediately before dispatch.
- Enabled read-only tools are exposed by the primary MCP HTTP endpoint only to tokens with `connections:read`, using namespaced identifiers `myshell.remote_mcp.<server-id>.<tool-id>`. Dashboard execution supports synchronous calls and optional asynchronous queueing, status listing and cancellation.
- Provider output and audit payloads are bounded and passed through field-based and pattern-based secret redaction.

Async execution currently uses an in-process dispatcher, not a distributed durable worker queue. On API restart, queued/running records are marked failed and raw arguments are never replayed. Terminal state transitions and queued-work claims are atomic so late callbacks cannot overwrite cancellation. Async `stdio` execution and a distributed job broker remain out of scope.
