# Go connector agent consolidation

## Objective

Keep the MyShell application architecture and existing TypeScript/JavaScript stack unchanged. This work is limited to the device-side connector agent: make `apps/agent-go` the only supported and shipped connector agent, and retire the legacy TypeScript implementation in `apps/agent`.

The API, MCP gateway/toolkit, OAuth/authentication, database layer, web dashboard, admin portal, shared TypeScript contracts, Node.js runtime, package manifests, and existing frontend/backend build tooling remain in their current languages and frameworks.

## Scope

### Keep unchanged

- `apps/api` and its TypeScript/NestJS services.
- `apps/web` and `apps/admin` (Next.js/React/TypeScript).
- `apps/mcp-toolkit` and MCP server-side TypeScript implementation.
- `packages/contracts`, `packages/database`, `packages/relay`, and other shared TypeScript packages.
- Root Node.js/pnpm workspace, lockfiles, TypeScript configuration, CI and deployment tooling, except for targeted connector-agent commands/build wiring.
- Existing HTTP, WebSocket, MCP, OAuth, enrollment and device-management contracts.

### Change

- Canonical connector-agent source and binary: `apps/agent-go`.
- Remove the legacy TypeScript connector-agent implementation under `apps/agent` after feature and protocol parity is verified.
- Remove or redirect only agent-specific scripts, installers, release packaging, service definitions, docs and CI jobs that build or publish the legacy TypeScript agent.
- Ensure install, upgrade, pairing, health, telemetry, discovery, command execution and relay flows target the Go agent only.
- Preserve the current API and UI contracts; update only references that identify or launch the connector agent.

## Migration sequence

1. Inventory every legacy agent capability, CLI command, configuration key, environment variable, persisted state format, installer/service behavior, relay message and API endpoint.
2. Map each capability to `apps/agent-go`; add missing Go behavior and compatibility tests before removing the TypeScript implementation.
3. Verify enrollment/pairing, authentication, reconnect/backoff, heartbeat, telemetry, local discovery, MCP asset reporting, command execution, file/process/browser operations, backups, tunnels, updater and clean shutdown on supported platforms.
4. Switch root scripts, API release/installer paths, deployment assets and CI to build/package/test `apps/agent-go` as the sole connector agent.
5. Remove `apps/agent` and stale agent-only dependencies/references. Do not remove shared Node/TypeScript dependencies still used by the API, MCP toolkit, web, admin or packages.
6. Run Go tests (including race tests), existing TypeScript typecheck/tests/build, API/agent integration tests, installer smoke tests and protocol compatibility tests.

## Security and compatibility gates

- Preserve device-side command allowlists, blocked commands, path confinement, read-only enforcement, local risk floors and approval gates.
- Unknown operations and risk levels fail closed.
- Keep command execution argv-based; do not introduce implicit shell execution.
- Preserve secret redaction, audit behavior, authenticated outbound relay and clean tunnel/session shutdown.
- Verify the Go agent cannot be downgraded or bypassed by server-supplied policy.
- Keep all externally visible API, MCP, OAuth and WebSocket contracts compatible.

## Completion criteria

- `apps/agent-go` is the only connector-agent implementation built, packaged, installed, upgraded and documented as supported.
- No runtime, script, release artifact, service unit, workflow or docs path launches or publishes `apps/agent`.
- All capabilities in the legacy agent inventory have Go parity or are explicitly documented as unsupported with approval.
- Existing TypeScript/JavaScript application code and Node.js dependencies remain wherever used by non-agent subsystems.
- CI passes Go agent tests, existing application tests/typecheck/build and end-to-end connector-agent integration tests.
- Changes remain in a reviewable PR; no merge or deployment without explicit approval.
