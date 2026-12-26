# MyShell

> **Your AI. Your Machines. Your Control.**

MyShell is an open, trust-gated control plane and Model Context Protocol (MCP) gateway for user-owned Linux, Windows, and macOS devices. Agents connect outbound via WebSocket/HTTPS; local device policy remains strictly authoritative and cannot be weakened by cloud control plane requests.

---

## Architecture & Monorepo Structure

- **`apps/api/`** — NestJS backend powering authentication, device enrollments, scoped MCP tokens, vault-backed read-only database connections, local asset discovery (HTTP & stdio MCP servers, skills, CLIs), alerts, uptime checks, cost trackers, encrypted backups, ephemeral loopback tunnels, and remote desktop capture.
- **`apps/web/`** — Next.js 15+ App Router SaaS dashboard with a modular, tabbed MCP Tool Suite (`/mcp-connections`), Dialog and Sheet CRUD workflows, and OpenAI / Codex plugin bundle zip downloads.
- **`apps/admin/`** — Dedicated admin portal for live WebSocket device health telemetry and latency sparklines with CSS hover transitions.
- **`apps/agent-go/`** — Pure-Go 1.27+ (`CGO_ENABLED=0`) lightweight client daemon featuring terminal QR code pairing (e.g. `2HYD-3DJD3`), automated scheduling checks (toolchain, MCP configs, disk health, agent telemetry), local SQLite storage (`modernc.org/sqlite`) for logs and task results, and local MCP asset discovery, Ed25519 WebSocket proof-of-possession, supervised plugin transports, encrypted backups, SSRF-hardened browser sessions, and Linux systemd / macOS LaunchAgent / Windows Task Scheduler service integration.
- **`packages/contracts/`** — Shared TypeScript protocol interfaces and type contracts.
- **`packages/database/`** — SQLite / PostgreSQL Drizzle ORM schema definitions and migration scripts.
- **`packages/relay/`** — Authenticated cloud/device WebSocket relay tunnel protocol.
- **`packages/security/`** — Policy evaluation and read-only enforcement primitives.
- **`packages/platform-adapters/`** — OS adapter interfaces.

---

The legacy TypeScript connector agent has been removed. The API host-device auto-connect path launches the packaged Go agent and binds its Ed25519 public key to the device record.

## OpenAI, ChatGPT, Codex, Claude & Gemini Plugin Integration

MyShell fully complies with the OpenAI Developer Plugin and Model Context Protocol specifications:

1. **Manifests & Configs**:
   - `GET /v1/mcp/plugin-manifest` — Returns portable (`plugin.json`), Codex (`.codex-plugin/plugin.json`), ChatGPT (`.well-known/ai-plugin.json`), and `.mcp.json` specifications.
   - `GET /v1/mcp/plugin-pack.zip` — Downloads a complete ZIP archive containing all manifests, client setup configuration snippets (`clients/`), bundled `SKILL.md` playbooks (`skills/`), and interactive `ui://` MCP Apps UI widgets (`widgets/`).
2. **Supported Clients**:
   - **ChatGPT Apps & Connectors**: Streamable HTTP endpoint with Bearer token auth and interactive `ui://` chat UI widgets.
   - **OpenAI Codex CLI & Plugin**: Native TOML config snippet and bundled skill pack.
   - **Claude Desktop & Claude Code**: SSE / Streamable HTTP config snippet.
   - **Gemini CLI**: JSON settings snippet.
   - **Generic MCP Clients**: Full 2025-11-25 MCP protocol support.

---

## Development & Build

```sh
corepack enable
pnpm install
pnpm dev
```

- **Build**: `npm run build`
- **Lint / Typecheck**: `npm run lint`
- **Test**: `npm test`
