# Database package (`@myshell/database`)

MyShell uses SQLite with Drizzle ORM and `better-sqlite3`.

- Schema: `packages/database/src/schema.ts`
- Connection: `packages/database/src/connection.ts`
- Migrations: `packages/database/src/migrations/`
- Drizzle config: `packages/database/drizzle.config.ts`
- Database file: `SQLITE_PATH` (default `./data/myshell.sqlite`)

## Local development

```sh
pnpm install
pnpm --filter @myshell/database exec drizzle-kit push --config=drizzle.config.ts
pnpm typecheck
pnpm test
```

The server applies checked-in SQL migrations transactionally on startup. Back up the SQLite database and its WAL state before changing schema or deploying a new version. Docker Compose persists the database in the `myshell_sqlite_data` named volume.

## Security invariants
- Store only hashes of device credentials, MCP tokens and session tokens.
- Every repository query must scope resource access by the authenticated user UID.
- Keep raw terminal output out of audit metadata; store bounded, redacted summaries only.
- Pairing sessions expire and can be consumed once; enforce these properties transactionally in the service layer.
- New device policies default to read-only and shell-disabled.
- Do not create sample devices or activity records for real user accounts.
