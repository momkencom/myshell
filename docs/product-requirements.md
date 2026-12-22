# MyShell Product Requirements Specification

**Status:** Architecture baseline — proposed for review  
**Version:** 1.0

## Product statement
MyShell is a cloud-hosted, tenant-aware remote operations platform. Customer-controlled machines establish authenticated outbound connections to MyShell. Authorized users and AI clients can discover and operate only resources permitted by identity, organization policy, device-local policy and explicit approval rules.

MyShell is not a general-purpose remote shell proxy. It is a policy-enforced control plane with auditable operations and safe defaults.

## Goals
- Manage multiple organizations, users, machines, agents and manually configured MCP service connections.
- Enroll machines without inbound ports on customer networks.
- Provide secure inventory, monitoring, file operations, process inspection and interactive terminal access where supported.
- Connect manually configured MCP endpoints, including private-network endpoints reached through an enrolled device tunnel or approved direct HTTP transport.
- Discover and invoke tools on each configured MCP connection through authenticated MyShell APIs; no public federated MCP Gateway endpoint is part of this product scope.
- Apply the same authorization and audit controls to web, REST, agent and MCP entry points.
- Recover safely from network partitions, retries, agent restarts and ambiguous execution outcomes.
- Provide documented, test-evidenced platform-specific capabilities.

## Non-goals for initial production
- Public arbitrary TCP tunneling or a general VPN.
- Unrestricted root/Administrator execution.
- Automatic application installation, removal or upgrades.
- Guaranteed feature parity across Linux, Windows, macOS and Android.
- Multi-region active-active operation before single-region reliability is proven.
- Running arbitrary user MCP servers inside the MyShell control plane.

## Personas
- Personal owner: controls a personal workspace and its machines.
- Organization owner: manages settings, members, policies and all resources.
- Organization admin: manages delegated resources and members.
- Operator: performs permitted operational tasks on assigned machines.
- Auditor: reads inventory, policy and audit history without execution privileges.
- MCP client: registered OAuth client acting within granted user and organization scopes.
- Device agent: machine identity, not a human user; it executes only server-issued, locally validated work.

RBAC roles are presets. Fine-grained permissions consider organization, ownership, assignment, operation risk and policy.

## Functional requirements

### Identity and tenancy
- Authenticate through an OIDC-compatible identity provider; validate issuer, audience, signature, expiry and nonce/state as applicable.
- Support account lifecycle, recovery, MFA and session revocation through the configured identity provider.
- Maintain MyShell profiles, workspaces, organizations, memberships, invitations, roles and resource assignments.
- Enforce tenant scoping in every repository query and authorization decision.
- Register OAuth clients and grant/revoke access through a standards-compliant authorization server integration.

### Machines and agents
- Create short-lived, one-time enrollment sessions with rate limits and attempt caps.
- Bind a device to one organization and a cryptographic device identity.
- Store only credential digests server-side; keep private keys in OS-protected storage.
- Support rotation, revocation, re-enrollment and agent version/capability reporting.
- Use outbound TLS connections with heartbeats, bounded reconnect backoff and server-side liveness detection.
- Report unavailable capabilities distinctly from zero-valued metrics.

### Remote operations
- Use typed operation requests, never arbitrary shell string concatenation.
- Enforce server authorization and device-local policy before every operation.
- Classify operations as read-only, low-risk modification, sensitive modification or privileged/destructive.
- Support cancellation, deadlines, output limits, idempotency and an explicit unknown-outcome state.
- Keep raw terminal output out of durable audit logs by default.

### MCP
- Support manually configured HTTP MCP service connections over direct HTTP or an enrolled device tunnel.
- Store endpoint, transport, encrypted credentials, health, discovered tool schemas and per-connection allowed-tool policy.
- Never expose a local endpoint publicly by default.
- Treat MCP metadata, tool descriptions, resources, prompts and results as untrusted.
- Discover tools dynamically, validate schemas and re-check authorization on every invocation.
- Preserve cancellation and timeout semantics across service invocation, relay and agent boundaries.

### Web console
Provide responsive, accessible views for overview, organizations, members, machines, Agents, manual MCP connections, terminal, files, monitoring, processes, workflows, policies, approvals, audit, notifications and settings. Every visible control must call a real API or be disabled with an explanation. Show operation target, actor, approval state and audit reference. Support themes and localization-ready message catalogs.

### Workflows and notifications
Persist workflow definitions and execution state. Support manual, scheduled and event-triggered workflows with conditional steps, bounded retries, cancellation and per-step authorization. Use durable scheduling and database-backed outbox/worker leases. Notify users about disconnections, failures, approvals, health events and workflow completion.

## Quality attributes
- Security: fail closed; least privilege; defense in depth; no secrets in logs.
- Reliability: durable task acceptance; idempotent transitions; bounded retry; explicit unknown outcome.
- Tenant isolation: organization ID comes from authenticated context, not request body alone.
- Performance: initial p95 target under 300 ms for management reads; streaming measured separately.
- Scalability: single-instance SQLite for the current Development foundation; PostgreSQL becomes a separately reviewed requirement only if multi-instance scale is introduced.
- Operability: structured logs, correlation IDs, metrics, readiness/liveness and backup/restore drills.
- Accessibility: WCAG 2.2 AA target for primary journeys.
- Portability: OS adapters isolate platform behavior; unsupported capabilities are explicit.
- Maintainability: modular monolith, strict boundaries, typed contracts and automated migrations.

## Initial SLO targets
- Control-plane availability: 99.5% monthly initial target.
- Durable task acceptance: 99.9% of accepted requests persisted before acknowledgment.
- Agent offline detection: configurable; default after three missed heartbeat windows.
- No operation is reported successful unless its terminal result is durably recorded.
These are design targets, not current service claims.

## Acceptance criteria
A feature is complete only when its API/UI/agent behavior is implemented end-to-end; authorization and tenant-isolation tests cover allowed and denied cases; timeout/retry/cancellation behavior is tested; audit records identify actor, organization, target, action, decision and correlation ID without secret payloads; docs reflect actual behavior; and CI/build/integration tests pass.

## Capability baseline
| Capability | Status | Evidence required |
|---|---|---|
| MCP read-only handler | Implemented, limited | Interoperability and mounted-auth tests |
| OAuth JWT resource validation | Implemented, limited | Provider integration and adversarial tests |
| Pairing code primitives | Implemented | Concurrent PostgreSQL integration and API tests |
| Device policy primitives | Implemented | Agent-side enforcement tests |
| Lexical path policy | Implemented | Symlink/TOCTOU adapter tests |
| API, dashboard and agent runtime | Scaffold/partial | Vertical-slice end-to-end evidence |
| Durable relay and task dispatch | Planned | Partition/replay/recovery tests |
| MCP registry and routing | Planned | Local/cloud server integration tests |
| Terminal, files and process operations | Planned | Platform integration and security tests |
| Workflow engine | Planned | Durable retry/cancel/scheduler tests |
| Production operations | Not ready | Release gates and recovery drill |
