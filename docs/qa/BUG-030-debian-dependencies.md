# BUG-030: Mandatory Debian Media Dependencies

December 1, 2026; source base `fcd9acb` plus the packaging changes in the commit titled `Require Debian media runtime dependencies`. Untagged `0.1.0`, ownership M7-F1. This fixes a dependency declaration defect; it does not complete M7, certify remote playback, or advance the feature counter.

## Implementation

`tauri.linux.conf.json` now requires WebKitGTK API 4.1 >= 2.38 and GStreamer base/good/bad/libav/nice packages in addition to `wmctrl`. APT resolves their transitive libraries. Runtime plugins are dynamically loaded and cannot be inferred solely from executable linkage. Tauri retains its GTK/WebKit defaults.

`distribution.py inspect-deb PACKAGE.deb` reads the actual archive's `Depends`. The distribution build calls it before collecting/uploading an installer. It requires the configured entries and GTK; missing entries, alternative-only dependencies, and changed/missing configured version bounds fail. Portable regression coverage includes accepted whitespace and Debian's GTK t64 package name. There is no dependency-downloading maintainer script or private WebKit replacement.

## Debian Package and Package-Manager Verification

Environment: user's Debian 13.8 amd64, GNOME Wayland, WebKitGTK `2.54.3-1~deb13u1`, source copy `/home/evgeniy/video-p2p-qa-fcd9acb`. Tauri CLI `2.10.1` was installed with `npm install --prefix /tmp/video-p2p-deps-20261201/tauri --no-audit --no-fund @tauri-apps/cli@2.10.1`; application dependencies retain the November 30 resolved lockfile (Tauri 2.12.7).

Build from `apps/desktop/src-tauri`, with Cargo on PATH:

```bash
CARGO_BUILD_JOBS=2 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 \
  /tmp/video-p2p-deps-20261201/tauri/node_modules/.bin/tauri build --debug --bundles deb
```

This produces a real ordinary application `.deb` without `gui-qa`. It is a **debug Debian 13 verification artifact**, not the Debian 12 release-matrix artifact. The package is preserved outside Cargo targets at `/tmp/video-p2p-deps-20261201/VideoP2P_0.1.0_amd64.deb` on Debian and `artifacts/debian-dependencies-20261201/VideoP2P_0.1.0_amd64.deb` locally. SHA-256: `f88e3e224b55f9829c737b2d75404bd813b18e3ea6e1bc29af439cbfd33bcc17`.

| Check | Result | Evidence |
| --- | --- | --- |
| Tauri bundling and amd64 metadata | PASS | `package-build.log`; `dpkg-deb --field` reports `video-p2p` 0.1.0, amd64 |
| Actual archive mandatory dependency guard | PASS | `python3 -B scripts/distribution.py inspect-deb /tmp/video-p2p-deps-20261201/VideoP2P_0.1.0_amd64.deb` |
| Existing system APT simulation | PASS | No upgrades/removals; would install only `video-p2p`, since this machine already has the required libraries/plugins |
| Empty package-state APT simulation without recommendations | PASS | All five GStreamer packages, WebKit, GTK t64, wmctrl, and transitive dependencies selected |
| Negative control with original dependency list | PASS | Repacked archive is rejected by the guard; the same empty-state APT simulation omits `gstreamer1.0-nice` |
| Executable library resolution | PASS | `ldd` on extracted `usr/bin/desktop-app` has no `not found` entries |
| Production executable startup from extracted package | PASS | Isolated preferences, Wayland session, system WebKit; AT-SPI observes `Tauri runtime connected`. `/proc/PID/maps` verifies system library path; process closed afterward |
| Portable distribution regressions on Debian | PASS | 9 tests |
| Actual clean-machine installation/removal | NOT RUN | APT dependency planning is verified, but no system package installation was performed |
| Full remote pixel/audio/viewer lifecycle acceptance | FAIL / BLOCKED | Separate BUG-028; private engine still reports zero element dimensions despite decoded frames |

Executed APT simulations (neither changes the installed package state):

```bash
apt-get --simulate --no-install-recommends install \
  /tmp/video-p2p-deps-20261201/VideoP2P_0.1.0_amd64.deb
touch /tmp/video-p2p-deps-20261201/empty-status
apt-get --simulate --no-install-recommends \
  -o Dir::State::status=/tmp/video-p2p-deps-20261201/empty-status install \
  /tmp/video-p2p-deps-20261201/VideoP2P_0.1.0_amd64.deb
```

