# Architecture

## Components

The root Rust workspace contains the core, capture, codec, transport, signaling, and CLI crates. `apps/desktop/src-tauri` is a separate workspace using the same core through a path dependency.

| Component | Current responsibility |
| --- | --- |
| `app-core` | Signaling protocol/client, session lifecycle, source selection, preferences, capture worker, browser viewer bridge |
| `capture-core` | Shared source/permission types, raw BGRA/PCM, runtime config/status/events |
| `capture-macos` | Objective-C/C ABI CoreGraphics source catalog and ScreenCaptureKit raw samples |
| `capture-linux` | Best-effort `wmctrl` catalog and planned runtime; no Portal/PipeWire or X11 media capture |
| `media-codec` | macOS VideoToolbox H.264 and vendored Opus encoders |
| `transport-webrtc` | Rust host and CLI diagnostic peers, encoded publication, RTCP feedback, stats |
| `signaling-server` | TCP pairing, validated SDP/ICE relay, late-join history replay |
| `apps/desktop` | Tauri controls, diagnostics, and WebView-owned receive-only player |
| `apps/cli` | Short WebRTC negotiation checks and separate legacy mock UDP commands |

## Media And Signaling Flow

```text
macOS ScreenCaptureKit
        | BGRA / PCM
        v
app-core capture worker -> VideoToolbox H.264 / Opus -> Rust host PeerConnection
                                                               |
                                                 WebRTC RTP / DTLS-SRTP
                                                               |
                                                               v
                                             WebView viewer PeerConnection
                                                               |
                                                  decode / video + audio

Rust host <---- TCP SDP/ICE ----> signaling-server <---- TCP SDP/ICE ----> Rust viewer bridge
                                                                             |
                                                               generation-checked Tauri IPC
                                                                             |
                                                                      WebView signaling
```

The host attaches H.264/Opus tracks and a bootstrap data channel before creating its offer. Optional absolute source timestamps survive capture/encoding and travel with negotiated RTP metadata; the media path continues when the timestamp or extension support is absent. The desktop viewer owns its PeerConnection in JavaScript; Rust relays SDP/ICE and receives playback diagnostics. Encoded/decoded media never crosses Tauri IPC. Debian installers carry a private WebRTC-enabled WebKitGTK runtime selected by their launcher; system WebKit is preserved. The player attaches populated streams so the Linux engine discovers incoming tracks.

Both desktop roles negotiate independently of diagnostic Auto Refresh. Starting or reconnecting a host wakes a Rust worker that checks the current session every 100 ms for the answer and ICE candidates and sends queued local candidates. It releases the session lock between polls, retains no peer handles and sleeps on Stop, reset, role change or signaling loss. Dropping the desktop session disconnects and joins the worker. The WebView runs the viewer signaling pump. Capture and publication use a separate media worker.

The host's encrypted bootstrap control channel also answers bounded clock-calibration requests. The viewer maps sender Unix time into its performance clock using four timestamps; only numeric timing diagnostics cross IPC. A [frame query](MEDIA_PIPELINE.md#video-frame-correlation) on the same channel matches a displayed video RTP timestamp to a source timestamp. The viewer estimates the delay to expected display without sending media through IPC. Calibration is optional, generation-owned, and expires or resets on channel/peer loss; see [clock calibration](MEDIA_PIPELINE.md#sender-clock-calibration).

## Capture And Worker Lifecycle

The macOS catalog reads CoreGraphics window/display metadata without initializing a ScreenCaptureKit client, with example-source fallback when enumeration is unavailable. Capture startup resolves native IDs through SCShareableContent. Linux discovers X11 metadata through `wmctrl` when possible. A fallback catalog or Linux permission/status scaffold does not imply working capture. After successful discovery, a failed refresh retains the last runtime source identities as `cachedruntime` with current permission/error diagnostics. It does not replace the selection with an example source. Lost/unknown permission stops capture; successful discovery that confirms source removal stops/rebinds the selection.

The optional `audio_application_id` in the session snapshot identifies a separate application for macOS audio. The manager validates the application against the live catalog and passes its ID to `capture_macos::runtime_with_application_audio`. The [native bridge](MACOS_CAPTURE.md#samples-and-lifecycle) combines the selected video and audio into one capture runtime. The worker continues to validate the primary source ID. Separate audio process IDs stay in memory. All preference writes for an explicit application save Include Audio off to prevent a later launch from sharing broader audio.

The session manager owns a background capture worker. The worker validates source/audio selection, drains raw samples, encodes only with a connected peer, and publishes with a bounded write timeout. Native queues retain the newest video and at most 32 audio buffers. GUI polling receives only the latest raw samples for diagnostics.

Stop, reset, source/audio changes, session replacement, and manager drop stop/join the worker before closing its transport runtime. Source changes and host reconnect require starting capture again. Reconnect rebuilds a peer; it is not an automatic ICE-restart or seamless media recovery implementation.

Video RTCP PLI/FIR sets bounded pending keyframe state. The worker requests a refresh on the next eligible captured frame, subject to a 500 ms cooldown. Successful keyframe publication acknowledges pending feedback; disconnection clears pending work. See [media pipeline](MEDIA_PIPELINE.md).

Desktop viewer generations reject stale signals/reports after stop, failure, reconnect, reset, or role changes. Cleanup closes the peer and tracks and clears the video element. See [viewer playback](VIEWER_PLAYBACK.md).

## State And Diagnostics

Session snapshots combine role/stage, capture catalog/runtime, transport, playback, and recovery guidance. Raw diagnostic counts depend on GUI polling; encoded publication, received RTP, and decoded frame/sample counters describe different pipeline stages. The WebView derives receiver timing from interval differences in WebRTC counters and estimated receive-to-display timing from frame presentation callbacks. The viewer also compares advancing audio and video playout positions in the sender clock. Only the signed [playout skew](VIEWER_PLAYBACK.md#receiver-timing-measurements) crosses IPC for that comparison. Callback observation follows the attached stream and stops with its viewer generation. The app-core viewer validates these optional millisecond measurements and clears them on stop/disconnection; session snapshots carry them to the desktop diagnostics without moving media through IPC.

Desktop production IPC dispatch uses Tauri's blocking task pool. The session mutex still serializes state access, while native window events remain free to run during discovery, worker shutdown, and mutex waits. Responses retain the generated argument/serialization contract, including explicit unknown-command rejection after deferred dispatch. Media continues on the independent capture worker and WebView player.

Signaling polling detects graceful EOF after delivering complete final messages. Closure or an invalid/read-error response releases the session's signaling connection and marks it unavailable once, without tearing down the transport/capture worker or browser viewer. Reconnect explicitly replaces the session and its viewer generation. See [networking](NETWORKING.md).

Room/signaling/ICE configuration, selected source metadata, video preset ID and polling preferences persist in `session.conf`. The optional v1 key `video_preset` defaults to Standard for older files or unknown IDs. Earlier builds ignore this key and may omit it when saving. Runtime logs are in memory. Media, SDP sessions, and active capture are not restored from preferences.

## Signaling And Limits

The server accepts one sender/host and one receiver/viewer per room, relays `SIG|SDP|...` and `SIG|ICE|...`, and replays stored signals from the opposite role to a late joiner. Disconnect removes that role's history; an empty room is removed. There is no authentication, TLS, room TTL, rate limiting, or bounded server replay history.

WebRTC media uses DTLS-SRTP. TCP signaling and the separate mock UDP path are plaintext. Custom STUN/TURN entries are supported; bundled services, managed credentials, and cross-network QA remain open. See [networking](NETWORKING.md) and [TODO](../todo.md).
