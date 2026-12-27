#!/bin/sh
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DIST_DIR="$SCRIPT_DIR/dist"
VERSION="${MYSHELL_AGENT_VERSION:-1.1.1-go}"
SOURCE_TARBALL_NAME="myshell-agent-go-src.tar.gz"

mkdir -p "$DIST_DIR"
rm -f "$DIST_DIR"/myshell-agent-* "$DIST_DIR"/SHA256SUMS.txt "$DIST_DIR/$SOURCE_TARBALL_NAME"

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

# Package the exact source archive that the API serves to self-updaters.
tar -czf "$DIST_DIR/$SOURCE_TARBALL_NAME" --exclude=./dist --exclude=./.git -C "$SCRIPT_DIR" .

(
  cd "$DIST_DIR"
  set -- myshell-agent-linux-amd64 myshell-agent-linux-arm64 myshell-agent-darwin-amd64 myshell-agent-darwin-arm64 "$SOURCE_TARBALL_NAME"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$@" > SHA256SUMS.txt
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$@" > SHA256SUMS.txt
  else
    echo "Error: sha256sum or shasum is required to publish verified agent artifacts." >&2
    exit 1
  fi
)

echo "Built artifacts in $DIST_DIR:"
ls -lh "$DIST_DIR"
