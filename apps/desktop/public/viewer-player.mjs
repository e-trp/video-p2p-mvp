// A receive-only WebRTC peer: the WebView owns jitter buffering, decoding and A/V output.
import { SenderClock } from "./sender-clock.mjs";

// A first WebKit launch can stall gathering with one unusable mDNS candidate.
// Registration may wait for a Local Network prompt. Allow up to 30 seconds
// of stalled gathering before using ordinary trickle ICE on the last peer.
const LOCAL_GATHER_MS = 3000;
const MAX_GATHER_REPLACEMENTS = 10;

export class ViewerPlayer {
  constructor({ video, invoke, onStatus = () => {}, peerFactory, streamFactory, pollMs = 100, statsMs = 1000 }) {
    this.video = video;
    this.invoke = invoke;
    this.onStatus = onStatus;
    this.peerFactory = peerFactory ?? ((config) => {
      if (typeof globalThis.RTCPeerConnection !== "function") throw new Error("WebRTC playback is unavailable: this WebView does not expose RTCPeerConnection. A WebRTC-enabled WebView runtime is required.");
      return new globalThis.RTCPeerConnection(config);
    });
    this.streamFactory = streamFactory ?? (() => new globalThis.MediaStream());
    this.pollMs = pollMs;
    this.statsMs = statsMs;
    this.context = null;
    video.addEventListener("playing", () => this.mediaState("playing"));
    video.addEventListener("pause", () => this.mediaState("paused"));
    video.addEventListener("error", () => {
      if (this.context) void this.fail(this.context, new Error("Video playback failed"));
    });
  }

  sync(session) {
    if (session.mode !== "viewer" || !session.viewer_generation || session.stage === "stopped") {
      this.stop();
      return;
    }
    if (this.context?.generation === session.viewer_generation) return;
    this.stop();
    const context = {
      generation: session.viewer_generation, closed: false, peer: null, stream: null, attachedStream: null,
      pendingIce: [], localIce: [], answerSent: false, outgoing: Promise.resolve(),
      state: "waiting", error: null, lastStats: 0, report: null, dataReady: false,
      timer: null, wake: null, finishGathering: null, retryingGather: false,
      timingHistory: new Map(), playoutActive: false,
      frameObserver: null,
      senderClock: new SenderClock(), controlChannel: null,
    };
    this.context = context;
    this.video.muted = true;
    this.notify(context);
    void this.run(context).catch((error) => this.fail(context, error));
  }

  current(context) { return this.context === context && !context.closed; }

  notify(context) {
    if (this.context !== context) return;
    this.onStatus({
      ...playbackStatus(context), muted: this.video.muted,
      hasAudio: Boolean(!context.closed && context.stream?.getAudioTracks().length),
      videoFrames: context.report?.video_frames ?? 0, audioSamples: context.report?.audio_samples ?? 0,
    });
  }

  mediaState(state) {
    const context = this.context;
    if (context && this.current(context) && this.video.srcObject === context.stream && context.stream?.getTracks().length) {
      context.state = state;
      context.error = null;
      if (state === "paused") this.clearFrameTiming(context);
      this.notify(context);
    }
  }

  async setMuted(muted) {
    const context = this.context;
    if (!context || !this.current(context)) return;
    this.video.muted = muted;
    await this.play(context);
    this.notify(context);
  }

  async play(context) {
    const stream = context.stream;
    const ownsPlayback = () => this.current(context) && context.stream === stream && this.video.srcObject === stream;
    try {
      await this.video.play();
      if (ownsPlayback()) {
        context.state = "playing";
        context.error = null;
      }
    } catch (error) {
      if (!ownsPlayback()) return;
      context.state = "blocked";
      context.error = `Click Play or Enable Sound to allow playback: ${error.message ?? error}`;
    }
    if (ownsPlayback()) this.notify(context);
  }

  closeContext(context) {
    context.closed = true;
    context.finishGathering?.();
    this.releasePeer(context);
    if (context.timer !== null) clearTimeout(context.timer);
    context.wake?.();
    context.pendingIce.length = 0;
  }

