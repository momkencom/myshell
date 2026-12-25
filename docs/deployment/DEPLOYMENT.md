# Deployment Guide

## Existing deployment artifacts

- `Dockerfile.server` builds the server application.
- `Dockerfile.browser-mcp` defines the browser runtime image.
- `.github/workflows/ci.yml` defines repository CI and development deployment validation.
- Operational scripts under `scripts/` include health checks, production startup and SQLite backup.

## Safe rollout

1. Build and test in the feature branch.
2. Verify migration compatibility against a disposable copy of the existing database.
3. Back up persistent SQLite data before migration.
4. Confirm environment variables and secret references without printing values.
5. Deploy only to the development environment after explicit authorization.
6. Verify readiness, agent connectivity and actual MCP discovery.
7. Promote to Production only after a separate explicit approval and rollback plan.

## Important

No deployment was performed as part of this implementation branch. CI configuration is not evidence of a successful deployment. Confirm Coolify auto-deploy settings in the deployment control plane before assuming push behavior.
