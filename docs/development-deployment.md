# MyShell development deployment

The first hosted component is a static dashboard preview. It is intentionally isolated from the API, agent, database, and MCP transport.

## Coolify resource

- Resource name: `MyShell Dashboard`
- Environment: `development`
- Repository: `dawoodalbarakani/myshell`
- Branch: `main`
- Build pack: Dockerfile
- Dockerfile location: `/Dockerfile.web`
- Container port: `8080`
- Domain: `https://shell.dev.momken.com`

Configure the domain and TLS certificate in Coolify after the resource is created. Do not change the existing proxy or unrelated resources.

## Health check

The container exposes `GET /healthz`, which returns `200 OK`. The dashboard is static and does not expose terminal execution or an MCP endpoint.

## Release boundary

This preview is not production-ready. Do not expose the MCP handler, connect device agents, or enable command execution through this dashboard. Those require the authentication server, tenant authorization, API persistence, pairing API, audit controls, and security review to be completed first.
