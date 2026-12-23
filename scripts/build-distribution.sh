#!/usr/bin/env bash
# Build one native development installer; keep output outside Cargo target directories.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"
target="${1:?Usage: build-distribution.sh PLATFORM OUTPUT_DIRECTORY}"
output="${2:?An output directory is required}"
if [[ -n "${CARGO_TARGET_DIR:-}" || -n "${CARGO_BUILD_TARGET:-}" ]]; then
  echo "Use repository-local targets and a native build for distribution." >&2
  exit 1
fi
case "$target:$(uname -s):$(uname -m)" in
  macos-arm64:Darwin:arm64|macos-x86_64:Darwin:x86_64)
    bundle=dmg
    bundles=app,dmg
    export APPLE_SIGNING_IDENTITY=-
    ;;
  linux-amd64:Linux:x86_64)
    bundle=deb; bundles=deb
    : "${VIDEO_P2P_WEBKIT_RUNTIME:?A private WebRTC-enabled WebKit runtime is required}"
    : "${VIDEO_P2P_WEBKIT_SOURCE:?The matching WebKit source archive is required}"
    ;;
  *) echo "Unsupported platform or non-native architecture: $target" >&2; exit 1 ;;
esac

python3 -B scripts/distribution.py validate --tag "${RELEASE_TAG:-}"
# Use committed assets so packaging cannot dirty the checked-out release tree.
(cd apps/desktop/src-tauri && CI=true cargo tauri build --ci --bundles "$bundles" -- --locked)
bundle_dir=apps/desktop/src-tauri/target/release/bundle
if [[ "$bundle" == dmg ]]; then
  app="$bundle_dir/macos/VideoP2P.app"
  codesign --verify --deep --strict "$app"
  binary_arch="$(lipo -archs "$app/Contents/MacOS/desktop-app")"
  [[ "$binary_arch" == "$(uname -m)" ]]
  hdiutil verify "$bundle_dir"/dmg/*.dmg
else
  package=("$bundle_dir"/deb/*.deb)
  [[ "${#package[@]}" == 1 && -s "${package[0]}" ]]
  python3 -B scripts/bundle-linux-webkit.py "${package[0]}" "$VIDEO_P2P_WEBKIT_RUNTIME" "$VIDEO_P2P_WEBKIT_SOURCE"
  [[ "$(dpkg-deb --field "${package[0]}" Architecture)" == amd64 ]]
  python3 -B scripts/distribution.py inspect-deb "${package[0]}"
  dpkg-deb --info "${package[0]}"
  dpkg-deb --contents "${package[0]}"
fi
python3 -B scripts/distribution.py collect --platform "$target" \
  --bundle-dir "$bundle_dir" --output "$output"
