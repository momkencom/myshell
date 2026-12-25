# Unified MCP Implementation Matrix

This matrix distinguishes source-level presence from tested/operational availability. "Implemented" below means an implementation exists in the repository; it does not certify a live provider or production deployment.

| Capability group | Current classification | Evidence / limitation | Next implementation |
|---|---|---|---|
| A. Devices & Hosts | Implemented but needs fixes | Paired device listing, metadata, metrics, command execution and multi-device command dispatch exist. | Canonical device/host model, registration/pairing lifecycle API and richer groups/tags. |
| B. SSH & Terminal | Partially implemented | Agent/WebSocket command execution and persistent/interactive sessions exist; MKTerminal2 supports verified SSH fallback. | Normalize credential custody, host authorization and terminal lifecycle across providers. |
| C. Processes & Jobs | Partially implemented | Process listing/output and job start/list/stop primitives exist. | Durable generic jobs, retry/cancel/checkpoint/recovery and streaming semantics. |
| D. Interactive Sessions | Partially implemented | Agent and API persistent/interactive session support exists. | Reconciliation, leases, handover and durable restart recovery. |
| E. Filesystem | Partially implemented | Confined list/read/write/edit/delete/move operations and path policy exist. | Chunking, multi-read, previews, apply/rollback and transactional writes. |
| F. SFTP & Transfers | Partially implemented | Confined agent file operations provide transfer-like primitives; dedicated resumable transfer state is not evidenced. | Transfer records, resume, checksum verification and SFTP provider adapter. |
| G. Browser & Playwright | Partially implemented | Agent browser adapter, browser tests and browser Dockerfile exist. | Backend-managed isolated sessions, resource/network limits and persistent lifecycle verification. |
| H. Desktop | Partially implemented | Desktop session API and screenshot/action routes exist; full native OS desktop provider is not established. | Real desktop provider capability detection and explicit unavailable states. |
| I. Databases | Partially implemented | Read-only SQLite/PostgreSQL/MySQL connection inspection and query path exist. | Driver adapters, read/write permission model, transactions, backup/restore and Redis/MongoDB only with tested drivers. |
| J. Monitoring & Diagnostics | Partially implemented | Device metrics, history, alerts, uptime checks and log/audit search exist. | Unified metric schema, streaming logs, diagnostics runner and alert CRUD lifecycle. |
| K. Docker | Missing / not established | No complete Docker management provider was verified in inspected MCP modules. | Add Docker API adapter only with allowlists, tenant isolation and destructive approvals. |
| L. Backup & Recovery | Implemented but needs fixes | Backup runner, encrypted archive metadata and backup jobs exist. | Verify restore/verify/retention and durable recovery integration. |
| M. Scheduling & Automation | Partially implemented | Workspace schedules and backup schedule primitives exist. | General schedules, workflows, webhook lifecycle and durable worker execution. |
| N. MCP Servers & Connectors | Partially implemented; remote read-only slice tested | Workspace-scoped registry, Streamable HTTP initialize/tools/list, schema versions, manual refresh, read-only policy, primary MCP tools/list/tools/call dispatch and execution history are implemented on the feature branch. SSE and credential resolution are explicitly unavailable. | Approval-backed write tools, SSE/local Agent transports, Vault credential resolution, automatic refresh/health scheduling, connector lifecycle and dashboard integration. |
| O. Security | Implemented but needs fixes | RBAC-like scopes, read-only mode, approvals, vault crypto, policy and audit primitives exist. | Single policy source, per-tool/device binding, approval coverage tests and auditable secret access. |
| P. Multi-Agent | Missing / not established | No complete multi-agent registration, lease or handover implementation was verified. | Add durable agent identity, task assignment, leases and reconciliation. |
| Q. Git | Partially implemented externally | GitHub connector integration exists outside the repository's local MCP provider implementation. | Define provider contract and map only supported Git operations to authenticated connector actions. |
| R. Deployment | Partially implemented | Docker/Coolify-related configuration and CI validation exist. | Deployment provider with approvals, status/logs/rollback and environment separation. |
| S. Network & Tunnels | Partially implemented | DNS/TLS diagnostics and loopback tunnel broker exist. | Normalize network interface/port/connection inspection and tunnel lifecycle. |
| T. TallyPrime | Missing | No TallyPrime connector/provider was verified. | Optional external connector; unavailable until real integration and tests exist. |

## Requested tool catalog availability policy

- A tool is **implemented** only when a real provider handler, input validation, authorization path and tests exist.
- A tool is **partially implemented** when only a related primitive exists but the requested contract is not complete.
- A tool is **unavailable** when no real provider is wired. It must return an explicit unsupported/unavailable error or be omitted from discovery; it must never return fabricated success.
- Tool counts must be computed from discovered definitions, not hardcoded.
- Discovery must expose provider/server/device identity, status, schema, version, permissions and timestamps where those values are actually known.
- The requested 20 groups are capability targets, not a claim that every named tool currently exists.
