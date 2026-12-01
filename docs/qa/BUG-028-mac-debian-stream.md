# BUG-028: Mac-to-Debian Stream Investigation

2026-11-26, source base `94bd069`; the prior installed/rebuilt Debian evidence was committed as `82f2eda`. Updated December 1 with the completed diagnostic build and failed playback acceptance below. This record does not claim completed remote playback or a release pass.

## November 26 Prerequisites and Blocker

- Debian remains 13.8 amd64 with WebKitGTK `2.54.3-1~deb13u1`. The source snapshot and preserved app/server binaries are under `/home/evgeniy/video-p2p-mvp-qa-94bd069`.
- The retained project signaling server listens at `10.38.6.58:17000`.
- The system WebKit capability probe reports WebGL true, MediaStream available, H.264/Opus `canPlayType` values `probably`, and `RTCPeerConnection` undefined despite both native media/WebRTC settings being true.
- GStreamer initially has `webrtcbin`, DTLS/SRTP, H.264 depay/parser/decoder, and Opus decoding, but no `nicesrc`/`nicesink`. Installing `gstreamer1.0-nice` and `gstreamer1.0-tools` repairs that missing plugin. The repeated WebKit API result remains undefined.
- Installed Chrome independently exposes `RTCPeerConnection`; this capability check is not streaming acceptance and does not establish a VideoP2P desktop fix.
- The installed macOS application `/Applications/VideoP2P.app` reports Screen Recording granted. It selects the owned `Mac Debian Source - VideoP2P Capture QA` animated window (`macos-window-3535`), enables host polling, disables audio for the initial video check, and reaches native capture `running` with TCP signaling connected. Raw capture input is observed; there is no decoded Debian result yet.

## Engine source evidence and isolated build

[WebKit bug 321290](https://bugs.webkit.org/show_bug.cgi?id=321290) describes disabling the unstable GStreamer WebRTC backend by default for the 2.54 branch. [Pull request 71148](https://github.com/WebKit/WebKit/pull/71148) sets `ENABLE_WEB_RTC` to OFF for GTK/WPE. The exact source archive downloaded through Debian APT is `webkit2gtk_2.54.3.orig.tar.xz`; the matching Debian packaging archive is `webkit2gtk_2.54.3-1~deb13u1.debian.tar.xz`. Source and packaging inspection confirm this default and no Debian override. WebGL is unrelated to this observed API absence.

The private source/build/runtime directories are under `/home/evgeniy/video-p2p-webkit-qa`. System WebKit is preserved. Build prerequisites come from `apt-get build-dep --no-install-recommends webkit2gtk`; LLD is also installed. Only the GStreamer bad-plugin development archive is extracted privately to provide WebRTC headers and linker metadata without installing unrelated OpenCV development dependencies. Its private pkg-config prefix is adjusted, and development linker symlinks point to matching existing system runtime libraries.

Configuration uses GTK3, Release with `-O1 -DNDEBUG`, `ENABLE_WEB_RTC=ON`, `USE_GSTREAMER_WEBRTC=ON`, and `USE_LIBRICE=OFF` (the installed libnice backend). The initial configuration request fails because librice is unavailable; the libnice configuration succeeds. Documentation, introspection, MiniBrowser, API/layout tests and WebDriver are disabled for this diagnostic runtime. The WebKit process sandbox remains enabled. Compilation initially uses two jobs to limit memory pressure.

## November 26 Evidence and Incomplete Acceptance

- Debian: `/tmp/video-p2p-mac-debian-20261126/`, including before/after capability JSON, package-install logs, source-download logs, configuration attempts and the current build log.
- Mac: `/private/tmp/video-p2p-mac-debian-20261126/`, including the owned source fixture, original session-preference backup, UI control helper and `mac-host-start.txt`.
- No password is written into those evidence directories.

The remaining checks are a completed private engine build, API availability in the actual Tauri viewer, actual moving captured video across the two machines, and Stop/reconnect behavior. Audio acceptance is separate from the initial silent-window check. No source change or runtime workaround alone closes BUG-028.

## November 30 evidence and December 1 recheck

The private WebKitGTK 2.54.3 build completed and was installed only under the private runtime prefix. Its independent probe exposes `RTCPeerConnection=function`; the unchanged system engine reports `undefined`. Current application source `fcd9acb` was built with `gui-qa` in `/home/evgeniy/video-p2p-qa-fcd9acb`; its retained executable is `bin/desktop-app-gui-qa`. Launching it with `LD_LIBRARY_PATH=/home/evgeniy/video-p2p-webkit-qa/runtime/lib` selects the diagnostic engine. The system libraries are preserved.

The November 30 native-viewer reports show connected direct ICE, increasing decoded/element frame counters (415 and 546 reported decoded frames at the failure snapshots), but `videoWidth=0` and `videoHeight=0`. Both 20-second pixel checks fail. Audio and sound controls fail their video prerequisite; Stop fails the same scenario's missing captured-track prerequisite. The user reports seeing an image on Debian during that session. That observation is retained separately from automated pixel/audio acceptance.

On December 1, the coordinated repeat starts the retained granted Mac QA host and owned animated tone fixture first, waits for `Native host ready`, then starts the Debian native-viewer. The viewer connects and reports 530 decoded frames, yet both element dimensions remain zero; the pixel check fails again. Audio, sound controls and viewer Stop remain unverified due to those prerequisites. The Mac host report passes, including publication without diagnostic polling and Stop releasing capture/publication. No media assertion was weakened. The private engine's failure to expose usable dimensions versus an independent rendering/API defect still needs investigation; counters do not establish pixel output or decoded audio.

Two earlier December 1 attempts were not coordinated: the sandboxed Mac fixture failed to launch, then a late host overlapped the viewer deadline; a subsequent viewer rejoined the existing peer without rebuilding the host. Their reports are preserved but do not establish reconnect behavior. The final coordinated run is the reproduction above.

Evidence: local `/private/tmp/video-p2p-deps-20261201/viewer.json`, `remote-rechecks.jsons`, `stream.log`, and `/private/tmp/video-p2p-bug028-20261130/dec01-coordinated/`; Debian `/tmp/video-p2p-deps-20261201/` and `/tmp/video-p2p-bug028-20261130/dec01-coordinated/`. BUG-028 remains INVESTIGATING. Packaging the ordinary GStreamer prerequisites is tracked separately as BUG-030; it does not distribute the private engine or close this playback investigation.