  releasePeer(context) {
    this.stopFrameObservation(context);
    this.closeControlChannel(context);
    if (context.peer) {
      context.peer.ontrack = null;
      context.peer.onicecandidate = null;
      context.peer.ondatachannel = null;
      context.peer.onconnectionstatechange = null;
      context.peer.close();
    }
    context.stream?.getTracks().forEach((track) => track.stop());
    if (this.video.srcObject === context.attachedStream) {
      this.video.pause();
      this.video.srcObject = null;
    }
    context.attachedStream = null;
    context.localIce.length = 0;
    context.timingHistory.clear();
  }

  stop() {
    if (!this.context) return;
    this.closeContext(this.context);
    this.context = null;
    this.onStatus({ state: "idle", error: null, muted: true, hasAudio: false, videoFrames: 0, audioSamples: 0 });
  }

  async fail(context, error) {
    if (!this.current(context)) return;
    context.state = error.unsupported ? "unsupported" : "failed";
    context.error = String(error.message ?? error);
    this.closeContext(context);
    this.notify(context);
    // A rejected/stale report cannot affect the replacement session.
    try {
      await this.invoke("viewer_report_playback", {
        generation: context.generation,
        report: { ...emptyReport(), connection_state: "failed", playback_state: context.state, error: context.error },
      });
    } catch { /* The backend may already have stopped or replaced this generation. */ }
  }

  createPeer(context, iceServers) {
    try {
      context.peer = this.peerFactory({ bundlePolicy: "max-bundle", iceServers: iceServers.map((server) => ({
        urls: server.urls, ...(server.username ? { username: server.username, credential: server.credential } : {}),
      })) });
      context.stream = this.streamFactory();
    } catch (error) {
      error.unsupported = true;
      throw error;
    }
    const peer = context.peer;
    const ownsPeer = () => this.current(context) && context.peer === peer;
    context.peer.ontrack = (event) => {
      if (!ownsPeer()) return;
      const tracks = context.stream.getTracks();
      if (tracks.some((track) => track.id === event.track.id)) return;
      // WebKitGTK does not discover tracks added to an already attached empty stream.
      // Attach a populated stream, retaining existing tracks when audio/video arrives later.
      const stream = this.streamFactory();
      for (const track of tracks) stream.addTrack(track);
      stream.addTrack(event.track);
      context.stream = stream;
      // Coalesce tracks dispatched together while applying an offer. A replaced
      // stream's pending play promise must not overwrite the latest playback state.
      queueMicrotask(() => {
        if (!ownsPeer() || context.stream !== stream) return;
        // WebKitGTK suspends muted playback started offscreen. Reconnect is
        // below the player, so reveal it before the first stream attachment.
        if (!context.attachedStream) {
          const { top, bottom } = this.video.getBoundingClientRect();
          if (bottom <= 0 || top >= this.video.ownerDocument.documentElement.clientHeight) {
            this.video.scrollIntoView({ block: "center", inline: "nearest" });
          }
        }
        context.attachedStream = stream;
        this.video.srcObject = stream;
        this.observeFrames(context);
        this.notify(context);
        void this.play(context);
      });
    };
    context.peer.onicecandidate = (event) => {
      if (!event.candidate || !ownsPeer()) return;
      const candidate = event.candidate.toJSON();
      const signal = { kind: "ice", candidate: candidate.candidate, sdp_mid: candidate.sdpMid ?? null, sdp_mline_index: candidate.sdpMLineIndex ?? null };
      if (!context.answerSent) {
        if (context.localIce.length >= 128) { void this.fail(context, new Error("Too many pending local ICE candidates")); return; }
        context.localIce.push(signal);
        if (context.localIce.length > 1) context.finishGathering?.();
      } else {
        void this.send(context, signal).catch((error) => this.fail(context, error));
      }
    };
    context.peer.ondatachannel = (event) => {
      if (!ownsPeer() || event.channel.label !== "bootstrap-control" || context.controlChannel) {
        event.channel.close();
        return;
      }
      const channel = event.channel;
      context.controlChannel = channel;
      channel.binaryType = "arraybuffer";
      const current = () => ownsPeer() && context.controlChannel === channel;
      channel.onopen = () => { if (current()) context.dataReady = true; };
      context.dataReady = channel.readyState === "open";
      channel.onmessage = (event) => {
        if (current() && context.peer.connectionState === "connected") context.senderClock.accept(event.data, performance.now());
      };
      channel.onclose = channel.onerror = () => { if (current()) this.closeControlChannel(context); };
    };
    context.peer.onconnectionstatechange = () => {
      if (!ownsPeer()) return;
      if (context.peer.connectionState === "connected") this.observeFrames(context);
      else {
        this.stopFrameObservation(context);
        context.senderClock.reset();
      }
      if (context.peer.connectionState === "failed") {
        void this.fail(context, new Error("Peer connection failed. Reconnect both peers to retry."));
        return;
      }
      this.notify(context);
    };
  }

