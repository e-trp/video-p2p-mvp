# Desktop Installer Builds

The **Desktop installers** workflow builds development installers on demand:

| Artifact platform | Build environment | Installer |
| --- | --- | --- |
| `macos-arm64` | Native Apple Silicon, `macos-15` | `.dmg` |
| `macos-x86_64` | Native Intel, `macos-15-intel` | `.dmg` |
| `linux-amd64` | `rust:1-bookworm` on an amd64 runner | `.deb` |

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

The Linux platform override selects `deb` and declares mandatory runtime `Depends`: `wmctrl` for the X11 source catalog, WebKitGTK API 4.1 (>= 2.38), and `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good`, `gstreamer1.0-plugins-bad`, `gstreamer1.0-libav`, and `gstreamer1.0-nice`. These supply playback/audio conversion, RTP, WebRTC/DTLS/SRTP, H.264 decoding and ICE plugins, which are loaded dynamically and cannot be inferred from executable linkage alone. Tauri also adds GTK/WebKit runtime dependencies. Transitive libraries are resolved by APT; build tools and development headers are not application dependencies. Debian 12 is the build baseline to avoid imposing Debian 13's newer glibc requirement. Debian 12/13 and Ubuntu compatibility still require separate install/launch tests: the filename alone does not guarantee compatibility with every Debian derivative. The workflow checks Debian package architecture and the generated archive's mandatory dependency entries, then displays metadata/content. Missing entries, alternative-only dependencies and weakened configured version bounds fail the build. It does not install the package or exercise its GUI.

Linux capture and video encoding are absent, and Linux WebView playback is unvalidated. The tested system Debian 13 WebKitGTK lacks `RTCPeerConnection`. An isolated WebRTC-enabled engine decodes incoming video, but pixel/audio/lifecycle acceptance still fails or is blocked; see [the stream investigation](qa/BUG-028-mac-debian-stream.md). Installing GStreamer dependencies does not enable WebRTC code omitted from the engine. The diagnostic engine is not bundled or installed by this package. These are experimental desktop-shell packages, not Linux streaming acceptance. There is no Linux ARM package in this initial matrix.

Desktop installers do not include a running signaling service. Deploy/run `signaling-server` separately and configure its reachable address as described in [networking](NETWORKING.md).

## Installing a Debian Package

After checking the downloaded artifact and checksum, install from its directory with APT:

```bash
sudo apt update
sudo apt install ./VideoP2P_0.1.0_linux-amd64.deb
```

Use the filename of the downloaded version. APT resolves and installs the declared libraries/plugins, including with `--no-install-recommends`; unavailable dependencies make installation fail. `dpkg -i` alone does not download dependencies. An offline installation needs the complete dependency set available locally. No maintainer script runs a nested package manager or replaces system WebKit.

This completes runtime dependency installation, not streaming capability certification. On the tested Debian 13 engine, BUG-028 remains open even with all dependencies installed. See [BUG-030 closure](BUGS.md#bug-030-debian-package-omits-media-plugin-dependencies) for the actual package and APT checks.

## Draft GitHub Release

The default path never creates a tag or a Release. The optional **release_tag** input prepares a draft for an **existing QA-approved annotated tag**, such as `v0.2.0`, after the [full-project release gate](QA_CHECKLIST.md#full-project-qa-and-version-gate) passes. The current untagged `0.1.0` development baseline has not passed that gate; use artifacts now.

The prepare job resolves the selected source once, checks all first-party manifest/bundle versions and both required lockfiles, and rejects a missing, lightweight, mismatched-version or mismatched-commit tag. All three builds check out that exact commit. After all builds and cleanups succeed, a separate job downloads their artifacts, verifies their checksums and creates a **draft** Release with `gh release create --verify-tag --draft`. Only that job has `contents: write`; it uses GitHub's built-in token and needs no personal token. It never publishes automatically or replaces an existing Release/assets. A rerun for an existing Release fails instead of overwriting it; successful build artifacts remain downloadable.

Before enabling the tag path, the tagged source must contain this workflow and its scripts. Workflow validation checks tag identity/version; it does not independently certify the human QA record. Follow the repository's tagging policy, inspect all installers and update the draft notes with supported OS versions and the QA record before **Publish release**. Pushing a tag alone does not trigger this manual workflow.

## Local Packaging and Verification

Use a native machine with Rust, Python 3.11+, CMake, Tauri CLI `2.10.1` and the [platform prerequisites](INSTALLATION.md). For Debian, use the dependency list in [the workflow](../.github/workflows/distribution.yaml). Do not override `CARGO_TARGET_DIR` or `CARGO_BUILD_TARGET`; the helper verifies native architecture and uses repository-local targets.

```bash
# Select exactly one command for the native machine. Output must not already exist.
bash scripts/build-distribution.sh macos-arm64 artifacts/local-macos-arm64
bash scripts/build-distribution.sh macos-x86_64 artifacts/local-macos-x86_64
bash scripts/build-distribution.sh linux-amd64 artifacts/local-linux-amd64
```

The helper preserves the installer outside `target` but leaves build products for further checks. After all verification, run both `cargo clean` commands from [QA](QA_CHECKLIST.md#automated-checks).

Portable source/tag/integrity regressions:

```bash
python3 -B -m unittest discover -s scripts -p test_distribution.py
```

See [the task QA record](qa/distribution-0.1.0-2da6be6.md) for executed checks and unverified hosted/install scenarios. Official references: [Tauri GitHub distribution](https://v2.tauri.app/distribute/pipelines/github/), [Debian compatibility](https://v2.tauri.app/distribute/debian/), and [macOS signing](https://v2.tauri.app/distribute/sign/macos/).
