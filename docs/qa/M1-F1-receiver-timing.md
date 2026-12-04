# M1-F1: Receiver Timing Slice

December 4, 2026; untagged `0.1.0`, source base `47739d1` plus this implementation. The user requested feature work while the Debian BUG-028 investigation remains paused. This slice does not replace a bug fix or complete M1-F1/M1.

## Implemented Scope

The viewer derives video/audio jitter-buffer residence and video-decode durations from successive WebRTC reports, then sends optional millisecond values through validated Rust reports to the desktop diagnostic table. Measurements use new media counts per interval, with weighted aggregation for supported streams. Missing/invalid data, a new/reset stream, disconnection and an interval without new media yield unavailable values. A measured zero remains distinct from unavailable. Stop clears the values and a replacement viewer starts with a fresh baseline.

These are receiver processing measurements. Capture/playout correlation, clock mapping, A/V skew, actual-source end-to-end latency and performance acceptance remain open. Existing clients may omit the new report field; no dependency, package version or release tag changes.

## Verification

Evidence: `artifacts/m1-f1-receiver-timing-20261204/final-checks/` and `gui/`. The final command record contains 21 successful commands, including both Rust workspaces, doctests, native extraction and all four browser playback/recovery modes. Each browser exposes all three measurements, passes numeric values through the real Rust bridge, and clears them on Stop.

| Check | Result |
| --- | --- |
| JS lifecycle and timing calculations | PASS: 15 tests; interval weighting, zero/absent/invalid inputs, counter/timestamp/stream resets and connection epochs |
| Rust report validation and session lifecycle | PASS: reject invalid values atomically, support omitted timing, clear values on disconnection/Stop/reconnect, reject stale generations |
| WKWebView normal/recovery | PASS: actual decoded pixels/PCM, receiver timing and teardown |
| Chrome normal/recovery | PASS: actual decoded pixels/PCM, receiver timing and teardown |
| Real Tauri Viewer scenario | PASS: new timing rows contain millisecond values; Stop renders `n/a`; other playback/lifecycle checks pass |
| Documentation | PASS: local links/anchors, shell-block syntax and tracked-text language scan |
| Debian runtime/manual reconnect | NOT RUN: investigation remains paused at the user's request |
| Capture-to-render latency, A/V skew, physical output and release QA | NOT RUN: outside this implementation slice; M1-F1 remains incomplete |

One ordinary WKWebView interval reports video-buffer 15.13 ms, audio-buffer 10.45 ms and video-decode 1.35 ms. The ordinary Chrome interval reports 6.12 ms, 10.00 ms and 0.08 ms respectively. These examples verify the measurement path on synthetic 64×36 media; they are not comparative benchmarks or end-to-end latency results.

Executed commands:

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
node scripts/test-tauri-gui.mjs --scenario viewer --output artifacts/m1-f1-receiver-timing-20261204/gui
git diff --check
```

The initial sandboxed `cargo test -p app-core viewer --all-features` run passed the timing tests but failed socket-dependent cases with denied socket binding/no ICE candidates. The final unrestricted full suite passes those cases; no network behavior was changed to accommodate the sandbox. A missing test-only type import was corrected before the final gate.

README, architecture, media/viewer guides, QA checklist and TODO reflect the limited scope. Bug statuses and the feature counter remain unchanged. Browser/GUI runners stop their owned processes and retain reports; Cargo cleanup follows all builds/probes.

Both local Cargo workspaces were cleaned successfully after the final tests. The final documentation edits only record results and cleanup; they do not change the tested code. No release artifacts were produced by this slice.
