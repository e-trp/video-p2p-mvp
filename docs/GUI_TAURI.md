# Tauri Desktop UI

## Runtime And Build

The desktop app uses static HTML/CSS/JavaScript in `apps/desktop/public` and a Rust Tauri shell in `apps/desktop/src-tauri`. It is a separate Cargo workspace and is not included in root workspace builds or CI checks.

```bash
cd apps/desktop/src-tauri
cargo tauri dev
```

Opening the HTML outside Tauri shows a static preview without Rust session commands. See [installation](INSTALLATION.md) for prerequisites and release scripts.

## Implemented UI

| Area | Behavior |
| --- | --- |
| Host | Start Host Prototype prepares signaling and starts selected native capture; Prepare Host prepares signaling only |
| Viewer | Join Viewer / Prepare Viewer create the WebView playback session |
| Remote Window | Received video, muted startup, Enable Sound/Mute Sound, native playback controls, errors |
| Session | Room and TCP address, custom ICE entries, save, stop, reset, manual reconnect |
| Capture | Runtime/fallback catalog, immediate source/audio selection, native start/poll/stop, raw/encoded/received diagnostics |
| Diagnostics | Capture status, SDP/ICE state, selected path/RTT/bytes/loss when available, keyframe counters, recovery guidance, logs |
| Preferences | Persisted room/signaling/ICE/source, Video Quality and Auto Refresh interval; draft form edits survive background refresh |
| Local demo | Simulated session/readiness state without capture, WebRTC, or media delivery |
| Debug | Send Test Frame / Push Debug Capture Burst inject non-playable transport smoke payloads |

Actions use a shared busy state. Backend-provided labels are escaped when rendered as detail rows. Stop/reset/role changes close the viewer player; generation checks reject callbacks from replaced sessions.

The IPC command argument contract is explicitly `snake_case`, matching the frontend (for example `signaling_addr`, `ice_servers`, `source_id`, and `include_audio`). Required and optional arguments use the same convention. String IPC rejections are displayed with their original reason. Prototype readiness updates on form input, including when Auto Refresh is disabled. Expanded diagnostics and long detail values stay within the window width.

If discovery fails after a runtime catalog was obtained, the GUI shows `cachedruntime` and the latest error/permission notes, retaining the last source list and selection. A cached list does not prove current availability; native startup validates again. Lost/unknown permission stops active capture. A failed UI refresh retains the last confirmed session controls/source options and marks the runtime badge or catalog notes as incomplete/stale; a later successful refresh clears that state. Only a successful catalog can establish source disappearance and trigger rebinding.

