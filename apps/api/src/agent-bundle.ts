import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingHttpHeaders } from "node:http";
import type { AgentDistributionStatus, AgentReleaseFallbackTier } from "@myshell/contracts";

let cachedBundle: string | null = null;
let bundlePromise: Promise<string> | null = null;

export function invalidateAgentBundleCache(): void {
  cachedBundle = null;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (typeof value === "string") return value.split(",")[0]?.trim() ?? "";
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].split(",")[0]?.trim() ?? "";
  }
  return "";
}

/**
 * Resolves a validated public origin from request headers to prevent header injection
 * inside generated install scripts.
 */
export function resolvePublicOrigin(headers: IncomingHttpHeaders): string {
  const rawProto = firstHeaderValue(headers["x-forwarded-proto"]).toLowerCase();
  const proto = rawProto === "https" || rawProto === "http" ? rawProto : "http";

  const rawHost = firstHeaderValue(headers["x-forwarded-host"]) || firstHeaderValue(headers.host);
  const safeHost = /^[a-zA-Z0-9._:-]+$/.test(rawHost) && rawHost.length > 0 && rawHost.length <= 253
    ? rawHost
    : "127.0.0.1:3000";

  return `${proto}://${safeHost}`;
}

export async function buildStandaloneAgentBundle(): Promise<string> {
  if (cachedBundle) return cachedBundle;
  if (bundlePromise) return bundlePromise;

  bundlePromise = (async () => {
    const req = createRequire(import.meta.url);
    const tsxEntry = req.resolve("tsx");
    const esbuildPath = req.resolve("esbuild", { paths: [tsxEntry] });
    const esbuild = req(esbuildPath) as {
      build: (options: Record<string, unknown>) => Promise<{
        outputFiles?: Array<{ text: string }>;
      }>;
    };

    const relativeAgentEntry = fileURLToPath(new URL("../../agent/src/cli.ts", import.meta.url));
    const entryPoint = existsSync(relativeAgentEntry)
      ? relativeAgentEntry
      : path.resolve(process.cwd(), "apps/agent/src/cli.ts");
    const result = await esbuild.build({
      entryPoints: [entryPoint],
      bundle: true,
      write: false,
      format: "esm",
      platform: "node",
      target: "node18",
      minify: false,
      external: ["playwright", "bufferutil", "utf-8-validate"],
      banner: {
        js: [
          "import { createRequire as __myshellCreateRequire } from \"node:module\";",
          "const require = __myshellCreateRequire(import.meta.url);",
        ].join("\n"),
      },
    });

    const output = result.outputFiles?.[0]?.text;
    if (!output) {
      throw new Error("failed-to-bundle-myshell-agent");
    }
    cachedBundle = output;
    return output;
  })();

  try {
    return await bundlePromise;
  } finally {
    bundlePromise = null;
  }
}

export interface InstallScriptOptions {
  npmPackage?: string;
  githubRepo?: string;
  releaseTag?: string;
}

const VALID_GITHUB_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const VALID_NPM_PACKAGE = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+(@[A-Za-z0-9._+-]+)?$/;
const VALID_RELEASE_TAG = /^[A-Za-z0-9._+-]{1,64}$/;

export function sanitizeGitHubRepo(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  return VALID_GITHUB_REPO.test(trimmed) ? trimmed : "";
}

export function sanitizeNpmPackage(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  return VALID_NPM_PACKAGE.test(trimmed) ? trimmed : "@myshell/agent";
}

export function sanitizeReleaseTag(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || trimmed === "latest") return "latest";
  return VALID_RELEASE_TAG.test(trimmed) ? trimmed : "latest";
}

export function resolveInstallScriptOptions(overrides?: InstallScriptOptions): Required<InstallScriptOptions> {
  return {
    npmPackage: sanitizeNpmPackage(overrides?.npmPackage ?? process.env["MYSHELL_AGENT_NPM_PACKAGE"]),
    githubRepo: sanitizeGitHubRepo(overrides?.githubRepo ?? process.env["MYSHELL_AGENT_GITHUB_REPO"]),
    releaseTag: sanitizeReleaseTag(overrides?.releaseTag ?? process.env["MYSHELL_AGENT_RELEASE_TAG"]),
  };
}

