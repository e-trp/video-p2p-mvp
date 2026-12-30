# Desktop Viewer Playback

The desktop viewer receives H.264 video and Opus audio directly in a WebView `RTCPeerConnection`. Its WebRTC stack handles RTP depacketization, jitter buffering, decoding, and playback through a single `<video>` element. Rust retains native host capture/encoding and TCP signaling; media never crosses Tauri IPC. The CLI viewer is a short negotiation/RTP diagnostic command that exits after connection, without playback.

Use the [browser probes](#verification) to check decoding and recovery with synthetic media. The [Tauri runner](GUI_TAURI.md#native-desktop-playback-qa) also exercises real macOS window capture. For visible changes in another application, follow the [manual window check](QA_CHECKLIST.md#macos-window-playback).

## Using The Player

1. Start `signaling-server`, then run two desktop instances with the same room/signaling address. Use a server address reachable by both; loopback only works on one machine.
2. On the macOS host, grant Screen Recording access, refresh/select a real source, and click Start Host Prototype, or Prepare Host followed by Start Native Capture. Audio requires macOS 13+ and Include Audio enabled.
3. On the viewer, click Join Viewer or Prepare Viewer. The Remote Window panel appears and starts video muted. If the video is entirely above or below the viewport, the player scrolls it into view before attaching the first stream. WebKitGTK can suspend muted playback that starts offscreen. Refresh and late tracks leave the scroll position alone.
4. Click Enable Sound to hear the received audio. Video controls support play/pause, volume, and fullscreen. If autoplay is blocked, click the play control.
5. Check moving video, audible output, decoded video/received audio sample counts, and player errors. Received samples alone do not prove speaker output. Stop/reset/switch role closes the peer, stops media tracks, and clears the video element.

The desktop host processes signaling in Rust and the viewer polls signaling in the WebView, each about every 100 ms. The viewer reports stats once a second. Both negotiation and playback work with Auto Refresh disabled. A transient disconnection remains visible; recovery clears that message and preserves any play/pause or autoplay guidance. A failed connection stops the player and rejects delayed signals/reports until reconnect creates a new generation. Reconnect does not restart host capture automatically. For an established connection lost after replacing a peer, rebuild both peers so host SDP/DTLS state is refreshed.

## Reading Viewer Diagnostics

The **Capture Runtime** table includes both host and viewer counters. In viewer mode, **Captured Video**, **Captured Audio**, **Encoded H.264**, and **Encoded Opus** remain zero because capture/encoding runs on the host. **Received Video RTP**, **Received Audio RTP**, and **Decoded Video** describe the receiving client.

**Refresh** or **Auto Refresh** updates the diagnostic tables. With Auto Refresh disabled, those tables retain their last snapshot while the player status continues receiving fresh frame counts. A zero in a stale table does not establish a stalled stream; refresh it and inspect moving pixels and the live player status. Some WebKitGTK versions omit `totalSamplesReceived`, so **Received Audio Samples** can remain zero even when decoded audio is present. Use actual audio/PCM evidence, not that optional counter alone. [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer) also reproduced with advancing decoded frames while rendering was suspended. Verify visible motion and audio output separately.

## Receiver Timing Measurements

**Video Buffer (interval avg)** and **Audio Buffer (interval avg)** show the mean jitter-buffer residence time of newly emitted frames/samples. **Video Decode (interval avg)** shows mean processing time of newly decoded frames. All three use milliseconds and the latest statistics interval (normally about one second); diagnostic tables still follow Refresh/Auto Refresh.

The browser reports cumulative durations in seconds. For each stable inbound stream, the player divides the duration increase by the corresponding emitted-sample or decoded-frame increase, then converts to milliseconds. Multiple supported streams are weighted by their new media counts. See the [WebRTC statistics definitions](https://www.w3.org/TR/webrtc-stats/#dom-rtcinboundrtpstreamstats-jitterbufferdelay).

The first sample, missing/invalid counters, stream identity or counter resets, and intervals without new media yield `n/a`. A measured zero remains `0.0ms`. Disconnection, Stop and a replacement viewer clear the timing baseline; negative or non-finite durations are rejected without changing the last valid report. Older clients can omit timing entirely.

**Video Receive to Display (observed avg, estimated)** uses frame presentation callbacks: `expectedDisplayTime - receiveTime`, in receiver-clock milliseconds. It averages valid callbacks since the last report, from last-packet arrival to expected display. Late callback dispatch does not inflate the result. The estimated display time may precede actual compositor submission; neither may precede receipt. Callbacks can skip frames or stop in hidden windows; this is an average of observed frames, not every decoded frame. Missing API/metadata, invalid chronology, pause, disconnection, stream replacement and intervals without observations yield `n/a`; Stop cancels the observer. See the [frame callback definitions](https://wicg.github.io/video-rvfc/).

The interval averages above describe receiver processing. Adding RTT to them cannot recover source-to-display delay.

**Video Capture to Display (sample, estimated)** shows one recent frame in milliseconds. About once a second the viewer asks the host for the [source time of the displayed RTP timestamp](MEDIA_PIPELINE.md#video-frame-correlation). It converts that timestamp to the receiver clock and subtracts it from the frame's expected display time. The measurement includes capture queuing, encoding, transport and browser processing. The diagnostic reply can arrive later without adding its transit time to the result. Compare the sample with **Clock Mapping Uncertainty (estimated)**. The receive-to-display row averages different frames, so subtracting the rows cannot isolate network delay.

The sample expires two seconds after the frame callback. Pause, stream replacement, lost calibration, Stop or a reply without a usable match clears it. Missing RTP metadata, an older peer or an unavailable capture clock yields `n/a`. The table still requires Refresh or Auto Refresh. This estimate ends at the browser's expected presentation instant. Actual panel response and clock accuracy between machines require separate validation.

**A/V Playout Skew (estimated, + audio ahead)** shows the difference in milliseconds between the two track positions. For example, `12.0ms` means audio leads video by 12 ms and `-8.0ms` means audio trails by 8 ms. The viewer subtracts video from audio using [WebRTC estimatedPlayoutTimestamp](https://www.w3.org/TR/webrtc-stats/#dom-rtcinboundrtpstreamstats-estimatedplayouttimestamp). Both tracks use the same host clock through RTCP sender reports. The calculation is independent of the video capture query and sender clock calibration.

A value requires two consecutive active reports for exactly one stable audio/video pair. The current stats must share a sampling time. Each stream must advance in stats time, playout position, packets received and jitter-buffer output. Missing fields, ambiguous streams, stalls, pause, stream replacement, disconnect and Stop yield `n/a`. Allow time for sender reports after joining or resuming. Refresh the table to see the latest sample. Muting the player can leave both tracks active. The estimate describes the browser's media timeline and cannot confirm physical speaker/display sync or the accuracy of the original source timestamps.

The sender now supports [receive-only RTCP clock exchange](MEDIA_PIPELINE.md#receive-only-rtcp-clock-exchange). The dedicated probe verifies repeated audio/video round trips and the appearance of frame capture estimates. The [clock probe](#verification) cannot establish the time origin or correlate an estimate with an actual source frame.

**Sender Clock RTT** and **Clock Mapping Uncertainty (estimated)** show fresh application [clock-calibration](MEDIA_PIPELINE.md#sender-clock-calibration) results in milliseconds. They become available after three compatible exchanges and expire after five seconds without a valid reply. They continue while video is paused, independently of diagnostic Auto Refresh, and clear on peer/channel loss or Stop. An older host can keep these rows at `n/a` without preventing playback. The uncertainty includes half RTT, timestamp precision and a short age allowance. A displayed RTT of `0.0ms` can mean the exchange completed within one clock tick. Neither row measures capture-to-display latency.

## Signaling And Lifecycle

`SessionManager::start_playback_viewer` creates a signaling adapter instead of a second Rust PeerConnection. Its offer/ICE queue is bounded at 128 messages. The desktop receives host offers and ICE through `viewer_poll_signals`, sends browser answers/local ICE through `viewer_send_signal`, and reports connection/playback metrics through `viewer_report_playback`.

Every command is validated against the active generation and terminal playback state. Delayed responses/callbacks from stopped, failed, or replaced sessions cannot resume signaling or overwrite the session's diagnostics. The player buffers remote ICE until the offer is applied and sends its answer before local ICE. Stop/reconnect cancels pending work and releases tracks and the peer, including when an ICE operation is awaiting completion. Diagnostic refresh preserves the stopped state. Codec/WebView/SDP failures are shown in the player, distinct from a user-gesture/autoplay block.

On the initial offer without configured ICE servers, the viewer waits for local gathering to finish or for a second candidate. WebKit can stay in `gathering` with a single unusable mDNS candidate on first launch. After three seconds without either readiness signal, the player closes that peer and its tracks, then applies the same offer and any early remote ICE to a fresh peer. The player displays Local Network guidance during recovery. Stop or a generation change cancels the wait.

Only the selected peer sends an answer followed by its queued candidates. The viewer permits at most ten replacements (30 seconds of gathering waits) before using ordinary trickle ICE. Configured STUN/TURN sessions and subsequent offers use trickle ICE immediately. This recovery runs before the first answer and does not restart an established connection.

Graceful signaling EOF is detected by the viewer pump. Complete final messages are delivered once before closure is reported, and the backend releases failed signaling and recommends reconnecting. Signaling loss alone retains the current peer/player generation; new signaling sends fail. Manual Reconnect replaces the generation and clears its playback counters.

Both peers use BUNDLE for shared media transport. The viewer requires `max-bundle`; host SDP advertises Constrained Baseline H.264 Level 3.1 (`42e01f`, packetization mode 1), 90 kHz video, and 48 kHz stereo Opus. VideoToolbox SPS tests verify the advertised profile constraints. Synthetic playback and initial-keyframe-loss recovery were verified in macOS WKWebView and Chromium, separately from the packaged Tauri app.

The WebView decoder sends RTCP keyframe feedback directly to the host. The host responds to video PLI/FIR through the capture worker, coalescing repeated requests and waiting at least 500 ms after the previous published keyframe. The host capture panel shows Keyframe Requests, Published Keyframes, and Keyframe Pending. Pending requests require another captured frame; keyframe recovery does not adjust bitrate or repair a sustained network outage.

## Verification

The [BUG-019 closure](BUGS.md#bug-019-gui-viewer-frame-predicate-times-out-in-a-hidden-window) distinguishes WebRTC decoded frames from the element frame counter used to verify visible playback. In the controlled hidden-window failure, decoding continues while the element counter remains zero. The synthetic Tauri viewer test restores current window visibility before checking element frames/pixels and separately verifies decoded PCM. This changes test preparation, not production background playback or capture permissions.

Unit/lifecycle checks:

```bash
node --test apps/desktop/tests/viewer-player.test.mjs
node --test scripts/probe-cleanup.test.mjs
cargo test -p app-core viewer
cargo test -p app-core --example playback_probe --all-features
```

Permission-free native playback test on macOS with Command Line Tools, Node 22+, a desktop session, local sockets, and system codec/WebKit services available:

```bash
cargo build -p signaling-server
cargo build -p app-core --example playback_probe
node scripts/test-viewer-playback.mjs
```

The probe starts a local signaling server, a synthetic VideoToolbox/Opus host, the real SessionManager viewer bridge, and a hidden WKWebView loading the actual player module. It checks decoded video dimensions/pixel color, nonzero decoded PCM through a Web Audio analyzer, backend counters, and stop followed by diagnostic refresh closing the peer and ending its media tracks. It also requires fresh sender-clock RTT/uncertainty through the Rust snapshot and compares mapped time to the same-machine wall/performance-clock reference, allowing the reported uncertainty plus 5 ms for local clock observation precision. This verifies local calibration. When the browser negotiates Absolute Capture Time and provides presentation metadata including `rtpTimestamp`, the probe also requires the sampled capture-to-display estimate in the Rust snapshot. The [native desktop runner](GUI_TAURI.md#native-desktop-playback-qa) exercises this path with ScreenCaptureKit. Audio output in this test has zero gain. No screen recording, camera/microphone capture, external signaling/STUN/TURN, or user preferences are used. The hidden probe allows autoplay; actual user-gesture behavior is separately covered by unit tests and needs manual desktop QA.

To exercise [BUG-023](BUGS.md#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation) deterministically, run both commands after the builds above.

```bash
node scripts/test-viewer-playback.mjs --stalled-gathering
node scripts/test-viewer-playback.mjs --chrome --stalled-gathering
```

The probe exposes only one candidate and a persistent gathering state on each of the first two browser peers. Both must close and release their tracks. The third, unmodified peer must negotiate, decode pixels and nonzero PCM, and pass the usual cleanup checks. Verify actual first-launch behavior separately with the [native runner](GUI_TAURI.md#launchservices-client-comparison).

The synthetic host allows up to 90 seconds for a viewer connection, then streams for up to 40 seconds from the first connected state. Browser/runner startup does not consume the streaming window; disconnect/reconnect does not reset it. A missing viewer produces an explicit startup error. Root CI also runs the portable probe-lifetime unit tests above.

To reproduce slow browser startup beyond the former 40-second host lifetime:

```bash
VIEWER_TEST_BROWSER_STARTUP_DELAY_MS=42000 node scripts/test-viewer-playback.mjs
```

The optional delay accepts integer milliseconds from 0 to 60000 and occurs after the host starts. Run this regression case while a separate Tauri workspace build is active when checking startup under compilation load. Probe failures print browser/mode, startup delay, host exit state, returned playback diagnostics, and bounded child stderr before cleanup. See [BUG-001](BUGS.md#bug-001-intermittent-wkwebview-playback-probe-failure).

Optional Chromium interoperability check with installed Chrome:

```bash
node scripts/test-viewer-playback.mjs --chrome
```

To require two sender reports and two RTCP RTT measurements per media kind, at least three finite frame capture estimates and a finite signed A/V playout skew in the Rust snapshot, run both commands.

```bash
node scripts/test-viewer-playback.mjs --clock-sync
node scripts/test-viewer-playback.mjs --chrome --clock-sync
```

This mode allows up to 12 seconds after initial playback for clock-exchange evidence. It requires the host's `rrtr` offer and actual round trips, and retains answer feedback lines, per-kind report/RTT counts, callback metadata and the count of capture estimates later than packet receipt. On a browser-side failure, `failure.json` retains up to 120 snapshots of the complete remote-outbound statistics during this wait, including observations with missing RTT fields (see [BUG-032](BUGS.md#bug-032-chrome-clock-probe-omits-rtcp-rtt-after-measurements)). Chrome can send RRTR without echoing it in its receive-only answer, so that echo is not an acceptance criterion. The probe verifies availability only; even a finite estimate with increasing counts may have the wrong time origin or represent RTP/send-time interpolation. The sampled production estimate uses an exact RTP match independently of the browser’s `captureTime` estimate. Missing support fails this explicit probe without changing normal playback's optional-metadata behavior.

Probe cleanup requests Chrome's `Browser.close`, allows three seconds for graceful exit, then stops any remaining private process groups with SIGTERM (three seconds) and SIGKILL (three seconds). Other probe children skip the initial grace period. A failed spawn owns no group. Temporary files are removed only after successful playback and all owned groups stop; transient removal errors receive at most five retries with 100–500 ms delays. Persistent errors fail the command with the scratch path and original cause, preserving remaining evidence. A passing playback message is followed by a separate cleanup confirmation; both must succeed. Portable regressions cover a controlled late profile write, helper shutdown and failure boundaries; see [BUG-020 closure](BUGS.md#bug-020-chrome-probe-profile-cleanup-fails-with-enotempty). These checks do not identify the writer in the historical Chrome failure.

If macOS returns `EPERM` while Node still has a pending child exit, cleanup allows up to 250 ms for Node to reap that child. It accepts cleanup only after a signal-0 check confirms the entire private group is absent (`ESRCH`). A live child, surviving helper, or denied existence check still fails with the original signal error and snapshot. The [cleanup tests](../scripts/probe-cleanup.test.mjs) cover both outcomes.

Failed probes retain their scratch directory and print the path to `failure.json`. The report includes the playback result/error, host snapshot, bounded child stderr, each child executable/PID/exit state, initial/final OS and display-power diagnostics, and remaining owned process-group members. Signal errors additionally retain the exact target, signal (including signal `0` existence checks), original error and an immediate process snapshot. Process inspection keeps only the runner and owned groups, without command arguments; unavailable diagnostics are recorded explicitly. Each OS query has a one-second timeout. A report-write failure prints the report to stderr and preserves the original failure. Simultaneous playback and cleanup errors are reported together. Media assertions remain unchanged. The separate Chrome audio/display failures under [BUG-025](BUGS.md#bug-025-macos-browser-gate-intermittently-fails-media-or-process-cleanup) remain unexplained.

To omit the initial SPS/PPS/IDR and require browser-originated RTCP feedback plus a successfully decoded refresh frame:

```bash
node scripts/test-viewer-playback.mjs --keyframe-recovery
node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery
```

To close only the viewer's signaling channel after playback is established:

```bash
node scripts/test-viewer-playback.mjs --signaling-disconnect
node scripts/test-viewer-playback.mjs --chrome --signaling-disconnect
```

This mode forwards the viewer's TCP signaling through a local proxy, then sends EOF while the host's signaling remains connected. It verifies `signaling_unavailable` and reconnect guidance, the same peer/generation, more than three additional decoded video frames and 48,000 received audio samples, fresh nonzero decoded PCM after at least 1.5 seconds, and normal Stop/cleanup. It exercises real synthetic-media decoding after signaling loss; actual window/audio and packaged-app interruption tests remain manual QA. See [BUG-004 closure](BUGS.md#bug-004-graceful-signaling-disconnect-is-reported-as-connected).

The [native desktop runner](GUI_TAURI.md#native-desktop-playback-qa) separately verifies actual ScreenCaptureKit fixture video/audio through two Tauri clients, with decoded pixel and PCM measurements, audio opt-out and Stop cleanup. The zero-gain analyzer does not certify physical output devices or trusted user gestures.

## Remaining Validation

Linux startup explicitly enables WebKitGTK WebRTC before viewer use; this setting also enables MediaStream. The native API requires WebKitGTK 2.38 or newer. The Debian GUI smoke reads back both settings and records JavaScript `RTCPeerConnection` availability separately. A successful settings check does not prove the engine was built with WebRTC, that H.264/Opus codecs are available, or that remote playback works. See [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer). If the player still reports unsupported, retain the installed WebKitGTK version/build and capability evidence before choosing an engine/package change; reconnecting alone cannot add a missing API.

Broader window/application audio behavior, packaged Tauri capture/playback, sound output devices, multiple monitors, macOS permission/relaunch behavior, and cross-network streaming require [manual QA](QA_CHECKLIST.md#desktop-viewer-playback-and-recovery--manual). Source-build Linux playback depends on the system WebView. Debian installers carry a private WebRTC-enabled engine. Check [initial playback and reconnect](QA_CHECKLIST.md#debian-viewer-reconnect) separately. The player attaches a populated stream on each new track instead of attaching an empty stream before negotiation; this avoids WebKitGTK retaining an empty media-track catalog. Duplicate track events do not reload playback. Native audio QA verifies fresh decoded PCM and advancing RTP because WebKitGTK may omit `totalSamplesReceived`. Unsupported WebViews show a player error. Browser playout timing is used initially; physical A/V sync, cross-machine timing accuracy, adaptive bitrate and sustained weak-network recovery remain open. Dropping the initial keyframe in a local probe does not validate these scenarios.

References: [WebKit WebRTC in WebViews](https://webkit.org/blog/7763/a-closer-look-into-webrtc/) and [the WebRTC specification](https://www.w3.org/TR/webrtc/).
