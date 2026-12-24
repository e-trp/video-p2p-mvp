# Media Pipeline

## H.264 Encoder

`media-codec` separates raw capture payloads from encoded media. On macOS, `H264Encoder` uses VideoToolbox to produce `EncodedVideoFrame` access units in H.264 Annex B format. No FFmpeg binary is required. Linux currently reports an explicit unsupported-video-encoder error.

The initial encoder uses VideoToolbox's `ConstrainedBaseline_AutoLevel` profile within a Level 3.1 SDP ceiling: up to 1280x720 at 1-30 fps. The default is 30 fps and 2 Mbit/s. Frame reordering is disabled, realtime mode is enabled, and the configured keyframe interval is two seconds. No frame is produced while the capture source supplies no frames. Odd dimensions are padded by copying their final row/column. Source size changes recreate the session and force a keyframe. The [desktop presets](USER_GUIDE.md#video-quality) in `app-core` supply capture bounds, expected frame rate and average H.264 bitrate. Each new connection reuses the worker's selected profile when recreating the encoder. Bitrate does not adapt to network feedback.

Input must be packed BGRA with exact byte counts and strictly increasing CoreMedia presentation timestamps. Encoded frames preserve PTS and expose sample duration, padded dimensions, and keyframe status. VideoToolbox AVCC output is converted to Annex B; SPS/PPS are prepended to each keyframe for RTP delivery and late recovery. Native callbacks retain no Rust pointers; encode completes callbacks before returning and encoder drop invalidates/releases the session.

The macOS host uses this encoder in the continuous capture worker. Native encoder tests check SPS for Baseline profile, constraint_set1, and a level at or below 3.1; SDP advertises `42e01f` for interoperability with WebKit and Chromium.

## Opus Encoder

`OpusEncoder` uses vendored libopus through the Rust `opus` binding, so no system libopus installation is needed. Building requires CMake and a C compiler. It accepts finite mono/stereo interleaved 48 kHz PCM and produces raw Opus packets without Ogg headers. Default stereo bitrate is 64 kbit/s; the initial supported range is 16–128 kbit/s.

Native capture buffers can have arbitrary frame counts. The encoder accumulates PCM until it has 960 frames per channel, then emits one 20 ms packet. Less than one packet remains buffered after each call. Input is clipped to [-1, 1]; mismatched channels/sample counts and non-finite samples are rejected. A PTS gap/overlap above one millisecond discards partial PCM and resets codec history instead of mixing audio across the discontinuity. `discontinuity_count` records these resets.

## Absolute Source Timestamps

Raw and encoded video/audio carry optional `capture_time_unix_micros`: the source presentation instant expressed in the sender system clock, in microseconds since the Unix epoch. H.264 preserves the input value. Opus assigns each packet the time of its first input sample, including split buffers and retained partial PCM. Gaps/reset clear retained metadata; an unknown mapping stays absent, and arithmetic overflow makes the derived value unavailable. Debug and unmapped sources use `None`.

