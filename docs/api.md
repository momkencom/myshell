# MyShell API and Protocol Contracts

**Status:** Design contract; the initial health endpoints and API runtime bootstrap are implemented. Management endpoints remain planned until implemented and tested.  
**Version prefix:** /v1

## 0. Implemented service endpoints

- GET /health/live — returns process liveness without depending on downstream services.
- GET /health/ready — returns readiness status and registered dependency checks. The foundation build currently registers only the application process; database readiness is added with persistence integration.

The API runtime uses NestJS with the Fastify adapter. Runtime configuration is validated at startup:
- NODE_ENV: development, test or production (default: development).
- HOST: bind address (default: 127.0.0.1).
- PORT: integer from 1 through 65535 (default: 3000).
- LOG_LEVEL: trace, debug, info, warn, error or fatal (default: info).

Logs are structured JSON through Pino. Authorization headers and token-like fields are redacted. Production deployment must explicitly set HOST to the appropriate container/network bind address.

## 1. API conventions
- JSON REST management API under /v1; OpenAPI is generated from runtime DTO/schema definitions.
- All tenant-owned routes derive organization scope from authenticated principal and selected authorized workspace. Never trust an organization ID supplied without membership validation.
- Consistent error envelope: code, message, requestId, details (safe validation details only).
- Pagination uses opaque cursor tokens; filtering/sorting use allowlisted fields.
- State-changing requests support Idempotency-Key where retry could duplicate work.
- Request IDs propagate to logs, task envelopes, relay messages and audit events.
- DTOs never include credential digests, raw tokens, private keys or unredacted command output.

## 2. Identity and organizations
- GET /v1/me — current principal and memberships.
- GET/POST /v1/organizations — list/create workspaces.
- GET/PATCH /v1/organizations/{organizationId} — read/update authorized organization.
- GET/POST /v1/organizations/{organizationId}/members — list/invite members.
- PATCH /v1/organizations/{organizationId}/members/{userId} — role/status update.
- DELETE /v1/organizations/{organizationId}/members/{userId} — revoke membership.
- POST /v1/organizations/{organizationId}/invitations/{token}/accept — accept invitation.
All membership changes are audited. Owner transfer is a dedicated operation, never a normal role patch.

## 3. Machine enrollment and lifecycle
- POST /v1/organizations/{organizationId}/enrollments — owner/admin creates one-time session; code returned once.
- POST /v1/agents/enroll — narrowly scoped unauthenticated exchange of session ID + pairing code + device public key + platform metadata.
- POST /v1/agents/heartbeat — authenticated agent heartbeat and capability digest.
- GET /v1/organizations/{organizationId}/machines — paginated inventory.
- GET /v1/machines/{machineId} — machine detail.
- PATCH /v1/machines/{machineId} — rename/tags/annotations.
- POST /v1/machines/{machineId}/revoke — immediate credential and session revocation.
- POST /v1/machines/{machineId}/credentials/rotate — issue replacement credential through one-time secure delivery.
Enrollment must use short expiry, attempt limits, IP/account rate limits, generic failure responses and atomic consume/create/audit transaction. Do not expose enrollment until these controls and PostgreSQL race tests pass.

## 4. Policies and approvals
- GET/PATCH /v1/machines/{machineId}/policy — read/update policy ceiling.
- GET /v1/approvals — list approvals visible to current principal.
- POST /v1/approvals/{approvalId}/decision — approve/deny exact action digest.
Approval binds organization, target machine, operation schema/version, canonical argument digest, policy revision, expiry and approver. It cannot be replayed for a different operation.

## 5. Operations and task lifecycle
- POST /v1/machines/{machineId}/tasks — submit typed operation; persists before acknowledgment.
- GET /v1/tasks/{taskId} — status and bounded result summary.
- POST /v1/tasks/{taskId}/cancel — request cancellation.
- GET /v1/machines/{machineId}/terminal-sessions — list authorized session metadata.
- POST /v1/machines/{machineId}/terminal-sessions — request interactive session.
- POST /v1/terminal-sessions/{sessionId}/input — bounded input frame.
- DELETE /v1/terminal-sessions/{sessionId} — close session.
- GET /v1/machines/{machineId}/files — safe directory listing under configured roots.
- POST /v1/machines/{machineId}/file-transfers — create bounded upload/download transfer.
- GET /v1/file-transfers/{transferId} — progress.
- POST /v1/file-transfers/{transferId}/cancel — cancellation.
- GET /v1/machines/{machineId}/metrics and /processes — authorized snapshots.

Task states: queued, dispatched, accepted, running, succeeded, failed, cancelled, expired, rejected, outcome_unknown, reconciled. A transport timeout is not proof of failure. Non-idempotent tasks are never blindly replayed.

## 6. MCP server registry
- GET/POST /v1/mcp/servers — list/register server.
- GET/PATCH/DELETE /v1/mcp/servers/{serverId} — inspect/update/disable.
- POST /v1/mcp/servers/{serverId}/discover — refresh capabilities.
- GET /v1/mcp/servers/{serverId}/capabilities — list discovered tools/resources/prompts.
- POST /v1/mcp/servers/{serverId}/health-check — explicit health probe.
- PUT /v1/mcp/servers/{serverId}/policy — manage grants and operation constraints.
Server configuration distinguishes stdio (agent-managed process), private HTTP endpoint (agent-side connection) and cloud HTTP endpoint (gateway-side connection). Secrets are secret references; never return secret material.

## 7. Workflows, audit and notifications
- GET/POST /v1/workflows; GET/PATCH/DELETE /v1/workflows/{workflowId}.
- POST /v1/workflows/{workflowId}/runs — manual run.
- GET /v1/workflow-runs/{runId}; POST /v1/workflow-runs/{runId}/cancel.
- GET /v1/audit-events — tenant-scoped, filtered, cursor-paginated append-only records.
- GET /v1/notifications; POST /v1/notifications/{id}/read.

## 8. Agent relay envelope
Every message includes protocolVersion, messageId, machineId, agentId, sequence, issuedAt, deadlineAt, correlationId and typed payload. Agent identity is authenticated at transport and bound to machine. Frames have maximum encoded size and schema version. Server-issued task envelope includes taskId, operationType, operationVersion, arguments, risk, policyRevision, approvalProof (when required), idempotencyKey and deadline. The agent independently validates identity, expiry, schema and local policy.

## 9. MCP gateway contract
- Endpoint: /mcp (Streamable HTTP, official SDK).
- Protected-resource metadata advertises the exact resource URI and authorization server metadata.
- Validate JWT signature, issuer, audience, expiry and scopes; reject ambiguous or missing identity claims.
- Tool discovery is filtered by current principal and grants.
- Every invocation repeats authorization and policy checks; discovery is not authorization.
- Input schema is strict and bounded. Tool output is bounded, redacted and treated as untrusted data.
- Propagate cancellation/deadline; map disconnected agent, timeout, denial and unknown outcome to distinct protocol-safe errors.
- Never expose raw agent credentials or local MCP endpoint addresses to unauthorized clients.

## 10. Error semantics
Use stable machine-readable codes: UNAUTHENTICATED, FORBIDDEN, TENANT_SCOPE_REQUIRED, NOT_FOUND, VALIDATION_FAILED, RATE_LIMITED, APPROVAL_REQUIRED, POLICY_DENIED, AGENT_OFFLINE, MCP_SERVER_UNAVAILABLE, DEADLINE_EXCEEDED, CANCELLED, OUTCOME_UNKNOWN and CONFLICT. Error messages must not disclose resource existence across tenant boundaries.
