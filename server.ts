import "reflect-metadata";
import http from "node:http";
import path from "node:path";
import express from "express";
import next from "next";
import { WebSocketServer } from "ws";
import type { LiveAgentResponsePayload } from "@myshell/relay";
import { mountNestApi, MyShellStore } from "./apps/api/src/server.js";
import { createMcpHttpHandler, MCP_ENDPOINT } from "./apps/mcp/src/index.js";

const HOST = "0.0.0.0";
const PORT = 3000;
const dev = process.env.NODE_ENV !== "production";

async function bootstrap() {
  const nextApp = next({
    dev,
    dir: path.resolve(process.cwd(), "apps/web"),
  });
  const nextHandler = nextApp.getRequestHandler();

  await nextApp.prepare();
  const nextUpgradeHandler = nextApp.getUpgradeHandler();

  const apiApp = express();
  apiApp.use(express.urlencoded({ extended: false }));
  const nestApp = await mountNestApi(apiApp);
  const store = nestApp.get(MyShellStore);

  const mcpApp = express();
  mcpApp.use(express.json({ limit: "64kb" }));
  mcpApp.all("/", createMcpHttpHandler(store));

  const rootApp = express();
  rootApp.use((req, res, nextFn) => {
    const pathname = req.url.split("?")[0] ?? "/";
    if (
      pathname === "/v1" ||
      pathname.startsWith("/v1/") ||
      pathname === "/.well-known/oauth-protected-resource" ||
      pathname === "/.well-known/oauth-authorization-server" ||
      pathname === "/oauth/register" ||
      pathname === "/oauth/authorize" ||
      pathname === "/oauth/token"
    ) {
      return apiApp(req, res, nextFn);
    }

    if (pathname === "/install.sh") {
      const proto = req.headers["x-forwarded-proto"] || "http";
      const host = req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1:3000";
      const serverUrl = `${proto}://${host}`;
      const script = `#!/usr/bin/env bash
set -e
echo "=== MyShell Managed Agent Setup ==="

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js (v18+) is required to run the MyShell agent."
  echo "    Please install Node.js from https://nodejs.org or via your system package manager."
  exit 1
fi

SERVER_HOST="${serverUrl}"
CODE=""
NAME="$(hostname)"

while [[ "$#" -gt 0 ]]; do
  case $1 in
    --code|-c) CODE="$2"; shift ;;
    --server|-s) SERVER_HOST="$2"; shift ;;
    --name|-n) NAME="$2"; shift ;;
    *) echo "Unknown parameter: $1"; ;;
  esac
  shift
done

if [ -z "$CODE" ]; then
  echo "[!] Error: Pairing code is required."
  echo "    Usage: curl -fsSL ${serverUrl}/install.sh | bash -s -- --code MSH-XXXX-YYYY"
  exit 1
fi

CONFIG_DIR="$HOME/.myshell"
mkdir -p "$CONFIG_DIR"

echo "[*] Enrolling device '$NAME' against $SERVER_HOST..."

ENROLL_RESP=$(curl -sS -X POST "$SERVER_HOST/v1/agents/enroll" \\
  -H "Content-Type: application/json" \\
  -d "{\\"code\\":\\"$CODE\\",\\"name\\":\\"$NAME\\",\\"hostname\\":\\"$(hostname)\\",\\"platform\\":\\"$(uname -s | tr '[:upper:]' '[:lower:]')\\"}")

DEVICE_ID=$(echo "$ENROLL_RESP" | grep -o '"id":"[^"]*' | cut -d'"' -f4)
AGENT_TOKEN=$(echo "$ENROLL_RESP" | grep -o '"agentToken":"[^"]*' | cut -d'"' -f4)

if [ -z "$DEVICE_ID" ] || [ -z "$AGENT_TOKEN" ]; then
  ERROR_MSG=$(echo "$ENROLL_RESP" | grep -o '"error":"[^"]*' | cut -d'"' -f4)
  echo "[!] Enrollment failed: \${ERROR_MSG:-Unknown error}"
  exit 1
fi

cat <<EOF > "$CONFIG_DIR/agent.json"
{
  "serverUrl": "$SERVER_HOST",
  "deviceId": "$DEVICE_ID",
  "agentToken": "$AGENT_TOKEN"
}
EOF
chmod 600 "$CONFIG_DIR/agent.json"

if [ ! -f "$CONFIG_DIR/policy.json" ]; then
  cat <<EOF > "$CONFIG_DIR/policy.json"
{
  "mode": "read-only",
  "shellEnabled": false,
  "allowedPaths": ["/srv/myshell-ro", "/var/log"],
  "blockedCommands": ["rm", "shutdown", "reboot", "sudo", "format", "dd"],
  "requireApprovalFor": ["write", "destructive", "privileged"]
}
EOF
fi

echo "[✓] Device enrolled successfully! ID: $DEVICE_ID"
echo "[✓] Configuration saved to $CONFIG_DIR/agent.json (chmod 0600)"
echo "[✓] Local policy ceiling active at $CONFIG_DIR/policy.json"
echo "[*] Launching MyShell connector agent via npx..."
npx tsx apps/agent/src/cli.ts --server "$SERVER_HOST" --code "$CODE" || node -e 'console.log("[*] Setup complete. Run: npx tsx apps/agent/src/cli.ts")'
`;
      res.setHeader("Content-Type", "text/x-shellscript; charset=utf-8");
      return res.send(script);
    }

    if (pathname === "/install.ps1") {
      const proto = req.headers["x-forwarded-proto"] || "http";
      const host = req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1:3000";
      const serverUrl = `${proto}://${host}`;
      const psScript = `# MyShell Agent Windows PowerShell Setup
param(
  [string]$Code,
  [string]$Server = "${serverUrl}",
  [string]$Name = $env:COMPUTERNAME
)

Write-Host "=== MyShell Managed Agent Setup (Windows) ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning "Node.js (v18+) is required to run the MyShell agent."
  Write-Warning "Please install Node.js from https://nodejs.org"
  exit 1
}

if (-not $Code) {
  Write-Host "Usage: irm ${serverUrl}/install.ps1 | iex; & myshell-agent -Code MSH-XXXX-YYYY"
  $Code = Read-Host "Enter Pairing Code"
}

$ConfigDir = Join-Path $env:USERPROFILE ".myshell"
if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir -Force | Out-Null }

Write-Host "[*] Enrolling device '$Name' against $Server..." -ForegroundColor Yellow

$Body = @{
  code = $Code
  name = $Name
  hostname = $env:COMPUTERNAME
  platform = "windows"
} | ConvertTo-Json

try {
  $Response = Invoke-RestMethod -Uri "$Server/v1/agents/enroll" -Method Post -Body $Body -ContentType "application/json"
  $DeviceId = $Response.device.id
  $Token = $Response.agentToken

  $Creds = @{
    serverUrl = $Server
    deviceId = $DeviceId
    agentToken = $Token
  } | ConvertTo-Json
  Set-Content -Path (Join-Path $ConfigDir "agent.json") -Value $Creds

  Write-Host "[✓] Device enrolled successfully! ID: $DeviceId" -ForegroundColor Green
  Write-Host "[✓] Credentials saved to $ConfigDir\\agent.json" -ForegroundColor Green
  Write-Host "[*] Launching agent tunnel..." -ForegroundColor Cyan
  npx tsx apps/agent/src/cli.ts --server $Server --code $Code
} catch {
  Write-Error "Enrollment failed: $_"
}
`;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.send(psScript);
    }
    const accept = typeof req.headers.accept === "string" ? req.headers.accept : "";
    const isNextMcpUiRequest =
      req.method === "GET" &&
      !req.headers.authorization &&
      (Boolean(req.headers.rsc) ||
        Boolean(req.headers["next-router-state-tree"]) ||
        accept.includes("text/html"));
    if (pathname === MCP_ENDPOINT && !isNextMcpUiRequest) {
      req.url = "/";
      return mcpApp(req, res, nextFn);
    }
    return nextHandler(req, res);
  });

  const server = http.createServer(rootApp);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_048_576, perMessageDeflate: false });

  server.on("upgrade", async (req, socket, head) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";
    if (dev && pathname.startsWith("/_next/")) {
      return nextUpgradeHandler(req, socket, head);
    }
    if (pathname !== "/ws/agent") {
      socket.destroy();
      return;
    }

    try {
      const authHeader = req.headers.authorization;
      const rawToken =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice("Bearer ".length).trim()
          : "";
      const verified = await store.verifyAgentToken(rawToken);
      const declaredDeviceId = req.headers["x-myshell-device-id"];
      if (
        !verified ||
        (typeof declaredDeviceId === "string" && declaredDeviceId !== verified.deviceId)
      ) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        store.relay.registerAgentSocket(verified.deviceId, verified.userUid, ws);
        void store.recordAgentHeartbeat(verified.deviceId);

        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              type?: string;
              payload?: LiveAgentResponsePayload;
            };
            if (msg.type === "heartbeat") {
              store.relay.touchAgentHeartbeat(verified.deviceId);
              void store.recordAgentHeartbeat(verified.deviceId);
              return;
            }
            if (msg.type === "result" && msg.payload?.requestId) {
              store.relay.handleAgentResponse(msg.payload);
            }
          } catch {
            // Ignore malformed agent message
          }
        });

        ws.on("close", () => {
          store.relay.unregisterAgentSocket(verified.deviceId, ws);
        });
        ws.on("error", () => {
          store.relay.unregisterAgentSocket(verified.deviceId, ws);
        });
      });
    } catch {
      socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
      socket.destroy();
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `MyShell platform (${dev ? "dev" : "prod"}) listening on http://${HOST}:${PORT}`,
    );
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start MyShell unified server:", err);
  process.exit(1);
});
