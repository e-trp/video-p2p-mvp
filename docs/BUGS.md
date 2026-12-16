# Bug Register

Track observed failures here, linked to their owning feature. [AGENTS.md](../AGENTS.md#general-rules) defines bug-first work and the narrow module-replacement exception; [TODO](../todo.md#current-bug-priority) links to this register. Missing planned capabilities and manual checks that have never run remain in TODO/QA rather than becoming invented defects.

## Tracking Rules

- Assign permanent `BUG-NNN` IDs. Link new behavior to its milestone feature ID (`M1-F1`, etc.); link existing behavior/tooling to a `BASE-*` ID in TODO. Related future milestones may be listed separately from the owning feature.
- Record priority, status, kind, affected version/components, first-observed evidence, reproduction steps and reliability, expected/actual behavior, cause or uncertainty, next action, and closure criteria. Distinguish confirmed symptoms from suspected causes.
- Priorities: `P0` blocks all meaningful operation; `P1` breaks a core supported workflow; `P2` affects a limited workflow, test reliability, or development tooling; `P3` is a minor usability/documentation defect. Within priority, address actionable issues by impact and then oldest ID.
- Statuses: `OPEN` awaits investigation/fix; `INVESTIGATING` has active investigation; `BLOCKED` needs a recorded external prerequisite; `DEFERRED` has the documented replacement exception; `FIXED` has a fix and awaits remaining verification; `CLOSED` has met its closure criteria. Code fixes need a fixing commit/regression check; environment repairs need recorded commands/results. Only `CLOSED` is resolved.
- Defer only for a specific replacement/substantial redesign of the affected implementation. Record the feature ID, module/path, supersession reason, target milestone, and replacement regression/acceptance check. Keep the bug unresolved and blocking required release scenarios until verified; a generic future enhancement is insufficient.
- Update entries after relevant checks, including failed attempts and successful retries. Close with fixing commit/version and verification evidence; keep closed records for traceability. A retry or workaround alone is insufficient.

- Keep verified closed defects as concise closure summaries below: status, owning feature, fixing commit (or environment repair), and verification. Remove superseded per-bug QA reports; Git history retains detailed evidence. Keep reports needed for unresolved investigations or incomplete acceptance. Closure does not guarantee that a future regression is impossible.

## Current Issues

| Bug | Owning feature | Priority | Status | Kind | Next action |
| --- | --- | --- | --- | --- | --- |
| [BUG-028](#bug-028-debian-viewer-cannot-create-a-webrtc-peer) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P1 | INVESTIGATING | Linux viewer capability/setup failure | Verify the bundled engine and populated-stream repair; hosted and broader acceptance remain open |
| [BUG-023](#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | INVESTIGATING | Negotiation failure; cause unknown | Reproduce with bounded host evidence retention and ICE/DTLS diagnostics |
| [BUG-025](#bug-025-macos-browser-gate-intermittently-fails-media-or-process-cleanup) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | INVESTIGATING | Test/environment failure; cleanup race repaired | Investigate remaining Chrome audio/display failures using retained diagnostics |
| [BUG-027](#bug-027-audio-selection-regression-observes-no-capture-stop) | [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling) | P2 | OPEN | Test failure; cause unknown | Retain selected/catalog source identities around host preparation and reproduce the missing stop |
| [BUG-029](#bug-029-mdns-regression-fails-during-peer-teardown) | [BASE-VIEWER-PROBES](../todo.md#desktop-viewer-and-recovery) | P2 | OPEN | Transport teardown failure; cause unknown | Reproduce SCTP reset error after the mDNS connection assertion |
| [BUG-032](#bug-032-chrome-clock-probe-omits-rtcp-rtt-after-measurements) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Clock-probe failure; cause unknown | Correlate browser statistics history with host RTCP exchanges on reproduction |
| [BUG-033](#bug-033-tauri-sender-clock-calibration-timeout) | [M1-F1](../todo.md#m1--measurable-macos-streaming-and-media-controls) | P2 | INVESTIGATING | Tauri calibration timeout | Verify convergence with retained exchange history if the timeout recurs |

### BUG-033: Tauri Sender Clock Calibration Timeout

- **Scope and status.** P2, INVESTIGATING. M1-F1, untagged `0.1.0` based on `1f0fec2` with sender calibration. The Tauri viewer on macOS arm64 intermittently lacks both clock values during synthetic playback.
- **Reproduction and evidence.** Build the [GUI fixtures](GUI_TAURI.md#real-tauri-gui-regression-runner) and run `node scripts/test-tauri-gui.mjs --scenario viewer`. On December 9 the eight-second calibration wait expired with both fields null despite an open channel, connected peer, decoded video and PCM. Three compatible exchanges should populate the diagnostics. See `artifacts/m1-f1-sender-clock-20261209/gui/viewer.json`. A diagnostic retry passed. The original run lacks per-reply evidence.
- **December 16 investigation.** Five pre-repair repeats passed the UI check. In `artifacts/m1-f1-sender-clock-20261216/baseline3/viewer.json` the fourth reply arrived within the same receiver tick. Subtracting 12 µs of processing from 0 ms elapsed discarded a converged calibration. A [regression test and bounded resolution allowance](qa/M1-F1-sender-clock.md) address the observed reset. After the change, the third exchange in `gui-final/viewer.json` reached calibration with 0 ms elapsed and 3 µs processing. The original timeout could have another cause.
- **Next action and closure.** Keep the timeout open. On recurrence, correlate the bounded reply history with channel readiness and IPC snapshots. Establish the cause of the missing reports, reproduce it under controlled conditions and verify repeated GUI convergence, pause and Stop with the original deadline.

### BUG-032: Chrome Clock Probe Omits RTCP RTT After Measurements

- **Affected version/components:** untagged `0.1.0`, source base `1f0fec2` plus the sender-clock calibration change; `scripts/test-viewer-playback.mjs --chrome --clock-sync`, Chrome 158.0.8127.108 on macOS 27.2.1 arm64; ownership M1-F1.
- **Priority/status/kind:** P2, INVESTIGATING. Supplemental browser clock-probe failure. Browser statistics, RTCP processing and test timing causes remain unproven.
- **Evidence/reproduction (2026-12-09):** after building the signaling server and playback probe, `node scripts/test-viewer-playback.mjs --chrome --clock-sync` fails its 12-second clock-exchange wait. Both remote-outbound streams report 13 sender reports; audio has 2 RTT measurements and video has 11, but neither includes `roundTripTime`. There are 246 finite frame capture callbacks. Evidence: `artifacts/m1-f1-sender-clock-20261209/20-unrestricted.log` and the copied `20-unrestricted-failure/failure.json`.
- **Expected/actual:** the dedicated probe expects repeated audio/video RTCP measurements with finite nonnegative RTT values and frame capture estimates. Measurement counters advance, but the required RTT values are absent. Frame estimates alone do not satisfy the check or establish source-time accuracy.
- **Follow-up/reliability:** an unchanged retry passes, with 2 audio and 7 video RTT measurements, finite RTT values, decoded pixels/PCM, independent sender-clock calibration and cleanup (`20-retry.log`). The four ordinary/recovery browser modes also pass. One failed attempt and one passing retry do not establish frequency, cause or repair; no assertion was weakened.
- **December 16 investigation.** The dedicated probe now retains up to 120 complete remote-outbound statistics snapshots on browser-side failure. A [controlled timeout](qa/M1-F1-sender-clock.md#december-16-verification) captured 119 snapshots showing that the current RTT field can disappear between measurements and can be present at different times for audio and video. The original run has no such history. The probe does not capture raw RTCP packets. The original acceptance criteria remain unchanged. Both unmodified browser clock scenarios pass in the December 16 gate.
- **Next action/closure criteria:** retain full statistics and RTCP exchange history on a controlled reproduction, determine why the finite RTT fields are unavailable, repair the responsible implementation or establish a correct availability condition with regression evidence, and pass both browsers' clock/playback/cleanup checks. No fixing commit or closure is claimed. M1-F1 and the release gate remain incomplete.

### BUG-029: mDNS Regression Fails During Peer Teardown

- **Affected version/components:** untagged `0.1.0`, base `0ed37bc`, unchanged `transport-webrtc` test `browser_mdns_answer_connects_through_authenticated_peer_reflexive_checks`; ownership `BASE-VIEWER-PROBES`.
- **Priority/status/kind:** P2, OPEN; automated transport teardown failure, production versus test timing cause unproven.
- **Evidence/reproduction (2026-11-24):** `cargo test --all --all-features` during BUG-028 verification passes the test's connection assertions, then `host.close().unwrap()` fails at `crates/transport-webrtc/src/lib.rs:1291` with `data_channels: sending reset packet in non-Established state`. Nine other transport tests pass. Evidence: `/private/tmp/video-p2p-bug028/checks/07.log`. Debian compilation was running concurrently; this does not establish load as the cause.
- **Expected/actual:** a connected test peer should tear down successfully; SCTP reset reports a non-established state. Reliability and the responsible lifecycle ordering remain unknown.
- **Next action/closure criteria:** retain a controlled reproducer and peer/data-channel state around close, repair the responsible lifecycle behavior or test precondition, and verify connection plus cleanup and the full suite. A passing retry alone is not closure. No fixing commit is claimed.

### BUG-028: Debian Viewer Cannot Create a WebRTC Peer

- **Affected version/components:** untagged `0.1.0`, base `0ed37bc`, Linux Tauri/WebKitGTK viewer initialization; ownership `BASE-DESKTOP-CONTROLS`.
- **Priority/status/kind:** P1, INVESTIGATING; the application setting repair is implemented and verified, but the tested system Debian engine still lacks the JavaScript API required by the viewer. The private-engine/player repair passes initial moving-pixel/PCM/Stop checks, but a fresh December 3 packaged-client Reconnect receives RTP with zero decoded video. Reconnect acceptance and the new hosted build remain open.
- **Evidence/reproduction (2026-11-24):** user-supplied `v2p2_debian_13.txt` and `vp2p_macos_arm.txt` are retained locally, not committed. Join the Mac host from the Debian desktop client. Debian receives the host offer and two ICE candidates, but reports `WebRTC playback is unavailable in this WebView`, `unsupported`, no local description and zero decoded frames. Mac remains waiting for an answer. The files contain snapshots from different attempts, not a synchronized packet trace. Incidence beyond the supplied attempt is unknown.
- **Expected/actual:** a capable Linux WebView should create the receive-only peer and answer the host. The production player instead finds no `RTCPeerConnection` constructor. Connected TCP signaling does not establish a media connection.
- **Cause/repair scope:** the desktop shell did not explicitly enable WebKitGTK's `enable-webrtc` setting. The requested first repair enables it in Linux window setup using safe `webkit2gtk` bindings (`2.0.2`, `v2_38`), already a transitive Linux dependency. WebRTC enablement also enables MediaStream. This cannot add WebRTC code omitted from the system engine or establish codec availability. The November 25 follow-up below identifies the user's installed version and runtime capability; exact distribution build flags remain unverified.
- **Regression/closure criteria:** real Debian GUI checks read back WebRTC/MediaStream settings and retain JavaScript capability evidence; show failure without enablement and success with it. Separately require an actual Mac-to-Debian stream with moving decoded video, audio where enabled, and Stop/reconnect before closing the user-visible defect. Keep unsupported-engine and unperformed playback checks open; BUG-026's shell-only pass is not media acceptance.
- **Verification/blocker:** Debian 13 arm64, WebKitGTK `2.54.0-1~deb13u3`: the controlled run without enablement fails the real GUI settings assertion; the repaired run passes all three GUI checks and the full Debian gate. Both settings read back true, while `webRtcAvailable=false` remains. A WebRTC-capable Linux engine and actual user-machine Mac-to-Debian playback are still required; no media repair or closure is claimed. See [verification](qa/BUG-028-linux-webrtc.md).
- **User-machine verification (2026-11-25):** the installed `video-p2p` 0.1.0 package starts on Debian 13.8 amd64 / GNOME Wayland, with WebKitGTK `2.54.3-1~deb13u1`. Native accessibility actions reproduce `unsupported` and zero decoded frames on both Join Viewer and Reconnect. An independent system WebKitGTK view explicitly enables WebRTC/MediaStream in a secure context but still reports `RTCPeerConnection=undefined`; codec queries report H.264/Opus as `probably`. Stop and Reset work. The saved signaling endpoint also has no listening server, a separate environment blocker. The installed executable's source commit is unknown; no package replacement or media repair is claimed. See [installed-app evidence](qa/BUG-028-debian-installed.md).
- **Same-machine source build (2026-11-25):** after the user authorizes source transfer/rebuilds, `94bd069` builds with Tauri 2.12.7 on that Debian machine. Both workspace gates and all three real GUI checks pass; native WebRTC/MediaStream read back true, while `webRtcAvailable=false`. The ordinary build runs in Wayland with the newly started project signaling server; Join Viewer and Reconnect show signaling connected but still report unsupported playback and zero decoded frames. This removes the missing-server blocker for the recorded run and confirms the remaining engine/API blocker on current source. The application and server are retained outside Cargo targets; both targets are cleaned. Full details and provenance are in the same evidence record.
- **Engine diagnosis (2026-11-26):** WebGL works on the same machine. Installing the missing `gstreamer1.0-nice` ICE plugin makes `nicesrc` available but leaves `RTCPeerConnection` undefined. The exact 2.54.3 upstream source defaults `ENABLE_WEB_RTC` to OFF; the installed version's Debian rules do not override it. [Upstream bug 321290](https://bugs.webkit.org/show_bug.cgi?id=321290) and [change 71148](https://github.com/WebKit/WebKit/pull/71148) explain the 2.54 branch decision. A separate GTK3 build with WebRTC enabled is being prepared under `/home/evgeniy/video-p2p-webkit-qa`, without replacing the system library. The installed Mac host captures the owned animated fixture with permission granted and connects to Debian signaling. Decoded remote playback remains unverified; see [ongoing stream investigation](qa/BUG-028-mac-debian-stream.md).
- **December 1 recheck:** private WebKitGTK exposes the API and the coordinated actual Mac-to-Debian run reports 530 decoded frames, but both video element dimensions remain zero. Pixel acceptance fails; audio/sound/viewer Stop checks remain blocked by their prerequisites. Host publication/Stop passes. The user's observed image is recorded separately. See [updated stream evidence](qa/BUG-028-mac-debian-stream.md); mandatory package dependencies are handled independently under BUG-030.
- **December 2–3 repair:** The reported [installer run](https://github.com/e-trp/video-p2p-mvp/actions/runs/46844948057) includes media dependencies but no WebRTC engine. System WebKit still reports an undefined API. With the private engine, attaching an empty stream before adding tracks leaves the media catalog empty: decoded frames advance, video dimensions remain zero and canvas pixels are transparent. Reattaching a populated stream restores real pixels. The player now attaches populated streams for either track order, ignores duplicates and preserves Stop/generation cleanup. Actual Mac-to-Debian pixel/PCM/mute/Stop checks pass. Debian packaging includes an isolated WebRTC-enabled engine and corresponding source, derives ELF dependencies, and gates upload on packaged-library identity and H.264/Opus offer capability. See [current package verification](qa/BUG-028-bundled-runtime.md); final package/reconnect/hosted results remain separate from this implemented repair.
- **December 3 resumed verification:** retained Debian source hashes match the local player, GUI scenarios and runtime scripts. The final native-viewer report passes 6/6 checks with 1144×720 pixels, 12,974 changed pixels, nonzero PCM and ended tracks. A fresh ordinary client launched from the final extracted deb plays initially, then Stop closes it. Reconnect against a freshly prepared Mac host receives video/audio RTP but remains `waiting` with zero decoded frames. Manual Refresh updates received packets (575 video / 745 audio); host capture/encoding counters correctly remain zero on the viewer. Evidence: `artifacts/bug028-resumed-20261203/`, including `package-reconnect-verified`; the media-element/engine lifecycle cause is under investigation. A diagnostic client that explicitly focuses its window passes both native sessions, while the ordinary second-session window lacks the Accessibility ACTIVE state. The user deferred the foreground-controlled ordinary-client repeat; retain this limitation and do not infer closure from the diagnostic pass. This is not a successful reconnect or bug closure.

### BUG-027: Audio Selection Regression Observes No Capture Stop

- **Affected version/components:** untagged `0.1.0`, base `2da6be6`, unchanged `crates/app-core/src/session.rs` test `changing_audio_selection_stops_native_capture_and_rejects_stale_media`; ownership `BASE-DESKTOP-CONTROLS`.
- **Priority/status/kind:** P2, OPEN; automated test failure, product versus live-catalog/test-fixture cause unknown.
- **Evidence/reproduction (2026-11-23):** `cargo test --all --all-features` during installer-workflow verification fails at `session.rs:2938`: expected stop count `1`, actual `0`. The app-core test binary reports 69 passed / 1 failed. Exact output is `/private/tmp/video-p2p-distribution-qa/checks/07.log`; no application/session implementation was changed by the packaging task.
- **Expected/actual:** changing the selected source's audio option should stop the injected running capture before stale-media checks. The stop assertion fails, so subsequent stale-media assertions are not reached in that run.
- **Cause/reliability/next action:** not established from this log. The test selects a source through the live catalog and prepares the host before injecting its runtime. Capture the selected ID/audio state, refreshed catalog and selection result to distinguish a disappearing source or unchanged selection from a stop-path defect. Keep this investigation separate from packaging; an unchanged passing retry is not closure.
- **Follow-up:** the exact single-test retry passes 1/1, and the complete root suite passes in `/private/tmp/video-p2p-distribution-qa/final-checks/07.log`. No session implementation was changed; the original failing condition remains unexplained.
- **Closure criteria:** identify the failing condition, preserve a controlled regression/repair where applicable, and verify audio-toggle stop plus stale audio/video rejection and the full root test suite. No fixing commit or release closure is claimed.

### BUG-023: Retained QA LaunchServices Viewer Fails Initial Negotiation

- **Affected version/components:** untagged `0.1.0`, retained `dev.videop2p.qa.source-lifecycle` bundle, base `4cc9e26`; ownership `BASE-VIEWER-PROBES`.
- **Priority/status/kind:** P2, INVESTIGATING; observed negotiation failure, product versus environment/test cause unknown.
- **Evidence/reproduction:** first LaunchServices run after the user's Screen Recording grant, `/private/tmp/video-p2p-bug016-nov03-after-grant/`. Host capture reaches running with permission granted. Viewer exchanges SDP and ICE but enters `failed` with zero video/audio received after its 20-second wait. Host's last saved report is waiting for peer connection; the runner stops it when the viewer exits, before the host's 30-second diagnostic timeout.
- **Expected/actual:** the two local peers should connect and decode the controlled source. Instead, initial negotiation fails before any source switch, so this run does not reproduce BUG-016.
- **Cause/next action:** unknown; collect both peers' state and ICE/DTLS diagnostics before teardown on another reproduction. Direct and mixed-launch controls pass. A subsequent unchanged LaunchServices run connects and decodes, but fails later under BUG-022. A passing retry does not resolve the initial failure, nor establish a regression of the closed BUG-008.
- **Follow-up (2026-11-19):** retained November 18 evidence contains successful initial playback in all six sessions (audio on/off and four lifecycle attempts); one lifecycle attempt later fails its foreground guard. These retries do not resolve the original negotiation failure. The QA driver now records browser transport transitions and the host negotiation snapshot; opt-in Rust ICE/DTLS logging is available. The runner waits up to 15 seconds for the host negotiation result before teardown, including viewer exceptions. See [diagnostic verification](qa/BUG-023-negotiation-evidence.md). Direct actual playback passes 22/22 checks, both controlled unpaired-client cases retain the host timeout, and all 19 mandatory commands pass. A fresh LaunchServices QA copy passes foreground setup after explicit activation but reports Screen Recording `required` before capture; this separate permission context cannot establish negotiation behavior. The cause and affected-context closure checks remain open.
- **November 24 prerequisite review:** the instrumented November 19 temporary bundle/evidence directory is no longer present. The older retained application still exists, but its grant does not establish permission for a rebuilt instrumented copy. The affected-context diagnostic run still requires that copy and its own verified grant; no new negotiation result is claimed. Work continues on the next actionable investigation, BUG-025.
- **Closure criteria:** identify the responsible condition, retain a controlled regression/repair where applicable, and verify repeated initial native playback and cleanup in the affected launch context.

### BUG-025: macOS Browser Gate Intermittently Fails Media or Process Cleanup

- **Affected version/components:** untagged `0.1.0`, base `0e5967e`, macOS arm64 browser probes during the November 19 Debian-CI task; ownership `BASE-VIEWER-PROBES`.
- **Priority/status/kind:** P2, INVESTIGATING; observed test/environment failures, not an established application regression.
- **Evidence/reproduction:** `/private/tmp/video-p2p-debian-qa/checks/17.log` records successful WKWebView decoding/recovery followed by `kill EPERM` during owned-process teardown. `18.log` records connected Chrome video but zero decoded audio samples/PCM. `19.log` records a Chrome recovery timeout with `CVDisplayLinkCreateWithCGDisplay failed` diagnostics. These occurred in one unattended mandatory gate while Docker compilation was active; the exact display/session and process-ownership states were not retained. Reliability is unknown.
- **Expected/actual:** browser probes should decode video/audio, recover the picture and stop their owned processes. Three commands returned nonzero for cleanup/media reasons. See [Debian task QA](qa/debian-0.1.0-0e5967e.md) for the preserved commands and subsequent attempts.
- **Cause/next action:** unknown. On November 22 the unchanged WebKit recovery, Chrome playback and Chrome recovery probes pass, including cleanup; successful retries do not establish a repair. Capture display/session activity and process group ownership during a controlled repeat before altering media or cleanup code. Do not suppress EPERM or weaken decoded-audio assertions.
- **November 23 follow-up:** all four probes pass in `/private/tmp/video-p2p-distribution-qa/checks/16.log` through `19.log`. The final packaging gate repeats both WKWebView modes with successful decoded video/PCM (and recovery where requested) followed by `kill EPERM` in cleanup; see `final-checks/16.log` and `17.log`. Chrome modes pass. A subsequent process listing finds no remaining processes matching the two retained scratch paths or the probe's host/signaling executables. The scratch evidence is preserved; these failures remain unresolved.
- **November 24 follow-up:** one ordinary probe, eight alternating ordinary/recovery probes, and 50 isolated WKWebView exit attempts pass without reproducing the failure. Failed probes now retain `failure.json`, including original playback/cleanup errors, exact signal target/operation, immediate owned-process state and initial/final display diagnostics. Controlled error injection verifies evidence retention, not the historical cause. See [diagnostic verification](qa/BUG-025-probe-diagnostics.md). No media or permission workaround is applied; BUG-025 remains unresolved.
- **November 24 BUG-028 gate:** actual WKWebView playback succeeds (23 frames / 38,400 audio samples), then group `SIGTERM` fails with EPERM. The immediate diagnostic snapshot identifies the owned child as a same-UID zombie (`state=Z`) while Node still reports null exit/signal codes. Evidence is retained at `/private/tmp/video-p2p-bug028/final-checks/14.log` and `video-p2p-playback-Au0NpR/failure.json` in the system temporary directory. This supplies a concrete child-reaping race to reproduce; it does not explain the separate historical Chrome audio/display failures.
- **November 25 installed-Debian documentation gate:** the ordinary local WKWebView probe decodes 24 frames / 42,240 audio samples, then again reports group `SIGTERM` EPERM against its same-UID zombie child. Evidence is preserved in `/private/tmp/video-p2p-debian-installed-20261125/checks/14.log` and `browser-failure.json`. A subsequent unrestricted run passes all four ordinary/recovery WebKit/Chrome modes and cleanup. This unchanged retry is not a repair; the failure remains unresolved and is separate from Debian's missing WebRTC API.
- **November 30 child-reaping repair:** a controlled real macOS child exit reproduces `SIGTERM` EPERM against a zombie-only group while Node still reports null exit/signal codes. Cleanup now waits at most 250 ms for the pending exit, then requires a signal-0 `ESRCH` result for the entire group. The same native reproducer passes after the repair; portable regressions retain errors for live children, surviving helpers and denied group checks. Both workspace gates and all four decoded playback/recovery modes pass, including process/scratch cleanup; socket-dependent commands require an unrestricted retry. See [verification](qa/BUG-025-child-reaping.md). This resolves the demonstrated cleanup race only; separate historical Chrome audio/display failures keep BUG-025 INVESTIGATING.
- **December 9 follow-up:** while finalizing M1-F1 calibration, the supplemental Node suite cancelled `shutdown waits for a helper's final profile write and group exit` on its 10-second timeout. The unchanged retry passes 34/34 and a subsequent process snapshot finds no surviving QA fixtures. Evidence: `artifacts/m1-f1-sender-clock-20261209/10.log` and `10-retry.log`. The initial log reports 250,832 ms for that test while the runner records 3.39 seconds for the command; the timing discrepancy and timeout cause are unknown. This is a separate observed cleanup-test symptom, not evidence that the repaired zombie-child race recurred. Retain the failure and collect parent/helper lifecycle and clock observations on reproduction; no new fix or closure is claimed.
- **Closure criteria:** identify the failing environmental/test condition, retain a controlled reproduction and repair where applicable, then verify normal/recovery media and owned-process cleanup in both browsers. The cleanup repair does not establish closure of the remaining media failures, the December 9 helper-test timeout, or the release gate.

## Closed Issues

All entries below concern the untagged `0.1.0` baseline. Historical reports are available in Git at commit `f98a79e`; current instructions and regression tests remain in the guides and source.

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

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `f450187`: preserve focused/open source-menu options and reject stale refresh results; six focused checks and three real native selections pass.

### BUG-012: Unavailable Source Selection Reports Success

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `f450187`: return an error for unavailable sources while preserving the previous selection; missing-source rejection and refresh recovery pass.

### BUG-013: Command-line Window Capture Aborts Before Startup

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `1dae420`: initialize native display access before standalone window capture; five failing controls become seven passing window/application/display and audio/lifecycle scenarios.

### BUG-014: Concurrent Audio Fixture Does Not Establish Source Isolation

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `ec465a8`: launch independent audio fixtures as applications; controlled before/after comparison passes all seven isolation, silent-PCM, opt-out and cleanup scenarios.

### BUG-015: Transient Catalog Failure Replaces the Selected Source

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `1f665d7`: retain the last runtime catalog/selection on transient discovery errors; controlled recovery and actual bundled source switch/restore/closure pass.

### BUG-016: Native Capture Fails When Starting a Replacement Source

**CLOSED** — P2, [BASE-MACOS-CAPTURE](../todo.md#macos-capture-and-codec-implementation). `5a25fa3`: use CoreGraphics for catalog-only discovery to avoid shared-path ScreenCaptureKit client interference; controlled reproduction, two 17/17 actual pixels/PCM lifecycle runs and 7/7 source/audio regressions pass.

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

**CLOSED** — P2, [BASE-DESKTOP-CONTROLS](../todo.md#ui-preferences-and-tooling). `e73a1d3`: restore hidden QA windows before interaction; controlled visibility, 17/17 actual native lifecycle and 29 applicable controls/preferences checks pass.

### BUG-024: Nonblocking Signaling Writes Lose Partial Messages

**CLOSED** — P2, [BASE-SIGNALING](../todo.md#webrtc-and-signaling). `afae23a`: queue partial nonblocking signaling writes in order with a one-MiB limit; four socket-pressure/boundary/error regressions and all browser modes pass. No causal link to BUG-023 is established.

### BUG-026: GUI QA Aborts When WebKit Omits WebRTC

**CLOSED** — P2, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `ded94a6`: guard the QA peer observer when WebRTC is absent; real Debian/macOS shell checks and [hosted amd64 CI](https://github.com/e-trp/video-p2p-mvp/actions/runs/45016862481) pass. Linux media acceptance is separate.

### BUG-030: Debian Package Omits Media Plugin Dependencies

**CLOSED** — P2, [M7-F1](../todo.md#m7--installable-distribution). `d816b9e`: require Debian media plugins and validate archive dependencies; real package, empty-state APT simulation, negative control and extracted startup pass. Clean-machine installation and BUG-028 media acceptance remain open.

### BUG-031: Debian CI Resolves Incompatible Tauri Macros

**CLOSED** — P1, [BASE-DEV-WORKFLOW](../todo.md#ui-preferences-and-tooling). `f98a79e`: track the tested desktop lockfile and enforce locked CI/distribution builds; missing-lock controls, macOS gates and Debian 13 arm64 locked compilation/tests plus 3/3 GUI checks pass. Hosted amd64 verification of this repair is NOT RUN.
