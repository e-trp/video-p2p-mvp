# BUG-023 Negotiation Evidence Retention

2026-11-19, base `df46ce0`, untagged `0.1.0`, macOS 27.2 (26B123), arm64, native WKWebView, with the QA-only changes in this task. The existing uncommitted ICE/DTLS logger and browser observer were completed and validated. Production signaling, capture and playback behavior are unchanged. BUG-023 remains INVESTIGATING: the original intermittent LaunchServices negotiation failure has no established cause or connection fix.

## Scope and implementation

The native runner previously stopped the host as soon as the viewer exited. A viewer timeout at 20 seconds could therefore erase the host's own 30-second negotiation result. It now allows up to 15 additional seconds for that result, exits the wait immediately for connected/completed/exited hosts, and writes `negotiation-wait.json`. The private Stop marker and owned-process cleanup still run if evidence collection fails. Viewer exceptions use the same evidence path; host startup failure does not wait for a viewer that never launched.

The QA browser observer retains at most 100 state transitions, timestamps, visibility and transport/candidate statistics. The native host persists its latest negotiation snapshot and window state while waiting. `VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1` enables a filtered Rust ICE/DTLS logger in `gui-qa` builds only. The optional `log` facade was already resolved in the desktop lockfile; no new resolved package or production dependency is introduced. Logger initialization errors remain contextual errors rather than panics.

## Previous retained evidence

`/private/tmp/video-p2p-bug023/retained-1` passes audio-on and audio-off playback. `retained-2` through `retained-5` all pass initial negotiation and actual pixels/PCM; `retained-2` later fails its foreground guard while restoring the original source. The remaining three lifecycle runs pass. These are six successful initial connections on the old retained executable, not proof that the intermittent original failure is fixed.

## Focused verification

- `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa`: PASS after repairing the unfinished logger's `SetLoggerError` conversion.
- `python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py`: PASS, 13 tests after the final evidence-write-failure regression (the initial mandatory-gate invocation ran 12). Includes delayed host failure, immediate connected/exited completion, bounded unresponsive-host wait, viewer-exception evidence before Stop, startup failure, evidence-write failure, role identity and cleanup.
- `python3 -B scripts/test-native-desktop-playback.py --output /private/tmp/video-p2p-bug023-nov19-direct`: BLOCKED by sandbox loopback bind (`PermissionError: [Errno 1] Operation not permitted`); no media test started.
- `env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --output /private/tmp/video-p2p-bug023-nov19-direct-unrestricted`: PASS, 22/22 real Tauri checks across audio on/off. Both roles report granted capture permission. Viewer reports each contain eight negotiation transitions with transport/candidate stats; host logs contain 37 and 36 filtered ICE/DTLS lines. Both evidence waits return `host-result` immediately with `connected`.

The controlled failure wrapper at `/private/tmp/video-p2p-bug023-nov19/failure.py` launches the actual host and viewer against separate local signaling servers. This intentionally prevents pairing without changing either client's code. Expected media failures must retain the host's `native viewer connected` timeout, complete report, disconnected snapshot and `host-result` wait outcome before cleanup. The wrapper passes both expected-failure cases: host evidence arrives after 8.24 seconds (audio on) and 6.25 seconds (audio off), within the 15-second bound. Both host Stop checks pass. Full reports remain failed as required; this is a diagnostic-retention regression, not a successful media session.

A fresh ad-hoc signed copy of the QA bundle, with the new executable, was launched through `/private/tmp/video-p2p-bug023-nov19/run-bundle.py` at `/private/tmp/video-p2p-bug023-nov19/VideoP2P Source Lifecycle QA.app`. The bundle identifier is `dev.videop2p.qa.source-lifecycle`; executable SHA-256 is `32e62ed5f9d3c24ea5ab75e1b5344489384c3dbfdca2323d918999b48eb49653`. Signature verification passes. The host exits at its initial foreground-window guard before runtime/capture checks; `launchservices/audio-on/host.json` records the failure. No viewer starts, so this attempt does not reproduce negotiation or establish permission status for the copied bundle. The original retained application is unchanged. A second wrapper, `run-bundle-active.py`, explicitly activates only the owned QA PID through AppKit. That foreground precondition passes, but the host reports `capture_permission_state=required`, `capture_runtime_status=not_started`, and no controlled fixture in the catalog. Evidence: `launchservices-active/audio-on/host.json`. This is a copied-bundle permission blocker before negotiation, not a product negotiation failure. No TCC settings were changed. A run with the instrumented bundle's own verified Screen Recording grant remains outstanding.

Executed wrapper commands:

```bash
python3 -B /private/tmp/video-p2p-bug023-nov19/failure.py
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B /private/tmp/video-p2p-bug023-nov19/run-bundle.py \
  "/private/tmp/video-p2p-bug023-nov19/VideoP2P Source Lifecycle QA.app" \
  /private/tmp/video-p2p-bug023-nov19/launchservices
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B /private/tmp/video-p2p-bug023-nov19/run-bundle-active.py \
  "/private/tmp/video-p2p-bug023-nov19/VideoP2P Source Lifecycle QA.app" \
  /private/tmp/video-p2p-bug023-nov19/launchservices-active
```

## Mandatory gate and limitations

The per-change gate runs through `/private/tmp/video-p2p-bug023-nov19/checks.py`, which saves each exact command, exit status and log under `checks/`. All 19 commands pass. The final Python-only regression was also rerun separately: 13/13 PASS. `node --check apps/desktop/tests/gui-scenarios.js` passes.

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
| `sh scripts/test-macos-capture.sh` | PASS |
| `cargo build -p signaling-server` | PASS |
| `cargo build -p app-core --example playback_probe` | PASS |
| `node scripts/test-viewer-playback.mjs` | PASS |
| `node scripts/test-viewer-playback.mjs --keyframe-recovery` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery` | PASS |

This is a focused QA tooling change, not a full-project release checkpoint. No feature ID, version bump, tag, physical audio/device acceptance, cross-network result or Linux validation is claimed.

README, architecture, networking, viewer/capture guides and the QA checklist were reviewed; their status remains accurate. The capture guide's outdated enumeration sentence was corrected to match CoreGraphics catalog discovery. The GUI guide documents the diagnostics and bounded wait; TODO links this investigation without marking the connection defect complete.

## Final review and cleanup

The final diff and `git diff --check` pass. A scan of tracked text files, including hidden configuration, finds no Cyrillic prose. Validation passes for 187 relative documentation links/anchors and 16 shell blocks in the reviewed/changed entry points and guides. Record-only updates after testing do not change the tested application or runner.

`cargo metadata --offline --no-deps --format-version 1` for each workspace confirms separate repository-local target directories. No owned QA, browser-probe or build process remains before cleanup. Both mandatory cleanup commands pass:

- `cargo clean`: removed 14,760 files, 3.2 GiB.
- `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml`: removed 18,510 files, 5.0 GiB.

Both target directories are absent. Logs and the signed diagnostic bundle remain under `/private/tmp/video-p2p-bug023-nov19/`; successful direct playback evidence remains under `/private/tmp/video-p2p-bug023-nov19-direct-unrestricted/`. Registry caches, source files, lockfiles, installed applications and user preferences are preserved.
