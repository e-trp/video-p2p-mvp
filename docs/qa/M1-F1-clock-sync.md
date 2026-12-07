# M1-F1: Receive-Only RTCP Clock Exchange

December 7, 2026. Untagged `0.1.0`, source base `d4c5d62` plus this implementation. Feature work continues at the user's request while bug investigations remain paused.

## Scope

H.264/Opus negotiate `rrtr` feedback. Their native RTCP reader tasks answer receiver reference reports with DLRR blocks, enabling a receive-only browser to measure RTCP round trips and begin clock estimation. Replies preserve the receiver identity/reference and account for application processing delay using a monotonic clock. Storage and reply frequency are bounded; unrelated feedback, duplicates, unknown clocks and invalid/overflowing delays are ignored. Media/keyframe handling remains independent of GUI polling. No dependencies, public APIs, IPC schemas or versions change.

The new `--clock-sync` browser probe waits for repeated sender reports, audio/video RTCP RTT measurements and finite frame capture estimates. Normal probes still permit unavailable estimates. Both modes retain decoded pixel/PCM, receiver timing and Stop assertions.

This is a completed transport prerequisite, not completed M1-F1 acceptance. RTP timestamps still advance from durations; sender reports still describe that RTP/send-time relation. The test does not establish that a browser estimate uses the absolute source-time extension, has the correct receiver time origin, or tracks actual captured media. Production capture-to-display latency stays unavailable; feature count remains 0/5 and the release gate remains open.

## Verification

Evidence directory: `artifacts/m1-f1-clock-sync-20261207/`. All 23 mandatory/supplemental commands pass in `checks/final-results.json`; the initial logs and focused reruns are retained. The final six browser scenarios pass in `checks/browser-final-results.json`, and all 9 real Tauri Viewer checks pass in `gui/viewer.json`. The environment is macOS arm64.

| Check | Result |
| --- | --- |
| Clock reply unit tests | PASS: network bytes/SSRC, NTP middle bits and era wrap, monotonic 16.16 delay, duplicate/rate boundaries, unrelated reports, unavailable clock, invalid/overflowing time |
| Both Rust workspaces and JS/Python/native checks | PASS: formatting, strict Clippy, tests/doctests, lifecycle and extraction suites |
| WKWebView/Chrome normal and keyframe recovery | PASS: all four final modes decode pixels/PCM, retain receiver timings and clean up |
| WKWebView/Chrome clock-exchange probes | PASS: repeated audio/video RTCP round trips, finite frame capture estimates, pixels/PCM and Stop |
| Real Tauri Viewer | PASS: 9/9 playback, diagnostic and lifecycle checks |
| Documentation/language scan | PASS: 274 local links/anchors, 65 shell blocks and tracked/untracked project-text language scan |
| Owned-process and both Cargo workspace cleanup | PASS: runners report cleanup, final process inspection finds no remaining probe/build processes, and both `cargo clean` commands succeed |
| Accurate source/receiver mapping, A/V skew, actual capture/device/network acceptance | NOT RUN: further M1-F1 implementation/acceptance required |
| Debian investigation and full release QA | NOT RUN: investigation paused; release gate remains open |

Commands are retained in `checks/final-results.json`; `checks/results.json` and `checks/reruns.json` preserve the initial run and corrections. They cover all mandatory checks in [AGENTS.md](../../AGENTS.md), supplemental JS cleanup/Python suites and the real Tauri Viewer scenario. Additional feature checks:

```bash
node scripts/test-viewer-playback.mjs --clock-sync
node scripts/test-viewer-playback.mjs --chrome --clock-sync
```

The local synthetic host uses VideoToolbox H.264 and Opus; the probes decode pixels and nonzero PCM with zero output gain. No screen recording, external signaling/STUN/TURN or user preferences are used. Short playback checks alone need not run long enough for clock evidence; the explicit mode allows up to 12 seconds after initial playback and fails on missing support/evidence.

The final clock probes record 2 audio and 6 video RTT measurements in WKWebView, and 2 audio and 7 video RTT measurements in Chrome. WKWebView reports 103 finite capture estimates, all later than receipt; its final capture value is about `4.0055e12` ms versus receiver presentation time `7823` ms. Chrome reports 138 finite capture estimates, with 7 later than receipt. These are synthetic browser observations, not end-to-end latency values. These observations prevent labeling the estimate measured capture latency. They do not change existing receiver-only diagnostics or close any registered defect. Clock-domain/source correlation and missing/invalid mapping handling remain the next M1-F1 work.

The initial gate exposed a collapsible-condition Clippy finding and an overly strict new probe assertion requiring an SDP answer echo. Both were corrected. The tested Chrome omits `rrtr` in its receive-only answer while completing repeated RTCP round trips; the final probe requires the host offer and actual exchange, retaining answer feedback for diagnosis. The responder and all media assertions remain active.

README, architecture, media/viewer guides, QA checklist, TODO and the bug register were reviewed. The affected capability/verification guides and TODO are updated; architecture and existing bug entries remain applicable. No push or release tag is part of this task.

Finalization on December 7 reviewed the retained check logs and unchanged implementation, reran formatting/checks for both workspaces, and revalidated all 274 local links/anchors, 65 shell blocks and project-text language checks. No new behavior changes followed the recorded media tests. Cargo metadata confirmed both target directories belong to this repository. Final cleanup removed 2,600 files (258.2 MiB) from the root workspace and 11,008 files (2.8 GiB) from the desktop workspace; both target directories are absent. Test evidence remains outside the targets. Registry/download caches, sources and user preferences are preserved.
