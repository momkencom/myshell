# MyShell Connector Agent Runtime

## Canonical implementation

`apps/agent-go` is the only device-side connector agent. The TypeScript connector package has been removed from the repository and is not a runtime dependency of the API. The root `pnpm agent` command runs the Go implementation.

Build and run from the repository root:

```sh
cd apps/agent-go
go test ./...
go test -race ./...
go run ./cmd/myshell-agent version
go run ./cmd/myshell-agent run
```

The production server image builds a static agent binary and installs it at `/usr/local/bin/myshell-agent`. The API host-device service launches that binary through `MYSHELL_AGENT_BINARY` and supervises its process.

## Runtime components

- CLI and lifecycle: `cmd/myshell-agent`
- Configuration, credentials, policy and Ed25519 identity: `internal/config`
- Enrollment and key verification: `internal/verify`
- Authenticated outbound WebSocket relay: `internal/relay`, `internal/ws`
- Tool execution, browser, plugin, backup and tunnel operations: `internal/runtime`
- Local service discovery and gateway synchronization: `internal/discovery`
- Local SQLite persistence: `internal/localdb`
- Metrics and scheduled health checks: `internal/metrics`, `internal/scheduler`
- Service installation and self-update: `internal/service`, `internal/updater`

## Credentials and device identity

The agent stores its files under `MYSHELL_AGENT_HOME`, or the platform default configuration directory when the variable is unset. The directory contains credentials, local policy, the Ed25519 identity, logs and local state.

A device with a bound public key must complete a fresh, connection-bound Ed25519 proof-of-possession challenge for every WebSocket connection. The API host-device flow creates the local keypair, stores the private key with restrictive file permissions, and binds the public key and fingerprint to the device record. The Go agent verifies that its local identity matches the enrolled credential before signing.

Failed proof attempts are rate-limited by device and source. Normal disconnects and proof timeouts do not consume failed-proof attempts. Key rotation requires an explicit re-pair; a bearer token cannot silently replace a bound key.

## Relay and tunnels

- The agent maintains one authenticated outbound WebSocket connection to `/ws/agent`; it does not expose an inbound listener.
- Application heartbeats and WebSocket ping frames are sent every 25 seconds. TCP keepalive is enabled, reads time out after 75 seconds, and reconnect uses jittered exponential backoff capped at 30 seconds.
- Tunnel targets are loopback-only. The runtime enforces active-tunnel, per-tunnel stream, TTL, frame-size and concurrency limits.
- The API broker preserves tunnel identity and remaining TTL across agent reconnects. Existing TCP streams are closed on disconnect; new streams are accepted only after the agent is live again.

## Supported runtime domains

- Command and file operations with device-local policy, path confinement, risk floors and explicit approval for elevated operations.
- Process inspection, metrics, local service discovery and Agent Skills.
- Plugin lifecycle and MCP transports: loopback HTTP, HTTP MCP, stdio MCP and dual HTTP/stdio MCP. Plugin Git sources are HTTPS-only and host-allowlisted; plugin subprocesses receive a restricted environment and bounded output.
- Browser automation with bounded sessions, DNS/IP validation, metadata and reserved-address blocking, and CDP subrequest block rules. Local browsing requires the explicit `MYSHELL_ALLOW_LOCAL_BROWSER=true` override; metadata and link-local destinations remain blocked.
- Encrypted backups compatible with the existing `MSHBK1` envelope: scrypt, AES-256-GCM, gzip and SHA-256 verification. SQLite backups use `VACUUM INTO`; filesystem archives skip symlinks and enforce file/size bounds.
- Agent self-update and local persistence.

## Service lifecycle

- Linux: systemd system service when installed as root; otherwise a user service with lingering enabled so it remains active after logout.
- macOS: LaunchAgent with `RunAtLoad` and `KeepAlive`.
- Windows: a user-level Task Scheduler task triggered at logon, with start/stop/restart/status/uninstall controls. The Windows binary is cross-compiled in CI; a native Windows runtime test is still required before claiming full platform certification.

The API-managed self-hosted host connector uses the same Go binary, an isolated agent home, a persisted Ed25519 identity and a policy file refreshed from the device record. The process is restarted if it exits unexpectedly and is stopped during API shutdown.

## Security invariants

- Unknown tools, unsupported transports and unknown risk levels fail closed.
- Command execution is argv-based; no implicit shell interpolation is used.
- Device-local policy remains authoritative and cannot be weakened by cloud requests.
- Plugin child processes do not inherit the connector's complete environment.
- Browser destinations resolving to private, loopback, link-local, metadata or reserved IP ranges are rejected unless the explicit local-browsing policy applies; metadata and link-local ranges remain blocked.
- Secrets and sensitive command output are redacted before persistence or return.
- The relay protocol never places the device bearer token or private identity key in model-facing payloads; local command access remains governed by device policy and approval.

## Validation

CI runs Go unit tests and race tests, cross-compiles the Go agent for Windows, checks TypeScript type safety and API tests, builds the production server image with the Go binary, and smoke-tests container startup, authentication and SQLite persistence. A successful cross-compile is not a substitute for native OS integration tests.
