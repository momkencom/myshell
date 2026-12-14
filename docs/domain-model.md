# MyShell Domain Model and Persistence Design

**Status:** Proposed logical model; physical schema evolves through reviewed migrations.

## Identity and tenancy
- User: stable MyShell principal mapped to external OIDC subject; unique by issuer and subject.
- Organization: tenant boundary; slug unique within platform or owner namespace.
- Membership: user/organization relationship with role, status and invitation timestamps.
- Role and Permission: built-in role presets plus explicit grants.
- Session: console session metadata, expiry and revocation; credential material remains provider-managed.
- OAuthClient: registered MCP client, redirect allowlist, allowed grants/scopes, consent and revocation.
- ApiCredential: hashed, scoped, expiring and revocable service credential.

## Machine and agent
- Machine: organization-owned host identity, display name, platform, status, inventory, tags and lifecycle timestamps.
- Agent: runtime instance/version/capabilities attached to one machine; multiple channels need not create duplicate machine identities.
- EnrollmentSession: one-time digest, expiry, attempt counter, creator, organization and consumed timestamp.
- AgentCredential: device-bound digest, version, expiry, last use and revocation.
- AgentCapability: normalized capability key, version, support state and platform evidence.
- MachineGroup and MachineGroupMember: organization-scoped grouping.
- MachinePolicy: local policy ceiling, allowed roots, operation classes, approvals and revision.
- MachineTelemetry: current snapshot and sampled metrics with retention/partition policy.

## Operations
- Task: durable request identity, tenant, actor, machine, operation type, schema version, risk, idempotency key, deadline and status.
- TaskAttempt: delivery attempt, agent, lease, start/end, transport result and reconciliation state.
- TaskResult: bounded structured result, digest, redaction state and expiry; raw terminal stream is not retained by default.
- TerminalSession: authorized interactive session metadata, owner, machine, shell kind, start/end and idle timeout.
- FileTransfer: source/destination, direction, size, digest, progress, status, cancellation and expiry.
- ApprovalRequest: action digest, actor, target, requested scope, approver, decision and expiry.
- AuditEvent: append-only event with tenant, actor, target, action, decision, risk, correlation ID, timestamps and redacted metadata.

## MCP
- McpServer: tenant, optional owner machine, name, transport, endpoint or local process configuration reference, version, status and policy.
- McpServerCredentialRef: secret-store reference, never raw secret in normal metadata.
- McpServerCapability: tool/resource/prompt metadata with schema digest, server version and discovery timestamp.
- McpClientGrant: OAuth client/user/org/resource grant with scopes and expiry.
- McpInvocation: caller, server, tool, schema version, action digest, authorization decision, timing, outcome and bounded summary.
- McpConnection: runtime session metadata, transport, health and last activity; socket state is not source of truth.

## Workflows
- Workflow: tenant-owned versioned definition, enabled state and trigger configuration.
- WorkflowVersion: immutable published definition and schema version.
- WorkflowRun: durable run state, trigger, actor, idempotency key and timestamps.
- WorkflowStepRun: step state, attempt count, deadline, output reference and error code.
- Schedule: timezone-aware schedule and next-run cursor.
- Notification: recipient, channel, event, delivery state, retry and expiry.

## Relational constraints
- Every tenant-owned row carries organization_id directly or through a parent relation with enforced tenant-scoped joins.
- Composite foreign keys should include organization_id for high-risk cross-tenant relations.
- Unique constraints include tenant scope where identifiers are tenant-local.
- Authorization never relies on UUID secrecy.
- Credential and pairing digests are unique and never selected into user-facing DTOs.
- Idempotency keys are unique per organization and operation scope.
- Approval binds a canonical digest of action, target and policy revision.
- Audit rows are append-only for application roles; retention/export is separately controlled.
- Revocation is immediate; soft deletion preserves audit continuity where required.

## Indexing and retention
- Tenant list indexes begin with organization_id, then status/created_at.
- Device heartbeat indexes support online/offline sweeps.
- Task indexes support organization/status/created_at, device/status and lease expiry.
- Audit indexes support organization/created_at and target lookup.
- MCP discovery cache keys include server ID and schema digest.
- High-volume telemetry is partitioned or moved to time-series/object storage when justified. Initial configurable defaults: 30 days sampled metrics and 365 days audit metadata, subject to contract and legal review.
- File staging uses expiring object storage or bounded streaming; database stores metadata and digest, not file bytes.

## Persistence implementation
The current single-instance Development implementation uses SQLite through Drizzle and better-sqlite3. SQLite is appropriate for this deployment boundary but is single-writer and does not provide PostgreSQL RLS. If the product moves to multi-instance operation, design and test a separate PostgreSQL migration path before scaling out; do not treat SQLite as equivalent for distributed locking or RLS.
