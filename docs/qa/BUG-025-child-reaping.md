# BUG-025: Pending Child Exit During Probe Cleanup

2026-11-30, source base `82f2eda`, untagged `0.1.0`, macOS 27.2 arm64, Node 26.13.1. This change repairs the reproduced cleanup race only. BUG-025 remains INVESTIGATING because its separate historical Chrome audio/display failures are not explained. No feature counter, version or release tag advances.

## Task selection and scope

BUG-028 remains unavailable for remote verification: `ssh -o BatchMode=yes -o ConnectTimeout=8 evgeniy@10.38.6.58` returns `Permission denied (publickey,password)`. No remote build or playback result is inferred. Existing uncommitted BUG-028 investigation edits and its stream record are preserved separately. BUG-023 still requires its instrumented LaunchServices application's verified Screen Recording grant. The next actionable investigation is BUG-025's retained zombie-process evidence.

## Controlled reproduction and repair

A detached Node child sends a ready message and exits on the parent's next IPC message. The parent blocks its event loop for 300 ms with `Atomics.wait`, allowing the OS to finish the child before Node handles its exit. `ps -o pid=,stat= -p <child>` confirms `Z`, while the parent's `exitCode` is null. Calling the original `stopProbeChild` returns `Probe signal SIGTERM ... failed: kill EPERM`. After the event loop resumes, the child reports exit code 0. This is an actual macOS signal failure, without injected errors. The initial sandbox attempt cannot run `ps`; the unrestricted reproducer confirms the state and failure.

The repaired cleanup retains the original signal error and immediate diagnostics, then allows up to 250 ms for a pending child exit after a process-group EPERM. It accepts that race only if Node observes the exit and a fresh signal-0 group check returns ESRCH. A surviving helper, denied group check, or still-running child preserves the original failure. A leader exit alone never establishes complete cleanup. Ordinary TERM/KILL escalation, scratch retention and media assertions are preserved.

The same unrestricted native reproducer passes after the change: the child starts in confirmed zombie state with a pending Node exit, cleanup returns successfully, and the child exits with code 0. Portable injected-error tests exercise this ordering on other POSIX platforms and the surviving/denied-group boundaries. Existing live-process denial, forced-stop, helper-lifetime and failure-report checks remain in place.

## Verification

Evidence directory: `/private/tmp/video-p2p-bug025-reaping/`.

- Before repair: `node --test scripts/probe-cleanup.test.mjs` fails the new pending-exit and bounded-wait assertions (`before.log`).
- After repair: the same command passes 10/10 (`after.log`).

The initial gate is retained in `checks/results.json` and numbered logs. Root Rust tests fail inside the sandbox at local TCP binds (`PermissionDenied`) and ICE discovery (zero candidates); all four browser commands fail at `listen EPERM` before playback. The unrestricted root-test retry passes in `root-tests-unrestricted.log`; all four unrestricted browser commands pass in `browser-unrestricted/results.json`. These environment retries are separate from the reproduced zombie-group signal failure. All other initial commands pass.

| Command | Final result |
| --- | --- |
| `cargo fmt --all` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASS |
| `cargo fmt --all -- --check` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check` | PASS |
| `cargo clippy --all-targets --all-features -- -D warnings` | PASS |
| `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | PASS |
| `cargo test --all --all-features` | PASS, including doctests; unrestricted retry |
| `cargo test -p app-core --example playback_probe --all-features` | PASS |
| `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features` | PASS |
| `node --test apps/desktop/tests/viewer-player.test.mjs` | PASS, 8 tests |
| `node --test scripts/probe-cleanup.test.mjs` | PASS, 10 tests |
| `python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py` | PASS, 13 tests |
| `python3 -B -m unittest discover -s scripts -p test_distribution.py` | PASS, 8 tests |
| `sh scripts/test-macos-capture.sh` | PASS |
| `cargo build -p signaling-server` | PASS |
| `cargo build -p app-core --example playback_probe` | PASS |
| `node scripts/test-viewer-playback.mjs` | PASS, 23 decoded frames / 39,360 audio samples and cleanup |
| `node scripts/test-viewer-playback.mjs --keyframe-recovery` | PASS, 23 frames / 41,760 samples, recovery and cleanup |
| `node scripts/test-viewer-playback.mjs --chrome` | PASS, 25 frames / 42,240 samples and cleanup |
| `node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery` | PASS, 23 frames / 42,720 samples, recovery and cleanup |

All four browser modes verify decoded 64×36 pixels and nonzero PCM, then report that owned groups stopped and scratch directories were removed. These are synthetic-media checks; actual capture, physical audio devices, remote Debian playback and full release QA remain separate. The existing BUG-027 and BUG-029 tests pass in the unrestricted root suite; these retries do not resolve their original failures.

README, architecture and QA checklist were reviewed; their application boundaries and outstanding manual acceptance remain accurate. The viewer guide and TODO describe this bounded cleanup repair separately from unresolved media failures. Production application behavior, installed apps and user preferences are unchanged.

## Final review and cleanup

Both Cargo metadata queries confirm separate repository-local targets. Both resolved lockfiles and test logs are retained in the evidence directory. No release bundle is present to preserve. An unrestricted process-name check finds no remaining playback probe, signaling server, WKWebView probe or Cargo/compiler process before cleanup; the initial sandbox process query is explicitly denied.

- `cargo clean`: PASS, removed 11,165 files / 2.1 GiB.
- `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml`: PASS, removed 10,469 files / 2.5 GiB.

Both targets are absent. Sources, lockfiles, registry caches and failure evidence are preserved. Relative documentation links/anchors, shell-block syntax, the tracked-text Cyrillic scan (including hidden files), and `git diff --check` pass. The complete task diff is reviewed separately from the preserved BUG-028 edits. Record-only updates after the gate do not change the tested implementation.
