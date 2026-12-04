import test from "node:test";
import assert from "node:assert/strict";
import { ViewerPlayer, collectReport } from "../public/viewer-player.mjs";

class Video extends EventTarget {
  constructor() { super(); this.muted = true; this.srcObject = null; this.blockPlay = false; }
  async play() { if (this.blockPlay) throw new Error("user gesture required"); this.dispatchEvent(new Event("playing")); }
  pause() { this.dispatchEvent(new Event("pause")); }
  getVideoPlaybackQuality() { return { totalVideoFrames: 3 }; }
}
class Stream {
  constructor() { this.tracks = []; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((track) => track.kind === "audio"); }
  addTrack(track) { this.tracks.push(track); }
}
class Peer {
  constructor() { this.operations = []; this.connectionState = "connected"; this.closed = false; }
  async setRemoteDescription(offer) { this.operations.push("offer"); this.remoteDescription = offer; }
  async addIceCandidate() { this.operations.push("ice"); }
  async createAnswer() { this.operations.push("answer"); return { type: "answer", sdp: "answer-sdp" }; }
  async setLocalDescription(answer) {
    this.localDescription = answer;
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: "local", sdpMid: "0", sdpMLineIndex: 0 }) } });
  }
  async getStats() { return new Map(); }
  close() { this.closed = true; }
}
const session = (generation) => ({ mode: "viewer", stage: "awaiting_peer", viewer_generation: generation });
const batch = (generation, signals = []) => ({ generation, active: true, signals, ice_servers: [] });
async function until(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) { assert.ok(Date.now() < deadline, "condition timed out"); await new Promise((resolve) => setTimeout(resolve, 5)); }
}

test("ICE is buffered until SDP is applied and local answer is sent before local ICE", async (t) => {
  const peer = new Peer();
  const sent = [];
  let polls = 0;
  const player = new ViewerPlayer({ video: new Video(), peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return batch(1, polls++ ? [] : [
        { kind: "ice", candidate: "remote", sdp_mid: "0", sdp_mline_index: 0 }, { kind: "offer", sdp: "offer-sdp" },
      ]);
      if (command === "viewer_send_signal") sent.push(args.signal.kind);
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => sent.length === 2);
  assert.deepEqual(peer.operations, ["offer", "ice", "answer"]);
  assert.deepEqual(sent, ["answer", "ice"]);
});

test("a delayed poll from an old generation cannot create a peer or send signals", async (t) => {
  let resolveOld;
  const oldPoll = new Promise((resolve) => { resolveOld = resolve; });
  const peers = [];
  const sent = [];
  const player = new ViewerPlayer({ video: new Video(), streamFactory: () => new Stream(), pollMs: 5,
    peerFactory: () => { const peer = new Peer(); peers.push(peer); return peer; },
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return args.generation === 1 ? oldPoll : batch(2);
      if (command === "viewer_send_signal") sent.push(args.generation);
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  player.sync(session(2));
  resolveOld(batch(1, [{ kind: "offer", sdp: "old" }]));
  await until(() => peers.length === 1);
  assert.equal(player.context.generation, 2);
  assert.deepEqual(sent, []);
});

test("autoplay rejection recovers on a user action and stop releases peer, tracks and media", async (t) => {
  const video = new Video();
  video.blockPlay = true;
  const peer = new Peer();
  const statuses = [];
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
    onStatus: (status) => statuses.push(status), invoke: async (command) => command === "viewer_poll_signals" ? batch(1) : undefined,
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ontrack);
  let stopped = false;
  peer.ontrack({ track: { id: "audio", kind: "audio", stop: () => { stopped = true; } } });
  await until(() => statuses.at(-1).state === "blocked");
  assert.equal(statuses.at(-1).hasAudio, true);
  video.blockPlay = false;
  await player.setMuted(false);
  assert.equal(statuses.at(-1).state, "playing");
  assert.equal(video.muted, false);
  player.sync({ ...session(1), stage: "stopped" });
  assert.equal(stopped, true);
  assert.equal(peer.closed, true);
  assert.equal(video.srcObject, null);
  assert.equal(player.context, null);
});

test("unsupported playback reports a failure without repeatedly constructing peers", async (t) => {
  let factories = 0;
  let report;
  const player = new ViewerPlayer({ video: new Video(), peerFactory: () => { factories++; throw new Error("unsupported WebRTC"); },
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return batch(1);
      if (command === "viewer_report_playback") report = args.report;
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => report);
  player.sync(session(1));
  assert.equal(report.playback_state, "unsupported");
  assert.equal(factories, 1);
});

for (const kinds of [["video", "audio"], ["audio", "video"]]) {
  test(`late ${kinds[1]} track is playable without losing ${kinds[0]}`, async (t) => {
    const video = new Video();
    const peer = new Peer();
    const attachedTracks = [];
    // Model an engine that discovers tracks only when a stream is attached.
    Object.defineProperty(video, "srcObject", {
      get() { return this.attachedStream ?? null; },
      set(stream) { this.attachedStream = stream; attachedTracks.push(stream?.getTracks().slice() ?? []); },
    });
    const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
      invoke: async (command) => command === "viewer_poll_signals" ? batch(1) : undefined });
    t.after(() => player.stop());
    player.sync(session(1));
    await until(() => peer.ontrack);
    assert.equal(video.srcObject, null, "Do not load an empty stream before tracks arrive");
    const tracks = kinds.map((kind) => ({ id: kind, kind, stopped: false, stop() { this.stopped = true; } }));
    const ontrack = peer.ontrack;
    ontrack({ track: tracks[0] });
    await until(() => video.srcObject?.getTracks().length === 1);
    assert.deepEqual(attachedTracks.at(-1), [tracks[0]]);
    ontrack({ track: tracks[1] });
    await until(() => video.srcObject?.getTracks().length === 2);
    assert.deepEqual(attachedTracks.at(-1), tracks);
    const attached = video.srcObject;
    ontrack({ track: tracks[1] });
    assert.equal(video.srcObject, attached, "Duplicate track events must not restart playback");
    assert.ok(tracks.every((track) => !track.stopped));
    player.stop();
    assert.ok(tracks.every((track) => track.stopped));
    ontrack({ track: { id: "stale", kind: "video" } });
    assert.equal(video.srcObject, null, "Late callbacks must not revive stopped playback");
  });
}

test("an aborted play from a replaced stream cannot overwrite current playback", async (t) => {
  const video = new Video();
  const peer = new Peer();
  let abortFirst;
  let plays = 0;
  video.play = () => ++plays === 1 ? new Promise((_, reject) => { abortFirst = reject; }) : Promise.resolve();
  const statuses = [];
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
    onStatus: (status) => statuses.push(status),
    invoke: async (command) => command === "viewer_poll_signals" ? batch(1) : undefined });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ontrack);
  peer.ontrack({ track: { id: "video", kind: "video", stop() {} } });
  await until(() => abortFirst);
  peer.ontrack({ track: { id: "audio", kind: "audio", stop() {} } });
  await until(() => statuses.at(-1).state === "playing");
  abortFirst(new Error("The operation was aborted."));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statuses.at(-1).state, "playing");
  assert.equal(statuses.at(-1).error, null);
});