The macOS bridge [maps the CoreMedia host clock](MACOS_CAPTURE.md#samples-and-lifecycle) before queueing the sample. Transport offers the experimental [Absolute Capture Time RTP extension](https://webrtc.github.io/webrtc-org/experiments/rtp-hdrext/abs-capture-time/) for H.264 and Opus. When the peer accepts it and a source timestamp is available, each RTP fragment carries the same eight-byte NTP UQ32.32 timestamp. Capture and RTCP use the same sender system clock, so the optional capture-clock offset is omitted. NTP seconds wrap at the 2036 era boundary. Missing metadata or a peer declining the extension preserves media publication without adding a capture-time header.

This carries source-time information; RTP media timestamps still advance from sample durations and RTCP sender-report generation is unchanged. Browser clock-offset accuracy, fallback/interpolation behavior, wall-clock steps, A/V playout correlation and actual-source end-to-end acceptance remain unverified. A `requestVideoFrameCallback` capture estimate alone does not prove that the browser used this extension. Do not label it measured capture-to-render latency yet. See [validation](#validation).

Compatibility: Rust callers constructing raw/encoded sample structs must supply the new optional field (`None` for an unmapped source). Source timestamp propagation alone requires no IPC change. See [video frame correlation](#video-frame-correlation) for the diagnostic field and dependency. Existing RTP receivers can decline the optional extension.

## Receive-Only RTCP Clock Exchange

H.264 and Opus advertise `rrtr` feedback. Each native sender answers Receiver Reference Time Reports with DLRR blocks over SRTCP, following [RFC 3611 sections 4.4–4.5](https://www.rfc-editor.org/rfc/rfc3611.html#section-4.4). This lets a receive-only browser measure RTCP round trips and start its sender/receiver clock estimate without sending media. ICE RTT alone does not establish that exchange.

The reply echoes the receiver SSRC and middle 32 NTP bits. Processing delay uses monotonic elapsed time from the application's RTCP read in unsigned 16.16 seconds; time spent queued below that boundary remains part of the receiver's RTT estimate. A sender retains one reference and sends at most one reply per second. Duplicate/unavailable references, unrelated RTCP, invalid elapsed time and unrepresentable delay produce no reply. Responses are best effort; a later new reference can retry a failed write. No capture data, UI polling, additional background timer or new dependency is involved. Existing media sender tasks drain RTCP and release with their peer runtime; state locks are released before network writes.

The [browser clock probe](VIEWER_PLAYBACK.md#verification) checks both media kinds, optional browser frame estimates, decoded pixels/PCM and Stop. Estimate availability is separate from accuracy: current WKWebView and Chrome observations cannot yet be used as verified capture-to-display latency.

## Sender Clock Calibration

The existing `bootstrap-control` data channel carries an optional application clock exchange independently of RTCP/browser capture estimates. The host samples its system clock, the same clock used for absolute capture timestamps. The viewer records request/response times using `performance.now()`. With receiver times `t0`, `t3` and sender times `t1`, `t2` in milliseconds, offset is `((t1 - t0) + (t2 - t3)) / 2`; RTT is `(t3 - t0) - (t2 - t1)`. Subtracting the offset maps sender Unix milliseconds into receiver performance milliseconds. These are the [four-timestamp equations](https://www.rfc-editor.org/rfc/rfc5905.html#section-8), not an NTP wire implementation or clock-discipline service.

Wire format uses network byte order: the 8-byte binary request is ASCII `VPC1` plus a 32-bit sequence; the 24-byte reply echoes it and adds 64-bit receive/send Unix microseconds. The host rejects text, wrong lengths/versions, zero/backwards/unrepresentable timestamps; only its own bootstrap channel installs the responder. It replies at most twice per second, skips buffered output, and bounds send waits to 200 ms. Callback ownership is weak and no state lock crosses an await. The frame query below shares the same rate limit.

The browser sends at most once per second through the existing viewer pump, keeps one pending identity and one clock sample, and skips congested channels. Send failures clear calibration while preserving the request interval and sequence. Replies must match the pending identity, use exactly representable timestamps and arrive within one second. Both elapsed and processing times must be nonnegative. WebKit can return the same millisecond tick before and after a short exchange even when the host measures several microseconds of processing. When processing exceeds elapsed time by less than 1 ms, the viewer reports zero RTT with the full resolution allowance. An excess of 1 ms or more invalidates calibration. Three consecutive compatible offset intervals establish an estimate. A detected clock discontinuity restarts convergence; five seconds without a valid sample expires it. Disconnect, channel error/close, Stop and viewer replacement clear calibration and reject old replies. Older hosts simply leave calibration unavailable while media plays.

Estimated uncertainty is half the application RTT plus 1 ms timestamp-resolution allowance and 1 ms per second of sample age. It describes possible path asymmetry under a stable-clock assumption, with an explicit conservative drift allowance; it is not a guaranteed bound on arbitrary clock steps or scheduler/browser behavior. Reliable-channel queuing/retries can widen RTT or cause rejection. Cross-machine drift/step acceptance remains open. Browser `captureTime` is not converted with this mapping: its source correlation and clock domain are not yet established. See [receiver diagnostics](VIEWER_PLAYBACK.md#receiver-timing-measurements).

## Video Frame Correlation

For the single outbound H.264 stream, a Rust RTP interceptor observes successful marker packets with a negotiated eight-byte Absolute Capture Time extension. It retains at most 90 pairs of RTP and NTP timestamps with their send instants. It forwards packets unchanged and stores no payloads. The `async-trait` dependency implements the existing interceptor API on both platforms. Both workspaces already used it transitively.

At the next clock exchange the viewer can request the most recent valid frame observed less than a second ago. The 12-byte `VPC2` request carries the sequence and the frame callback's unsigned 32-bit RTP timestamp. The 36-byte reply echoes all 12 bytes, adds the two clock timestamps and appends the source Unix time in microseconds. All fields use network byte order. Zero in the last field means no match. The host rejects ambiguous matches and entries older than three seconds. It resolves NTP rollover relative to the sender clock and rejects future or more than five-second-old capture times. Without frame metadata the viewer sends a clock-only `VPC1` request. After an unanswered frame request it uses `VPC1` for five seconds before trying frame queries again. This lets older hosts calibrate the clock and lets a transient timeout recover.

After three compatible exchanges, subtract the calibrated sender offset from source Unix milliseconds to obtain receiver time. The viewer reports `expectedDisplayTime - mappedCaptureTime` only if capture precedes or coincides with receipt and expected display. It ignores browser `captureTime` interpolation. The optional `video_capture_to_display_ms` field carries a single recent estimate through the existing diagnostics bridge. Rust callers using exhaustive `ViewerTiming` literals must provide the field. Older reports deserialize it as absent. See [viewer diagnostics](VIEWER_PLAYBACK.md#receiver-timing-measurements).

## Continuous Publication

`app-core` wraps the selected platform runtime in a capture/encode/publish worker. The worker starts capture asynchronously relative to the GUI, drains native events roughly every 5 ms, validates the selected source and audio opt-in, and encodes only while the peer is connected. Native queues retain the newest video frame and at most 32 audio buffers. GUI diagnostics retain only the latest raw frame/buffer; desktop refresh cadence controls neither negotiation nor media publication.

`transport-webrtc` registers H.264 Constrained Baseline Level 3.1 at 90 kHz with packetization mode 1 and Opus at 48 kHz/stereo. `TransportPublisher` accepts encoded access units/packets and writes them to the matching tracks with a 200 ms timeout. Raw native buffers are never used as codec output. The explicit debug burst remains a non-playable packetization test; it does not increment encoded counters.

Every observed connection epoch resets codec state and requests an initial video keyframe. Stop, source/audio changes, reset, session replacement, and manager drop stop and join the worker before closing/dropping its WebRTC runtime. Permission-blocked/failed capture exits the worker while preserving its diagnostic status. Codec/transport failures stop publication and report a capture error; reconnect/start can rebuild the pipeline.

Host snapshots expose `encoded_video_frame_count` and `encoded_audio_packet_count`. Rust diagnostic viewer track readers count RTP packets and discard payloads; the CLI command exits after negotiation. The desktop viewer uses WebView WebRTC for decoding/playback and reports received packets, decoded video frames, and received audio samples through a signaling/diagnostics bridge. Video fragmentation means RTP packet counts differ from encoded frame counts. Host senders drain RTCP for interceptors and keyframe recovery. Received RTP is evidence of media delivery, not decoded playback; received audio samples alone do not establish audible output.

Receiver snapshots now include optional jitter-buffer/video-decode interval durations and estimated receive-to-display timing in milliseconds; [measurement semantics](VIEWER_PLAYBACK.md#receiver-timing-measurements) distinguish these from end-to-end latency. Media remains inside the WebView; only numeric diagnostics cross IPC.

The viewer reports optional signed `av_playout_skew_ms` from two advancing inbound tracks. Rust callers constructing exhaustive `ViewerTiming` literals must provide the field. Older reports deserialize it as absent. Only this offset may be negative. See [viewer diagnostics](VIEWER_PLAYBACK.md#receiver-timing-measurements) and the [macOS measurement procedure](GUI_TAURI.md#playback-and-cpu-measurements).

Remaining work includes independent validation of physical A/V sync and cross-machine video latency, adaptive bitrate/pacing, weak-network validation, Linux video encoding, and Linux WebView playback QA. See [the viewer guide](VIEWER_PLAYBACK.md) for playback and interoperability tests and [TODO](../todo.md) for completion status. Preset limits and bounded queues are initial backpressure measures. ScreenCaptureKit permission and actual source/audio behavior still require manual desktop QA.

## Keyframe Recovery

The host video RTCP reader handles [PLI](https://www.rfc-editor.org/rfc/rfc4585.html#section-6.3.1) and [FIR](https://www.rfc-editor.org/rfc/rfc5104.html#section-4.3.1) for the attached video SSRC. FIR targets are checked in their FCI entries, and retransmissions of the same sender/sequence are ignored. Audio feedback and unrelated RTCP do not request video refresh. SDP advertises `nack pli` and `ccm fir`; existing NACK/report interceptors continue running.

Requests coalesce into one pending refresh. The capture worker forces an H.264 keyframe on the next eligible captured frame; native output includes SPS/PPS/IDR. Feedback-driven keyframes wait at least 500 ms after the last published keyframe. Initial, source-resize, and capture-restart keyframes remain immediate. Pending feedback is cleared only after successful keyframe publication, and requests arriving during publication remain pending. Disconnection/close clears pending work while retaining the session's cumulative counters. A static/stalled capture source cannot fulfill feedback until another frame arrives.

Host diagnostics expose `received_keyframe_request_count`, `published_keyframe_count`, and `keyframe_request_pending`. Published keyframes include initial/periodic/source-change frames, so their count need not match the number of feedback messages. The WebView decoder sends its own RTCP; no keyframe messages or media data are routed through Tauri IPC. Rust diagnostic viewers can explicitly request refresh with `TransportSession::request_remote_video_keyframe`.

## Validation

```bash
cargo test -p media-codec
cargo test -p transport-webrtc
cargo test -p app-core continuous_encoded_media
cargo clippy --all-targets --all-features -- -D warnings
```

To check [BUG-029](BUGS.md#bug-029-mdns-regression-fails-during-peer-teardown) with local UDP sockets, run `cargo test -p transport-webrtc --all-features --lib -- source_timestamps_cross_srtp browser_mdns_answer keyframe_feedback_crosses`. After their media or connectivity assertions, the three paired tests wait for both bootstrap channels to open, close the host channel and require both ends to report closed before closing either peer. Both peer closes must succeed and reach the closed state.

macOS tests encode synthetic frames through the real system codec and verify SPS/PPS/IDR output, compression, frame durations, source resize, and malformed input. They do not request screen-recording access. VideoToolbox requires access to macOS codec services; sandboxed test environments may need to allow those services. Linux tests verify explicit unsupported behavior until a video backend is provided.

Opus tests perform real encode/decode roundtrips and verify output frame counts, packet timestamps, capture gaps, and input validation on both platforms.

The macOS continuous-worker test uses synthetic capture, actual H.264/Opus encoders, local SDP/ICE negotiation, and real RTP reception on a viewer. It verifies publication without GUI polling, PLI-triggered recovery before the periodic keyframe interval, stop/join, pending feedback on capture restart, and audio opt-out. Local UDP sockets and macOS codec services must be allowed by the test environment. It opens no screen capture and contacts no signaling/STUN/TURN service. Transport tests send real SRTCP PLI/FIR and check video targeting, FIR duplicates, delta frames leaving feedback pending, and close cleanup. Clock-controlled unit tests check coalescing, the cooldown, and feedback arriving during publication.

References: [Apple VideoToolbox](https://developer.apple.com/documentation/videotoolbox), [Constrained Baseline AutoLevel](https://developer.apple.com/documentation/videotoolbox/kvtprofilelevel_h264_constrainedbaseline_autolevel), [realtime compression](https://developer.apple.com/documentation/videotoolbox/kvtcompressionpropertykey_realtime), and [frame reordering](https://developer.apple.com/documentation/videotoolbox/kvtcompressionpropertykey_allowframereordering).

Opus reference: [encoder API](https://www.opus-codec.org/docs/opus_api-1.6/group__opus__encoder.html).
