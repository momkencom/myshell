# Current State Audit

Audit basis: GitHub default branch `main` at repository inspection time, plus the feature branch changes in this PR. This is a source-level audit; no production host, database, or deployment was modified.

## Repository and stack

- Monorepo: pnpm workspaces with TypeScript/Node.js.
- `apps/agent`: cross-platform Connector Agent; current agent version in source is 0.5.1. Existing CLI entrypoint is `apps/agent/src/cli.ts`, with device enrollment, outbound WebSocket tunnel, local policy, OS service management and skill operations.
- `apps/api`: NestJS/Express API and MCP HTTP handler; the MCP endpoint advertises scoped tools and routes execution through existing store/executor paths.
- `apps/mcp`: remote Streamable HTTP MCP foundation.
- `apps/mcp-toolkit`: standalone MCP Toolkit server with dynamically advertised tool definitions. Existing Agent Skills tools are `skills_list`, `skills_load`, `skills_install` and `skills_uninstall`.
- `apps/web`: Next.js dashboard, including device skill management UI.
- `packages/contracts`: shared protocol types.
- `packages/security`: local policy, trust and approval primitives.
- `packages/database`: SQLite + Drizzle persistence.
- `packages/relay`: authenticated cloud/device relay.
- Root scripts include workspace typecheck, tests, build and database migration commands.

## Important production constraints discovered

1. README explicitly describes this branch as a Development preview and says remote command execution is disabled in the foundation build. Do not treat the large parity catalog or documentation as proof that every provider is operational.
2. The agent runtime and dashboard/backend are already separate process boundaries connected by the existing outbound agent WebSocket and backend relay. The new CLI must be a client/interface, not another daemon.
3. Agent skill files are bounded, path-confined and redacted in the agent module. The MCP Toolkit has its own local skills implementation and can proxy calls to the authenticated MyShell control plane for remote devices.
4. The backend MCP handler has scoped tool metadata and uses existing trust/approval enforcement. Skill installation is a write and uninstall is destructive; preserve these policy classifications.
5. The repository uses Drizzle/SQLite, not Prisma. Avoid introducing a second ORM or database.
6. The prior remote systemd experiment is outside this repository audit and is not evidence of a repository-managed service deployment.

## Feature branch changes

- Added `apps/agent/src/myshell.ts`: first-class CLI entrypoint for version, status, doctor, agent service lifecycle, skill lifecycle, JSON output and shell completion.
- Kept `myshell-agent` mapped to the existing enrollment/daemon CLI for backward compatibility.
- Added `myshell` package binary and a workspace CLI script.
- Added parser tests.
- Documented CLI usage and the existing MCP Agent Skills interface.

## Not yet verified

- CI has not run for this branch at audit time.
- No local checkout/build was available through the GitHub file-edit workflow, so TypeScript checks and Vitest results remain pending.
- No database migration, backend execution-engine change, dashboard feature expansion, production deployment, or systemd installation is claimed by this phase.
