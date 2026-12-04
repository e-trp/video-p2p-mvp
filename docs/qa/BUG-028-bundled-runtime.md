# BUG-028: Bundled Debian WebRTC Runtime

December 2–4, 2026; source base `9ba1fe8`, untagged `0.1.0`. This is a focused defect repair, not a release or full-project QA checkpoint.

## Reproduction and cause

The artifact from [installer run 46844948057](https://github.com/e-trp/video-p2p-mvp/actions/runs/46844948057) passes its published SHA-256 checksums. Its deb declares the GStreamer dependencies but contains only the executable, launcher metadata and icons. It uses system WebKit, with no private engine. Its metadata reports `source_dirty=true`; the recorded commit is not claimed to identify a pristine installer tree.

On the user's Debian 13 amd64 / GNOME Wayland machine, system WebKitGTK `2.54.3-1~deb13u1` reports `RTCPeerConnection=undefined` with WebRTC/MediaStream enabled. The previously built private WebKitGTK 2.54.3 reports a function. These fresh capability results reproduce the missing-API cause independently of signaling and codecs. The original installed package was absent by the subsequent package inspection; no installed-executable identity is inferred from `dpkg-query -W` alone.

With the private engine, the unchanged Tauri player connects and decodes hundreds of frames, but reports zero video dimensions. Engine logs show a decoded size of 1144×720. The DOM video-track list is empty and canvas pixels are transparent. A controlled reattachment of the populated stream changes dimensions to 1144×720, populates the video-track list and returns the fixture pixel `[168, 64, 47, 255]`. This supplies a failing-before/passing-after rendering reproduction; counters alone are not acceptance.

## Implementation

- Attach a populated stream when a new track arrives, preserving existing tracks for both audio/video arrival orders. Duplicate events do not reload the player; stale events cannot revive stopped playback.
- Native fixture checks require actual pixels, changing image content and fresh nonzero decoded PCM with advancing RTP. They do not require WebKit's absent optional `totalSamplesReceived` statistic. Sound controls and peer/track Stop assertions remain required.
- Package a private GTK3 WebKitGTK 2.54.3 with WebRTC/GStreamer enabled and libnice. The upstream archive SHA-256 is `2779c1b46f88762e8400650271ba14452dc4e30b37059981552d8b562b7d0862`.
- Select private libraries/helper processes/injected bundle through the installed launcher. Preserve system libraries. Include matching source/license notices and the build script. Derive system dependencies from all packaged ELF files.
- Move the installer build baseline to Debian 13 amd64. Debian 12/Ubuntu require separate builds and acceptance. Configuration/preferences remain compatible.
- Before CI uploads installers, extract the final deb, verify the loaded private library paths, create a peer and require H.264/Opus in its offer. This is a capability gate, not pixel/audio or release certification.

## Verification and outstanding checks

The original local `/private/tmp/video-p2p-bug028-dec02/` directory was no longer present when work resumed on December 3. Debian evidence remains under `/tmp/video-p2p-bug028-dec02/` and `/tmp/video-p2p-bug028-20261130/`. Recovered reports and fresh local checks are retained under `artifacts/bug028-resumed-20261203/`. No credentials are stored in those artifacts.

- PASS: unchanged private-engine failure, controlled reattachment recovery, and repaired-player Mac-to-Debian pixel/PCM/mute/Stop scenarios (6/6 checks before the additional moving-pixel assertion).
- PASS: portable viewer lifecycle regressions, including both track orders, duplicates, Stop and stale callbacks; runtime provenance/missing-file/external-symlink/checksum validation and launcher argument/path isolation.
- PASS: private runtime bundled into a real deb; extracted-engine H.264/Opus peer-offer capability under Xvfb. System WebKit remains unchanged.
- PASS: the retained final Debian `dec03-play-guard/viewer.json` has 6/6 checks, 1144×720 pixels, 12,974 changed pixels, nonzero decoded PCM, mute controls and ended audio/video tracks. SHA-256 comparisons match the current player, GUI scenarios, lifecycle tests and runtime scripts to the tested Debian source copy.
- PASS: fresh macOS actual-source checks with the current `gui-qa` binary, both audio-on and audio-off (22/22 host/viewer checks). `python3 scripts/test-native-desktop-playback.py --output artifacts/bug028-resumed-20261203/mac-native` saves executable identity, moving-pixel/PCM evidence and process cleanup.
- PASS: ordinary client launch from the final extracted deb, initial Mac-to-Debian playback and Stop. The tested deb SHA-256 is `c55fb8d56ad3c359882e17fdcb44204fe1ed54e8a26cc7b38d8cf49d77ceb838`; its executable SHA-256 is `8294179e0288104678b4a43aa3831abfe7385bfa4bb7ab7f0317a820961309ee`. The already installed `/usr/lib/video-p2p/desktop-app` is older (`e48d5fbf4e61b48a34fae3feadb06cf6c106f3ba6307db95be3776179ffe5bc9`); it was not replaced during the resumed checks.
- PASS: diagnostic Refresh during initial playback updates the received counters (117 video RTP / 146 audio RTP / 80 decoded frames), while the live player subsequently reports 111 frames. Host capture/encode counters remain zero on the viewer. `package-foreground/round1-advancing.json` records this distinction.
- INCOMPLETE, user deferred: final ordinary-client Reconnect acceptance. Reconnect against a freshly prepared host receives RTP but can remain waiting with zero decoded video. In `package-focus-checked`, Accessibility reports the first window ACTIVE/SHOWING/VISIBLE, but the second SHOWING/VISIBLE without ACTIVE; `grab_focus` returns false. This is a possible observation/engine precondition, not an established cause. The user asked to leave this foreground-control check for later. Do not mark the defect closed.
- PASS, narrower control only: a temporary diagnostic scenario in the isolated Debian QA copy explicitly focuses the viewer and passes both native sessions, moving pixels/PCM and Stop (11/11 checks in `reconnect-before/viewer.json`). This does not certify the ordinary package's failed reconnect. The diagnostic script and source are retained with the evidence; production source is unchanged by that experiment.
- Harness limitations: early temporary Accessibility checks incorrectly read stale table snapshots with Auto Refresh disabled and expected the word “stopped” in the live player label. Corrected checks read the live frame count and the actual stopped/closed fields. A separate repeat also fails host video-publication progress; that attempt is not evidence of a Debian decoder failure. Failed attempts are retained.
- PASS: both macOS workspaces' format, strict Clippy and Rust tests (including doctests/example tests), JS lifecycle/cleanup tests, Python regressions, native extraction and all four WKWebView/Chrome playback/recovery modes. The retained Debian `linux-final-checks/results.json` records both workspaces and the portable gates passing on the matching source before the temporary diagnostic experiment. macOS-only probes do not run on Linux.
- NOT RUN: a fresh hosted installer workflow using the new source-build/cache path. The local package uses the previously built private engine, whose source/configuration were inspected; this is not evidence that the new workflow has executed.
- OPEN: physical audible devices/trusted gestures, wider OS/network/source scenarios, Linux capture/encoding, signing and the full release gate.

No new feature counter, version or release tag is advanced. README, architecture, installation, distribution, viewer guidance and TODO are updated within this scope; the QA checklist continues to distinguish capability, decoded playback and manual acceptance.

## Resumed command record

The following macOS commands passed; final validation and cleanup logs are retained with the resumed artifacts:

```bash
cargo fmt --all
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo fmt --all -- --check
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --all --all-features
cargo test -p app-core --example playback_probe --all-features
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features
node --test apps/desktop/tests/viewer-player.test.mjs scripts/probe-cleanup.test.mjs
python3 -B -m unittest discover -s scripts -p 'test_*.py'
sh scripts/test-macos-capture.sh
cargo build -p signaling-server
cargo build -p app-core --example playback_probe
node scripts/test-viewer-playback.mjs
node scripts/test-viewer-playback.mjs --keyframe-recovery
node scripts/test-viewer-playback.mjs --chrome
node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery
```

The native extraction check and browser probes use controlled media; they do not establish device/network release acceptance. The real-source runner is recorded separately above. No new hosted workflow, installed-package upgrade, or completed reconnect acceptance is claimed.

On December 4, the final 19-command local gate finished successfully before the request to pause further verification was processed; `final-checks/results.json` records every exit code as zero. Further package/foreground/hosted acceptance is deferred at the user's request. This commit preserves the implemented repair and the unresolved verification scope; it does not close BUG-028.

Local cleanup passed on December 4: `cargo clean` removed 2.1 GiB and `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` removed 2.8 GiB. No local verification processes remain. Debian cleanup and restoration of the temporary diagnostic GUI scenario are outstanding: the retained SSH connection no longer responds; further remote verification is paused. The final deb remains outside Cargo targets under `/tmp/video-p2p-bug028-dec02/`.
