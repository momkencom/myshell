# MyShell Agent Runtime

## Existing components

The Node.js/TypeScript agent is in `apps/agent`. Its current modules cover CLI, client connection, runtime/service lifecycle, credentials, local discovery, commands/files, processes, browser, metrics, backup, tunnels and Agent Skills.

## Runtime design constraints

- Keep device identity bound to the existing pairing/enrollment lifecycle.
- Prefer authenticated outbound agent connectivity; do not expose private credentials to model-facing tools.
- Enforce command allowlists, blocked commands, allowed working paths and trust/approval gates on the device-side execution path.
- Redact output before persistence or return to the caller.
- Report capability availability from the running agent, not from a static target catalog.
- On shutdown, close sessions and tunnels cleanly; persist recoverable job/session state before exit where supported.

## Platform support

Do not infer Windows/macOS parity from the Node.js implementation alone. Each platform-specific capability requires an adapter and CI/runtime tests on that platform.

## Current gaps

Durable generic task recovery, lease-based multi-agent coordination and a uniform agent capability registry are not established as complete by the current source audit.
