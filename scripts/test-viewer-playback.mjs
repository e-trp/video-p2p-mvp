// Real Rust host + TCP signaling + SessionManager bridge + WebView/Chrome decoding.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer, createConnection } from "node:net";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { removeProbeScratch, stopProbeChild } from "./probe-cleanup.mjs";
import { probeEnvironmentSnapshot, probeErrorDetails, probeProcessSnapshot, saveProbeFailure } from "./probe-diagnostics.mjs";

if (process.platform !== "darwin") throw new Error("The synthetic VideoToolbox host requires macOS");
const root = resolve(import.meta.dirname, "..");
const chromeMode = process.argv.includes("--chrome") || process.env.VIEWER_TEST_BROWSER === "chrome";
const stalledGathering = process.argv.includes("--stalled-gathering");
const recoveryMode = process.argv.includes("--keyframe-recovery");
const signalingDisconnectMode = process.argv.includes("--signaling-disconnect");
const clockSyncMode = process.argv.includes("--clock-sync");
const browserStartupDelayMs = Number(process.env.VIEWER_TEST_BROWSER_STARTUP_DELAY_MS ?? 0);
if (!Number.isSafeInteger(browserStartupDelayMs) || browserStartupDelayMs < 0 || browserStartupDelayMs > 60000) {
  throw new Error("VIEWER_TEST_BROWSER_STARTUP_DELAY_MS must be an integer between 0 and 60000");
}
const scratch = await mkdtemp(resolve(tmpdir(), "video-p2p-playback-"));
const children = [];
let logs = "";
let httpServer;
let signalingProxy;
let proxyClient;
let proxyUpstream;
let hostReport = null;
let host;
let result;
let browser;
let browserSocket;
let closeBrowser;
let playbackError;
const initialEnvironment = probeEnvironmentSnapshot();
function child(program, args, options = {}) {
  const process = spawn(program, args, { cwd: root, stdio: ["pipe", "pipe", "pipe"], detached: true, ...options });
  children.push(process);
  process.on("error", (error) => { logs += `${program}: ${error.message}\n`; });
  process.stderr.on("data", (data) => { logs = (logs + data).slice(-6000); });
  return process;
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, timeout = 15000) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeout) throw new Error(`Playback integration timed out\n${logs}`);
    await delay(50);
  }
}
class Bridge {
  constructor(process) {
    this.process = process; this.next = 0; this.pending = new Map();
    createInterface({ input: process.stdout }).on("line", (line) => {
      const result = JSON.parse(line);
      const pending = this.pending.get(result.id);
      this.pending.delete(result.id);
      if (result.error) pending?.reject(new Error(result.error)); else pending?.resolve(result.result);
    });
    process.on("exit", () => { for (const pending of this.pending.values()) pending.reject(new Error(`Viewer bridge exited\n${logs}`)); this.pending.clear(); });
  }
  invoke(command, args = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.pending.set(id, { resolve, reject });
      this.process.stdin.write(`${JSON.stringify({ id, command, args })}\n`);
    });
  }
}

