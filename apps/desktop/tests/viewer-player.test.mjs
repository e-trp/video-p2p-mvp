import test from "node:test";
import assert from "node:assert/strict";
import { ViewerPlayer, collectReport } from "../public/viewer-player.mjs";
import { SenderClock } from "../public/sender-clock.mjs";

function clockReply(request, receivedMs, sentMs) {
  const reply = new ArrayBuffer(24);
  new Uint8Array(reply).set(new Uint8Array(request));
  const view = new DataView(reply);
  view.setBigUint64(8, BigInt(Math.round(receivedMs * 1000)));
  view.setBigUint64(16, BigInt(Math.round(sentMs * 1000)));
  return reply;
}

function clockExchange(clock, now, offset = 1_800_000_000_000, forward = 10, reverse = 10, processing = 5) {
  const request = clock.request(now);
  assert.ok(request);
  assert.ok(clock.accept(clockReply(request, now + offset + forward, now + offset + forward + processing),
    now + forward + processing + reverse));
}

test("sender clock maps remote Unix time to receiver performance time after three exchanges", () => {
  const clock = new SenderClock();
  clockExchange(clock, 100);
  clockExchange(clock, 1100);
  assert.equal(clock.estimate(1125), null, "Two exchanges do not establish calibration");
  clockExchange(clock, 2100);
  const estimate = clock.estimate(2125);
  assert.equal(estimate.rtt, 20, "Sender processing must not inflate network RTT");
  assert.equal(estimate.uncertainty, 11);
  assert.deepEqual(clock.toReceiverTime(1_800_000_003_000, 2125), { time: 3000, uncertainty: 11 });
  assert.equal(clock.estimate(3125).uncertainty, 12, "Age adds drift allowance");
  assert.equal(clock.estimate(7125), null, "Stale calibration must expire");
});

test("millisecond receiver ticks preserve calibration for sub-tick round trips", () => {
  const clock = new SenderClock();
  for (const now of [100, 1100, 2100]) clockExchange(clock, now, 500_000, 0.5, 0.5, 0);
  // Both performance.now() readings can fall in the same tick while the sender
  // measures a nonzero processing time in microseconds.
  for (const [now, processing] of [[3100, 0.012], [4100, 0.999]]) {
    const received = now + 500_000;
    assert.ok(clock.accept(clockReply(clock.request(now), received, received + processing), now));
    const estimate = clock.estimate(now);
    assert.equal(estimate.rtt, 0);
    assert.equal(estimate.uncertainty, 1);
    assert.ok(Math.abs(clock.toReceiverTime(received, now).time - now) <= estimate.uncertainty);
  }
  assert.equal(clock.accept(clockReply(clock.request(5100), 505100, 505101), 5100), false);
  assert.equal(clock.estimate(5100), null, "A full tick of excess processing invalidates calibration");
});

test("clock mapping reports asymmetry uncertainty and reconverges after a clock step", () => {
  const clock = new SenderClock();
  for (const now of [100, 1100, 2100]) clockExchange(clock, now, 500_000, 30, 2);
  const mapped = clock.toReceiverTime(503_000, 2137);
  assert.equal(mapped.time, 2986);
  assert.ok(Math.abs(mapped.time - 3000) <= mapped.uncertainty);
  clockExchange(clock, 3100, 510_000, 30, 2);
  assert.equal(clock.estimate(3137), null, "A discontinuity invalidates the old estimate");
  clockExchange(clock, 4100, 510_000, 30, 2);
  clockExchange(clock, 5100, 510_000, 30, 2);
  assert.equal(clock.toReceiverTime(513_000, 5137).time, 2986);
});

