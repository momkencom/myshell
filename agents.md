# MyShell Agents & Architecture

MyShell agents (`myshell-agent` built in Go and the Node control plane) follow a **zero-trust, outbound-only** connectivity model.

## 1. Core Principles
- **Device Authority**: The client device agent enforces local execution boundaries, confined path restrictions, and read-only database filters. Cloud requests can never override local safety policy.
- **Outbound-Only Tunneling**: Agents initiate secure WebSockets back to the MyShell gateway. No inbound open ports are required on managed servers or workstations.
- **Local Embedded Persistence (`agent-go`)**:
  - Automatically initializes a pure-Go embedded SQLite store (`modernc.org/sqlite`) at `<configDir>/store/myshell-agent.db` with `0700` directory and `0600` file permissions.
  - Persists scheduled task execution results, findings, audit logs, and discovery snapshots locally across restarts.
- **Automated Scheduling**:
  - After installation and pairing (`myshell pair 2HYD-3DJD3`), the agent automatically configures scheduled checks for core toolchains, MCP configurations, disk space, and agent health.

## 2. CLI Commands (`myshell`)
- `myshell pair <code>` — Secure 8-9 character code pairing (e.g., `myshell pair 2HYD-3DJD3`).
- `myshell repair <code>` — Re-authenticate or rotate device identity and trust credentials.
- `myshell update` — Check and apply signed binary updates.
- `myshell upgrade` — Full agent binary and schedule migration.
- `myshell discover --sync` — Scan local filesystem and environment for installed MCP servers (HTTP & stdio), SKILL.md modules, and CLI tools.
- `myshell schedule run` — Execute pending local diagnostics and health checks immediately.
