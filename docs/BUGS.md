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
| [BUG-028](#bug-028-debian-viewer-cannot-create-a-webrtc-peer) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P1 | INVESTIGATING | Linux viewer capability/setup failure | Confirm motion and sound on the installed Debian desktop after two reconnects |
| [BUG-042](#bug-042-debian-webkit-configuration-requires-libbacktrace) | [M7-F1](../todo.md#m7--installable-distribution) | P1 | FIXED | Hosted Debian installer build | Repeat the clean build and installation on GitHub Actions |
| [BUG-025](#bug-025-macos-browser-gate-intermittently-fails-media-or-process-cleanup) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | INVESTIGATING | Test/environment failure; cleanup race repaired | Investigate remaining Chrome audio/display failures using retained diagnostics |
| [BUG-027](#bug-027-audio-selection-regression-observes-no-capture-stop) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P2 | OPEN | Test failure; cause unknown | Retain selected/catalog source identities around host preparation and reproduce the missing stop |
| [BUG-029](#bug-029-mdns-regression-fails-during-peer-teardown) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | OPEN | Transport teardown failure; cause unknown | Reproduce SCTP reset error after the mDNS connection assertion |
| [BUG-032](#bug-032-chrome-clock-probe-omits-rtcp-rtt-after-measurements) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Clock-probe failure; cause unknown | Correlate browser statistics history with host RTCP exchanges on reproduction |
| [BUG-033](#bug-033-tauri-sender-clock-calibration-timeout) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Tauri calibration timeout | Verify convergence with retained exchange history if the timeout recurs |
| [BUG-036](#bug-036-low-native-video-publication-during-hidden-viewer-startup) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Native startup or fixture behavior | Compare source updates, capture and publication while the viewer is hidden |
| [BUG-037](#bug-037-native-playback-measurement-ends-early) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Native QA measurement interrupted | Compare partial samples and visibility on recurrence |
| [BUG-039](#bug-039-initial-native-audio-has-no-detectable-tone) | [M1-F3](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | BLOCKED | Inconclusive audio measurement | Repeat in a dedicated foreground session with audio diagnostics |
| [BUG-041](#bug-041-macos-dmg-packaging-stops-before-compression) | [M7-F1](../todo.md#m7--installable-distribution) | P2 | INVESTIGATING | Local packaging failure | Retain verbose bundler output and verify automatic image creation and detach |
| [BUG-043](#bug-043-macos-runner-capacity-blocks-merges) | [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling) | P2 | BLOCKED | GitHub hosted runner capacity | Restore the required macOS check after reliable runner allocation |

### BUG-028: Debian Viewer Cannot Create a WebRTC Peer

- **Scope** — P1, INVESTIGATING, BASE-DESKTOP-CONTROLS, `0.1.0` from `0ed37bc`. Debian 13 WebKitGTK viewer startup and playback. The original missing API and the remaining reconnect failure occur at different stages.
- **Reproduction** — Join a macOS host from a Debian viewer. With system WebKitGTK `2.54.3-1~deb13u1` on amd64 GNOME Wayland, the viewer reported `unsupported` and no local description despite receiving an offer and ICE. The [Debian shell check](DEBIAN_CI.md#scope) distinguishes enabled WebRTC and MediaStream settings from `webRtcAvailable`. Enabling both settings in `94bd069` could not add an API omitted from the engine.
- **Repair and limits** — The [earlier installer](https://github.com/e-trp/video-p2p-mvp/actions/runs/46844948057) relied on system WebKit. With a WebRTC-capable engine, attaching an empty stream could leave dimensions at zero despite decoded frames. Attaching the populated stream produced 1144×720 pixels. Commit `47739d1` bundles a private engine and updates track attachment. Run the [installer checks](DISTRIBUTION.md#local-packaging-and-verification) and `node --test apps/desktop/tests/viewer-player.test.mjs` for packaging, track ordering, duplicates and Stop.
- **Original reconnect failure** — On December 3 the ordinary extracted package played initially and stopped. Reconnect against a freshly prepared host stayed at zero decoded frames after Refresh despite 575 video and 745 audio RTP packets. A diagnostic client with explicit focus played both sessions. The local comparison used untracked automation. The package SHA-256 was `c55fb8d56ad3c359882e17fdcb44204fe1ed54e8a26cc7b38d8cf49d77ceb838`.
- **December 21 remote reproduction** — Debian 13 amd64 GNOME Wayland, private WebKitGTK 2.54.3, macOS native window and 440 Hz tone. Both packaged clients needed the temporary helper path described in BUG-034. With Auto Refresh off and the archived client active throughout, the first session reached 168 decoded frames. After Stop and Reconnect, Refresh showed 663 video and 854 audio packets but zero decoded frames. Starting in the background and returning to the foreground also stalled (662/857, zero frames). Fresh stream and track IDs on the host did not prevent two more stalls. Focus alone does not account for the failure.
- **Audio evidence** — The user observed video but could not listen on Debian. On the installed build, the first session produced a 440 Hz signal at the viewer's PipeWire output while Received Audio Samples was zero. After Reconnect, Enable Sound did not restore output. Playback reported “The operation was aborted” with 730 video packets, 944 audio packets and zero frames. Measurements used temporary automation and the application's output port only. Physical audio remains unverified.
- **December 21 engine diagnostics** — The source build also stalled. Resetting the media element with `load()`, then testing a fresh element in a separate build, did not restore playback. With `GST_DEBUG=webkit*:4`, WebKit reported “Muted video player visible in viewport” for Join and “Muted video player not visible in viewport” followed by “Play (state change saved due to suspend)” for Reconnect. A trial that scrolls the first populated stream into view reached 73 frames on initial Join. The user stopped testing before Reconnect. That trial ended before verification. The temporary helper link, client and isolated build were removed.
- **December 30 isolation** — With the `205f9bd` package on Debian 13 amd64 in Xvfb, the macOS window and 440 Hz tone played on Join. Both reconnects stalled with a focused viewer. The video stayed blank and the isolated PulseAudio output stayed silent while the decoded count reached 604 and 541. WebKitGTK logged suspended playback outside the viewport. On two further reconnects, scrolling back after attachment left the player blank. In the same viewer process with both the player and Reconnect visible from the start, two reconnects produced moving pixels and the tone.
- **Regression** — Reveal a fully offscreen player before attaching the first populated stream. Run `node --test apps/desktop/tests/viewer-player.test.mjs` for the scroll boundary, late tracks and cancellation. With the change in a Debian 13 trial package (SHA-256 `b557fb2bf75b20b0954ae5621f7f644395dd428492445715cfa7d978e8733ed9`), the same Xvfb viewer showed the moving square on Join and both reconnects from a fully offscreen position. Each session started muted, produced 439–440 Hz after Enable Sound and cleared both picture and output on Stop. The Mac published a fresh native window in each session over a direct host-to-host ICE path.
- **Remaining verification** — Repeat the [packaged reconnect sequence](QA_CHECKLIST.md#debian-viewer-reconnect) on the installed GNOME Wayland client with physical audio. Temporary automation and virtual outputs alone cannot close this issue.

### BUG-042: Debian WebKit Configuration Requires libbacktrace

- **Scope** — P1, FIXED in `205f9bd`, M7-F1, untagged `0.1.0` at `4fd32ee`. The [hosted Debian installer job](https://github.com/e-trp/video-p2p-mvp/actions/runs/51299979786/job/158472381722) failed during the first clean build on December 23.
- **Reproduction** — Run [Desktop installers](DISTRIBUTION.md#build-and-download) without a tag and with an empty runtime cache. Expected WebKit configuration and compilation. CMake stopped at `OptionsGTK.cmake:454` because `USE_LIBBACKTRACE` requires a library and headers absent from the Debian build dependencies. Both macOS installers and the server passed independently.
- **December 29 verification** — The [configuration check](DISTRIBUTION.md#local-packaging-and-verification) passed with a fresh build directory in `rust:1-trixie` under Docker amd64 emulation on Apple Silicon. APT needed HTTPS after an HTTP connection failure. With the pinned WebKitGTK 2.54.3 archive and optional libbacktrace disabled, CMake found GTK 3.24.49 and GStreamer 1.26.2. The generated header enabled WebRTC and GStreamer WebRTC and disabled GTK4 and libbacktrace.
- **December 30 verification** — On native Debian 13.8 amd64, `205f9bd` completed all 8,937 WebKit build steps from the pinned archive with four workers and no cached runtime. The [distribution wrapper](DISTRIBUTION.md#local-packaging-and-verification) produced a checksummed package that passed [clean installation and helper validation](#bug-034-debian-webkit-helpers-depend-on-the-build-directory). The portable runtime tests also reject incorrect feature flags before compilation.
- **Closure** — Repeat the clean build and installation in the hosted Desktop installers workflow. The native machine used locally installed build dependencies.

### BUG-025: macOS Browser Gate Intermittently Fails Media or Process Cleanup

- **Scope** — P2, INVESTIGATING, BASE-VIEWER-PROBES, `0.1.0` from `0e5967e`, macOS arm64. Browser playback and test-process cleanup have separate failure modes.
- **Reproduction** — Run the [four browser modes](VIEWER_PLAYBACK.md#verification) and `node --test scripts/probe-cleanup.test.mjs`. Expect decoded pixels, nonzero PCM, successful recovery where requested and no surviving owned processes.
- **Partial repair** — WKWebView decoded media before group termination returned `EPERM`. Diagnostics added in `d92a374` showed a zombie child while Node still awaited exit. Commit `fcd9acb` allows 250 ms for that exit and checks that the whole group disappeared. [Portable regressions](../scripts/probe-cleanup.test.mjs) still reject surviving helpers and denied checks.
- **Open observations** — Chrome connected with zero decoded audio samples in ordinary mode and timed out with `CVDisplayLinkCreateWithCGDisplay failed` in recovery mode. Concurrent Docker compilation was observed. On December 9 the helper profile-write test exceeded its 10-second timeout. The test reported 250,832 ms while the outer runner reported 3.39 seconds. Unchanged retries passed. Neither the timing discrepancy nor the media failures have an established cause or frequency.
- **December 21 investigation** — The December 9 test log spanned about 253 seconds by filesystem timestamps, about 250 seconds longer than the runner recorded. Sleep history for that interval was unavailable. The cleanup suite and six browser probes passed during a concurrent desktop build. The timing gap and media failures remain unexplained.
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

### BUG-036: Low Native Video Publication During Hidden Viewer Startup

- **Scope** — P2, INVESTIGATING, M1-F1, macOS arm64 `0.1.0` native QA on December 21. While testing BUG-035 with a hidden viewer, the host published only five frames by the failed audio-on check despite 121 audio packets. The audio-off control passed. Starting the 2.2-second observation after the first video publication still failed in a second run with audio off (2 to 4 frames). The audio-on control passed. Both viewers subsequently showed moving pixels.
- **Reproduction and uncertainty** — Run the [hidden native viewer test](GUI_TAURI.md#native-desktop-playback-qa). Compare host counts at connection and at visible playback with the time and decoded frames in `hiddenPlayback`. To repeat the original observation, measure the host counters for 2.2 seconds immediately after connection, before waiting for `viewer-visible`. Expect more than five new frames from the animated source. The fixture's update rate while occluded, native capture cadence and encoder startup have not been isolated.
- **Next action and closure** — Compare timestamped source updates, incoming capture samples and encoded frames with the fixture visible and occluded under otherwise identical conditions. Identify and correct the cause and repeat both audio modes. The separate publication check after restoring visibility cannot establish performance while hidden.

### BUG-037: Native Playback Measurement Ends Early

- **Scope** — P2, INVESTIGATING, M1-F1, macOS 27.2.1 arm64, `0.1.0` on December 21. Run the [native measurement](GUI_TAURI.md#playback-and-cpu-measurements) with a visible viewer, animated window and 440 Hz tone.
- **Evidence** — The first audio-on and audio-off cases completed. On a second run with the same debug client, the audio-on check failed its fresh PCM or advancing audio packet assertion. The skew row appeared, but the measurement end marker followed the start by about 4.25 seconds. The runner correctly declined to report a ten-second CPU result. The second audio-off case did not run.
- **December 22** — The original audio failure snapshot had a hidden document, an unfocused native window and a connected peer. The later CPU interruption lacked a snapshot. The runner now refocuses before each check, records fresh PCM and packet progress separately and saves interrupted viewer state before the CPU supervisor exits. Two [measurement runs](GUI_TAURI.md#playback-and-cpu-measurements) passed both audio modes with 11 observations each and clean Stop.
- **Uncertainty and closure** — A hidden document during the earlier audio check does not establish why CPU sampling ended early. Compare partial samples, visibility and context state on recurrence. Determine the cause and verify continuous decoding, full measurement intervals and cleanup in both audio modes. No product failure is established.

### BUG-039: Initial Native Audio Has No Detectable Tone

- **Scope** — P2, BLOCKED, M1-F3, macOS 27.3.1 arm64, untagged `0.1.0` from `00fb2c7` with the native QA driver. This affects the initial Follow video source control.
- **Reproduction** — Run the [preset sequence](GUI_TAURI.md#video-preset-changes) with the direct debug clients. On December 23 the viewer timed out waiting ten seconds for nonzero PCM at Standard despite 552 audio packets and 528,960 received samples. The first Standard interval still lacked the tone at 705 packets. Economy, Balanced, High and the return to Standard all produced the tone after restarting capture. Both failure snapshots showed a focused, visible viewer. Continuous foreground access was unavailable, so visibility during the interval is unknown. The instrumented retry passed all 21 checks, including the initial tone. Frequency and cause are unknown. This is a QA observation without a confirmed product defect.
- **Next action and closure** — A dedicated foreground session is unavailable. Repeat with a continuously visible viewer using `d8bc63a` or later. Compare `initialAudio` and `presetAudio` in the viewer report with source playback and capture levels on recurrence. Check Web Audio clock progress, inbound energy when available and concealment before and after restart. Identify the affected stage, correct the cause and verify repeated cold starts and the complete sequence with advancing video and nonzero PCM.

### BUG-041: macOS DMG Packaging Stops Before Compression

- **Scope** — P2, INVESTIGATING, M7-F1, untagged `0.1.0` at `51c0b08`, macOS 27.3.1 arm64, Tauri CLI 2.10.1. One observed failure on December 23.
- **Reproduction** — Run the [macOS arm64 distribution command](DISTRIBUTION.md#local-packaging-and-verification) with a fresh output directory. Expect a verified compressed installer, an unmounted volume and collected metadata. Tauri signed the app but reported `error running bundle_dmg.sh`. A writable image remained mounted with the correct app and Applications link. The failing subcommand and any effect of desktop activity are unknown.
- **December 23 follow-up** — The distribution wrapper now uses Tauri CI mode and tracked icons. One local arm64 run produced a DMG automatically. Signature, architecture, `hdiutil verify` and SHA-256 checks passed and no VideoP2P mount remained. The previous failure is still unexplained. Window focus was uncontrolled and is not evidence of a defect.
- **December 29 repeat** — The [arm64 wrapper](DISTRIBUTION.md#local-packaging-and-verification) produced a DMG on macOS 27.3.1 at `e3225fd` with pending CI and Debian changes. The checksums and image verification passed. Mounting the image read-only confirmed a valid ad-hoc signature, an identical arm64 executable and the Applications link. The image detached successfully. The original interruption remains unexplained.
- **Recovery and closure** — The [development build](DISTRIBUTION.md#local-packaging-and-verification) was recovered manually. Capture verbose Tauri output on recurrence, isolate the failed step and verify the normal wrapper on repeated clean builds, including image verification and no leftover mount. Manual compression does not establish an automatic fix.

### BUG-043: macOS Runner Capacity Blocks Merges

- **Scope** — P2, BLOCKED, BASE-DEV-WORKFLOW, untagged `0.1.0`. On [PR #4](https://github.com/e-trp/video-p2p-mvp/pull/4) at `2315f50`, Ubuntu and Debian passed. The [macOS job](https://github.com/e-trp/video-p2p-mvp/actions/runs/51558732692/job/161709471831) was cancelled with runner ID zero and no steps. GitHub reported [intermittent ARM64 capacity limits](https://github.com/orgs/community/discussions/211885).
- **Mitigation** — On December 29 the [Protect master ruleset](https://github.com/e-trp/video-p2p-mvp/rules/30307844) stopped requiring only `check (macos-latest)`. PR #4 changed from blocked to mergeable with a cancelled check. Rust CI still schedules macOS. Independent matrix jobs let Ubuntu finish if macOS fails. Local and release checks remain mandatory.
- **Verification and restoration** — Run Rust CI on successive pull requests and inspect runner allocation and completed steps. Use `gh api repos/e-trp/video-p2p-mvp/rules/branches/master` to verify strict Ubuntu and Debian requirements. Once macOS runs reliably, add `check (macos-latest)` from GitHub Actions back to the same ruleset, verify all three required checks on a current PR and update the merge instructions.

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

### BUG-023: Retained QA LaunchServices Viewer Fails Initial Negotiation

**CLOSED** — P2, [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery), `0.1.0`, fixed in `dd3a90a`.

- **Failure** — The first LaunchServices join at `4cc9e26` timed out after 20 seconds without media. The original host trace is incomplete. On macOS 27.2.1, a fresh viewer reproduced the failure despite the host applying the answer. WebKit stayed in gathering with one mDNS candidate, no working pair and failed ICE after 15 seconds. The user allowed Local Network access. System registration took up to 17.8 seconds in observations, outlasting earlier short retries. Independently, suppressing host refresh on `3ce9b92` left the answer unread in both audio modes.
- **Repair** — The host processes signaling independently of Refresh. The viewer [replaces stalled peers before sending an answer](VIEWER_PLAYBACK.md#signaling-and-lifecycle). Real TCP tests cover host connection and reconnect. Player tests cover 18-second simulated readiness, bounded fallback, stale events and Stop. Both [browser probes](VIEWER_PLAYBACK.md#verification) recovered from two injected stalls, decoded video and PCM and released the retired peers.
- **Verification** — December 21, macOS 27.2.1 arm64, [two LaunchServices clients](GUI_TAURI.md#launchservices-client-comparison) with a granted host (`dev.videop2p.qa.host-signaling`) and fresh viewer (`dev.videop2p.qa.network-dec21`). The first join recovered in 4.2 seconds after one replacement. The next connected in 1.2 seconds. Audio on/off and source lifecycle passed 39 checks across three sessions, including moving 1144×720 pixels, nonzero decoded PCM, silent opt-out, switch, restore, closure and Stop. Each host applied one answer and logged checking, connected and closed ICE states. The 20-second viewer check was unchanged. These runs used separate signed QA bundles and zero-gain audio analysis. Manual speaker and release checks remain open.

### BUG-024: Nonblocking Signaling Writes Lose Partial Messages

**CLOSED** — P2, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `afae23a`: queue partial nonblocking signaling writes in order with a one-MiB limit; four socket-pressure/boundary/error regressions and all browser modes pass. No causal link to BUG-023 is established.

### BUG-026: GUI QA Aborts When WebKit Omits WebRTC

**CLOSED** — P2, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `ded94a6`: guard the QA peer observer when WebRTC is absent; real Debian/macOS shell checks and [hosted amd64 CI](https://github.com/e-trp/video-p2p-mvp/actions/runs/45016862481) pass. Linux media acceptance is separate.

### BUG-030: Debian Package Omits Media Plugin Dependencies

**CLOSED** — P2, [M7-F1](../todo.md#m7--installable-distribution). `d816b9e`: require Debian media plugins and validate archive dependencies; real package, empty-state APT simulation, negative control and extracted startup pass. Clean-machine installation and BUG-028 media acceptance remain open.

### BUG-031: Debian CI Resolves Incompatible Tauri Macros

**CLOSED** — P1, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `f98a79e`: track the tested desktop lockfile and enforce locked CI/distribution builds; missing-lock controls, macOS gates and Debian 13 arm64 locked compilation/tests plus 3/3 GUI checks pass. Hosted amd64 verification of this repair is NOT RUN.

### BUG-034: Debian WebKit Helpers Depend on the Build Directory

**CLOSED** — P1, [M7-F1](../todo.md#m7--installable-distribution), untagged `0.1.0`. The Debian launcher from `47739d1` failed before opening its window on December 21. Release WebKitGTK resolved `WebKitNetworkProcess` from the missing build directory despite `WEBKIT_EXEC_PATH`. Commit `4fd32ee` stages the installed prefix with `DESTDIR` and rejects stale caches.

- **Verification** — December 30, native Debian 13 amd64 build at `205f9bd`, package SHA-256 `330d4abbbddee2cfd293f878d7e4c6ca584318d26f987dce90cebdf9c02cc54d`. Two fresh Debian 13 containers installed the package with APT without recommendations, the build tree or compatibility links. The [runtime probe and launcher checks](DISTRIBUTION.md#installed-debian-checks) confirmed both helpers under `/usr/lib/video-p2p/webkit/libexec/webkit2gtk-4.1`. The probe loaded the packaged WebKitGTK 2.54.3 and JavaScriptCore and produced an H.264/Opus offer. Four launches with Openbox ready showed the application window, including one as an unprivileged user. Removal preserved system WebKit.
- **Test limits** — An initial concurrent Openbox and application launch reported no client list and timed out after 40 seconds. Its cause is uncertain. Separately, `xvfb-run` as container PID 1 waited for a readiness signal. A child invocation passed independently, then the original passed after SIGUSR1. Actual playback and reconnect remain under [BUG-028](#bug-028-debian-viewer-cannot-create-a-webrtc-peer).

### BUG-035: Native Viewer Timing Run Times Out Before Visible Playback

**CLOSED** — P2, [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls), `0.1.0`, fixed in `780bed9`.

- **Failure** — On December 21 the native audio-off viewer was connected but hidden. WebKit could decode frames without advancing the video element counter, so the 20-second wait expired before pixel and timing checks. A retry with visible windows did not exercise the failure.
- **Repair and verification** — The [native runner](GUI_TAURI.md#native-desktop-playback-qa) restores the viewer before checking playback. On macOS 27.2.1 arm64, `--hidden-viewer` reproduced zero element frames with 6 and 4 decoded WebRTC frames in the audio-on and audio-off cases. After restoration, both sessions showed moving 1144×720 pixels on the same peers and generations, video delay estimates of 92.2 and 43.5 ms, and clean Stop with cleared delay. All 24 checks passed. The ordinary run also passed 24 checks with samples of 15.2 and 9.4 ms. These are individual estimates on one Mac. The two earlier host publication failures remain under [BUG-036](#bug-036-low-native-video-publication-during-hidden-viewer-startup).

### BUG-038: Native Fixture Color Check Samples Outside the Background

- **Scope and fix** — P2, CLOSED in `d8bc63a`, M1-F2, native desktop QA on macOS arm64, untagged `0.1.0`. Run the [preset sequence](GUI_TAURI.md#video-preset-changes) or [audio routing](GUI_TAURI.md#separate-application-audio) with the moving Cocoa windows.
- **Evidence** — The 70% height sample intercepted the white square in Economy. On December 23 the first routing run at `00fb2c7` with the new QA driver read black at 90% despite 25 decoded frames. Paired samples at the same 80% horizontal position showed black at 90% and red at 40% on the same 1144×720 frames. At 572×360 and 858×540 both points were red. The previous location can fall outside the colored content.
- **Regression** — Use 40% height above the animation for both colors, retain both samples in `fixtureSamples` and require subsequent motion. The [five profile observations](GUI_TAURI.md#video-preset-changes) passed. The routing test also verified both moving colors and closure on one peer. Assess PCM independently under BUG-039.

### BUG-040: Hidden Viewer Interrupts Audio Route Sampling

- **Scope and fix** — P2, CLOSED in `d8bc63a`, M1-F3, macOS 27.3.1 arm64, untagged `0.1.0` native QA driver. Run [audio routing](GUI_TAURI.md#separate-application-audio) and cover the viewer while it checks Follow video source.
- **Evidence** — On December 23 the initial four-stage run reached the 60-second supervisor bound after a 29.2-second opt-out check. With a 90-second bound the follow stage failed after 25.3 seconds. The viewer started the stage visible but ended hidden and unfocused with 1,167 new audio packets and RMS ranging from zero to 0.0358. The original loop sampled 32 times at 50 ms intervals without rechecking visibility. A separate `--source-lifecycle` run showed a hidden document and a single RMS reading of 0.02346 after closure despite stopped host publication. The first long interval lacks visibility evidence. In another run the host timed out waiting for a UI action while hidden, despite confirming source selection. The desktop could not remain in the foreground. Treat these runs as interrupted QA, with no established product failure.
- **Regression and closure** — Interrupt the follow stage deliberately, record the hidden state and restore the viewer. Require 32 consecutive visible samples with an advancing audio clock and preserve all visible readings for the signal assertions. The December 23 [routing run](GUI_TAURI.md#separate-application-audio) recorded a hidden document after one visible reading. After restoration all four stages, source loss and Stop passed without a new connection. The separate `--source-lifecycle` run passed 18 checks, including visible zero RMS and no new media after closure. Background playback remains unverified.