test("clock protocol rejects malformed, unsolicited, duplicate, stale and impossible replies", () => {
  const clock = new SenderClock();
  const request = clock.request(100);
  const valid = clockReply(request, 1000, 1005);
  assert.equal(clock.request(1099), null, "Requests are bounded to one per second");
  for (const malformed of ["text", new ArrayBuffer(8), new ArrayBuffer(24)]) {
    assert.equal(clock.accept(malformed, 125), false);
  }
  assert.ok(clock.accept(valid, 125));
  assert.equal(clock.accept(valid, 125), false, "Duplicate response cannot count twice");
  const next = clock.request(1100);
  assert.equal(clock.accept(valid, 1125), false, "Wrong identity must not consume current request");
  assert.ok(clock.accept(clockReply(next, 2000, 2005), 1125));
  for (const [received, sent, elapsed] of [[0, 0, 25], [2, 1, 25], [1000, 2000, 25],
    [1000, 1005, -1], [1000, 1005, 1001], [Number.MAX_SAFE_INTEGER / 1000 + 1, Number.MAX_SAFE_INTEGER / 1000 + 2, 25]]) {
    const invalid = new SenderClock();
    assert.equal(invalid.accept(clockReply(invalid.request(100), received, sent), 100 + elapsed), false);
    assert.equal(invalid.estimate(200), null);
  }
});

test("reset and expiry reject old responses and require new clock convergence", () => {
  const clock = new SenderClock();
  for (const now of [100, 1100, 2100]) clockExchange(clock, now);
  const old = clockReply(clock.request(3100), 4000, 4005);
  clock.reset();
  assert.equal(clock.request(3200), null, "Reset must not bypass the request interval");
  const current = clock.request(4100);
  assert.equal(clock.accept(old, 4125), false);
  assert.ok(clock.accept(clockReply(current, 5100, 5105), 4125));
  assert.equal(clock.estimate(4125), null);
  clockExchange(clock, 10_000);
  assert.equal(clock.estimate(10_025), null);
});

