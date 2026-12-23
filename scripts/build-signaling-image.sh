#!/usr/bin/env bash
# Package the same binary for the artifact check and the published container.
set -euo pipefail
binary="${1:?Usage: build-signaling-image.sh BINARY IMAGE}"
image="${2:?Image name required}"
context="$(mktemp -d)"
trap 'rm -f "$context/signaling-server"; rmdir "$context"' EXIT
cp "$binary" "$context/signaling-server"
docker build -f ci/signaling/Dockerfile -t "$image" \
  --label "org.opencontainers.image.source=https://github.com/${GITHUB_REPOSITORY:-e-trp/video-p2p-mvp}" \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
  --label "org.opencontainers.image.version=${RELEASE_TAG:-development}" "$context"
python3 -B scripts/test-signaling-image.py "$image"
