// DOM actions in the actual Tauri window. IPC, media, and session objects are never mocked.
// The source-picker race check gates delivery of real IPC responses, without changing their data.
(async () => {
  if (window.__videoP2pGuiQaStarted) return;
  window.__videoP2pGuiQaStarted = true;
  const invoke = window.__TAURI__.core.invoke;
  const config = await invoke("gui_qa_configuration");
  const results = [];
  const errors = [];
  const evidence = { scenario: config.scenario, userAgent: navigator.userAgent, results, errors };
  const peers = [];
  // Observe real browser peers for failure evidence without changing their configuration or methods.
  // Some WebKitGTK builds omit WebRTC; non-media QA still exercises the shell.
  if (typeof window.RTCPeerConnection === "function") {
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(target, args) {
        const peer = Reflect.construct(target, args);
        peers.push(peer);
        for (const event of ["connectionstatechange", "iceconnectionstatechange", "icegatheringstatechange", "signalingstatechange"]) {
          peer.addEventListener(event, () => {
            const transition = { time: Date.now(), event, connection: peer.connectionState,
              ice: peer.iceConnectionState, gathering: peer.iceGatheringState, signaling: peer.signalingState,
              visibility: document.visibilityState };
            const history = evidence.negotiationEvents ??= [];
            history.push(transition);
            if (history.length > 100) history.shift();
            // Request transport evidence before production failure handling closes the peer.
            void peer.getStats().then((stats) => {
              transition.stats = [...stats.values()].filter((stat) =>
                ["transport", "candidate-pair", "local-candidate", "remote-candidate"].includes(stat.type));
            }).catch((error) => { transition.statsError = String(error); });
          });
        }
        return peer;
      },
    });
  }
  const el = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const row = (id, label) => [...el(id).querySelectorAll("div")]
    .find((item) => item.querySelector("dt")?.textContent === label)?.querySelector("dd")?.textContent;
  const snapshot = () => invoke("session_snapshot");
  const persist = () => invoke("gui_qa_report", { payload: JSON.stringify(evidence, null, 2) });
  window.addEventListener("error", (event) => errors.push(String(event.message)));
  window.addEventListener("unhandledrejection", (event) => errors.push(String(event.reason)));
  async function until(predicate, label, timeout = 10000) {
    const deadline = Date.now() + timeout;
    while (!(await predicate())) {
      if (Date.now() >= deadline) throw new Error(`Timed out: ${label}`);
      await sleep(50);
    }
  }
  async function idle() {
    await sleep(120);
    await until(() => !document.body.classList.contains("is-busy"), "UI action completion");
    await sleep(120);
  }
  async function click(id) {
    assert(!el(id).disabled, `${id} unexpectedly disabled`);
    el(id).click();
    await idle();
  }
  function input(id, value) {
    el(id).value = value;
    el(id).dispatchEvent(new Event("input", { bubbles: true }));
  }
  async function change(id, value) {
    assert(!el(id).disabled, `${id} unexpectedly disabled`);
    if (el(id).type === "checkbox") el(id).checked = value;
    else el(id).value = value;
    el(id).dispatchEvent(new Event("change", { bubbles: true }));
    await idle();
  }
  function form(room, signaling = config.signaling_addr, ice = "") {
    input("room", room); input("signaling", signaling); input("ice-servers", ice);
  }
  async function check(name, action) {
    evidence.running = name;
    await persist();
    const started = Date.now();
    try {
      const details = await action();
      results.push({ name, result: details?.qaResult ?? "PASS", durationMs: Date.now() - started, details });
    } catch (error) {
      const video = el("viewer-video");
      const peer = peers.at(-1);
      const stats = peer ? [...(await peer.getStats()).values()]
        .filter((stat) => ["transport", "candidate-pair", "local-candidate", "remote-candidate"].includes(stat.type)) : [];
      results.push({ name, result: "FAIL", durationMs: Date.now() - started,
        error: `${error.message ?? error}\n${error.stack ?? ""}`, commandResult: el("command-result").textContent,
        overview: el("overview-role").textContent, snapshot: await snapshot(),
        player: { width: video.videoWidth, height: video.videoHeight, paused: video.paused,
          muted: video.muted, currentTime: video.currentTime, readyState: video.readyState,
          status: el("viewer-playback-status").textContent, secure: isSecureContext,
          visibility: document.visibilityState, observation: await observePlayback(),
          tracks: video.srcObject?.getTracks().map((track) => ({ kind: track.kind, state: track.readyState })) },
        peer: peer ? { connection: peer.connectionState, ice: peer.iceConnectionState,
          gathering: peer.iceGatheringState, signaling: peer.signalingState, stats } : null });
    }
    await persist();
  }
  async function focusQaWindow() {
    // Focus alone cannot restore a window hidden since the preceding QA phase.
    await invoke("gui_qa_visibility", { visible: true });
    await until(async () => {
      const state = await invoke("gui_qa_window_state");
      return state.visible && state.focused && document.visibilityState === "visible";
    }, "visible foreground QA controls");
  }
  async function observePlayback() {
    const video = el("viewer-video");
    const peer = peers.at(-1);
    const stats = peer ? [...(await peer.getStats()).values()] : [];
    return { time: Date.now(), window: await invoke("gui_qa_window_state"),
      visibility: document.visibilityState, focused: document.hasFocus(),
      connection: peer?.connectionState ?? null, width: video.videoWidth, height: video.videoHeight,
      readyState: video.readyState, paused: video.paused, currentTime: video.currentTime,
      elementFrames: video.getVideoPlaybackQuality?.().totalVideoFrames ?? null,
      webkitFrames: video.webkitDecodedFrameCount ?? null,
      rtcFrames: stats.filter((s) => s.type === "inbound-rtp" && (s.kind ?? s.mediaType) === "video")
        .reduce((sum, s) => sum + (s.framesDecoded ?? 0), 0) };
  }
  async function hideViewer() {
    await invoke("gui_qa_visibility", { visible: false });
    await until(() => document.visibilityState === "hidden", "controlled hidden viewer");
  }
  async function observeHiddenPlayback() {
    await until(async () => {
      evidence.hiddenPlayback = await observePlayback();
      return evidence.hiddenPlayback.connection === "connected" && evidence.hiddenPlayback.rtcFrames > 3;
    }, "controlled hidden video decoding");
    assert(!evidence.hiddenPlayback.window.visible && evidence.hiddenPlayback.visibility === "hidden",
      "Visibility regression did not hide the real native window");
  }
  async function visibleViewerPlayback(matchesSize = ({ width, height }) => width === 64 && height === 36) {
    const observations = evidence.playbackObservations ??= [];
    let observation;
    await until(async () => {
      observation = await observePlayback();
      observations.push({ phase: evidence.running, ...observation });
      if (observations.length > 120) observations.shift();
      // The initial boot focus check cannot establish visibility later in the run.
      // Keep the element-frame/pixel acceptance; WebRTC decode counters alone are insufficient.
      const foreground = observation.window.visible && observation.window.focused
        && observation.visibility === "visible";
      if (!foreground) await invoke("gui_qa_visibility", { visible: true });
      if (foreground && observation.connection === "connected" && matchesSize(observation)
        && observation.readyState >= 2 && !observation.paused
        && observation.elementFrames > 3) return true;
      await sleep(200);
      return false;
    }, "visible Tauri video readiness (see playbackObservations)", 20000);
    return observation;
  }
  const checkpoint = (name, publish = false) => invoke("gui_qa_checkpoint", { name, publish });
  const checkpointWait = (name) => until(() => checkpoint(name), `native checkpoint ${name}`, 30000);
  async function refresh() { await click("flow-refresh-btn"); }
  async function checkPlayoutSkew(expectAudio) {
    const field = "av_playout_skew_ms";
    if (expectAudio) {
      await until(async () => Number.isFinite((await snapshot()).viewer_timing[field]),
        "paired sender playout timestamps", 12000);
    }
    await refresh();
    const displayed = row("capture-runtime", "A/V Playout Skew (estimated, + audio ahead)");
    const value = (await snapshot()).viewer_timing[field];
    assert(expectAudio ? /^-?[0-9]+\.[0-9]ms$/.test(displayed) && Number.isFinite(value)
      : displayed === "n/a" && value === null, "Incorrect A/V skew availability or units");
    return { displayed, skewMs: value };
  }
  async function movingFixturePixels(video, blue = false) {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    // A connected player can still show black or a frame from the previous route.
    // Sample clear background above the moving square, away from window edges.
    const samples = [];
    (evidence.fixtureSamples ??= []).push({ phase: evidence.running, samples });
    let pixel;
    await until(() => {
      context.drawImage(video, 0, 0);
      const colorAt = (height) => [...context.getImageData(Math.floor(canvas.width * 0.8),
        Math.floor(canvas.height * height), 1, 1).data];
      pixel = colorAt(0.4);
      samples.push({ time: video.currentTime, pixel, bottom: colorAt(0.9) });
      return pixel[1] > 30 && pixel[1] < 110 && (blue
        ? pixel[2] > 140 && pixel[0] < 80 : pixel[0] > 140 && pixel[2] < 80);
    }, "expected native fixture color", 5000);
    const firstFrame = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let changedPixels = 0;
    await until(async () => {
      await sleep(200);
      context.drawImage(video, 0, 0);
      const nextFrame = context.getImageData(0, 0, canvas.width, canvas.height).data;
      changedPixels = 0;
      for (let i = 0; i < firstFrame.length; i += 4) {
        if (Math.abs(firstFrame[i] - nextFrame[i]) > 40
          || Math.abs(firstFrame[i + 1] - nextFrame[i + 1]) > 40
          || Math.abs(firstFrame[i + 2] - nextFrame[i + 2]) > 40) changedPixels++;
      }
      return changedPixels > 200;
    }, "moving native fixture pixels", 5000);
    return { width: canvas.width, height: canvas.height, pixel, changedPixels };
  }

  const routes = [
    { route: "silent", marker: "alternate", video: config.native_source_id, app: config.silent_app },
    { route: "off", marker: "off", video: config.native_source_id, app: null },
    { route: "follow", marker: "follow", video: config.native_source_id, app: null },
    { route: "tone", marker: "restored", video: config.native_alternate_source_id, app: config.tone_app },
  ];

  async function verifyAudioOff() {
    const state = await snapshot();
    assert(state.selected_source_id === config.native_source_id && !state.selected_source_audio
      && state.audio_application_id === null && !el("source-audio").checked
      && el("audio-source").disabled && el("audio-source").value === "",
      "Separate application audio was restored or replaced by source audio");
    return state;
  }

  async function prepareAudioRestart() {
    await change("auto-refresh-enabled", false);
    await change("source-picker", config.native_source_id);
    const invalid = await invoke("select_capture_source", { source_id: config.native_source_id,
      include_audio: true, audio_application_id: config.native_alternate_source_id });
    assert(!invalid.ok, "A window was accepted as an audio application");
    for (const step of ["reset", "restart"]) {
      if (!el("source-audio").checked) await change("source-audio", true);
      await change("audio-source", config.silent_app);
      const state = await snapshot();
      assert(state.selected_source_audio && state.audio_application_id === config.silent_app,
        "Separate audio was not selected before " + step);
      if (step === "reset") {
        await click("reset-btn");
        await verifyAudioOff();
      }
    }
    return { selected: config.silent_app };
  }

  async function switchAudioRoutes() {
    for (const { route, marker, video, app } of routes) {
      await check(`Host routes ${route} audio`, async () => {
        await focusQaWindow();
        const enabled = route !== "off";
        if (route === "tone") await change("source-picker", video);
        if (route === "off") await change("source-audio", false);
        else {
          if (!el("source-audio").checked) await change("source-audio", true);
          if (app) await change("audio-source", app);
        }
        const stopped = await snapshot();
        assert(stopped.selected_source_id === video && stopped.audio_application_id === app
          && stopped.selected_source_audio === enabled && stopped.capture_runtime_status === "not_started",
          "Route change did not stop capture or select the requested sources");
        if (!enabled) assert(el("audio-source").disabled, "Audio route enabled during opt-out");
        await click("start-capture-btn");
        await until(async () => {
          const state = await snapshot();
          return state.capture_runtime_status === "running"
            && state.encoded_video_frame_count > stopped.encoded_video_frame_count + 5
            && (!enabled || state.encoded_audio_packet_count > stopped.encoded_audio_packet_count + 20);
        }, "new audio route publication");
        const running = await snapshot();
        if (!enabled) assert(running.encoded_audio_packet_count === stopped.encoded_audio_packet_count,
          "Host published audio after opt-out");
        return { route, stopped, running };
      });
      assert(results.at(-1).result === "PASS", "Audio route change failed");
      await checkpoint(marker + "-host", true);
      await checkpointWait(marker + "-viewer");
    }
  }

  async function sampleRouteAudio(route, audio, analyser) {
    // WebKit can throttle timers and suspend the analyser when another window
    // covers the viewer. Keep interrupted samples separate from the visible run.
    const readings = [];
    let visibleCount = 0;
    let started = audio.currentTime;
    const deadline = performance.now() + 12000;
    let exerciseHide = route === "follow";
    while (visibleCount < 32) {
      if (exerciseHide && visibleCount === 1) {
        exerciseHide = false;
        await hideViewer();
      }
      await sleep(50);
      assert(performance.now() < deadline, "No continuous visible PCM interval");
      if (document.visibilityState !== "visible") {
        (evidence.interruptedAudio ??= []).push({ route, visibleCount,
          observation: await audioObservation(audio, analyser) });
        await focusQaWindow();
        visibleCount = 0;
        started = audio.currentTime;
        continue;
      }
      readings.push(decodedAudio(analyser, audio).rms);
      visibleCount++;
    }
    assert(audio.state === "running" && audio.currentTime > started + 1, "Audio analyser suspended");
    return { minRms: Math.min(...readings), maxRms: Math.max(...readings) };
  }

  async function observeAudioRoutes(peer, generation, audio, analyser) {
    for (const { route, marker } of routes) {
      await checkpointWait(marker + "-host");
      await focusQaWindow();
      await check(`Viewer receives ${route} audio with the selected video`, async () => {
        const video = el("viewer-video");
        await visibleViewerPlayback(({ width }) => width > 100);
        // Allow audio from the previous route to drain before checking for leakage.
        await sleep(1800);
        const before = await snapshot();
        const pixels = await movingFixturePixels(video, route === "tone");
        const { minRms, maxRms } = await sampleRouteAudio(route, audio, analyser);
        const after = await snapshot();
        const packets = after.received_audio_packet_count - before.received_audio_packet_count;
        const observation = { route, packets, minRms, maxRms, pixels };
        (evidence.audioRoutes ??= []).push(observation);
        assert(peers.at(-1) === peer && after.viewer_generation === generation && peer.connectionState === "connected",
          "Audio switch replaced the viewer");
        assert(after.decoded_video_frame_count > before.decoded_video_frame_count + 5, "Fixture video stalled");
        assert(route === "off" ? packets === 0 : packets > 20, "Unexpected audio packet progress");
        const expectTone = route === "tone" || route === "follow";
        assert(expectTone ? minRms > 0.001 : maxRms <= 0.0001, "Wrong decoded application signal");
        return observation;
      });
      assert(results.at(-1).result === "PASS", "Routed playback failed");
      await checkpoint(marker + "-viewer", true);
    }
  }

  const presetSequence = ["economy", "balanced", "high", "standard"];
  async function switchVideoPresets() {
    await checkpointWait("initial-viewer");
    for (const id of presetSequence) {
      await check(`Restart native capture with ${id}`, async () => {
        await focusQaWindow();
        await click("stop-capture-btn");
        const stopped = await snapshot();
        assert(!el("video-preset").disabled && stopped.capture_runtime_status !== "running", "Capture still active");
        await change("video-preset", id);
        assert((await snapshot()).video_preset === id, "Preset did not persist");
        await click("start-capture-btn");
        await until(async () => {
          const state = await snapshot();
          return state.capture_runtime_status === "running"
            && state.encoded_video_frame_count > stopped.encoded_video_frame_count + 5
            && state.encoded_audio_packet_count > stopped.encoded_audio_packet_count + 20;
        }, "fresh publication after preset change");
        const state = await snapshot();
        assert(state.video_preset === id && el("video-preset").disabled
          && state.selected_source_id === config.native_source_id && state.selected_source_audio,
          "Capture controls changed during restart");
        return state;
      });
      assert(results.at(-1).result === "PASS", "Preset restart failed");
      await checkpoint(`preset-${id}-host`, true);
      await checkpointWait(`preset-${id}-viewer`);
    }
  }

  async function verifyVideoPresets(analyser, audio) {
    const peer = peers.at(-1);
    const generation = (await snapshot()).viewer_generation;
    const video = el("viewer-video");
    const { video_presets: presets } = await invoke("project_status");
    const videoStats = async () => [...(await peer.getStats()).values()].find((stat) =>
      stat.type === "inbound-rtp" && (stat.kind ?? stat.mediaType) === "video");
    for (const [index, id] of ["standard", ...presetSequence].entries()) {
      if (index) await checkpointWait(`preset-${id}-host`);
      await check(`Verify decoded ${id} video and audio`, async () => {
        const profile = presets.find((item) => item.id === id);
        await focusQaWindow();
        await visibleViewerPlayback(({ width, height }) => height === profile.max_height
          && width > 100 && width <= profile.max_width);
        const pixels = await movingFixturePixels(video);
        const before = await videoStats();
        await sleep(3000);
        const after = await videoStats();
        const seconds = (after.timestamp - before.timestamp) / 1000;
        const fps = (after.framesDecoded - before.framesDecoded) / seconds;
        const bitrateBps = (after.bytesReceived - before.bytesReceived) * 8 / seconds;
        const pcm = await audioObservation(audio, analyser);
        (evidence.presetAudio ??= []).push({ id, pcm });
        assert(peer === peers.at(-1) && peer.connectionState === "connected"
          && (await snapshot()).viewer_generation === generation, "Preset change replaced the peer");
        assert(pcm.context === "running" && pcm.rms > 0.001, "Preset change lost the tone");
        assert(after.ssrc === before.ssrc && seconds > 2 && fps > 0 && fps <= profile.fps + 2
          && Number.isFinite(bitrateBps) && bitrateBps > 0, "Invalid decoded rate: " + JSON.stringify({ before, after }));
        return { profile, pixels, seconds, fps, bitrateBps, pcm };
      });
      await checkpoint(index ? `preset-${id}-viewer` : "initial-viewer", true);
    }
  }
  function decodedAudio(analyser, audio) {
    const pcm = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(pcm);
    return { rms: Math.sqrt(pcm.reduce((sum, value) => sum + value * value, 0) / pcm.length),
      context: audio.state, audioTime: audio.currentTime };
  }
  async function audioObservation(audio, analyser) {
    const stats = [...(await peers.at(-1).getStats()).values()].find((stat) =>
      stat.type === "inbound-rtp" && (stat.kind ?? stat.mediaType) === "audio");
    return { ...decodedAudio(analyser, audio), visibility: document.visibilityState,
      packets: stats?.packetsReceived, samples: stats?.totalSamplesReceived,
      energy: stats?.totalAudioEnergy, level: stats?.audioLevel, concealed: stats?.concealedSamples };
  }
  async function measurePlayback(analyser, audio) {
    await focusQaWindow();
    await checkpoint("measurement-ready", true);
    await checkpointWait("measurement-start");
    const samples = evidence.playbackSamples = [];
    const start = performance.now();
    const peer = peers.at(-1);
    try {
      for (let i = 0; i <= 10; i++) {
        if (i) await sleep(1000);
        const state = await snapshot();
        const video = el("viewer-video");
        const timing = state.viewer_timing;
        samples.push({ elapsedMs: performance.now() - start, width: video.videoWidth, height: video.videoHeight,
          visibility: document.visibilityState, paused: video.paused, connection: peer.connectionState,
          pcm: config.native_audio ? decodedAudio(analyser, audio) : null,
          frames: state.decoded_video_frame_count, audioPackets: state.received_audio_packet_count,
          videoMs: timing.video_capture_to_display_ms, skewMs: timing.av_playout_skew_ms,
          uncertaintyMs: timing.clock_sync_uncertainty_ms });
        assert(peers.at(-1) === peer && peer.connectionState === "connected" && !video.paused
          && document.visibilityState === "visible", "Playback interrupted during measurement");
      }
    } catch (error) {
      // The supervisor rejects short intervals immediately. Save the cause before signalling it.
      evidence.measurementFailure = { error: String(error), observation: await observePlayback() };
      await persist();
      throw error;
    } finally {
      await checkpoint("measurement-end", true);
      await checkpointWait("measurement-saved");
    }
    const first = samples[0], last = samples.at(-1);
    assert(last.frames > first.frames && samples.some((sample) => Number.isFinite(sample.videoMs)),
      "Missing video progress or capture-to-display samples");
    if (config.native_audio) {
      assert(samples.every(({ pcm }, i) => pcm.context === "running" && pcm.rms > 0.001
        && (!i || pcm.audioTime > samples[i - 1].pcm.audioTime)), "Missing fresh tone during CPU sampling");
      assert(last.audioPackets > first.audioPackets && samples.some((sample) => Number.isFinite(sample.skewMs)),
        "Missing audio progress or playout skew");
    } else {
      assert(samples.every((sample) => sample.audioPackets === 0 && sample.skewMs === null),
        "Audio opt-out reported audio or playout skew");
    }
    return { frames: last.frames - first.frames, elapsedMs: last.elapsedMs - first.elapsedMs };
  }
  async function selectPreferenceSource() {
    const options = [...el("source-picker").options];
    assert(options.length > 0, "No source/fallback options");
    const native = row("capture-catalog", "Origin") !== "blueprintfallback";
    const selected = native ? config.native_source_id : options[0].value;
    assert(selected && options.some((option) => option.value === selected),
      "Persistent QA fixture is absent from the source catalog");
    await change("source-picker", selected);
    if (!el("source-audio").disabled) await change("source-audio", false);
    const state = await snapshot();
    assert(state.selected_source_id === selected && !state.selected_source_audio, "Source/audio choice not applied");
    return { source: selected, sourceLabel: state.source_label, native };
  }
  async function stopRemainsStopped() {
    await click("stop-btn");
    for (let n = 0; n < 3; n++) await refresh();
    const state = await snapshot();
    assert(state.stage === "stopped", `Stop revived session: ${state.stage}`);
    assert(el("viewer-video").srcObject === null, "Stop retained viewer media");
    if (state.viewer_generation != null) {
      assert(!(await invoke("viewer_poll_signals", { generation: state.viewer_generation })).active, "Stopped generation remains active");
    }
    assert(row("recovery-status", "State") === "stopped", "Stopped recovery not rendered");
    return state.recovery_state;
  }
  try {
    await until(async () => {
      const state = await invoke("gui_qa_window_state");
      return state.focused && state.visible;
    }, "foreground Tauri QA window");
    await until(() => el("runtime-badge")?.textContent === "Tauri runtime connected"
      && !el("spec").textContent.includes("loading..."), "real Tauri boot", 15000);
    // load() installs UI listeners after the initial refresh and specification have resolved.
    await sleep(150);
    await check("Runtime and complete initial render", async () => {
      assert(!document.body.textContent.includes("loading..."), "Initial loading placeholders remain");
      assert(el("spec").textContent.length > 100, "Rust specification command did not load");
      assert(row("session", "Mode") === "idle", "Fresh/restored app did not start idle");
      assert(el("viewer-playback").hidden && el("viewer-sound-btn").disabled, "Idle player controls are active");
      const nativeWindow = await invoke("gui_qa_window_state");
      if (nativeWindow.linux_webrtc_enabled != null) {
        assert(nativeWindow.linux_webrtc_enabled, "Linux WebView did not enable WebRTC");
        assert(nativeWindow.linux_media_stream_enabled, "Linux WebView did not enable MediaStream");
      }
      return { nativeWindow,
        webRtcAvailable: typeof window.RTCPeerConnection === "function",
        permission: row("capture-catalog", "Permission"), origin: row("capture-catalog", "Origin"),
        sources: el("source-picker").options.length, width: innerWidth, height: innerHeight };
    });

    if (config.scenario === "controls" || config.scenario === "window-visibility") {
      await check("QA controls restore a hidden native window", async () => {
        const before = await snapshot();
        await invoke("gui_qa_visibility", { visible: false });
        await until(async () => !(await invoke("gui_qa_window_state")).visible
          && document.visibilityState === "hidden", "controlled hidden QA window");
        await focusQaWindow();
        const windowState = await invoke("gui_qa_window_state");
        assert(windowState.visible && windowState.focused && document.visibilityState === "visible",
          "QA controls did not restore native/document visibility and focus");
        const after = await snapshot();
        assert(after.mode === before.mode && after.viewer_generation === before.viewer_generation,
          "Restoring the QA window changed the session");
        return { windowState, visibility: document.visibilityState };
      });
    }
    if (config.scenario === "controls") {
      await check("Idle capture and reconnect guards", async () => {
        for (const id of ["start-capture-btn", "stop-capture-btn", "publish-media-btn", "host-debug-btn", "reconnect-btn"])
          assert(el(id).disabled, `Idle enabled ${id}`);
        form("", ""); await refresh();
        assert(el("host-prototype-btn").disabled && el("viewer-prototype-btn").disabled, "Empty configuration enables prototype start");
      });
      await check("Local demo and shared busy state", async () => {
        el("local-demo-btn").click();
        assert(document.body.classList.contains("is-busy"), "Action does not enter busy state");
        assert([...document.querySelectorAll("button")].every((button) => button.disabled), "Concurrent actions remain enabled");
        await idle();
        const state = await snapshot();
        assert(state.mode === "host" && state.stage === "mock_streaming", "Demo state incorrect");
        assert(state.room === "local-demo" && state.active_peer === "local viewer demo", "Demo labels incorrect");
        assert(state.capture_runtime_status === "not_started" && !state.signaling_connected, "Demo starts real capture/signaling");
        assert(el("overview-role").textContent === "host / mock_streaming", "Demo overview incorrect");
      });
      await check("Stop remains stopped after repeated refresh", stopRemainsStopped);
      await check("Reset returns idle and disables reconnect", async () => {
        await click("reset-btn");
        assert((await snapshot()).mode === "idle" && el("reconnect-btn").disabled, "Reset retained role");
      });
      await check("Save and render escaped configuration", async () => {
        form('qa-<img src=x onerror="window.qaInjected=1">', config.signaling_addr, "stun:127.0.0.1:3478");
        await click("save-btn");
        assert(row("session", "Room") === el("room").value, "Room text not rendered literally");
        assert(!el("session").querySelector("img") && !window.qaInjected, "Room markup executed");
        assert((await snapshot()).ice_server_count === 1, "ICE configuration not saved");
      });
      await check("Invalid ICE is rejected without overwriting saved config", async () => {
        const before = await snapshot();
        input("ice-servers", "https://invalid.example"); await click("save-btn");
        assert(el("command-result").classList.contains("tone-bad"), "Invalid ICE shows success");
        assert(el("command-result").textContent.includes("invalid ICE"), "Validation lacks useful message");
        assert((await snapshot()).ice_servers === before.ice_servers, "Invalid ICE replaced saved config");
      });
      await check("Auto Refresh preserves all unsaved session fields", async () => {
        await change("refresh-interval", "1");
        form("unsaved-room", "127.0.0.1:65534", "stun:unsaved.example:3478");
        el("room").blur();
        await sleep(2200);
        assert(el("room").value === "unsaved-room" && el("signaling").value === "127.0.0.1:65534"
          && el("ice-servers").value === "stun:unsaved.example:3478", "Background refresh destroys form draft");
      });
      await check("Auto Refresh toggle and interval boundaries persist", async () => {
        for (const interval of ["1", "3", "5", "10", "15"]) {
          await change("refresh-interval", interval);
          assert((await snapshot()).ui_refresh_interval_secs === Number(interval), `Interval ${interval} not applied`);
        }
        await change("auto-refresh-enabled", false);
        assert(el("refresh-interval").disabled && !(await snapshot()).ui_auto_refresh_enabled, "Refresh disable not applied");
      });
      await check("Prototype buttons respond to edits without Auto Refresh", async () => {
        input("room", ""); input("signaling", ""); await refresh();
        assert(el("host-prototype-btn").disabled && el("viewer-prototype-btn").disabled, "Empty form allows prototype start");
        form("tauri-gui-qa");
        assert(!el("host-prototype-btn").disabled && !el("viewer-prototype-btn").disabled, "Valid edits leave prototype buttons disabled");
        input("room", "");
        assert(el("host-prototype-btn").disabled && el("viewer-prototype-btn").disabled, "Cleared room leaves start enabled");
        form("tauri-gui-qa");
      });
      await check("Source selection and audio opt-out persist", selectPreferenceSource);
      await check("Prepare Host signals without starting native capture", async () => {
        form("tauri-gui-qa"); await refresh(); await click("host-btn");
        const state = await snapshot();
        assert(state.mode === "host" && state.signaling_connected && state.local_offer_ready, "Host negotiation did not start");
        assert(state.capture_runtime_status === "not_started", "Prepare Host starts capture");
        assert(!el("start-capture-btn").disabled, "Prepared host cannot start capture");
      });
      await check("Debug action remains separate from encoded capture", async () => {
        await click("host-debug-btn");
        const state = await snapshot();
        assert(state.encoded_video_frame_count === 0 && state.encoded_audio_packet_count === 0, "Debug payload counted as encoded media");
        assert(state.capture_runtime_status === "not_started", "Debug action starts capture");
      });
      await check("Start Native Capture and Host Prototype expose blocked permission", async () => {
        if (row("capture-catalog", "Origin") !== "blueprintfallback") {
          return { qaResult: "BLOCKED", reason: "This permission-denied regression requires the fallback catalog" };
        }
        await click("start-capture-btn");
        await click("poll-capture-btn");
        const blocked = await snapshot();
        assert(["permission_required", "permission_denied", "failed"].includes(blocked.capture_runtime_status), "Fallback reports active capture");
        assert(["permission_required", "permission_denied", "failed"].includes(row("capture-runtime", "Status")), "Capture permission status not rendered");
        assert(!el("command-result").textContent.includes("undefined"), "Fallback capture error lost its reason");
        await click("host-prototype-btn");
        const state = await snapshot();
        assert(state.mode === "host" && state.signaling_connected, "Host Prototype did not prepare signaling");
        assert(state.capture_runtime_status !== "running", "Fallback reports live capture");
        assert(el("command-result").classList.contains("tone-warn") || el("command-result").classList.contains("tone-bad"), "Host Prototype hides blocked capture");
        await click("stop-capture-btn");
        return { captureStatus: blocked.capture_runtime_status, permission: blocked.capture_permission_state };
      });
      await check("Host Stop and edited reconnect rebuild role", async () => {
        await stopRemainsStopped();
        assert(!el("reconnect-btn").disabled, "Stopped host cannot reconnect");
        form("tauri-gui-reconnect"); await click("reconnect-btn");
        const state = await snapshot();
        assert(state.mode === "host" && state.room === "tauri-gui-reconnect" && state.signaling_connected, "Edited reconnect did not rebuild host");
        assert(state.capture_runtime_status === "not_started", "Reconnect starts host capture automatically");
        await click("stop-btn");
      });
      await check("Unavailable signaling exposes recovery guidance", async () => {
        form("tauri-gui-offline", "127.0.0.1:0"); await click("join-btn");
        const state = await snapshot();
        assert(!state.signaling_connected && state.reconnect_recommended, "Offline signaling lacks reconnect guidance");
        assert(row("recovery-status", "State") === "signaling_unavailable", "Offline recovery not rendered");
        await click("stop-btn");
      });
      await check("Save stable preferences and Reset reloads them", async () => {
        form("tauri-gui-saved", config.signaling_addr, "stun:127.0.0.1:3478"); await click("save-btn");
        input("room", "discarded-draft"); await click("reset-btn");
        assert(el("room").value === "tauri-gui-saved" && el("ice-servers").value === "stun:127.0.0.1:3478", "Reset did not restore saved settings");
        evidence.saved = await snapshot();
      });
      await check("Diagnostics expand and Clear Logs updates UI", async () => {
        const details = document.querySelector("details.diagnostics");
        details.querySelector("summary").click();
        assert(details.open, "Diagnostics cannot expand");
        await click("clear-logs-btn");
        assert((await snapshot()).logs.length <= 1, "Logs not cleared");
        assert(el("spec").textContent.length > 100, "Diagnostics specification disappeared");
      });
      for (const width of [1120, 800, 600]) {
        await check(`Window layout at ${width}px`, async () => {
          await invoke("gui_qa_resize", { width, height: 760 });
          await until(() => innerWidth === width, "native window resize");
          const overflow = [...document.querySelectorAll("main *")].filter((item) => {
            const box = item.getBoundingClientRect(); return box.width > 0 && box.right > innerWidth + 1;
          }).slice(0, 10).map((item) => ({ tag: item.tagName, id: item.id, class: item.className, text: item.textContent.slice(0, 90) }));
          assert(document.documentElement.scrollWidth <= innerWidth + 1, `Horizontal overflow: ${document.documentElement.scrollWidth}/${innerWidth}; ${JSON.stringify(overflow)}`);
          const required = ["room", "signaling", "source-picker", "save-btn", "stop-btn", "reset-btn"];
          for (const id of required) {
            const box = el(id).getBoundingClientRect();
            assert(box.width > 20 && box.left >= 0 && box.right <= innerWidth + 1, `${id} clipped horizontally`);
          }
          return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth };
        });
      }
    } else if (config.scenario === "source-picker") {
      await change("refresh-interval", "1");
      await check("Focused source options survive Auto Refresh", async () => {
        const picker = el("source-picker");
        picker.focus();
        const options = [...picker.options];
        assert(options.length > 1, "Two sources are required for selection regression");
        const value = picker.value;
        await sleep(2200);
        assert(options.every((option, index) => picker.options[index] === option), "Auto Refresh replaced focused source options");
        assert(picker.value === value, "Auto Refresh changed focused selection");
        picker.blur();
        return { sources: options.length, selected: value,
          nativeOpenStateSupported: CSS.supports("selector(select:open)") };
      });
      el("source-picker").blur();
      await change("auto-refresh-enabled", false);
      await check("Source change survives an older refresh response", async () => {
        const picker = el("source-picker");
        const original = picker.value;
        await change("source-picker", original);
        const chosen = [...picker.options].find((option) => option.value !== original).value;
        let releaseRefresh;
        let releaseSelection;
        const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
        const selectionGate = new Promise((resolve) => { releaseSelection = resolve; });
        let catalogs = 0;
        let refreshReady = false;
        const submitted = [];
        const tauri = window.__TAURI__;
        const gatedInvoke = async (command, args) => {
          if (command === "select_capture_source") submitted.push({ ...args });
          const ordinal = command === "capture_catalog" ? ++catalogs : 0;
          const result = await invoke(command, args);
          if (ordinal === 1) { refreshReady = true; await refreshGate; }
          if (ordinal === 2) await selectionGate;
          return result;
        };
        window.__TAURI__ = { ...tauri, core: { ...tauri.core, invoke: gatedInvoke } };
        try {
          el("flow-refresh-btn").click();
          await until(() => refreshReady, "older catalog response");
          picker.value = chosen;
          picker.dispatchEvent(new Event("change", { bubbles: true }));
          releaseRefresh();
          // Deliver the older refresh before the former handler's metadata request.
          await sleep(150);
          releaseSelection();
          await until(() => submitted.length > 0, "source selection IPC");
          await idle();
          const state = await snapshot();
          assert(submitted[0].source_id === chosen, `Selected ${chosen}, submitted ${submitted[0].source_id}`);
          assert(state.selected_source_id === chosen && picker.value === chosen, "Selected source did not survive refresh");
          return { original, chosen, submitted, persisted: state.selected_source_id };
        } finally {
          releaseRefresh(); releaseSelection();
          window.__TAURI__ = tauri;
        }
      });
      await check("Selected source and audio opt-out survive focused refresh and blur", async () => {
        const picker = el("source-picker");
        const chosen = picker.value;
        assert(!el("source-audio").disabled, "An audio-capable source is required");
        await change("source-audio", false);
        picker.focus();
        await refresh();
        assert(picker.value === chosen && !el("source-audio").checked, "Focused refresh changed source/audio choice");
        picker.blur();
        await refresh();
        const state = await snapshot();
        assert(state.selected_source_id === chosen && !state.selected_source_audio, "Blur discarded persisted source/audio choice");
        return { source: chosen, audio: state.selected_source_audio };
      });
      await check("Unavailable source is rejected without selecting a different source", async () => {
        const picker = el("source-picker");
        const previous = (await snapshot()).selected_source_id;
        // A stale menu entry models a window disappearing before its selection reaches Rust.
        const unavailable = new Option("Unavailable QA window", "qa-source-no-longer-present");
        picker.add(unavailable);
        await change("source-picker", unavailable.value);
        assert(el("command-result").classList.contains("tone-bad"), "Missing source was accepted");
        assert((await snapshot()).selected_source_id === previous, "Missing source silently selected another window");
        unavailable.remove();
        picker.blur();
        await refresh();
        assert(picker.value === previous, "Refresh did not restore the authoritative source");
      });
      await check("Failed catalog/session refresh preserves confirmed source controls", async () => {
        form("catalog-refresh-qa"); await refresh(); await click("host-btn");
        const before = await snapshot();
        const picker = el("source-picker");
        assert(before.selected_source_id && !el("start-capture-btn").disabled, "Prepared host source controls are unavailable");
        const originalTauri = window.__TAURI__;
        const originalInvoke = originalTauri.core.invoke;
        const failures = [];
        const failingInvoke = async (command, args) => {
          const value = await originalInvoke(command, args);
          if (["session_snapshot", "capture_catalog"].includes(command)) {
            failures.push(command);
            throw new Error("Controlled refresh delivery failure");
          }
          return value;
        };
        window.__TAURI__ = { ...originalTauri, core: { ...originalTauri.core, invoke: failingInvoke } };
        try {
          // The preceding action may still have its post-action refresh in flight.
          await until(async () => {
            await refresh();
            return failures.includes("session_snapshot") && failures.includes("capture_catalog");
          }, "controlled refresh failures");
          await sleep(150);
          assert(picker.value === before.selected_source_id && !picker.disabled,
            "Failed refresh discarded the confirmed source options");
          assert(!el("start-capture-btn").disabled && row("session", "Mode") === "host",
            "Failed refresh replaced confirmed host controls with idle/preview state");
          assert(el("runtime-badge").textContent.includes("incomplete"), "Stale diagnostics are not marked");
        } finally {
          window.__TAURI__ = originalTauri;
        }
        await refresh();
        await until(() => el("runtime-badge").textContent === "Tauri runtime connected", "refresh recovery");
        assert((await snapshot()).selected_source_id === before.selected_source_id, "Recovery changed the selected source");
        await click("stop-btn");
        return { failures, selectedSource: before.selected_source_id };
      });
      await check("Window commands remain responsive while a session command waits", async () => {
        await invoke("gui_qa_hold_session");
        await until(() => invoke("gui_qa_session_held"), "controlled session contention");
        const pending = invoke("session_snapshot");
        const windowState = await invoke("gui_qa_window_state");
        const held = await invoke("gui_qa_session_held");
        const session = await pending;
        assert(windowState.visible && held, "Session command blocked the native main thread until the lock was released");
        assert(session.stage === "stopped", "Queued session command did not return its real result");
        for (const [command, args] of [["unknown_qa_command", {}], ["select_capture_source", {}]]) {
          let rejected = false;
          try { await invoke(command, args); } catch { rejected = true; }
          assert(rejected, `Invalid IPC request did not reject: ${command}`);
        }
        return { windowState, held, stage: session.stage };
      });
    } else if (config.scenario === "preferences") {
      await check("Save preferences with a source owned by the runner", async () => {
        await selectPreferenceSource();
        await change("video-preset", "balanced");
        const rejected = await invoke("set_video_preset", { preset: "invalid" });
        assert(!rejected.ok && rejected.session.video_preset === "balanced", "Invalid video quality changed the profile");
        assert(el("video-preset-info").textContent.includes("960×540 at 24 fps"), "Wrong capture limits");
        await change("refresh-interval", "15");
        await change("auto-refresh-enabled", false);
        form("tauri-gui-saved", config.signaling_addr, "stun:127.0.0.1:3478");
        await click("save-btn");
        evidence.saved = await snapshot();
        return evidence.saved;
      });
    } else if (config.scenario === "restore" || config.scenario === "removed-source") {
      await check("Preferences survive actual application restart", async () => {
        const state = await snapshot();
        assert(el("room").value === "tauri-gui-saved" && el("signaling").value === config.signaling_addr, "Session settings not restored");
        assert(state.ice_server_count === 1 && !state.ui_auto_refresh_enabled && state.ui_refresh_interval_secs === 15, "ICE/refresh preferences not restored");
        assert(state.video_preset === "balanced" && el("video-preset").value === "balanced", "Video quality not restored");
        assert(config.expected_source_id, "Missing exact saved source ID from the preceding process");
        if (config.scenario === "restore") {
          assert(state.selected_source_id === config.expected_source_id && !state.selected_source_audio,
            "Exact source/audio preferences not restored");
        }
        assert(state.mode === "idle" && state.viewer_generation == null, "Restart restores an active session");
        return { source: state.selected_source_id, interval: state.ui_refresh_interval_secs };
      });
      if (config.scenario === "removed-source") {
        await check("Closed fixture is removed without silently selecting another source", async () => {
          if (config.expected_source_id !== config.native_source_id) {
            assert(!config.expected_source_id?.startsWith("macos-"),
              "Saved native source is not the runner's controlled fixture");
            return { qaResult: "BLOCKED", reason: "Native source removal requires Screen Recording permission" };
          }
          await until(async () => {
            await refresh();
            return row("capture-catalog", "Origin") === "runtime"
              && ![...el("source-picker").options].some((option) => option.value === config.expected_source_id);
          }, "closed fixture leaves native catalog");
          const state = await snapshot();
          assert(state.selected_source_id === null && state.mode === "idle",
            "Missing source was retained or silently replaced in an idle session");
          assert(state.logs.some((line) => line.includes(`capture source dropped from refreshed catalog: ${config.expected_source_id}`)),
            "Missing-source cleanup was not observed");
          return { removedSource: config.expected_source_id, state };
        });
      }
    } else if (config.scenario === "audio-restart") {
      await check("Reset disables separate audio before reselection and quit", prepareAudioRestart);
    } else if (config.scenario === "native-host" || config.scenario === "native-host-visibility") {
      if (config.tone_app) await check("Relaunch restores the video with audio off", verifyAudioOff);
      await check("Native host ready", async () => {
        assert(config.native_source_id, "Missing fixture source ID");
        await change("auto-refresh-enabled", false);
        await refresh();
        assert([...el("source-picker").options].some((option) => option.value === config.native_source_id),
          "Fixture is absent from native catalog; check Screen Recording permission");
        await change("source-picker", config.native_source_id);
        await change("source-audio", config.native_audio);
        form("native-playback-qa"); await refresh(); await click("host-prototype-btn");
        await until(async () => {
          await refresh();
          return (await snapshot()).capture_runtime_status === "running";
        }, "native capture running");
        const state = await snapshot();
        assert(state.video_preset === "standard", "Wrong default video quality");
        assert(el("video-preset").disabled, "Video quality must be locked during capture");
        assert(state.selected_source_id === config.native_source_id && state.selected_source_audio === config.native_audio,
          "Host did not preserve fixture selection");
        return state;
      });
      assert(results.at(-1).result === "PASS", "Native source startup failed");
      await check("Native publication runs without host diagnostic polling", async () => {
        // session_snapshot and Refresh both pump signaling. Observe capture only
        // so the foreground viewer cannot depend on the host WebView's timers.
        await until(async () => {
          const state = (await invoke("poll_capture_stream")).session;
          evidence.negotiationHost = { time: Date.now(), window: await invoke("gui_qa_window_state"),
            visibility: document.visibilityState, snapshot: state };
          await persist();
          return state.transport_state === "connected" && state.stage === "live_webrtc";
        }, "native viewer connected", 30000);
        if (config.scenario === "native-host-visibility") {
          // Keep the hidden interval separate from the visible publication check.
          await checkpointWait("viewer-visible");
        }
        const before = await snapshot();
        await sleep(2200);
        const after = await snapshot();
        evidence.publication = { beforeVideo: before.encoded_video_frame_count,
          afterVideo: after.encoded_video_frame_count, beforeAudio: before.encoded_audio_packet_count,
          afterAudio: after.encoded_audio_packet_count };
        assert(!after.ui_auto_refresh_enabled, "Host polling is enabled");
        assert(after.encoded_video_frame_count > before.encoded_video_frame_count + 5, "Native video publication stalled");
        if (config.native_audio) assert(after.encoded_audio_packet_count > before.encoded_audio_packet_count + 20, "Native audio publication stalled");
        else assert(after.encoded_audio_packet_count === 0, "Audio opt-out published encoded audio");
        return { before, after };
      });
      if (config.scenario === "native-host-visibility") await checkpoint("publication-checked", true);
      if (config.video_presets) await switchVideoPresets();
      if (config.native_alternate_source_id) {
        await checkpointWait("initial-viewer");
        if (config.tone_app) await switchAudioRoutes();
        else for (const [sourceId, label, published, observed] of [
          [config.native_alternate_source_id, "silent alternate", "alternate-host", "alternate-viewer"],
          [config.native_source_id, "original tone", "restored-host", "restored-viewer"],
        ]) {
          await check(`Source change stops capture before starting ${label}`, async () => {
            await focusQaWindow();
            await change("source-picker", sourceId);
            const stopped = await snapshot();
            assert(stopped.selected_source_id === sourceId && stopped.capture_runtime_status !== "running", "Source change retained old capture");
            await sleep(1200); const settled = await snapshot();
            assert(settled.encoded_video_frame_count === stopped.encoded_video_frame_count
              && settled.encoded_audio_packet_count === stopped.encoded_audio_packet_count, "Old source published after selection completed");
            await click("start-capture-btn");
            await until(async () => (await snapshot()).encoded_video_frame_count > settled.encoded_video_frame_count + 5,
              "new source publication");
            return { stopped, running: await snapshot() };
          });
          assert(results.at(-1).result === "PASS", "Source switch failed");
          await checkpoint(published, true);
          await checkpointWait(observed);
        }
        await checkpointWait("source-closed");
        await check(config.tone_app ? "Closing the audio application stops capture and rejects reselection"
          : "Closing the captured source and refreshing stops publication", async () => {
          await focusQaWindow();
          await until(async () => {
            await refresh();
            return ![...el("source-picker").options].some((option) => option.value === config.native_source_id);
          }, "closed source leaves catalog");
          const before = await snapshot();
          if (config.tone_app) {
            assert(before.selected_source_id === config.native_alternate_source_id && !before.selected_source_audio
              && before.audio_application_id === null && !el("source-audio").checked, "Route loss did not clear audio");
            const stale = await invoke("select_capture_source", { source_id: before.selected_source_id,
              include_audio: true, audio_application_id: config.tone_app });
            assert(!stale.ok && !stale.session.selected_source_audio, "Closed audio application was accepted");
          }
          assert(before.selected_source_id !== config.native_source_id && before.capture_runtime_status !== "running", "Closed source retained active capture");
          await sleep(1500); const after = await snapshot();
          assert(after.encoded_video_frame_count === before.encoded_video_frame_count
            && after.encoded_audio_packet_count === before.encoded_audio_packet_count, "Closed source or fallback keeps publishing");
          return { before, after };
        });
        assert(results.at(-1).result === "PASS", "Source closure failed");
        await checkpoint("closure-host", true);
      }
      await until(() => invoke("gui_qa_stop_requested"), "viewer completion", 45000);
      await check("Native host Stop releases capture and publication", async () => {
        await focusQaWindow();
        await stopRemainsStopped();
        const before = await snapshot(); await sleep(1200); const after = await snapshot();
        assert(after.capture_runtime_status !== "running", "Stop retained capture");
        assert(after.encoded_video_frame_count === before.encoded_video_frame_count
          && after.encoded_audio_packet_count === before.encoded_audio_packet_count, "Publication continued after Stop");
        return after;
      });
    } else if (config.scenario === "native-viewer" || config.scenario === "native-viewer-visibility") {
      const hiddenStart = config.scenario === "native-viewer-visibility";
      let connectedPeer;
      let generation;
      await change("auto-refresh-enabled", false);
      let mediaReady = false;
      let audio;
      let source;
      let analyser;
      let gain;
      try {
        await check("Native window pixels decode in the desktop viewer", async () => {
          form("native-playback-qa"); await refresh();
          if (hiddenStart) await hideViewer();
          await click("viewer-prototype-btn");
          if (hiddenStart) {
            await observeHiddenPlayback();
            connectedPeer = peers.at(-1);
            generation = (await snapshot()).viewer_generation;
          }
          const video = el("viewer-video");
          await visibleViewerPlayback(({ width }) => width > 100);
          if (hiddenStart) assert(peers.at(-1) === connectedPeer && (await snapshot()).viewer_generation === generation,
            "Restoring visibility replaced the native viewer peer or generation");
          assert(video.muted, "Native viewer did not start muted");
          const pixels = await movingFixturePixels(video);
          if (hiddenStart) await checkpoint("viewer-visible", true);
          mediaReady = true;
          return { ...pixels, state: await snapshot() };
        });
        await check(config.native_audio ? "Native audio reaches decoded PCM with viewer polling disabled"
          : "Native audio opt-out retains video without audio", async () => {
          assert(mediaReady, "Native video prerequisite failed");
          await focusQaWindow();
          const before = await snapshot();
          let peak = 0;
          let rms = 0;
          if (config.native_audio) {
            audio = new AudioContext();
            await Promise.race([audio.resume(), sleep(5000).then(() => { throw new Error("Web Audio activation timed out"); })]);
            source = audio.createMediaStreamSource(el("viewer-video").srcObject);
            analyser = audio.createAnalyser();
            gain = audio.createGain(); gain.gain.value = 0;
            source.connect(analyser); analyser.connect(gain); gain.connect(audio.destination);
            const history = evidence.initialAudio = [];
            await until(async () => {
              if (!history.length || performance.now() - history.at(-1).ms >= 500) {
                history.push({ ms: performance.now(), ...await audioObservation(audio, analyser) });
              }
              const pcm = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(pcm);
              peak = Math.max(...pcm.map(Math.abs));
              rms = Math.sqrt(pcm.reduce((sum, value) => sum + value * value, 0) / pcm.length);
              return rms > 0.001;
            }, "nonzero decoded native PCM");
          }
          await sleep(2200);
          const after = await snapshot();
          assert(!after.ui_auto_refresh_enabled && after.decoded_video_frame_count > before.decoded_video_frame_count + 5, "Native video stalled without polling");
          if (config.native_audio) {
            // Some WebKitGTK engines omit totalSamplesReceived. Verify fresh decoded PCM
            // and advancing RTP on every engine instead of requiring an optional statistic.
            const fresh = decodedAudio(analyser, audio);
            const packets = after.received_audio_packet_count - before.received_audio_packet_count;
            evidence.nativeAudio = { initialRms: rms, fresh, packets, visibility: document.visibilityState };
            assert(packets > 0, "Native audio packets stalled");
            assert(fresh.context === "running" && fresh.rms > 0.001, "Fresh decoded PCM is silent or suspended");
          }
          else assert(after.received_audio_sample_count === 0 && after.received_audio_packet_count === 0, "Audio opt-out reached the viewer");
          return { peak, rms, audioContext: audio?.state, before, after, outputGain: 0 };
        });
        await check("Native video capture-to-display estimate reaches the viewer", async () => {
          assert(mediaReady, "Native video prerequisite failed");
          await visibleViewerPlayback(({ width }) => width > 100);
          const video = el("viewer-video");
          let metadata = null;
          if (typeof video.requestVideoFrameCallback === "function") {
            const handle = video.requestVideoFrameCallback((_now, frame) => { metadata = frame; });
            try { await until(() => metadata, "native frame metadata", 5000); }
            finally { video.cancelVideoFrameCallback(handle); }
          }
          const supported = Number.isInteger(metadata?.rtpTimestamp)
            && [metadata.receiveTime, metadata.presentationTime, metadata.expectedDisplayTime].every(Number.isFinite)
            && peers.at(-1).localDescription.sdp.includes("http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time");
          const field = "video_capture_to_display_ms";
          await until(async () => {
            const value = (await snapshot()).viewer_timing[field];
            return supported ? Number.isFinite(value) && value >= 0 : value === null;
          }, "native frame correlation", 8000);
          await refresh();
          const displayed = row("capture-runtime", "Video Capture to Display (sample, estimated)");
          assert(supported ? /^[0-9]+\.[0-9]ms$/.test(displayed) : displayed === "n/a", "Incorrect video delay row");
          const uncertainty = row("capture-runtime", "Clock Mapping Uncertainty (estimated)");
          if (supported) assert(/^[0-9]+\.[0-9]ms$/.test(uncertainty), "Missing video clock uncertainty");
          return { supported, displayed, uncertainty };
        });
        if (config.measure_playback && mediaReady) {
          await check("Native A/V playout skew follows audio selection", () => checkPlayoutSkew(config.native_audio));
          await check("Native playback advances during CPU sampling", () => measurePlayback(analyser, audio));
        }
        if (config.video_presets) await verifyVideoPresets(analyser, audio);
        if (hiddenStart && mediaReady) await checkpointWait("publication-checked");
        if (config.native_alternate_source_id) {
          assert(mediaReady && audio?.state === "running", "Source lifecycle requires decoded native audio/video");
          const originalPeer = peers.at(-1);
          const originalGeneration = (await snapshot()).viewer_generation;
          const readPcm = () => decodedAudio(analyser, audio).rms;
          await checkpoint("initial-viewer", true);
          if (config.tone_app) await observeAudioRoutes(originalPeer, originalGeneration, audio, analyser);
          else for (const [silent, published, observed] of [
            [true, "alternate-host", "alternate-viewer"],
            [false, "restored-host", "restored-viewer"],
          ]) {
            await checkpointWait(published);
            await focusQaWindow();
            await check(silent ? "Viewer decodes the silent alternate source" : "Viewer resumes original pixels and PCM without reconnect", async () => {
              const before = await snapshot();
              const pixels = await movingFixturePixels(el("viewer-video"), silent);
              // Drain packets and decoder concealment from the preceding source before measuring.
              await sleep(1500);
              let rms = readPcm();
              if (!silent) await until(() => { rms = readPcm(); return rms > 0.001; }, "restored tone PCM");
              let maxRms = rms;
              const end = Date.now() + 1200;
              while (Date.now() < end) { maxRms = Math.max(maxRms, readPcm()); await sleep(50); }
              const after = await snapshot();
              assert(peers.at(-1) === originalPeer && after.viewer_generation === originalGeneration, "Source change recreated the viewer peer");
              assert(after.decoded_video_frame_count > before.decoded_video_frame_count + 5
                && after.received_audio_sample_count > before.received_audio_sample_count + 48000, "Replacement video/audio stream did not advance");
              if (silent) assert(maxRms <= 0.0001, `Original tone leaked into silent source: ${maxRms}`);
              return { pixels, rms, maxRms, before, after };
            });
            assert(results.at(-1).result === "PASS", "Replacement playback failed");
            await checkpoint(observed, true);
          }
          await checkpointWait("closure-host");
          await focusQaWindow();
          await check("Source closure stops new decoded media without replacing the viewer", async () => {
            await sleep(1500);
            await focusQaWindow();
            const before = await snapshot();
            const pcm = await sampleRouteAudio("closed", audio, analyser);
            const after = await snapshot();
            evidence.closureAudio = { ...pcm, observation: await audioObservation(audio, analyser) };
            assert(after.decoded_video_frame_count === before.decoded_video_frame_count
              && after.received_audio_packet_count === before.received_audio_packet_count,
              "Viewer continues receiving media after source closure");
            assert(peers.at(-1) === originalPeer && after.viewer_generation === originalGeneration, "Source closure replaced viewer peer");
            assert(pcm.maxRms <= 0.0001, `Tone persists after source closure: ${pcm.maxRms}`);
            return { before, after, ...pcm };
          });
        }
        await check("Native viewer sound controls preserve mute state", async () => {
          assert(mediaReady, "Native video prerequisite failed");
          await click("viewer-sound-btn");
          assert(!el("viewer-video").muted, "Enable Sound did not unmute native playback");
          await click("viewer-sound-btn");
          assert(el("viewer-video").muted, "Mute Sound did not mute native playback");
          return { gesture: "programmatic DOM clicks; audible output is not certified" };
        });
        await check("Native viewer Stop ends tracks and prevents revival", async () => {
          const peer = peers.at(-1);
          const tracks = el("viewer-video").srcObject?.getTracks() ?? [];
          assert(mediaReady && tracks.length > 0, "No native media tracks to stop");
          if (hiddenStart) assert(peer === connectedPeer && (await snapshot()).viewer_generation === generation,
            "Native viewer peer or generation changed before Stop");
          await stopRemainsStopped();
          const timing = (await snapshot()).viewer_timing;
          assert(timing.video_capture_to_display_ms === null && timing.av_playout_skew_ms === null,
            "Stop retained video delay or A/V skew");
          assert(tracks.every((track) => track.readyState === "ended") && peer.signalingState === "closed", "Native viewer retained peer/tracks");
          return { tracks: tracks.map((track) => ({ kind: track.kind, state: track.readyState })) };
        });
      } finally {
        source?.disconnect(); analyser?.disconnect(); gain?.disconnect();
        if (audio) await audio.close();
      }
    } else if (config.scenario === "viewer" || config.scenario === "viewer-visibility") {
      // Preserve timing evidence even if calibration never reaches the IPC report.
      const { SenderClock } = await import("/sender-clock.mjs");
      const originalAccept = SenderClock.prototype.accept;
      const exchanges = evidence.clockExchanges = [];
      SenderClock.prototype.accept = function(data, now) {
        const sent = this.pending?.sent;
        const accepted = originalAccept.call(this, data, now);
        const view = data instanceof ArrayBuffer && [24, 36].includes(data.byteLength) ? new DataView(data) : null;
        const header = view?.byteLength === 36 ? 12 : 8;
        const processing = view ? (Number(view.getBigUint64(header + 8)) - Number(view.getBigUint64(header))) / 1000 : null;
        exchanges.push({ now, sent, elapsed: sent === undefined ? null : now - sent, processing,
          accepted, consistent: this.consistent, sample: this.sample });
        if (exchanges.length > 32) exchanges.shift();
        return accepted;
      };
      await change("auto-refresh-enabled", false);
      let mediaReady = false;
      if (config.scenario === "viewer-visibility") await hideViewer();
      await check("Join Viewer with Auto Refresh disabled negotiates real media", async () => {
        form("playback-probe"); await refresh(); await click("viewer-prototype-btn");
        const peer = peers.at(-1);
        const generation = (await snapshot()).viewer_generation;
        if (config.scenario === "viewer-visibility") await observeHiddenPlayback();
        const visible = await visibleViewerPlayback();
        assert(peers.at(-1) === peer && (await snapshot()).viewer_generation === generation,
          "Restoring visibility replaced the viewer peer/generation");
        assert(!el("viewer-playback").hidden && el("viewer-video").muted, "Viewer absent or not muted at startup");
        assert(el("viewer-video").videoWidth === 64 && el("viewer-video").videoHeight === 36, "Incorrect decoded dimensions");
        const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 36;
        const context = canvas.getContext("2d"); context.drawImage(el("viewer-video"), 0, 0);
        const pixel = [...context.getImageData(32, 18, 1, 1).data];
        assert(pixel[0] > 140 && pixel[1] > 30 && pixel[1] < 100 && pixel[2] < 70, `Wrong decoded pixel: ${pixel}`);
        mediaReady = true;
        return { pixel, visible, state: await snapshot() };
      });
      if (config.scenario === "viewer-visibility") {
        await check("Visible playback recovers after the window is hidden again", async () => {
          assert(mediaReady, "Initial visible playback prerequisite failed");
          const peer = peers.at(-1);
          const generation = (await snapshot()).viewer_generation;
          await invoke("gui_qa_visibility", { visible: false });
          await until(() => document.visibilityState === "hidden", "second controlled hide");
          const hidden = await observePlayback();
          assert(!hidden.window.visible, "Second hide retained native visibility");
          await sleep(1200);
          const restored = await visibleViewerPlayback();
          await until(() => el("viewer-video").getVideoPlaybackQuality().totalVideoFrames > hidden.elementFrames + 3,
            "new visible frames after restoring window");
          assert(peers.at(-1) === peer && (await snapshot()).viewer_generation === generation,
            "Visibility change rebuilt the viewer");
          return { hidden, restored, advanced: await observePlayback() };
        });
      }
      await check("Decoded video/audio continues without diagnostic polling", async () => {
        if (!mediaReady) return { qaResult: "BLOCKED", reason: "Visible decoded playback prerequisite failed; see readiness evidence" };
        const visibleBefore = await visibleViewerPlayback();
        const audio = new AudioContext();
        let source;
        let analyser;
        let gain;
        try {
          source = audio.createMediaStreamSource(el("viewer-video").srcObject);
          analyser = audio.createAnalyser();
          gain = audio.createGain(); gain.gain.value = 0;
          source.connect(analyser); analyser.connect(gain); gain.connect(audio.destination);
          await Promise.race([audio.resume(), sleep(5000).then(() => { throw new Error("Web Audio activation timed out"); })]);
          let peak = 0;
          const sample = () => {
            const pcm = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(pcm);
            return Math.max(...pcm.map(Math.abs));
          };
          await until(() => { peak = sample(); return peak > 0.001; }, "nonzero decoded synthetic PCM");
          const before = await snapshot();
          await sleep(1800);
          const after = await snapshot();
          const visibleAfter = await visibleViewerPlayback();
          const freshPeak = sample();
          assert(after.decoded_video_frame_count > before.decoded_video_frame_count + 5, "Video does not advance");
          assert(visibleAfter.elementFrames > visibleBefore.elementFrames + 5, "Visible video frames do not advance");
          assert(after.received_audio_sample_count > before.received_audio_sample_count + 48000, "Audio does not advance");
          assert(freshPeak > 0.001, "Fresh decoded PCM is silent");
          assert(!after.ui_auto_refresh_enabled, "Viewer enabled refresh to stream");
          return { beforeFrames: before.decoded_video_frame_count, afterFrames: after.decoded_video_frame_count,
            beforeSamples: before.received_audio_sample_count, afterSamples: after.received_audio_sample_count,
            visibleBefore, visibleAfter, peak, freshPeak, outputGain: 0 };
        } finally {
          source?.disconnect(); analyser?.disconnect(); gain?.disconnect();
          await audio.close();
        }
      });
      await check("Receiver interval timings reach the diagnostic table", async () => {
        assert(mediaReady, "Decoded playback prerequisite failed");
        const definitions = [
          ["video_jitter_buffer_ms", "Video Buffer (interval avg)", "video", "jitterBufferDelay", "jitterBufferEmittedCount"],
          ["audio_jitter_buffer_ms", "Audio Buffer (interval avg)", "audio", "jitterBufferDelay", "jitterBufferEmittedCount"],
          ["video_decode_ms", "Video Decode (interval avg)", "video", "totalDecodeTime", "framesDecoded"],
        ];
        const stats = [...(await peers.at(-1).getStats()).values()];
        const supported = definitions.filter(([, , kind, duration, count]) => stats.some((stat) =>
          stat.type === "inbound-rtp" && !stat.isRemote && (stat.kind ?? stat.mediaType) === kind
          && Number.isFinite(stat[duration]) && stat[duration] >= 0 && stat[count] > 0));
        await until(async () => {
          const state = await snapshot();
          return supported.every(([name]) => Number.isFinite(state.viewer_timing[name]));
        }, "receiver timing IPC");
        await refresh();
        const displayed = Object.fromEntries(definitions.map(([name, label]) => [name, row("capture-runtime", label)]));
        for (const [name] of supported) assert(/^[0-9]+\.[0-9]ms$/.test(displayed[name]), `Missing timing row: ${name}`);
        return { supported: supported.map(([name]) => name), displayed, state: await snapshot() };
      });
      await check("Frame presentation timing reaches the diagnostic table when metadata is available", async () => {
        assert(mediaReady, "Decoded playback prerequisite failed");
        await visibleViewerPlayback();
        const video = el("viewer-video");
        let metadata = null;
        if (typeof video.requestVideoFrameCallback === "function") {
          let handle;
          try {
            handle = video.requestVideoFrameCallback((_now, frame) => { metadata = frame; });
            await until(() => metadata, "visible video frame metadata", 5000);
          } finally { video.cancelVideoFrameCallback(handle); }
        }
        const supported = Boolean(metadata && [metadata.receiveTime, metadata.presentationTime,
          metadata.expectedDisplayTime].every(Number.isFinite));
        const field = "video_receive_to_display_ms";
        await until(async () => {
          const value = (await snapshot()).viewer_timing[field];
          return supported ? Number.isFinite(value) && value >= 0 : value === null;
        }, "frame presentation timing IPC");
        await refresh();
        const displayed = row("capture-runtime", "Video Receive to Display (observed avg, estimated)");
        assert(supported ? /^[0-9]+\.[0-9]ms$/.test(displayed) : displayed === "n/a", "Incorrect frame timing row");
        return { supported, metadata, displayed, timing: (await snapshot()).viewer_timing };
      });
      await check("Sender clock calibration reaches diagnostics without Auto Refresh", async () => {
        if (!mediaReady) return { qaResult: "BLOCKED", reason: "Decoded playback prerequisite failed" };
        const fields = [
          ["clock_sync_rtt_ms", "Sender Clock RTT"],
          ["clock_sync_uncertainty_ms", "Clock Mapping Uncertainty (estimated)"],
        ];
        let lastClockState;
        await until(async () => {
          lastClockState = await snapshot();
          return fields.every(([name]) => Number.isFinite(lastClockState.viewer_timing[name]));
        }, "sender clock calibration", 8000);
        assert(!lastClockState.ui_auto_refresh_enabled, "Clock calibration enabled diagnostic polling");
        await refresh();
        const displayed = Object.fromEntries(fields.map(([name, label]) => [name, row("capture-runtime", label)]));
        for (const [name] of fields) assert(/^[0-9]+\.[0-9]ms$/.test(displayed[name]), `Missing sender clock row: ${name}`);
        return { displayed, timing: lastClockState.viewer_timing };
      });
      await check("Signed A/V playout skew reaches the diagnostic table", () => checkPlayoutSkew(true));
      await check("Sound control state and pause/resume", async () => {
        if (!mediaReady) return { qaResult: "BLOCKED", reason: "Visible decoded playback prerequisite failed; trusted gestures remain separate QA" };
        await visibleViewerPlayback();
        await click("viewer-sound-btn");
        assert(!el("viewer-video").muted && el("viewer-sound-btn").textContent === "Mute Sound", "Enable Sound did not update state");
        await click("viewer-sound-btn");
        assert(el("viewer-video").muted && el("viewer-sound-btn").textContent === "Enable Sound", "Mute Sound did not update state");
        el("viewer-video").pause(); await sleep(120);
        assert(el("viewer-video").paused, "Pause did not apply");
        await until(async () => (await snapshot()).viewer_timing.video_receive_to_display_ms === null, "paused frame timing cleared");
        const pausedTiming = (await snapshot()).viewer_timing;
        assert(pausedTiming.video_capture_to_display_ms === null && pausedTiming.av_playout_skew_ms === null,
          "Pause retained video delay or A/V skew");
        assert(Number.isFinite((await snapshot()).viewer_timing.clock_sync_rtt_ms), "Pause lost sender calibration");
        await el("viewer-video").play();
        assert(!el("viewer-video").paused, "Resume did not apply");
      });
      await check("Stop closes actual viewer tracks and prevents revival", async () => {
        const peer = peers.at(-1);
        const tracks = el("viewer-video").srcObject?.getTracks()
          ?? peer?.getReceivers().map((receiver) => receiver.track).filter(Boolean) ?? [];
        await stopRemainsStopped();
        assert(tracks.every((track) => track.readyState === "ended"), "Viewer tracks remain live after Stop");
        assert(peer?.signalingState === "closed", "Stop retained an open browser peer");
        assert(el("viewer-playback-status").textContent.includes("Join a room"), "Stop retains playback status");
        assert(Object.values((await snapshot()).viewer_timing).every((value) => value === null), "Stop retains receiver timing");
        for (const label of ["Video Buffer (interval avg)", "Audio Buffer (interval avg)", "Video Decode (interval avg)",
          "Video Receive to Display (observed avg, estimated)", "Sender Clock RTT", "Clock Mapping Uncertainty (estimated)"]) {
          assert(row("capture-runtime", label) === "n/a", `Stop retains ${label}`);
        }
      });
      await check("Reconnect creates a fresh viewer generation", async () => {
        const previousGeneration = (await snapshot()).viewer_generation;
        // Use a new room: reconnecting to an established host also requires rebuilding that host.
        form("tauri-gui-viewer-reconnect");
        await click("reconnect-btn");
        const state = await snapshot();
        assert(state.mode === "viewer" && state.viewer_generation != null
          && state.viewer_generation !== previousGeneration && state.room === "tauri-gui-viewer-reconnect", "Reconnect did not create a fresh viewer");
        await click("reset-btn");
        assert(el("viewer-video").srcObject === null && (await snapshot()).mode === "idle", "Reset retains player");
      });
    } else if (config.scenario !== "window-visibility") {
      throw new Error(`Unknown GUI QA scenario: ${config.scenario}`);
    }
    await check("No unhandled frontend errors", () => assert(errors.length === 0, errors.join("\n")));
    evidence.complete = true;
    evidence.success = results.every((result) => result.result === "PASS");
  } catch (error) {
    evidence.fatal = String(error.stack ?? error);
    evidence.success = false;
  }
  delete evidence.running;
  await persist();
  await invoke("stop_session");
  await invoke("gui_qa_finish", { success: evidence.success });
})();