  closeControlChannel(context) {
    const channel = context.controlChannel;
    context.controlChannel = null;
    context.dataReady = false;
    context.senderClock.reset();
    if (channel) {
      channel.onopen = channel.onmessage = channel.onclose = channel.onerror = null;
      channel.close();
    }
  }

  pollSenderClock(context) {
    const channel = context.controlChannel;
    if (context.peer.connectionState !== "connected" || channel?.readyState !== "open" || channel.bufferedAmount !== 0) return;
    const request = context.senderClock.request(performance.now(), context.frameObserver?.latest);
    if (request) {
      try { channel.send(request); }
      catch { context.senderClock.reset(); /* Optional clock exchange cannot fail media. */ }
    }
  }

  clearFrameTiming(context) {
    context.playoutActive = false;
    context.senderClock.clearFrames();
    if (context.frameObserver) {
      context.frameObserver.latest = null;
      context.frameObserver.mean = null;
      context.frameObserver.count = 0;
    }
  }

  stopFrameObservation(context) {
    context.playoutActive = false;
    context.senderClock.clearFrames();
    const observer = context.frameObserver;
    context.frameObserver = null;
    if (observer?.handle != null) this.video.cancelVideoFrameCallback(observer.handle);
  }

  observeFrames(context) {
    this.stopFrameObservation(context);
    const stream = context.attachedStream;
    if (!stream?.getTracks().some((track) => track.kind === "video")
        || typeof this.video.requestVideoFrameCallback !== "function"
        || typeof this.video.cancelVideoFrameCallback !== "function") return;
    const observer = { handle: null, frames: 0, mean: null, count: 0 };
    context.frameObserver = observer;
    const ownsStream = () => this.current(context) && context.frameObserver === observer && this.video.srcObject === stream;
    const schedule = () => {
      try { observer.handle = this.video.requestVideoFrameCallback(onFrame); }
      catch { this.stopFrameObservation(context); /* Optional diagnostics must not prevent playback. */ }
    };
    const onFrame = (now, metadata) => {
      if (!ownsStream()) return;
      observer.handle = null;
      const { receiveTime, presentationTime, expectedDisplayTime, presentedFrames } = metadata;
      if (context.peer.connectionState === "connected" && !this.video.paused
          && Number.isSafeInteger(presentedFrames) && presentedFrames > observer.frames
          && [receiveTime, presentationTime, expectedDisplayTime].every((value) => Number.isFinite(value) && value >= 0)
          && receiveTime <= presentationTime && receiveTime <= expectedDisplayTime) {
        // All timestamps share the receiver's performance clock. Display time is
        // estimated and may precede compositor submission. This excludes capture,
        // encoding and network transit.
        observer.latest = { rtpTimestamp: metadata.rtpTimestamp, receiveTime, expectedDisplayTime, observed: now };
        const delay = expectedDisplayTime - receiveTime;
        observer.count++;
        observer.mean = observer.mean === null ? delay : observer.mean + (delay - observer.mean) / observer.count;
      }
      if (Number.isSafeInteger(presentedFrames) && presentedFrames > 0) observer.frames = presentedFrames;
      schedule();
    };
    schedule();
  }

