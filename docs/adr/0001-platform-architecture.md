# ADR 0001: Initial MyShell Platform Architecture

- **Status:** Proposed
- **Date:** 2026-12-13
- **Decision owners:** MyShell product and engineering

## Context
MyShell needs a secure multi-tenant cloud control plane, independently connected customer agents, an external MCP gateway, and a responsive dashboard. The system must remain operable without requiring inbound ports on customer machines. Initial development capacity and operational simplicity favor a modular monolith, but MCP and agent execution need separate trust boundaries.

## Decision
- Use a NestJS/TypeScript modular monolith for the control plane.
- Deploy the MCP gateway as an independently scalable TypeScript process using the official MCP SDK and Streamable HTTP.
- Implement the cross-platform agent in Rust/Tokio with outbound authenticated WebSocket connectivity.
- Use React/Vite/TypeScript and shadcn/ui for the web console.
- Use Drizzle with SQLite for local development where semantics permit and PostgreSQL for production and mandatory concurrency/RLS integration tests.
- Use PostgreSQL transactional outbox and leased workers for durable dispatch; do not add Redis until measured need exists.
- Keep cloud authorization and device-local policy independent; both must allow an operation.
- Integrate an OIDC/OAuth 2.1 authorization provider rather than implementing bespoke token cryptography in the gateway.

## Alternatives considered
- **Microservices from day one:** rejected due to operational complexity without demonstrated scale.
- **TypeScript agent:** rejected for the long-lived cross-platform privileged boundary; Rust offers memory safety and a focused native runtime.
- **Cloud-only MCP subprocess execution:** rejected because local tools and private network services must remain on customer machines.
- **Redis as required queue:** rejected because PostgreSQL outbox/leases provide durable initial delivery with fewer dependencies.
- **Custom OAuth authorization server:** rejected until a standards-compliant provider can be integrated and security-reviewed.

## Consequences
Positive: explicit trust boundaries, simpler operations, reusable contracts, secure outbound model and incremental scaling. Negative: multiple language toolchains; SQLite/PostgreSQL dialect differences; relay and authorization-provider integration require careful interoperability tests.

## Follow-up
- Verify SDK and OAuth provider versions against official documentation during implementation.
- Define wire-protocol schemas and compatibility policy before agent dispatch.
- Implement PostgreSQL RLS and negative tenant tests.
- Validate local MCP SSRF and process-isolation controls.
- Revisit service separation only after load and reliability measurements.
