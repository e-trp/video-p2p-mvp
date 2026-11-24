# Desktop Distribution Workflow Verification

2026-11-23, base `2da6be6`, untagged `0.1.0`, with this task's distribution changes. User-requested M7-F1 implementation slice; M7 is incomplete and no feature/version/tag counter advances.

## Scope

Manual Actions builds target native macOS arm64/Intel and Debian 12 amd64. Default runs retain installers as artifacts. The optional release path requires an existing annotated version tag, exact source identity and matching first-party versions, and creates only a draft after all matrix builds and cleanups pass. No tag, push or Release is created during local verification.

## Verification

Exact command/exit-code records are retained under `/private/tmp/video-p2p-distribution-qa/checks/results.json` (initial gate) and `final-checks/results.json` (after the packaging-script correction).

- `actionlint 1.7.12 .github/workflows/distribution.yaml`: PASS; `bash -n scripts/build-distribution.sh`: PASS.
- `python3 -B -m unittest discover -s scripts -p test_distribution.py`: 8/8 PASS. Tests cover development/annotated-tag sources, missing/lightweight/wrong-commit tags, version/lockfile mismatches, invalid tag input, missing/empty/multiple installers, preservation of existing output, and hashes/lockfile retention for DMG and Debian fixtures. Fixture files are not real installers.
- Both workspaces' format/write/check and strict Clippy commands: PASS. Cargo emits existing manifest warnings (`capture-linux` unused on macOS, redundant desktop homepage); no Rust lint error occurs.
- All Rust tests/doctests and playback-probe example tests: PASS in the final gate. The initial root run fails the unchanged audio-selection test (69 passed / 1 failed), recorded as BUG-027. An exact single-test retry passes 1/1; the full root retry also passes. Neither retry establishes a repair.
- Node viewer/probe-cleanup tests, portable native-runner Python tests, permission-free native extraction and required probe builds: PASS.
- All four browser modes pass in the initial gate. In the final gate, Chrome normal/recovery pass, while both WKWebView commands decode video/PCM successfully and then fail cleanup with `kill EPERM` (BUG-025). This is not a fully passing mandatory gate; original failures remain recorded.
- Subsequent individual WKWebView normal/recovery retries both pass, including cleanup (`wk-retry.log`, `wk-recovery-retry.log`). No matching probe host/signaling/scratch processes remain in the subsequent process listing. These retries do not close BUG-025.
- Real native `bash scripts/build-distribution.sh macos-arm64 /private/tmp/video-p2p-distribution-qa/installers`: PASS after correction. The first attempt built the DMG but failed signature inspection because Tauri removes the intermediate `.app` when only `dmg` is requested. The final script requests `app,dmg`; `codesign --verify --deep --strict`, native architecture assertion and `hdiutil verify` all pass. The actual installer, compiler/source metadata and both lockfiles are retained outside Cargo targets. `shasum -a 256 -c SHA256SUMS-macos-arm64.txt` verifies all four files. The locally built tree is explicitly recorded as dirty relative to base `2da6be6`.
- Debian amd64 packaging validation is in progress in a local Debian 12 Docker image under emulation; the host is arm64. Docker Desktop was initially stopped and was started for this check. This is separate from unrun GitHub-hosted acceptance.

## Outstanding Acceptance

- Hosted three-platform execution: NOT RUN; this workflow has not been pushed.
- Real GitHub draft creation/duplicate rejection: NOT RUN; no QA-approved release tag exists. Local tests cover tag rejection and installer integrity without contacting GitHub.
- Clean-system installation, launch, permission transitions and actual playback on macOS Intel/Apple Silicon and Debian/Ubuntu: NOT RUN. Linux media implementation/WebRTC support remains incomplete.
- Developer ID signing/notarization: outside this implementation slice; M7-F2 remains open.
- Full-project release QA: incomplete; BUG-023/BUG-025/BUG-027 remain unresolved. Development packaging does not override the release gate.

README, TODO, installation, distribution and QA guides are updated. The previously downloaded hosted Debian CI result is recorded in TODO/BUG-026 to remove a stale unperformed-acceptance statement; that job checks the GUI shell, not installers. Architecture and current bug entries were reviewed; no application/media boundary changes are made by the packaging workflow. Icon generation changed the binary ICNS container during packaging; the original tracked icon was restored to exclude unrelated generated changes.