  send(context, signal) {
    context.outgoing = context.outgoing.then(async () => {
      if (!this.current(context)) return;
      await this.invoke("viewer_send_signal", { generation: context.generation, signal });
    });
    return context.outgoing;
  }

  async initialGatherStalled(context) {
    const peer = context.peer;
    const gathering = () => ["new", "gathering"].includes(peer.iceGatheringState);
    if (!gathering() || context.localIce.length > 1) return false;
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        peer.onicegatheringstatechange = null;
        context.finishGathering = null;
        resolve();
      };
      const timer = setTimeout(finish, LOCAL_GATHER_MS);
      context.finishGathering = finish;
      peer.onicegatheringstatechange = () => { if (!gathering()) finish(); };
    });
    return this.current(context) && gathering() && context.localIce.length <= 1
      && peer.connectionState !== "connected";
  }

  async answerOffer(context, signal, iceServers) {
    let replacements = !context.answerSent && iceServers.length === 0 ? MAX_GATHER_REPLACEMENTS : 0;
    context.answerSent = false;
    while (this.current(context)) {
      const peer = context.peer;
      await peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      if (!this.current(context)) return;
      for (const candidate of context.pendingIce) {
        await peer.addIceCandidate(candidate);
        if (!this.current(context)) return;
      }
      const answer = await peer.createAnswer();
      if (!this.current(context)) return;
      await peer.setLocalDescription(answer);
      if (!this.current(context)) return;
      // Snapshot before waiting so later trickled candidates are not also in the SDP.
      const sdp = peer.localDescription.sdp;
      const stalled = replacements > 0 && await this.initialGatherStalled(context);
      if (!this.current(context)) return;
      if (stalled) {
        // Nothing has been signaled yet. Only the original offer and early
        // remote ICE may be reused across peers in this generation.
        replacements--;
        context.retryingGather = true;
        this.notify(context);
        this.releasePeer(context);
        this.createPeer(context, iceServers);
        continue;
      }
      context.retryingGather = false;
      context.pendingIce.length = 0;
      await this.send(context, { kind: "answer", sdp });
      if (!this.current(context)) return;
      context.answerSent = true;
      for (const ice of context.localIce.splice(0)) await this.send(context, ice);
      return;
    }
  }

  async accept(context, signal, iceServers) {
    if (signal.kind === "offer") return this.answerOffer(context, signal, iceServers);
    if (signal.kind === "ice") {
      const peer = context.peer;
      const candidate = { candidate: signal.candidate, sdpMid: signal.sdp_mid, sdpMLineIndex: signal.sdp_mline_index };
      if (peer.remoteDescription) await peer.addIceCandidate(candidate);
      else {
        if (context.pendingIce.length >= 128) throw new Error("Too many pending remote ICE candidates");
        context.pendingIce.push(candidate);
      }
    } else throw new Error("Unexpected viewer signaling message");
  }

  async run(context) {
    while (this.current(context)) {
      const batch = await this.invoke("viewer_poll_signals", { generation: context.generation });
      if (!this.current(context)) return;
      if (batch.generation !== context.generation) throw new Error("Viewer signaling generation changed");
      if (!batch.active) { this.stop(); return; }
      if (!context.peer) this.createPeer(context, batch.ice_servers);
      for (const signal of batch.signals) {
        if (!this.current(context)) return;
        await this.accept(context, signal, batch.ice_servers);
      }
      if (!this.current(context)) return;
      this.pollSenderClock(context);
      if (Date.now() - context.lastStats >= this.statsMs) {
        const stats = await context.peer.getStats();
        if (!this.current(context)) return;
        context.report = collectReport(stats, context.peer, this.video, context);
        await this.invoke("viewer_report_playback", { generation: context.generation, report: context.report });
        if (!this.current(context)) return;
        context.lastStats = Date.now();
        this.notify(context);
      }
      await new Promise((resolve) => {
        context.wake = resolve;
        context.timer = setTimeout(resolve, this.pollMs);
      });
      context.timer = null;
      context.wake = null;
    }
  }
}

