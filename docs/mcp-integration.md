# MyShell MCP Integration Architecture

## Supported server connection modes

### Agent-managed stdio
The agent starts a registered executable with an absolute path, fixed working directory, explicit arguments and minimal allowlisted environment. The user must explicitly approve executable identity and configuration. No arbitrary shell string is accepted. The agent owns process supervision, resource limits, restart policy and local stdio transport.

### Private HTTP endpoint
The agent connects to a configured private/loopback endpoint. Endpoint policy is explicit and enforced by the agent: scheme, host, port and resolved IP ranges are validated; loopback is allowed only for an explicitly local server; link-local and cloud metadata endpoints are denied. DNS is revalidated to mitigate rebinding.

### Cloud HTTP endpoint
The gateway connects only to an explicitly registered and authorized endpoint. Egress restrictions, TLS validation, DNS/IP checks, timeout, response-size limits and per-tenant concurrency limits apply. Secrets are held by a secret provider and injected only into the outbound connection context.

## Registration lifecycle
1. User registers a server and selects connection mode.
2. API validates tenant ownership, endpoint/process configuration and permission grants.
3. Agent validates local executable/endpoint policy before launch or connection.
4. Agent/gateway performs MCP initialization using the official SDK and negotiates protocol version/capabilities.
5. Server metadata and tool schemas are stored with source identity, version and schema digest.
6. Health and capability changes update the registry.
7. Gateway filters discoverable capabilities by caller grants.
8. Invocation repeats authorization, validates input against the discovered schema and routes to the correct connection.
9. Result is bounded, redacted, audited and returned; server output remains untrusted data.

## MCP security
- No local endpoint is publicly bound by default.
- Tool metadata cannot grant itself privileges.
- Tool names are namespaced by server identity to prevent collisions.
- Every call checks user, organization, client grant, server grant, machine policy and operation risk.
- High-risk tools require an approval bound to exact canonical arguments and target.
- Server credentials are never included in discovery metadata, audit payloads or model-visible errors.
- A malicious server can return prompt injection in descriptions/results; MyShell treats all such content as data.
- Tool calls have bounded duration, output bytes, concurrent invocations and cancellation.
- Unhealthy or changed servers are quarantined until rediscovery/health policy permits use.

## External MCP clients
Clients connect to the MyShell Streamable HTTP endpoint using OAuth bearer tokens with exact audience and scopes. Authorization server discovery and protected-resource metadata follow the applicable MCP/OAuth specifications. Client registration, consent, redirect URI validation, PKCE and token lifecycle are delegated to the configured standards-compliant authorization server. Client compatibility is tested against real implementations; unsupported auth flows are documented rather than silently downgraded.

## Compatibility and conformance
Use the official TypeScript SDK and pin supported protocol versions. Add conformance tests for initialize, capabilities, tools/list, tools/call, notifications, cancellation, error mapping, session lifecycle and reconnect. Keep transport-specific behavior behind adapters so stdio and HTTP server connections share the same policy and audit pipeline.