test("tracks from the same offer are attached together and cannot revive a stopped player", async (t) => {
  const video = new Video();
  const peer = new Peer();
  let plays = 0;
  video.play = async () => { plays++; };
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
    invoke: async (command) => command === "viewer_poll_signals" ? batch(1) : undefined });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ontrack);
  for (const kind of ["video", "audio"]) peer.ontrack({ track: { id: kind, kind, stop() {} } });
  await until(() => plays === 1);
  assert.equal(video.srcObject.getTracks().length, 2);
  peer.ontrack({ track: { id: "later", kind: "audio", stop() {} } });
  player.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plays, 1);
  assert.equal(video.srcObject, null);
});

test("a temporary disconnection clears on recovery and preserves autoplay guidance", async (t) => {
  const video = new Video();
  video.blockPlay = true;
  const peer = new Peer();
  const statuses = [];
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(), pollMs: 5,
    onStatus: (status) => statuses.push(status), invoke: async (command) => command === "viewer_poll_signals" ? batch(1) : undefined,
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ontrack);
  peer.ontrack({ track: { id: "video", kind: "video", stop() {} } });
  await until(() => statuses.at(-1).state === "blocked");
  const blocked = statuses.at(-1).error;
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  assert.equal(statuses.at(-1).state, "waiting");
  assert.match(statuses.at(-1).error, /interrupted/);
  assert.equal(collectReport(new Map(), peer, video, player.context).playback_state, "waiting");
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  assert.equal(statuses.at(-1).state, "blocked");
  assert.equal(statuses.at(-1).error, blocked);
  video.blockPlay = false;
  await player.setMuted(true);
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  assert.equal(statuses.at(-1).state, "playing");
  assert.equal(statuses.at(-1).error, null);
});