**Video Quality** uses the [profiles](USER_GUIDE.md#video-quality) returned by `project_status`. The `set_video_preset` command accepts a preset ID. Starting or running capture locks the picker, and the backend rejects changes until capture stops. An unknown ID or a failed save leaves the previous profile selected. Changing profiles discards a stopped worker so the next start uses matching capture and encoder settings.

**Audio Source** offers Follow video source and eligible applications on macOS 13+. The optional `audio_application_id` argument to `select_capture_source` selects a separate application. An omitted or null value uses the video source. Include Audio off overrides either route. Both pickers retain their options during menu interaction. The prototype stops before starting capture if the selection command fails. See [audio behavior and restart defaults](USER_GUIDE.md#audio-source).

Source/audio changes stop active capture; Start Native Capture starts the new selection. Reconnect rebuilds the current role but does not restart host capture automatically. The [host signaling worker](ARCHITECTURE.md) and viewer signaling pump run even when Auto Refresh is disabled before joining.

Auto Refresh preserves source options while the picker has focus or its native popup is open (`:open`, when supported), including Accessibility opening without DOM focus. The open menu keeps the same source IDs and ordering. The latest catalog is applied after interaction ends; unchanged catalogs retain their option nodes. Selection uses the displayed source/audio values immediately. An older in-flight refresh cannot overwrite a user action, and source/audio controls are disabled until that action finishes. A source that disappears before selection is reported as unavailable, with guidance to refresh and choose again. See [BUG-011 closure](BUGS.md#bug-011-source-menu-selection-mismatch-during-live-gui-automation).

## Backend Responsibilities

- Tauri commands wrap `SessionManager`; snapshots are serialized as UI diagnostics.
- Production command dispatch runs in Tauri's blocking task pool so session-lock waits, native discovery and capture-worker shutdown do not block the native window event loop or async executor. Session access remains serialized by its mutex; callers still await actual command results, including argument/unknown-command errors. This does not make slow session operations immediate or resolve native replacement capture failures.
- `app-core` owns session/capture lifecycle and the background encode/publish worker.
- `transport-webrtc` owns the Rust host and CLI diagnostic peers.
- `viewer-player.mjs` owns the desktop viewer peer and decoding; Rust only bridges signaling/diagnostics.
- `capture-macos` supplies native media. `capture-linux` supplies metadata and a scaffold only.

## Not Yet Completed

- Invite-code/link generation and authenticated room access; current pairing uses a manually entered room string.
- Confirm reliable initial audio and complete manual checks for separate audio and video presets.
- Actual macOS permission/source/audio and packaged playback QA.
- Linux portal source-selection/capture flow and Linux WebView playback QA.
- Signed and notarized macOS release validation and Debian installer acceptance.

The existing macOS `.app`/`.dmg` configuration, icons, and build helper do not establish release readiness. See [TODO](../todo.md) and [manual QA](QA_CHECKLIST.md).

## Real Tauri GUI Regression Runner

Build the opt-in QA executable and local fixtures from the repository root:

```bash
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa
cargo build -p signaling-server
cargo build -p app-core --example playback_probe
node scripts/test-tauri-gui.mjs
```

The runner starts actual Tauri windows, executes the production DOM event handlers and Rust IPC, restarts the application to check preferences, and attempts real native-codec/WebRTC decoding in the desktop viewer. It does not replace IPC, sessions, or media with mocks. A diagnostic constructor observer only records the actual browser peers. Window-width tests resize the native window to 1120, 800, and 600 logical pixels.

Run `node scripts/test-tauri-gui.mjs --scenario source-picker` for the focused source regression (also included in the default run). It checks focused Auto Refresh, delays delivery of real catalog IPC responses to reproduce the selection race, checks audio opt-out, and submits a deliberately stale option to the real backend. Response data is unchanged. These DOM checks do not certify native menu gestures; the BUG-011 closure summarizes the separate native-gesture checks.

The same scenario holds the real session mutex on a QA worker for two seconds, submits a production snapshot command, and verifies that native window-state commands respond before the mutex is released. The queued snapshot must still return the stopped session, and unknown commands/missing arguments must reject. See [BUG-017 closure](BUGS.md#bug-017-session-commands-block-the-native-window-event-loop). This controlled contention check is independent of actual ScreenCaptureKit source-replacement acceptance.

For the focused preference lifecycle, run `node scripts/test-tauri-gui.mjs --scenario preferences`. The runner compiles a silent Cocoa fixture from `scripts/native-capture-fixture.m` with Xcode Command Line Tools. Its window belongs to a separate process and survives both the saving client and the restoring client. The saving client selects Balanced and checks that an invalid preset is rejected. The restore phase checks the exact saved source ID, audio opt-out and Balanced profile, then the runner closes only its fixture and starts a third client to verify missing-source cleanup without idle rebinding. The default run and `--scenario controls` include these restore/removal phases. The former standalone `--scenario restore` is replaced by `--scenario preferences` so restoration cannot accidentally use an expired fixture. Native removal requires Screen Recording permission; fallback preference restoration is checked separately and native removal stays BLOCKED when only example sources are available. `preference-source.json`, `saved-session.conf`, and per-phase reports preserve the source identity, settings and outcomes. See [BUG-018 closure](BUGS.md#bug-018-gui-restart-test-selects-its-own-disappearing-window).

Run `node scripts/test-tauri-gui.mjs --scenario window-visibility` to check that native QA controls restore a deliberately hidden window without changing the session. The same regression runs in the controls suite. Native lifecycle phases show/focus their own test window and confirm native/document visibility before interacting; see [BUG-022 closure](BUGS.md#bug-022-native-lifecycle-qa-cannot-restore-hidden-windows).

The `gui-qa` feature enables the optional `log` facade for negotiation diagnostics and is absent from default builds. The facade already exists in the desktop lockfile; this adds no new resolved package. Its driver activates only with the runner's environment variables and requires a separate `VIDEO_P2P_MVP_CONFIG_DIR`. QA commands require that test state. The plugin focuses its own window before automation, and the driver waits for actual native focus/visibility. Keep that window active during control checks: directly launching an inactive `.app` left timer-dependent steps pending under BUG-009. A foreground guard failure remains failed evidence rather than a product PASS. JSON evidence, process logs, and isolated test preferences are saved in a temporary directory printed by the runner. `--output PATH` selects that directory; use a new directory for a fresh run. Existing user preferences are preserved. All child processes are stopped on completion/failure; partial evidence survives timeouts. Exit status is nonzero if any scenario fails or remains blocked.

Run `node scripts/test-tauri-gui.mjs --scenario viewer` for synthetic playback and diagnostics. The viewer scenarios retain up to 32 real sender-clock reply observations in `clockExchanges`, including receiver elapsed time, sender processing time, acceptance and calibration state. They check RTT and estimated uncertainty with Auto Refresh disabled, calibration during pause and cleared diagnostics after Stop. See [BUG-033](BUGS.md#bug-033-tauri-sender-clock-calibration-timeout) for the intermittent timeout.

Run `node scripts/test-tauri-gui.mjs --scenario viewer-visibility` for controlled hidden/visible playback regression. It hides only the QA window before negotiation and again after playback begins, then verifies restoration on the same peer/generation. Synthetic viewer checks establish current native/document visibility before observing element frames and pixels, record both element and WebRTC decoded-frame counters, and sample decoded PCM through a zero-gain analyzer. Failed prerequisites retain their individual values; they do not imply absent media or a permission defect. This directly launched debug test does not validate an installed application's permission context. See [BUG-019 closure](BUGS.md#bug-019-gui-viewer-frame-predicate-times-out-in-a-hidden-window).

To run the same checks against a QA-instrumented release bundle:

```bash
cd apps/desktop/src-tauri
cargo tauri build --features gui-qa --bundles app
cd ../../..
node scripts/test-tauri-gui.mjs --binary apps/desktop/src-tauri/target/release/bundle/macos/VideoP2P.app/Contents/MacOS/desktop-app
```

Keep a default `.app`/`.dmg` separate from the instrumented QA build. DOM `.click()`/input events are programmatic actions: they do not certify Accessibility clicks, trusted user gestures, audible devices, or Screen Recording grant/relaunch. The playback fixture is synthetic, while decoding and the Tauri/Rust path are real. A failing Tauri playback check remains a failure even when standalone WKWebView/Chrome probes pass.

## Native Desktop Playback QA

Run the opt-in actual-source test on macOS with a desktop session and Screen Recording access:

```bash
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --features gui-qa
cargo build -p signaling-server
cargo build -p capture-macos --example capture_probe
python3 scripts/test-native-desktop-playback.py --output /tmp/video-p2p-native-desktop-results
```

Use a fresh output directory. The runner creates a signed, temporary Cocoa source application that animates a real window and plays a generated 440 Hz tone. It launches that source through LaunchServices, then two actual Tauri processes with isolated preferences. ScreenCaptureKit, the production host worker, H.264/Opus and the desktop WebView carry the media. No raw/encoded media crosses Tauri IPC.

The runner checks that the native viewer is visible and focused before reading element frames and presentation callbacks. When the browser supplies an RTP frame identity and negotiates Absolute Capture Time, the viewer report must contain a numeric [capture-to-display sample](VIEWER_PLAYBACK.md#receiver-timing-measurements) and the displayed value in milliseconds. Unsupported metadata requires `n/a`. The check records the clock uncertainty alongside the estimate.

To reproduce [BUG-035](BUGS.md#bug-035-native-viewer-timing-run-times-out-before-visible-playback) after the same builds, run the following command with a fresh output directory.

```bash
python3 scripts/test-native-desktop-playback.py --hidden-viewer --output artifacts/native-hidden
```

This hides the QA viewer before Join in each audio case. In `viewer.json`, check that `hiddenPlayback` records a connected peer, a hidden native window and document, and more than three decoded WebRTC frames. The element counter can remain zero while hidden. The runner restores the window and requires visible frames, moving fixture pixels, the timing check and Stop on the same peer and generation. Stop must clear the video delay. This tests the QA window handling on macOS. It does not change background playback in the application.

Separate audio-on/off sessions check decoded fixture pixels, advancing video, actual nonzero decoded PCM through a zero-gain Web Audio analyzer, muted startup, programmatic sound controls, and Stop/track/peer cleanup. With Auto Refresh off, the runner waits for native capture before launching the viewer. From that point until the host reports both connected transport and a live session, the host test reads only capture diagnostics via `poll_capture_stream`. Calling `session_snapshot` or clicking Refresh during this interval would process signaling and hide a stalled host. The host has 30 seconds to reach that point. With `--hidden-viewer` only, it then waits for the viewer to confirm visible moving pixels before measuring publication. The following 2.2 seconds must add more than five video frames and, with audio enabled, more than 20 audio packets. In `host.json`, compare `negotiationHost.snapshot` with the counts in `publication`. The hidden interval is outside this rate check and remains under [investigation](BUGS.md#bug-036-low-native-video-publication-during-hidden-viewer-startup). The viewer must independently show continued decoding with Auto Refresh off. Audio opt-out requires zero host encoded audio and zero viewer audio packets/samples while video continues. The QA-only private stop marker coordinates host shutdown after viewer completion. The runner saves JSON diagnostics and process logs, stops only its own processes and deletes temporary source binaries/WAV data.

For initial negotiation investigations, set `VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1` when running the native runner. QA process logs then include timestamped Rust ICE/DTLS messages; default builds do not install this logger. Viewer reports retain up to 100 browser state transitions with candidate/transport stats (or a stats error), and native host reports retain their latest negotiation snapshot and window visibility. The observer is installed only when `RTCPeerConnection` exists; non-media shell/window checks remain available in WebKitGTK builds without WebRTC, and initial-render evidence records `webRtcAvailable`. Media scenarios still require actual negotiation and decoding. Before stopping the host after viewer completion or failure, the runner allows up to 15 seconds for the host to save its own result. `negotiation-wait.json` records whether the host produced a result, exited, or exhausted that bound. A wait timeout is diagnostic evidence, never a passing media check. See [BUG-023](BUGS.md#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation) for the LaunchServices regression.

`--binary PATH` selects the host `gui-qa` executable and, by default, the viewer executable. `--viewer-binary PATH` selects a different viewer executable for controlled comparisons; both clients launch directly by default. `--probe PATH` selects the capture catalog probe. Missing/non-executable clients are rejected before fixtures start. `summary.json` records each resolved executable path, SHA-256 and enclosing bundle identifier/path (when present); `processes.json` in each case records the launched host/viewer PIDs and paths, including the host when startup fails. These identities do not establish Screen Recording permission; use each client report for its observed state. The default build has no QA driver. This checks actual captured media from a controlled source, not a microphone or unrelated user content. Physical speaker/headphone output, trusted user gestures, permission transitions and packaged distribution remain manual checks.

To exercise source replacement and disappearance in one established peer session:

```bash
python3 scripts/test-native-desktop-playback.py --source-lifecycle --output /tmp/video-p2p-source-lifecycle-results
```

This mode launches a red tone source and a blue silent source. It verifies that selecting another source stops publication until **Start Native Capture**, then checks replacement pixels and delivered silent audio while the original tone continues playing. Returning to the original source must restore pixels/nonzero PCM without recreating the viewer peer or generation. The runner then terminates its original source application, waits for catalog refresh to remove its window, and checks that rebinding does not automatically capture another source. The viewer must stop decoding new frames and the tone must drain away. The driver focuses its own host/viewer window before control actions and phase observations. Private checkpoints coordinate observations before each change; saved reports identify the source IDs and transitions. The test closes the owning fixture application, not just one window of a multi-window application.

The default uses the same standalone debug executable for both roles, exercising the [BUG-016 restart regression](BUGS.md#bug-016-native-capture-fails-when-starting-a-replacement-source). To run both roles directly from the [QA bundle built above](#real-tauri-gui-regression-runner), verify Screen Recording access for that executable and run the following command from the repository root.

```bash
python3 scripts/test-native-desktop-playback.py --source-lifecycle \
  --binary apps/desktop/src-tauri/target/release/bundle/macos/VideoP2P.app/Contents/MacOS/desktop-app \
  --output artifacts/native-bundle-lifecycle
```

Check the client identities in `summary.json` and the permission and playback results in `source-lifecycle/host.json` and `source-lifecycle/viewer.json`. The source applications always start through LaunchServices. See the [client launch comparison](#launchservices-client-comparison) to vary how Tauri starts.

For BUG-016 launch-context comparisons, keep the host binary fixed and select a viewer inside a retained QA bundle or an identical standalone copy at a different path:

```bash
python3 scripts/test-native-desktop-playback.py --source-lifecycle \
  --binary /path/to/standalone/desktop-app \
  --viewer-binary /path/to/other/desktop-app \
  --output /tmp/video-p2p-client-identity-results
python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py
```

Replace both example paths with executable paths and verify each permission context. The [BUG-016 closure](BUGS.md#bug-016-native-capture-fails-when-starting-a-replacement-source) narrows the reproduced failure to two standalone clients at the same executable path. The default keeps that setup as the regression for the catalog isolation fix. Distinct-path controls alone do not establish a repair or verify LaunchServices negotiation (BUG-023). Portable runner tests cover role selection, executable validation, identity evidence and failure cleanup; they do not run capture.

### Separate Application Audio

After the [native QA builds](#native-desktop-playback-qa), run this mode separately on macOS 13+ with Screen Recording access and a fresh output directory.

```bash
python3 scripts/test-native-desktop-playback.py --audio-routing --output artifacts/native-routing
```

The runner keeps both fixture apps alive across Reset and a host relaunch. Check `audio-routing/audio-restart.json` for rejection of a window as an audio application and Reset with audio off. The new host must restore the same video with Include Audio off. It then starts with the red window and its own tone. The host stops and restarts capture on the same connection at each change.

| Stage | Moving video | Expected audio at the viewer |
| --- | --- | --- |
| silent | Red tone window | Packets from the silent app, decoded RMS at most 0.0001 |
| off | Red tone window | No new audio packets and RMS at most 0.0001 |
| follow | Red tone window | Source audio and RMS above 0.001 |
| tone | Blue silent window | Separate tone app and RMS above 0.001 |

Both clients must report all four stages in order. The viewer checks the same peer and generation, waits for the previous audio to drain and requires 32 consecutive visible PCM samples with a running Web Audio clock. During Follow video source it hides the viewer once, records the interruption in `interruptedAudio`, restores visibility and starts the interval again. All visible samples count towards the signal limits. Review `audioRoutes` in `audio-routing/viewer.json` and the selected IDs and publication counts in `audio-routing/host.json`. Closing the tone app must stop publication, keep the blue video selection, clear audio and reject the stale application. Both clients must stop cleanly. The viewer uses zero gain. Follow the [manual checklist](QA_CHECKLIST.md#application-audio-routing) for permissions, devices and recording indicators.

On December 23, macOS 27.3.1 arm64, the direct debug clients passed 3 setup, 11 host and 12 viewer checks. The silent stage received 104 packets with zero RMS, opt-out received none, and both tone stages measured RMS above 0.035. Closure produced zero RMS and no new audio packets or decoded video frames. One controlled visibility interruption occurred during the follow stage. This establishes playback during the visible intervals only. See [earlier interrupted runs](BUGS.md#bug-040-hidden-viewer-interrupts-audio-route-sampling).

### Video Preset Changes

After the [native QA builds](#native-desktop-playback-qa), use two local clients with the same animated window and tone. Use fresh output directories for each run.

```bash
node scripts/test-tauri-gui.mjs --scenario preferences
python3 scripts/test-native-desktop-playback.py --video-presets --output artifacts/native-presets
```

The first command verifies Balanced across restart. The second runs Standard → Economy → Balanced → High → Standard with Stop Capture and Start Native Capture between profiles. The host checks that the picker locks and the same source and audio resume publication. The viewer checks the same peer and generation, moving pixels at the profile height and fresh decoded tone. Each three-second interval records inbound video payload bitrate and decoded fps from WebRTC counter deltas in `video-presets/viewer.json`. Allow two fps for short-interval decoder variation. Compare bitrate with the target in the report. The low-motion fixture can require much less than the target.

The December 23 repeat on macOS 27.3.1 arm64 passed all 21 checks. Direct debug clients used the moving fixture during a concurrent release build. Standard, Economy, Balanced, High and Standard decoded at 19.9, 13.3, 16.7, 20.8 and 22.3 fps with 156.3, 36.1, 73.8, 102.3 and 177.5 kbit/s of video payload. Decoded sizes were 1144×720 for Standard and High, 572×360 for Economy and 858×540 for Balanced. The High audio observation reported a hidden document. These are short samples under load. See [the color check](BUGS.md#bug-038-native-fixture-color-check-samples-outside-the-background) and [the initial tone failure](BUGS.md#bug-039-initial-native-audio-has-no-detectable-tone) for the earlier attempts.

### Playback and CPU Measurements

After the [native QA builds](#native-desktop-playback-qa), run the measurement mode on macOS with a fresh output directory. Keep the viewer visible and avoid concurrent builds during sampling.

```bash
python3 scripts/test-native-desktop-playback.py --measure-playback --output artifacts/native-measurements
```

The runner uses the same moving window, generated tone and direct Tauri clients as the ordinary check. It requires a signed [A/V playout skew](VIEWER_PLAYBACK.md#receiver-timing-measurements) in the audio-on table and `n/a` with audio off. It then records a baseline and ten roughly one-second snapshots with Auto Refresh off. The viewer must stay visible and connected, advance decoded frames and report video delay. With sound included, audio packets must advance and a finite skew must be present. With sound excluded, all skew observations must be absent and audio packets must remain at zero.

The viewer refocuses before the PCM check and measurement. The `nativeAudio` record separates fresh PCM level and audio context state from packet progress. Each audio-on measurement requires nonzero decoded tone and an advancing Web Audio clock. If playback is interrupted, the viewer saves partial samples and `measurementFailure` before the supervisor rejects a short interval.

Each `viewer.json` contains `playbackSamples` with elapsed time, dimensions, frame and audio packet counts, video delay, estimated clock uncertainty and signed skew. Each `cpu.json` contains cumulative process CPU seconds read with macOS `ps` around that interval. The runner divides the increase by monotonic elapsed seconds and multiplies by 100. One fully used core is 100%. The two client PIDs exclude LaunchServices supervisors, the source, signaling, WebKit helpers and OS services. The viewer figure therefore covers only part of the playback cost. Missing PIDs, malformed times, backwards counters or an interval under ten seconds fail the measurement.

Check `summary.json` for the process averages and the count, minimum, median and maximum of available observations. A missing series stays null. Success requires the media and cleanup checks as well. This is a local debug measurement with muted output. Verify independent timing across machines and physical devices separately.

On December 21, 2026, the initial measurement on an Apple M2 with macOS 27.2.1 used two debug clients on one machine, local signaling, no ICE servers, a moving 1144×720 window, a 30 fps cap and a 2 Mbit/s H.264 target. The audio-on run used stereo 48 kHz Opus at 64 kbit/s. The table summarizes 11 snapshots per case before the summary aggregation was added. The [interrupted repeat](BUGS.md#bug-037-native-playback-measurement-ends-early) remains open. These observations do not establish a performance target or a release pass.

| Audio | CPU interval | Decoded frame increase | Median video delay | Median skew (range) | Host CPU | Viewer CPU |
| --- | --- | --- | --- | --- | --- | --- |
| On | 10.51 s | 303 | 27.8 ms | −3 ms (−10 to +21 ms) | 13.0% | 3.5% |
| Off | 10.51 s | 302 | 22.6 ms | unavailable | 10.3% | 3.7% |

Two December 22 repeats on macOS 27.2.1 arm64 used the same local setup with Standard and the additional PCM checks. All four sessions passed media and Stop checks. Each series has 11 observations. Skew was absent throughout opt-out. The spread between audio-on runs warrants an independent reference before interpreting the estimates as physical delay.

| Run / audio | CPU interval | Decoded frame increase | Median video delay | Median skew (range) | Median clock uncertainty | Host CPU | Viewer CPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 / on | 10.54 s | 305 | 162.1 ms | +65 ms (−106 to +95 ms) | 2.21 ms | 10.0% | 2.9% |
| 1 / off | 10.63 s | 305 | 28.0 ms | n/a | 2.71 ms | 10.4% | 4.0% |
| 2 / on | 10.63 s | 308 | 28.0 ms | −31 ms (−57 to −27 ms) | 2.04 ms | 13.1% | 3.8% |
| 2 / off | 10.58 s | 306 | 28.3 ms | n/a | 3.03 ms | 10.3% | 3.6% |

### LaunchServices Client Comparison

For [BUG-023](BUGS.md#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation), build a separate ad-hoc signed QA bundle with the affected identifier. Use a macOS desktop session, Xcode Command Line Tools, Tauri CLI and a terminal with Screen Recording access for the catalog probe. The host needs its own grant in the tested launch context. Keep the same signed bundle between attempts. Start from the repository root.

```bash
cargo build -p signaling-server
cargo build -p capture-macos --example capture_probe
cd apps/desktop/src-tauri
cargo tauri build --features gui-qa --bundles app --config '{"identifier":"dev.videop2p.qa.source-lifecycle"}'
codesign --force --sign - --identifier dev.videop2p.qa.source-lifecycle target/release/bundle/macos/VideoP2P.app
codesign --verify --strict --verbose target/release/bundle/macos/VideoP2P.app
cd ../../..
```

Run each comparison separately with a fresh output directory. The first command exercises the affected launch method. The second isolates the viewer's launch method. The third is the direct control.

```bash
binary=apps/desktop/src-tauri/target/release/bundle/macos/VideoP2P.app/Contents/MacOS/desktop-app
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$binary" --launch-services --output artifacts/launch-both
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$binary" --launch-services viewer --output artifacts/launch-viewer
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$binary" --output artifacts/launch-direct
```

For a first-launch regression, keep the granted host build fixed and supply an instrumented viewer bundle that has never joined a room. Build the viewer with a distinct QA identifier and product name using the steps above. Keep the two signed bundles outside the build directory. Replace the paths below with the saved executables.

```bash
host="/path/to/VideoP2P Host QA.app/Contents/MacOS/desktop-app"
viewer="/path/to/VideoP2P Network QA.app/Contents/MacOS/desktop-app"
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$host" --viewer-binary "$viewer" --launch-services --output artifacts/first-join
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$host" --viewer-binary "$viewer" --launch-services --source-lifecycle --output artifacts/next-join
```

Inspect `negotiationEvents` for repeated gathering before the first answer, then connected ICE and peer states. Confirm a single answer on the host, moving pixels within the original 20-second check, nonzero decoded audio when enabled, silent opt-out and cleanup. A delayed or denied Local Network decision can exhaust the native test deadline. Keep that attempt separate from subsequent launches. See the [bounded recovery checks](VIEWER_PLAYBACK.md#verification).

To compare an existing QA build, preserve it and use its actual executable for both roles. For the retained BUG-023 build the commands are:

```bash
binary="$HOME/Applications/VideoP2P Source Lifecycle QA.app/Contents/MacOS/desktop-app"
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$binary" --launch-services --output artifacts/retained-playback
env VIDEO_P2P_GUI_QA_NEGOTIATION_LOG=1 python3 -B scripts/test-native-desktop-playback.py --binary "$binary" --launch-services --source-lifecycle --output artifacts/retained-lifecycle
```

On macOS 27.2.1 the permission control is under **System Settings → Privacy & Security → Screen & System Audio Recording**. Enable screen and audio access for the intended application. A renamed bundle may still display its original application name. Compare the executable hashes in `summary.json` and check each client's permission in its own report, even when both builds use the same bundle identifier. Older builds can report connected publication under the host check's `details.after.transport_state` while omitting the newer negotiation snapshot and logs.

The runner validates each LaunchServices executable against its bundle's `CFBundleExecutable`. A temporary [Cocoa helper](../scripts/launch-qa-client.m) asks NSWorkspace for a new instance and observes that specific application until exit. Startup allows 15 seconds for the PID. During cancellation the helper requests termination, then forces termination after two seconds if needed. The runner waits up to eight seconds for cleanup. `processes.json` distinguishes the application PID from the helper PID. LaunchServices exposes the helper's exit status in the runner as `host_supervisor_exit` or `viewer_supervisor_exit`. Both client reports must independently show complete, successful checks.

Check foreground visibility and permission in the initial render details. A host with permission `required` and no fixture stops before negotiation. Compare the host snapshot, viewer transitions and `negotiation-wait.json` for each session that starts. Direct clients log negotiation to their process logs. LaunchServices clients use separate `*.negotiation.log` files, which may be empty when no Rust peer starts. The logger omits the ICE startup message containing the peer password. Keep reports private because they contain local transport and source metadata. Follow the [manual grant and launch checks](QA_CHECKLIST.md#macos-launch-and-permissions) separately.
