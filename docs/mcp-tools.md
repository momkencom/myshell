# MCP Tool Contract

Transport: Streamable HTTP at /mcp using the official TypeScript SDK v2 (@modelcontextprotocol/server). The current gateway is an in-process Fetch handler factory; it is not bound to a public network listener.

## Implemented tools
- myshell_status: read-only service capabilities and release phase.
- security_policy_preview: evaluates a proposed operation against the immutable default policy (read-only, shell disabled). Preview only; it cannot execute operations or change policy.

## Planned tool groups
- devices_*: list, inspect, pair and revoke devices.
- terminal_*: disabled by default; bounded command execution only after policy enablement.
- files_*: scoped listing and reads; writes require approval and allowed paths.
- processes_*: inspect processes; termination is high risk.
- jobs_*: create, inspect and cancel bounded jobs.
- browser_* and desktop_*: opt-in capabilities, separately permissioned.
- security_*: inspect policy and audit history; policy relaxation requires owner approval.
- transfer_*: bounded, integrity-checked transfers.

## Contract requirements
Schemas must be closed, bounded, documented and validated. Responses are size-limited and redacted. Long-running actions return job IDs. Destructive tools must not be registered when approval infrastructure is unavailable.

## Current limitations
OAuth authentication, tenant authorization, device relay and persistent sessions are not implemented yet. The handler must remain behind an authenticated API gateway before any network exposure. Do not connect real devices or deploy this endpoint to production.


## OAuth protection
The MCP package now includes a fetch-handler wrapper using the SDK bearer-auth gate. It validates configured issuer/JWKS/audience JWTs and requires the myshell:access scope. Missing/invalid tokens receive 401; insufficient scope receives 403. The protected-resource metadata URL is included in the challenge.

The OAuth authorization server itself is intentionally external and not yet implemented. Do not expose the unprotected createMyShellMcpHandler() directly. Before network hosting, construct the JWT verifier from trusted environment configuration and mount protectMcpHandler() behind HTTPS.
