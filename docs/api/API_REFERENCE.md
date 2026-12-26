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


## Dynamic MCP server registry

All routes below require `LocalSessionGuard` unless noted. Data is scoped to the authenticated user/workspace.

| Method | Route | Purpose |
|---|---|---|
| GET | `/v1/mcp/servers` | List registered MCP servers (credential references are not returned). |
| POST | `/v1/mcp/servers` | Register a `streamable-http`, legacy `sse`, or admin-only `stdio` server. |
| POST | `/v1/mcp/servers/:id/refresh` | Initialize the configured transport and refresh its discovered tool/schema snapshot. |
| GET | `/v1/mcp/servers/:id/tools` | List discovered tools and their policy/status metadata. |
| PATCH | `/v1/mcp/servers/:id/tools/:toolId/policy` | Admin-only (`AdminSessionGuard`): set enabled/risk classification. |
| POST | `/v1/mcp/servers/:id/tools/:toolId/call` | Execute an enabled tool. Optional `{ "asynchronous": true }` returns a queued execution ID; writes/destructive calls require owner approval. |
| GET | `/v1/mcp/servers/:id/executions` | List recent persisted execution records for a server. |\n| DELETE | `/v1/mcp/servers/:id/executions/:executionId` | Cancel a queued/running execution owned by the authenticated workspace. |
| DELETE | `/v1/mcp/servers/:id` | Disable a registered server. |

The primary MCP endpoint continues to expose only enabled read-only tools to tokens with `connections:read`. Dashboard calls can use Streamable HTTP or legacy HTTP+SSE; credentials are resolved from the Vault. Write/destructive calls require the server/tool-specific owner approval grant. Async dispatch is in-process (not a distributed durable queue): queued/running work is marked failed after API restart and is never replayed automatically. Async `stdio` execution is not supported.
