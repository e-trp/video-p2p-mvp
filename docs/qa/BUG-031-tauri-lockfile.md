# BUG-031: Locked Desktop Dependencies

December 2, 2026; base `d816b9e`, untagged `0.1.0`, `BASE-DEV-WORKFLOW`. Fixing commit: `:/Track desktop dependencies for locked CI builds`.

The failed [hosted Debian job](https://github.com/e-trp/video-p2p-mvp/actions/runs/46609207849/job/142509777542) resolved Tauri 2.11.6 with macros 2.8.0, which generate the unavailable `UnexpectedMenuKind` error variant. Git and Docker excluded the desktop lockfile. The repair tracks the previously tested Tauri 2.10.3 / macros 2.5.5 graph, includes it in Docker, requires `--locked` in Debian and installer builds, and rejects either missing lockfile before distribution.

| Verification | Result |
| --- | --- |
| Missing-root/desktop-lock regression against original validator | Both cases fail as expected; repaired suite passes 10 tests |
| macOS format, strict Clippy, Rust tests/doctests in both workspaces, playback example tests, JS/Python tests, native extraction and probe builds | PASS; original checks 01–16 retained |
| WebKit/Chrome normal and keyframe-recovery playback | PASS; original check 17 plus resumed checks 18–20 verify pixels/PCM and cleanup |
| Fresh Debian 13 Docker image | PASS; full locked compilation/test/GUI run is in progress |
| Hosted amd64 acceptance of the repair | NOT RUN; no push or workflow dispatch |

Evidence: `/private/tmp/video-p2p-ci-46609207849/` (`macos-checks`, `macos-resumed-unrestricted`, `negative-control`, Docker logs and original hosted artifacts); local container results: `artifacts/bug031-debian-20261202/`. The resumed sandboxed browser attempts failed on local-listener `EPERM`; unrestricted runs pass without changing assertions. Both lockfiles retain their original SHA-256 values through local checks. Tauri CLI help confirms that arguments after `--` reach Cargo.

README and architecture remain accurate; Debian/distribution/installation guides, TODO and the checklist document the lockfile policy. Debian startup verification and final cleanup remain pending; this is not release or Linux media acceptance.
