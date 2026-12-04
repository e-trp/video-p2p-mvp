# Installation And Troubleshooting

## Scope And Dependencies

This is a development prototype, not a validated signed release. macOS capture/encoding and desktop viewer playback are implemented; actual capture/packaged behavior still need QA. Linux capture/video encoding are absent; Debian 13 amd64 packages include a private WebRTC engine, with focused playback evidence and remaining limits in [package QA](qa/BUG-028-bundled-runtime.md).

Required for development:

- Rust with `cargo` (the desktop crate uses edition 2024).
- CMake and a C compiler for vendored Opus; no system libopus or FFmpeg binary is required.
- For Tauri: `cargo tauri` and platform development prerequisites, including the platform WebView.
- On Linux: WebKitGTK API 4.1, version 2.38 or newer, for explicit WebRTC enablement. Playback additionally requires an engine built with WebRTC and working H.264/Opus support; a recent version number alone is insufficient. See [viewer limitations](VIEWER_PLAYBACK.md#remaining-validation).
- On macOS: Xcode Command Line Tools/macOS SDK, macOS 12.3+ for capture, 13+ for audio, and Screen Recording access for actual capture.
- Node 22+ for viewer lifecycle tests and the optional browser probe.
- Python 3 for icon regeneration; the release helper regenerates icons before building.

Source builds require installing development prerequisites separately. The Debian 13 amd64 installer includes a private WebRTC-enabled WebKit, preserves system WebKit, and declares its runtime libraries and GStreamer plugins as mandatory dependencies; install it with `sudo apt install ./VideoP2P_0.1.0_linux-amd64.deb` (using the downloaded filename), so APT resolves them. See [Debian installation and engine limitations](DISTRIBUTION.md#installing-a-debian-package). Check your tools before building:

```bash
cargo --version
cargo tauri --help
cmake --version
```

## Setup And Core Checks

```bash
git clone https://github.com/e-trp/video-p2p-mvp.git
cd video-p2p-mvp
cargo check --workspace --all-targets --all-features
```

The Tauri app is a separate workspace. Both workspaces have committed `Cargo.lock` files; retain them when copying the source and use `--locked` for CI/distribution builds. Dependency updates require reviewing and testing the corresponding lockfile changes. A root check does not build the desktop app:

```bash
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features
```

Full checks and native/browser test requirements are in [QA](QA_CHECKLIST.md), [macOS capture](MACOS_CAPTURE.md), and [viewer playback](VIEWER_PLAYBACK.md).

For an isolated Debian 13 build, both-workspace tests and a real Tauri startup check in a virtual X11 display, use the [Debian Docker/CI guide](DEBIAN_CI.md). The same container runs in GitHub Actions; this does not implement or validate Linux media capture.

## Development Run

Start signaling from the repository root:

```bash
cargo run -p signaling-server -- 127.0.0.1:7000
```

In another terminal:

```bash
cd apps/desktop/src-tauri
cargo tauri dev
```

For actual playback use a host desktop and a viewer desktop with the same room and server address. See [user guide](USER_GUIDE.md). CLI WebRTC commands exit after negotiation and are not persistent streaming peers.

## Release Build Helper

From the repository root:

```bash
./scripts/build-desktop-release.sh
```

The helper runs Python-based icon generation, then runs `cargo tauri build` from `apps/desktop/src-tauri`. Standalone icon regeneration is available through:

```bash
./scripts/generate-desktop-icons.sh
```

The base bundle configuration targets macOS `.app` and `.dmg`, uses identifier `dev.videop2p.desktop`, and declares minimum macOS 12.3. `tauri.linux.conf.json` selects `.deb` on Linux. The [desktop distribution workflow](DISTRIBUTION.md) builds development installers for Apple Silicon, Intel and Linux amd64 and can prepare a draft Release for an existing verified tag. macOS development installers use ad-hoc signatures; Developer ID signing/notarization, installation and packaged playback acceptance remain outstanding.

## Saved Preferences

The app stores room, signaling address, ICE entries, source selection (including audio), and Auto Refresh settings in `session.conf`. Default paths:

| Platform | Path |
| --- | --- |
| macOS | `~/Library/Application Support/video-p2p-mvp/session.conf` |
| Linux with XDG_CONFIG_HOME | `$XDG_CONFIG_HOME/video-p2p-mvp/session.conf` |
| Linux fallback | `~/.config/video-p2p-mvp/session.conf` |

For isolated tests:

```bash
export VIDEO_P2P_MVP_CONFIG_DIR=/tmp/video-p2p-mvp-config
```

`session.conf` is written inside that directory. This shared core store is also used by CLI session flows. **Reset** reloads saved preferences and does not delete the file. To test fresh defaults, use a clean override directory or remove the file while the app is stopped.

The file is plaintext and stores configured TURN credentials as supplied. It does not store active capture or peer sessions. Native source IDs can become stale after an app/system restart and may be rebound during catalog refresh.

## ICE Configuration

No STUN/TURN services or default server entries are bundled. Enter one actual server entry per line in **ICE Servers**, or repeat `--ice-server` in CLI smoke commands. Accepted schemes: `stun:`, `stuns:`, `turn:`, `turns:`.

Example syntax (placeholder servers):

```text
stun:stun.example.com:3478
turn:turn.example.com:3478?transport=udp|username|credential
```

Multiple URLs may be comma-separated within an entry sharing credentials. Invalid schemes are rejected before save/start. The **Signaling** field remains a TCP `host:port`; ICE server URLs are separate settings. See [networking](NETWORKING.md).

## Troubleshooting

### Tauri command or build is unavailable

Check that Rust, the Tauri CLI, platform prerequisites, and CMake are installed in the active shell. Run `cargo tauri --help`. Start Tauri from `apps/desktop/src-tauri`; root Cargo checks only cover the core workspace. The release helper additionally requires Python 3 and generates icons before building.

### The page shows Browser preview

Opening static HTML outside Tauri does not execute Rust commands. Run `cargo tauri dev`; the badge should show **Tauri runtime connected**. If the badge reports a command timeout, inspect the Tauri terminal and session logs.

### Peers do not connect

Check that signaling is running, both peers use the same room, and both can reach its TCP address. `127.0.0.1` refers to each machine itself; for different machines use the server's reachable address. A room supports one host and one viewer; stop old peers before reusing their roles.

Keep host Auto Refresh enabled during negotiation or use manual Refresh to process answer/ICE. Viewer signaling has an independent pump. For different networks, configure reachable STUN/TURN servers and inspect ICE diagnostics. Real cross-network/NAT coverage is still outstanding.

### No decoded picture or audible audio

Use a desktop viewer; CLI WebRTC commands are short diagnostics. Check that the host selected a native macOS source and started capture, the runtime is running, and the peer is connected. Change the window content to produce frames. Host encoded counts and viewer decoded counts should increase.

The player starts muted; use **Enable Sound** or the play control if autoplay is blocked. Audio requires macOS 13+, **Include Audio**, and audio from the selected source. Received audio sample counts are not proof of audible device output. Debug bursts are non-playable; avoid them during a playback check.

### Source catalog or permission is unavailable

macOS passive refresh preflights permission and attempts native enumeration when granted. Explicit start can request Screen Recording access. After granting it, relaunch if required, refresh/select a native source, and retry. Example fallback sources cannot start native capture. See [capture guide](MACOS_CAPTURE.md).

Linux catalog discovery uses X11 `wmctrl` metadata when available. Even a populated catalog or granted hint does not mean media capture exists; Portal/PipeWire and X11 capture remain unimplemented.

### Capture stopped after selection or reconnect

Source/audio changes and catalog rebinding stop the old capture. Reconnect rebuilds the peer and also leaves capture stopped. Click **Start Native Capture** again. If one side replaced an established peer, rebuild both sides to refresh SDP/DTLS state.

### Release bundling fails

Check Tauri platform dependencies, Python 3, CMake, and the release helper's terminal output. The distribution wrapper requires Python 3.11+; CI retains build and cleanup logs as separate artifacts. Review [distribution scope](DISTRIBUTION.md#platform-scope) for signing and Linux limitations. Record observed failures in the [bug register](BUGS.md) with feature ownership and link them from the [QA checklist](QA_CHECKLIST.md) evidence. The former local artifact-cleanup ownership issue is recorded as closed under BUG-002.
