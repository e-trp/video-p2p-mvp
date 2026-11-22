# Debian Container CI Verification

2026-11-19 through 2026-11-22, base `0e5967e`, untagged `0.1.0`, with the Debian CI additions in this task. This is baseline build/test tooling (`BASE-DEV-WORKFLOW`), not a Linux capture or distribution milestone. Hosted GitHub execution remains NOT RUN until the commits are pushed; no push or tag is part of this task.

## Implementation and scope

The new GitHub job builds the same Debian 13 image used by the local Docker command. It checks both Rust workspaces, portable JS/Python tests and a linked Tauri executable, then requires an actual WebKitGTK report from the existing window-visibility scenario under Xvfb/D-Bus/Openbox. Reports and dependency versions survive container removal through the output-only mount. The driver fails on the first failed command and always attempts both Cargo cleanups.

Local Docker uses arm64; the GitHub `ubuntu-latest` host will use amd64. Neither the virtual X11 smoke nor compilation establishes Linux capture, decoded remote playback, physical audio, Wayland permissions or package installation. Those scenarios remain open in TODO.

## Retained setup and negative results

- `/private/tmp/video-p2p-debian-qa/run-1/`: initial container format checks pass; root Clippy stops because the image lacks the specification embedded by the CLI. The Dockerfile now explicitly copies `docs/SPECIFICATION.md`, also used by Tauri. Parallel image builds reused a tag during preparation; subsequent validation uses a separate `video-p2p-debian-ci:nov22` tag from the final Dockerfile. The failed run exits 101 and saves both cleanup logs.
- `/private/tmp/video-p2p-debian-qa/no-report.log`: the actual X11 runner rejects `/bin/true` despite exit 0 because no complete GUI report exists; its owned processes are cleaned up. The negative-test wrapper passes.
- `/private/tmp/video-p2p-debian-qa/failfast.log`: controlled Cargo-format exit 13 is propagated, later checks do not run, and both cleanup commands execute. The negative-test wrapper passes.
- Docker dependencies use the official Rust/Node Debian images and Debian package repositories. The first local environment records Debian 13.7, Rust/Cargo 1.100.0, Node 22.23.5, GTK 3.24.49 and WebKitGTK 2.54.0.

## macOS regression gate

Exact commands, exit codes and logs are in `/private/tmp/video-p2p-debian-qa/checks/results.json`. Formatting, strict Clippy and Rust tests in both workspaces pass, along with JS/Python tests, native extraction, required probe builds and normal WebKit playback. The original gate has three failures: WebKit recovery cleanup (`kill EPERM`), Chrome silent PCM, and Chrome recovery timeout/display-link errors. These are preserved under BUG-025; this record does not relabel the original gate as passing.

November 22 targeted retries of WebKit recovery, Chrome playback and Chrome keyframe recovery pass without application changes, including decoded audio and cleanup. The original intermittent condition remains unproven; a retry alone does not close BUG-025. No full-project release checkpoint is claimed.

## Final Debian run and cleanup

The fresh-image run in `run-2/` passes all compile/lint/Rust/JS/Python steps but times out during GUI startup without a report. Both Cargo cleanups pass. A native WebKitGTK probe in the same image confirms the unconditional QA observer throws because `RTCPeerConnection` is absent. This is BUG-026; the observer is now guarded and initial-render evidence records capability availability. A Python GI probe could not run because the optional `gi` module is absent; the succeeding C probe uses the installed native WebKitGTK headers/libraries and adds no dependency to the image.

The guarded-driver image `video-p2p-debian-ci:nov22-guard` passes the complete local arm64 run. `/private/tmp/video-p2p-debian-qa/run-3/exit-code.txt` is `0`; all 13 recorded steps complete. Both workspace formatting/strict Clippy, all Rust tests and example tests, 14 Node tests, 13 Python tests, the linked desktop build and the real GUI smoke pass. The GUI report has three PASS results, no errors, and `webRtcAvailable=false`. It verifies actual IPC/rendered state and hide/restore behavior, not WebRTC playback.

Executed commands for the final container:

```bash
docker build -f ci/debian/Dockerfile -t video-p2p-debian-ci:nov22-guard .
docker run --rm --init --name video-p2p-debian-guard --shm-size=512m \
  --mount type=bind,source=/private/tmp/video-p2p-debian-qa/run-3,target=/artifacts \
  video-p2p-debian-ci:nov22-guard
```

The fresh output directory was created before the run. `commands.log` records every inner command, with per-step logs, environment details and resolved lockfiles alongside it. Automatic cleanup removes 6,139 root files (1.0 GiB) and 8,504 desktop files (1.9 GiB); the container is removed after exit. No host source/preferences are mounted or changed by these checks.

The final macOS gate after the shared QA-driver change records all 19 mandatory/supplemental commands passing in `final-checks/results.json`. The two additional commands also pass (21/21 total): `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa` and `node scripts/test-tauri-gui.mjs --scenario viewer --output /private/tmp/video-p2p-debian-qa/macos-viewer-nov22`. The real Tauri viewer passes 7/7 checks with decoded video/audio, Stop/reconnect and `webRtcAvailable=true`; all eight recorded negotiation transitions retain transport statistics. This verifies both branches of the QA observer guard with actual platform WebViews. BUG-025 stays open despite the passing current gate. Hosted amd64 execution and full-project release QA remain outstanding.

## Final review and host cleanup

README, architecture, installation, desktop/QA guides and TODO were reviewed. The affected guides document the Debian scope, runner commands, retained artifacts and capability guard; stale TODO statements about the already closed BUG-016 were corrected. The task adds no dependencies to application manifests and does not change first-party versions, tags or the feature counter.

No project build/QA process or named Debian test container remains. After all final probes, host `cargo clean` removes 8,569 files (1.8 GiB), and `cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml` removes 11,013 files (2.8 GiB). Registry caches, sources, user preferences and unrelated Docker resources are preserved. The reproducible image and logs remain available; both host target directories are absent. Final diff/whitespace, tracked-text language, relative-link/anchor and shell/YAML syntax reviews pass.

Implementation/fixing commit: `ded94a6`. The BUG-026 closure is a record-only follow-up to the verified tree; BUG-023 and BUG-025 remain unresolved.
