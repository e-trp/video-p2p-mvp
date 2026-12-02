# Debian Container Checks

The `Debian 13 container / Rust and Tauri` GitHub Actions job runs on pushes and pull requests alongside the Ubuntu/macOS matrix. Its application checks execute inside Debian 13 (`trixie`), including the separate Tauri workspace. The same image and command can run locally with Docker Engine or Docker Desktop.

## Local Run

From the repository root, with Docker running:

```bash
docker build --pull -f ci/debian/Dockerfile -t video-p2p-debian-ci .
mkdir -p artifacts/debian
docker run --rm --init --shm-size=512m \
  --mount "type=bind,source=$PWD/artifacts/debian,target=/artifacts" \
  video-p2p-debian-ci
```

Use an empty artifacts directory for every run. Source files are copied into the image; the container only mounts the output directory, so Linux build artifacts and preferences cannot overwrite the checkout. Build context excludes both target directories, generated files and the Git directory. Registry/download caches and unrelated Docker images are preserved. The container runs for the duration of the checks and is removed afterward.

The default architecture follows the Docker engine: typically arm64 on Apple Silicon and amd64 on the hosted GitHub runner. To check amd64 explicitly on an arm64 host, add `--platform linux/amd64` to both `docker build` and `docker run`; this requires Docker emulation and can take substantially longer. A local arm64 pass does not establish a hosted amd64 pass.

## Coverage and Results

`scripts/check-debian.sh` stops on the first failed check and returns a nonzero exit code. It runs:

- Format validation and strict Clippy for both Rust workspaces.
- Root and desktop Rust tests, including root doctests and the playback/capture probe example tests.
- Node viewer lifecycle/probe-cleanup tests and portable Python native-runner/distribution tests.
- A linked Tauri executable with `gui-qa`, followed by real WebKitGTK startup in Xvfb, D-Bus and Openbox.

The desktop smoke reuses the existing `window-visibility` GUI scenario. Initial-render evidence records `webRtcAvailable`; the QA peer observer is guarded so a WebKitGTK build without WebRTC can still run shell checks. It verifies production IPC, the rendered initial state, restoration of a deliberately hidden window without changing the session, and absence of unhandled frontend errors. A zero exit code without a complete three-check PASS report is a failure. The runner uses isolated preferences, a 90-second application timeout and cleanup of its own process groups. It does not connect to a signaling service or capture user content.

Every command has a log under `/artifacts`, including environment/toolchain/WebKit versions and both resolved Cargo lockfiles. Desktop evidence is under `desktop-smoke/`. The EXIT handler cleans both workspaces on success or failure, saves cleanup logs, and writes `exit-code.txt`; a cleanup failure also fails the run. Do not override `CARGO_TARGET_DIR`, because cleanup is restricted to the container's repository-local targets.

GitHub uploads these files as `debian-13-checks`, including on test failure. Image-build errors appear in the build step and may occur before an artifact directory exists. Both Rust workspaces use tracked lockfiles. The Docker context includes the desktop lockfile explicitly, and all Clippy/test/build commands use `--locked`, including the first desktop command. A missing or stale lockfile fails the build instead of silently resolving a new dependency set. Update dependencies deliberately with Cargo, review the lockfile diff, and verify both workspaces on macOS and Debian before committing it. Rust stable and Node 22 images stay within the named Debian release; each run records resolved versions rather than claiming identical rolling dependencies forever.

## Scope

The initial-render check also reads the production Linux WebView's WebRTC and MediaStream settings and requires both enabled. Its separate `webRtcAvailable` value records JavaScript API availability; an engine built without WebRTC can accept the settings while still lacking the API. This regression verifies application configuration, not media support or Mac-to-Debian playback; see [BUG-028](BUGS.md#bug-028-debian-viewer-cannot-create-a-webrtc-peer).

This checks the Linux build and desktop shell under a virtual X11 display. It does not establish Linux media capture, H.264 encoding, decoded remote playback, Wayland/portal permissions, physical audio/GPU behavior, Debian package installation or signed distribution. Those remain open under M3/M4/M7 and the [QA checklist](QA_CHECKLIST.md). macOS ScreenCaptureKit and native browser probes run on macOS separately.

The image uses the [official Rust](https://github.com/rust-lang/docker-rust) and [Node](https://github.com/nodejs/docker-node) Debian images, with the [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux). Debian's release family is documented in the [Debian 13 release information](https://www.debian.org/releases/trixie/).

Local outcomes, failed setup attempts and the separate macOS regression gate are recorded in [Debian task QA](qa/debian-0.1.0-0e5967e.md).

The [BUG-031 dependency-resolution record](BUGS.md#bug-031-debian-ci-resolves-incompatible-tauri-macros) explains why the desktop lockfile is tracked: a fresh hosted build previously combined Tauri 2.11.6 with macros 2.8.0, whose generated menu code referenced a missing error variant. The committed graph preserves the previously tested Tauri 2.10.3 / macros 2.5.5 pair; this is a build reproducibility repair, not a Linux media fix.

December 2, 2026 verification of `f98a79e`: a fresh Debian 13 arm64 image passes every `check-debian.sh` step, including 3/3 actual GUI checks; both retained lockfiles are byte-identical to the source files. Logs, toolchain versions and cleanup results are in `artifacts/bug031-debian-20261202/`. The original failed hosted artifacts and local negative-control/macOS results are retained under `/private/tmp/video-p2p-ci-46609207849/`. Hosted amd64 acceptance of this repair remains NOT RUN; no push or dispatch was performed.
