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
| POST | `/v1/mcp/servers` | Register a `streamable-http` or `sse` endpoint; optional `deviceId` must belong to the current workspace and binds write/destructive approvals. Registration validates the URL. Both Streamable HTTP and legacy HTTP+SSE discovery/execution are supported; SSE uses a long-lived event stream and same-origin message endpoint. |
| POST | `/v1/mcp/servers/:id/refresh` | Initialize the configured Streamable HTTP or HTTP+SSE server and refresh its discovered tool/schema snapshot. |
| GET | `/v1/mcp/servers/:id/tools` | List discovered tools and their policy/status metadata. |
| PATCH | `/v1/mcp/servers/:id/tools/:toolId/policy` | Admin-only (`AdminSessionGuard`): set enabled/risk. Write/destructive classifications are executable only through the owner-approval workflow. |
| POST | `/v1/mcp/servers/:id/tools/:toolId/call` | Execute an enabled remote tool; write/destructive calls create owner approval requests or require an exact-tool grant. Set `asynchronous: true` to return a queued execution ID immediately and persist its redacted execution record; poll execution history for status. Queued work is process-local and is marked failed after a restart rather than replayed. |
| GET | `/v1/mcp/servers/:id/executions` | List recent execution records and persisted queued/running/terminal status for a server. |
| DELETE | `/v1/mcp/servers/:id/executions/:executionId` | Cancel a queued/running asynchronous execution. Terminal executions are left unchanged. |
| DELETE | `/v1/mcp/servers/:id` | Disable a registered server. |

The primary MCP Streamable HTTP endpoint lists enabled remote read-only tools to tokens with `connections:read`, and enabled write/destructive tools only when the token has both `connections:read` and `connections:execute`. Names are `myshell.remote_mcp.<server-id>.<tool-id>`. Write/destructive calls create a human approval request or require an exact server/tool/schema-version grant. Legacy HTTP+SSE uses the `2024-11-05` protocol handshake, same-origin message endpoint validation, bounded event buffering, and per-request correlation. Asynchronous dispatch remains process-local: queued work is marked failed after restart rather than replayed.
