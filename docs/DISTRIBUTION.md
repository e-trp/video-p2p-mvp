# Desktop Installer Builds

The [Desktop installers workflow](../.github/workflows/distribution.yaml) separates development artifacts, GitHub Releases and GitHub Packages.

| Trigger | Result |
| --- | --- |
| Pull request to protected `master` | Ubuntu and Debian must pass on the current base. macOS still runs and is [temporarily optional for merging](BUGS.md#bug-043-macos-runner-capacity-blocks-merges). |
| Merge into `master` | Actions artifacts for both macOS installers and the Linux amd64 signaling server. No publication. |
| Manual run with blank `release_tag` | The same artifacts plus a Debian installer and clean installation check. |
| Push an approved `v*` tag or supply it to the manual run | Full builds, Rust CI for that commit, checksums and a draft GitHub Release. |
| Maintainer publishes the Release | Build and test a versioned server image from the released binary, then push to GHCR. |

The full installer matrix includes the following platforms.

| Artifact platform | Build environment | Installer |
| --- | --- | --- |
| `macos-arm64` | Native Apple Silicon, `macos-15` | `.dmg` |
| `macos-x86_64` | Native Intel, `macos-15-intel` | `.dmg` |
| `linux-amd64` | `rust:1-trixie` on an amd64 runner | `.deb` |

The workflow uses Tauri CLI `2.10.1`. Rust stable and OS packages can change between builds; the resolved Cargo lockfiles, compiler version, source commit and build host are retained. This is a repeatable build procedure, not a claim of bit-for-bit reproducibility. Both Rust workspaces have committed lockfiles, checked for first-party version consistency before building. Missing lockfiles fail validation. Installer builds pass `--locked` to Cargo through Tauri so CI uses the reviewed dependency graph on each platform.

## Build and Download

For a full development build, including the expensive WebKit compilation, use the following procedure.

1. Open **Actions → Desktop installers → Run workflow**.
2. Choose the branch. Leave **release_tag** empty for development builds.
3. Open the completed run and download the `installer-<platform>-<commit>` artifact.
4. Extract the artifact ZIP to obtain the actual `.dmg` or `.deb` installer.

With authenticated GitHub CLI:

```bash
gh workflow run distribution.yaml --repo e-trp/video-p2p-mvp --ref master
gh run list --repo e-trp/video-p2p-mvp --workflow distribution.yaml
# Replace RUN_ID with the run's numeric ID.
gh run download RUN_ID --repo e-trp/video-p2p-mvp --dir artifacts/downloaded
```

Each platform artifact contains its installer, `build-<platform>.json`, both resolved Cargo lockfiles, and `SHA256SUMS-<platform>.txt`. Metadata distinguishes a dirty local source tree from an exact commit. Installer artifacts are uploaded only after successful bundling/inspection; `distribution-logs-*` retains build/cleanup output even on failure. Retention is 30 days. Both Cargo workspaces are cleaned after artifact upload, including on failure; cleanup failure makes the job fail.

From inside the extracted platform directory, verify its files:

```bash
# macOS Apple Silicon; use macos-x86_64 for Intel.
shasum -a 256 -c SHA256SUMS-macos-arm64.txt
# Debian/Ubuntu.
sha256sum -c SHA256SUMS-linux-amd64.txt
```

## Platform Scope

macOS installers use an ad-hoc signature (`APPLE_SIGNING_IDENTITY=-`) and are **not notarized**. The script checks the application signature, executable architecture and disk image integrity. These checks do not establish installation, Screen Recording permissions or media playback. Gatekeeper can require explicit approval in Privacy & Security. Developer ID signing/notarization remains M7-F2; no Apple credentials are required by this workflow.

The Linux platform override selects `deb` and declares mandatory runtime `Depends`: `wmctrl` for the X11 source catalog, WebKitGTK API 4.1 (>= 2.38), and `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good`, `gstreamer1.0-plugins-bad`, `gstreamer1.0-libav`, and `gstreamer1.0-nice`. These supply playback/audio conversion, RTP, WebRTC/DTLS/SRTP, H.264 decoding and ICE plugins, which are loaded dynamically and cannot be inferred from executable linkage alone. Tauri also adds GTK/WebKit runtime dependencies. Transitive libraries are resolved by APT; build tools and development headers are not application dependencies. Debian 13 amd64 is now the build baseline for the private WebKit runtime. This raises the runtime baseline from the former Debian 12 build; Debian 12 and Ubuntu are not supported by this package without separate builds and verification. Existing session preferences retain the same format and location. The workflow checks Debian package architecture and the generated archive's mandatory dependency entries, then displays metadata/content. Missing entries, alternative-only dependencies and weakened configured version bounds fail the build. After upload, a separate job installs the checksummed archive with APT in a fresh Debian 13 container. It checks mapped WebKit and JavaScriptCore libraries, both running helpers and an H.264/Opus WebRTC offer under Xvfb. A failed installation check blocks draft creation even if the build artifact is available. This capability gate does not replace decoded media acceptance.

Linux packages include a private GTK3 WebKitGTK 2.54.3 built with WebRTC enabled, its helper processes, and the matching source archive and build script. `scripts/build-linux-webkit.sh` verifies the pinned upstream source SHA-256; CI caches only the installed runtime and source. `scripts/bundle-linux-webkit.py` installs them under `/usr/lib/video-p2p/webkit`, relocates the application binary beside them, and generates a launcher that selects the private libraries and sets paths for the helpers and injected bundle. System WebKit is preserved. `dpkg-shlibdeps` derives the additional runtime dependencies from every packaged ELF. The source archive, including upstream license notices, is under `/usr/share/doc/video-p2p/webkit`.

Desktop installers do not include a running signaling service. Deploy/run `signaling-server` separately and configure its reachable address as described in [networking](NETWORKING.md).

## Installed Debian Checks

For [BUG-034](BUGS.md#bug-034-debian-webkit-helpers-depend-on-the-build-directory), CMake uses the final prefix `/usr/lib/video-p2p/webkit` and stages installation with `DESTDIR`. Old caches with a temporary prefix are rejected. Release WebKit resolves helper executables using the compiled path. Run the following check on a clean Debian 13 test system after installing the package. Verify the actual desktop launcher separately without the build tree or compatibility links.

```bash
sudo apt install python3-gi gir1.2-webkit2-4.1 xvfb xauth dbus-x11
xvfb-run -a dbus-run-session -- python3 -I scripts/test-linux-webkit.py /usr/lib/video-p2p/webkit
```

In a fresh container run the probe as a child process with a D-Bus session and Xvfb. Use `docker run --init` or `docker exec` to avoid running `xvfb-run` as PID 1. Expect `success`, `h264` and `opus` to be true and `webkit_version` to match the private engine.

For a separate launcher check, install the package in a clean Debian 13 desktop session. For headless testing install Openbox, Xvfb, xauth and dbus-x11, then use an Xvfb display with a session bus and start Openbox. Wait for `wmctrl -m` to identify the window manager before starting `/usr/bin/desktop-app`. Check the following while the application is open.

1. Confirm `wmctrl -lp` shows **Video P2P MVP** with the application's PID.
2. Run `readlink /proc/[0-9]*/exe` as the application user in the isolated session. Expect `WebKitNetworkProcess` and `WebKitWebProcess` under `/usr/lib/video-p2p/webkit/libexec/webkit2gtk-4.1/`. Check the application's `/proc/PID/maps` for `libwebkit2gtk-4.1.so.0` under the private library directory.
3. Close the application. In a disposable test environment, remove `video-p2p` with APT. Confirm the launcher and private runtime are gone and the system WebKit library remains.

The Debian 13 system WebKitGTK builds tested under [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer) lacked `RTCPeerConnection`. Installing GStreamer packages alone cannot add the missing engine code. Run the [Debian viewer check](QA_CHECKLIST.md#debian-viewer-reconnect) against the packaged launcher to test playback and reconnect.

## Installing a Debian Package

After checking the downloaded artifact and checksum, install from its directory with APT:

```bash
sudo apt update
sudo apt install ./VideoP2P_0.1.0_linux-amd64.deb
```

Use the filename of the downloaded version. APT resolves and installs the declared libraries/plugins, including with `--no-install-recommends`; unavailable dependencies make installation fail. `dpkg -i` alone does not download dependencies. An offline installation needs the complete dependency set available locally. No maintainer script runs a nested package manager or replaces system WebKit.

This installs the private engine and its runtime dependencies. Use the launcher `/usr/bin/desktop-app` or the desktop entry; launching `/usr/lib/video-p2p/desktop-app` directly bypasses engine selection. Source builds still use system WebKit unless explicitly launched with the private runtime. Installation is separate from full streaming certification. See [BUG-030 closure](BUGS.md#bug-030-debian-package-omits-media-plugin-dependencies) for the actual package and APT checks.

## Draft GitHub Release

Only an existing, QA-approved annotated tag may produce a draft. The untagged `0.1.0` baseline still has open [release checks](QA_CHECKLIST.md#full-project-qa-and-version-gate). The workflow never creates tags or certifies manual QA. Use the repository version policy for releases. The validator also understands `vX.Y.Z-alpha.N` and `vX.Y.Z-beta.N` with a positive sequence number for any separately approved preview. Both mark the draft as a pre-release and disable Latest. The full version appears in manifests, lockfiles and Tauri version. The macOS bundle build number stays numeric. Debian uses `~alpha.N` or `~beta.N` internally for correct upgrade order.

The prepare job resolves one commit, validates versions and rejects missing, lightweight, mismatched or misplaced tags. All jobs use that commit. The draft job requires the complete file set, exact checksums, clean installer sources and matching tag, commit and platform metadata. It alone gets `contents: write`. It runs `gh release create --verify-tag --draft` and refuses to replace an existing release. Inspect assets, add QA evidence and platform limitations, and use **Publish release** only when authorized.

## GitHub Packages

The [image workflow](../.github/workflows/signaling-image.yaml) runs when a maintainer publishes a release or pre-release. It checks the release channel, downloads `signaling-server_linux-amd64`, `build-server.json` and `SHA256SUMS-server.txt`, verifies source and integrity and runs a two-client pairing and SDP relay test. It uses the built-in token with `packages: write` to push `ghcr.io/e-trp/signaling-server:VERSION` without the leading `v`. The workflow leaves `latest` untouched and rejects an existing version. The image links to this repository through its OCI source label. After first publication, verify the repository link and visibility in **Packages → signaling-server → Package settings**. Public repository visibility does not guarantee anonymous image pulls.

For a local test with Docker, use the following commands from the repository root. The build targets the Docker host architecture. Hosted release artifacts require Linux amd64. No registry login is needed for this test.

```bash
docker build -f ci/signaling/build.Dockerfile --output type=local,dest=artifacts/server .
bash scripts/build-signaling-image.sh artifacts/server/signaling-server video-p2p-check
docker run --rm --read-only --cap-drop=ALL -p 127.0.0.1:7000:7000 video-p2p-check
```

For a published version, replace `video-p2p-check` in the last command with the versioned GHCR image. Signaling is unauthenticated. Keep it on loopback or use a trusted network. See [networking](NETWORKING.md).

## Local Packaging and Verification

Use a native machine with Rust, Python 3.11+, CMake, Tauri CLI `2.10.1` and the [platform prerequisites](INSTALLATION.md). For Debian 13, use the application and WebKit build dependency commands in [the workflow](../.github/workflows/distribution.yaml). The workflow allows up to six hours for the installer build. Runtime updates require a new pinned source/hash, rebuilt cache and media verification. Leave `CARGO_TARGET_DIR` and `CARGO_BUILD_TARGET` unset so the helper can verify native architecture and use repository-local targets.

To reproduce the [BUG-042 configuration check](BUGS.md#bug-042-debian-webkit-configuration-requires-libbacktrace) on Debian 13 amd64, use a fresh directory without a previous build or runtime. The script verifies the source checksum, runs CMake and checks the generated `build/cmakeconfig.h`. Expect GTK3 and GStreamer WebRTC enabled with optional libbacktrace diagnostics disabled. This check stops before compilation and creates no runtime.

```bash
bash scripts/build-linux-webkit.sh artifacts/webkit-check --configure-only
```

For a complete installer, select the command for the native macOS architecture or run both Linux commands. The installer output directory must be new.

```bash
# macOS
bash scripts/build-distribution.sh macos-arm64 artifacts/local-macos-arm64
bash scripts/build-distribution.sh macos-x86_64 artifacts/local-macos-x86_64
# Debian 13 amd64
bash scripts/build-linux-webkit.sh artifacts/webkit
VIDEO_P2P_WEBKIT_RUNTIME=artifacts/webkit/runtime \
VIDEO_P2P_WEBKIT_SOURCE=artifacts/webkit/webkitgtk-2.54.3.tar.xz \
  bash scripts/build-distribution.sh linux-amd64 artifacts/local-linux-amd64
```

The helper preserves the installer outside `target` but leaves build products for further checks. After all verification, run both `cargo clean` commands from [QA](QA_CHECKLIST.md#automated-checks).

On December 23 the arm64 development build at `51c0b08` needed [manual DMG completion](BUGS.md#bug-041-macos-dmg-packaging-stops-before-compression). The signed app matched the copy on the writable image. After identifying that image by its exact path in `hdiutil info`, the operator detached its volume and used `hdiutil convert` with `-format UDZO` to produce the final DMG. `hdiutil verify`, read-only remount, comparison with the signed app, the Applications link, strict signature and collected SHA-256 checks passed. Installed playback and release acceptance remain open.

Portable source/tag/integrity regressions:

```bash
python3 -B -m unittest discover -s scripts -p test_distribution.py
python3 -B -m unittest discover -s scripts -p test_linux_runtime.py
```

For hosted builds and installation acceptance, follow the [packaged release checklist](QA_CHECKLIST.md#packaged-release--manual). See also [Tauri GitHub distribution](https://v2.tauri.app/distribute/pipelines/github/), [Debian compatibility](https://v2.tauri.app/distribute/debian/), and [macOS signing](https://v2.tauri.app/distribute/sign/macos/).