export function buildUnixInstallScript(serverUrl: string, options?: InstallScriptOptions): string {
  const resolved = resolveInstallScriptOptions(options);
  return `#!/usr/bin/env bash
set -euo pipefail
echo "=== MyShell Managed Agent Setup ==="

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js (v18+) is required to run the MyShell agent."
  echo "    Install Node.js from https://nodejs.org or your system package manager."
  exit 1
fi

SERVER_HOST='${serverUrl}'
NPM_PACKAGE="\${MYSHELL_AGENT_NPM_PACKAGE:-${resolved.npmPackage}}"
GITHUB_REPO="\${MYSHELL_AGENT_GITHUB_REPO:-${resolved.githubRepo}}"
RELEASE_TAG="\${MYSHELL_AGENT_RELEASE_TAG:-${resolved.releaseTag}}"
GITHUB_BASE_URL="\${MYSHELL_AGENT_GITHUB_BASE_URL:-https://github.com}"
SKIP_NPM=0
CODE=""
NAME="$(hostname)"
INSTALL_SERVICE=0
REPLACE_TOKEN=0

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --code|-c) CODE="\${2:-}"; shift ;;
    --server|-s) SERVER_HOST="\${2:-}"; shift ;;
    --name|-n) NAME="\${2:-}"; shift ;;
    --npm-package) NPM_PACKAGE="\${2:-}"; shift ;;
    --github-repo) GITHUB_REPO="\${2:-}"; shift ;;
    --release-tag) RELEASE_TAG="\${2:-}"; shift ;;
    --skip-npm) SKIP_NPM=1 ;;
    --service|--install-service) INSTALL_SERVICE=1 ;;
    --replace-token) REPLACE_TOKEN=1 ;;
    *) echo "[!] Unknown option: $1"; exit 1 ;;
  esac
  shift
done

CONFIG_DIR="\${MYSHELL_CONFIG_DIR:-$HOME/.myshell}"
BIN_DIR="$CONFIG_DIR/bin"
AGENT_PATH="$CONFIG_DIR/agent.mjs"
LAUNCHER_PATH="$BIN_DIR/myshell-agent"
mkdir -p "$CONFIG_DIR" "$BIN_DIR"

verify_sha256_if_available() {
  local target_file="$1"
  local checksum_url="$2"
  local tmp_sum
  tmp_sum="$(mktemp)"
  if ! curl -fsSL --connect-timeout 5 "$checksum_url" -o "$tmp_sum" 2>/dev/null; then
    rm -f "$tmp_sum"
    echo "[!] Required checksum unavailable: $checksum_url"
    return 1
  fi
  local expected
  expected="$(awk 'NR==1 { print $1 }' "$tmp_sum" | tr -cd '0-9a-fA-F')"
  rm -f "$tmp_sum"
  if [ "\${#expected}" -ne 64 ]; then
    echo "[!] Malformed checksum file at $checksum_url"
    return 1
  fi
  local actual=""
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$target_file" | awk '{ print $1 }')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$target_file" | awk '{ print $1 }')"
  else
    echo "[!] No SHA-256 utility available; refusing unverified agent"
    return 1
  fi
  if [ "$(echo "$actual" | tr 'A-Z' 'a-z')" != "$(echo "$expected" | tr 'A-Z' 'a-z')" ]; then
    echo "[!] Checksum verification failed for $checksum_url"
    return 1
  fi
  echo "[✓] Verified SHA-256 checksum ($expected)"
  return 0
}

try_install_from_npm() {
  if [ "$SKIP_NPM" -eq 1 ] || [ -z "$NPM_PACKAGE" ]; then
    return 1
  fi
  if ! [[ "$NPM_PACKAGE" =~ ^(@[a-z0-9._-]+/)?[a-z0-9._-]+(@[A-Za-z0-9._+-]+)?$ ]]; then
    echo "[!] Invalid npm package spec '$NPM_PACKAGE' — skipping npm resolution."
    return 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "[!] npm CLI not found — skipping npm resolution."
    return 1
  fi

  local npm_prefix="$CONFIG_DIR/npm-agent"
  mkdir -p "$npm_prefix"
  echo "[*] Attempting npm registry package resolution for '$NPM_PACKAGE'..."
  if ! npm --prefix "$npm_prefix" install --no-save --no-audit --no-fund --fetch-retries=0 --fetch-timeout=5000 "$NPM_PACKAGE" </dev/null >/dev/null 2>&1; then
    rm -rf "$npm_prefix"
    return 1
  fi

  local resolved_bin
  resolved_bin="$(NPM_PREFIX="$npm_prefix" NPM_PKG="$NPM_PACKAGE" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const rawPkg = process.env.NPM_PKG || "";
    const pkgName = rawPkg.startsWith("@") ? rawPkg.replace(/^(@[^/]+\\/[^@]+).*$/, "$1") : rawPkg.replace(/@.*$/, "");
    const pkgRoot = path.join(process.env.NPM_PREFIX, "node_modules", ...pkgName.split("/"));
    const pkgJsonPath = path.join(pkgRoot, "package.json");
    if (!fs.existsSync(pkgJsonPath)) process.exit(1);
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    let entry = "";
    if (typeof pkg.bin === "string") entry = pkg.bin;
    else if (pkg.bin && typeof pkg.bin === "object") entry = pkg.bin["myshell-agent"] || Object.values(pkg.bin)[0] || "";
    else if (typeof pkg.main === "string") entry = pkg.main;
    const candidate = entry ? path.resolve(pkgRoot, entry) : "";
    if (!candidate || !fs.existsSync(candidate) || !/\\.(m?js|cjs)$/i.test(candidate)) process.exit(1);
    process.stdout.write(candidate);
  ' 2>/dev/null || true)"

  if [ -z "$resolved_bin" ] || [ ! -f "$resolved_bin" ]; then
    rm -rf "$npm_prefix"
    return 1
  fi

  cp "$resolved_bin" "$AGENT_PATH.tmp"
  chmod 700 "$AGENT_PATH.tmp"
  mv "$AGENT_PATH.tmp" "$AGENT_PATH"
  echo "[✓] Resolved MyShell agent from npm package '$NPM_PACKAGE'"
  return 0
}

try_install_from_github_release() {
  if [ -z "$GITHUB_REPO" ]; then
    return 1
  fi
  if ! [[ "$GITHUB_REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    echo "[!] Invalid GitHub repository '$GITHUB_REPO' — expected <owner>/<repo>."
    return 1
  fi
  if ! [[ "$GITHUB_BASE_URL" =~ ^https://github\\.com$|^http://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?$ ]]; then
    echo "[!] Refusing untrusted GitHub release base URL: $GITHUB_BASE_URL"
    return 1
  fi
  if [ -n "$RELEASE_TAG" ] && [ "$RELEASE_TAG" != "latest" ] && ! [[ "$RELEASE_TAG" =~ ^[A-Za-z0-9._+-]{1,64}$ ]]; then
    echo "[!] Invalid release tag '$RELEASE_TAG'."
    return 1
  fi

  local release_prefix
  if [ -z "$RELEASE_TAG" ] || [ "$RELEASE_TAG" = "latest" ]; then
    release_prefix="$GITHUB_BASE_URL/$GITHUB_REPO/releases/latest/download"
  else
    release_prefix="$GITHUB_BASE_URL/$GITHUB_REPO/releases/download/$RELEASE_TAG"
  fi

  for asset in "agent.mjs" "myshell-agent.mjs"; do
    local asset_url="$release_prefix/$asset"
    local tmp_file
    tmp_file="$(mktemp "$CONFIG_DIR/agent.gh.XXXXXX")"
    echo "[*] Downloading MyShell agent from GitHub Releases ($asset_url)..."
    if curl -fsSL --connect-timeout 8 "$asset_url" -o "$tmp_file" 2>/dev/null && [ -s "$tmp_file" ]; then
      if verify_sha256_if_available "$tmp_file" "$asset_url.sha256"; then
        chmod 700 "$tmp_file"
        mv "$tmp_file" "$AGENT_PATH"
        echo "[✓] Downloaded standalone agent from GitHub Releases ($GITHUB_REPO @ $RELEASE_TAG)"
        return 0
      fi
    fi
    rm -f "$tmp_file"
  done

  return 1
}

try_install_from_server() {
  local tmp_file
  tmp_file="$(mktemp "$CONFIG_DIR/agent.srv.XXXXXX")"
  echo "[*] Downloading self-contained MyShell agent from $SERVER_HOST/agent.mjs..."
  if curl -fsSL --connect-timeout 10 "$SERVER_HOST/agent.mjs" -o "$tmp_file" && [ -s "$tmp_file" ]; then
    if verify_sha256_if_available "$tmp_file" "$SERVER_HOST/agent.mjs.sha256"; then
      chmod 700 "$tmp_file"
      mv "$tmp_file" "$AGENT_PATH"
      return 0
    fi
  fi
  rm -f "$tmp_file"
  return 1
}

if try_install_from_npm; then
  :
else
  if [ "$SKIP_NPM" -eq 0 ]; then
    echo "[!] npm registry resolution failed for '$NPM_PACKAGE' — falling back to GitHub Releases..."
  fi
  if try_install_from_github_release; then
    :
  else
    if [ -n "$GITHUB_REPO" ]; then
      echo "[!] GitHub Releases download failed for '$GITHUB_REPO' — falling back to server bundle..."
    fi
    if ! try_install_from_server; then
      echo "[!] Unable to resolve agent from npm, GitHub Releases, or $SERVER_HOST/agent.mjs."
      exit 1
    fi
  fi
fi

cat <<'EOF' > "$LAUNCHER_PATH"
#!/usr/bin/env bash
exec node "$(dirname "$0")/../agent.mjs" "$@"
EOF
chmod 755 "$LAUNCHER_PATH"

echo "[✓] Standalone agent installed to $AGENT_PATH"
echo "[✓] Launcher created at $LAUNCHER_PATH"

if [ "$REPLACE_TOKEN" -eq 1 ]; then
  if [ -r /dev/tty ]; then
    exec node "$AGENT_PATH" --replace-token </dev/tty
  fi
  exec node "$AGENT_PATH" --replace-token
elif [ -n "$CODE" ]; then
  if [ "$INSTALL_SERVICE" -eq 1 ]; then
    echo "[*] Enrolling device '$NAME' and installing background service..."
    exec node "$AGENT_PATH" --server "$SERVER_HOST" --code "$CODE" --name "$NAME" --install-service
  else
    echo "[*] Enrolling device '$NAME' and establishing outbound TLS WebSocket tunnel..."
    exec node "$AGENT_PATH" --server "$SERVER_HOST" --code "$CODE" --name "$NAME"
  fi
elif [ -f "$CONFIG_DIR/agent.json" ]; then
  if [ "$INSTALL_SERVICE" -eq 1 ]; then
    echo "[*] Installing background service for paired device..."
    exec node "$AGENT_PATH" --install-service
  else
    echo "[*] Reconnecting previously paired device..."
    exec node "$AGENT_PATH"
  fi
else
  echo "[!] No pairing code supplied."
  echo "    Run: node $AGENT_PATH --server $SERVER_HOST --code MSH-XXXX-YYYY --install-service"
  exit 1
fi
`;
}

