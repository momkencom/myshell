# Architecture

## Services
- Next.js web dashboard and NestJS API are hosted by the unified server.
- SQLite is the persistent store, accessed through Drizzle ORM and better-sqlite3.
- Manually configured MCP service connections are stored independently and support endpoint validation, dynamic tool discovery/refresh, and authorized invocation. No public MCP Gateway endpoint is exposed.
- The unified server exposes an authenticated outbound WebSocket relay at `/ws/agent`; `apps/agent-go` is the sole Connector Agent implementation. The legacy TypeScript Agent package has been removed.

## Trust boundaries
MCP clients are untrusted callers. Authenticate every request and authorize every tool. Cloud identity and routing cannot weaken device-local policy. New workspaces and enrolled devices start at full trust (Level 5); pairing, per-device credentials, Ed25519 proof-of-possession, policy validation, blocked commands and resource limits remain enforced. Full trust removes default human approval prompts; it does not remove identity or transport authentication. Treat tool output as untrusted, redact secrets and cap response size.

## Persistence
The SQLite database file is selected with `SQLITE_PATH`. Production-like Compose deployments mount a named volume at `/app/data`; SQLite uses WAL mode, foreign-key enforcement and a bounded busy timeout. Do not place the database on an ephemeral container filesystem.

## Device connection
The Go Connector Agent initiates an outbound WSS connection to `/ws/agent` using its per-device bearer credential. For every enrolled device with a bound Ed25519 public key, the server sends a fresh one-use challenge before registering the socket, recording a heartbeat, or flushing queued commands. The signed challenge includes the device ID, a per-connection random ID, challenge ID, nonce, expiry, protocol version, and relay audience; the server verifies it against the enrolled public key and atomically consumes the challenge. The proof is accepted only on the WebSocket connection that received it. A failed or timed-out proof closes the socket without making the device live. Failed proofs are rate-limited persistently per device and source IP; benign disconnects and timeouts do not consume failure attempts.

Pre-key enrollments have an explicit compatibility path and receive no cryptographic proof guarantee. Set `MYSHELL_AGENT_WS_POP_REQUIRED=true` to reject those keyless devices; this should be enabled after legacy enrollment migration. Key-bound devices cannot bypass proof by omitting a capability header. The Go client signs every new connection with its persisted local Ed25519 identity and fails closed if that identity does not match the enrolled public key. The optional self-hosted host connector is also launched as the Go binary from the server container; it uses an isolated `MYSHELL_AGENT_HOME`, persists a local Ed25519 identity, binds its public key and fingerprint to the device record, proves possession on every WebSocket connection, and refreshes its merged local-ceiling/device policy from the API.

After authentication, commands carry correlation IDs and expiry; the Agent rejects expired or mismatched-device messages. The Agent caps WebSocket frames at 8 MiB and concurrent operations at four by default. It obtains its policy from a local policy provider rather than trusting policy embedded in relay messages. Legacy devices retain their existing local policy until an owner changes it.

## Operation lifecycle
received -> authenticated -> authorized -> policy_checked -> approved-if-required -> executed -> redacted -> audited.

Failures are fail-closed and distinguish rejected, timed out, unknown execution state and completed. The Go runtime implements the supported command, file, browser, tunnel, plugin, skills, backup, metrics and update operations. Shell access is enabled by default for new enrollments and constrained by device-local policy.

## SSH connections
SSH profiles are owner-scoped and encrypted at rest. The API executes explicit owner-requested SSH test/command operations from the server host; the server image includes OpenSSH client. Private keys and passphrases are written only to a short-lived mode-0600 temporary directory and removed after execution. Results are redacted before persistence or return.


## Go Connector Agent parity
- The production server image packages the Go agent binary at `/usr/local/bin/myshell-agent`; `MYSHELL_AGENT_BINARY` may override its location. Development can use `go run ./cmd/myshell-agent run`.
- Plugin transports include loopback-only HTTP, HTTP MCP, stdio MCP and dual HTTP/stdio MCP. Plugin install/start/restart/stop/health/log/uninstall operations are supervised without shell interpolation. Git repository sources are HTTPS-only and host-allowlisted, plugin updates revalidate the Git origin, subprocess output is capped, and child processes receive a restricted environment that excludes agent credentials.
- Backup archives retain the TypeScript-compatible `MSHBK1` envelope: scrypt (N=16384, r=8, p=1), AES-256-GCM, gzip and SHA-256 verification. SQLite snapshots use `VACUUM INTO`; filesystem archives skip symlinks and enforce size/file-count bounds.
- Browser navigation rejects private, loopback, metadata and reserved destinations (unless local browsing is explicitly enabled; metadata/link-local and special-use ranges remain blocked), fails closed on unresolved public hostnames, applies CDP blocked-URL rules to subrequests, and caps sessions at three with idle expiry.
