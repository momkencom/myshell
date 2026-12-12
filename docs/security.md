# Security Model

- Read-only mode on enrollment; shell disabled by default.
- No root or Administrator execution by default.
- Deny unknown tools, arguments, policy states and authorization contexts.
- Cloud cannot relax the local policy ceiling.
- Pairing codes are short-lived, one-time and rate-limited.
- Per-device credentials are revocable and stored hashed or in OS secret storage.
- TLS for all network paths; strict tenant isolation.
- Destructive, privileged and broad filesystem actions require explicit approval.
- Bound command duration, output and resources; never interpolate untrusted shell strings.
- Do not persist raw terminal output by default; redact secrets from logs.

Release gates: threat-model review, dependency and secret scanning, SAST, authorization and cross-tenant tests, protocol fuzzing, integration tests and independent penetration testing.
