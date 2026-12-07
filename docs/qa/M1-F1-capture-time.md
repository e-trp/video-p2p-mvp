# M1-F1: Absolute Source Timestamps

Implementation and automated gate: December 4, 2026; final review: December 7, 2026. Untagged `0.1.0`, source base `d89f86d` plus this implementation. This feature task continues at the user's request while bug investigations remain paused.

## Scope And Compatibility

The macOS capture bridge maps CoreMedia source PTS to the sender system clock before queueing, retaining the original PTS separately. Raw and encoded sample contracts carry an optional Unix-microsecond value. H.264 preserves it; Opus follows the first sample of each packet across input-buffer boundaries. Missing/invalid clock mapping remains absent, including after gaps/reset and derived timestamp overflow.

H.264 and Opus offer the optional Absolute Capture Time RTP extension. Negotiated packets carry the source timestamp as NTP UQ32.32, including every fragment of an access unit. Missing metadata and receivers declining the extension remain supported. Media bytes still stay outside Tauri IPC. Rust struct callers must initialize the new optional field; there are no dependency, lockfile, package-version or IPC-schema changes.

RTP timestamp progression and RTCP generation remain unchanged. This establishes source-time metadata transport, not receiver clock synchronization, actual-source capture-to-display measurement, A/V skew or physical output timing. Browser capture estimates can use other inputs or interpolate missing metadata. Those acceptance checks remain open under M1-F1; the feature count stays 0/5 and no release tag is created.

## Verification

Evidence directory: `artifacts/m1-f1-capture-time-20261204/`. All 21 mandatory/supplemental commands pass in `checks/results.json`; all 9 Tauri Viewer checks pass in `gui/viewer.json`. The macOS arm64 probes use synthetic 64×36 H.264 and 48 kHz Opus, local signaling/ICE without external STUN/TURN, and decoded PCM analysis with zero output gain.

| Check | Result |
| --- | --- |
| Native CoreMedia extraction, timing conversion and lifecycle | PASS: midpoint conversion, invalid/overlong clock reads, overflow/underflow, epoch handling, sample extraction and Stop |
| NTP format/bounds and real negotiated SRTP metadata | PASS: 3 focused tests, including exact bytes on multiple video fragments and negotiated/unnegotiated peers |
| H.264/Opus propagation, missing mapping and reset | PASS: all 7 codec tests, including real encode/decode and first-sample metadata across buffer boundaries |
| Both Rust workspaces, JS/Python and native checks | PASS: formatting, strict Clippy, tests/doctests and supporting suites |
| WKWebView/Chrome normal and keyframe recovery | PASS: all four modes accept the extension, decode pixels/PCM, retain receiver timings and clean up |
| Real Tauri Viewer | PASS: 9/9 playback, diagnostics and lifecycle checks |
| Documentation | PASS: 267 local links/anchors, 63 shell blocks and tracked-text language scan |
| Artifact cleanup | PASS: both local Cargo workspaces cleaned after all probes; 1.9 GiB and 2.8 GiB removed |
| Actual-source timing, cross-machine clock mapping and A/V skew | NOT RUN: further M1-F1 implementation/acceptance required |
| Debian investigation and release QA | NOT RUN: paused investigation; release gate remains open |

Mandatory commands:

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
node scripts/test-tauri-gui.mjs --scenario viewer --output artifacts/m1-f1-capture-time-20261204/gui
git diff --check
```

The SRTP test uses local peers without external signaling/STUN/TURN, checks a fragmented H.264 access unit and an Opus packet against exact timestamp bytes, verifies that absent metadata cannot reuse an old timestamp, and repeats negotiation with a peer declining the extension. These packet-level checks are distinct from the real decoded browser probes. The synthetic playback host stamps generated media using the system clock; browser probes record extension offer/answer support and optional frame metadata without interpreting it as verified capture latency.

README, architecture, macOS capture, media/viewer guides, QA checklist and TODO were reviewed and updated. Existing bug records remain applicable and unchanged.

All four browser probes record `offered=true` and `accepted=true`, but their retained frame metadata omits `captureTime`. These short runs establish negotiation and playback compatibility, not later capture-estimate availability or accuracy. The next M1-F1 step must validate receiver clock convergence and frame correlation before adding a capture-to-display diagnostic; missing browser metadata must remain unavailable.

The subsequent [receive-only clock-exchange slice](M1-F1-clock-sync.md) adds RRTR/DLRR feedback and longer browser availability checks. It enables frame capture estimates in the tested browsers while leaving their clock domain, source correlation and actual latency acceptance open.

Final documentation edits record verification only and leave the tested code/configuration unchanged. Probe and GUI runners report successful owned-process cleanup. No release bundle was produced.

On December 7, both target directories were confirmed local to this repository. `cargo clean` and `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` completed successfully; both target directories are absent. Registry/download caches, source files and user preferences were preserved.
