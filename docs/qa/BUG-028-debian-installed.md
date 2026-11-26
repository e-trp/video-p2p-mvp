# BUG-028: Installed Debian Viewer Verification

2026-11-25. Documentation base `94bd069`, untagged `0.1.0`. The user requested launching and checking the already installed application over SSH. No application, system package, or saved configuration was replaced. This is installed-application diagnosis, not a release checkpoint or a code repair.

## Environment and identity

- Debian 13.8 amd64; kernel `6.12.107+deb13-amd64`; active GNOME Wayland desktop.
- Installed package `video-p2p` version `0.1.0`, executable `/usr/bin/desktop-app`, launcher `/usr/share/applications/VideoP2P.desktop`.
- Executable SHA-256: `de52c614a0c13444715086c4d3b845f7ac6f08c757d4871bc2a58717c7bbccd4`. Its source commit is unknown and is not equated with the local checkout.
- WebKitGTK `2.54.3-1~deb13u1`; GStreamer base/good `1.26.2-1+deb13u2`, bad `1.26.2-3+deb13u3`, libav `1.26.2-1+deb13u1`.
- Existing room `mac181-debian58`, signaling `10.38.6.58:17000`, empty ICE server field.
- Evidence on the Debian machine: `/tmp/video-p2p-installed-qa-20261125/`. No SSH password is retained there.

## Checks and results

| Check | Result | Evidence |
| --- | --- | --- |
| Installed package integrity (`dpkg -V video-p2p`) | PASS | Exit success, no changed-file output |
| Launch installed executable in active Wayland session | PASS | PID 1514625, native window and `Tauri runtime connected`; `initial-ui.txt` / `initial-ui.json` |
| Join Viewer through native AT-SPI button action | FAIL | `WebRTC playback is unavailable in this WebView. Update the system WebView and reconnect.`, `unsupported`, zero decoded frames; `join-existing.txt` |
| Saved signaling endpoint | BLOCKED | `ss -ltnp` finds no listener on port 17000 or 7000; application reports `signaling_unavailable` |
| Stop through native AT-SPI action | PASS | `viewer / stopped`, `session stopped`, stopped playback; `stop-ui.txt` |
| Reconnect through native AT-SPI action | FAIL | Same unsupported WebRTC error and zero decoded frames; `reconnect-ui.txt` |
| Reset through native AT-SPI action | PASS | `idle / idle`, original room/address retained; `reset-ui.txt` |
| Actual remote video/audio | BLOCKED | Missing viewer WebRTC API and unavailable saved signaling service; no media connection was established |

The inspection uses the installed application's accessibility tree and production controls, not the optional `gui-qa` build or a browser preview. `inspect.py` and `action.py` are retained beside the evidence. The app log is empty. The installed application was reset to idle, then closed through its native Close control before launching the source build described below.

## Independent system engine check

`/usr/bin/python3 -I /tmp/video-p2p-installed-qa-20261125/webkit-capability.py` creates a temporary GTK WebView using the installed WebKitGTK. It explicitly sets both WebRTC and MediaStream true, loads an HTML document with `http://localhost/` as its base, evaluates the browser APIs, and closes the window. The observed secure-context value is true. Results are retained in `webkit-capability.json`:

```json
{
  "webkit_version": "2.54.3",
  "enable_webrtc": true,
  "enable_media_stream": true,
  "secureContext": true,
  "RTCPeerConnection": "undefined",
  "MediaStream": "function",
  "h264": "probably",
  "opus": "probably"
}
```

This independently confirms that enabling the native setting does not expose the required API on this machine. It does not read back the installed application's own native settings or establish the distribution's exact build flags. `canPlayType` codec answers do not prove decoded WebRTC playback. Starting signaling alone cannot remove this API blocker.

The next acceptance step requires a Linux engine that actually exposes a working `RTCPeerConnection`, a reachable signaling service, and an actual Mac-to-Debian video/audio plus Stop/reconnect run. BUG-028 remains BLOCKED; no feature/version/tag or full-project QA status advances.

README, installation, architecture and the QA checklist were reviewed: their Linux media limitations remain accurate. The bug register, TODO and previous BUG-028 record now link this user-machine result.

## Local repository verification

The unchanged source at `94bd069` plus these documentation edits was checked on macOS. Logs and both resolved Cargo lockfiles are in `/private/tmp/video-p2p-debian-installed-20261125/`; `checks/results.json` preserves every initial command/exit code.

- PASS: `cargo fmt --all`, desktop `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml`, and both corresponding `-- --check` commands.
- PASS: `cargo clippy --all-targets --all-features -- -D warnings` and the same command with `--manifest-path apps/desktop/src-tauri/Cargo.toml`.
- PASS: `cargo test --all --all-features`, `cargo test -p app-core --example playback_probe --all-features`, and `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features`.
- PASS: `node --test apps/desktop/tests/viewer-player.test.mjs`, `node --test scripts/probe-cleanup.test.mjs` (8 checks), and Python unittest discovery for `test_native_desktop_runner.py` (13) and `test_distribution.py` (8).
- PASS: `sh scripts/test-macos-capture.sh`, `cargo build -p signaling-server`, and `cargo build -p app-core --example playback_probe`.
- FAIL: initial `node scripts/test-viewer-playback.mjs` decodes 24 frames / 42,240 audio samples, then teardown reports `kill EPERM`. The immediate process snapshot shows the same-UID child in zombie state. Original evidence is retained as `browser-failure.json` and `checks/14.log`; tracked under BUG-025.
- PASS on subsequent unrestricted execution: `node scripts/test-viewer-playback.mjs` and its `--keyframe-recovery`, `--chrome`, and `--chrome --keyframe-recovery` modes. Each verifies decoded pixels/PCM and cleanup, with recovery where requested. Logs are under `browser-unrestricted/`. An unchanged successful retry does not repair or erase the initial failure.
- PASS: relative Markdown links/anchors, shell-block syntax, tracked-text Cyrillic scan and `git diff --check`; the final documentation diff is reviewed.

