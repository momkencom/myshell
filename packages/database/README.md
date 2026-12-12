# Database package

The PostgreSQL schema is declared in src/schema.ts and uses Drizzle ORM.

## Generate migrations

From the repository root:

    pnpm --filter @myshell/database generate

The command creates SQL migrations and metadata under drizzle/. Review generated SQL before applying it. This repository does not run migrations automatically and no production database is configured.

## Security invariants
- Store only hashes of device credentials and pairing codes.
- All device records belong to an organization.
- Every API repository query must scope resource access by the authenticated organization membership, not a caller-supplied organization ID alone.
- Keep raw terminal output out of audit metadata; store bounded, redacted summaries only.
- Pairing sessions expire and can be consumed once; enforce these properties transactionally in the service layer.
- New device policies default to read-only and shell-disabled.
