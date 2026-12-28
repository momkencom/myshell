# MyShell Agent Runtime Architecture

## Responsibilities
The agent is a customer-controlled, least-privilege daemon. It owns machine identity and local policy enforcement. It establishes outbound TLS connectivity, reports health/capabilities, receives typed tasks, executes supported operations, supervises registered local MCP servers and returns bounded results.

It is not a remote root shell. Installation does not grant elevated privileges, install drivers, change firewall rules or enable destructive operations.

## Technology and packaging
- Rust stable toolchain, Tokio async runtime, serde typed frames and rustls TLS.
- Linux systemd service; Windows Service; macOS launchd.
- Android is a constrained companion implementation only where Android APIs permit, not a daemon-equivalent host.
- Signed release manifests and artifacts; staged rollout, health check and rollback.
- No Docker requirement for customer agent installation.

## Connection protocol
Agent initiates TLS WebSocket to relay. Authentication uses per-device credential or certificate-bound identity with rotation and revocation. Each frame includes protocol version, message ID, task ID, machine ID, issued-at, deadline, sequence and payload schema version. Frames are size-limited and validated before dispatch.

Message families:
- agent.hello: identity, version, platform and capability digest.
- agent.heartbeat: monotonic sequence, health and telemetry snapshot.
- task.offer: authorized typed task envelope and deadline.
- task.accept / task.reject: explicit admission result.
- task.progress: bounded progress metadata.
- task.cancel: cancellation by task ID.
- task.result: structured result, status, duration and content digest.
- mcp.server.status / mcp.tools.changed: local MCP lifecycle and discovery metadata.

The protocol is versioned and backward compatibility is tested. Unknown message types, stale sequence values, expired tasks and invalid signatures fail closed.

## Execution pipeline
1. Decode bounded frame.
2. Validate protocol version, identity, deadline and replay/sequence state.
3. Validate typed operation schema.
4. Confirm task targets this machine and credential generation.
5. Evaluate local policy and approval proof.
6. Resolve capability adapter and enforce OS account boundary.
7. Execute with direct argv/process APIs, never shell=true or concatenated shell commands.
8. Stream bounded progress/output with backpressure.
9. Persist deduplication/result state locally for bounded reconciliation.
10. Send final result and allow cloud to reconcile.

Transport loss after a non-idempotent operation is outcome_unknown; the agent never blindly repeats it.

## Security boundaries
- Private identity key in OS credential store or restrictive file permissions.
- No credentials/private keys in command-line arguments, environment dumps or logs.
- Separate OS user by default; optional elevation broker is future work and requires install-time consent.
- Local policy is a ceiling and cannot be relaxed remotely.
- Filesystem operations resolve symlinks and enforce handle-relative safe-open semantics to prevent traversal and TOCTOU.
- Process operations use executable allowlists, argv arrays, bounded environment, timeout, resource limits and output caps.
- Local MCP definitions use absolute executable paths, pinned working directories, minimal environment, explicit args and per-server limits.
- Local MCP endpoints are private only by explicit configuration; egress policy blocks arbitrary SSRF and metadata services.

## Platform capability target matrix
| Capability | Linux | Windows | macOS | Android |
|---|---|---|---|---|
| Enrollment/heartbeat | Target full | Target full | Target full | Constrained |
| CPU/memory/disk | procfs/sysfs | Native APIs | Native APIs | Permission-bound |
| Process inventory | procfs | Native APIs | Native APIs | Restricted |
| Process termination | Permission-bound | Permission-bound | Permission-bound | Generally restricted |
| Terminal PTY | PTY | ConPTY | PTY | Not equivalent |
| File transfer | Filesystem APIs | Filesystem APIs | Filesystem APIs | Scoped storage |
| Local stdio MCP | Target supported | Target supported | Target supported | Limited |
| Service lifecycle | systemd | Windows Service | launchd | Foreground-service limits |
| App inventory/install | Package managers; explicit | Package manager; explicit | Package manager; explicit | User-mediated only |

A platform becomes supported only after runtime integration tests on real OS runners and documented permission prerequisites.

## Failure handling
- Reconnect with exponential backoff and jitter.
- Heartbeats include sequence and build identity.
- Queue only safe, explicitly queueable tasks; expire stale work.
- Deduplicate task IDs; retain completed results for reconciliation.
- Isolate crashed MCP subprocesses; repeated crashes trigger circuit breaker.
- Agent update uses staged download, signature verification, atomic swap and rollback.


## Explicit cloud-policy elevation

Cloud policy is a restriction layer by default: it can narrow, but never expand, the device's locally stored policy ceiling. This prevents a remote dashboard change or compromised cloud credential from silently granting a broader local execution boundary.

When an owner intentionally changes a device to Full Access in the dashboard, the agent stores that cloud policy but a device administrator must also accept that exact synchronized policy locally. Use `myshell-agent policy show` to compare local, cloud, and effective policy, then run `myshell-agent policy accept-cloud --confirm` on the device. The command verifies that the cached cloud policy belongs to the enrolled device before copying it into the local policy file. This is an explicit local consent action; approval links for individual commands do not replace it.

To restore the restrictive baseline, run `myshell-agent policy reset-read-only --confirm` locally. The service reads the local policy for each execution, so a service restart is not required.
