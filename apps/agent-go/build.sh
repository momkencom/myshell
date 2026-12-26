#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DIST_DIR="$SCRIPT_DIR/dist"
VERSION="${MYSHELL_AGENT_VERSION:-1.1.0-go}"

mkdir -p "$DIST_DIR"
rm -f "$DIST_DIR"/myshell-agent-* "$DIST_DIR"/SHA256SUMS.txt

build_target() {
  os="$1"
  arch="$2"
  ext=""
  if [ "$os" = "windows" ]; then
    ext=".exe"
  fi
  out="$DIST_DIR/myshell-agent-${os}-${arch}${ext}"
  echo "Building ${os}/${arch} -> ${out}"
  (
    cd "$SCRIPT_DIR"
    CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" \
      go build -trimpath -ldflags="-s -w -X main.agentVersion=${VERSION}" \
      -o "$out" ./cmd/myshell-agent
  )
}

build_target linux amd64
build_target linux arm64
build_target darwin amd64
build_target darwin arm64
build_target windows amd64
build_target windows arm64

(
  cd "$DIST_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum myshell-agent-* > SHA256SUMS.txt
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 myshell-agent-* > SHA256SUMS.txt
  fi
)

echo "Built artifacts in $DIST_DIR:"
ls -lh "$DIST_DIR"
