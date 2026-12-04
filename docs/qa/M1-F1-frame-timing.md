# M1-F1: Frame Presentation Timing

December 4, 2026; untagged `0.1.0`, source base `a3a8fa0` plus this implementation. Feature work continues at the user's request; the Debian bug investigation remains paused.

## Implemented Scope

The viewer observes optional video-frame metadata and reports mean estimated receive-to-display time in milliseconds for callbacks since its last report. The estimate uses only the receiver clock, rejects invalid/missing metadata and clears when observations stop. Observation belongs to the attached stream and viewer generation; pause clears pending measurements, disconnect and Stop cancel callbacks, and late callbacks cannot affect a replacement stream/session. No per-frame IPC or media copying is introduced.

The numeric value passes through the existing validated Rust timing report/snapshot into a separate desktop row. Older clients can omit it. No dependencies, lockfiles, package versions or release tags change.

This is a second bounded implementation task within M1-F1, following [receiver interval timing](M1-F1-receiver-timing.md). Native capture-to-RTP clock mapping remains absent: `TransportPublisher` writes sample durations, while native capture PTS is retained only in diagnostic summaries. Browser capture estimates therefore cannot establish actual capture latency. Sender clock mapping, A/V correlation, actual-source timing and the M1 acceptance gate remain open. The feature count stays at 0/5.

## Verification

Evidence directory: `artifacts/m1-f1-frame-timing-20261204/`. Final verification: all 21 commands in `final-verified-checks/results.json` and all 9 Tauri Viewer checks in `final-gui/viewer.json` pass. Environment: macOS 27.2.1 (26B131), arm64, WebKit 22625.2.8.11.9, Chrome 158.0.8127.108. Synthetic 64×36 H.264 video and Opus audio use local signaling/ICE with no external STUN/TURN; audio validation uses decoded PCM with zero output gain.

| Check | Result |
| --- | --- |
| JS lifecycle and frame measurements | PASS: 19 tests, including late callback dispatch, observed averages, zero/missing/invalid timestamps, duplicate/reset frames, pause/disconnect/stream/generation changes and unsupported APIs |
| Both Rust workspaces and compatibility | PASS: format, strict Clippy, tests/doctests, optional-field compatibility and atomic invalid-report rejection |
| WKWebView and Chrome normal/recovery | PASS: all four modes expose frame timing, publish numeric values through the real Rust bridge, decode pixels/PCM and stop cleanly |
| Real Tauri Viewer diagnostic row, pause and Stop | PASS: 9/9 checks; the new row displays `18.0ms`, pause clears the measurement, Stop renders `n/a` |
| Documentation | PASS: 262 local links/anchors, 62 shell blocks and tracked-text language scan |
| Artifact cleanup | PASS: `cargo clean` removed 1.9 GiB; desktop-workspace `cargo clean` removed 2.8 GiB |
| Actual-source latency/A/V skew and release QA | NOT RUN: remaining M1-F1 scope |
| Debian investigation | NOT RUN: paused by the user |

Mandatory command batch (final results recorded in `final-verified-checks/results.json`; initial evidence remains under `final-checks/`):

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
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa
node scripts/test-tauri-gui.mjs --scenario viewer --output artifacts/m1-f1-frame-timing-20261204/final-gui
git diff --check
```

README, architecture, media/viewer guides, QA checklist and TODO were reviewed and updated. Existing bug entries remain applicable and unchanged. This task does not close a bug, M1-F1, or a release gate.

The first batch passed 20/21 commands and all 9 Tauri Viewer checks. Chrome recovery failed the new timing assertion while video decoding continued. The initial implementation incorrectly required expected display time to follow actual compositor submission. The ordinary Chrome evidence contains a valid receiver sequence of receive=4462.8 ms, submission=4502.3 ms and expected display=4501.2 ms. The estimate may be in the past relative to submission. Validation now requires both times to follow receipt, without ordering the estimate against submission; a deterministic regression covers this case. Browser failures now retain frame metadata. Initial evidence is preserved in `final-checks/18.log` and `initial-chrome-recovery-failure.json`. This corrects the new uncommitted feature's validation; it does not establish a repair for historical browser/display failures.

Final receive-to-display examples are 9.89 ms (WKWebView normal), 13.14 ms (WKWebView recovery), 10.91 ms (Chrome normal), and 14.29 ms (Chrome recovery). These are averages of valid observed frames on synthetic local media, not comparative benchmarks or capture-to-render latency. Estimates earlier than receipt are omitted instead of being clamped into measured zeros.

The final documentation edits record results only; the tested code/configuration is unchanged. Probe and GUI runners report successful owned-process cleanup. No release bundles were produced.

Both workspace target directories were confirmed local to this repository before cleanup. `cargo clean` and `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` completed successfully after all tests/probes; both target directories are absent. Registry/download caches and user preferences were preserved.
