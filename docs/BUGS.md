# Bug Register

Track observed failures here, linked to their owning feature. [AGENTS.md](../AGENTS.md#general-rules) defines bug-first work and the narrow module-replacement exception; [TODO](../todo.md#current-bug-priority) links to this register. Missing planned capabilities and manual checks that have never run remain in TODO/QA rather than becoming invented defects.

## Tracking Rules

- Assign permanent `BUG-NNN` IDs. Link new behavior to its milestone feature ID (`M1-F1`, etc.); link existing behavior/tooling to a `BASE-*` ID in TODO. Related future milestones may be listed separately from the owning feature.
- Record priority, status, kind, affected version/components, first-observed evidence, reproduction steps and reliability, expected/actual behavior, cause or uncertainty, next action, and closure criteria. Distinguish confirmed symptoms from suspected causes.
- Priorities: `P0` blocks all meaningful operation; `P1` breaks a core supported workflow; `P2` affects a limited workflow, test reliability, or development tooling; `P3` is a minor usability/documentation defect. Within priority, address actionable issues by impact and then oldest ID.
- Statuses: `OPEN` awaits investigation/fix; `INVESTIGATING` has active investigation; `BLOCKED` needs a recorded external prerequisite; `DEFERRED` has the documented replacement exception; `FIXED` has a fix and awaits remaining verification; `CLOSED` has met its closure criteria. Code fixes need a fixing commit/regression check; environment repairs need recorded commands/results. Only `CLOSED` is resolved.
- Defer only for a specific replacement/substantial redesign of the affected implementation. Record the feature ID, module/path, supersession reason, target milestone, and replacement regression/acceptance check. Keep the bug unresolved and blocking required release scenarios until verified; a generic future enhancement is insufficient.
- Update entries after relevant checks, including failed attempts and successful retries. Close with fixing commit/version and verification evidence; keep closed records for traceability. A retry or workaround alone is insufficient.
- Keep each open investigation here with the shortest reproducible procedure, key observations and outstanding verification. Link to [tracked tests or manual checks](QA_CHECKLIST.md#recording-results). Keep verified fixes as concise closure summaries with their original IDs. Historical observations from untracked tools cannot establish a new pass.

## Current Issues

| Bug | Owning feature | Priority | Status | Kind | Next action |
| --- | --- | --- | --- | --- | --- |
| [BUG-028](#bug-028-debian-viewer-cannot-create-a-webrtc-peer) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P1 | INVESTIGATING | Linux viewer capability/setup failure | Repeat ordinary packaged-client Reconnect with controlled window focus when verification resumes |
| [BUG-023](#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | INVESTIGATING | Negotiation failure; cause unknown | Capture both peers on recurrence with a granted, instrumented QA build |
| [BUG-025](#bug-025-macos-browser-gate-intermittently-fails-media-or-process-cleanup) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | INVESTIGATING | Test/environment failure; cleanup race repaired | Investigate remaining Chrome audio/display failures using retained diagnostics |
| [BUG-027](#bug-027-audio-selection-regression-observes-no-capture-stop) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P2 | OPEN | Test failure; cause unknown | Retain selected/catalog source identities around host preparation and reproduce the missing stop |
| [BUG-029](#bug-029-mdns-regression-fails-during-peer-teardown) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | OPEN | Transport teardown failure; cause unknown | Reproduce SCTP reset error after the mDNS connection assertion |
| [BUG-032](#bug-032-chrome-clock-probe-omits-rtcp-rtt-after-measurements) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Clock-probe failure; cause unknown | Correlate browser statistics history with host RTCP exchanges on reproduction |
| [BUG-033](#bug-033-tauri-sender-clock-calibration-timeout) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Tauri calibration timeout | Verify convergence with retained exchange history if the timeout recurs |

### BUG-028: Debian Viewer Cannot Create a WebRTC Peer

- **Scope** — P1, INVESTIGATING, BASE-DESKTOP-CONTROLS, `0.1.0` from `0ed37bc`. Debian 13 WebKitGTK viewer startup and playback. The original missing API and the remaining reconnect failure occur at different stages.
- **Reproduction** — Join a macOS host from a Debian viewer. With system WebKitGTK `2.54.3-1~deb13u1` on amd64 GNOME Wayland, the viewer reported `unsupported` and no local description despite receiving an offer and ICE. The [Debian shell check](DEBIAN_CI.md#scope) distinguishes enabled WebRTC and MediaStream settings from `webRtcAvailable`. Enabling both settings in `94bd069` could not add an API omitted from the engine.
- **Repair and limits** — The [earlier installer](https://github.com/e-trp/video-p2p-mvp/actions/runs/46844948057) relied on system WebKit. With a WebRTC-capable engine, attaching an empty stream could leave dimensions at zero despite decoded frames. Attaching the populated stream produced 1144×720 pixels. Commit `47739d1` bundles a private engine and updates track attachment. Run the [installer checks](DISTRIBUTION.md#local-packaging-and-verification) and `node --test apps/desktop/tests/viewer-player.test.mjs` for packaging, track ordering, duplicates and Stop.
- **Outstanding failure** — On December 3 the ordinary extracted package played initially and stopped. Reconnect against a freshly prepared host stayed at zero decoded frames after Refresh despite 575 video and 745 audio RTP packets. A diagnostic client with explicit focus played both sessions. This difference suggests a focus check, but the cause and frequency remain unknown. The local comparison used untracked automation. The package SHA-256 was `c55fb8d56ad3c359882e17fdcb44204fe1ed54e8a26cc7b38d8cf49d77ceb838`.
- **Next action and closure** — The user paused remote verification. On resumption, check the remote tree for temporary GUI diagnostics and outstanding build cleanup. Run the [ordinary client reconnect procedure](QA_CHECKLIST.md#debian-viewer-reconnect), identify and address the failure, and verify moving pixels, audio, Stop and repeated connections on the packaged client. Hosted installer validation remains open.

### BUG-023: Retained QA LaunchServices Viewer Fails Initial Negotiation

- **Scope** — P2, INVESTIGATING, BASE-VIEWER-PROBES, `0.1.0` at `4cc9e26`, macOS 27.2 arm64, WKWebView, bundle `dev.videop2p.qa.source-lifecycle`.
- **Observed failure** — Both clients started through LaunchServices on the first attempt after Screen Recording access was granted. Capture ran and the peers exchanged SDP and ICE. The viewer failed after 20 seconds without receiving media. Its exit stopped the host before the host's 30-second diagnostic timeout. The failure preceded any source change. Direct and mixed launches connected, as did a later LaunchServices attempt. The original wrappers are unavailable. The cause and failure rate remain unknown.
- **Instrumented build** — Run the [three client launch modes](GUI_TAURI.md#launchservices-client-comparison) on the same signed QA build. On December 17, macOS 27.2.1 arm64, base `8d03b73` with the runner changes, executable SHA-256 `e11bf8e4a8b7f892229a382c1c285bd093c3b083d4d30dfee37ed639cbe9964b`, the LaunchServices host was focused and visible but reported permission `required` and fallback sources. The fixture was unavailable and the viewer never started. After the user enabled access in System Settings, the saved copy still reported `required` before negotiation.
- **Controls** — Direct launch and `--launch-services viewer` each passed 22 checks across audio on/off. The direct host reported granted access and connected in all four sessions. The LaunchServices viewer reported capture permission `required` yet decoded the source pixels and selected audio. Each session retained the host result and passed Stop. The optional ICE debug output exposed a temporary peer password in the startup line during investigation. The QA logger now omits that line, verified by the desktop logger regression and the four control logs.
- **Retained build** — On the same Mac after the permission change, [both-client launches](GUI_TAURI.md#launchservices-client-comparison) using runner `b9aa7e8` and the retained executable (SHA-256 `39b91c1e5020d1cfd3618669cc208d67678057ff24276085063518c826991ded`) reported `granted` under the same bundle identifier. Audio on/off passed 22 checks with 1144×720 pixels, decoded audio RMS 0.0286 when enabled and zero on opt-out. The lifecycle repeat passed 17 checks including switch, restoration, closure and Stop. All three initial connections succeeded. This older build lacks the newer ICE/DTLS logger and browser transition history. The difference in grants does not establish why negotiation failed originally.
- **Next action and closure** — Repeat with a verified grant for the instrumented build. Compare both clients' transitions, ICE/DTLS logs and host result before teardown using the [launch checklist](QA_CHECKLIST.md#macos-launch-and-permissions). Identify the condition, add a regression and verify repeated initial playback and cleanup in the affected context.

### BUG-025: macOS Browser Gate Intermittently Fails Media or Process Cleanup

- **Scope** — P2, INVESTIGATING, BASE-VIEWER-PROBES, `0.1.0` from `0e5967e`, macOS arm64. Browser playback and test-process cleanup have separate failure modes.
- **Reproduction** — Run the [four browser modes](VIEWER_PLAYBACK.md#verification) and `node --test scripts/probe-cleanup.test.mjs`. Expect decoded pixels, nonzero PCM, successful recovery where requested and no surviving owned processes.
- **Partial repair** — WKWebView decoded media before group termination returned `EPERM`. Diagnostics added in `d92a374` showed a zombie child while Node still awaited exit. Commit `fcd9acb` allows 250 ms for that exit and checks that the whole group disappeared. [Portable regressions](../scripts/probe-cleanup.test.mjs) still reject surviving helpers and denied checks.
- **Open observations** — Chrome connected with zero decoded audio samples in ordinary mode and timed out with `CVDisplayLinkCreateWithCGDisplay failed` in recovery mode. Concurrent Docker compilation was observed. On December 9 the helper profile-write test exceeded its 10-second timeout. The test reported 250,832 ms while the outer runner reported 3.39 seconds. Unchanged retries passed. Neither the timing discrepancy nor the media failures have an established cause or frequency.
- **Next action and closure** — On recurrence inspect `failure.json` for playback, display and owned-process state. Record parent and helper lifecycle times for the timeout. Reproduce and correct the responsible conditions, then verify both browsers in normal and recovery modes and the cleanup suite.

### BUG-027: Audio Selection Regression Observes No Capture Stop

- **Scope** — P2, OPEN, BASE-DESKTOP-CONTROLS, `0.1.0` at `2da6be6`, app-core session test.
- **Reproduction** — Run `cargo test -p app-core --all-features changing_audio_selection_stops_native_capture_and_rejects_stale_media`. In the November 23 full root suite the test observed zero capture stops instead of one, preventing the stale-media assertions. Both isolated and full retries passed. Frequency and cause are unknown.
- **Next action and closure** — Record selected source ID, audio choice and refreshed catalog around host preparation. Distinguish a disappearing source or unchanged selection from a stop defect. Reproduce the condition, fix the responsible path and verify one stop, stale audio/video rejection and the root suite.

### BUG-029: mDNS Regression Fails During Peer Teardown

- **Scope** — P2, OPEN, BASE-VIEWER-PROBES, `0.1.0` at `0ed37bc`, transport-webrtc.
- **Reproduction** — Run `cargo test -p transport-webrtc --all-features browser_mdns_answer_connects_through_authenticated_peer_reflexive_checks`. In the November 24 root suite the connection assertion passed but host close returned `data_channels: sending reset packet in non-Established state`. Concurrent compilation was observed. Frequency and cause are unknown.
- **Next action and closure** — Record peer and data-channel state around close, isolate the ordering, correct the lifecycle or test precondition and verify both connection and clean teardown in isolation and in the full suite.

### BUG-032: Chrome Clock Probe Omits RTCP RTT After Measurements

- **Scope** — P2, INVESTIGATING, M1-F1, `0.1.0` based on `1f0fec2` with sender calibration, Chrome 158.0.8127.108 on macOS 27.2.1 arm64.
- **Reproduction** — After the [probe builds](VIEWER_PLAYBACK.md#verification), run `node scripts/test-viewer-playback.mjs --chrome --clock-sync`. The December 9 check timed out after 12 seconds. Both streams had 13 sender reports. Audio had 2 RTT measurements and video had 11, but neither had a current `roundTripTime`. There were 246 finite frame capture estimates. The unchanged retry passed.
- **Uncertainty** — A modified local probe later observed RTT fields disappearing between measurements and appearing at different times for each stream. The original failure lacks that history. It remains unclear whether browser statistics, RTCP processing or test timing caused it.
- **Next action and closure** — Since `85f2c26`, inspect up to 120 remote-outbound snapshots in `failure.json` on browser-side timeout. Correlate with host RTCP exchanges, establish the correct RTT availability condition, add a regression and verify finite nonnegative RTT, playback and cleanup in both browsers.

### BUG-033: Tauri Sender Clock Calibration Timeout

- **Scope** — P2, INVESTIGATING, M1-F1, `0.1.0` based on `1f0fec2` with sender calibration, macOS arm64.
- **Reproduction** — Build the [GUI fixtures](GUI_TAURI.md#real-tauri-gui-regression-runner) and run `node scripts/test-tauri-gui.mjs --scenario viewer`. On December 9 the eight-second wait expired with both clock values null despite an open channel, connected peer, decoded video and PCM. Three compatible exchanges should populate both values. Subsequent attempts passed.
- **Partial finding** — A later reply with 12 µs of sender processing arrived within one receiver tick. Subtracting processing from zero elapsed time discarded calibration. Commit `85f2c26` handles [sub-millisecond clock resolution](MEDIA_PIPELINE.md#sender-clock-calibration). The original timeout lacks per-reply evidence and may have another cause.
- **Next action and closure** — Compare `clockExchanges` in `viewer.json` with channel readiness and IPC snapshots. Reproduce the missing reports, address the condition and verify repeated convergence at the original deadline, pause and Stop.

## Closed Issues

These entries cover the untagged `0.1.0` baseline. Fixing commits and historical verification describe the tested revisions. Use [current checks](QA_CHECKLIST.md#choosing-a-check) for a new build. Earlier investigation notes are available in Git at `f98a79e` and `85f2c26`. Those snapshots do not contain the one-off launch tools.

### BUG-001: Intermittent WKWebView Playback Probe Failure

**CLOSED** — P2, [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery). `4f733d0`: start the probe streaming deadline after connection; delayed startup under compile load, lifetime boundaries and all four browser modes pass.

### BUG-002: Tauri Artifact Cleanup Is Blocked by Root Ownership

**CLOSED** — P2, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). Local environment; no code fix. Both `cargo clean` commands pass and both targets are absent (2026-10-10); the earlier root-owned artifacts are gone, but the ownership-changing action is unknown.

### BUG-003: Rejected Signaling Clients Can Relay and Remove the Registered Peer

**CLOSED** — P1, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `12b96ae`: reject duplicate signaling clients before relay and roll back failed registration; both roles, failed writes, retry/replay and normal disconnect pass six regressions.

### BUG-004: Graceful Signaling Disconnect Is Reported as Connected

**CLOSED** — P1, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `34585a3`: distinguish EOF from idle reads and release failed signaling once; parser/session regressions and WebKit/Chrome decoding through signaling loss pass.

### BUG-005: Desktop Command Arguments Do Not Match Tauri IPC

**CLOSED** — P1, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `d53e11e`: align snake_case Tauri arguments and preserve rejection text; configuration, restart, decoded playback and Stop pass in debug and two bundled runs.

### BUG-006: Prototype Buttons Remain Disabled After Valid Form Edits

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `d53e11e`: update prototype-button readiness on form edits; empty/valid transitions pass in real Tauri with polling disabled.

### BUG-007: Desktop Diagnostics Overflow the Window Horizontally

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `d53e11e`: constrain diagnostic grids and wrap long values; native-window overflow checks pass at 1120, 800 and 600 pixels. Visual release acceptance remains separate.

### BUG-008: Tauri Viewer Stays Connecting Without Decoded Media

**CLOSED** — P1, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `f588cb8`: use authenticated peer-reflexive ICE checks for remote mDNS candidates; portable negotiation, real debug/two-bundle pixels/PCM and six browser modes pass.

### BUG-009: Packaged GUI Run Stalls During Refresh Preference Checks

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `480a581`: activate and verify the QA window foreground; controls/preferences/restart pass in two complete bundled runs. Default production bundles omit this test-only change.

### BUG-010: Late Viewer Test Races the Server Waiting Response

**CLOSED** — P2, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `72a9927`: wait for both the offer and server acknowledgement before late join; controlled ordering and repeated regressions pass, followed by [Ubuntu/macOS CI](https://github.com/e-trp/video-p2p-mvp/actions/runs/40301710908) on unchanged test code.

### BUG-011: Source Menu Selection Mismatch During Live GUI Automation

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `f450187`: preserve focused/open source-menu options and reject stale refresh results; the [source-picker regression](GUI_TAURI.md#real-tauri-gui-regression-runner) covers focus and delayed responses. For the native menu, open it with Auto Refresh at one second, wait through a refresh, select a window and compare its ID with the saved selection.

### BUG-012: Unavailable Source Selection Reports Success

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `f450187`: return an error for unavailable sources while preserving the previous selection; missing-source rejection and refresh recovery pass.

### BUG-013: Command-line Window Capture Aborts Before Startup

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `1dae420`: initialize native display access before standalone window capture; five failing controls become seven passing window/application/display and audio/lifecycle scenarios.

### BUG-014: Concurrent Audio Fixture Does Not Establish Source Isolation

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `ec465a8`: launch independent audio fixtures as applications; controlled before/after comparison passes all seven isolation, silent-PCM, opt-out and cleanup scenarios.

### BUG-015: Transient Catalog Failure Replaces the Selected Source

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `1f665d7`: retain the last runtime catalog/selection on transient discovery errors; verify with `cargo test -p app-core --all-features catalog_failure`, the GUI `source-picker` scenario and the [native switch, restore and closure test](GUI_TAURI.md#native-desktop-playback-qa). The original bundled run used a local wrapper. The standalone lifecycle check also passed after BUG-016.

### BUG-016: Native Capture Fails When Starting a Replacement Source

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `5a25fa3`: use CoreGraphics for catalog-only discovery to avoid shared-path ScreenCaptureKit client interference; two [standalone lifecycle runs](GUI_TAURI.md#native-desktop-playback-qa) passed with both roles at the same path. Verify replacement pixels and silence, restored tone and Stop with `--source-lifecycle`.

### BUG-017: Session Commands Block the Native Window Event Loop

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `ea2f564`: dispatch session work off the native event loop; contention/error regressions and broader controls/preferences/playback pass. Permission transitions remain separate.

### BUG-018: GUI Restart Test Selects Its Own Disappearing Window

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `ca7786f`: keep the preference fixture alive across client restarts; exact source/audio restoration and separate source-removal regressions pass.

### BUG-019: GUI Viewer Frame Predicate Times Out in a Hidden Window

**CLOSED** — P2, [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery). `366ced2`: restore QA viewer visibility before observing element frames; controlled hidden-start/re-hide checks pass with pixels/PCM, sound controls and Stop/reconnect on the same peer.

### BUG-020: Chrome Probe Profile Cleanup Fails With ENOTEMPTY

**CLOSED** — P2, [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery). `ff8bf66`: bound process-group shutdown and retry late profile writes; controlled ENOTEMPTY, permanent-error boundaries and real browser cleanup pass. Separate media failures remain under BUG-025.

### BUG-021: Source Label Test Compares Stale Window Metadata

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `e4a1ad6`: compare source labels against the catalog applied by selection; controlled rename preserves identity/audio and the full root suite passes.

### BUG-022: Native Lifecycle QA Cannot Restore Hidden Windows

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `e73a1d3`: restore hidden QA windows before interaction; the [window-visibility regression](GUI_TAURI.md#real-tauri-gui-regression-runner) failed before the repair and passed afterward with session and viewer generation preserved. The separate bundled lifecycle observation used a local wrapper.

### BUG-024: Nonblocking Signaling Writes Lose Partial Messages

**CLOSED** — P2, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `afae23a`: queue partial nonblocking signaling writes in order with a one-MiB limit; four socket-pressure/boundary/error regressions and all browser modes pass. No causal link to BUG-023 is established.

### BUG-026: GUI QA Aborts When WebKit Omits WebRTC

**CLOSED** — P2, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `ded94a6`: guard the QA peer observer when WebRTC is absent; real Debian/macOS shell checks and [hosted amd64 CI](https://github.com/e-trp/video-p2p-mvp/actions/runs/45016862481) pass. Linux media acceptance is separate.

### BUG-030: Debian Package Omits Media Plugin Dependencies

**CLOSED** — P2, [M7-F1](../todo.md#m7--installable-distribution). `d816b9e`: require Debian media plugins and validate archive dependencies; real package, empty-state APT simulation, negative control and extracted startup pass. Clean-machine installation and BUG-028 media acceptance remain open.

### BUG-031: Debian CI Resolves Incompatible Tauri Macros

**CLOSED** — P1, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `f98a79e`: track the tested desktop lockfile and enforce locked CI/distribution builds; missing-lock controls, macOS gates and Debian 13 arm64 locked compilation/tests plus 3/3 GUI checks pass. Hosted amd64 verification of this repair is NOT RUN.
