# MyShell System Architecture

**Status:** Proposed architecture baseline  
**Decision:** Modular monolith control plane with independently deployed MCP gateway and Rust agent runtime.

## Context and constraints
MyShell connects untrusted external clients to customer-owned computers. Machines may be behind NAT and must not expose inbound ports. The cloud cannot weaken local device policy. Every operation must be attributable, authorized and auditable. A lost connection can make an operation outcome uncertain; the platform must not silently replay non-idempotent actions.

## System context
    Web users -> Web Console -> Control Plane API -> PostgreSQL
    AI / MCP clients -> MCP Gateway -> Control Plane authorization
    Control Plane API -> Transactional Outbox -> Workers -> Agent Relay
    Customer Agent <- outbound authenticated TLS/WebSocket -> Relay
    Customer Agent -> OS capability adapters
    Customer Agent <-> Local MCP servers
    MCP Gateway <-> explicitly configured cloud MCP endpoints
    OIDC identity provider <-> API and MCP Gateway

## Deployable building blocks
### Control plane API (NestJS modular monolith)
Owns identity mapping, organizations, memberships, authorization, machine registry, enrollments, policies, MCP registry, approvals, audit, workflows, notifications and administrative APIs. Domain modules communicate through application services and typed events, not direct cross-module table access.

### MCP gateway (TypeScript)
Implements official MCP Streamable HTTP transport using the official SDK. It authenticates MCP requests, derives principal context, resolves organization/resource grants, filters tool discovery and routes invocations. It does not own machine credentials or bypass authorization. A separate process provides isolation and independent scaling.

### Agent runtime (Rust)
Runs on customer-controlled machines. It initiates outbound authenticated TLS connections, maintains durable local identity, reports platform capabilities, accepts bounded typed operations, validates authorization context and applies local policy before OS access. It supervises configured local MCP subprocesses and private endpoint connections.

### Relay
Transport boundary for agent connections and correlated request/response frames. Initial implementation may be colocated with the API. It supports reconnect, heartbeat, bounded frames, deadlines, cancellation, backpressure and per-device concurrency limits.

### Web console
React + TypeScript SPA. Uses versioned REST APIs for management and WebSocket/SSE for live operation state. It never connects directly to agents or local MCP servers.

### Database and workers
Drizzle persistence over PostgreSQL in production. SQLite is supported for local workflows where dialect semantics permit; PostgreSQL remains mandatory for concurrency, locking, RLS and migration integration tests. Durable task delivery uses transactional outbox and leased workers. Redis is not required initially.

## Trust boundaries
1. Browser to API: authenticated user session, CSRF protection for cookie sessions, input validation.
2. MCP client to gateway: OAuth bearer validation, exact audience, scope, client identity and rate limits.
3. Gateway to API: service identity and explicit principal/resource context.
4. Cloud to agent: authenticated outbound channel, per-device credential, sequence/correlation IDs, deadlines and bounded frames.
5. Agent to OS: local policy, OS account permissions, path/symlink checks and typed process APIs.
6. Agent to MCP server: per-server isolation, executable/endpoint allowlists, bounded environment/output, no ambient credentials.
7. Tenant to tenant: organization-scoped queries and explicit resource-sharing grants.

## Operation lifecycle
    received -> authenticated -> authorized -> policy_checked
      -> approval_pending (if required) -> approved/denied
      -> dispatched -> running -> succeeded/failed/cancelled
      -> outcome_unknown (on transport loss) -> reconciled

Authorization and policy are re-evaluated immediately before dispatch and again on the device. Approval is separate from user intent and bound to the exact action. Only idempotent operations may be automatically retried after uncertain delivery.

## Data ownership
- Identity provider: credentials, MFA, login/recovery policy.
- Control plane: user mapping, organizations, memberships, grants, policy, machine records, task state, MCP registry, approvals and audit metadata.
- Agent: private machine identity, local policy ceiling, trust roots, local MCP configuration and short-lived task state.
- MCP server: its own application data; MyShell stores metadata and bounded invocation audit summaries.
- Telemetry: latest status plus time-series retention; do not retain raw high-frequency metrics indefinitely.

## Technology decisions
| Concern | Decision | Rationale |
|---|---|---|
| API | NestJS + Fastify + TypeScript | Modular boundaries, typed ecosystem, OpenAPI |
| MCP | Official TypeScript SDK + Streamable HTTP | Protocol conformance |
| Agent | Rust + Tokio | Deployable runtime, memory safety, async I/O |
| Web | React + Vite + TypeScript | Mature SPA ecosystem |
| UI | shadcn/ui + accessible primitives | Ownable, consistent components |
| Persistence | Drizzle; SQLite dev, PostgreSQL prod | Typed schema and local ergonomics |
| Durable work | PostgreSQL outbox + worker leases | No lost in-memory jobs |
| Realtime | WebSocket for relay; SSE/WS for UI | Bidirectional task and status streams |
| Validation | Zod at TS boundaries; Rust serde | Runtime schema validation |
| Tests | Vitest, PostgreSQL integration, Playwright, Rust tests | Layered evidence |

## Scaling strategy
Start with one control-plane deployment, one MCP gateway deployment, one worker pool and horizontally scalable relay connections. Split modules only when measured load or isolation requirements justify it. PostgreSQL is source of truth; connection presence is reconstructible and never the only copy of a queued task.

## Failure and recovery
- Agent disconnect: mark stale after missed heartbeats; expire tasks by deadline.
- Gateway restart: clients reconnect; durable task state remains in PostgreSQL.
- Worker crash: lease expires; reclaim idempotent work; uncertain non-idempotent work enters reconciliation.
- Duplicate delivery: task ID, idempotency key and agent-side deduplication.
- Database outage: reject new state-changing work; never acknowledge unpersisted tasks.
- MCP server failure: isolate process, mark unhealthy, stop dispatch and return typed errors.
- Agent update failure: retain previous signed release and rollback.
- Restore: restore PostgreSQL, verify schema and replay outbox only under idempotency constraints.

## Deployment topology
Development uses native Node.js/Rust tooling, local SQLite for fast tests and PostgreSQL integration service; Docker is not required for day-to-day development. Production uses TLS-terminated ingress, API, MCP gateway, workers, PostgreSQL and optional object storage for bounded file staging. Customer agents initiate outbound connections. No inbound device port is required.

## Invariants
- No arbitrary public port forwarding.
- No shell interpolation or command concatenation.
- Cloud policy cannot relax local device restrictions.
- No tool invocation without per-call authorization.
- No plaintext device credentials at rest.
- No raw MCP tool content treated as trusted instruction.
- No production exposure before release gates pass.
