# MyShell Implementation Roadmap

**Status:** Execution plan; phases close only with test evidence.

## Phase 0 — Architecture baseline
Inspect repository/environment; freeze domain boundaries, threat model, agent protocol and API contracts; record ADRs and platform capability targets. Acceptance: architecture reviewed and open questions/release gates visible.

## Phase 1 — Reproducible foundation
Repair workspace boundaries/scripts; establish lint, format, typecheck, unit, integration and build commands; CI with least privilege, SQLite schema validation and dependency/secret scanning; environment validation, health/readiness and structured logs. Acceptance: clean checkout passes CI with no committed secrets.

## Phase 2 — Identity, tenancy and authorization
OIDC integration and principal mapping; organizations, invitations, memberships, RBAC and fine-grained resource grants; session revocation and OAuth client registry; tenant-scoped repositories and PostgreSQL RLS. Acceptance: tenant-isolation and authz negative tests pass.

## Phase 3 — Enrollment and device control plane
Pairing-session API, rate limiting and attempt controls; credential rotation/revocation; heartbeat, capability registry and inventory; transactional outbox and durable task state. Acceptance: concurrent enrollment, rollback, duplicate and revoke tests pass.

## Phase 4 — Rust agent and relay
Versioned outbound protocol, authenticated WebSocket relay; Linux first, then Windows and macOS; local policy, telemetry, typed task dispatch; cancellation, deduplication, reconnect and outcome reconciliation. Acceptance: real-host and reconnect-chaos tests pass.

## Phase 5 — Safe remote operations
Read-only monitoring and process inventory; file operations with race-resistant path enforcement; interactive terminal with explicit policy, approvals and bounded streaming; destructive process/application actions only after approval model. Acceptance: injection, path traversal, output limit, timeout and audit tests pass.

## Phase 6 — Manual MCP connections
Support manually configured MCP service connections with encrypted credentials, endpoint/SSRF validation, dynamic `tools/list` discovery and refresh, per-connection allowed-tool controls, and authorized invocation through the existing service-connection path. Do not add a public MCP Gateway, Marketplace catalog, install lifecycle, or Agent distribution channel. Acceptance: transport interoperability, authorization, schema refresh, tenant isolation and audit tests pass.

## Phase 7 — Web console
Responsive React app and design system; auth, organization, machine, agent and MCP management; terminal/files/monitoring/process screens; policies, approvals, audit and notifications. Acceptance: every visible control is wired and Playwright critical journeys pass.

## Phase 8 — Automation and notifications
Versioned workflow definitions, schedules, triggers and step runner; durable retries, cancellation, idempotency and audit; in-app notifications and optional providers. Acceptance: crash/restart, duplicate trigger, retry and cancel tests pass.

## Phase 9 — Production hardening
Threat review, SAST, dependency/secret scans; load tests, rate limits, observability and backup/restore drill; platform matrix verified on native CI runners; runbooks and signed agent release/rollback. Acceptance: critical security tests pass and critical/high findings are mitigated.

## Phase 10 — Controlled release
Staging deploy, migration rehearsal, smoke tests and rollback rehearsal; explicit release approval, monitored rollout and post-deploy verification. Production is not enabled by merge alone.

## Scope constraints
Marketplace/catalog/install workflows, public MCP Gateway routing, Agent bundle distribution, and SSH-based Agent provisioning/repair are out of scope. Preserve the Agent runtime, outbound relay, enrollment/pairing/heartbeat, manual MCP service connections, browser-mcp container, and encrypted SSH connection records.

## Execution rules
Complete vertical slices, not disconnected scaffolds. Keep main releasable; use feature branches for substantial work. Never force-push or rewrite history. Commit after each validated phase. Capability status must distinguish tested, not fully tested, partial, planned and unsupported.
