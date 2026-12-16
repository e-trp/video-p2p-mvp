# M1-F1: Sender Clock Calibration

December 7–16, 2026. Untagged `0.1.0`, source base `1f0fec2` plus this change. Feature work follows the previously recorded user direction to pause the bug queue.

## Scope

The existing encrypted bootstrap channel exchanges four timestamps to map sender Unix time into receiver performance time. The viewer requires three compatible replies, rejects malformed/stale/impossible responses, detects discontinuities, expires calibration, and clears state on disconnect/channel loss/Stop/replacement. RTT and estimated mapping uncertainty reach validated Rust snapshots and the desktop diagnostic table. Media remains outside IPC; browser capture estimates remain unused for production latency.

No dependency, lockfile or version changes. `ViewerTiming` adds two optional fields; older JSON reports deserialize them as unavailable. Rust struct literals need the fields or a default update. Older hosts may ignore the optional protocol and keep calibration unavailable. Detailed bounds, equations, wire format and precision assumptions are in [the media guide](../MEDIA_PIPELINE.md#sender-clock-calibration).

## December 7 Verification

Evidence: `artifacts/m1-f1-sender-clock-20261207/`. All 23 mandatory/supplemental commands pass in `checks/final-results.json`; individual commands and logs are retained. Environment: macOS 27.2.1 (26B131), arm64, system WKWebView, Chrome 158.0.8127.108, Node 26.14.0, Rust 1.100.1.

| Check | Result |
| --- | --- |
| Formatting and strict Clippy, both Rust workspaces | PASS |
| Root Rust tests/doctests and playback-probe example tests | PASS; transport includes two new protocol/boundary tests |
| Separate desktop workspace tests | PASS |
| JS viewer lifecycle and cleanup suites | PASS: 34/34, including five new clock/protocol/lifecycle scenarios |
| Python runner/distribution suites | PASS: 25/25 |
| Permission-free native extraction | PASS |
| WKWebView/Chrome ordinary playback and keyframe recovery | PASS: pixels/PCM, calibration, snapshot values and cleanup in all four modes |
| WKWebView/Chrome `--clock-sync` | PASS: existing RTCP round-trip/frame-estimate checks plus independent application calibration |
| Real Tauri Viewer | PASS: 10/10; clock rows populate with Auto Refresh disabled and return to `n/a` after Stop |
| Documentation/language validation | PASS: 282 local links/anchors, 65 shell blocks, tracked/untracked project-text scan |

The initial sandboxed runner could not bind some local TCP sockets (`Operation not permitted`), the media integration had no ICE candidates, and all six browser runners plus GUI startup failed with `listen EPERM`. These are environment restrictions, not claimed product regressions. `cargo test --all --all-features` and the seven browser/GUI commands were rerun with approved unrestricted execution and pass. `checks/results.json` and original logs preserve the unsuccessful attempt; `checks/07-unrestricted.log`, `checks/unrestricted-results.json` and numbered unrestricted logs retain the successful reruns. The final GUI evidence is `gui-final/viewer.json`.

Portable scenarios cover wire bytes and identities, precision/rate boundaries, sender processing exclusion, asymmetric paths, clock steps, malformed/duplicate/stale responses, expiry, generation/channel lifecycle, congestion and send failures. Browser probes require decoded pixels/PCM, fresh RTT/uncertainty through IPC, same-machine wall/performance-clock agreement and Stop cleanup. The GUI scenario checks the two diagnostic rows with Auto Refresh disabled.

Across the six final browser modes, absolute disagreement with the local clock reference is 0.26–1.05 ms; reported mapping uncertainty at observation is 1.93–2.61 ms. Every sample is within the test's uncertainty-plus-5-ms observation allowance. These results validate local conversion/units and transport interoperability, not cross-machine accuracy or capture latency. Synthetic H.264/Opus streams use zero audio output gain; no Screen Recording access, physical output-device check or external network is involved.

## December 9 Follow-up

The second run in `artifacts/m1-f1-sender-clock-20261209/` encountered three intermittent failures. The helper shutdown test timed out ([BUG-025](../BUGS.md#bug-025-macos-browser-gate-intermittently-fails-media-or-process-cleanup)), Chrome reported RTCP measurement counts without current RTT values ([BUG-032](../BUGS.md#bug-032-chrome-clock-probe-omits-rtcp-rtt-after-measurements)), and the real Tauri viewer timed out waiting for calibration ([BUG-033](../BUGS.md#bug-033-tauri-sender-clock-calibration-timeout)). The helper and Chrome retries passed, as did a Tauri run with exchange logging. None of those retries established a cause.

## December 16 Verification

Evidence is in `artifacts/m1-f1-sender-clock-20261216/`. The machine ran macOS 27.2.1 arm64, system WKWebView, Chrome 159.0.8154.59, Node 26.15.0 and Cargo 1.100.1. All peers used loopback with synthetic H.264 and Opus.

Five initial Tauri runs passed their UI checks. In `baseline3/viewer.json`, the fourth exchange started and ended at receiver time 5662 ms. The host measured 12 µs of processing. The old calculation produced −0.012 ms RTT and discarded the preceding three good samples. The focused Node regression failed before the change (`before.log`). It now accepts processing excesses of 12 and 999 µs with zero RTT and 1 ms uncertainty, rejects a full millisecond of excess and requires fresh calibration. A separate test checks that failed sends retain the one-second request limit. This addresses an observed reset without attributing the December 9 timeout to it.

For a controlled failure, a local copy of the Chrome clock probe required 10,000 sender reports in 12 seconds. It failed as intended and retained 119 remote-outbound statistics snapshots in `negative-failure.json` with no cleanup error. At 5613 ms the audio stream had its second RTT measurement and a current RTT of 1.862 ms while video omitted RTT. At 7038 ms video reported 1 ms while audio omitted RTT. Both were present at 12926 ms, then disappeared again. This illustrates why the last snapshot cannot establish whether an RTT was ever available. The tracked probe retains the original thresholds and deadline.

The 24 numbered commands in `checks.txt` passed. Logs 01–16 cover both workspaces (formatting, strict Clippy, 145 root tests, doctests, four example tests and one desktop test), 26 viewer tests, 10 cleanup tests, 25 Python tests, native extraction and fixture builds. Cargo emitted existing manifest warnings for `capture-linux` and the desktop homepage. Logs 17–24 cover ordinary playback, keyframe recovery, RTCP clock exchange and signaling loss in both browsers. Each run verified pixels, nonzero PCM, sender calibration and cleanup. Absolute local mapping errors were 0.14–1.53 ms with estimated uncertainty of 2.13–2.56 ms.

In the first post-change Tauri run (`gui-final/viewer.json`), a reply with 3 µs of host processing and identical receiver ticks completed the required third exchange. The player reported zero RTT with 1 ms uncertainty at sampling. The original eight-second GUI deadline was unchanged.

Three runs of `node scripts/test-tauri-gui.mjs --scenario viewer` passed 10/10 each (`gui-final`, `gui-final2`, `gui-final3`). The `--scenario viewer-visibility` run passed 11/11 (`gui-visibility`). The checks covered playback, diagnostic refresh, pause, Stop, Reconnect and restoration after hiding the QA window.

The final project-text scan found no Cyrillic prose across 175 tracked files. Validation passed for 294 local links/anchors and 63 shell blocks. Only evidence records changed after testing. No probe or build processes remained. Cargo metadata confirmed repository-local targets. `cargo clean` removed 3.8 GiB and `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` removed 5.6 GiB. Both targets are absent.

## Remaining Acceptance

This completes a clock-calibration prerequisite only. Actual source timestamps still need correlation with displayed video/audio; arbitrary remote clock changes, cross-machine drift, actual capture-to-render latency and A/V skew are unverified. A finite browser `captureTime` is not proof of correct source/time-domain mapping. Feature count remains 0/5, M1-F1 stays incomplete and the release gate remains open. No tag or push is part of this task.
