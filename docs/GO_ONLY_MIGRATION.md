# Go-only migration

## Objective

Replace every TypeScript/JavaScript implementation and Node.js runtime in MyShell with Go. This includes the API and MCP services, OAuth and authentication, persistence and migrations, the web console, the admin console, agents/tooling, build scripts, containers, and CI. The target repository must not require Node.js, npm, pnpm, TypeScript, React, or Next.js at build or runtime.

This is a behavior-preserving rewrite, not a source-file deletion exercise. Existing production behavior and externally visible HTTP, WebSocket, MCP, OAuth, and agent protocols remain compatible unless a versioned migration is explicitly documented.

## Branching and safety

- Migration branch: `chore/go-only-full-rewrite`.
- Based on the security-hardening work in `fix/security-hardening-p0`.
- `main` is not modified.
- Do not delete or disable a TypeScript subsystem until its Go replacement passes parity and integration tests.
- Do not merge or deploy without explicit approval.
- Never read, copy, print, or commit secrets.

## Target architecture

| Existing subsystem | Go target |
|---|---|
| `apps/api` (NestJS/Express controllers, services, guards) | `apps/server` Go HTTP service, explicit packages for auth, OAuth, devices, approvals, audit, policies, jobs, subscriptions, vault, admin and MCP |
| `apps/mcp-toolkit` | Go MCP server/tool registry and transport |
| `apps/agent-go` | Canonical agent implementation; consolidate duplicate legacy agent behavior here |
| `packages/contracts` | Versioned Go protocol/domain types, JSON schemas and compatibility fixtures |
| `packages/security` | Go policy engine, approval model, origin/rate-limit controls, redaction and path policy |
| `packages/relay` | Go relay/client and transport packages |
| `packages/database` | Go repositories, SQL migrations and database integration tests |
| `apps/web`, `apps/admin` | Go-served HTML templates and static assets; progressively replace client-side application logic with server-rendered pages and small progressive-enhancement assets |
| root scripts and Node workspace | Go commands, Makefile and shell scripts only where needed |
| Node-based CI | Go toolchain, formatting, vet, tests, race checks and build matrix |

## Required migration phases

### 0. Inventory and contract freeze
- Inventory every tracked JS/TS/TSX/JSX file, package manifest, runtime entrypoint, build script, workflow, deployment file and database migration.
- Capture current HTTP routes, request/response examples, OAuth metadata/scopes, MCP tool schemas/annotations, WebSocket messages, database schema and UI workflows as compatibility fixtures.
- Record all current tests and classify each as unit, integration, contract, security or browser/UI.

### 1. Go platform foundation
- Establish Go module/workspace boundaries, configuration, structured logging, graceful shutdown, health/readiness endpoints and dependency injection.
- Add reproducible Makefile targets and Go-only CI.
- Add API contract fixtures and a compatibility test harness before moving behavior.

### 2. Persistence and domain services
- Port SQLite and any supported MySQL/PostgreSQL adapters, migrations, transactions, repositories and backup/restore.
- Preserve migration history and prove upgrade from a copy of a pre-migration database.
- Port domain services and admin operations with transaction and authorization parity.

### 3. Security, identity and device lifecycle
- Port local auth, sessions, setup keys, WebAuthn/social auth integrations, OAuth authorization/token/resource metadata, device enrollment, verification, liveness, pairing and rate limits.
- Enforce PKCE S256 and reject unsupported OAuth scopes.
- Preserve least privilege, approval hierarchy, audit events, origin validation and secret redaction.
- Add negative tests for privilege escalation, replay, malformed tokens, cross-origin requests and read-only bypasses.

### 4. MCP, relay and agent orchestration
- Port MCP HTTP/stdio transports, tool registry, annotations, executor, plugin lifecycle, tunnel broker, backup/monitoring runners and remote file operations.
- Make `apps/agent-go` the single agent implementation and remove the legacy TypeScript agent only after parity.
- Keep command execution argv-based (no implicit shell), fail closed on unknown risk, and retain approval requirements for privileged operations.
- Fix and test the backup-prune payload/path contract end-to-end.

### 5. Web and admin applications
- Rebuild all user and admin workflows using Go server-rendered templates and static assets.
- Preserve accessibility, responsive behavior, session security, CSRF protections, SSE/reconnect behavior, and authorization boundaries.
- Add browser-level smoke tests against the Go-served applications.
- No TypeScript/JavaScript application runtime remains in the target.

### 6. Cutover and removal
- Run old and new implementations against the same sanitized fixtures and compare contract outputs.
- Perform database upgrade/rollback rehearsals and staged deployment validation.
- Remove Node manifests, lockfiles, TS configs, TS/JS source, Next/Nest/React dependencies and Node-specific CI only after all parity gates pass.
- Verify repository-wide that no runtime/build dependency on Node or TypeScript remains.

## Non-negotiable security acceptance criteria

- Path confinement must address symlink traversal and TOCTOU, not only lexical path checks.
- Read-only mode must reject every mutating operation at the execution boundary.
- Server-provided risk metadata cannot lower local minimum risk.
- Unknown tools, risk levels, policy modes and OAuth scopes fail closed.
- Privileged operations require owner approval; higher risk inherits lower-level approval requirements.
- HTTP proxy method and header handling must be explicit and tested.
- Secrets are never logged or included in test fixtures.

## Verification gates

Each phase must pass:
- `gofmt -w` and a clean `gofmt -l` check.
- `go vet ./...`.
- `go test ./...`, including integration and contract tests.
- `go test -race ./...` for concurrency-sensitive packages.
- Build for supported target operating systems/architectures.
- Security regression tests and API/MCP/OAuth compatibility fixtures.
- UI smoke tests for all critical user and administrator journeys.

Final completion additionally requires:
- No `.ts`, `.tsx`, `.js`, or `.jsx` source/config files remain (excluding any explicitly approved immutable third-party assets, if unavoidable).
- No package.json, pnpm/npm lockfile, tsconfig, Node.js runtime, or Next/Nest/React build dependency remains.
- Deployment and operational documentation describe the Go-only runtime.
- A reviewed pull request and explicit user approval before merge.
