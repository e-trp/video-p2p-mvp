#!/usr/bin/env bash
# Build the private GTK3 WebRTC runtime; never install over system WebKit.
set -euo pipefail
if [[ -z ${1:-} || $1 == -* || $# -gt 2 || ( $# -eq 2 && $2 != --configure-only ) ]]; then
  echo "Usage: build-linux-webkit.sh WORK_DIRECTORY [--configure-only]" >&2
  exit 2
fi
work="$1"
if [[ ${2:-} == --configure-only && ( -e "$work/runtime" || -e "$work/build" ) ]]; then
  echo "Use a fresh work directory for the WebKit configuration check." >&2
  exit 1
fi
mkdir -p "$work"
work="$(cd "$work" && pwd)"
version=2.54.3
sha=2779c1b46f88762e8400650271ba14452dc4e30b37059981552d8b562b7d0862
prefix=/usr/lib/video-p2p/webkit
archive="$work/webkitgtk-$version.tar.xz"
if [[ ! -f "$archive" ]]; then
  curl --fail --location --retry 3 "https://webkitgtk.org/releases/webkitgtk-$version.tar.xz" -o "$archive"
fi
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check
if [[ -f "$work/runtime/video-p2p-runtime.json" ]]; then
  python3 - "$work/runtime/video-p2p-runtime.json" "$sha" "$prefix" <<'PY'
import json, sys
metadata = json.load(open(sys.argv[1]))
if metadata != dict(version='2.54.3', source_sha256=sys.argv[2], webrtc=True, gtk=3, prefix=sys.argv[3]):
    sys.exit('Incompatible cached WebKit runtime. Select a fresh work directory.')
PY
  exit 0
fi
tar -xf "$archive" -C "$work"
cmake -S "$work/webkitgtk-$version" -B "$work/build" -G Ninja \
  -DPORT=GTK -DUSE_GTK4=OFF -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DCMAKE_CXX_FLAGS_RELEASE='-O1 -DNDEBUG' \
  -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld -DCMAKE_SHARED_LINKER_FLAGS=-fuse-ld=lld \
  -DCMAKE_INSTALL_PREFIX="$prefix" -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_INSTALL_LIBEXECDIR=libexec \
  -DENABLE_WEB_RTC=ON -DUSE_GSTREAMER_WEBRTC=ON -DUSE_LIBRICE=OFF \
  -DUSE_LIBBACKTRACE=OFF -DENABLE_DOCUMENTATION=OFF -DENABLE_INTROSPECTION=OFF \
  -DENABLE_MINIBROWSER=OFF -DENABLE_WEBDRIVER=OFF \
  -DENABLE_API_TESTS=OFF -DENABLE_LAYOUT_TESTS=OFF
# WebKit can turn off requested features while resolving their dependencies.
for setting in "ENABLE_WEB_RTC 1" "USE_GSTREAMER_WEBRTC 1" "USE_GTK4 0" "USE_LIBBACKTRACE 0"; do
  if ! grep -Fxq "#define $setting" "$work/build/cmakeconfig.h"; then
    echo "Unexpected WebKit configuration. Expected $setting in cmakeconfig.h." >&2
    exit 1
  fi
done
if [[ ${2:-} == --configure-only ]]; then
  exit 0
fi
cmake --build "$work/build" --parallel "${WEBKIT_BUILD_JOBS:-2}"
# Release WebKit resolves helpers from the compiled prefix, even with WEBKIT_EXEC_PATH.
stage="$(mktemp -d "$work/stage.XXXXXX")"
DESTDIR="$stage" cmake --install "$work/build" --strip
mv -T "$stage$prefix" "$work/runtime"
python3 - "$work/runtime/video-p2p-runtime.json" "$version" "$sha" "$prefix" <<'PY'
import json, sys
with open(sys.argv[1], 'w') as output:
    json.dump(dict(version=sys.argv[2], source_sha256=sys.argv[3], webrtc=True, gtk=3, prefix=sys.argv[4]), output, indent=2)
    output.write('\n')
PY