export function buildPowerShellInstallScript(serverUrl: string, options?: InstallScriptOptions): string {
  const resolved = resolveInstallScriptOptions(options);
  return `# MyShell Standalone Agent Windows PowerShell Setup
param(
  [string]$Code = $env:MYSHELL_CODE,
  [string]$Server = "${serverUrl}",
  [string]$Name = $env:COMPUTERNAME,
  [string]$NpmPackage = $(if ($env:MYSHELL_AGENT_NPM_PACKAGE) { $env:MYSHELL_AGENT_NPM_PACKAGE } else { "${resolved.npmPackage}" }),
  [string]$GitHubRepo = $(if ($env:MYSHELL_AGENT_GITHUB_REPO) { $env:MYSHELL_AGENT_GITHUB_REPO } else { "${resolved.githubRepo}" }),
  [string]$ReleaseTag = $(if ($env:MYSHELL_AGENT_RELEASE_TAG) { $env:MYSHELL_AGENT_RELEASE_TAG } else { "${resolved.releaseTag}" }),
  [switch]$SkipNpm,
  [switch]$InstallService,
  [switch]$ReplaceToken
)

$ErrorActionPreference = "Stop"
Write-Host "=== MyShell Managed Agent Setup (Windows) ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning "Node.js (v18+) is required to run the MyShell agent."
  Write-Warning "Install Node.js from https://nodejs.org"
  exit 1
}

$ConfigDir = if ($env:MYSHELL_CONFIG_DIR) { $env:MYSHELL_CONFIG_DIR } else { Join-Path $env:USERPROFILE ".myshell" }
if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null }

$AgentPath = Join-Path $ConfigDir "agent.mjs"
$ShimPath = Join-Path $ConfigDir "myshell-agent.cmd"
$GitHubBaseUrl = if ($env:MYSHELL_AGENT_GITHUB_BASE_URL) { $env:MYSHELL_AGENT_GITHUB_BASE_URL } else { "https://github.com" }

function Try-InstallFromNpm {
  if ($SkipNpm -or -not $NpmPackage) { return $false }
  if ($NpmPackage -notmatch '^(@[a-z0-9._-]+/)?[a-z0-9._-]+(@[A-Za-z0-9._+-]+)?$') {
    Write-Warning "Invalid npm package spec '$NpmPackage'; skipping npm resolution."
    return $false
  }
  $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if (-not $npmCmd) { return $false }

  $NpmPrefix = Join-Path $ConfigDir "npm-agent"
  New-Item -ItemType Directory -Path $NpmPrefix -Force | Out-Null
  Write-Host "[*] Attempting npm registry resolution for '$NpmPackage'..." -ForegroundColor Yellow
  try {
    & $npmCmd.Source --prefix $NpmPrefix install --no-save --no-audit --no-fund --fetch-retries=0 --fetch-timeout=5000 $NpmPackage 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "npm-install-failed" }

    $env:NPM_PREFIX = $NpmPrefix
    $env:NPM_PKG = $NpmPackage
    $ResolvedBin = & node -e 'const fs=require("node:fs"),path=require("node:path");const r=process.env.NPM_PKG||"";const n=r.startsWith("@")?r.replace(/^(@[^/]+\\/[^@]+).*$/,"$1"):r.replace(/@.*$/,"");const root=path.join(process.env.NPM_PREFIX,"node_modules",...n.split("/"));const p=path.join(root,"package.json");if(!fs.existsSync(p))process.exit(1);const j=JSON.parse(fs.readFileSync(p,"utf8"));let e="";if(typeof j.bin==="string")e=j.bin;else if(j.bin&&typeof j.bin==="object")e=j.bin["myshell-agent"]||Object.values(j.bin)[0]||"";else if(typeof j.main==="string")e=j.main;const c=e?path.resolve(root,e):"";if(!c||!fs.existsSync(c)||!/\\.(m?js|cjs)$/i.test(c))process.exit(1);process.stdout.write(c);' 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $ResolvedBin -or -not (Test-Path $ResolvedBin)) { throw "npm-entry-missing" }

    Copy-Item -Path $ResolvedBin -Destination $AgentPath -Force
    Write-Host "[✓] Resolved MyShell agent from npm package '$NpmPackage'" -ForegroundColor Green
    return $true
  } catch {
    Remove-Item -Path $NpmPrefix -Recurse -Force -ErrorAction SilentlyContinue
    return $false
  }
}

function Try-InstallFromGitHubRelease {
  if (-not $GitHubRepo) { return $false }
  if ($GitHubRepo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') {
    Write-Warning "Invalid GitHub repository '$GitHubRepo'; expected owner/repo."
    return $false
  }
  if ($GitHubBaseUrl -notmatch '^https://github\\.com$|^http://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?$') {
    Write-Warning "Refusing untrusted GitHub release base URL."
    return $false
  }
  $Prefix = if (-not $ReleaseTag -or $ReleaseTag -eq "latest") {
    "$GitHubBaseUrl/$GitHubRepo/releases/latest/download"
  } else {
    "$GitHubBaseUrl/$GitHubRepo/releases/download/$ReleaseTag"
  }

  foreach ($Asset in @("agent.mjs", "myshell-agent.mjs")) {
    $AssetUrl = "$Prefix/$Asset"
    $TmpFile = "$AgentPath.gh.tmp"
    Write-Host "[*] Downloading MyShell agent from GitHub Releases ($AssetUrl)..." -ForegroundColor Yellow
    try {
      Invoke-WebRequest -Uri $AssetUrl -OutFile $TmpFile -UseBasicParsing
      if (-not (Test-Path $TmpFile) -or (Get-Item $TmpFile).Length -le 0) { throw "empty-download" }
      $SumText = (Invoke-WebRequest -Uri "$AssetUrl.sha256" -UseBasicParsing).Content
      $Expected = (($SumText -split '\\s+')[0] -replace '[^0-9a-fA-F]', '').ToLowerInvariant()
      if ($Expected.Length -ne 64) { throw "invalid-checksum" }
      $Actual = (Get-FileHash -Path $TmpFile -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($Actual -ne $Expected) { throw "checksum-mismatch" }
      Write-Host "[✓] Verified SHA-256 checksum ($Expected)" -ForegroundColor Green
      Move-Item -Path $TmpFile -Destination $AgentPath -Force
      Write-Host "[✓] Downloaded standalone agent from GitHub Releases ($GitHubRepo @ $ReleaseTag)" -ForegroundColor Green
      return $true
    } catch {
      Remove-Item -Path $TmpFile -Force -ErrorAction SilentlyContinue
    }
  }
  return $false
}

if (-not (Try-InstallFromNpm)) {
  if (-not $SkipNpm) {
    Write-Warning "npm registry resolution failed for '$NpmPackage' — falling back to GitHub Releases..."
  }
  if (-not (Try-InstallFromGitHubRelease)) {
    Write-Host "[*] Downloading self-contained MyShell agent from $Server/agent.mjs..." -ForegroundColor Yellow
    $ServerTmp = "$AgentPath.server.tmp"
    try {
      Invoke-WebRequest -Uri "$Server/agent.mjs" -OutFile $ServerTmp -UseBasicParsing
      if (-not (Test-Path $ServerTmp) -or (Get-Item $ServerTmp).Length -le 0) { throw "empty-server-download" }
      $ServerSumText = (Invoke-WebRequest -Uri "$Server/agent.mjs.sha256" -UseBasicParsing).Content
      $ServerExpected = (($ServerSumText -split '\\s+')[0] -replace '[^0-9a-fA-F]', '').ToLowerInvariant()
      if ($ServerExpected.Length -ne 64) { throw "invalid-server-checksum" }
      $ServerActual = (Get-FileHash -Path $ServerTmp -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($ServerActual -ne $ServerExpected) { throw "server-checksum-mismatch" }
      Move-Item -Path $ServerTmp -Destination $AgentPath -Force
      Write-Host "[✓] Verified server bundle SHA-256 checksum ($ServerExpected)" -ForegroundColor Green
    } finally {
      Remove-Item -Path $ServerTmp -Force -ErrorAction SilentlyContinue
    }
  }
}

'@echo off' + [Environment]::NewLine + 'node "%~dp0agent.mjs" %*' | Set-Content -Path $ShimPath -Encoding ASCII
Write-Host "[✓] Standalone agent installed to $AgentPath" -ForegroundColor Green

$CredFile = Join-Path $ConfigDir "agent.json"
if ($ReplaceToken) {
  & node $AgentPath --replace-token
  exit $LASTEXITCODE
}

if (-not $Code -and -not (Test-Path $CredFile)) {
  $Code = Read-Host "Enter Pairing Code (e.g. MSH-XXXX-YYYY)"
}

$ExtraArgs = @()
if ($InstallService) { $ExtraArgs += "--install-service" }

if ($Code) {
  Write-Host "[*] Enrolling '$Name'$(if ($InstallService) { ' and installing background service' } else { ' and opening outbound WebSocket tunnel' })..." -ForegroundColor Cyan
  & node $AgentPath --server $Server --code $Code --name $Name @ExtraArgs
} else {
  Write-Host "[*] $(if ($InstallService) { 'Installing background service' } else { 'Reconnecting previously paired device' })..." -ForegroundColor Cyan
  & node $AgentPath @ExtraArgs
}
`;
}