test("stopping while buffered ICE is applied prevents later peer operations", async (t) => {
  const peer = new Peer();
  let resolveIce;
  peer.addIceCandidate = async () => {
    peer.operations.push("ice");
    await new Promise((resolve) => { resolveIce = resolve; });
  };
  const sent = [];
  const player = new ViewerPlayer({ video: new Video(), peerFactory: () => peer, streamFactory: () => new Stream(),
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return batch(1, [
        { kind: "ice", candidate: "remote", sdp_mid: "0", sdp_mline_index: 0 },
        { kind: "offer", sdp: "offer-sdp" },
      ]);
      if (command === "viewer_send_signal") sent.push(args.signal.kind);
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => resolveIce);
  player.stop();
  resolveIce();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(peer.operations, ["offer", "ice"]);
  assert.deepEqual(sent, []);
  assert.equal(peer.closed, true);
});

test("peer failure releases media and ignores stats that arrive after failure", async (t) => {
  const peer = new Peer();
  const video = new Video();
  const reports = [];
  let resolveStats;
  peer.getStats = () => new Promise((resolve) => { resolveStats = resolve; });
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(),
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return batch(1);
      if (command === "viewer_report_playback") reports.push(args.report);
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => resolveStats);
  let stopped = false;
  peer.ontrack({ track: { id: "video", kind: "video", stop: () => { stopped = true; } } });
  peer.connectionState = "failed";
  peer.onconnectionstatechange();
  resolveStats(new Map());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peer.closed, true);
  assert.equal(stopped, true);
  assert.equal(video.srcObject, null);
  assert.deepEqual(reports.map((report) => report.connection_state), ["failed"]);
  assert.equal(player.context.state, "failed");
});

test("WebRTC stats report decoded video, received audio samples and the selected relay path", () => {
  const stats = new Map([
    ["video", { type: "inbound-rtp", kind: "video", packetsReceived: 12, framesDecoded: 7, bytesReceived: 800 }],
    ["audio", { type: "inbound-rtp", mediaType: "audio", packetsReceived: 20, totalSamplesReceived: 19200, bytesReceived: 300, packetsLost: 1 }],
    ["transport", { type: "transport", selectedCandidatePairId: "pair" }],
    ["pair", { type: "candidate-pair", localCandidateId: "local", remoteCandidateId: "remote", currentRoundTripTime: 0.01, bytesReceived: 1300 }],
    ["local", { candidateType: "host" }], ["remote", { candidateType: "relay" }],
  ]);
  const result = collectReport(stats, new Peer(), new Video(), { state: "playing", error: null, dataReady: true });
  assert.equal(result.video_frames, 7);
  assert.equal(result.audio_samples, 19200);
  assert.equal(result.ice_path_kind, "relay");
  assert.equal(result.rtt_ms, 10);
  assert.equal(result.bytes_received, 1300);
  assert.equal(result.packets_lost, 1);
});

function timingSampler() {
  const context = { state: "playing", error: null, dataReady: true };
  const peer = new Peer();
  return (entries, connection = "connected") => {
    peer.connectionState = connection;
    return collectReport(new Map(entries), peer, new Video(), context).timing;
  };
}
const videoStats = (timestamp, frames, duration) => ({
  type: "inbound-rtp", kind: "video", timestamp, ssrc: 1,
  framesDecoded: frames, totalDecodeTime: duration,
  jitterBufferEmittedCount: frames, jitterBufferDelay: duration * 2,
});
const noTiming = { video_jitter_buffer_ms: null, audio_jitter_buffer_ms: null, video_decode_ms: null, video_receive_to_display_ms: null };

test("receiver timings use per-interval weighted averages in milliseconds", () => {
  const sample = timingSampler();
  const entries = (time, first, second, audioCount, audioDelay) => [
    ["video1", videoStats(time, ...first)], ["video2", { ...videoStats(time, ...second), ssrc: 2 }],
    ["audio", { type: "inbound-rtp", mediaType: "audio", timestamp: time,
      jitterBufferDelay: audioDelay, jitterBufferEmittedCount: audioCount }],
    ["remote", { ...videoStats(time, 10000, 10000), isRemote: true }],
  ];
  assert.deepEqual(sample(entries(1000, [100, 10], [5, 1], 48000, 100)), noTiming);
  // New video: 4 frames / 0.125 seconds, plus 12 frames / 0.375 seconds.
  const measured = sample(entries(2000, [104, 10.125], [17, 1.375], 96000, 1300));
  assert.deepEqual(measured, { ...noTiming, video_decode_ms: 31.25, video_jitter_buffer_ms: 62.5, audio_jitter_buffer_ms: 25 });
  assert.deepEqual(sample(entries(3000, [104, 10.125], [17, 1.375], 96000, 1300)), noTiming,
    "An interval without media must not retain the previous measurement");
});

