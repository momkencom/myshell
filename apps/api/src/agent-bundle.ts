import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingHttpHeaders } from "node:http";

let cachedBundle: string | null = null;
let bundlePromise: Promise<string> | null = null;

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

export function buildUnixInstallScript(serverUrl: string): string {
  return `#!/usr/bin/env bash
set -euo pipefail
echo "=== MyShell Managed Agent Setup ==="

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js (v18+) is required to run the MyShell agent."
  echo "    Install Node.js from https://nodejs.org or your system package manager."
  exit 1
fi

SERVER_HOST='${serverUrl}'
CODE=""
NAME="$(hostname)"

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --code|-c) CODE="\${2:-}"; shift ;;
    --server|-s) SERVER_HOST="\${2:-}"; shift ;;
    --name|-n) NAME="\${2:-}"; shift ;;
    *) echo "[!] Unknown option: $1"; exit 1 ;;
  esac
  shift
done

CONFIG_DIR="\${MYSHELL_CONFIG_DIR:-$HOME/.myshell}"
BIN_DIR="$CONFIG_DIR/bin"
AGENT_PATH="$CONFIG_DIR/agent.mjs"
LAUNCHER_PATH="$BIN_DIR/myshell-agent"
mkdir -p "$CONFIG_DIR" "$BIN_DIR"

echo "[*] Downloading self-contained MyShell agent from $SERVER_HOST/agent.mjs..."
curl -fsSL "$SERVER_HOST/agent.mjs" -o "$AGENT_PATH"
chmod 700 "$AGENT_PATH"

cat <<'EOF' > "$LAUNCHER_PATH"
#!/usr/bin/env bash
exec node "$(dirname "$0")/../agent.mjs" "$@"
EOF
chmod 755 "$LAUNCHER_PATH"

echo "[✓] Standalone agent installed to $AGENT_PATH"
echo "[✓] Launcher created at $LAUNCHER_PATH"

if [ -n "$CODE" ]; then
  echo "[*] Enrolling device '$NAME' and establishing outbound TLS WebSocket tunnel..."
  exec node "$AGENT_PATH" --server "$SERVER_HOST" --code "$CODE" --name "$NAME"
elif [ -f "$CONFIG_DIR/agent.json" ]; then
  echo "[*] Reconnecting previously paired device..."
  exec node "$AGENT_PATH"
else
  echo "[!] No pairing code supplied."
  echo "    Run: node $AGENT_PATH --server $SERVER_HOST --code MSH-XXXX-YYYY"
  exit 1
fi
`;
}

export function buildPowerShellInstallScript(serverUrl: string): string {
  return `# MyShell Standalone Agent Windows PowerShell Setup
param(
  [string]$Code = $env:MYSHELL_CODE,
  [string]$Server = "${serverUrl}",
  [string]$Name = $env:COMPUTERNAME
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

Write-Host "[*] Downloading self-contained MyShell agent from $Server/agent.mjs..." -ForegroundColor Yellow
Invoke-WebRequest -Uri "$Server/agent.mjs" -OutFile $AgentPath -UseBasicParsing

'@echo off' + [Environment]::NewLine + 'node "%~dp0agent.mjs" %*' | Set-Content -Path $ShimPath -Encoding ASCII
Write-Host "[✓] Standalone agent installed to $AgentPath" -ForegroundColor Green

$CredFile = Join-Path $ConfigDir "agent.json"
if (-not $Code -and -not (Test-Path $CredFile)) {
  $Code = Read-Host "Enter Pairing Code (e.g. MSH-XXXX-YYYY)"
}

if ($Code) {
  Write-Host "[*] Enrolling '$Name' and opening outbound WebSocket tunnel..." -ForegroundColor Cyan
  & node $AgentPath --server $Server --code $Code --name $Name
} else {
  Write-Host "[*] Reconnecting previously paired device..." -ForegroundColor Cyan
  & node $AgentPath
}
`;
}
