# MyShell Threat Model

**Status:** Initial STRIDE-style review; revisit before every major release.

## Assets
User sessions and OAuth tokens; organization and machine identities; agent private keys; local MCP credentials; command/file access; approval decisions; task results; audit history; workflow definitions; telemetry; signed agent releases.

## Adversaries and assumptions
Threat actors include malicious authenticated users, compromised MCP clients, malicious tenant administrators, malicious/compromised MCP servers, attackers on untrusted networks, compromised customer machines and supply-chain attackers. Cloud, agent, browser and MCP servers are separate trust domains. Remote content is never a trusted instruction source.

## Threats and controls
| Threat | Required controls |
|---|---|
| Cross-tenant access | Tenant-scoped repositories, composite constraints, PostgreSQL RLS, negative integration tests |
| Stolen user/MCP token | Short TTL, audience/scope checks, provider refresh rotation, revocation, rate limits |
| Agent credential theft | Per-device identity, OS-protected key, rotation, revocation, limited scopes |
| Enrollment brute force | One-time short-lived code, HMAC digest, attempt cap, IP/account rate limits, generic errors |
| Replay/duplicate task | Signed envelope, sequence, expiry, nonce/task ID, idempotency and agent dedupe |
| Command injection | Typed schemas, argv execution, no shell interpolation, OS privilege boundaries |
| Path traversal/symlink race | Canonicalization plus handle-relative safe-open APIs and root allowlists |
| MCP prompt/tool injection | Untrusted metadata/results; explicit grants; schema validation; no instruction elevation |
| SSRF via MCP endpoint | Scheme/host/port allowlist, DNS/IP revalidation, block loopback/link-local/metadata by default |
| Secret exfiltration | Secret references, minimal environment, redaction, output caps, no secret audit payloads |
| Resource exhaustion | Tenant/device/client quotas, bounded frames/output/files, deadlines and concurrency caps |
| Unauthorized destructive action | Risk classes, exact-action approval digest, short expiry, reauthorization at execution |
| Malicious agent update | Signed manifests/artifacts, pinned signing keys, staged rollout and rollback |
| Audit tampering | Append-only app permissions, integrity export and restricted retention administration |

## Security invariants
1. Cloud authorization and local device policy are both mandatory; either may deny.
2. Organization scope comes from authenticated context, not user-controlled request fields.
3. Tools are authorized on every invocation, not only during discovery.
4. Approval binds action digest, target, policy revision and expiry.
5. No raw secrets, access tokens, private keys or unredacted terminal output enter ordinary logs.
6. MCP descriptions, resources and results are data, never platform instructions.
7. No public local endpoint or inbound device port is enabled by default.
8. Unknown protocol versions, schemas, policy states and operation types fail closed.
9. Production migrations and deployment require backup and rollback procedures.
10. Security tests are release gates.

## Verification plan
- Unit tests for policy and risk evaluation.
- API integration tests for tenant isolation, authorization, revocation and CSRF.
- PostgreSQL race tests for one-time enrollment and task leases.
- MCP conformance, malformed payload and per-tool authorization tests.
- Agent fuzz tests for frame parsing and operation schemas.
- OS integration tests for path traversal, symlink races, process limits and permissions.
- SSRF tests for loopback, private, link-local and metadata addresses, including DNS rebinding.
- Dependency, secret and SAST scans in CI.
- External penetration test before broad production availability.

## Residual risks
A compromised customer host can access data available to the local agent OS identity. Absolute containment requires OS sandboxing and host hardening. Capabilities requiring elevation need explicit installation consent. MCP outputs can contain malicious content; clients must distinguish data from trusted instructions.
