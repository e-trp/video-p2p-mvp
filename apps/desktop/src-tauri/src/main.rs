#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use app_core::{
    CaptureCatalogSnapshot, SessionIntent, SessionMode, SessionSnapshot, SessionStage,
    SessionTransport, VideoPreset, ViewerPlaybackReport, ViewerSignal, ViewerSignalingBatch,
    ViewerTiming, parse_ice_server_entries,
};
use serde::Serialize;
mod desktop_session;
use desktop_session::DesktopSession;

#[cfg(feature = "gui-qa")]
mod gui_qa;

#[derive(Serialize)]
struct ProjectStatus {
    stage: String,
    video_presets: &'static [VideoPreset],
    gui: &'static str,
    transport: String,
    capture_macos: &'static str,
    capture_linux: &'static str,
}

#[derive(Serialize)]
struct SessionView {
    mode: String,
    stage: String,
    transport: String,
    transport_state: String,
    transport_stage: Option<String>,
    signaling_connected: bool,
    room: Option<String>,
    signaling_addr: Option<String>,
    ice_server_count: usize,
    ice_server_summary: String,
    ice_servers: String,
    source_label: Option<String>,
    selected_source_id: Option<String>,
    video_preset: &'static str,
    selected_source_audio: bool,
    audio_application_id: Option<String>,
    capture_backend: String,
    capture_permission_state: String,
    capture_runtime_status: String,
    captured_video_frame_count: u64,
    captured_audio_buffer_count: u64,
    last_native_video_summary: Option<String>,
    last_native_audio_summary: Option<String>,
    available_source_count: usize,
    active_peer: Option<String>,
    next_action: String,
    local_description_ready: bool,
    local_description_kind: Option<String>,
    remote_description_ready: bool,
    remote_description_kind: Option<String>,
    local_media_track_count: usize,
    local_video_track_attached: bool,
    local_audio_track_attached: bool,
    published_video_sample_count: usize,
    published_audio_sample_count: usize,
    encoded_video_frame_count: usize,
    encoded_audio_packet_count: usize,
    received_keyframe_request_count: usize,
    published_keyframe_count: usize,
    keyframe_request_pending: bool,
    received_video_packet_count: usize,
    received_audio_packet_count: usize,
    viewer_generation: Option<u64>,
    viewer_playback_state: String,
    viewer_playback_error: Option<String>,
    decoded_video_frame_count: u64,
    received_audio_sample_count: u64,
    viewer_timing: ViewerTiming,
    last_video_sample_bytes: usize,
    last_audio_sample_bytes: usize,
    last_video_capture_summary: Option<String>,
    last_audio_capture_summary: Option<String>,
    local_data_channel_ready: bool,
    transport_stats_report_count: usize,
    transport_ice_path_kind: String,
    transport_ice_path_summary: String,
    transport_rtt_ms: Option<f64>,
    transport_available_outgoing_bitrate_bps: Option<f64>,
    transport_available_incoming_bitrate_bps: Option<f64>,
    transport_bytes_sent: Option<u64>,
    transport_bytes_received: Option<u64>,
    transport_packet_loss_fraction: Option<f64>,
    transport_packets_lost: Option<i64>,
    transport_notes: Vec<String>,
    local_offer_ready: bool,
    remote_answer_ready: bool,
    local_candidate_count: usize,
    remote_candidate_count: usize,
    last_signaling_message: Option<String>,
    recovery_state: String,
    recovery_reason: String,
    can_reconnect: bool,
    reconnect_recommended: bool,
    ui_auto_refresh_enabled: bool,
    ui_refresh_interval_secs: u32,
    logs: Vec<String>,
}

#[derive(Serialize)]
struct CommandResult {
    ok: bool,
    message: String,
    session: SessionView,
}

#[derive(Serialize)]
struct CaptureSourceView {
    id: String,
    kind: String,
    label: String,
    app_name: Option<String>,
    has_audio: bool,
}

#[derive(Serialize)]
struct CaptureCatalogView {
    backend: String,
    permission_state: String,
    origin: String,
    notes: Vec<String>,
    selected_source_id: Option<String>,
    selected_source_audio: bool,
    audio_application_id: Option<String>,
    sources: Vec<CaptureSourceView>,
}

#[tauri::command(rename_all = "snake_case")]
fn project_status(state: tauri::State<'_, DesktopSession>) -> ProjectStatus {
    let snapshot = state.lock().expect("session state poisoned").snapshot();
    ProjectStatus {
        stage: format_session_stage(snapshot.stage).to_string(),
        video_presets: VideoPreset::ALL,
        gui: "tauri shell wired",
        transport: format_session_transport(snapshot.transport).to_string(),
        capture_macos: "ScreenCaptureKit capture with H264/Opus WebRTC publication and WebView playback",
        capture_linux: "capture-core contracts ready; Portal + PipeWire bridge still pending",
    }
}

