#!/usr/bin/env bash
# Build the private GTK3 WebRTC runtime; never install over system WebKit.
set -euo pipefail
work="${1:?Usage: build-linux-webkit.sh WORK_DIRECTORY}"
mkdir -p "$work"
work="$(cd "$work" && pwd)"
version=2.54.3
sha=2779c1b46f88762e8400650271ba14452dc4e30b37059981552d8b562b7d0862
archive="$work/webkitgtk-$version.tar.xz"
if [[ ! -f "$archive" ]]; then
  curl --fail --location --retry 3 "https://webkitgtk.org/releases/webkitgtk-$version.tar.xz" -o "$archive"
fi
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check
if [[ -f "$work/runtime/video-p2p-runtime.json" ]]; then
  python3 - "$work/runtime/video-p2p-runtime.json" "$sha" <<'PY'
import json, sys
metadata = json.load(open(sys.argv[1]))
assert metadata == {'version': '2.54.3', 'source_sha256': sys.argv[2], 'webrtc': True, 'gtk': 3}
PY
  exit 0
fi
tar -xf "$archive" -C "$work"
cmake -S "$work/webkitgtk-$version" -B "$work/build" -G Ninja \
  -DPORT=GTK -DUSE_GTK4=OFF -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DCMAKE_CXX_FLAGS_RELEASE='-O1 -DNDEBUG' \
  -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
  -DCMAKE_INSTALL_PREFIX="$work/runtime" \
  -DENABLE_WEB_RTC=ON -DUSE_GSTREAMER_WEBRTC=ON -DUSE_LIBRICE=OFF \
  -DENABLE_DOCUMENTATION=OFF -DENABLE_INTROSPECTION=OFF \
  -DENABLE_MINIBROWSER=OFF -DENABLE_WEBDRIVER=OFF \
  -DENABLE_API_TESTS=OFF -DENABLE_LAYOUT_TESTS=OFF
cmake --build "$work/build" --parallel "${WEBKIT_BUILD_JOBS:-2}"
cmake --install "$work/build" --strip
python3 - "$work/runtime/video-p2p-runtime.json" "$version" "$sha" <<'PY'
import json, sys
with open(sys.argv[1], 'w') as output:
    json.dump(dict(version=sys.argv[2], source_sha256=sys.argv[3], webrtc=True, gtk=3), output, indent=2)
    output.write('\n')
PY
