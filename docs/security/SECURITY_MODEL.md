# MyShell Security Model

## Existing controls

The repository includes workspace/user ownership checks, device pairing, policy evaluation, approval tokens, read-only mode, path confinement, SSRF-aware URL validation, encrypted Vault helpers, redaction and audit events.

## Mandatory execution checks

Every tool invocation must enforce, in order:

1. Authenticated principal and active workspace.
2. Server/connector ownership and enabled state.
3. Device ownership, pairing and online/capability state when device-bound.
4. Tool-level scope and per-tool/device allow/deny policy.
5. Schema and argument validation.
6. Risk classification and explicit approval for destructive/high-risk actions.
7. Timeout, rate limit, idempotency and cancellation rules.
8. Output redaction and audit persistence.

Tool discovery is descriptive only; it never grants permission.

## Secrets

Store credentials as encrypted references. Never return private SSH keys, bearer tokens, raw Vault values or database connection strings to model-visible tool output. Log access metadata without secret material.

## High-risk operations

Filesystem deletion, database writes/restores, SSH key revocation, privileged shell, firewall changes, container deletion and production deployments require explicit policy authorization and approval. Production deployment remains disabled unless separately authorized.

## Review note

Keep the existing scope vocabulary consistent across token issuance, registry metadata, API dispatch and toolkit checks. Do not create a new scope name in only one layer.


## Remote MCP execution policy

- A discovered tool is disabled by default and carries `risk=unknown`; discovery never enables it.
- Changing a discovered tool policy requires `AdminSessionGuard` and an explicit `read`, `write` or `destructive` classification.
- Discovered tools remain disabled by default. Explicitly enabled `risk=read` tools execute directly; enabled `write` and `destructive` tools require an owner approval request or an active grant scoped to that exact server, tool, risk, and discovered schema version. A server must be linked to a device owned by the same workspace to create approval requests. Unknown-risk tools remain non-executable.
- The primary MCP endpoint exposes read tools to tokens with `connections:read`; write/destructive tools additionally require `connections:execute`. The call path re-checks workspace ownership, server readiness, tool status, risk, schema version, argument schema, and policy. Approval payloads are redacted before persistence; requests containing detected secrets fail closed. Destructive approvals are always one-shot.
- Remote provider descriptions are untrusted data. Server `credentialRef` values are resolved through the owner-scoped Vault resolver at request time; credential values are never persisted in registry rows or returned to clients.
- Output redaction covers known secret-bearing field names and common token/credential patterns. It is defense in depth, not a guarantee that arbitrary provider text contains no sensitive information.