#[tauri::command(rename_all = "snake_case")]
fn session_snapshot(state: tauri::State<'_, DesktopSession>) -> SessionView {
    let snapshot = state.lock().expect("session state poisoned").refresh();
    map_snapshot(snapshot)
}

#[tauri::command(rename_all = "snake_case")]
fn capture_catalog(state: tauri::State<'_, DesktopSession>) -> CaptureCatalogView {
    let mut state = state.lock().expect("session state poisoned");
    let catalog = state.capture_catalog();
    let snapshot = state.snapshot();
    map_capture_catalog(catalog, snapshot)
}

#[tauri::command(rename_all = "snake_case")]
fn start_host(
    room: String,
    signaling_addr: String,
    source_label: Option<String>,
    ice_servers: Option<String>,
    state: tauri::State<'_, DesktopSession>,
) -> CommandResult {
    let parsed_ice_servers = match parse_ice_servers_for_command(&state, ice_servers) {
        Ok(value) => value,
        Err(result) => return *result,
    };
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .start_host(SessionIntent {
            room: room.clone(),
            signaling_addr: signaling_addr.clone(),
            source_label,
            ice_servers: parsed_ice_servers,
        });
    state.wake_host(&snapshot);
    let message = if snapshot.local_offer_ready {
        format!("host session prepared for room={room}; local offer sent automatically")
    } else {
        format!("host session prepared for room={room}")
    };

    CommandResult {
        ok: true,
        message,
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn join_room(
    room: String,
    signaling_addr: String,
    ice_servers: Option<String>,
    state: tauri::State<'_, DesktopSession>,
) -> CommandResult {
    let parsed_ice_servers = match parse_ice_servers_for_command(&state, ice_servers) {
        Ok(value) => value,
        Err(result) => return *result,
    };
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .start_playback_viewer(SessionIntent {
            room: room.clone(),
            signaling_addr: signaling_addr.clone(),
            source_label: None,
            ice_servers: parsed_ice_servers,
        });

    CommandResult {
        ok: true,
        message: format!("viewer session prepared for room={room}"),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn viewer_poll_signals(
    generation: u64,
    state: tauri::State<'_, DesktopSession>,
) -> Result<ViewerSignalingBatch, String> {
    state
        .lock()
        .expect("session state poisoned")
        .poll_viewer_signaling(generation)
}

#[tauri::command(rename_all = "snake_case")]
fn viewer_send_signal(
    generation: u64,
    signal: ViewerSignal,
    state: tauri::State<'_, DesktopSession>,
) -> Result<(), String> {
    state
        .lock()
        .expect("session state poisoned")
        .send_viewer_signal(generation, signal.into())
}

#[tauri::command(rename_all = "snake_case")]
fn viewer_report_playback(
    generation: u64,
    report: ViewerPlaybackReport,
    state: tauri::State<'_, DesktopSession>,
) -> Result<(), String> {
    state
        .lock()
        .expect("session state poisoned")
        .report_viewer_playback(generation, report)
}

#[tauri::command(rename_all = "snake_case")]
fn start_local_demo(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .start_local_demo();

    CommandResult {
        ok: true,
        message: "local desktop demo started without signaling server setup".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn update_session_config(
    room: Option<String>,
    signaling_addr: Option<String>,
    source_label: Option<String>,
    ice_servers: Option<String>,
    state: tauri::State<'_, DesktopSession>,
) -> CommandResult {
    let parsed_ice_servers = match parse_ice_servers_for_command(&state, ice_servers) {
        Ok(value) => value,
        Err(result) => return *result,
    };
    let snapshot = state.lock().expect("session state poisoned").update_config(
        room,
        signaling_addr,
        source_label,
        Some(parsed_ice_servers),
    );

    CommandResult {
        ok: true,
        message: "session configuration updated".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_video_preset(preset: String, state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let mut state = state.lock().expect("session state poisoned");
    match state.set_video_preset(&preset) {
        Ok(snapshot) => CommandResult {
            ok: true,
            message: "Video quality saved for the next native capture.".into(),
            session: map_snapshot(snapshot),
        },
        Err(message) => CommandResult {
            ok: false,
            message,
            session: map_snapshot(state.snapshot()),
        },
    }
}

#[tauri::command(rename_all = "snake_case")]
fn select_capture_source(
    source_id: String,
    include_audio: bool,
    audio_application_id: Option<String>,
    state: tauri::State<'_, DesktopSession>,
) -> CommandResult {
    let mut state = state.lock().expect("session state poisoned");
    match state.select_capture_source_with_audio(source_id, include_audio, audio_application_id) {
        Ok(snapshot) => CommandResult {
            ok: true,
            message: if snapshot.audio_application_id.is_some() {
                "Application audio selected for this run. Audio will be off after reset or restart."
                    .into()
            } else {
                "Capture source selected.".into()
            },
            session: map_snapshot(snapshot),
        },
        Err(message) => CommandResult {
            ok: false,
            message,
            session: map_snapshot(state.snapshot()),
        },
    }
}

#[tauri::command(rename_all = "snake_case")]
fn publish_debug_capture_samples(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .publish_debug_capture_samples();

    CommandResult {
        ok: true,
        message: "debug capture samples published".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn start_capture_stream(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let mut state = state.lock().expect("session state poisoned");
    match state.start_capture_stream() {
        Ok(snapshot) => CommandResult {
            ok: true,
            message: "native capture stream start requested".to_string(),
            session: map_snapshot(snapshot),
        },
        Err(error) => {
            let snapshot = state.snapshot();
            CommandResult {
                ok: false,
                message: format!("cannot start native capture stream: {error}"),
                session: map_snapshot(snapshot),
            }
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
fn poll_capture_stream(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .poll_capture_stream();

    CommandResult {
        ok: true,
        message: "native capture stream polled".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn stop_capture_stream(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state
        .lock()
        .expect("session state poisoned")
        .stop_capture_stream();

    CommandResult {
        ok: true,
        message: "native capture stream stop requested".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn stop_session(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state.lock().expect("session state poisoned").stop();

    CommandResult {
        ok: true,
        message: "session stopped".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn reconnect_session(session: tauri::State<'_, DesktopSession>) -> CommandResult {
    let mut state = session.lock().expect("session state poisoned");
    match state.reconnect() {
        Ok(snapshot) => {
            session.wake_host(&snapshot);
            CommandResult {
                ok: true,
                message: "session reconnected with the current configuration".to_string(),
                session: map_snapshot(snapshot),
            }
        }
        Err(error) => {
            let snapshot = state.snapshot();
            CommandResult {
                ok: false,
                message: format!("cannot reconnect session: {error}"),
                session: map_snapshot(snapshot),
            }
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
fn clear_session_logs(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state.lock().expect("session state poisoned").clear_logs();

    CommandResult {
        ok: true,
        message: "session logs cleared".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn reset_session(state: tauri::State<'_, DesktopSession>) -> CommandResult {
    let snapshot = state.lock().expect("session state poisoned").reset();

    CommandResult {
        ok: true,
        message: "session reset to idle state".to_string(),
        session: map_snapshot(snapshot),
    }
}

#[tauri::command(rename_all = "snake_case")]
fn update_ui_preferences(
    auto_refresh_enabled: Option<bool>,
    refresh_interval_secs: Option<u32>,
    state: tauri::State<'_, DesktopSession>,
) -> CommandResult {
    let mut state = state.lock().expect("session state poisoned");
    match state.update_ui_preferences(auto_refresh_enabled, refresh_interval_secs) {
        Ok(snapshot) => CommandResult {
            ok: true,
            message: "desktop UI preferences updated".to_string(),
            session: map_snapshot(snapshot),
        },
        Err(error) => {
            let snapshot = state.snapshot();
            CommandResult {
                ok: false,
                message: format!("invalid desktop UI preferences: {error}"),
                session: map_snapshot(snapshot),
            }
        }
    }
}

#[tauri::command(rename_all = "snake_case")]
fn specification_markdown() -> String {
    include_str!("../../../../docs/SPECIFICATION.md").to_string()
}

fn main() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            use tauri::Manager;
            app.manage(DesktopSession::new()?);
            #[cfg(target_os = "linux")]
            {
                use webkit2gtk::{SettingsExt, WebViewExt};

                let window = app.get_webview_window("main").ok_or_else(|| {
                    std::io::Error::other("main WebView is missing during Linux playback setup")
                })?;
                window.with_webview(|webview| {
                    let view = webview.inner();
                    let settings = view.settings().unwrap_or_default();
                    // WebRTC must be enabled explicitly; this also enables MediaStream.
                    // A WebKit build without WebRTC still reports unsupported in the player.
                    settings.set_enable_webrtc(true);
                    view.set_settings(&settings);
                })?;
            }
            Ok(())
        })
        .invoke_handler(|invoke: tauri::ipc::Invoke<tauri::Wry>| {
            #[cfg(feature = "gui-qa")]
            if invoke.message.command().starts_with("gui_qa_") {
                let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                    gui_qa::gui_qa_configuration,
                    gui_qa::gui_qa_window_state,
                    gui_qa::gui_qa_hold_session,
                    gui_qa::gui_qa_session_held,
                    gui_qa::gui_qa_focus,
                    gui_qa::gui_qa_visibility,
                    gui_qa::gui_qa_report,
                    gui_qa::gui_qa_stop_requested,
                    gui_qa::gui_qa_checkpoint,
                    gui_qa::gui_qa_resize,
                    gui_qa::gui_qa_finish
                ];
                return handler(invoke);
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                project_status,
                session_snapshot,
                capture_catalog,
                start_host,
                join_room,
                viewer_poll_signals,
                viewer_send_signal,
                viewer_report_playback,
                start_local_demo,
                update_session_config,
                set_video_preset,
                select_capture_source,
                publish_debug_capture_samples,
                start_capture_stream,
                poll_capture_stream,
                stop_capture_stream,
                stop_session,
                reconnect_session,
                clear_session_logs,
                reset_session,
                update_ui_preferences,
                specification_markdown
            ];
            // Session commands can wait for native discovery, worker shutdown, or the
            // session mutex. Keep those waits off both the event loop and async workers.
            tauri::async_runtime::spawn_blocking(move || {
                let command = invoke.message.command().to_owned();
                let resolver = invoke.resolver.clone();
                if !handler(invoke) {
                    // Dispatch is accepted before the generated handler resolves the
                    // command, so preserve Tauri's unknown-command rejection here.
                    resolver.reject(format!("Command {command} not found"));
                }
            });
            true
        });
    #[cfg(feature = "gui-qa")]
    let builder = if std::env::var_os("VIDEO_P2P_GUI_QA_REPORT").is_some() {
        builder.plugin(gui_qa::plugin())
    } else {
        builder
    };
    builder
        .run(tauri::generate_context!())
        .expect("failed to run tauri app");
}

fn map_snapshot(snapshot: SessionSnapshot) -> SessionView {
    SessionView {
        mode: format_session_mode(snapshot.mode).to_string(),
        stage: format_session_stage(snapshot.stage).to_string(),
        transport: format_session_transport(snapshot.transport).to_string(),
        transport_state: snapshot.transport_state,
        transport_stage: snapshot.transport_stage,
        signaling_connected: snapshot.signaling_connected,
        room: snapshot.room,
        signaling_addr: snapshot.signaling_addr,
        ice_server_count: snapshot.ice_server_count,
        ice_server_summary: snapshot.ice_server_summary,
        ice_servers: snapshot.ice_servers,
        source_label: snapshot.source_label,
        selected_source_id: snapshot.selected_source_id,
        video_preset: snapshot.video_preset.id(),
        selected_source_audio: snapshot.selected_source_audio,
        audio_application_id: snapshot.audio_application_id,
        capture_backend: snapshot.capture_backend,
        capture_permission_state: snapshot.capture_permission_state,
        capture_runtime_status: snapshot.capture_runtime_status,
        captured_video_frame_count: snapshot.captured_video_frame_count,
        captured_audio_buffer_count: snapshot.captured_audio_buffer_count,
        last_native_video_summary: snapshot.last_native_video_summary,
        last_native_audio_summary: snapshot.last_native_audio_summary,
        available_source_count: snapshot.available_source_count,
        active_peer: snapshot.active_peer,
        next_action: snapshot.next_action,
        local_description_ready: snapshot.local_description_ready,
        local_description_kind: snapshot.local_description_kind,
        remote_description_ready: snapshot.remote_description_ready,
        remote_description_kind: snapshot.remote_description_kind,
        local_media_track_count: snapshot.local_media_track_count,
        local_video_track_attached: snapshot.local_video_track_attached,
        local_audio_track_attached: snapshot.local_audio_track_attached,
        published_video_sample_count: snapshot.published_video_sample_count,
        published_audio_sample_count: snapshot.published_audio_sample_count,
        encoded_video_frame_count: snapshot.encoded_video_frame_count,
        encoded_audio_packet_count: snapshot.encoded_audio_packet_count,
        received_keyframe_request_count: snapshot.received_keyframe_request_count,
        published_keyframe_count: snapshot.published_keyframe_count,
        keyframe_request_pending: snapshot.keyframe_request_pending,
        received_video_packet_count: snapshot.received_video_packet_count,
        received_audio_packet_count: snapshot.received_audio_packet_count,
        viewer_generation: snapshot.viewer_generation,
        viewer_playback_state: snapshot.viewer_playback_state,
        viewer_playback_error: snapshot.viewer_playback_error,
        decoded_video_frame_count: snapshot.decoded_video_frame_count,
        received_audio_sample_count: snapshot.received_audio_sample_count,
        viewer_timing: snapshot.viewer_timing,
        last_video_sample_bytes: snapshot.last_video_sample_bytes,
        last_audio_sample_bytes: snapshot.last_audio_sample_bytes,
        last_video_capture_summary: snapshot.last_video_capture_summary,
        last_audio_capture_summary: snapshot.last_audio_capture_summary,
        local_data_channel_ready: snapshot.local_data_channel_ready,
        transport_stats_report_count: snapshot.transport_stats_report_count,
        transport_ice_path_kind: snapshot.transport_ice_path_kind,
        transport_ice_path_summary: snapshot.transport_ice_path_summary,
        transport_rtt_ms: snapshot.transport_rtt_ms,
        transport_available_outgoing_bitrate_bps: snapshot.transport_available_outgoing_bitrate_bps,
        transport_available_incoming_bitrate_bps: snapshot.transport_available_incoming_bitrate_bps,
        transport_bytes_sent: snapshot.transport_bytes_sent,
        transport_bytes_received: snapshot.transport_bytes_received,
        transport_packet_loss_fraction: snapshot.transport_packet_loss_fraction,
        transport_packets_lost: snapshot.transport_packets_lost,
        transport_notes: snapshot.transport_notes,
        local_offer_ready: snapshot.local_offer_ready,
        remote_answer_ready: snapshot.remote_answer_ready,
        local_candidate_count: snapshot.local_candidate_count,
        remote_candidate_count: snapshot.remote_candidate_count,
        last_signaling_message: snapshot.last_signaling_message,
        recovery_state: snapshot.recovery_state,
        recovery_reason: snapshot.recovery_reason,
        can_reconnect: snapshot.can_reconnect,
        reconnect_recommended: snapshot.reconnect_recommended,
        ui_auto_refresh_enabled: snapshot.ui_auto_refresh_enabled,
        ui_refresh_interval_secs: snapshot.ui_refresh_interval_secs,
        logs: snapshot.logs,
    }
}

fn parse_ice_servers_for_command(
    state: &tauri::State<'_, DesktopSession>,
    ice_servers: Option<String>,
) -> Result<Vec<app_core::IceServerEntry>, Box<CommandResult>> {
    parse_ice_server_entries(ice_servers.as_deref().unwrap_or_default()).map_err(|error| {
        let snapshot = state.lock().expect("session state poisoned").snapshot();
        Box::new(CommandResult {
            ok: false,
            message: format!("invalid ICE server configuration: {error}"),
            session: map_snapshot(snapshot),
        })
    })
}

fn map_capture_catalog(
    catalog: CaptureCatalogSnapshot,
    snapshot: SessionSnapshot,
) -> CaptureCatalogView {
    CaptureCatalogView {
        backend: catalog.backend,
        permission_state: snapshot.capture_permission_state,
        origin: catalog.origin,
        notes: catalog.notes,
        selected_source_id: snapshot.selected_source_id,
        selected_source_audio: snapshot.selected_source_audio,
        audio_application_id: snapshot.audio_application_id,
        sources: catalog
            .sources
            .into_iter()
            .map(|source| CaptureSourceView {
                id: source.id.clone(),
                kind: format!("{:?}", source.kind).to_lowercase(),
                label: source.label(),
                app_name: source.app_name,
                has_audio: source.has_audio,
            })
            .collect(),
    }
}

fn format_session_mode(mode: SessionMode) -> &'static str {
    match mode {
        SessionMode::Idle => "idle",
        SessionMode::Host => "host",
        SessionMode::Viewer => "viewer",
    }
}

fn format_session_stage(stage: SessionStage) -> &'static str {
    match stage {
        SessionStage::Idle => "idle",
        SessionStage::Configured => "configured",
        SessionStage::AwaitingPeer => "awaiting_peer",
        SessionStage::MockStreaming => "mock_streaming",
        SessionStage::NegotiatingWebRtc => "negotiating_webrtc",
        SessionStage::LiveWebRtc => "live_webrtc",
        SessionStage::Stopped => "stopped",
    }
}

fn format_session_transport(transport: SessionTransport) -> &'static str {
    match transport {
        SessionTransport::MockUdp => "mock_udp",
        SessionTransport::LiveWebRtc => "live_webrtc",
    }
}
