# Security Model

- Read-only mode on enrollment; shell disabled by default.
- No root or Administrator execution by default.
- Deny unknown tools, arguments, policy states and authorization contexts.
- Cloud cannot relax the local policy ceiling.
- Pairing codes are short-lived, one-time and rate-limited.
- Per-device credentials are revocable and stored hashed or in OS secret storage.
- TLS for all network paths; strict tenant isolation. The Agent client permits plaintext WebSocket only for localhost development endpoints.
- Restricted device policies enforce their configured approval requirements; Full device policy suppresses and cancels pending approval requests by explicit owner choice. Full mode does not bypass unknown-risk denial, shell-disabled checks, blocked commands, command/path allowlists, tenant binding, transport validation, or SSRF protections. The Agent transport does not trust a cloud-supplied `approvalGranted` boolean; approval-gated operations outside Full mode remain denied until a locally verifiable approval proof is implemented.
- Bound command duration, output and resources; never interpolate untrusted shell strings.
- Do not persist raw terminal output by default; redact secrets from logs.

Release gates: threat-model review, dependency and secret scanning, SAST, authorization and cross-tenant tests, protocol fuzzing, integration tests and independent penetration testing.
- Agent filesystem operations resolve the deepest existing path ancestor through the OS realpath API before enforcing the canonical allowlist, preventing ordinary symlink escapes. This is not a complete defense against concurrent filesystem mutation (TOCTOU); production write operations still require race-safe descriptor-relative enforcement or an OS sandbox.
- Agent WebSocket envelopes are validated against a fixed tool allowlist, device binding, finite bounded expiry, and per-field size limits before dispatch to the local runtime.