function playbackStatus(context) {
  if (!context.closed && context.retryingGather) {
    return { state: "waiting", error: "Waiting for network addresses. If prompted, allow Local Network access." };
  }
  if (!context.closed && context.peer?.connectionState === "disconnected") {
    return { state: "waiting", error: "Connection interrupted; waiting for recovery." };
  }
  return { state: context.state, error: context.error };
}

function emptyReport() {
  return {
    connection_state: "new", playback_state: "waiting", error: null,
    video_packets: 0, audio_packets: 0, video_frames: 0, audio_samples: 0,
    bytes_received: 0, packets_lost: 0, rtt_ms: null, ice_path_kind: "unknown",
    ice_path_summary: "candidate pair not selected yet", data_channel_ready: false, stats_reports: 0,
    timing: emptyTiming(),
  };
}

function emptyTiming() {
  return { video_jitter_buffer_ms: null, audio_jitter_buffer_ms: null, video_decode_ms: null, video_receive_to_display_ms: null,
    video_capture_to_display_ms: null, av_playout_skew_ms: null, clock_sync_rtt_ms: null, clock_sync_uncertainty_ms: null };
}

// Only compare a single pair from the same sender and statistics instant.
// WebRTC can extrapolate playout through silence or a stall, so require both
// fresh packets and media leaving each jitter buffer since the previous poll.
function playoutSkew(previous, current) {
  if (current.size !== 2 || previous.size !== 2) return null;
  let audio, video;
  for (const [id, stat] of current) {
    const before = previous.get(id);
    const kind = stat.kind ?? stat.mediaType;
    if (!before || (before.kind ?? before.mediaType) !== kind
        || !Number.isInteger(stat.ssrc) || stat.ssrc < 0 || stat.ssrc > 0xffffffff
        || stat.ssrc !== before.ssrc) return null;
    for (const field of ["timestamp", "estimatedPlayoutTimestamp"]) {
      if (![before[field], stat[field]].every((value) => Number.isFinite(value) && value >= 0
          && value <= Number.MAX_SAFE_INTEGER) || stat[field] <= before[field]) return null;
    }
    for (const field of ["packetsReceived", "jitterBufferEmittedCount"]) {
      if (!Number.isSafeInteger(before[field]) || before[field] < 0
          || !Number.isSafeInteger(stat[field]) || stat[field] <= before[field]) return null;
    }
    if (kind === "audio") audio = stat;
    else video = stat;
  }
  if (!audio || !video || audio.timestamp !== video.timestamp) return null;
  // Both track positions are already in sender-clock milliseconds.
  return audio.estimatedPlayoutTimestamp - video.estimatedPlayoutTimestamp;
}

