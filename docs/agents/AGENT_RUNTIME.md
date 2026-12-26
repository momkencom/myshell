# MyShell Connector Agent Runtime

## Canonical implementation

`apps/agent-go` is the canonical device-side connector agent. The root `pnpm agent` command launches this Go implementation. New agent features, fixes, releases, installers and service integrations must target this implementation only.

The legacy TypeScript implementation in `apps/agent` is being retired. It must not be used for new development, published as an installer/release, or selected by runtime scripts. Its source is retained temporarily only as a migration reference until the Go capability and protocol parity gates are complete.

## Existing Go components

- CLI and lifecycle: `apps/agent-go/cmd/myshell-agent`
- Configuration, credentials and local policy: `internal/config`
- Device verification and enrollment: `internal/verify`
- Authenticated outbound relay and WebSocket transport: `internal/relay`, `internal/ws`
- Runtime execution and browser/tunnel support: `internal/runtime`
- Local discovery and gateway sync: `internal/discovery`
- Local SQLite persistence, audit and task results: `internal/localdb`
- Metrics and scheduled health checks: `internal/metrics`, `internal/scheduler`
- Background service and self-update: `internal/service`, `internal/updater`

## Live relay and tunnel lifecycle

- `myshell run` maintains one authenticated outbound WSS relay connection. It sends the application heartbeat and an RFC 6455 ping every 25 seconds, enables TCP keepalive, and reconnects after a rolling 75-second read timeout or any failed heartbeat/ping write.
- Reconnect delay uses jittered exponential backoff capped at 30 seconds and resets after a connection remains healthy for at least one minute. A clean process shutdown closes the relay and active local tunnel streams.
- The Go tunnel wire contract matches the gateway: `tunnel.open` accepts `targetHost`, `targetPort`, and `ttlMinutes`; each accepted TCP stream emits `tunnel_stream_ready` before data forwarding begins.
- Tunnel targets are loopback-only. The agent enforces 16 active tunnels, 32 streams per tunnel, a 1–120 minute TTL, and a 64 KiB inbound chunk limit. Invalid hosts, IDs, expired tunnels, and oversized frames fail closed.
- A relay disconnect closes active tunnel streams. The API broker also tears down its local listener on device disconnect; tunnels are not silently represented as live across reconnects and must be opened again by the gateway.

### Keep the agent running

- `myshell service install` now installs, enables, and starts the persistent service in one command. The service manager restarts the process after crashes.
- On Linux, install as root for a system-level service that starts at boot. A non-root install enables systemd lingering for the current UID before enabling the user unit, so it remains active across logout and boot; installation reports an error if lingering cannot be enabled.
- On macOS, the LaunchAgent uses `RunAtLoad` and `KeepAlive`; it runs for the logged-in user and starts at login.
- Foreground `myshell run` remains available for development and supervised environments. Windows service installation is not currently supported by the Go service manager.

## Migration parity requirements

Before deleting `apps/agent`, complete and test parity for all legacy capabilities, including:

- CLI flags and command compatibility.
- Credential storage, policy merge and approval-token verification.
- WebSocket reconnect, heartbeat, command envelope validation and output redaction.
- File operations and command execution with path confinement and argv-only execution.
- Process inspection/search, local discovery and plugin/tool integrations.
- Browser automation, backup operations and tunnel lifecycle.
- Agent Skills install/list/load/uninstall behavior.
- Service installation, upgrade, restart, uninstall and shutdown behavior.

Do not infer parity from matching command names. Each behavior needs tests against the existing API and relay contracts on supported operating systems.

## Security invariants

- Device identity remains bound to the existing enrollment and verification lifecycle.
- Agent connectivity is authenticated and outbound-only; do not expose private credentials to model-facing tools.
- Enforce local command allowlists, blocked commands, allowed working paths, read-only mode, risk floors and trust/approval gates at the device execution boundary.
- Unknown operations and risk levels fail closed.
- Command execution must remain argv-based without implicit shell execution.
- Redact output before persistence or return to the caller.
- Report capability availability from the running Go agent, not a static target catalog.
- Close sessions and tunnels cleanly on shutdown and persist recoverable state where supported.

## Platform support

Go agent release artifacts currently target Linux and macOS amd64/arm64. Do not infer Windows parity from the legacy implementation or from cross-compilation alone. Each platform-specific capability requires adapter and CI/runtime tests on that platform.

## Current known gaps

The legacy agent source contains dedicated backup, plugin, process/search, skills, and file/command modules with their own tests. The Go tree has discovery, runtime, browser/tunnel, relay, scheduler, service, updater, metrics, verification and local persistence packages, but equivalent coverage for every legacy module has not yet been demonstrated. Keep the legacy source until these gaps are closed and tested.
