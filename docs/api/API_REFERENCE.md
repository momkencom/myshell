# API Reference — Existing Surfaces

This document records existing API integration areas; it is not a claim that every target endpoint in the implementation prompt is already present.

## MCP

- MCP HTTP handler: `apps/api/src/mcp/mcp-http.handler.ts`
- MCP suite controller: `apps/api/src/mcp/mcp-suite.controller.ts`
- MCP suite executor: `apps/api/src/mcp/mcp-suite-executor.ts`

## Domain modules

The API source contains device, terminal/session, jobs, files, monitoring, backups, tunnels, desktop sessions, read-only database introspection and audit/history paths. Consult the NestJS controllers and DTOs for exact routes and request contracts.

## API requirements for new routes

- Validate all request bodies and query parameters.
- Scope every database query by authenticated workspace/user.
- Use consistent pagination and error envelopes.
- Apply per-route and per-tool authorization.
- Persist audit events for state-changing actions.
- Never return secret values.
- Document only implemented routes; mark provider-dependent routes unavailable until connected and tested.


## Dynamic MCP server registry (implemented on `feat/unified-mcp-skills`)

All routes below require `LocalSessionGuard` unless noted. Data is scoped to the authenticated user/workspace.

| Method | Route | Purpose |
|---|---|---|
| GET | `/v1/mcp/servers` | List registered MCP servers (credential references are not returned). |
| POST | `/v1/mcp/servers` | Register a `streamable-http` or `sse` endpoint; registration validates the URL, but SSE refresh is currently unavailable. |
| POST | `/v1/mcp/servers/:id/refresh` | Initialize a Streamable HTTP server and refresh its discovered tool/schema snapshot. |
| GET | `/v1/mcp/servers/:id/tools` | List discovered tools and their policy/status metadata. |
| PATCH | `/v1/mcp/servers/:id/tools/:toolId/policy` | Admin-only (`AdminSessionGuard`): set enabled/risk. Enabling is currently permitted only for `risk=read`. |
| POST | `/v1/mcp/servers/:id/tools/:toolId/call` | Execute an enabled read-only remote tool and persist an execution record. |
| GET | `/v1/mcp/servers/:id/executions` | List recent execution records for a server. |
| DELETE | `/v1/mcp/servers/:id` | Disable a registered server. |

The primary MCP Streamable HTTP endpoint also lists enabled remote read-only tools for tokens with `connections:read`; names are `myshell.remote_mcp.<server-id>.<tool-id>`. `tools/call` dispatches through the same guarded read-only adapter. Write/destructive remote execution, SSE, Vault credential resolution and async job dispatch remain unavailable.
