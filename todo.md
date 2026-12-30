# TODO — Current Status and Milestones

The baseline implementation inventory was verified against code and tests at `0c6273f`; the project guidelines were added at `f1cb06b`. Later completed fixes link to their verification records below. The roadmap does not claim unimplemented features or manual QA results.

Development rules, English-only project content, mandatory checks, and version/tag policy: [AGENTS.md](AGENTS.md).

Current defects and their feature ownership: [bug register](docs/BUGS.md). Actionable bugs take priority over new features; defer only for a documented replacement/substantial redesign of their affected implementation.

- **FULLY COMPLETED**: the stated result exists within its documented scope and is supported by code, completed artifacts, or automated checks. Outstanding manual QA is listed separately; the product is not ready for release.
- **PARTIALLY COMPLETED — INCOMPLETE**: part of the result exists, but implementation or required verification remains.
- **NOT DONE**: the implementation is absent or the stated check has not run. An unverified scenario is incomplete.

Use `[x]` only for fully completed results. `[ ]` marks outstanding work. Runtime scaffolding, RTP counters, and synthetic playback do not replace actual capture/application verification.

## Version Checkpoint

| Field | Current state |
| --- | --- |
| Project version | `0.1.0` in all first-party manifests and Tauri bundle metadata |
| Latest annotated release tag | None; the baseline is untagged |
| Newly completed feature IDs since adopting this policy | M1-F1 — `1/5` for the one-Mac scope |
| Last passing full-project QA checkpoint | None; automated checks alone do not satisfy manual QA |
| Next feature milestone | M1, local macOS streaming and media controls. Run the combined checks at the end of the cycle |
| Release gate | Open. The December 23 [local checks](docs/GUI_TAURI.md#separate-application-audio) cover the M1 controls. [Initial audio](docs/BUGS.md#bug-039-initial-native-audio-has-no-detectable-tone), [manual macOS checks](docs/QA_CHECKLIST.md#macos-launch-and-permissions) and packaged playback still need verification before a tag. |

Update this checkpoint as feature IDs are completed. Keep ordinary task commits separate. Run full QA at each milestone, before any version tag, and at five newly completed features at the latest. Record the covered IDs and reset the counter only after a passing full QA run. Documentation, refactoring, and fixes do not count as features. Tag only a verified release commit; a docs-only update keeps `0.1.0`.

## FULLY COMPLETED

### WebRTC and Signaling

- [x] Real Rust `PeerConnection`: offer/answer, ICE, connection state, stats, and a bootstrap data channel.
- [x] H.264/Opus host tracks and encoded publication; the diagnostic Rust viewer receives/counts RTP.
- [x] **BASE-SIGNALING:** TCP signaling client/server, SDP/ICE envelopes, relay, and replay for the second participant joining later.
- [x] Local host/viewer SDP/ICE integration tests and late-join replay checks.
- [x] Rejected signaling clients cannot relay or remove accepted peers.
- [x] Graceful signaling closure exposes reconnect guidance and releases the failed connection once, preserving final messages and viewer ownership.
- [x] Client signaling retains partial nonblocking writes and ordered SDP/ICE under backpressure, with a one-MiB pending-output limit and terminal-error handling.
- [x] WebRTC session flow in CLI and Tauri; legacy mock UDP is separate from the real media path.

### macOS Capture and Codec Implementation

- [x] Shared `capture-core` contracts for sources/permissions, BGRA/PCM, and runtime configuration/status/events.
- [x] **BASE-MACOS-CAPTURE:** Native Objective-C/C ABI ScreenCaptureKit bridge: window/application/display catalog using native IDs, asynchronous start, timeout, and stop/drop.
- [x] Passive Screen Recording preflight, explicit requests at startup, and distinct permission-required/denied states.
- [x] Packed BGRA with timestamps, incomplete-frame filtering, and aspect-ratio preservation; macOS 13+ PCM conversion to interleaved float32, 48 kHz/stereo.
- [x] Shared-path standalone host/viewer capture restart uses CoreGraphics metadata discovery without creating a second ScreenCaptureKit client.
- [x] Standalone capture probe reports validated PCM peak/RMS, distinguishes required signal from permitted silence, and has portable tests plus an opt-in real-source regression runner.
- [x] Concurrent native audio isolation runner uses independently launched application bundles, checks window/application silence while another source plays a tone, and verifies audio opt-out (BUG-014 closed).
- [x] Native bounded queues: latest video frame and up to 32 audio buffers; permission-free extraction/lifecycle tests.
- [x] VideoToolbox H.264 Constrained Baseline, SPS/PPS/IDR, Annex B, resize/odd-dimension handling, and PTS/buffer validation; actual encoder tests with synthetic frames.
- [x] Vendored Opus, 20 ms packet aggregation, timestamp/discontinuity handling, and actual encode/decode tests.
- [x] Continuous capture/encode/publish worker independent of GUI refresh; source/audio validation, encoding only with a connected peer, and stop/join before replacing sources/sessions/runtimes.
- [x] Synthetic capture → native H.264/Opus → local WebRTC/RTP tests, including stop/restart and audio opt-out.
- [x] Opt-in real macOS fixture → Tauri host → Tauri viewer checks verify decoded pixels/PCM, audio opt-out, muted startup, programmatic sound controls and Stop cleanup; see [native desktop playback QA](docs/GUI_TAURI.md#native-desktop-playback-qa). Physical output and trusted gestures remain separate.

### Desktop Viewer and Recovery

- [x] **M1-F1** — [Receiver timing and signed A/V playout skew](docs/VIEWER_PLAYBACK.md#receiver-timing-measurements), [sender clock calibration](docs/MEDIA_PIPELINE.md#sender-clock-calibration) and [sampled video delay](docs/MEDIA_PIPELINE.md#video-frame-correlation) with two [native measurement runs](docs/GUI_TAURI.md#playback-and-cpu-measurements) on one Mac. Each measured CPU and timing over ten seconds with audio on and off. Physical output and release QA remain separate.

- [x] Desktop host signaling runs independently of Auto Refresh. Real TCP tests cover initial connection and reconnect, and native playback tests exercise a host without diagnostic refresh during negotiation.
- [x] [Native hidden-viewer regression](docs/GUI_TAURI.md#native-desktop-playback-qa) exercises window restoration on the same connection, moving fixture pixels, sampled video delay and Stop with audio on and off. See the [BUG-035 verification](docs/BUGS.md#bug-035-native-viewer-timing-run-times-out-before-visible-playback).
- [x] [Initial ICE recovery](docs/VIEWER_PLAYBACK.md#signaling-and-lifecycle) keeps incomplete local answers private, releases stalled peers and cancels pending work on Stop.
- [x] Receive-only WebView `PeerConnection`: video-element decoding/playback without media crossing Tauri IPC.
- [x] Muted startup, Enable Sound/Mute Sound, playback/error states, and a separate viewer signaling pump.
- [x] Generation guards and peer/track cleanup on stop/reset/reconnect/role change/failure; refresh or delayed callbacks cannot revive a stopped session.
- [x] Rust bridge and Node lifecycle tests, including ICE ordering, autoplay, terminal failure, and transient disconnect/recovery.
- [x] **BASE-VIEWER-PROBES:** Synthetic WKWebView/Chromium playback probes: decoded dimensions/pixels, nonzero Opus PCM, and media cleanup after stop/refresh.
- [x] Bounded probe startup and connection-relative streaming lifetime, with four portable regression tests, slow-start verification under compilation load, and failure diagnostics.
- [x] Bounded browser-probe teardown and temporary-profile removal, with portable late-write, helper-lifetime and failure-boundary regressions.
- [x] Failed [browser probes](docs/VIEWER_PLAYBACK.md#verification) retain playback and cleanup errors, signal targets, owned-process and display diagnostics in `failure.json`.
- [x] [Browser cleanup](scripts/probe-cleanup.test.mjs) handles a pending child exit and verifies that the entire process group disappears. Live helpers and permission failures remain errors.
- [x] Video-SSRC RTCP PLI/FIR, FIR duplicate detection, coalescing, and a 500 ms cooldown; successful keyframe publication or disconnect/close clears pending state.
- [x] Host keyframe request/publication/pending diagnostics, SRTCP/publication-race tests, and capture stop/restart recovery.
- [x] WKWebView/Chromium recovery probes that drop the first keyframe and verify browser-originated RTCP refresh.

### UI, Preferences, and Tooling

- [x] **BASE-DESKTOP-CONTROLS:** Host/viewer preparation, source picker, capture start/poll/stop, session stop/reset, and manual reconnect with recovery guidance. Real Tauri GUI defects are tracked in the bug register.
- [x] Native desktop QA accepts a separate viewer executable and records both executable identities and launched PIDs.
- [x] The [LaunchServices comparison](docs/GUI_TAURI.md#launchservices-client-comparison) supports direct, viewer-only and two-client launches, recording separate client and supervisor identities and negotiation logs. The [BUG-023 regression](docs/BUGS.md#bug-023-retained-qa-launchservices-viewer-fails-initial-negotiation) requires both connected transport and a live host session before resuming diagnostic refresh.
- [x] Native QA controls restore hidden windows before focus/interaction, with a controlled [window-visibility regression](docs/GUI_TAURI.md#real-tauri-gui-regression-runner).
- [x] Source selection survives Auto Refresh and native Accessibility menu interaction; unavailable-source errors preserve the prior selection.
- [x] Desktop session commands execute on blocking workers, preserving native window responsiveness during session mutex contention and returning actual IPC results/errors.
- [x] Catalog failure preserves the last runtime source list, selection/preferences and confirmed UI controls, with stale diagnostics and permission-loss handling.
- [x] Transport/capture/playback diagnostics, selected ICE path, and available RTT/bitrate/bytes/loss metrics.
- [x] Persisted room/signaling/ICE/source/audio selection and Auto Refresh preferences; polling preserves unsaved form edits.
- [x] Custom STUN/TURN validation and configuration propagation to Rust/WebView peers through CLI/Tauri settings.
- [x] State-only local GUI demo and separate non-playable debug bursts.
- [x] Linux `wmctrl` metadata catalog, example fallback, and runtime contract scaffold within that scope; media capture is absent.
- [x] macOS `.app`/`.dmg` bundle configuration, icons/metadata, and generation/build helper scripts.
- [x] Root CI: Rust format/Clippy/tests and Node viewer tests on Linux/macOS, plus native extraction on macOS.
- [x] Installation/user/networking/media/capture/playback guides and a manual QA checklist.
- [x] **BASE-DEV-WORKFLOW:** Project `AGENTS.md`: Rust style, safe FFI, implementation order, tests, documentation maintenance, and build-artifact cleanup rules. This records the instructions artifact; local cleanup results are tracked separately.
- [x] English project guidelines/documentation, stable milestone feature IDs, and a version/checkpoint policy with annotated-tag gates.
- [x] [Bug register](docs/BUGS.md) with stable IDs, reproduction steps and closure criteria. The [QA checklist](docs/QA_CHECKLIST.md#choosing-a-check) maps scenarios to tracked tests and manual procedures and defines how to record results.
- [x] Opt-in [Tauri GUI runner](docs/GUI_TAURI.md#real-tauri-gui-regression-runner) for production DOM/IPC, preferences across application restarts, window layout and decoded synthetic playback.
- [x] GUI preference regression retains a controlled native source across saving/restoring clients, checks its exact ID/audio choice, and separately verifies removal without idle rebinding.
- [x] Source-label test compares the catalog applied by selection and covers a controlled rename without changing source identity/audio choice.
- [x] Synthetic GUI playback verifies current window visibility before element-frame/pixel observations and records both frame counters.
- [x] [Native negotiation diagnostics](docs/GUI_TAURI.md#native-desktop-playback-qa) retain the host result before teardown, browser transitions and opt-in ICE/DTLS logs.
- [x] **BASE-DEV-WORKFLOW:** Debian 13 Docker/CI checks both Rust workspaces, JS/Python tests and real Tauri startup/IPC/window restoration. The complete local arm64 run passes; [Debian CI](docs/DEBIAN_CI.md) documents local use and artifacts. This is tooling, not Linux capture/playback acceptance.
- [x] Hosted amd64 Debian CI acceptance passes on `2da6be6`, including 3/3 GUI shell checks; see [the recorded follow-up](docs/BUGS.md#bug-026-gui-qa-aborts-when-webkit-omits-webrtc). Linux media/distribution milestones remain incomplete.
- [x] Linux startup enables WebKitGTK WebRTC. The [Debian shell check](docs/DEBIAN_CI.md#scope) verifies native settings and reports JavaScript API availability separately.

The [BUG-031 CI repair](docs/BUGS.md#bug-031-debian-ci-resolves-incompatible-tauri-macros) tracks the desktop dependency lockfile and enforces locked Debian/distribution builds. Local macOS and Debian arm64 checks pass; hosted amd64 acceptance of this repair is not yet run. No new feature ID is counted.

## PARTIALLY COMPLETED — INCOMPLETE

- [ ] **BASE-DESKTOP-CONTROLS** — The viewer reveals an offscreen video before first stream attachment to avoid [suspended WebKitGTK playback](docs/BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer). Verify [repeated playback](docs/QA_CHECKLIST.md#debian-viewer-reconnect) on the installed Debian desktop with physical audio output.
- [ ] **M1-F2** — [Video quality presets](docs/USER_GUIDE.md#video-quality) are wired through the desktop picker, saved preferences, native capture and H.264 worker. Balanced survived a desktop restart and the [five live observations](docs/GUI_TAURI.md#video-preset-changes) passed on repeat. Verify initial sound consistently and complete the manual quality checks.
- [ ] **M1-F3** — [Audio Source](docs/USER_GUIDE.md#audio-source) supports following the video or routing a separate macOS application. Include Audio off overrides both. The [native routing test](docs/GUI_TAURI.md#separate-application-audio) covers isolation, Reset, restart, opt-out and source loss. [Manual permission, output and cleanup checks](docs/QA_CHECKLIST.md#application-audio-routing) remain open.
- [ ] **M7-F1** — The [distribution workflow](docs/DISTRIBUTION.md) builds macOS installers and the signaling server on master. Version tags and manual builds add Debian. The native [Debian amd64 build](docs/BUGS.md#bug-042-debian-webkit-configuration-requires-libbacktrace), [clean installation, launcher and WebRTC offer](docs/BUGS.md#bug-034-debian-webkit-helpers-depend-on-the-build-directory) and [arm64 DMG creation](docs/BUGS.md#bug-041-macos-dmg-packaging-stops-before-compression) passed. Verify the full hosted build, draft Release, versioned GHCR publication and [installation and media acceptance](docs/QA_CHECKLIST.md#packaged-release--manual).

| Outcome | Existing implementation | Required completion |
| --- | --- | --- |
| macOS end-to-end streaming | Native capture, codecs, worker, viewer, and synthetic playback | Manual window playback, audible devices, broader source coverage and release-bundle verification |
| Cross-platform capture/playback | Shared contracts, macOS backend, Linux metadata/scaffold | Linux media backend/encoder and WebView QA (M3/M4) |
| Production GUI | Source/session/media controls and diagnostics | Media settings QA (M1), invite UX (M5), and platform QA |
| Backpressure/weak-network handling | Bounded queues, latest-only diagnostics, write timeout, keyframe recovery | Network-aware pacing/drop policy and adaptive bitrate (M2) |
| NAT traversal | Custom ICE configuration and direct/relay hints | Real STUN/TURN/NAT tests, services, and managed credentials (M6) |
| Packaging/release | macOS and Debian bundle configuration, manual installer workflow and optional draft Release | Hosted build acceptance, verified installation/startup/media and Developer ID signing/notarization (M7) |

## NOT DONE

### Current Bug Priority

Consult [current issues](docs/BUGS.md#current-issues) before feature work, then follow the baseline QA prerequisites below. Bug status and closure evidence live only in the register. The baseline `BASE-*` references identify existing behavior/tooling and do not count as new milestone features.

### Baseline QA Prerequisites

Use the [GUI scenarios](docs/GUI_TAURI.md#real-tauri-gui-regression-runner), [native fixture tests](docs/GUI_TAURI.md#native-desktop-playback-qa) and [source and audio isolation probes](docs/MACOS_CAPTURE.md#verification) for automated regression coverage. Direct client launches cannot establish LaunchServices reliability. Decoded PCM alone cannot establish audible output.

Run the [QA checklist](docs/QA_CHECKLIST.md) on real devices. These are verification tasks, not new feature IDs:

- [ ] [macOS permissions and launch methods](docs/QA_CHECKLIST.md#macos-launch-and-permissions) for the application and CLI.
- [ ] [Window playback and restart](docs/QA_CHECKLIST.md#macos-window-playback), application/display capture and audio filtering, including multiple monitors and source changes.
- [ ] Actual native capture → desktop viewer video/audio, autoplay/user gestures, and sound output devices.
- [ ] Packaged Tauri build/install/startup, playback, and stop/reset/close/startup cleanup.
- [ ] Regression coverage for existing desktop controls, preferences, recovery, mock demo, and diagnostic CLI paths; record all checklist sections with explicit results.

Resolve discovered defects before extending the affected path. Where hardware/permissions are unavailable, keep the checks blocked and work on the next independent task; required blocked QA prevents a release tag.

### Ordered Feature Milestones

Use [one branch per stage](AGENTS.md#stage-branches-and-integration), from `stage/m1` through `stage/m7`. Merge into protected `master` through a pull request after Ubuntu and Debian CI pass on the current base. [Restore the macOS requirement](docs/BUGS.md#bug-043-macos-runner-capacity-blocks-merges) when hosted runners are reliable again. Local macOS checks and release requirements still apply.

Each milestone is an independently verifiable outcome made of small coherent task commits. Proposed versions assume this order; if an independent milestone ships earlier or a block is split, assign the next unused minor version and update the plan. Patch releases do not change the milestone order.

| Order | Proposed tag | Functional block | New feature IDs | Depends on |
| --- | --- | --- | --- | --- |
| M1 | `v0.2.0` | Measurable macOS streaming and media controls | M1-F1–F3 (3) | Baseline QA for the affected media path |
| M2 | `v0.3.0` | Streaming under congestion and packet loss | M2-F1–F2 (2) | M1 metrics and controls |
| M3 | `v0.4.0` | Linux Wayland capture-to-playback | M3-F1–F4 (4) | Shared media contracts; Linux environment |
| M4 | `v0.5.0` | Linux X11 capture fallback | M4-F1 (1) | M3 encoder and Linux playback validation |
| M5 | `v0.6.0` | Bounded, protected signaling and invite access | M5-F1–F3 (3) | Existing signaling/session contracts |
| M6 | `v0.7.0` | Deployed direct/relay connectivity | M6-F1–F2 (2) | M5 authentication and deployment |
| M7 | `v0.8.0` | Installable distribution on supported platforms | M7-F1–F2 (2) | Required platform/network milestones |

Every block ends with the [full-project QA/version gate](docs/QA_CHECKLIST.md#full-project-qa-and-version-gate), even below five features. Review all checklist sections; unsupported future capabilities may be `N/A` with an explicit scope reason. Already supported scenarios remain required regression checks.

### M1 — Measurable macOS Streaming and Media Controls

M1-F1 is complete for two local clients on one Mac. Independent timing comparisons across machines are experimental and outside this release gate.

- [ ] **M1-F2:** Verify saved quality, FPS, resolution and bitrate presets across desktop restart and real capture/playback changes.
- [ ] **M1-F3:** Verify application audio isolation, unsupported sources, opt-out, restart and cleanup on macOS.

Acceptance requires local macOS permission, source, playback and preference checks plus video delay estimates, A/V skew and CPU under a stated load. Test preset/audio changes and lifecycle cleanup. Full-project QA is required before `v0.2.0`.

### M2 — Congestion and Packet-Loss Handling

- [ ] **M2-F1:** Network-aware frame pacing and a bounded congestion/drop policy, with deterministic overload/loss tests and lifecycle validation.
- [ ] **M2-F2:** Adaptive bitrate/quality driven by measured network feedback, with recovery, bounds, and user-setting behavior.

Acceptance: sustained loss/congestion/outage tests show measured latency, CPU, A/V skew, and recovery on actual media. The initial-keyframe-drop probe alone is insufficient. Full-project QA is required before `v0.3.0`.

### M3 — Linux Wayland Capture-to-Playback

- [ ] **M3-F1:** Portal ScreenCast session, user permission/source selection, cancellation, and resource cleanup.
- [ ] **M3-F2:** PipeWire video consumption using shared raw-frame contracts, with format/lifetime/backpressure handling.
- [ ] **M3-F3:** Linux audio capture/selection, timestamp handling, and opt-out behavior.
- [ ] **M3-F4:** Linux H.264 encoder compatible with the negotiated media path, including unsupported-codec errors and encoder lifecycle tests.

Acceptance: actual GNOME Wayland and KDE Wayland capture/video/audio reach the desktop WebView; H.264/Opus support, error handling, permissions, and stop/drop are verified. Full-project QA, including macOS regression checks, is required before `v0.4.0`.

### M4 — Linux X11 Media Fallback

- [ ] **M4-F1:** Actual X11 fallback media capture with source/audio selection, lifecycle cleanup, and reuse of the Linux encoder/playback path; `wmctrl` currently provides metadata only.

Acceptance: actual X11 capture-to-playback and unsupported-environment errors pass; rerun Wayland and macOS regressions. Full-project QA is required before `v0.5.0`.

### M5 — Protected Signaling and Invite Access

- [ ] **M5-F1:** Bounded production room/message/replay lifecycle, TTL, rate limits, and deployment observability, with abuse/cleanup tests.
- [ ] **M5-F2:** TLS signaling and corresponding client/deployment configuration; the current TCP server provides no HTTPS/WSS.
- [ ] **M5-F3:** Authenticated room access with invite code/link UX, expiry/rejection behavior, and documented access rules.

Acceptance: valid peers connect securely, unauthorized/expired invites and oversized/rate-limited traffic fail predictably, and rooms/resources are reclaimed. Rerun desktop/CLI signaling and media regressions. Full-project QA is required before `v0.6.0`.

### M6 — Deployed Direct and Relay Connectivity

- [ ] **M6-F1:** Documented/deployed STUN/TURN services and client configuration, including deployment defaults and operational diagnostics.
- [ ] **M6-F2:** Authenticated short-lived TURN credential issuance, expiry/refresh handling, and credential validation tests.

Acceptance: demonstrate STUN direct and TURN relay paths across different networks/restrictive NAT, selected-candidate diagnostics, connectivity loss/change/reconnect, and sustained congestion. Full-project QA is required before `v0.7.0`.

### M7 — Installable Distribution

- [ ] **M7-F1:** Linux bundle targets/configuration and a reproducible build/install workflow for the supported platforms.
- [ ] **M7-F2:** macOS signing/notarization and distribution/install validation.

Acceptance: build/install/launch packaged applications, verify permissions, actual capture/playback/audio, preferences, and stop/close cleanup on supported systems. Full-project QA is required before `v0.8.0`. After the required MVP scope and distribution QA are complete, assess `1.0.0` with documented supported behavior/API compatibility.

Detailed limitations: [capture](docs/MACOS_CAPTURE.md), [media](docs/MEDIA_PIPELINE.md), [viewer](docs/VIEWER_PLAYBACK.md), and [networking](docs/NETWORKING.md). A completed checklist document does not mean its checks have passed.
