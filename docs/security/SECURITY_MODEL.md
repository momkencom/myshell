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
- Only `enabled=true` plus `risk=read` is currently executable. Attempts to enable write/destructive remote tools fail closed with `remote-write-tools-require-approval-workflow` until approval integration is implemented.
- The primary MCP endpoint exposes these remote tools only when the client token has `connections:read`. The call path re-checks workspace ownership, server readiness, tool status and policy.
- Remote provider descriptions are untrusted data. Provider credentials are not resolved yet; a server with `credentialRef` cannot refresh or execute.
- Output redaction covers known secret-bearing field names and common token/credential patterns. It is defense in depth, not a guarantee that arbitrary provider text contains no sensitive information.
