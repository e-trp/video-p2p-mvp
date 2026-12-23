# User Guide

## Scope

Use a Mac as the host. The viewer plays video and audio in its WebView. For Debian 13 amd64, use the [packaged client](DISTRIBUTION.md#installing-a-debian-package) with its bundled WebKit engine. [Reconnect can stall](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer) even when the viewer receives packets. Linux capture and video encoding are unavailable.

For dependencies, running/building the app, and troubleshooting, see [installation](INSTALLATION.md). For completion status, see [TODO](../todo.md).

## Start A Real Desktop Session

1. Start signaling from the repository root:

   ```bash
   cargo run -p signaling-server -- 127.0.0.1:7000
   ```

2. Launch two desktop instances:

   ```bash
   cd apps/desktop/src-tauri
   cargo tauri dev
   ```

3. Give both instances the same **Room** and **Signaling** address. `127.0.0.1:7000` works only when both peers and the server are on the same machine; other machines must use the server's reachable address.
4. On the macOS host, grant Screen Recording access, refresh the catalog, select a real source, and set **Include Audio**. Audio requires macOS 13+ and a source with audio support.
5. Click **Start Host Prototype**. It prepares signaling and starts capture; encoded media is published when the viewer connects. **Prepare Host** only prepares the session; use **Start Native Capture** separately.
6. On the second instance, click **Join Viewer** or **Prepare Viewer**. If macOS asks for **Local Network** access, allow it to connect to nearby peers. The viewer retries automatically while waiting for network addresses. The **Remote Window** panel starts video muted. Click **Enable Sound** for audio; click the native play control if autoplay is blocked.

The CLI `webrtc-viewer` is a short negotiation/RTP diagnostic command that exits after connection. Use a second desktop instance for sustained playback.

## Session Controls

| Control | Behavior |
| --- | --- |
| Room | Manually entered pairing string; no generated invite/link or authentication |
| Signaling | TCP `host:port`, not an HTTP/WSS URL |
| ICE Servers | Optional entries, one per line: `url` or `url|username|credential` |
| Save Config | Persist room, signaling, and ICE settings |
| Auto Refresh / Refresh Every | Save whether diagnostics refresh automatically and how often |
| Prepare Host | Create the Rust host peer and send its initial offer when signaling is available |
| Prepare Viewer / Join Viewer | Create the desktop WebView viewer session |
| Stop | Close the session/capture/player; refresh does not restart it |
| Reset | Return to idle and reload saved preferences; does not erase the preferences file |
| Reconnect | Rebuild the current role using active settings; save edited room/signaling/ICE fields first |

Accepted ICE schemes are `stun:`, `stuns:`, `turn:`, and `turns:`. Multiple URLs sharing credentials may be comma-separated within one entry. Example syntax (replace with your actual server):

```text
stun:stun.example.com:3478
turn:turn.example.com:3478?transport=udp|username|credential
```

Unsaved form drafts survive background refresh. **Reconnect** applies edited session fields before rebuilding the peer. On the host, start capture again after reconnect. If an established peer is replaced and the other side remains tied to its old SDP/DTLS session, rebuild both peers.

You can turn off **Auto Refresh** before starting either peer. Both peers still connect and stream. Use **Refresh** to see current diagnostics.

## Capture Selection And Lifecycle

macOS lists window, application, and display metadata through CoreGraphics; ScreenCaptureKit validates the selected source when capture starts. Matching uses native IDs, not labels. In host mode, the first available source is selected if no explicit selection exists. Saved IDs may become invalid after an app/system restart; successful catalog discovery clears a missing selection and stops old capture. Host mode can rebind to the first available source; idle mode leaves the selection empty. A failed discovery retains the last runtime catalog and selection, shows `cachedruntime` with error/permission notes, and requires refresh to verify availability. Permission loss stops capture. If a desktop refresh fails, the last confirmed controls remain available and the runtime badge/catalog notes identify stale diagnostics; refresh again to verify current state.

Linux may list X11 window metadata through `wmctrl`. This does not enable X11 capture. Blueprint/example sources appear when enumeration is unavailable; they support demo/debug selection and cannot start real macOS capture. Linux runtime status/permission hints do not mean Portal/PipeWire is implemented.

Auto Refresh preserves the source menu during selection. If a selected source has disappeared, the command reports that it is unavailable; refresh and choose an available source again.

Changing **Available Source** or **Include Audio** applies selection immediately and stops active capture. Click **Start Native Capture** for the new selection. **Stop Capture** leaves the peer session available. **Poll Capture** updates diagnostics; it does not drive the media worker.

### Audio Source

On macOS 13 or later, select a video source and enable **Include Audio**. Choose **Audio Source** before starting capture.

| Choice | What the host sends |
| --- | --- |
| Follow video source (default) | A window or application can include sound from other windows of the same application. A display can include system audio. |
| A specific application | Keep the selected video. Capture audio from the chosen application using its own macOS filter. The capturing process is excluded. |
| Include Audio unchecked | Video only. The application choice clears. |

For example, select a document window as video and a music player under **Audio Source**. Changing the route stops capture. Click **Start Native Capture** to resume on the same connection. Changing video while a separate application is selected turns audio off in the picker. If the application disappears, a successful catalog refresh stops capture and turns audio off. Check both choices before restarting.

The separate application choice lasts until you change it, turn audio off, reset or quit. Reset and restart restore video with audio off because process IDs can be reused. **Follow video source** keeps the usual saved Include Audio preference.

The picker needs a live macOS catalog, recording access and an eligible application. Microphones and speaker selection are outside this control. Stereo Opus defaults to 64 kbit/s. Use dedicated test content to [verify both sources](QA_CHECKLIST.md#application-audio-routing) before sharing. Check for sound on the viewer after startup. [An initial audio check](BUGS.md#bug-039-initial-native-audio-has-no-detectable-tone) did not detect the test tone despite incoming packets.

### Video Quality

Before starting native capture on the host, choose **Video Quality** under **Capture Source**. The app saves the choice immediately. To switch during a session, click **Stop Capture**, choose a preset and click **Start Native Capture**. The source and **Include Audio** stay selected.

| Preset | Maximum dimensions | Maximum fps | H.264 target |
| --- | --- | ---: | ---: |
| Economy | 640×360 | 15 | 0.5 Mbit/s |
| Balanced | 960×540 | 24 | 1.2 Mbit/s |
| Standard (default) | 1280×720 | 30 | 2 Mbit/s |
| High | 1280×720 | 30 | 4 Mbit/s |

Capture preserves the source aspect ratio. A static window may produce fewer frames. Actual bitrate varies with content. High gives the encoder more bandwidth for detail at the same resolution as Standard. The setting affects outgoing native video only.

## Reading Diagnostics

| Field | Meaning |
| --- | --- |
| Captured Video / Captured Audio | Raw events delivered to session diagnostics; latest-only buffering makes counts depend on refresh cadence |
| Native Video / Native Audio | Latest raw sample summaries, not additional frame/buffer counters |
| Encoded H.264 / Encoded Opus | Successfully published encoded access units/packets on the host |
| Received Video RTP / Received Audio RTP | Received RTP packets; fragmentation means counts differ from encoded video frames |
| Decoded Video / Received Audio Samples | WebView stats, when exposed; decoded frames and received audio samples do not by themselves prove audible speaker output |
| Video Capture to Display (sample, estimated) | Time from capture to expected display for one matched video frame |
| A/V Playout Skew (estimated, + audio ahead) | Positive means audio leads, negative means video leads. Missing or inactive audio gives `n/a`. See [timing details](VIEWER_PLAYBACK.md#receiver-timing-measurements) |
| Keyframe Requests / Published Keyframes / Keyframe Pending | Host RTCP refresh requests, all published keyframes, and pending refresh state |
| ICE Path / RTT / Bitrate / Bytes / Packet Loss | Peer stats when available; Rust host and WebView viewer expose different fields |
| Status / Permission / Origin | Capture runtime, permission probe, and runtime/fallback catalog status |

RTP reception is not proof of decoded playback. Raw counters are not publication counters. PLI/FIR recovery waits for a captured frame and respects a 500 ms cooldown after the last published keyframe. It does not adapt bitrate. See [media pipeline](MEDIA_PIPELINE.md) and [viewer playback](VIEWER_PLAYBACK.md).

## Recovery

The Recovery panel distinguishes healthy/negotiating/stopped, signaling unavailability, and disconnected/failed/closed transport. **Reconnect** is available after preparing a role and rebuilds that role. It is manual session recreation, not an automatic ICE restart. Transient viewer disconnections keep the player available; terminal failure closes it until reconnect.

When the signaling server closes the connection, both desktop roles detect the closure independently of Auto Refresh. Refresh the diagnostics to see reconnect guidance. Complete final server messages are processed before closure is reported. Signaling loss alone keeps the current peer/player in place; verify whether media is still arriving. Restore the server and use **Reconnect** when needed; this rebuilds the session, and host capture must be started again.

Screen Recording permission can require relaunch. Restart the app, refresh/select a native source, and retry. Passive refresh does not request permission; explicit capture start can request it.

## Demo And Debug Tools

**Run Local Demo** simulates host/readiness state with a placeholder peer. It does not capture, encode, connect WebRTC, or send media. See [demo checks](DEMO_MANUAL_TEST.md).

**Send Test Frame** and **Push Debug Capture Burst** inject synthetic non-playable payloads into host tracks for packetization diagnostics. They respect source/audio selection but are not H.264/Opus encoder output. Do not mix them with a real playback check.

Legacy CLI mock UDP commands remain separate test tools:

```bash
cargo run -p p2p-cli -- receiver --room demo --signal 127.0.0.1:7000 --expected-frames 10
cargo run -p p2p-cli -- sender --room demo --signal 127.0.0.1:7000 --frames 10 --fps 5
```

Run them in separate terminals with signaling available. They do not capture or display a window.

## Limits

Linux capture/encoding, invite/auth flows, TLS signaling, managed STUN/TURN, quality adaptation, independent timing validation across machines, and release validation remain open. macOS bundle configuration and build scripts exist; signing/notarization and packaged playback have not been validated. [TODO](../todo.md) separates implemented work from outstanding implementation and QA.
