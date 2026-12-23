# Desktop Installer Builds

The **Desktop installers** workflow builds development installers on demand:

| Artifact platform | Build environment | Installer |
| --- | --- | --- |
| `macos-arm64` | Native Apple Silicon, `macos-15` | `.dmg` |
| `macos-x86_64` | Native Intel, `macos-15-intel` | `.dmg` |
| `linux-amd64` | `rust:1-trixie` on an amd64 runner | `.deb` |

The workflow uses Tauri CLI `2.10.1`. Rust stable and OS packages can change between builds; the resolved Cargo lockfiles, compiler version, source commit and build host are retained. This is a repeatable build procedure, not a claim of bit-for-bit reproducibility. Both Rust workspaces have committed lockfiles, checked for first-party version consistency before building. Missing lockfiles fail validation. Installer builds pass `--locked` to Cargo through Tauri so CI uses the reviewed dependency graph on each platform.

## Build and Download

After the workflow is pushed to the default branch:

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

The Linux platform override selects `deb` and declares mandatory runtime `Depends`: `wmctrl` for the X11 source catalog, WebKitGTK API 4.1 (>= 2.38), and `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good`, `gstreamer1.0-plugins-bad`, `gstreamer1.0-libav`, and `gstreamer1.0-nice`. These supply playback/audio conversion, RTP, WebRTC/DTLS/SRTP, H.264 decoding and ICE plugins, which are loaded dynamically and cannot be inferred from executable linkage alone. Tauri also adds GTK/WebKit runtime dependencies. Transitive libraries are resolved by APT; build tools and development headers are not application dependencies. Debian 13 amd64 is now the build baseline for the private WebKit runtime. This raises the runtime baseline from the former Debian 12 build; Debian 12 and Ubuntu are not supported by this package without separate builds and verification. Existing session preferences retain the same format and location. The workflow checks Debian package architecture and the generated archive's mandatory dependency entries, then displays metadata/content. Missing entries, alternative-only dependencies and weakened configured version bounds fail the build. The workflow additionally extracts the final archive and verifies that its own WebKit and JavaScriptCore libraries are loaded, constructs a WebRTC peer, and requires H.264/Opus in its offer under Xvfb. A missing runtime or missing API fails the job before installer upload. This capability gate does not replace decoded media acceptance.

Linux packages include a private GTK3 WebKitGTK 2.54.3 built with WebRTC enabled, its helper processes, and the matching source archive and build script. `scripts/build-linux-webkit.sh` verifies the pinned upstream source SHA-256; CI caches only the installed runtime and source. `scripts/bundle-linux-webkit.py` installs them under `/usr/lib/video-p2p/webkit`, relocates the application binary beside them, and generates a launcher that selects the private libraries and sets paths for the helpers and injected bundle. System WebKit is preserved. `dpkg-shlibdeps` derives the additional runtime dependencies from every packaged ELF. The source archive, including upstream license notices, is under `/usr/share/doc/video-p2p/webkit`.

**Known startup failure** — The tested Release runtime resolves its helper executables relative to the compiled install prefix. The launcher’s `WEBKIT_EXEC_PATH` does not override this path. An extracted-archive check on the builder can find the original helpers even when a clean installation would fail. Verify startup on a machine without the build tree and confirm that both `WebKitNetworkProcess` and `WebKitWebProcess` run from `/usr/lib/video-p2p/webkit/libexec/webkit2gtk-4.1`. Record a missing helper as [BUG-034](BUGS.md#bug-034-debian-webkit-helpers-depend-on-the-build-directory) before attempting playback.

The Debian 13 system WebKitGTK builds tested under [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer) lacked `RTCPeerConnection`. Installing GStreamer packages alone cannot add the missing engine code. Run the [Debian viewer check](QA_CHECKLIST.md#debian-viewer-reconnect) against the packaged launcher to test playback and reconnect.

Desktop installers do not include a running signaling service. Deploy/run `signaling-server` separately and configure its reachable address as described in [networking](NETWORKING.md).

## Installing a Debian Package

After checking the downloaded artifact and checksum, install from its directory with APT:

```bash
sudo apt update
sudo apt install ./VideoP2P_0.1.0_linux-amd64.deb
```

Use the filename of the downloaded version. APT resolves and installs the declared libraries/plugins, including with `--no-install-recommends`; unavailable dependencies make installation fail. `dpkg -i` alone does not download dependencies. An offline installation needs the complete dependency set available locally. No maintainer script runs a nested package manager or replaces system WebKit.

This installs the private engine and its runtime dependencies. Use the launcher `/usr/bin/desktop-app` or the desktop entry; launching `/usr/lib/video-p2p/desktop-app` directly bypasses engine selection. Source builds still use system WebKit unless explicitly launched with the private runtime. Installation is separate from full streaming certification. See [BUG-030 closure](BUGS.md#bug-030-debian-package-omits-media-plugin-dependencies) for the actual package and APT checks.

## Draft GitHub Release

The default path never creates a tag or a Release. The optional **release_tag** input prepares a draft for an **existing QA-approved annotated tag**, such as `v0.2.0`, after the [full-project release gate](QA_CHECKLIST.md#full-project-qa-and-version-gate) passes. The current untagged `0.1.0` development baseline has not passed that gate; use artifacts now.

The prepare job resolves the selected source once, checks all first-party manifest/bundle versions and both required lockfiles, and rejects a missing, lightweight, mismatched-version or mismatched-commit tag. All three builds check out that exact commit. After all builds and cleanups succeed, a separate job downloads their artifacts, verifies their checksums and creates a **draft** Release with `gh release create --verify-tag --draft`. Only that job has `contents: write`; it uses GitHub's built-in token and needs no personal token. It never publishes automatically or replaces an existing Release/assets. A rerun for an existing Release fails instead of overwriting it; successful build artifacts remain downloadable.

Before enabling the tag path, the tagged source must contain this workflow and its scripts. Workflow validation checks tag identity/version; it does not independently certify the human QA record. Follow the repository's tagging policy, inspect all installers and update the draft notes with supported OS versions and the QA record before **Publish release**. Pushing a tag alone does not trigger this manual workflow.

## Local Packaging and Verification

Use a native machine with Rust, Python 3.11+, CMake, Tauri CLI `2.10.1` and the [platform prerequisites](INSTALLATION.md). For Debian 13, use the application and WebKit build dependency commands in [the workflow](../.github/workflows/distribution.yaml). The first WebKit build is substantial; the workflow allows up to six hours. Runtime updates require a new pinned source/hash, rebuilt cache and media verification. Do not override `CARGO_TARGET_DIR` or `CARGO_BUILD_TARGET`; the helper verifies native architecture and uses repository-local targets.

```bash
# Select exactly one command for the native machine. Output must not already exist.
bash scripts/build-distribution.sh macos-arm64 artifacts/local-macos-arm64
bash scripts/build-distribution.sh macos-x86_64 artifacts/local-macos-x86_64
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