The empty status file models dependency resolution for an uninstalled system; it is not a clean-VM installation test. `package-regression.py` retains the assertions and the control package with the original dependencies. `package-launch.py` retains startup/cleanup checks; no user preferences are changed.

Evidence is under `/tmp/video-p2p-deps-20261201/` on Debian, with the log/script snapshot in local `/private/tmp/video-p2p-deps-20261201/remote-evidence.tar.gz`.

## Local Mandatory Gate

Executed on macOS; logs and exact command results are under `/private/tmp/video-p2p-deps-20261201/checks/`. Both workspace checks cover the packaging/configuration tree; Rust/media implementation is unchanged.

- PASS: `cargo fmt --all`, `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml`, and both corresponding `-- --check` commands.
- PASS: `cargo clippy --all-targets --all-features -- -D warnings`, and the same desktop command with `--manifest-path apps/desktop/src-tauri/Cargo.toml`.
- PASS: `cargo test --all --all-features` after unrestricted execution, `cargo test -p app-core --example playback_probe --all-features`, and `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features`, including doctests where present.
- PASS: `node --test apps/desktop/tests/viewer-player.test.mjs`, `node --test scripts/probe-cleanup.test.mjs`, Python unittest discovery for `test_native_desktop_runner.py` and `test_distribution.py` (9 distribution tests).
- PASS: `sh scripts/test-macos-capture.sh`, `cargo build -p signaling-server`, and `cargo build -p app-core --example playback_probe`.
- PASS outside the sandbox: `node scripts/test-viewer-playback.mjs`, with `--keyframe-recovery`, with `--chrome`, and with `--chrome --keyframe-recovery`. All four verify decoded pixels/PCM and cleanup; recovery modes also verify feedback recovery. Separate logs/results are in `browser-unrestricted/`.

Initial sandboxed root tests fail on local socket `EPERM` and unavailable ICE candidates; each browser mode fails to bind its local listener with `EPERM`. These environmental failures are retained. The unrestricted root command exits 0 (tool transcript), and all four unrestricted browser commands exit 0. No assertions were relaxed. Existing unrelated intermittent bugs remain open.

## Scope and Documentation

The coordinated actual Mac-to-Debian repeat is recorded in [BUG-028 stream evidence](BUG-028-mac-debian-stream.md): the granted host publishes real fixture media and stops successfully; the private Debian engine reports 530 decoded frames but zero video element dimensions, so pixel/audio/viewer lifecycle acceptance remains incomplete. The user's observation of an image is preserved separately. The package dependency repair cannot enable WebRTC code omitted from the system engine.

Distribution, installation, TODO, the QA checklist and bug register are updated. README, architecture and viewer guide were reviewed; their Linux playback limitations and component boundaries remain accurate. Local links/anchors, shell examples, authored Cyrillic scan and final diff checks pass. No version bump, release tag, push or publication is made.

## Final Verification and Cleanup

After the final packaging edits, all 20 mandatory commands pass in one unrestricted run; exact command/exit-code records and full logs, including the root tests, are in `/private/tmp/video-p2p-deps-20261201/final-checks/`. Documentation-only result updates follow this run. The documentation checker verifies 246 relative links/anchors and 24 shell blocks; tracked text, including hidden files, has no authored Cyrillic prose.

Both local target directories were confirmed through Cargo metadata before cleanup. `cargo clean` removes 8,786 files / 1.9 GiB; `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` removes 10,507 files / 2.5 GiB. In the separate Debian QA source copy, the same commands remove 0 root files and 7,772 desktop files / 2.5 GiB. Metadata confirms both remote targets are inside that QA copy. Packages, resolved lockfiles, runtime libraries and retained QA executables are saved outside targets; the user's other source tree and private WebKit build are preserved.

Owned Mac host/fixture, Debian viewer, extracted package and browser probes are stopped. The temporary Debian signaling process started for this task is stopped. No system package installation/removal or user preference replacement occurred. The local artifact directory additionally retains both Debian Cargo lockfiles, the packaging diff, build-scope metadata and SHA-256 checksums. BUG-030 is closed within the dependency-declaration scope; BUG-028 and release QA remain open.