class Video extends EventTarget {
  constructor() { super(); this.muted = true; this.srcObject = null; this.blockPlay = false; }
  ownerDocument = { documentElement: { clientHeight: 720 } };
  getBoundingClientRect() { return { top: 100, bottom: 500 }; }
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

test("control channel calibration is optional, bounded and cleared on disconnect, close and replacement", async (t) => {
  const peer = new Peer();
  const player = new ViewerPlayer({ video: new Video(), peerFactory: () => peer,
    streamFactory: () => new Stream(), pollMs: 5,
    invoke: async (command, args) => command === "viewer_poll_signals" ? batch(args.generation) : undefined });
  t.after(() => player.stop());
  player.sync(session(1));
  await until(() => peer.ondatachannel);
  const channel = { label: "bootstrap-control", readyState: "open", bufferedAmount: 0, sent: [],
    send(data) { this.sent.push(data); }, close() { this.readyState = "closed"; } };
  peer.ondatachannel({ channel });
  await until(() => channel.sent.length === 1);
  const context = player.context;
  assert.equal(context.dataReady, true, "Already-open channels are recognized");
  assert.equal(channel.binaryType, "arraybuffer");
  player.pollSenderClock(context);
  assert.equal(channel.sent.length, 1, "A rapid poll must not flood control data");
  const unknown = { label: "unrecognized", close() { this.closed = true; } };
  peer.ondatachannel({ channel: unknown });
  assert.equal(unknown.closed, true);
  assert.equal(context.controlChannel, channel);
  const lateMessage = channel.onmessage;
  peer.connectionState = "disconnected";
  peer.onconnectionstatechange();
  lateMessage({ data: clockReply(channel.sent[0], 1000, 1005) });
  assert.equal(context.senderClock.pending, null);
  assert.equal(context.senderClock.estimate(performance.now()), null);
  peer.connectionState = "connected";
  peer.onconnectionstatechange();
  channel.bufferedAmount = 8;
  player.pollSenderClock(context);
  assert.equal(channel.sent.length, 1, "Congestion must not enqueue calibration");
  channel.onclose();
  assert.equal(context.controlChannel, null);
  assert.equal(context.dataReady, false);
  assert.equal(channel.onmessage, null);
  player.sync(session(2));
  lateMessage({ data: clockReply(channel.sent[0], 1000, 1005) });
  assert.equal(player.context.senderClock.estimate(performance.now()), null);
  assert.equal(peer.closed, true);
});

test("clock congestion and repeated send failures cannot flood or stop playback", () => {
  const player = new ViewerPlayer({ video: new Video() });
  let attempts = 0;
  const channel = { readyState: "open", bufferedAmount: 8,
    send() { attempts++; throw new Error("channel closed during send"); } };
  const context = { peer: new Peer(), controlChannel: channel, senderClock: new SenderClock() };
  player.pollSenderClock(context);
  assert.equal(attempts, 0);
  channel.bufferedAmount = 0;
  player.pollSenderClock(context);
  player.pollSenderClock(context);
  assert.equal(attempts, 1);
  assert.equal(context.senderClock.pending, null);
  assert.equal(context.peer.closed, false);
});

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

async function gatheringViewer(t, iceServers = []) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const peers = [];
  const sent = [];
  const statuses = [];
  const signals = [
    { kind: "ice", candidate: "early" },
    { kind: "offer", sdp: "original" },
    { kind: "ice", candidate: "late" },
  ];
  const player = new ViewerPlayer({
    video: new Video(), streamFactory: () => new Stream(), onStatus: (status) => statuses.push(status),
    peerFactory: () => {
      const peer = new Peer();
      const id = peers.push(peer);
      peer.connectionState = "connecting";
      peer.iceGatheringState = "gathering";
      peer.addIceCandidate = async ({ candidate }) => peer.operations.push(candidate);
      peer.setLocalDescription = async () => {
        peer.localDescription = { sdp: "answer-" + id };
        peer.emitIce = peer.onicecandidate;
        peer.emitIce({ candidate: { toJSON: () => ({ candidate: "local-" + id }) } });
      };
      return peer;
    },
    invoke: async (command, args) => {
      if (command === "viewer_poll_signals") return { ...batch(1, signals.splice(0)), ice_servers: iceServers };
      if (command === "viewer_send_signal") sent.push(args.signal.sdp ?? args.signal.candidate);
    },
  });
  t.after(() => player.stop());
  player.sync(session(1));
  await new Promise((resolve) => setImmediate(resolve));
  return { player, peers, sent, statuses };
}

test("stalled initial gathering replaces the peer once and publishes only the replacement answer and ICE", async (t) => {
  const { player, peers, sent, statuses } = await gatheringViewer(t);
  const first = peers[0];
  const track = { id: "first", kind: "video", stop() { this.stopped = true; } };
  first.ontrack({ track });
  t.mock.timers.tick(2999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, []);
  assert.equal(first.closed, false);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.closed, true);
  assert.equal(track.stopped, true);
  assert.equal(player.video.srcObject, null);
  assert.match(statuses.at(-1).error, /Local Network/);
  peers[1].iceGatheringState = "complete";
  peers[1].onicegatheringstatechange();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statuses.at(-1).error, null);
  assert.equal(peers[1].remoteDescription.sdp, "original");
  assert.deepEqual(peers[1].operations, ["offer", "early", "answer", "late"]);
  first.emitIce({ candidate: { toJSON: () => ({ candidate: "stale" }) } });
  t.mock.timers.tick(5000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers.length, 2);
  assert.deepEqual(sent, ["answer-2", "local-2"]);
});

