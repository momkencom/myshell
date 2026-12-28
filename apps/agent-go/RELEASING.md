# MyShell Agent GitHub Releases

The `.github/workflows/agent-release.yml` workflow builds and publishes Go agent binaries when a tag matching `vX.Y.Z-go` is pushed.

## Publish

1. Ensure the Go agent tests pass on the commit to release.
2. Create and push an annotated tag, for example:
   ```sh
   git tag -a v1.2.0-go -m "MyShell Agent v1.2.0-go"
   git push origin v1.2.0-go
   ```
3. GitHub Actions validates the agent, cross-compiles Linux (amd64/arm64), Windows (amd64), and macOS (amd64/arm64), then publishes a GitHub Release.

The release includes platform binaries, a Windows ZIP, `myshell-agent-go-src.tar.gz`, `SHA256SUMS.txt`, and `latest.json`. The checksum manifest covers the executable and source archive assets. The release workflow verifies the generated checksums before publishing.

## Manual run

Use **Actions → Agent Release → Run workflow** and supply an existing `vX.Y.Z-go` tag.

## Important

GitHub Releases are the canonical distribution output of this workflow. The current self-updater reads `/install/releases/latest.json` and `/install/releases/SHA256SUMS.txt` from the configured MyShell server. Publishing a GitHub Release alone does not mirror these assets to that server path; a separate authenticated deployment/sync step is required before server-based self-updates can consume a release.