No owned local verification process remains. Cargo metadata confirms repository-local targets, and both workspaces are cleaned after verification: `cargo clean` removes 8,788 files / 1.9 GiB; `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` removes 10,469 files / 2.5 GiB. No bundle was generated. No full-project release pass is claimed.

## Authorized source rebuild on the same Debian machine

The user subsequently authorized transferring the project and rebuilding as needed. A `git archive` of commit `94bd069` was extracted into `/home/evgeniy/video-p2p-mvp-qa-94bd069`. Archive SHA-256: `a68ebb3b0a4100d72e92985b8778f0136b4100e1dcc521b5d48435f16d1571ca`. This is a source snapshot, not a Git clone with history. `SOURCE.txt` records provenance and `RUN-LOCAL.txt` records launch/rebuild commands. No application source repair was made.

The following dependency installation succeeds, adding 25 packages / 18.7 MB with no existing package upgrades or removals:

```bash
sudo apt-get install -y --no-install-recommends \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev \
  patchelf xvfb xauth dbus-x11 openbox
```

Toolchain: Rust/Cargo 1.99.1, Node 20.19.2, CMake 3.31.6. The Linux JS lifecycle tests pass on that installed Node version; no macOS browser probe is claimed on Linux. Build environment uses `CARGO_BUILD_JOBS=2`, `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, and `RUST_TEST_THREADS=2`. The separately resolved desktop lockfile selects Tauri 2.12.7, `webkit2gtk` bindings 2.0.2 and Rust WebRTC 0.17.3; both lockfiles are retained with evidence.

`cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa` succeeds, followed by all 14 commands in `source-checks/results.json`:

- Both workspace formatting, format validation and strict all-target/all-feature Clippy.
- All root and desktop Rust tests, plus the playback-probe example tests.
- Viewer lifecycle/probe-cleanup Node tests and 13 portable Python native-runner tests.
- Signaling-server build, actual Xvfb/D-Bus/Openbox GUI smoke, and ordinary desktop build without `gui-qa`.

The GUI smoke passes 3/3 checks: complete initial render/production IPC, hidden-window restoration, and no unhandled frontend errors. Its native settings read back `linux_webrtc_enabled=true` and `linux_media_stream_enabled=true`, but `webRtcAvailable=false`. The isolated D-Bus session emits document-portal/GVFS mount warnings; no portal/media acceptance is inferred from the passing shell checks.

## Rebuilt Wayland client and running signaling

The ordinary executable and server are copied outside Cargo targets before launching. The desktop uses an isolated copy of the original preferences in `run/config`. The original installed package and original preference file are preserved.

| Scenario | Result | Evidence |
| --- | --- | --- |
| Ordinary source-build startup in active Wayland session | PASS | `source-initial.txt`, `Tauri runtime connected` |
| Project signaling server at `10.38.6.58:17000` | PASS | Listening TCP socket, server reports the room waiting for sender |
| Join Viewer with running server | FAIL for media; PASS for signaling | `source-joined.txt`: signaling `connected`, playback `unsupported`, zero decoded frames |
| Stop | PASS | `source-stopped.txt` |
| Reconnect with running server | FAIL for media | `source-reconnected.txt`: same unavailable-WebRTC message |
| Reset | PASS | `source-reset.txt`: `idle / idle` |

Thus rebuilding current application source and restoring signaling do not remove the missing WebRTC API. Actual Mac-to-Debian media remains blocked and BUG-028 stays unresolved.

Preserved binaries under `/home/evgeniy/video-p2p-mvp-qa-94bd069/bin`:

| Binary | SHA-256 |
| --- | --- |
| `desktop-app` | `71ca3fa4be8e889e2ae0a58ec59327697c140b58030bf9faecc7afdc4bea2a85` |
| `desktop-app-gui-qa` | `1be3d8b30f6cb8894f15eb749c585a8f81b6734e02e5a3e7a16e05cf9f67f277` |
| `signaling-server` | `4e18cd9506c6a32a4b51f4573bc8957bcd624ae0f438dcf6854ab71df0ce641a` |

The requested ordinary app (PID 1547498, idle) and signaling server (PID 1547496) remain running for the user. PIDs and logs are under `run/`; no automatic startup service was installed. Temporary GUI/engine test processes have exited. Remote Cargo metadata confirms the two targets are inside this source directory. `cargo clean` succeeds (5,741 files / 1.1 GiB) and desktop `cargo clean` succeeds (8,047 files / 2.2 GiB). Sources, preserved binaries, registry caches and preferences remain. A local evidence copy is `/private/tmp/video-p2p-debian-installed-20261125/debian-evidence.tar.gz`.