test("receiver timing treats absent, invalid and reset counters as unavailable", () => {
  for (const invalid of [undefined, null, NaN, Infinity, -1, "1"]) {
    const sample = timingSampler();
    sample([["video", videoStats(1000, 10, 1)]]);
    const broken = { ...videoStats(2000, 20, 2), totalDecodeTime: invalid, jitterBufferDelay: invalid };
    assert.deepEqual(sample([["video", broken]]), noTiming);
    assert.deepEqual(sample([["video", videoStats(3000, 30, 3)]]), noTiming, "Missing data needs a new baseline");
  }
  for (const field of ["framesDecoded", "jitterBufferEmittedCount"]) {
    for (const invalid of [null, 1.5, Infinity, -1, Number.MAX_SAFE_INTEGER + 1]) {
      const sample = timingSampler();
      sample([["video", videoStats(1000, 10, 1)]]);
      const measured = sample([["video", { ...videoStats(2000, 20, 2), [field]: invalid }]]);
      assert.equal(measured[field === "framesDecoded" ? "video_decode_ms" : "video_jitter_buffer_ms"], null);
    }
  }
  const sample = timingSampler();
  sample([["video", videoStats(1000, 100, 10)]]);
  assert.deepEqual(sample([["video", videoStats(2000, 1, 0.5)]]), noTiming);
  assert.equal(sample([["video", videoStats(3000, 2, 0.5)]]).video_decode_ms, 0, "A measured zero is valid");
  assert.deepEqual(sample([["video", videoStats(3000, 3, 0.75)]]), noTiming, "Repeated timestamps are not a new interval");
  assert.deepEqual(sample([["video", videoStats(2500, 4, 1)]]), noTiming, "Timestamp rollback needs a new baseline");
});

test("new streams and connection epochs do not inherit receiver timings", () => {
  const sample = timingSampler();
  sample([["video", videoStats(1000, 10, 1)]]);
  assert.deepEqual(sample([["video", { ...videoStats(2000, 20, 2), ssrc: 2 }]]), noTiming);
  assert.deepEqual(sample([]), noTiming);
  assert.deepEqual(sample([["video", videoStats(3000, 30, 3)]]), noTiming, "Removed streams lose their baselines");
  assert.equal(sample([["video", videoStats(4000, 40, 4)]]).video_decode_ms, 100);
  assert.deepEqual(sample([["video", videoStats(5000, 50, 5)]], "disconnected"), noTiming);
  assert.deepEqual(sample([["video", videoStats(6000, 60, 6)]]), noTiming);
  assert.deepEqual(timingSampler()([["video", videoStats(7000, 70, 7)]]), noTiming, "A replacement viewer starts without timings");
});

class FrameVideo extends Video {
  constructor() { super(); this.callbacks = new Map(); this.nextHandle = 0; this.frames = 0; this.paused = false; }
  requestVideoFrameCallback(callback) { const handle = ++this.nextHandle; this.callbacks.set(handle, callback); return handle; }
  cancelVideoFrameCallback(handle) { this.callbacks.delete(handle); }
  async play() { this.paused = false; await super.play(); }
  pause() { this.paused = true; super.pause(); }
  present(metadata = {}) {
    assert.equal(this.callbacks.size, 1, "Exactly one frame observer should be pending");
    const [handle, callback] = this.callbacks.entries().next().value;
    this.callbacks.delete(handle);
    callback(200, { receiveTime: 100, presentationTime: 130, expectedDisplayTime: 140,
      presentedFrames: ++this.frames, ...metadata });
  }
}

async function framePlayer(t, video = new FrameVideo()) {
  const peer = new Peer();
  const player = new ViewerPlayer({ video, peerFactory: () => peer, streamFactory: () => new Stream(),
    pollMs: 5, statsMs: 60000,
    invoke: async (command, args) => command === "viewer_poll_signals" ? batch(args.generation) : undefined });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ontrack);
  peer.ontrack({ track: { id: "video", kind: "video", stop() {} } });
  await until(() => video.srcObject);
  const sample = () => collectReport(new Map(), peer, video, player.context).timing.video_receive_to_display_ms;
  return { player, peer, video, sample };
}

