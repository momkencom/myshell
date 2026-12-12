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


## OAuth resource-server boundary
The MCP gateway validates signed JWT access tokens against a configured issuer and remote JWKS URL. It pins accepted algorithms (RS256, ES256, EdDSA), validates issuer, expiry and exact MCP audience, and requires the myshell:access scope. The SDK bearer gate returns RFC 9728 resource metadata challenges for unauthenticated clients.

The authorization server is not implemented in this repository yet. Use a dedicated OAuth 2.1 authorization server/identity provider to issue tokens; do not mint tokens inside the MCP gateway. Configure issuer, JWKS URL and audience through environment variables. HTTPS is mandatory except localhost development. Never expose the handler until this verifier is configured and mounted.
