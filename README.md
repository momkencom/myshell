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
