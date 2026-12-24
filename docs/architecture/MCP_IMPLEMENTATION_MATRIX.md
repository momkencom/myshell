# MCP / CLI Implementation Matrix

Status reflects repository source inspection and this feature branch. “Implemented” means a concrete implementation exists in the repository; it does not imply production deployment.

| Capability | Status | Evidence / notes |
|---|---|---|
| Existing Connector Agent runtime | Implemented; production readiness incomplete | `apps/agent/src/cli.ts`, `runtime.ts`, `client.ts`; outbound WebSocket and local policy exist. |
| First-class `myshell` CLI | Partially implemented on this branch | `apps/agent/src/myshell.ts`; version, status, doctor, service control, skills and completion. |
| Legacy agent CLI compatibility | Implemented | Existing `myshell-agent` binary retained. |
| CLI JSON output | Implemented for supported commands | `--json`. |
| CLI configuration profiles/auth login | Missing | No profile store or general API login flow added in this phase. |
| Local agent service lifecycle | Implemented in existing agent module | `apps/agent/src/service.ts`; CLI delegates to it. |
| Agent readiness/health probe | Partial | CLI doctor checks service/config prerequisites; no authenticated readiness handshake yet. |
| Agent Skills list/load/install/uninstall | Implemented in agent module | `apps/agent/src/skills.ts`; constrained root, file validation and redaction. |
| Agent Skills MCP tools | Implemented in existing toolkit | `apps/mcp-toolkit/src/tools/skills.ts`: `skills_list`, `skills_load`, `skills_install`, `skills_uninstall`. |
| Remote skill operations | Implemented with existing backend proxy path | Toolkit proxies `myshell.skills_*` calls when device/control-plane routing is configured. |
| Backend MCP skill policy | Implemented in existing handler/executor | Tool metadata classifies list/load as read, install as write, uninstall as destructive. |
| Dynamic third-party MCP server registry | Partial / not verified | Existing MCP foundation and local OAuth MCP client exist; no complete unified persisted registry verified. |
| Dynamic third-party tool catalog | Partial / not verified | Toolkit definitions are registered; full arbitrary external MCP server discovery lifecycle not verified. |
| Unified tool execution for dashboard and CLI | Partial | Existing backend executor and relay; new CLI does not yet expose all backend operations. |
| Durable jobs / sessions / streaming cancellation | Partial / not verified | Some job/session models and endpoints exist; end-to-end criteria not established. |
| SSH / SFTP / multi-host execution | Not verified | Do not mark complete from parity catalog alone. |
| Browser / Playwright | Partial | Agent Playwright operation path exists; production browser container/session lifecycle not fully verified. |
| Docker / database / backup providers | Partial | Some specific implementations exist; full catalog coverage not established. |
| RBAC, trust and approvals | Implemented in existing paths; coverage incomplete | MCP scopes, trust-level checks, approval links and local device policy exist. |
| Tenant isolation / production auth hardening | Partial | README identifies authentication as a development foundation. |
| Database migrations | Existing Drizzle migrations | No new migration required for this CLI phase. |
| Frontend MCP/skills management | Partial | Existing device skills card and MCP documentation UI; requested full dashboard scope remains. |
| Tests / CI | Pending for this branch | Parser tests added; GitHub Actions run not yet observed. |
| Deployment | Not performed | No deployment requested/authorized by this phase. |

## Phase acceptance

This branch is a CLI and Skills-interface foundation, not completion of the entire master specification. Continue remaining groups only after repository-backed implementation and automated verification.
