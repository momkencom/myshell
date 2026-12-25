# MyShell

Your AI. Your Machines. Your Control.

MyShell is a cloud-hosted control plane for user-owned Linux, Windows and macOS devices. Agents connect outbound; device-side policy remains authoritative and cannot be weakened by cloud requests.

**Current scope:** SQLite-backed dashboard and API foundation with local email/password authentication. Remote command execution remains disabled in this foundation build. This is a Development preview, not a production release.

## Monorepo
- `apps/api` — account, device, policy and job API
- `apps/mcp` — remote MCP Streamable HTTP foundation
- `apps/agent` — cross-platform device agent
- `apps/web` — SaaS dashboard
- `packages/contracts` — shared protocol types
- `packages/security` — local policy primitives
- `packages/database` — SQLite-backed Drizzle repository
- `packages/relay` — authenticated cloud/device relay
- `packages/platform-adapters` — OS adapters
- `docs` — architecture and security decisions

## Account security

Users can change their password from the key icon in the dashboard account area. The change endpoint verifies the current password, requires a new password of at least 12 characters, revokes all previous sessions for that account, and issues a replacement session cookie. Password reset by email and MFA are not yet available; this branch is not a production authentication release.

## Development
Requirements: Node.js 24+ and pnpm 10+.

```sh
corepack enable
pnpm install
pnpm typecheck
pnpm --filter @myshell/web build
pnpm test
```

SQLite is stored at `SQLITE_PATH` (default `./data/myshell.sqlite`). The Docker Compose deployment mounts a named volume at `/app/data`. Set `NODE_ENV=production` behind HTTPS so session cookies are Secure.

Secrets belong in environment variables and must never be committed. New devices default to read-only. Shell execution is disabled in this foundation build.

## MyShell CLI

The first-class `myshell` executable is provided by the existing Connector Agent package; `myshell-agent` remains available for backwards compatibility.

```sh
pnpm --filter @myshell/agent cli -- --help
pnpm --filter @myshell/agent cli -- version
pnpm --filter @myshell/agent cli -- status --json
pnpm --filter @myshell/agent cli -- doctor
pnpm --filter @myshell/agent cli -- agent status
pnpm --filter @myshell/agent cli -- skills list
pnpm --filter @myshell/agent cli -- skills load <skill-name>
pnpm --filter @myshell/agent cli -- skills install <skill-name> --source https://example.com/SKILL.md
```

After installing the workspace package globally or linking its `bin`, use `myshell` directly. The CLI delegates service control and skill operations to the existing agent modules; it does not start a second agent runtime. JSON output is available with `--json`. Uninstalling a skill requires explicit `--yes` confirmation. Credentials are never included in status output.

### Agent Skills through MCP

The MCP Toolkit exposes the existing skill lifecycle to MCP clients (including AI clients) through these dynamically advertised tools:

- `skills_list` — list installed skills on the local toolkit or a paired MyShell device.
- `skills_load` — load a skill's `SKILL.md` or a confined relative reference file as context for the client AI.
- `skills_install` — install a skill from Markdown, a file map, or an HTTPS/GitHub source on the local toolkit or a paired device.
- `skills_uninstall` — remove a skill; treat as destructive and require the configured approval policy.

For a remote device, pass its `deviceId` to the tool. The backend MCP server applies its normal MCP token scopes, device ownership checks, trust policy and approval workflow. Skill content is untrusted context: loading it does not execute scripts or grant it permissions. Review a skill's source before installing or loading it into an AI client.