test("addresses available after 18 seconds still produce one answer without rejoining", async (t) => {
  const { peers, sent } = await gatheringViewer(t);
  for (let attempt = 0; attempt < 6; attempt++) {
    t.mock.timers.tick(3000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(sent, []);
  const ready = peers.at(-1);
  ready.iceGatheringState = "complete";
  ready.onicegatheringstatechange();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["answer-7", "local-7"]);
  assert.deepEqual(ready.operations, ["offer", "early", "answer", "late"]);
});

test("persistent gathering stalls fall back to trickle ICE within the initial connection budget", async (t) => {
  const { peers, sent } = await gatheringViewer(t);
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.deepEqual(sent, []);
    t.mock.timers.tick(3000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(peers[attempt].closed, true);
  }
  t.mock.timers.tick(10000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers.length, 11);
  assert.equal(peers.at(-1).closed, false);
  assert.deepEqual(sent, ["answer-11", "local-11"]);
});

test("a second local candidate releases the answer even before gathering completes", async (t) => {
  const { peers, sent } = await gatheringViewer(t);
  peers[0].emitIce({ candidate: { toJSON: () => ({ candidate: "another" }) } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["answer-1", "local-1", "another"]);
  assert.equal(peers.length, 1);
});

test("completed gathering with one candidate proceeds immediately on the same peer", async (t) => {
  const { peers, sent } = await gatheringViewer(t);
  peers[0].iceGatheringState = "complete";
  peers[0].onicegatheringstatechange();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["answer-1", "local-1"]);
  assert.equal(peers[0].onicegatheringstatechange, null);
});

test("configured ICE servers retain immediate trickle signaling", async (t) => {
  const { sent } = await gatheringViewer(t, [{ urls: ["stun:example.invalid"] }]);
  assert.deepEqual(sent, ["answer-1", "local-1"]);
});

test("Stop during initial gathering cancels recovery and sends nothing", async (t) => {
  const { player, peers, sent } = await gatheringViewer(t);
  player.stop();
  t.mock.timers.tick(5000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peers.length, 1);
  assert.equal(peers[0].closed, true);
  assert.equal(peers[0].onicegatheringstatechange, null);
  assert.deepEqual(sent, []);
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

test("reconnect reveals an offscreen player before attaching media without scrolling on late tracks", async (t) => {
  const video = new Video();
  const peers = [];
  let box = { top: -200, bottom: 200 };
  let scrolls = 0;
  video.getBoundingClientRect = () => box;
  video.scrollIntoView = () => {
    scrolls++;
    box = { top: 100, bottom: 500 };
  };
  // WebKitGTK can suspend a muted stream that starts outside the viewport.
  const starts = [];
  Object.defineProperty(video, "srcObject", {
    get() { return this.stream ?? null; },
    set(stream) {
      this.stream = stream;
      if (stream) starts.push(box.bottom > 0 && box.top < this.ownerDocument.documentElement.clientHeight);
    },
  });
  const player = new ViewerPlayer({ video, streamFactory: () => new Stream(),
    peerFactory: () => { const peer = new Peer(); peers.push(peer); return peer; },
    invoke: async (command, args) => command === "viewer_poll_signals" ? batch(args.generation) : undefined });
  t.after(() => player.stop());
  const track = (kind) => ({ track: { id: kind, kind, stop() {} } });
  player.sync(session(1));
  await until(() => peers[0]?.ontrack);
  peers[0].ontrack(track("video"));
  await until(() => video.srcObject);
  assert.equal(scrolls, 0, "A partly visible player should stay in place");
  player.stop();

  box = { top: -400, bottom: 0 };
  player.sync(session(2));
  await until(() => peers[1]?.ontrack);
  peers[1].ontrack(track("video"));
  await until(() => video.srcObject);
  assert.deepEqual(starts, [true, true]);
  box = { top: 720, bottom: 1120 };
  peers[1].ontrack(track("audio"));
  await until(() => video.srcObject.getTracks().length === 2);
  assert.equal(scrolls, 1, "Late audio must respect manual scrolling");
  player.sync(session(3));
  await until(() => peers[2]?.ontrack);
  peers[2].ontrack(track("video"));
  player.stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scrolls, 1, "A cancelled attachment must not scroll");
  player.sync(session(4));
  await until(() => peers[3]?.ontrack);
  peers[3].ontrack(track("video"));
  await until(() => video.srcObject);
  assert.equal(starts.at(-1), true, "A player below the viewport should also start in view");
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
const noTiming = { video_jitter_buffer_ms: null, audio_jitter_buffer_ms: null, video_decode_ms: null, video_receive_to_display_ms: null,
  video_capture_to_display_ms: null, av_playout_skew_ms: null, clock_sync_rtt_ms: null, clock_sync_uncertainty_ms: null };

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

function frameReply(request, senderNow, capture) {
  const reply = new ArrayBuffer(36);
  new Uint8Array(reply).set(new Uint8Array(request));
  const view = new DataView(reply);
  view.setBigUint64(12, BigInt(senderNow * 1000));
  view.setBigUint64(20, BigInt(senderNow * 1000));
  view.setBigUint64(28, BigInt(capture * 1000));
  return reply;
}

test("video delay matches the displayed RTP timestamp and uses the frame time, independent of reply arrival", () => {
  const clock = new SenderClock();
  const offset = 1_800_000_000_000;
  clockExchange(clock, 100, offset);
  clockExchange(clock, 1100, offset);
  const frame = { rtpTimestamp: 0, observed: 2080, receiveTime: 2040, expectedDisplayTime: 2070 };
  const request = clock.request(2100, frame);
  assert.equal(request.byteLength, 12);
  const reply = frameReply(request, offset + 2110, offset + 2000);
  const wrong = reply.slice(0);
  new DataView(wrong).setUint32(8, 1);
  assert.equal(clock.accept(wrong, 2120), false);
  assert.equal(clock.accept(reply.slice(0, 35), 2120), false);
  assert.equal(clock.accept(reply, 2120), true);
  assert.equal(clock.estimate(2120).captureToDisplay, 70);
  assert.equal(clock.accept(reply, 2120), false);
  assert.equal(clock.estimate(4079).captureToDisplay, 70);
  assert.equal(clock.estimate(4080).captureToDisplay, null);
});

test("missing, unsafe, future or retired frame timestamps preserve calibration without inventing latency", () => {
  for (const capture of [0, 490000, 502041, 502111, 1e14, 502000]) {
    const clock = new SenderClock();
    clockExchange(clock, 100, 500000);
    clockExchange(clock, 1100, 500000);
    const request = clock.request(2100, { rtpTimestamp: 0xffffffff, observed: 2090, receiveTime: 2040, expectedDisplayTime: 2070 });
    assert.equal(new DataView(request).getUint32(8), 0xffffffff);
    if (capture === 502000) clock.clearFrames();
    assert.ok(clock.accept(frameReply(request, 502110, capture), 2120));
    assert.equal(clock.estimate(2120).captureToDisplay, null);
  }
});

test("legacy senders and frames without a fresh RTP identity retain the original clock protocol", () => {
  for (const rtpTimestamp of [undefined, -1, 0x100000000, 1.5, NaN]) {
    assert.equal(new SenderClock().request(1100, { rtpTimestamp, observed: 1010 }).byteLength, 8);
  }
  const clock = new SenderClock();
  assert.equal(clock.request(1100, { rtpTimestamp: 1, observed: 100 }).byteLength, 8);
  const request = clock.request(2100, { rtpTimestamp: 2, observed: 2090 });
  assert.equal(request.byteLength, 12);
  const fallback = clock.request(3100, { rtpTimestamp: 3, observed: 3090 });
  assert.equal(fallback.byteLength, 8);
  assert.equal(clock.accept(frameReply(request, 502110, 502000), 3110), false);
  assert.ok(clock.accept(clockReply(fallback, 503110, 503110), 3120));
});

test("a missed frame reply temporarily falls back to clock calibration and then recovers", () => {
  const clock = new SenderClock();
  const frame = (now) => ({ rtpTimestamp: 42, observed: now - 20, receiveTime: now - 60, expectedDisplayTime: now - 30 });
  assert.equal(clock.request(100, frame(100)).byteLength, 12);
  for (const now of [1100, 2100, 3100, 4100, 5100]) {
    const request = clock.request(now, frame(now));
    assert.equal(request.byteLength, 8);
    assert.ok(clock.accept(clockReply(request, 500010 + now, 500010 + now), now + 20));
  }
  assert.equal(clock.estimate(5120).captureToDisplay, null);
  const retry = clock.request(6100, frame(6100));
  assert.equal(retry.byteLength, 12);
  assert.ok(clock.accept(frameReply(retry, 506110, 506000), 6120));
  assert.equal(clock.estimate(6120).captureToDisplay, 70);
});

function playoutPair(tick, skew = 0) {
  const stat = (ssrc) => ({ type: "inbound-rtp", ssrc, timestamp: tick * 1000,
    packetsReceived: tick * 30, jitterBufferEmittedCount: tick * 25,
    estimatedPlayoutTimestamp: 4_000_000_000_000 + tick * 1000 });
  const audio = { ...stat(0), mediaType: "audio" };
  audio.estimatedPlayoutTimestamp += skew;
  return [["a", audio], ["v", { ...stat(2), kind: "video" }]];
}

test("A/V playout skew uses sender positions in milliseconds with positive values for audio ahead", () => {
  const sample = timingSampler();
  assert.equal(sample(playoutPair(1)).av_playout_skew_ms, null);
  for (const [tick, skew] of [[2, -15.25], [3, 0], [4, 17.5]]) {
    assert.equal(sample(playoutPair(tick, skew).reverse()).av_playout_skew_ms, skew);
  }
  assert.equal(sample(playoutPair(5), "disconnected").av_playout_skew_ms, null);
  assert.equal(sample(playoutPair(6)).av_playout_skew_ms, null);
  assert.equal(sample(playoutPair(7, -9)).av_playout_skew_ms, -9);
});

test("playout skew rejects missing, ambiguous, stale or mismatched streams", () => {
  for (const change of [
    (pair) => pair.pop(), (pair) => pair.shift(),
    (pair) => pair.push(["other", { ...pair[0][1], ssrc: 3 }]),
    (pair) => { pair[0][0] = "new"; }, (pair) => { pair[1][1].ssrc = 7; },
    (pair) => { pair[0][1].timestamp++; }, (pair) => { pair[0][1].isRemote = true; },
    (pair) => { pair[1][1].kind = "audio"; },
  ]) {
    const sample = timingSampler();
    sample(playoutPair(1));
    const pair = playoutPair(2);
    change(pair);
    assert.equal(sample(pair).av_playout_skew_ms, null);
  }
  for (const field of ["timestamp", "estimatedPlayoutTimestamp", "packetsReceived", "jitterBufferEmittedCount"]) {
    for (const value of [undefined, null, NaN, Infinity, -1, "100", playoutPair(1)[0][1][field]]) {
      const sample = timingSampler();
      sample(playoutPair(1));
      const pair = playoutPair(2);
      pair[0][1][field] = value;
      assert.equal(sample(pair).av_playout_skew_ms, null, field + "=" + value);
    }
  }
});

test("pause and stream replacement cannot carry playout skew into a new interval", async (t) => {
  const { player, peer, video } = await framePlayer(t);
  const measure = (tick) => collectReport(new Map(playoutPair(tick, -20)), peer, video, player.context).timing.av_playout_skew_ms;
  assert.equal(measure(1), null);
  assert.equal(measure(2), -20);
  video.pause();
  assert.equal(measure(3), null);
  await video.play();
  assert.equal(measure(4), null);
  assert.equal(measure(5), -20);
  video.pause();
  await video.play();
  assert.equal(measure(6), null, "Pause between polls resets the baseline");
  assert.equal(measure(7), -20);
  peer.ontrack({ track: { id: "audio", kind: "audio", stop() {} } });
  await until(() => video.srcObject.getTracks().length === 2);
  assert.equal(measure(8), null);
  assert.equal(measure(9), -20);
});