// Cumulative WebRTC durations are seconds. Difference matching per-stream counters
// to describe only newly emitted samples/decoded frames, never a stale lifetime average.
function collectTiming(stats, peer, video, context) {
  const previous = context.timingHistory ?? new Map();
  const current = new Map();
  context.timingHistory = current;
  const result = emptyTiming();
  const observer = context.frameObserver;
  if (observer) {
    result.video_receive_to_display_ms = observer.mean;
    observer.mean = null;
    observer.count = 0;
  }
  const previousActive = context.playoutActive;
  context.playoutActive = peer.connectionState === "connected" && context.state === "playing" && !video.paused;
  if (peer.connectionState !== "connected") return emptyTiming();
  const clock = context.senderClock?.estimate(performance.now());
  if (clock) {
    result.video_capture_to_display_ms = clock.captureToDisplay;
    result.clock_sync_rtt_ms = clock.rtt;
    result.clock_sync_uncertainty_ms = clock.uncertainty;
  }
  const metrics = [
    ["video_jitter_buffer_ms", "video", "jitterBufferDelay", "jitterBufferEmittedCount"],
    ["audio_jitter_buffer_ms", "audio", "jitterBufferDelay", "jitterBufferEmittedCount"],
    ["video_decode_ms", "video", "totalDecodeTime", "framesDecoded"],
  ];
  for (const [id, stat] of stats) {
    if (stat.type === "inbound-rtp" && !stat.isRemote && ["audio", "video"].includes(stat.kind ?? stat.mediaType)) {
      current.set(id, { ...stat });
    }
  }
  if (previousActive && context.playoutActive) result.av_playout_skew_ms = playoutSkew(previous, current);
  for (const [name, kind, duration, count] of metrics) {
    let seconds = 0;
    let emitted = 0;
    for (const [id, stat] of current) {
      const before = previous.get(id);
      if ((stat.kind ?? stat.mediaType) !== kind || !before
          || (before.kind ?? before.mediaType) !== kind || before.ssrc !== stat.ssrc
          || !Number.isFinite(stat.timestamp) || !Number.isFinite(before.timestamp)
          || stat.timestamp <= before.timestamp) continue;
      if (![before[duration], stat[duration]].every((value) => Number.isFinite(value) && value >= 0)
          || ![before[count], stat[count]].every((value) => Number.isSafeInteger(value) && value >= 0)) continue;
      const durationDelta = stat[duration] - before[duration];
      const countDelta = stat[count] - before[count];
      if (durationDelta < 0 || countDelta <= 0) continue;
      seconds += durationDelta;
      emitted += countDelta;
    }
    const milliseconds = seconds / emitted * 1000;
    if (Number.isFinite(milliseconds)) result[name] = milliseconds;
  }
  return result;
}

export function collectReport(stats, peer, video, context) {
  const playback = playbackStatus(context);
  const result = { ...emptyReport(), connection_state: peer.connectionState ?? "new",
    playback_state: playback.state, error: playback.error, data_channel_ready: context.dataReady,
    stats_reports: stats.size };
  result.timing = collectTiming(stats, peer, video, context);
  let selectedPair = null;
  for (const stat of stats.values()) {
    if (stat.type === "inbound-rtp" && !stat.isRemote) {
      const kind = stat.kind ?? stat.mediaType;
      if (kind === "video") { result.video_packets += stat.packetsReceived ?? 0; result.video_frames += stat.framesDecoded ?? 0; }
      if (kind === "audio") { result.audio_packets += stat.packetsReceived ?? 0; result.audio_samples += stat.totalSamplesReceived ?? 0; }
      result.bytes_received += stat.bytesReceived ?? 0;
      result.packets_lost += stat.packetsLost ?? 0;
    }
    if (stat.type === "transport" && stat.selectedCandidatePairId) selectedPair = stats.get(stat.selectedCandidatePairId);
  }
  selectedPair ??= [...stats.values()].find((stat) => stat.type === "candidate-pair" && stat.nominated && stat.state === "succeeded");
  if (selectedPair) {
    const local = stats.get(selectedPair.localCandidateId);
    const remote = stats.get(selectedPair.remoteCandidateId);
    result.ice_path_kind = [local, remote].some((candidate) => candidate?.candidateType === "relay") ? "relay" : "direct";
    result.ice_path_summary = `${local?.candidateType ?? "unknown"} → ${remote?.candidateType ?? "unknown"}`;
    const rtt = selectedPair.currentRoundTripTime * 1000;
    result.rtt_ms = Number.isFinite(rtt) ? rtt : null;
    result.bytes_received = selectedPair.bytesReceived ?? result.bytes_received;
  }
  result.video_frames = Math.max(result.video_frames, video.getVideoPlaybackQuality?.().totalVideoFrames ?? video.webkitDecodedFrameCount ?? 0);
  return result;
}
