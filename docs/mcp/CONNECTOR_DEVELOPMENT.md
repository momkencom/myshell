# Connector Development

## Current integration points

- Device-bound capabilities are implemented in the existing MyShell Agent and dispatched by the API MCP suite.
- Built-in standalone MCP tools live under `apps/mcp-toolkit/src/tools` and are aggregated by `apps/mcp-toolkit/src/index.ts`.
- API-side MCP protocol and authorization metadata live under `apps/api/src/mcp`.
- Shared authorization, approval, pairing and redaction primitives live in `packages/security`.

## Required connector contract

A connector implementation must declare stable identity, provider/version, supported transport, connection lifecycle, discovery method, tool schemas, credential reference, health probe, timeout limits and cleanup behavior.

Each discovered tool must be bound to its workspace and its server/connector/device. Discovery metadata must never contain credential values.

## Adding a connector safely

1. Reuse an existing API/agent/toolkit module before adding a new package.
2. Validate endpoint schemes and resolve DNS/IP using the existing SSRF policy.
3. Store credentials only as encrypted Vault references.
4. Perform MCP initialize and tools/list against the actual provider.
5. Validate schemas and reject malformed or oversized definitions.
6. Register tools idempotently; preserve prior version metadata.
7. Re-authorize every tools/call invocation against current workspace, connector, device, scope, risk and approval state.
8. Add contract tests for connect, discovery, refresh, disconnect, provider failure and call errors.

## Availability rule

A connector is unavailable until a real adapter and tests exist. Never add a placeholder that returns success.
