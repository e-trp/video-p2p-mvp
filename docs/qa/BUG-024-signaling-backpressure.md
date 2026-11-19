# BUG-024: Signaling Backpressure

2026-11-19, base `ba85806`, untagged `0.1.0`, macOS arm64. This is a client signaling fix discovered while investigating negotiation; no evidence establishes it as the cause of BUG-023.

## Reproduction and repair

The client changes its TCP socket to nonblocking after JOIN, but previously called `write_all` without retaining a partial-write offset. A paused peer can accept a prefix of an SDP envelope and then return `WouldBlock`. The remainder was discarded; a later ICE envelope could be appended to the unfinished SDP line.

A real local socket regression sends a 240,000-byte SDP payload with escaped newlines while the server is not reading, then sends ICE. Before the change, it fails with `Resource temporarily unavailable (os error 35)`; `/private/tmp/video-p2p-bug024/before.log` preserves the result. The same test now verifies byte-for-byte delivery of both encoded envelopes, in order, while inbound events remain readable under outgoing backpressure.

The client retains unsent bytes and resumes from their exact offset on send/poll. The queue permits at most 1,048,576 pending encoded bytes; overflow and terminal socket errors reject later sends and polls. This prevents continuing a corrupted byte stream. Successful send means locally accepted, not server acknowledgement. Polling is still required; no background signaling thread, wire-format change, dependency or public API is introduced. The server's unbounded input/replay behavior remains separate M5 work.

## Verification

Four new regressions cover partial SDP/ICE ordering and bidirectional progress, the exact byte limit and oversized envelope, cumulative pending output, and a peer closing during a partial send. Existing EOF, fragmented-input and server-error tests remain unchanged.

A standalone Rust harness imports the actual protocol/signaling source files. The focused unrestricted run passes all 15 protocol/signaling tests. The initial sandbox run passes 14 but blocks the existing TCP bind test with `Operation not permitted`; the unrestricted rerun passes that same test. This is an environment restriction, not a product failure.

All 19 mandatory and supplemental commands pass. Exact commands, exit codes and logs are retained in `/private/tmp/video-p2p-bug024/checks/`.

| Command | Result |
| --- | --- |
| `cargo fmt --all` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASS |
| `cargo fmt --all -- --check` | PASS |
| `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml -- --check` | PASS |
| `cargo clippy --all-targets --all-features -- -D warnings` | PASS |
| `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | PASS |
| `cargo test --all --all-features` | PASS |
| `cargo test -p app-core --example playback_probe --all-features` | PASS |
| `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features` | PASS |
| `node --test apps/desktop/tests/viewer-player.test.mjs` | PASS |
| `node --test scripts/probe-cleanup.test.mjs` | PASS |
| `python3 -B -m unittest discover -s scripts -p test_native_desktop_runner.py` | PASS |
| `sh scripts/test-macos-capture.sh` | PASS |
| `cargo build -p signaling-server` | PASS |
| `cargo build -p app-core --example playback_probe` | PASS |
| `node scripts/test-viewer-playback.mjs` | PASS |
| `node scripts/test-viewer-playback.mjs --keyframe-recovery` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome` | PASS |
| `node scripts/test-viewer-playback.mjs --chrome --keyframe-recovery` | PASS |

README, architecture and QA checklist were reviewed and remain accurate for this client-only fix. The networking guide documents queue semantics and limits; TODO links this regression. No version/tag or feature-counter increment is warranted. BUG-023 and broader device/network/release QA remain open.

Final diff/whitespace review passes, with 173 relative links/anchors and six shell blocks checked. Tracked text contains no Cyrillic prose. After the gate and owned probes finished, `cargo clean` removed 8,569 files (1.8 GiB); desktop workspace cleanup removed 10,469 files (2.5 GiB). Logs remain outside both target directories.

Fixing commit: `afae23a`. Bug closure is a record-only follow-up to the tested tree.
