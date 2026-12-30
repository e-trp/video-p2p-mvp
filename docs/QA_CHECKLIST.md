# QA Checklist

Use this checklist to choose and run a test. [TODO](../todo.md#baseline-qa-prerequisites) tracks unfinished acceptance. The [bug register](BUGS.md#current-issues) holds failures, reproduction steps and closure criteria.

## Choosing a Check

Follow the linked build and environment instructions before running a scenario from the repository root.

| Question | Procedure | Required observation |
| --- | --- | --- |
| Can the browser play and recover synthetic media? | [WKWebView and Chrome probes](VIEWER_PLAYBACK.md#verification), normal, `--keyframe-recovery` and `--stalled-gathering` | Decoded pixels, nonzero PCM, recovery after initial keyframe loss in recovery mode, successful cleanup |
| Do Tauri controls keep their state? | [GUI runner](GUI_TAURI.md#real-tauri-gui-regression-runner), `--scenario controls`, `source-picker`, `preferences` and `window-visibility` | Correct source ID, saved preferences, errors visible, hidden window restored without replacing the session |
| Does real macOS capture reach the viewer? | [Native desktop runner](GUI_TAURI.md#native-desktop-playback-qa), default, `--hidden-viewer` and `--source-lifecycle` | Moving pixels after restoring a hidden viewer on the same connection, PCM with audio enabled, no audio packets on opt-out, source switch and return on the same viewer, clean Stop |
| Is the selected application's audio isolated? | [Concurrent audio fixtures](MACOS_CAPTURE.md#verification) and [separate audio](GUI_TAURI.md#separate-application-audio) | Silent buffers while another app plays a tone, independent video and audio, opt-out, restart and cleanup |
| Are the timing diagnostics available? | [Browser probes](VIEWER_PLAYBACK.md#verification) with `--clock-sync` and [GUI runner](GUI_TAURI.md#real-tauri-gui-regression-runner) with `--scenario viewer` | Audio and video RTCP round trips, finite frame estimates, signed playout skew, fresh calibration through pause and cleared diagnostics on Stop. End-to-end accuracy remains open |
| Does the Debian package play a second session? | [Package checks](DISTRIBUTION.md#local-packaging-and-verification) and [manual reconnect](#debian-viewer-reconnect) | Moving video and selected audio before and after reconnect. The [Debian shell test](DEBIAN_CI.md) only covers startup and controls |

## Recording Results

For automation, identify the tested commit, platform, tracked command and arguments, expected outcome and observed result. Include the build steps or link to the guide. Record missing prerequisites and failed attempts. A successful retry alone cannot close a bug.

For manual checks, record the application build, OS and WebView version, source, monitors, audio devices, network and ICE settings, steps and visible or audible outcome. Include the relevant error or measurement directly. Remove credentials and unrelated user content.

Use the commit message for routine results and the bug register for defects. If a one-off tool exposed a symptom, describe the conditions and uncertainty. To count it as a regression check, commit the test or document repeatable manual steps and verify them. Local log paths and pass counts alone cannot establish acceptance.

## Full-Project QA and Version Gate

Follow the [version/tag policy](../AGENTS.md#commits-versions-and-git-tags) and [ordered milestones](../todo.md#ordered-feature-milestones). Ordinary tasks receive separate commits. Run a full-project checkpoint at each completed functional block, before every annotated version tag, and no later than five newly completed feature IDs. Documentation, refactoring, and fixes do not advance the feature counter; a fix-only version still requires this gate.

1. Identify the candidate commit/build, version, milestone, feature IDs, and supported scope. Synchronize package/bundle versions before final validation.
2. Run every automated check and available native/browser probe, then review every manual section below. Exercise all implemented paths and regression scenarios on supported systems, including packaged apps where supported.
3. Record each scenario as `PASS`, `FAIL`, `BLOCKED`, `NOT RUN`, or `N/A`, with evidence or a reason. Future capabilities outside the declared release scope may be `N/A`; missing hardware, OS, permissions, or network access for a required scenario is `BLOCKED`.
4. Fix failures and rerun affected checks. Required `FAIL`, `BLOCKED`, or `NOT RUN` results and unresolved bugs affecting required release scenarios keep the release gate open and prevent a version tag. A deferred replacement must meet the bug's regression/closure criteria. Passing synthetic probes does not close actual capture/device/network QA.
5. Add an English checkpoint section to this checklist for the candidate version and tested commit. Use the fields and scenario table below. Update TODO's checkpoint with the record, covered IDs, and gate result; reset the feature counter only after a passing full run.
6. Commit the version metadata, release notes, and QA record. The record must identify the tested tree; any later code/config/version changes require revalidation. Create the annotated `vMAJOR.MINOR.PATCH` tag on the resulting release commit after the gate passes. Save evidence/bundles, stop test processes, and clean both workspaces.

QA record fields: version/milestone, tested commit and any uncommitted version diff, build/bundle identifier, completed feature IDs, related bug IDs and closure evidence, OS/WebView/browser versions, source/monitor/audio setup, network/ICE servers, exact commands and results, regression notes, known limitations, and release-gate decision. Record-only changes after testing must be distinguishable from changes to the tested code/configuration.

| Checklist section/scenario | Environment/build | Result | Evidence or reason |
| --- | --- | --- | --- |
| Each automated command | Exact command and platform | PASS / FAIL / BLOCKED / NOT RUN | Output summary or failure |
| Each manual scenario below | OS, source/audio/network setup | PASS / FAIL / BLOCKED / NOT RUN / N/A | Steps, observations, and logs or scope reason |

There are currently no passing full-project release QA records. The `0.1.0` baseline remains untagged and required manual checks remain open.

## Automated Checks

Run from the repository root with local sockets and macOS codec services available where required:

```bash
cargo fmt --all -- --check
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --all --all-features
cargo test -p app-core --example playback_probe --all-features
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features
node --test apps/desktop/tests/viewer-player.test.mjs
node --test scripts/probe-cleanup.test.mjs
python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py
python3 -B -m unittest discover -s scripts -p test_distribution.py
python3 -B -m unittest discover -s scripts -p test_linux_runtime.py
```

Both Rust lockfiles are tracked; Debian and distribution builds must use them without regeneration. See [the dependency-resolution regression](BUGS.md#bug-031-debian-ci-resolves-incompatible-tauri-macros).

The Ubuntu/macOS CI matrix runs root Rust/Node checks, plus `sh scripts/test-macos-capture.sh` on macOS. The separate [Debian container job](DEBIAN_CI.md) checks both workspaces, links the Tauri application and runs a real WebKitGTK startup/IPC/window-restoration smoke in Xvfb. It does not package Tauri or run native media/browser playback probes. Native extraction and codec tests use synthetic sample buffers/frames, not actual screen recording.

On macOS, also run the [native extraction and four browser commands](../AGENTS.md#mandatory-checks-for-every-completed-change). The [viewer guide](VIEWER_PLAYBACK.md#verification) lists playback prerequisites and optional diagnostics. Check [Tauri DOM and IPC](GUI_TAURI.md#real-tauri-gui-regression-runner) separately.

[AGENTS.md](../AGENTS.md) requires formatting/lint/tests for each completed change, all available macOS native/browser probes, documentation updates, and cleanup after the checks. Save results and any needed release bundles, stop test processes, then clean both workspaces:

```bash
cargo clean
cargo clean --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Clean removes built binaries, so run it after playback probes. Rebuild before another test/probe run; never clean while Cargo or test processes are active.

## Backend Negotiation Smoke Test

Start signaling, then the host/viewer commands in separate terminals:

```bash
cargo run -p signaling-server -- 127.0.0.1:7000
cargo run -p p2p-cli -- webrtc-host --room qa-demo --signal 127.0.0.1:7000 --push-debug-capture
cargo run -p p2p-cli -- webrtc-viewer --room qa-demo --signal 127.0.0.1:7000
```

Verify offer/answer/ICE reaches a connected peer and the optional host burst increments publication counters. Both CLI peer commands exit after connection. A debug burst is non-playable and does not increment encoded counters. Use desktop instances for continuous real playback.

## Desktop Session And Source Controls — Manual

- [ ] Start Tauri from `apps/desktop/src-tauri`; verify **Tauri runtime connected**.
- [ ] Prepare a host and desktop viewer in the same room; verify offer/answer/ICE and connected state.
- [ ] Verify **Start Host Prototype** starts capture, while **Prepare Host** requires **Start Native Capture** separately.
- [ ] Confirm native catalog origin or explanatory fallback notes; select a source and audio setting.
- [ ] Change source/audio while capturing; confirm the old runtime stops and the new selection starts only after **Start Native Capture**.
- [ ] Close the selected window; refresh catalog and verify selection rebinding/old capture cleanup.
- [ ] Keep unsaved room/signaling/ICE edits during polling; confirm they are preserved and successful save/start applies them.
- [ ] Stop, then refresh repeatedly; the session stays stopped. Reset returns idle and restores saved preferences.

## macOS Actual Capture And Publication — Manual

See the [capture guide](MACOS_CAPTURE.md) for source types and the CLI probe.

### macOS Launch and Permissions

1. Record the executable path, bundle identifier, signature, launch method and Screen Recording state for each client. Use a test application and a source you can safely share. A copied or rebuilt executable may require its own grant.
2. With access missing, check the catalog and try **Prepare Host** followed by **Start Native Capture**. Stop and try **Start Host Prototype**. Both paths should report the permission problem and leave capture inactive. Record explicit denial separately from an unrequested permission. The [controls scenario](GUI_TAURI.md#real-tauri-gui-regression-runner) requires a fallback catalog for its blocked-capture check.
3. After the user grants access, relaunch if required, refresh the catalog and select the intended native source. Expect the host to report granted access and running capture. Repeat denial, grant and retry for the [CLI probe](MACOS_CAPTURE.md#verification) under its own permission context.
4. For [BUG-023](BUGS.md#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation), launch both clients through LaunchServices. After building the [QA bundle](GUI_TAURI.md#real-tauri-gui-regression-runner), run `open -n apps/desktop/src-tauri/target/release/bundle/macos/VideoP2P.app` twice from the repository root. Check that two separate processes start. Run the window check below on the first attempt after grant. Record both peers' states before closing either one. Compare with direct executable launches of the same build. Keep each attempt separate. For a controlled fixture and retained diagnostics, run the [three client launch modes](GUI_TAURI.md#launchservices-client-comparison). Only `--launch-services` with both clients exercises the original launch context. Record a missing host grant as BLOCKED before negotiation. Record any Local Network prompt and its timing separately. Verify that a stalled first gather recovers without a second Join, and that Stop during a wait leaves no replacement peer.

### macOS Window Playback

1. Follow the [desktop session steps](USER_GUIDE.md#start-a-real-desktop-session) with a dedicated TextEdit window. If two clients are already open, use them as host and viewer. Verify the selected window ID. Before joining, disable host Auto Refresh and leave the host in the background. Join from the viewer without clicking Refresh on the host.
2. Type a unique line and confirm it appears in the viewer. Change the line and confirm the viewer displays the new content.
3. Click **Stop Capture**, change the text again and check that the viewer receives no update. Click **Start Native Capture** and confirm the latest text appears without rejoining.
4. Click **Stop** on the viewer and refresh twice. The player should stay closed. Stop the host and verify capture ends. A muted viewer leaves audible output untested.

### Further Capture Checks

- [ ] Select real window, application-per-display, and display sources on single/multiple monitors.
- [ ] Change source content; confirm capture is running and raw video summaries arrive.
- [ ] Play audio with Include Audio on (macOS 13+); confirm buffers and selected-source audio behavior.
- [ ] On a fresh host without a connected peer, confirm encoded publication counts remain zero. With a connected viewer, encoded/received/decoded counters increase.
- [ ] With host Auto Refresh disabled before joining, verify initial playback and continued media after reconnecting both peers and restarting host capture. Raw diagnostic counts depend on refresh cadence.
- [ ] Stop capture; encoded counters stop. Restart and verify new media/keyframe delivery.
- [ ] Disable audio and restart; encoded audio counters stop increasing while video continues. Check the viewer's actual audio behavior separately.
- [ ] Stop/reset/replace/close the host during startup and running capture; macOS recording indicators disappear and old publication stops.

`Native Video`/`Native Audio` are summaries. Raw diagnostic counts, encoded access units, received RTP packets, and decoded frames are different measurements.

## Desktop Viewer Playback And Recovery — Manual

- [ ] Join an actual macOS host from a second desktop instance on the same Mac for M1 and verify moving video and selected-source audio, not only counters.
- [ ] Verify muted startup, Enable Sound/Mute Sound, audible output devices, play/pause/fullscreen, and gesture recovery from autoplay block.
- [ ] Disable viewer Auto Refresh before joining; signaling and playback still proceed.
- [ ] Interrupt/restore connectivity briefly; transient messages clear without discarding playback/autoplay guidance.
- [ ] Stop viewer and repeatedly refresh; peer/tracks close, video clears, sound stops, and stale callbacks do not restore playback.
- [ ] Reconnect/reset/switch role during negotiation and buffered ICE; old generations cannot overwrite new state.
- [ ] Force terminal peer failure; show error and keep player closed until reconnect.
- [ ] Reconnect host; explicitly restart capture. Rebuild both peers if an established remote peer still has old SDP/DTLS state.
- [ ] Exercise loss/decoder refresh with changing source content; Keyframe Requests increase, a published keyframe clears pending work, and picture recovers. Feedback cooldown is 500 ms; initial/restart/resize frames may be immediate.
- [ ] Exercise sustained congestion/loss separately. Current keyframe recovery is not bitrate adaptation or proven weak-network handling.

Do not inject debug bursts during real playback checks. Use [demo checks](DEMO_MANUAL_TEST.md) only for the simulated workflow.

## Debug Burst — Manual

With a connected diagnostic host/peer, publish a debug burst with Include Audio on, then off. Verify source/audio validation, video publication, and no new audio publication after opt-out. Verify encoded counters do not count these payloads. This does not test decoding.

## Recovery And Preferences — Manual

- [ ] Stop a prepared role; recovery says stopped and reconnect is available/recommended.
- [ ] Reconnect with active or edited room/signaling/ICE settings; verify the role is rebuilt.
- [ ] Stop signaling and refresh; show signaling unavailability and appropriate guidance.
- [ ] Save non-default room/signaling/ICE/source/audio/Video Quality/Auto Refresh settings; restart and verify restoration from `session.conf`.
- [ ] Verify Reset reloads preferences rather than deleting them. Test fresh defaults using an isolated config directory.

### Application Audio Routing

If a focus or visibility requirement cannot be maintained, record the affected observation as BLOCKED and retain any partial measurements. A hidden document can invalidate a PCM reading. Record the observed window state separately from any confirmed media failure.

Run the [separate audio test](GUI_TAURI.md#separate-application-audio) first. Check the restart and both client reports. Repeat manually with two distinguishable signals, verify audible output and watch the recording indicators. Use two clients on one Mac and keep sensitive content out of the sources.

- [ ] With Follow video source, verify moving video and the owning application's signal. Select the second application for audio. Confirm capture stops. Restart on the same connection and verify the original video and only the second signal. Repeat with a silent second application and the first still playing.
- [ ] Disable Include Audio and restart. Verify moving video and no new encoded or received audio. Restore source audio and verify the original signal returns.
- [ ] Select separate audio again. Close its application, refresh and check that capture stops and audio clears. Reject a stale choice. Verify Reset and relaunch restore audio off. Check that the normal source-following choice still persists.
- [ ] Verify missing permission, unsupported sources, startup failure and Stop during startup. Check that both streams stop without late samples, lingering recording indicators or a switch to display audio.

### Video Quality — Manual

Use the [local profile sequence](GUI_TAURI.md#video-preset-changes) at final M1 QA for repeatable pixel, tone and rate observations.

- [ ] Start with fresh preferences and verify Standard. With a moving macOS source and connected viewer, confirm that **Video Quality** locks during startup and capture.
- [ ] Use **Stop Capture** between [profiles](USER_GUIDE.md#video-quality). Keep source, audio and peer unchanged. Restart capture and verify moving decoded video each time, including after switching back to Standard.
- [ ] Record source and decoded dimensions, frame rate and video bitrate over a stable interval for each profile. Compare with the capture bounds and H.264 targets, allowing for source aspect ratio, even-pixel padding and content-dependent bitrate. Confirm the selected profile survives a restart.

## Linux — Manual

### Debian Viewer Reconnect

1. Use the [Debian 13 amd64 package launcher](DISTRIBUTION.md#installing-a-debian-package). Confirm startup without the build directory or compatibility links. Record the package checksum, desktop session and window focus. Document any startup workaround separately and keep installation acceptance open. Prepare a macOS host with a changing window and a recognizable audio signal. Use a signaling address reachable from both machines.
2. Disable Auto Refresh. Join the same room from Debian. Check a moving feature in the source at several positions on the viewer. Verify muted startup, then click **Enable Sound** and check the selected signal. If listening is unavailable, measure the known tone at the viewer's isolated output and leave physical playback open. Refresh diagnostics and record received RTP and decoded frames. Click **Stop** and verify that the picture and sound clear.
3. Keep the same viewer process. Prepare a fresh host session in the same room and restart capture. In the foreground Debian window, scroll down to **Reconnect** until the video is completely above the viewport. Click **Reconnect** and leave the page alone. The player should return to view and show fresh motion while muted. Repeat the sound and Stop checks. Run this sequence twice after the initial Join.
4. As a control, repeat with both the video and **Reconnect** visible at startup. Check that later track arrivals do not scroll the page again. Record background runs separately. If playback stalls, record the player position, focus, host publication, refreshed counters and output before and after scrolling back. For [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer), launch with `GST_DEBUG=webkit*:4` and compare WebKit's viewport and suspend messages. A connected peer and advancing decode counters can coexist with a blank picture and silent output.

### Linux Hosting

- [ ] After implementation, validate GNOME Wayland and KDE Wayland portal permission, source selection, capture, audio and cleanup.
- [ ] After implementation, validate X11 capture fallback, source selection, H.264 encoding and remote playback. Current Linux source discovery supplies metadata only.

## Cross-Network And Performance — Manual

M1 uses two clients and loopback signaling on one Mac. Run the native measurement below locally. Tests involving another machine, Debian, STUN/TURN deployment or restrictive networks are outside the M1 gate. Keep their results separate for later milestones.

- [ ] Use a reachable signaling address on different machines; loopback is not a remote server address.
- [ ] Check a direct path with configured STUN and a relay path with deployed TURN/credentials.
- [ ] Confirm selected candidate-pair path hints and available stats; reject invalid ICE schemes before save/start.
- [ ] Test restrictive NAT, loss/outage/reconnect, and sustained congestion.
- [ ] Run [native playback and CPU measurements](GUI_TAURI.md#playback-and-cpu-measurements) with audio on and off. Record video delay, clock uncertainty, signed skew, process CPU, sample counts, build and load. Confirm audio opt-out leaves skew unavailable. Verify the estimate clears on pause and Stop. Record missing metadata separately.
- [ ] As an optional experiment, compare the estimate with an independent capture-to-render measurement across machines. Record A/V skew, CPU, packet loss, environment and load.

No managed STUN/TURN service or credentials flow is bundled. See [networking](NETWORKING.md).

## Packaged Release — Manual

```bash
./scripts/build-desktop-release.sh
```

- [ ] Verify generated icons and successful macOS `.app`/`.dmg` build.
- [ ] Install/launch the bundle and rerun permission, capture/playback, audio, preferences, and stop/close checks.
- [ ] Complete signing/notarization and validate the distribution/install path.
- [ ] Validate the configured Debian package on each declared Debian/Ubuntu version; record architecture, dependencies, installation, launch and removal separately from media acceptance. Inspect the built archive with `python3 -B scripts/distribution.py inspect-deb PACKAGE.deb`, verify APT installs media plugins with `--no-install-recommends` on a clean environment, and verify WebRTC API availability separately from package resolution. See [BUG-030 closure](BUGS.md#bug-030-debian-package-omits-media-plugin-dependencies).
- [ ] Run the [installer matrix](DISTRIBUTION.md), verify checksums, source commit, architecture and installed helper paths. Check the master build leaves Releases and Packages unchanged and an approved annotated tag creates only a draft after all tests pass.
- [ ] After authorized publication, verify the [versioned server package](DISTRIBUTION.md#github-packages) links to the repository. Pull that version and run `python3 -B scripts/test-signaling-image.py IMAGE` with Docker. Confirm the pre-release flag matches the tag and verify package access as an intended consumer.

Existing configuration/scripts are completed artifacts. Release build/install/playback/signing checks remain outstanding.