export function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function readAgentCliVersion(): string {
  try {
    const cliPath = fileURLToPath(new URL("../../agent/src/cli.ts", import.meta.url));
    const resolved = existsSync(cliPath)
      ? cliPath
      : path.resolve(process.cwd(), "apps/agent/src/cli.ts");
    const source = readFileSync(resolved, "utf8");
    const match = source.match(/const\s+AGENT_VERSION\s*=\s*"([^"]+)"/);
    return match?.[1] ?? "0.5.1";
  } catch {
    return "0.5.1";
  }
}

export async function getAgentDistributionStatus(
  serverUrl: string,
  overrides?: InstallScriptOptions,
): Promise<AgentDistributionStatus> {
  const resolved = resolveInstallScriptOptions(overrides);
  const bundle = await buildStandaloneAgentBundle();
  const unixScript = buildUnixInstallScript(serverUrl, resolved);
  const psScript = buildPowerShellInstallScript(serverUrl, resolved);

  const fallbackChain: AgentReleaseFallbackTier[] = [
    {
      id: "npm",
      label: "npm Registry",
      configured: Boolean(resolved.npmPackage),
      target: resolved.npmPackage,
      probeStatus: "ready",
      notes: "Checked first; falls back immediately on E404 or registry timeout.",
    },
    {
      id: "github-release",
      label: "GitHub Releases",
      configured: Boolean(resolved.githubRepo),
      target: resolved.githubRepo
        ? `https://github.com/${resolved.githubRepo}/releases/${
            resolved.releaseTag === "latest"
              ? "latest/download/agent.mjs"
              : `download/${resolved.releaseTag}/agent.mjs`
          }`
        : "Not configured (optional)",
      probeStatus: resolved.githubRepo ? "ready" : "not-configured",
      notes: "Verifies optional .sha256 digest before installing.",
    },
    {
      id: "server",
      label: "Self-Hosted Bundle",
      configured: true,
      target: `${serverUrl}/agent.mjs`,
      probeStatus: "reachable",
      httpStatus: 200,
      notes: "Guaranteed fallback served directly by this MyShell instance.",
    },
  ];

  return {
    version: readAgentCliVersion(),
    sha256: sha256Hex(bundle),
    sizeBytes: Buffer.byteLength(bundle, "utf8"),
    generatedAt: new Date().toISOString(),
    installerSha256: {
      unix: sha256Hex(unixScript),
      powershell: sha256Hex(psScript),
    },
    fallbackChain,
    activeGithubRepo: resolved.githubRepo,
    activeNpmPackage: resolved.npmPackage,
    releaseTag: resolved.releaseTag,
  };
}