const html = `<!doctype html><video id="video" autoplay muted playsinline></video><script>
window.finishProbe = (result) => { window.probeResult = result; window.webkit?.messageHandlers?.probe?.postMessage(result); };
window.addEventListener("error", (event) => window.finishProbe({ error: String(event.error?.message ?? event.message) }));
window.addEventListener("unhandledrejection", (event) => window.finishProbe({ error: String(event.reason?.message ?? event.reason) }));
</script><script type="module">
import { ViewerPlayer } from "/viewer-player.mjs";
const video = document.getElementById("video");
async function invoke(command, args = {}) {
  const response = await fetch("/invoke", { method: "POST", body: JSON.stringify({ command, args }) });
  const value = await response.json(); if (value.error) throw new Error(value.error); return value.result;
}
let answerShape = null;
const peers = [];
const initialCandidates = [];
const retiredTracks = [];
const player = new ViewerPlayer({ video, invoke, peerFactory: (config) => {
  const peer = new RTCPeerConnection(config);
  const index = peers.push(peer) - 1;
  if (${stalledGathering} && index < 2) {
    // Reproduce the first-launch WebKit observation at the player boundary.
    // The replacement peer must gather, negotiate and decode without overrides.
    Object.defineProperty(peer, "iceGatheringState", { value: "gathering" });
    initialCandidates[index] = 0;
    peer.addEventListener("track", (event) => retiredTracks.push(event.track));
    peer.addEventListener("icecandidate", (event) => {
      if (!event.candidate || initialCandidates[index] === 1) event.stopImmediatePropagation();
      else initialCandidates[index]++;
    });
  }
  const setLocal = peer.setLocalDescription.bind(peer);
  peer.setLocalDescription = async (description) => {
    answerShape = description.sdp.split("\\r\\n").filter((line) => /^(m=|a=group:|a=rtcp|a=rtpmap|a=fmtp)/.test(line));
    return setLocal(description);
  };
  return peer;
} });
const frameEvidence = { callbackApi: typeof video.requestVideoFrameCallback === "function", callbacks: 0,
  captureCallbacks: 0, captureAfterReceive: 0, last: null };
const remoteClockHistory = [];
let frameHandle = null;
function observeFrame(_now, metadata) {
  frameEvidence.callbacks++;
  if (Number.isFinite(metadata.captureTime)) {
    frameEvidence.captureCallbacks++;
    if (Number.isFinite(metadata.receiveTime) && metadata.captureTime > metadata.receiveTime) frameEvidence.captureAfterReceive++;
  }
  frameEvidence.last = { receiveTime: metadata.receiveTime, presentationTime: metadata.presentationTime,
    expectedDisplayTime: metadata.expectedDisplayTime, presentedFrames: metadata.presentedFrames,
    captureTime: metadata.captureTime, rtpTimestamp: metadata.rtpTimestamp };
  frameHandle = video.requestVideoFrameCallback(observeFrame);
}
if (frameEvidence.callbackApi) frameHandle = video.requestVideoFrameCallback(observeFrame);
function finish(result) {
  if (frameHandle !== null) video.cancelVideoFrameCallback(frameHandle);
  window.finishProbe(result);
}
try {
  player.sync(await invoke("start"));
  const audio = new AudioContext();
  await Promise.race([audio.resume(), new Promise((_, reject) => setTimeout(() => reject(new Error("Web Audio activation timed out: " + audio.state)), 5000))]);
  const analyser = audio.createAnalyser();
  const silent = audio.createGain(); silent.gain.value = 0;
  analyser.connect(silent).connect(audio.destination);
  let source; let amplitude = 0;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (player.context?.stream?.getAudioTracks().length && source?.mediaStream !== player.context.stream) {
      source?.disconnect();
      source = audio.createMediaStreamSource(player.context.stream); source.connect(analyser);
    }
    const pcm = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(pcm);
    amplitude = Math.max(amplitude, ...pcm.map(Math.abs));
    if (player.context?.report?.video_frames > 3 && video.videoWidth === 64 && amplitude > 0.001) break;
    if (player.context?.error && player.context.closed) throw new Error(player.context.error);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  // Receive-only clock mapping needs RTCP XR round trips plus sender reports.
  // Its capture estimate is deliberately not treated as verified source time.
  const remoteClockReports = (stats) => [...stats.values()]
    .filter((stat) => stat.type === "remote-outbound-rtp")
    .map(({ kind, mediaType, ssrc, reportsSent, roundTripTimeMeasurements, roundTripTime }) =>
      ({ kind: kind ?? mediaType, ssrc, reportsSent, roundTripTimeMeasurements, roundTripTime }));
  const clockExchangeReady = (reports) => ["video", "audio"].every((kind) => reports.some((stat) =>
    stat.kind === kind && stat.reportsSent >= 2 && stat.roundTripTimeMeasurements >= 2
    && Number.isFinite(stat.roundTripTime) && stat.roundTripTime >= 0)) && frameEvidence.captureCallbacks >= 3;
  if (${clockSyncMode}) {
    const deadline = Date.now() + 12000;
    let reports;
    do {
      const stats = await player.context.peer.getStats();
      reports = remoteClockReports(stats);
      // Retain every remote-outbound field on failure, including cumulative
      // measurements when the browser omits the latest roundTripTime.
      remoteClockHistory.push({ atMs: performance.now(), reports: [...stats.values()]
        .filter((stat) => stat.type === "remote-outbound-rtp") });
      if (remoteClockHistory.length > 120) remoteClockHistory.shift();
      if (clockExchangeReady(reports)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    if (!clockExchangeReady(reports)) throw new Error("RTCP round trips/frame estimates unavailable: " + JSON.stringify({ reports, frameEvidence }));
  }
  const timingMetrics = [
    ["video_jitter_buffer_ms", "video", "jitterBufferDelay", "jitterBufferEmittedCount"],
    ["audio_jitter_buffer_ms", "audio", "jitterBufferDelay", "jitterBufferEmittedCount"],
    ["video_decode_ms", "video", "totalDecodeTime", "framesDecoded"],
  ];
  const rawStats = [...(await player.context.peer.getStats()).values()];
  const supportedTimings = timingMetrics.filter(([, kind, duration, count]) => rawStats.some((stat) =>
    stat.type === "inbound-rtp" && !stat.isRemote && (stat.kind ?? stat.mediaType) === kind
    && Number.isFinite(stat[duration]) && stat[duration] >= 0 && stat[count] > 0)).map(([name]) => name);
  const frameMetadata = frameEvidence.last;
  const frameTimingSupported = frameMetadata && [frameMetadata.receiveTime, frameMetadata.presentationTime,
    frameMetadata.expectedDisplayTime].every(Number.isFinite);
  if (frameTimingSupported) supportedTimings.push("video_receive_to_display_ms");
  const captureSupported = frameTimingSupported && Number.isInteger(frameMetadata.rtpTimestamp)
    && player.context.peer.localDescription.sdp.includes("http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time");
  if (captureSupported) supportedTimings.push("video_capture_to_display_ms");
  supportedTimings.push("clock_sync_rtt_ms", "clock_sync_uncertainty_ms");
  const timingDeadline = Date.now() + 5000;
  let timingSnapshot;
  do {
    timingSnapshot = await invoke("snapshot");
    if (supportedTimings.every((name) => Number.isFinite(timingSnapshot.timing?.[name]))
        && (!${clockSyncMode} || Number.isFinite(timingSnapshot.timing.av_playout_skew_ms))) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  } while (Date.now() < timingDeadline);
  if (!supportedTimings.every((name) => Number.isFinite(timingSnapshot.timing?.[name]) && timingSnapshot.timing[name] >= 0)) {
    throw new Error("Available receiver timing did not reach the Rust snapshot: " + JSON.stringify(timingSnapshot));
  }
  if (${clockSyncMode} && !Number.isFinite(timingSnapshot.timing.av_playout_skew_ms)) {
    const inbound = [...(await player.context.peer.getStats()).values()].filter((stat) => stat.type === "inbound-rtp");
    throw new Error("Missing signed A/V playout skew: " + JSON.stringify({ inbound, timingSnapshot }));
  }
  if (Number.isFinite(timingSnapshot.timing.av_playout_skew_ms)) supportedTimings.push("av_playout_skew_ms");
  if (!frameTimingSupported && timingSnapshot.timing.video_receive_to_display_ms !== null) {
    throw new Error("Unavailable frame timing must remain null");
  }
  if (!captureSupported && timingSnapshot.timing.video_capture_to_display_ms !== null) {
    throw new Error("Missing frame identity must leave capture-to-display timing unavailable");
  }
  // Both probe processes share this machine's wall clock. This is a local
  // calibration oracle only; it is not a remote-host or media-latency assertion.
  const mappingNow = performance.now();
  const senderClockMapping = player.context.senderClock.toReceiverTime(Date.now(), mappingNow);
  const mappingErrorMs = senderClockMapping ? Math.abs(senderClockMapping.time - mappingNow) : null;
  if (!senderClockMapping || mappingErrorMs > senderClockMapping.uncertainty + 5) {
    throw new Error("Sender clock mapping disagrees with local clock oracle: " + JSON.stringify({ senderClockMapping, mappingNow, mappingErrorMs }));
  }
  const captureTimeUri = "http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time";
  const captureTimeNegotiation = {
    offered: player.context.peer.remoteDescription.sdp.includes(captureTimeUri),
    accepted: player.context.peer.localDescription.sdp.includes(captureTimeUri),
  };
  if (!captureTimeNegotiation.offered) throw new Error("Synthetic host did not offer capture-time metadata");
  const clockSync = {
    rrtrOffered: player.context.peer.remoteDescription.sdp.includes(" rrtr"),
    answerFeedback: player.context.peer.localDescription.sdp.split(String.fromCharCode(10))
      .map((line) => line.trim()).filter((line) => line.startsWith("a=rtcp-fb:") || line.startsWith("a=rtcp-xr:")),
    reports: remoteClockReports(rawStats),
  };
  // Chrome can send RRTR without echoing it in its receive-only answer. Require
  // the offered support and actual round trips above, not a particular SDP echo.
  if (!clockSync.rrtrOffered) {
    throw new Error("Synthetic host did not offer RTCP RRTR: " + JSON.stringify(clockSync));
  }
  const receiverTiming = { supported: supportedTimings, timing: timingSnapshot.timing,
    frameEvidence: structuredClone(frameEvidence), captureTimeNegotiation, clockSync,
    senderClockMapping: { ...senderClockMapping, errorMs: mappingErrorMs } };
  let signalingLoss = null;
  if (${signalingDisconnectMode}) {
    const peer = player.context.peer;
    const generation = player.context.generation;
    await player.context.outgoing;
    const before = await invoke("snapshot");
    if (before.connection !== "connected" || !before.signaling_connected) throw new Error("Signaling disconnect requires established playback");
    await invoke("disconnect_signaling");
    const disconnectedAt = Date.now();
    let after;
    const recoveryDeadline = disconnectedAt + 5000;
    while (Date.now() < recoveryDeadline) {
      after = await invoke("snapshot");
      if (Date.now() - disconnectedAt >= 1500 && !after.signaling_connected
          && after.video_frames > before.video_frames + 3 && after.audio_samples > before.audio_samples + 48000) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const pcm = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(pcm);
    signalingLoss = { before, after, amplitude: Math.max(...pcm.map(Math.abs)),
      samePeer: player.context?.peer === peer, sameGeneration: player.context?.generation === generation };
  }
  const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 36;
  const drawing = canvas.getContext("2d"); drawing.drawImage(video, 0, 0);
  const pixel = [...drawing.getImageData(32, 18, 1, 1).data];
  const backend = await invoke("snapshot");
  const host = await invoke("host_snapshot");
  const result = { width: video.videoWidth, height: video.videoHeight, amplitude, pixel, backend, host, state: player.context?.state, signalingLoss, receiverTiming };
  if (${stalledGathering}) {
    result.gathering = { peers: peers.length, initialCandidates,
      retired: peers.slice(0, -1).map((peer) => peer.signalingState),
      tracksReleased: retiredTracks.every((track) => track.readyState === "ended") };
  }
  const tracks = player.context.stream.getTracks();
  const peer = player.context.peer;
  await invoke("stop");
  const stoppedSession = await invoke("refresh");
  player.sync(stoppedSession);
  if (Object.values(stoppedSession.timing).some((value) => value !== null)) throw new Error("Stop retained receiver timing");
  const cleanupDeadline = Date.now() + 1000;
  while ((peer.signalingState !== "closed" || tracks.some((track) => track.readyState !== "ended")) && Date.now() < cleanupDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  result.cleanup = { stage: stoppedSession.stage, mediaCleared: video.srcObject === null, playerStopped: player.context === null,
    signalingState: peer.signalingState, connectionState: peer.connectionState, tracks: tracks.map((track) => ({ kind: track.kind, state: track.readyState })) };
  result.stopped = result.cleanup.stage === "stopped" && result.cleanup.mediaCleared && result.cleanup.playerStopped
    && result.cleanup.signalingState === "closed" && result.cleanup.tracks.every((track) => track.state === "ended");
  await audio.close();
  finish(result);
} catch (error) {
  player.stop();
  finish({ error: String(error.message ?? error), answerShape, frameEvidence, remoteClockHistory,
    codecs: globalThis.RTCRtpReceiver?.getCapabilities?.("video")?.codecs });
}
</script>`;

