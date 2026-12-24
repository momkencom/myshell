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
