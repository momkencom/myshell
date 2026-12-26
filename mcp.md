# MyShell MCP Gateway & Plugin Protocol

MyShell acts as a universal Model Context Protocol (MCP) gateway supporting all major AI assistants and coding agents.

## 1. Protocol Specifications
- **Streamable HTTP & SSE**: Fully implements MCP 2024-11-05 through 2025-11-25 specifications.
- **Scoped Client Tokens**: Mint Bearer tokens restricted to specific tool scopes (e.g. `devices:read`, `metrics:read`, `backups:read`, `db:read`) with custom rate limits and trust levels (L1–L5).
- **Vault-Backed Read-Only SQL**: Connect external PostgreSQL, MySQL, or SQLite databases through encrypted Vault storage, restricting queries to read-only transactions with automatic credential redaction.

## 2. OpenAI Plugin & SKILL.md Bundles
- Download the complete plugin archive via `GET /v1/mcp/plugin-pack.zip`.
- Includes OpenAI / Codex manifests (`plugin.json`, `.codex-plugin/plugin.json`, `.well-known/ai-plugin.json`), `.mcp.json` config, client setup snippets for ChatGPT, Codex, Claude, and Gemini, bundled `SKILL.md` playbooks, and interactive `ui://` MCP Apps HTML widgets.
