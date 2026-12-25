import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Express, Request, Response } from "express";

const ALLOWED_BINARY_ARTIFACTS = new Set([
  "myshell-agent-linux-amd64",
  "myshell-agent-linux-arm64",
  "myshell-agent-darwin-amd64",
  "myshell-agent-darwin-arm64",
]);

const SOURCE_TARBALL_NAME = "myshell-agent-go-src.tar.gz";

function resolveInstallerOrigin(req: Request): string {
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost && /^[a-zA-Z0-9.:-]+$/.test(forwardedHost)) {
    const proto = forwardedProto === "http" ? "http" : "https";
    return `${proto}://${forwardedHost}`;
  }
  const configured = process.env["APP_URL"]?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  const host = req.get("host");
  if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
    const proto = req.secure || req.protocol === "https" ? "https" : "http";
    return `${proto}://${host}`;
  }
  return "https://shell.momken.com";
}

function getAgentGoDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "apps/agent-go"),
    path.resolve(process.cwd(), "../agent-go"),
    path.resolve(process.cwd(), "../../apps/agent-go"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "go.mod"))) {
      return dir;
    }
  }
  return candidates[0]!;
}

function getAgentDistDir(): string {
  return path.join(getAgentGoDir(), "dist");
}

export function renderRemoteLinuxInstallerScript(serverUrl: string): string {
  const safeServerUrl = /^https?:\/\/[a-zA-Z0-9.:-]+(?:\/[^\s"'`$\\]*)?$/.test(serverUrl)
    ? serverUrl.replace(/\/+$/, "")
    : "https://shell.momken.com";

  return `#!/bin/sh
set -eu

# MyShell Go Connector Agent Remote Installer
# Usage:
#   curl -fsSL ${safeServerUrl}/install/remote-linux.sh | sh
#   curl -fsSL ${safeServerUrl}/install/remote-linux.sh | sh -s -- --verify-device --qr
#   curl -fsSL ${safeServerUrl}/install/remote-linux.sh | sh -s -- --code 2HYD-3DJD3 --service
#   curl -fsSL ${safeServerUrl}/install/remote-linux.sh | sh -s -- --setup-key msh_setup_... --service

DEFAULT_SERVER_URL="${safeServerUrl}"
SERVER_URL="$DEFAULT_SERVER_URL"
INSTALL_DIR=""
FROM_SOURCE=0
DO_VERIFY_DEVICE=0
DO_QR=0
DO_KEY_CHALLENGE=0
DO_SERVICE=0
DO_FULL_ACCESS=0
DO_READONLY=0
PAIR_CODE=""
SETUP_KEY=""
AGENT_TOKEN=""
DEVICE_NAME=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --server)
      SERVER_URL="$2"; shift 2 ;;
    --server=*)
      SERVER_URL="\${1#*=}"; shift ;;
    --dir)
      INSTALL_DIR="$2"; shift 2 ;;
    --dir=*)
      INSTALL_DIR="\${1#*=}"; shift ;;
    --from-source)
      FROM_SOURCE=1; shift ;;
    --verify-device)
      DO_VERIFY_DEVICE=1; shift ;;
    --qr)
      DO_QR=1; shift ;;
    --key-challenge)
      DO_KEY_CHALLENGE=1; shift ;;
    --code)
      PAIR_CODE="$2"; shift 2 ;;
    --code=*)
      PAIR_CODE="\${1#*=}"; shift ;;
    --setup-key)
      SETUP_KEY="$2"; shift 2 ;;
    --setup-key=*)
      SETUP_KEY="\${1#*=}"; shift ;;
    --token)
      AGENT_TOKEN="$2"; shift 2 ;;
    --token=*)
      AGENT_TOKEN="\${1#*=}"; shift ;;
    --name)
      DEVICE_NAME="$2"; shift 2 ;;
    --name=*)
      DEVICE_NAME="\${1#*=}"; shift ;;
    --full-access)
      DO_FULL_ACCESS=1; shift ;;
    --readonly|--read-only)
      DO_READONLY=1; shift ;;
    --service)
      DO_SERVICE=1; shift ;;
    -h|--help)
      echo "MyShell Go Connector Agent Installer"
      echo "Options: --server URL --dir PATH --from-source --verify-device --qr --code CODE --setup-key KEY --token TOK --key-challenge --name NAME --full-access --readonly --service"
      exit 0 ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1 ;;
  esac
done

case "$SERVER_URL" in
  https://*|http://localhost*|http://127.0.0.1*) ;;
  *)
    echo "Error: SERVER_URL must use https:// (or http://localhost for local dev)." >&2
    exit 1 ;;
esac

detect_os() {
  raw_os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  case "$raw_os" in
    linux) echo "linux" ;;
    darwin) echo "darwin" ;;
    *)
      echo "Unsupported OS: $raw_os" >&2
      exit 1 ;;
  esac
}

detect_arch() {
  raw_arch="$(uname -m)"
  case "$raw_arch" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    *)
      echo "Unsupported architecture: $raw_arch" >&2
      exit 1 ;;
  esac
}

verify_sha256() {
  file_path="$1"
  expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$file_path" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$file_path" | awk '{print $1}')"
  else
    echo "Warning: neither sha256sum nor shasum found; skipping checksum verification." >&2
    return 0
  fi
  if [ "$actual" != "$expected" ]; then
    echo "Checksum verification failed for $file_path" >&2
    echo "Expected: $expected" >&2
    echo "Actual:   $actual" >&2
    exit 1
  fi
}

OS="$(detect_os)"
ARCH="$(detect_arch)"
ARTIFACT="myshell-agent-\${OS}-\${ARCH}"

if [ -z "$INSTALL_DIR" ]; then
  if [ "$(id -u)" -eq 0 ] || [ -w /usr/local/bin ]; then
    INSTALL_DIR="/usr/local/bin"
  else
    INSTALL_DIR="\${HOME:-/tmp}/.local/bin"
  fi
fi
mkdir -p "$INSTALL_DIR"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

BIN_PATH="$TMP_DIR/myshell-agent"
INSTALLED_FROM=""

if [ "$FROM_SOURCE" -eq 0 ]; then
  echo "Checking prebuilt binary for \${OS}/\${ARCH} from \${SERVER_URL}..."
  SUMS_FILE="$TMP_DIR/SHA256SUMS.txt"
  if curl -fsSL "\${SERVER_URL}/install/releases/SHA256SUMS.txt" -o "$SUMS_FILE" 2>/dev/null; then
    EXPECTED_SUM="$(awk -v target="$ARTIFACT" '$2 == target || $2 == "*"target {print $1}' "$SUMS_FILE" | head -n 1)"
    if [ -n "$EXPECTED_SUM" ]; then
      if curl -fsSL "\${SERVER_URL}/install/releases/\${ARTIFACT}" -o "$BIN_PATH" 2>/dev/null; then
        verify_sha256 "$BIN_PATH" "$EXPECTED_SUM"
        chmod 0755 "$BIN_PATH"
        INSTALLED_FROM="prebuilt (\${ARTIFACT}, SHA-256 verified)"
      fi
    fi
  fi
fi

if [ -z "$INSTALLED_FROM" ]; then
  if ! command -v go >/dev/null 2>&1; then
    echo "Error: No prebuilt binary available for \${OS}/\${ARCH} and 'go' toolchain is not installed." >&2
    echo "Install Go 1.22+ (https://go.dev/dl/) and re-run this installer, or ask your administrator to publish \${ARTIFACT}." >&2
    exit 1
  fi
  echo "No prebuilt binary found; building myshell-agent from Go source tarball..."
  SRC_TAR="$TMP_DIR/myshell-agent-go-src.tar.gz"
  SRC_DIR="$TMP_DIR/src"
  mkdir -p "$SRC_DIR"
  curl -fsSL "\${SERVER_URL}/install/releases/myshell-agent-go-src.tar.gz" -o "$SRC_TAR"
  tar -xzf "$SRC_TAR" -C "$SRC_DIR"
  (
    cd "$SRC_DIR"
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$BIN_PATH" ./cmd/myshell-agent
  )
  chmod 0755 "$BIN_PATH"
  INSTALLED_FROM="source (go build)"
fi

TARGET_BIN="\${INSTALL_DIR}/myshell-agent"
CLI_LINK="\${INSTALL_DIR}/myshell"
mv "$BIN_PATH" "$TARGET_BIN"
ln -sf "$TARGET_BIN" "$CLI_LINK"
echo "Installed myshell-agent (and 'myshell' CLI alias) to \${TARGET_BIN} [\${INSTALLED_FROM}]"

if [ "$DO_VERIFY_DEVICE" -eq 1 ]; then
  set -- verify-device --server "$SERVER_URL"
  [ "$DO_QR" -eq 1 ] && set -- "$@" --qr
  [ "$DO_KEY_CHALLENGE" -eq 1 ] && set -- "$@" --key-challenge
  [ -n "$DEVICE_NAME" ] && set -- "$@" --name "$DEVICE_NAME"
  [ "$DO_FULL_ACCESS" -eq 1 ] && set -- "$@" --full-access
  [ "$DO_READONLY" -eq 1 ] && set -- "$@" --readonly
  "$TARGET_BIN" "$@"
elif [ -n "$PAIR_CODE" ] || [ -n "$SETUP_KEY" ] || [ -n "$AGENT_TOKEN" ]; then
  set -- enroll --server "$SERVER_URL"
  [ -n "$PAIR_CODE" ] && set -- "$@" --code "$PAIR_CODE"
  [ -n "$SETUP_KEY" ] && set -- "$@" --setup-key "$SETUP_KEY"
  [ -n "$AGENT_TOKEN" ] && set -- "$@" --token "$AGENT_TOKEN"
  [ -n "$DEVICE_NAME" ] && set -- "$@" --name "$DEVICE_NAME"
  [ "$DO_FULL_ACCESS" -eq 1 ] && set -- "$@" --full-access
  [ "$DO_READONLY" -eq 1 ] && set -- "$@" --readonly
  [ "$DO_KEY_CHALLENGE" -eq 1 ] && set -- "$@" --key-challenge
  "$TARGET_BIN" "$@"
fi

if [ "$DO_SERVICE" -eq 1 ]; then
  "$TARGET_BIN" service install
  "$TARGET_BIN" service start || true
fi

if [ "$DO_VERIFY_DEVICE" -eq 0 ] && [ -z "$PAIR_CODE" ] && [ -z "$SETUP_KEY" ] && [ -z "$AGENT_TOKEN" ]; then
  echo ""
  echo "Next steps:"
  echo "  myshell pair --server \${SERVER_URL} --code 2HYD-3DJD3"
  echo "  myshell repair --server \${SERVER_URL} --code 2HYD-3DJD3"
  echo "  myshell pair --server \${SERVER_URL} --web --qr"
  echo "  myshell update --server \${SERVER_URL}"
  echo "  myshell service install && myshell service start"
fi
`;
}

function buildChecksumsManifest(distDir: string): string {
  if (!fs.existsSync(distDir)) return "";
  const lines: string[] = [];
  for (const name of [...ALLOWED_BINARY_ARTIFACTS].sort()) {
    const filePath = path.join(distDir, name);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
    const hash = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
    lines.push(`${hash}  ${name}`);
  }
  return lines.join("\n") + (lines.length > 0 ? "\n" : "");
}

export function mountAgentInstallerRoutes(app: Express): void {
  app.get("/install/remote-linux.sh", (req: Request, res: Response) => {
    const origin = resolveInstallerOrigin(req);
    const script = renderRemoteLinuxInstallerScript(origin);
    res
      .status(200)
      .setHeader("Content-Type", "text/x-shellscript; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .setHeader("X-Content-Type-Options", "nosniff")
      .send(script);
  });

  app.get("/install/releases/SHA256SUMS.txt", (_req: Request, res: Response) => {
    const manifest = buildChecksumsManifest(getAgentDistDir());
    if (!manifest) {
      res.status(404).type("text/plain").send("no-prebuilt-artifacts\n");
      return;
    }
    res
      .status(200)
      .setHeader("Content-Type", "text/plain; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .setHeader("X-Content-Type-Options", "nosniff")
      .send(manifest);
  });

  app.get("/install/releases/:artifact", (req: Request, res: Response) => {
    const artifact = String(req.params["artifact"] ?? "").trim();

    if (artifact === SOURCE_TARBALL_NAME) {
      const srcDir = getAgentGoDir();
      if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
        res.status(404).json({ error: "agent-go-source-not-found" });
        return;
      }
      res.setHeader("Content-Type", "application/gzip");
      res.setHeader("Content-Disposition", `attachment; filename="${SOURCE_TARBALL_NAME}"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");

      const child = spawn(
        "tar",
        ["-czf", "-", "--exclude=dist", "--exclude=.git", "-C", srcDir, "."],
        { shell: false, stdio: ["ignore", "pipe", "pipe"] },
      );
      child.stdout.pipe(res);
      child.on("error", () => {
        if (!res.headersSent) res.status(500).json({ error: "tarball-stream-failed" });
        else res.end();
      });
      res.on("close", () => {
        if (!child.killed) child.kill("SIGTERM");
      });
      return;
    }

    if (!ALLOWED_BINARY_ARTIFACTS.has(artifact)) {
      res.status(404).json({ error: "artifact-not-found" });
      return;
    }

    const filePath = path.join(getAgentDistDir(), artifact);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.status(404).json({ error: "artifact-not-published", artifact });
      return;
    }

    res
      .status(200)
      .setHeader("Content-Type", "application/octet-stream")
      .setHeader("Content-Disposition", `attachment; filename="${artifact}"`)
      .setHeader("Cache-Control", "no-store")
      .setHeader("X-Content-Type-Options", "nosniff");
    fs.createReadStream(filePath).pipe(res);
  });
}