try {
  const reserve = createTcpServer();
  await new Promise((resolve, reject) => { reserve.once("error", reject); reserve.listen(0, "127.0.0.1", resolve); });
  const signalingPort = reserve.address().port;
  const address = `127.0.0.1:${signalingPort}`;
  await new Promise((resolve) => reserve.close(resolve));
  const server = child(resolve(root, "target/debug/signaling-server"), [address]);
  let ready = false;
  server.stdout.on("data", () => { ready = true; });
  await until(() => ready || server.exitCode !== null);
  assert.equal(server.exitCode, null, `Signaling server exited\n${logs}`);
  const env = { ...process.env, VIDEO_P2P_MVP_CONFIG_DIR: resolve(scratch, "preferences") };
  host = child(resolve(root, "target/debug/examples/playback_probe"), ["host", address, ...(recoveryMode ? ["--drop-first-keyframe"] : [])], { env });
  createInterface({ input: host.stdout }).on("line", (line) => { hostReport = JSON.parse(line); });
  let viewerAddress = address;
  if (signalingDisconnectMode) {
    signalingProxy = createTcpServer((client) => {
      if (proxyClient) { client.destroy(); return; }
      proxyClient = client;
      proxyUpstream = createConnection({ host: "127.0.0.1", port: signalingPort });
      client.on("error", (error) => { logs = (logs + `Viewer signaling proxy: ${error.message}\n`).slice(-6000); proxyUpstream.destroy(); });
      proxyUpstream.on("error", (error) => { logs = (logs + `Upstream signaling proxy: ${error.message}\n`).slice(-6000); client.destroy(); });
      client.on("close", () => proxyUpstream.destroy());
      proxyUpstream.on("close", () => { if (!client.writableEnded) client.end(); });
      client.pipe(proxyUpstream); proxyUpstream.pipe(client);
    });
    await new Promise((resolve, reject) => { signalingProxy.once("error", reject); signalingProxy.listen(0, "127.0.0.1", resolve); });
    viewerAddress = `127.0.0.1:${signalingProxy.address().port}`;
  }
  const bridge = new Bridge(child(resolve(root, "target/debug/examples/playback_probe"), ["bridge", viewerAddress], { env }));
  httpServer = createHttpServer(async (request, response) => {
    try {
      if (request.url === "/invoke") {
        let body = ""; for await (const chunk of request) body += chunk;
        const { command, args } = JSON.parse(body);
        response.setHeader("Content-Type", "application/json");
        if (command === "disconnect_signaling") {
          assert.ok(signalingDisconnectMode && proxyClient && proxyUpstream, "viewer signaling proxy is unavailable");
          proxyClient.unpipe(proxyUpstream); proxyUpstream.unpipe(proxyClient);
          proxyClient.end(); proxyUpstream.destroy();
          response.end(JSON.stringify({ result: true }));
          return;
        }
        response.end(JSON.stringify({ result: command === "host_snapshot" ? hostReport : await bridge.invoke(command, args) }));
      } else if (["/viewer-player.mjs", "/sender-clock.mjs"].includes(request.url)) {
        response.setHeader("Content-Type", "text/javascript");
        response.end(await readFile(resolve(root, "apps/desktop/public", request.url.slice(1))));
      } else { response.setHeader("Content-Type", "text/html"); response.end(html); }
    } catch (error) { response.end(JSON.stringify({ error: String(error.message ?? error) })); }
  });
  await new Promise((resolve, reject) => { httpServer.once("error", reject); httpServer.listen(0, "127.0.0.1", resolve); });
  const url = `http://127.0.0.1:${httpServer.address().port}/`;
  await delay(browserStartupDelayMs);
  if (!chromeMode) {
    const binary = resolve(scratch, "webkit-probe");
    execFileSync("xcrun", ["clang", "-fobjc-arc", "-fblocks", "-Wall", "-Wextra", "-Werror", "-framework", "Cocoa", "-framework", "WebKit", resolve(root, "scripts/viewer-webkit-probe.m"), "-o", binary]);
    const webview = child(binary, [url]);
    createInterface({ input: webview.stdout }).on("line", (line) => { result = JSON.parse(line); });
    await until(() => result || webview.exitCode !== null, clockSyncMode ? 40000 : 25000);
    assert.ok(result, `WKWebView did not return a result\n${logs}`);
  } else {
    const chrome = process.env.VIEWER_TEST_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    browser = child(chrome, ["--headless", "--remote-debugging-port=0", `--user-data-dir=${resolve(scratch, "chrome")}`, "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check", "about:blank"]);
    let endpoint;
    browser.stderr.on("data", (data) => { endpoint ??= /DevTools listening on (ws:\/\/[^\s]+)/.exec(String(data))?.[1]; });
    await until(() => endpoint);
    const socket = new WebSocket(endpoint);
    browserSocket = socket;
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
    let counter = 0;
    // Browser.close is deliberately fire-and-forget: Chrome may close the socket
    // before replying. Process/group exit below is the shutdown acknowledgement.
    closeBrowser = () => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: ++counter, method: "Browser.close" }));
    };
    const pending = new Map();
    socket.addEventListener("message", (event) => {
      const value = JSON.parse(event.data);
      if (value.id) { const task = pending.get(value.id); pending.delete(value.id); if (value.error) task?.reject(new Error(value.error.message)); else task?.resolve(value.result); }
    });
    function cdp(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => { const id = ++counter; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
    }
    const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
    await cdp("Page.navigate", { url }, sessionId);
    await until(async () => {
      const value = await cdp("Runtime.evaluate", { expression: "window.probeResult", returnByValue: true }, sessionId);
      result = value.result?.value;
      return result;
    }, clockSyncMode ? 40000 : 25000);
  }
  assert.equal(result.error, undefined, JSON.stringify(result));
  console.log("Receiver timing:", JSON.stringify(result.receiverTiming));
  assert.equal(result.width, 64);
  assert.equal(result.height, 36);
  assert.ok(result.pixel[0] > 120 && result.pixel[1] > 30 && result.pixel[2] < 100, `wrong decoded color: ${result.pixel}`);
  assert.ok(result.amplitude > 0.001, `decoded audio is silent: ${result.amplitude}`);
  assert.ok(result.backend.video_frames > 3);
  assert.ok(result.backend.audio_samples > 0);
  assert.equal(result.backend.connection, "connected");
  assert.equal(result.stopped, true, JSON.stringify(result.cleanup));
  if (stalledGathering) {
    assert.deepEqual(result.gathering, { peers: 3, initialCandidates: [1, 1],
      retired: ["closed", "closed"], tracksReleased: true });
    console.log("Recovered from two stalled ICE gathers and released both retired peers.");
  }
  if (recoveryMode) {
    assert.ok(result.host?.initial_keyframe_dropped, "the probe did not drop its initial keyframe");
    assert.ok(result.host.received_requests > 0, "the browser did not request a keyframe through RTCP");
    assert.ok(result.host.recovery_keyframes > 0, "the host did not publish a feedback-driven keyframe");
  }
  if (signalingDisconnectMode) {
    const loss = result.signalingLoss;
    assert.equal(loss.after.signaling_connected, false, "graceful EOF was not detected");
    assert.equal(loss.after.recovery_state, "signaling_unavailable");
    assert.equal(loss.after.reconnect_recommended, true);
    assert.equal(loss.after.connection, "connected");
    assert.equal(loss.samePeer && loss.sameGeneration, true, "signaling loss replaced the viewer");
    assert.ok(loss.after.video_frames > loss.before.video_frames + 3, "video decoding stopped after signaling EOF");
    assert.ok(loss.after.audio_samples > loss.before.audio_samples + 48000, "audio reception stopped after signaling EOF");
    assert.ok(loss.amplitude > 0.001, "decoded audio became silent after signaling EOF");
  }
  console.log(`${chromeMode ? "Chrome" : "WKWebView"} playback passed: ${result.width}x${result.height}, ${result.backend.video_frames} decoded frames, ${result.backend.audio_samples} audio samples; stop released media.${clockSyncMode ? " Receive-only RTCP clock exchange, frame estimates and A/V playout skew verified." : ""}${recoveryMode ? " Browser RTCP keyframe recovery verified." : ""}${signalingDisconnectMode ? " Signaling EOF detected while video/audio continued on the same peer." : ""}`);
} catch (error) {
  playbackError = error;
  console.error(JSON.stringify({ browser: chromeMode ? "Chrome" : "WKWebView", recoveryMode, signalingDisconnectMode, clockSyncMode, stalledGathering, browserStartupDelayMs,
    hostExitCode: host?.exitCode ?? null, hostSignal: host?.signalCode ?? null, result, logs }, null, 2));
} finally {
  const cleanupErrors = [];
  try { closeBrowser?.(); } catch (error) { cleanupErrors.push(error); }
  const stops = children.map((process) => stopProbeChild(process, {
    processGroup: true, graceMs: process === browser ? 3000 : 0,
  }));
  // Register rejection handlers immediately while server cleanup runs.
  const stopped = Promise.allSettled(stops);
  if (httpServer) { httpServer.closeAllConnections(); await new Promise((resolve) => httpServer.close(resolve)); }
  proxyClient?.destroy(); proxyUpstream?.destroy();
  if (signalingProxy) await new Promise((resolve) => signalingProxy.close(resolve));
  const outcomes = await stopped;
  browserSocket?.close();
  for (const outcome of outcomes) if (outcome.status === "rejected") cleanupErrors.push(outcome.reason);
  // Preserve failed playback evidence as well as profiles with possible writers.
  if (!playbackError && cleanupErrors.length === 0) {
    try { await removeProbeScratch(scratch); } catch (error) { cleanupErrors.push(error); }
  }
  if (playbackError || cleanupErrors.length) {
    const report = {
      browser: chromeMode ? "Chrome" : "WKWebView", recoveryMode, signalingDisconnectMode, clockSyncMode, stalledGathering, browserStartupDelayMs,
      initialEnvironment, failureEnvironment: probeEnvironmentSnapshot(),
      children: children.map((child) => ({
        pid: child.pid ?? null, executable: child.spawnfile, exitCode: child.exitCode, signalCode: child.signalCode,
      })),
      ...probeProcessSnapshot(children.flatMap((child) => child.pid ? [child.pid] : [])),
      playbackError: probeErrorDetails(playbackError), cleanupErrors: cleanupErrors.map(probeErrorDetails),
      result, hostReport, logs,
    };
    const saved = await saveProbeFailure(scratch, report);
    console.error(`Probe failure evidence: ${saved.path}`);
    if (saved.error) console.error("Could not save probe evidence:", JSON.stringify({ error: saved.error, report }));
    if (!cleanupErrors.length) throw playbackError;
    throw new AggregateError([...(playbackError ? [playbackError] : []), ...cleanupErrors], `Probe cleanup failed; scratch: ${scratch}`);
  }
  console.log("Probe cleanup passed: owned process groups stopped and scratch directory removed.");
}
