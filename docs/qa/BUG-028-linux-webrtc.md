# BUG-028: Explicit Linux WebRTC Settings

2026-11-24, base `0ed37bc`, untagged `0.1.0`. This user-requested change enables WebRTC in the Linux Tauri window. It does not close the reported Mac-to-Debian playback defect: the tested Debian engine still has no JavaScript `RTCPeerConnection` after enablement.

## Change and dependency scope

The Linux setup hook accesses the native WebView on its main thread and sets `enable-webrtc=true`. WebKitGTK also enables MediaStream. The implementation uses safe `webkit2gtk` `2.0.2` bindings with the `v2_38` API feature; this package was already a transitive dependency. Linux therefore requires WebKitGTK 2.38 or newer. No media crosses IPC and no capture permissions or autoplay policy are changed.

The ignored desktop lockfile is updated locally and retained with test artifacts; the root lockfile is unchanged. The existing broad Tauri dependency policy is preserved. A temporary attempt to constrain only Tauri's minor version failed clean Linux resolution because newer internal Tauri crates were selected; that constraint is absent from the final change.

The QA window-state command reads the native settings asynchronously on the UI thread. The existing initial-render regression requires the Linux settings to be enabled, and independently records JavaScript API availability. macOS returns null Linux settings and retains the existing checks.

## Debian regression and gate

Evidence: `/private/tmp/video-p2p-bug028/debian-final/`. Environment: Debian 13.7 arm64, WebKitGTK `2.54.0-1~deb13u3`, GTK `3.24.49-3`, Rust/Cargo 1.100.0, Node 22.23.5. The desktop resolved Tauri 2.12.7 and WebKitGTK bindings 2.0.2.

The isolated container first removes only the production enablement call, builds the real `gui-qa` client, and runs the existing Xvfb/D-Bus window smoke. It then restores the exact source and runs `bash scripts/check-debian.sh`.

| Observation | Without enablement | With enablement |
| --- | --- | --- |
| Native WebRTC setting | false | true |
| Native MediaStream setting | true | true |
| Initial-render settings regression | FAIL: Linux WebView did not enable WebRTC | PASS |
| Complete GUI smoke | 1 FAIL / 2 PASS | 3 PASS |
| JavaScript WebRTC API | Not accepted as a media check | Absent (`webRtcAvailable=false`) |

The final Debian gate passes both workspace format checks, strict Clippy, all Rust tests and probe example tests, 16 Node tests, 13 Python tests, the linked desktop build and all three real GUI checks. `exit-code.txt` and `regression-exit.txt` are both zero. Both Cargo workspaces are cleaned inside the container. The preliminary incompatible-dependency attempt and its cleanup remain in `debian/`; they are not reported as a pass.

The settings regression proves application configuration. It cannot establish a working receiver in a build that omits WebRTC. The [November 25 installed-app check](BUG-028-debian-installed.md) subsequently identifies the user's amd64 packages and reproduces the unavailable API. Actual remote media remains unverified, and BUG-028 stays blocked on that engine/runtime capability.

## macOS regression gate

Evidence: `/private/tmp/video-p2p-bug028/`. The initial root suite finds an unrelated mDNS-test teardown error after successful connection; it is retained as BUG-029. The unchanged full-suite retry passes. The first complete set of four browser probes passes real video/PCM, keyframe recovery where requested and process cleanup.

The final gate passes all formatting, strict Clippy, both Rust test suites, playback example tests, JS viewer tests, native extraction and required builds. Its ordinary WKWebView probe decodes 23 frames and 38,400 audio samples, then fails cleanup with EPERM against a same-UID zombie child; the diagnostic report is retained under BUG-025. This is a failed command despite successful media. The separate `browser-retry/` run passes all four required WebKit/Chrome playback/recovery commands, including cleanup, without changing code. The original failure remains unresolved and is not converted into a pass.

`node scripts/test-tauri-gui.mjs --scenario window-visibility --output /private/tmp/video-p2p-bug028/macos-gui` passes 3/3 actual Tauri GUI checks, including the changed async QA command, native visibility restoration and no unhandled frontend errors. Its processes are stopped.

README, architecture and QA checklist were reviewed and remain accurate: Linux playback is still unvalidated. The viewer, installation and Debian guides describe the setting, minimum API version and separate capability/playback limits. TODO tracks the completed setting separately from the unresolved media defect. No feature counter, version, release tag or full-project QA checkpoint is advanced.

## Review and cleanup

Relative Markdown links/anchors, shell-block syntax, tracked-text Cyrillic scan and `git diff --check` pass. Final code and documentation diffs were reviewed. Cargo metadata confirms the two repository-local target directories; no release bundle was generated. Both resolved lockfiles are saved in the QA directory. No owned browser/host/signaling/desktop QA process remains.

- `cargo clean`: PASS, 8,788 files / 1.9 GiB removed.
- `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml`: PASS, 11,070 files / 2.8 GiB removed.

Debian also cleans both workspaces (6,139 files / 1.0 GiB and 8,504 files / 1.9 GiB). Sources, download caches, user preferences and failed-probe evidence are preserved. Record-only updates after the final checks do not change the tested implementation.
