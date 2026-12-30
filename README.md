# video-p2p-mvp

Rust + Tauri prototype for peer-to-peer window and audio streaming. The macOS host has native ScreenCaptureKit capture, H.264/Opus encoding, and WebRTC publication. The desktop viewer receives and plays media in its WebView.

The [QA checklist](docs/QA_CHECKLIST.md#choosing-a-check) links to browser playback, Tauri controls and real macOS capture tests. Permission transitions, audible output, cross-network streaming and packaged playback still need manual validation. Linux capture and encoding are missing. See the [Debian viewer reconnect check](docs/QA_CHECKLIST.md#debian-viewer-reconnect) and [known issues](docs/BUGS.md#current-issues).

## Current Capabilities

- TCP signaling for one host and one viewer per room, SDP/ICE relay, and late-join replay.
- Native macOS window/application/display capture. On macOS 13+, [host audio](docs/USER_GUIDE.md#audio-source) can follow the video or come from a separate application. The [local audio check](docs/GUI_TAURI.md#separate-application-audio) uses two controlled applications. [One initial tone check](docs/BUGS.md#bug-039-initial-native-audio-has-no-detectable-tone) remains under investigation.
- Desktop negotiation and continuous H.264/Opus publication work with Auto Refresh off.
- Desktop viewer video/audio playback, muted startup, explicit sound controls, and lifecycle cleanup.
- RTCP PLI/FIR keyframe recovery with coalescing, a 500 ms cooldown, and host counters.
- Source selection, saved [video quality presets](docs/USER_GUIDE.md#video-quality), stop/reset/reconnect, session diagnostics, and local preferences.
- Optional absolute source timestamps in negotiated RTP metadata.
- Receive-only RTCP clock exchange; browser capture-estimate accuracy remains unverified.
- Sender clock calibration over the control channel, with RTT and estimated mapping uncertainty.
- Receiver buffer/decode timings, sampled video capture-to-display delay and [estimated A/V playout skew](docs/VIEWER_PLAYBACK.md#receiver-timing-measurements) in milliseconds. M1 uses two clients on one Mac. Cross-machine comparisons are experimental.
- Custom STUN/TURN configuration. Services and deployment defaults are not bundled.

The local GUI demo only simulates session state. Debug media bursts contain non-playable payloads. CLI WebRTC commands are short negotiation/packetization checks that exit after connection; they are not streaming players. Legacy CLI `sender`/`receiver` commands transfer mock packets over UDP separately from WebRTC.

## Run The Desktop Prototype

Requirements: Rust, Tauri CLI/platform prerequisites, CMake and a C compiler for vendored Opus, and macOS 12.3+ for capture (13+ for audio). See [installation](docs/INSTALLATION.md).

Start signaling from the repository root:

```bash
cargo run -p signaling-server -- 127.0.0.1:7000
```

Launch the desktop app:

```bash
cd apps/desktop/src-tauri
cargo tauri dev
```

Run two desktop instances with the same room and signaling address. On the host, grant Screen Recording access, refresh/select a native source, and click **Start Host Prototype**. On the viewer, click **Join Viewer**; playback starts muted. Click **Enable Sound** for audio. See the [user guide](docs/USER_GUIDE.md) and [viewer guide](docs/VIEWER_PLAYBACK.md).

## Backend Smoke Test

With signaling running, start these in separate terminals:

```bash
cargo run -p p2p-cli -- webrtc-host --room demo --signal 127.0.0.1:7000 --push-debug-capture
cargo run -p p2p-cli -- webrtc-viewer --room demo --signal 127.0.0.1:7000
```

These commands verify negotiation and optionally inject a debug burst. For decoded video/audio checks, use the [synthetic browser playback probe](docs/VIEWER_PLAYBACK.md#verification).

## Checks

```bash
cargo fmt --all -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all --all-features
cargo test -p app-core --example playback_probe --all-features
node --test apps/desktop/tests/viewer-player.test.mjs
node --test scripts/probe-cleanup.test.mjs
```

The Tauri crate is a separate workspace; check it explicitly:

```bash
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features
```

Local sockets and macOS codec services must be available for media integration tests. The Ubuntu/macOS CI matrix runs root Rust and viewer lifecycle checks, plus native sample extraction on macOS. A separate [Debian 13 Docker job](docs/DEBIAN_CI.md) checks both Rust workspaces, builds Tauri and tests actual WebKitGTK startup/IPC in a virtual X11 display. CI does not establish native capture/playback or packaged distribution acceptance.

[AGENTS.md](AGENTS.md) defines the complete per-change gate, available native/browser probes, English-only project content, and final `cargo clean` for both workspaces after all checks.

The current version is `0.1.0`, an untagged development baseline. [TODO](todo.md#ordered-feature-milestones) groups remaining features into verifiable milestones. Each completed task receives a commit; annotated `v0.x.y` tags require the [full-project QA gate](docs/QA_CHECKLIST.md#full-project-qa-and-version-gate). Run that gate at each milestone and at most every five completed features. Minor versions add features, patch versions deliver fixes, and the major stays zero until MVP/release readiness. See the [version policy](AGENTS.md#commits-versions-and-git-tags).

## Repository And Documentation

| Path | Responsibility |
| --- | --- |
| `crates/app-core` | Protocol, signaling client, sessions, preferences, capture/encode/publish worker |
| `crates/capture-core` | Source, permission, raw media, and runtime contracts |
| `crates/capture-macos` | Native ScreenCaptureKit capture |
| `crates/capture-linux` | X11 catalog discovery and runtime scaffold; no media capture |
| `crates/media-codec` | macOS VideoToolbox H.264 and vendored Opus |
| `crates/transport-webrtc` | Rust host/diagnostic viewer peers, RTP publication, RTCP, stats |
| `crates/signaling-server` | TCP room pairing and signaling relay |
| `apps/cli` | Negotiation checks and legacy mock UDP flows |
| `apps/desktop` | Tauri shell and WebView player |

- [Agent instructions](AGENTS.md): Rust style, safe FFI, feature order, tests, documentation, and artifact cleanup.
- [TODO](todo.md): fully completed work, incomplete work, and next steps.
- [Bug register](docs/BUGS.md): observed failures, feature ownership, priorities, and closure evidence; actionable bugs precede new features.
- [Specification](docs/SPECIFICATION.md): product requirements and current scope.
- [Architecture](docs/ARCHITECTURE.md): components and data flow.
- [Desktop UI](docs/GUI_TAURI.md): current shell and backend responsibilities.
- [Installation](docs/INSTALLATION.md) and [user guide](docs/USER_GUIDE.md): setup and operation.
- [Desktop installers](docs/DISTRIBUTION.md): automatic builds on master, downloads, draft Releases and the signaling server in GitHub Packages.
- [macOS capture](docs/MACOS_CAPTURE.md), [media pipeline](docs/MEDIA_PIPELINE.md), and [viewer playback](docs/VIEWER_PLAYBACK.md): implementation and validation.
- [Networking](docs/NETWORKING.md): current TCP signaling, ICE configuration, and deployment gaps.
- [Manual QA](docs/QA_CHECKLIST.md) and [local demo check](docs/DEMO_MANUAL_TEST.md): checks still to perform.
