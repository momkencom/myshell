# Security Model

- New workspaces and device enrollments use full-trust Level 5 by default; pairing and device credential authentication remain required.
- No root or Administrator execution by default.
- Deny unknown tools, arguments, policy states and authorization contexts.
- Cloud cannot relax the local policy ceiling.
- Pairing codes are short-lived, one-time and rate-limited.
- Per-device credentials are revocable and stored hashed or in OS secret storage.
- TLS for all network paths; strict tenant isolation. The Agent client permits plaintext WebSocket only for localhost development endpoints.
- Restricted device policies enforce configured approval requirements. Full mode removes default approval prompts but does not bypass unknown-tool denial, disabled-shell checks, blocked commands, configured path restrictions, tenant binding, transport validation, or SSRF protections. The Agent transport does not trust a cloud-supplied `approvalGranted` boolean.
- Bound command duration, output and resources; never interpolate untrusted shell strings.
- SSH command output is redacted and bounded before persistence; do not log raw SSH credentials or passphrases.

Release gates: threat-model review, dependency and secret scanning, SAST, authorization and cross-tenant tests, protocol fuzzing, integration tests and independent penetration testing.
- Agent filesystem operations resolve the deepest existing path ancestor through the OS realpath API before enforcing the canonical allowlist, preventing ordinary symlink escapes. This is not a complete defense against concurrent filesystem mutation (TOCTOU); production write operations still require race-safe descriptor-relative enforcement or an OS sandbox.
- Agent WebSocket envelopes are validated against a fixed tool allowlist, device binding, finite bounded expiry, and per-field size limits before dispatch to the local runtime.
