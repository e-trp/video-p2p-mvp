#!/usr/bin/env bash
# Run inside ci/debian/Dockerfile; reports survive container removal via /artifacts.
set -euo pipefail
cd /workspace
test -z "${CARGO_TARGET_DIR:-}" || { echo "Use repository-local Cargo targets for cleanup" >&2; exit 1; }
mkdir -p /artifacts
test ! -e /artifacts/commands.log || { echo "Use a fresh artifacts directory" >&2; exit 1; }

cleanup() {
    local status=$?
    trap - EXIT
    cp Cargo.lock /artifacts/root-Cargo.lock || status=1
    if test -f apps/desktop/src-tauri/Cargo.lock; then
        cp apps/desktop/src-tauri/Cargo.lock /artifacts/desktop-Cargo.lock || status=1
    fi
    cargo clean > /artifacts/cleanup-root.log 2>&1 || status=1
    cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml > /artifacts/cleanup-desktop.log 2>&1 || status=1
    printf '%s\n' "$status" > /artifacts/exit-code.txt
    exit "$status"
}
trap cleanup EXIT

run() {
    local name=$1
    shift
    printf '%s:' "$name" | tee -a /artifacts/commands.log
    printf ' %q' "$@" | tee -a /artifacts/commands.log
    printf '\n' | tee -a /artifacts/commands.log
    "$@" 2>&1 | tee "/artifacts/$name.log"
}

run environment bash -c 'cat /etc/os-release; uname -m; rustc -Vv; cargo -V; node -v; dpkg-query -W libwebkit2gtk-4.1-0 libgtk-3-0t64'
run format-root cargo fmt --all -- --check
run format-desktop cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check
run clippy-root cargo clippy --locked --all-targets --all-features -- -D warnings
run clippy-desktop cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
run tests-root cargo test --locked --all --all-features
run tests-playback-probe cargo test --locked -p app-core --example playback_probe --all-features
run tests-capture-probe cargo test --locked -p capture-macos --example capture_probe --all-features
run tests-desktop cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features
run tests-viewer node --test apps/desktop/tests/viewer-player.test.mjs scripts/probe-cleanup.test.mjs
run tests-native-runner python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py
run tests-distribution python3 -B -m unittest discover -s scripts -p test_distribution.py
run tests-linux-runtime python3 -B -m unittest discover -s scripts -p test_linux_runtime.py
run build-desktop cargo build --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa
run desktop-smoke xvfb-run -a -s '-screen 0 1280x900x24' dbus-run-session -- \
    python3 -B scripts/test-linux-desktop-smoke.py --output /artifacts/desktop-smoke
