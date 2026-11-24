# BUG-025 Browser Probe Failure Evidence

2026-11-24, base `ec0e35f`, untagged `0.1.0`, macOS 27.2 (26B123), arm64, Node 26.13.1. This task completes diagnostic retention for the existing browser probes. BUG-025 remains INVESTIGATING: the historical cleanup/media failures have no established cause or repair. No new feature, release checkpoint, version bump or tag is claimed.

## Investigation and scope

The first unresolved issue, BUG-023, still needs the instrumented LaunchServices bundle's own verified Screen Recording grant. Its November 19 temporary bundle/evidence directory is absent; the older retained application still exists. No new permission or negotiation result is inferred for a rebuilt copy. The next actionable investigation is BUG-025.

Before changing the runner, one ordinary WKWebView playback command passes. Eight further alternating ordinary/recovery commands also pass. An isolated fixture then starts the unchanged WKWebView executable 50 times, posts a result immediately, and invokes the existing process-group cleanup; all 50 attempts pass. This narrows neither the historical EPERM cause nor the separate Chrome audio/display failures enough to justify changing media or signaling behavior.

The retained investigation files are under `/private/tmp/video-p2p-bug025-nov24/`: `before-1.log` through `before-8.log`, `reproduce.py`, `diagnose.mjs`, `exit-race.mjs` and `exit-race.log`. Initial sandbox attempts fail at loopback `listen EPERM` before browser startup; authorized unrestricted runs establish the results above. These sandbox restrictions are distinct from the historical cleanup failure.

## Implemented evidence retention

- A signal failure preserves the original cause, exact PID/group target, operation (including signal `0`), child exit state, and an immediate process snapshot. EPERM still fails cleanup; it is never treated as an absent process.
- Failed playback retains its scratch directory. `failure.json` contains both playback and cleanup failures, child identities, host/media results, bounded stderr, and initial/final environment diagnostics. Simultaneous failures no longer replace the playback error with only the cleanup error.
- Environment diagnostics record OS/Node/runner identity, console UID and display registry state. Apple Silicon framebuffer power/activity fields supplement IODisplayWrangler, which omits power state on this machine. Framebuffer panel identifiers and unrelated process arguments are excluded. An empty/missing registry field is not evidence of a particular display state.
- Process inspection includes only owned process groups and the runner. Each external diagnostic query has a one-second timeout and bounded output; restricted/unavailable commands record their errors. Failure to write the report prints it to stderr and preserves the original failure.
- Successful probes continue to stop their processes and remove scratch. Failed probes still stop every owned group they can, preserving evidence for inspection. Production application behavior and media assertions are unchanged.

## Focused verification

`node --test scripts/probe-cleanup.test.mjs` passes 8/8. New cases check signal-denial context without mistaking denial for successful shutdown, preservation of both error chains and scratch data, and report-write failure. Existing late-write, persistent-error, helper-lifetime, forced-stop and failed-spawn checks continue to pass.

`python3 /private/tmp/video-p2p-bug025-nov24/failures.py` passes three end-to-end expected-failure cases. Its first sandbox attempt stops at loopback denial; the following authorized run exercises the intended scenarios:

| Case | Controlled condition | Result |
| --- | --- | --- |
| Cleanup | Inject EPERM only after the original signal-0 call confirms the private group is absent | Real WKWebView media passes; runner exits 1 and retains signal/cleanup evidence |
| Browser startup | Use a nonexistent Chrome executable | Runner exits 1, retains the playback/startup failure and scratch; owned children stop |
| Combined | Missing Chrome executable plus the same post-exit EPERM injection | Runner exits 1 and preserves both original errors in the report and thrown aggregate |

Reports are copied to `cleanup-failure.json`, `startup-failure.json` and `combined-failure.json` beside their logs. Each report's final process listing contains only its runner, with no remaining owned child/group. Controlled injection tests diagnostic handling; it does not reproduce the historical operating-system denial.

## Mandatory checks

The initial `checks.py` run records commands/logs in `checks/`. Formatting, strict Clippy, Tauri tests, example tests, Node/Python tests, native extraction and builds pass. Root Rust tests and all four browser commands are blocked by sandbox local sockets: root tests report `PermissionDenied` binds and no ICE candidates; browsers report `listen EPERM`. `retry-checks.py` reruns only these five commands unrestricted; all pass. No product fix is inferred from the environment retry.

The final gate, after adding Apple Silicon framebuffer diagnostics, is recorded in `final-checks/results.json` with numbered command logs. All 20 commands pass.

| Command | Result |
| --- | --- |
| `cargo fmt --all` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASS |
| `cargo fmt --all -- --check` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check` | PASS |
| `cargo clippy --all-targets --all-features -- -D warnings` | PASS |
| `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | PASS |
| `cargo test --all --all-features` | PASS |
| `cargo test -p app-core --example playback_probe --all-features` | PASS |
| `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features` | PASS |
| `node --test apps/desktop/tests/viewer-player.test.mjs` | PASS |
| `node --test scripts/probe-cleanup.test.mjs` | PASS |
| `python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py` | PASS |
| `python3 -B -m unittest discover -s scripts -p test_distribution.py` | PASS |
| `sh scripts/test-macos-capture.sh` | PASS |
| `cargo build -p signaling-server` | PASS |
| `cargo build -p app-core --example playback_probe` | PASS |
| `node scripts/test-viewer-playback.mjs` | PASS |
| `node scripts/test-viewer-playback.mjs --keyframe-recovery` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery` | PASS |

A final environment-only check verifies that `CurrentPowerState` is retained and panel identifiers are absent; output is saved as `environment-final.json`. The three controlled failure reports above precede this supplemental framebuffer field; failure handling is unchanged.

README, architecture and QA checklist were reviewed and remain accurate. The viewer guide documents failure-report paths and retention; TODO records the completed diagnostics separately from unresolved BUG-025. Existing user changes in the installer workflow and distribution QA record are excluded from this task's commit. No Screen Recording grants, installed applications or user preferences are changed.

## Final review and cleanup

Both Cargo metadata queries confirm repository-local, separate target directories. No owned probe or build process remains before cleanup. The pre-existing release bundle is copied to `/private/tmp/video-p2p-bug025-nov24/preserved-release-bundle/`; `diff -qr` confirms the copy matches, including the `.app` and `.dmg`. This preserves an earlier artifact and does not certify its installation or release acceptance.

- `cargo clean`: PASS, removed 8,786 files / 1.9 GiB.
- `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml`: PASS, removed 15,855 files / 3.6 GiB.

Both target directories are absent. Failed-probe evidence, copied release artifacts, source files, lockfiles and download caches are preserved. Final diff/whitespace, local documentation links/anchors, shell-block syntax and tracked-text Cyrillic checks pass. Record-only updates after the final gate do not change the tested scripts.