test("frame timing averages observed frames in receiver-clock milliseconds and expires each report", async (t) => {
  const { video, sample } = await framePlayer(t);
  assert.equal(sample(), null);
  video.present(); // 40 ms, even though callback dispatch at 200 ms was late.
  video.present({ receiveTime: 110 }); // 30 ms.
  assert.equal(sample(), 35);
  assert.equal(sample(), null, "No callback means no fresh measurement, including a hidden or stalled element");
  video.present({ receiveTime: 140, presentationTime: 140, captureTime: -50000 });
  assert.equal(sample(), 0, "Zero is a measurement; captureTime must not enter receiver-only timing");
  video.present({ presentationTime: 150 });
  assert.equal(sample(), 40, "An estimated display time can precede actual compositor submission, as observed in Chrome");
});

test("frame timing ignores unavailable metadata, invalid chronology and duplicate frames", async (t) => {
  const { video, sample } = await framePlayer(t);
  for (const field of ["receiveTime", "presentationTime", "expectedDisplayTime"]) {
    for (const value of [undefined, null, NaN, Infinity, -1, "100"]) {
      video.present({ [field]: value });
      assert.equal(sample(), null, `${field}=${value} must be unavailable`);
    }
  }
  for (const metadata of [{ receiveTime: 131 }, { expectedDisplayTime: 99 },
    { presentedFrames: 0 }, { presentedFrames: 1.5 }, { presentedFrames: Infinity }]) {
    video.present(metadata);
    assert.equal(sample(), null);
  }
  video.present();
  assert.equal(sample(), 40);
  video.present({ presentedFrames: video.frames });
  assert.equal(sample(), null, "Repeated frames must not be counted twice");
  video.present({ presentedFrames: 1 });
  assert.equal(sample(), null, "A frame counter reset starts a new baseline");
  video.present({ presentedFrames: 2 });
  assert.equal(sample(), 40);
});

test("frame observations clear on pause, disconnect, stream replacement and stop", async (t) => {
  const { video, peer, player, sample } = await framePlayer(t);
  video.present();
  video.pause();
  assert.equal(sample(), null);
  video.present();
  assert.equal(sample(), null, "A queued callback during pause cannot publish timing");
  await video.play();
  video.present();
  assert.equal(sample(), 40);
  video.present();
  const oldConnectionCallback = video.callbacks.values().next().value;
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  assert.equal(video.callbacks.size, 0);
  assert.equal(sample(), null);
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  oldConnectionCallback(200, { receiveTime: 100, presentationTime: 130, expectedDisplayTime: 140, presentedFrames: 999 });
  assert.equal(sample(), null);
  assert.equal(video.callbacks.size, 1, "Late callbacks cannot create a second observer");
  video.present();
  const oldStreamCallback = video.callbacks.values().next().value;
  peer.ontrack({ track: { id: "audio", kind: "audio", stop() {} } });
  await until(() => video.srcObject.getTracks().length === 2);
  assert.equal(sample(), null, "A reattached stream must not inherit old frame observations");
  oldStreamCallback(200, { receiveTime: 100, presentationTime: 130, expectedDisplayTime: 140, presentedFrames: 999 });
  assert.equal(sample(), null);
  assert.equal(video.callbacks.size, 1);
  video.present();
  assert.equal(sample(), 40);
  const stoppedContext = player.context;
  const stoppedCallback = video.callbacks.values().next().value;
  player.stop();
  assert.equal(video.callbacks.size, 0);
  assert.equal(stoppedContext.frameObserver, null);
  player.sync(session(2));
  await until(() => player.context?.peer);
  stoppedCallback(200, { receiveTime: 100, presentationTime: 130, expectedDisplayTime: 140, presentedFrames: 1000 });
  assert.equal(sample(), null, "An old generation cannot overwrite replacement timings");
  assert.equal(video.callbacks.size, 0);
});

test("missing or rejected frame callback support does not prevent playback", async (t) => {
  for (const support of ["absent", "cannot-cancel", "throws"]) {
    const video = new FrameVideo();
    if (support === "absent") video.requestVideoFrameCallback = undefined;
    if (support === "cannot-cancel") video.cancelVideoFrameCallback = undefined;
    if (support === "throws") video.requestVideoFrameCallback = () => { throw new Error("unavailable"); };
    const { player, sample } = await framePlayer(t, video);
    assert.equal(player.context.state, "playing");
    assert.equal(sample(), null);
    assert.equal(video.callbacks.size, 0);
    player.stop();
  }
});
