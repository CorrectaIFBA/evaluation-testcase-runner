#!/usr/bin/env bash
# Builds the isolate binary that the Runner image ships, and writes it to vendor/isolate/.
# The build runs in the Runner's base image, so the binary links against the same glibc,
# libcap and libseccomp as the image it runs in. Needs Docker. Commit the result.
#
# Usage: scripts/build-isolate.sh
set -euo pipefail

cd "$(dirname "$0")/.."

ISOLATE_VERSION="v2.7"
ISOLATE_COMMIT="8f185bb37f3f23e29b33b0c7727c91c13429abe3"
BUN_IMAGE="oven/bun:1.3"
OUT_DIR="vendor/isolate"

mkdir -p "$OUT_DIR"

docker run --rm \
  -v "$PWD/$OUT_DIR:/out" \
  -e ISOLATE_VERSION="$ISOLATE_VERSION" -e ISOLATE_COMMIT="$ISOLATE_COMMIT" -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  "$BUN_IMAGE" bash -euo pipefail -c '
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends \
      ca-certificates git gcc libc6-dev make pkg-config libcap-dev libseccomp-dev >/dev/null

    git clone -q --depth 1 --branch "$ISOLATE_VERSION" https://github.com/ioi/isolate.git /src
    cd /src

    test "$(git rev-parse HEAD)" = "$ISOLATE_COMMIT"

    make isolate 2>&1 | grep -v "libsystemd" || true
    test -x isolate

    install -m 0755 isolate /out/isolate
    install -m 0644 LICENSE /out/LICENSE
    chown "$HOST_UID:$HOST_GID" /out/isolate /out/LICENSE
  '

cat > "$OUT_DIR/SOURCE" <<SOURCE
isolate ${ISOLATE_VERSION} (commit ${ISOLATE_COMMIT})
source:   https://github.com/ioi/isolate
built in: ${BUN_IMAGE} by scripts/build-isolate.sh
target:   make isolate
sha256:   $(sha256sum "$OUT_DIR/isolate" | cut -d' ' -f1)
license:  GPL-2.0, see LICENSE
SOURCE

cat "$OUT_DIR/SOURCE"