async function headFixedHttpsUrl(url: string): Promise<{ ok: boolean; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "MyShell-Distribution-Check/1.0" },
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyAgentDistributionSources(
  serverUrl: string,
  overrides?: InstallScriptOptions,
): Promise<AgentDistributionStatus> {
  const status = await getAgentDistributionStatus(serverUrl, overrides);
  const pkgBaseName = status.activeNpmPackage.startsWith("@")
    ? status.activeNpmPackage.replace(/^(@[^/]+\/[^@]+).*$/, "$1")
    : status.activeNpmPackage.replace(/@.*$/, "");

  const npmUrl = `https://registry.npmjs.org/${encodeURIComponent(pkgBaseName)}`;
  const npmProbe = await headFixedHttpsUrl(npmUrl);

  let ghProbe: { ok: boolean; status: number } | null = null;
  if (status.activeGithubRepo) {
    const ghUrl =
      status.releaseTag === "latest"
        ? `https://github.com/${status.activeGithubRepo}/releases/latest/download/agent.mjs`
        : `https://github.com/${status.activeGithubRepo}/releases/download/${encodeURIComponent(status.releaseTag)}/agent.mjs`;
    ghProbe = await headFixedHttpsUrl(ghUrl);
  }

  return {
    ...status,
    generatedAt: new Date().toISOString(),
    fallbackChain: status.fallbackChain.map((tier) => {
      if (tier.id === "npm") {
        return {
          ...tier,
          probeStatus: npmProbe.ok
            ? "reachable"
            : npmProbe.status === 404
              ? "not-found"
              : "error",
          ...(npmProbe.status ? { httpStatus: npmProbe.status } : {}),
        };
      }
      if (tier.id === "github-release" && ghProbe) {
        return {
          ...tier,
          probeStatus: ghProbe.ok
            ? "reachable"
            : ghProbe.status === 404
              ? "not-found"
              : "error",
          ...(ghProbe.status ? { httpStatus: ghProbe.status } : {}),
        };
      }
      return tier;
    }),
  };
}
