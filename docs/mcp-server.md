# MyShell MCP Server

MyShell exposes a workspace-scoped MCP server at:

`https://shell.momken.com/mcp`

The endpoint uses stateless MCP Streamable HTTP over JSON-RPC 2.0. It is not an MCP Gateway and does not proxy arbitrary remote MCP servers.

## Authentication

1. Discover the protected resource metadata at `/.well-known/oauth-protected-resource/mcp`.
2. Complete the existing OAuth 2.1 authorization-code flow with PKCE S256.
3. Request only the `devices:read` scope.
4. Send the resulting MCP bearer token on every request:

```http
Authorization: Bearer <mcp-access-token>
Accept: application/json, text/event-stream
Content-Type: application/json
```

Tokens are verified through MyShell's existing hashed MCP-token store. The authenticated token owner is used for every data lookup. Invalid tokens receive HTTP 401 and a Bearer challenge with protected-resource metadata.

## Transport

- Endpoint: `POST /mcp`
- Stateless: no MCP session identifier is created or required.
- GET and DELETE return HTTP 405; this server does not offer a standalone server-initiated event stream.
- Request bodies are limited to 256 KiB.
- Supported protocol versions: `2025-03-26`, `2025-06-18`, and `2025-11-25`.
- Non-initialize requests must include `MCP-Protocol-Version`.
- Clients must advertise both `application/json` and `text/event-stream` in `Accept`.
- An `Origin` header, when present, must match the public request origin.

## Initial tools

| Tool | Required scope | Behavior |
| --- | --- | --- |
| `myshell.list_devices` | `devices:read` | Lists up to 100 owned devices and non-secret status metadata. |
| `myshell.get_device` | `devices:read` | Reads non-secret metadata for one device owned by the token owner. |

Device credentials, agent tokens, SSH credentials, device policies, environment values, vault contents, and terminal/browser execution are not exposed.

## Security boundaries

- Every request requires a valid MyShell MCP bearer token.
- Tool authorization checks the token's granted scopes.
- Store lookups are always scoped by the token owner's UID.
- Device responses use an explicit safe-field allow-list rather than serializing full database records.
- Unknown methods and tools are rejected.
- No write, terminal, browser, security-operation, or remote-service invocation tools are registered in this initial release.
- The endpoint validates browser Origin values to mitigate DNS rebinding and cross-origin access.

## Example initialization

```http
POST /mcp
Authorization: Bearer <mcp-access-token>
Accept: application/json, text/event-stream
Content-Type: application/json

{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {},
    "clientInfo": { "name": "example-client", "version": "1.0.0" }
  }
}
```

For subsequent requests, include `MCP-Protocol-Version: 2025-11-25`.
