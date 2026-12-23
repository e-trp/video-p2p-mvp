//! Opt-in DOM automation inside the real Tauri WebView, with production IPC and player code.
//! This plugin is absent from default builds and requires an isolated configuration directory.

use serde::Serialize;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tauri::{Manager, State, WebviewWindow, plugin::TauriPlugin, webview::PageLoadEvent};

struct NegotiationLogger(Option<std::fs::File>);

impl log::Log for NegotiationLogger {
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Debug
            && (metadata.target().starts_with("webrtc_ice")
                || metadata.target().starts_with("webrtc::ice_transport")
                || metadata.target().starts_with("webrtc::dtls_transport")
                || metadata.target().starts_with("dtls"))
    }

    fn log(&self, record: &log::Record<'_>) {
        if self.enabled(record.metadata()) {
            let elapsed = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            let line = format!(
                "QA {} {} {}: {}",
                elapsed.as_millis(),
                record.level(),
                record.target(),
                record.args()
            );
            // webrtc-ice includes the peer's temporary credentials in its startup message.
            if line.contains("remotePwd:") {
                return;
            }
            if let Some(mut file) = self.0.as_ref() {
                if let Err(error) = writeln!(file, "{line}") {
                    eprintln!("cannot save QA negotiation log: {error}");
                }
            } else {
                eprintln!("{line}");
            }
        }
    }

    fn flush(&self) {}
}

#[cfg(test)]
mod tests {
    use super::NegotiationLogger;
    use log::{Level, Log, Metadata};

    #[test]
    fn negotiation_file_retains_only_transport_messages() {
        let path = std::env::temp_dir().join(format!("qa-transport-{}.log", std::process::id()));
        let logger = NegotiationLogger(Some(std::fs::File::create_new(&path).unwrap()));
        for target in ["app_core", "webrtc_ice::agent", "dtls::conn"] {
            logger.log(
                &log::Record::builder()
                    .level(Level::Debug)
                    .target(target)
                    .args(format_args!("state change"))
                    .build(),
            );
        }
        logger.log(
            &log::Record::builder()
                .level(Level::Debug)
                .target("webrtc_ice::agent::agent_internal")
                .args(format_args!(
                    "Started agent: remoteUfrag: test, remotePwd: private"
                ))
                .build(),
        );
        drop(logger);
        let output = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(output.lines().count(), 2);
        assert!(output.contains("webrtc_ice::agent: state change"));
        assert!(output.contains("dtls::conn: state change"));
    }

    #[test]
    fn negotiation_logger_limits_targets_and_verbosity() {
        for (target, level, expected) in [
            ("webrtc_ice::agent", Level::Debug, true),
            ("webrtc::ice_transport", Level::Info, true),
            ("webrtc::dtls_transport", Level::Warn, true),
            ("dtls::conn", Level::Error, true),
            ("webrtc_ice::agent", Level::Trace, false),
            ("app_core", Level::Error, false),
        ] {
            let metadata = Metadata::builder().target(target).level(level).build();
            assert_eq!(
                NegotiationLogger(None).enabled(&metadata),
                expected,
                "{target}"
            );
        }
    }
}

#[derive(Clone, Serialize)]
pub(crate) struct Configuration {
    scenario: String,
    signaling_addr: String,
    native_source_id: Option<String>,
    expected_source_id: Option<String>,
    native_alternate_source_id: Option<String>,
    silent_app: Option<String>,
    tone_app: Option<String>,
    native_audio: bool,
    measure_playback: bool,
    video_presets: bool,
}

pub(crate) struct QaState {
    configuration: Configuration,
    report_path: PathBuf,
    stop_file: Option<PathBuf>,
    session_held: Arc<AtomicBool>,
}

#[derive(Serialize)]
pub(crate) struct WindowState {
    focused: bool,
    visible: bool,
    linux_webrtc_enabled: Option<bool>,
    linux_media_stream_enabled: Option<bool>,
}

#[tauri::command]
pub(crate) async fn gui_qa_window_state(
    window: WebviewWindow,
    _state: State<'_, QaState>,
) -> Result<WindowState, String> {
    #[cfg(target_os = "linux")]
    let (webrtc, media_stream) = {
        use webkit2gtk::{SettingsExt, WebViewExt};

        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        window
            .with_webview(move |webview| {
                let result = webview
                    .inner()
                    .settings()
                    .map(|settings| (settings.enables_webrtc(), settings.enables_media_stream()))
                    .ok_or_else(|| "Linux WebView has no settings".to_owned());
                let _ = sender.try_send(result);
            })
            .map_err(|error| error.to_string())?;
        let (webrtc, media_stream) = receiver
            .recv()
            .await
            .ok_or_else(|| "Linux WebView settings callback was dropped".to_owned())??;
        (Some(webrtc), Some(media_stream))
    };
    #[cfg(not(target_os = "linux"))]
    let (webrtc, media_stream) = (None, None);

    Ok(WindowState {
        focused: window.is_focused().map_err(|error| error.to_string())?,
        visible: window.is_visible().map_err(|error| error.to_string())?,
        linux_webrtc_enabled: webrtc,
        linux_media_stream_enabled: media_stream,
    })
}

#[tauri::command]
pub(crate) fn gui_qa_configuration(state: State<'_, QaState>) -> Configuration {
    state.configuration.clone()
}

#[tauri::command]
pub(crate) fn gui_qa_hold_session(app: tauri::AppHandle, state: State<'_, QaState>) {
    let held = Arc::clone(&state.session_held);
    tauri::async_runtime::spawn_blocking(move || {
        let session = app.state::<crate::DesktopSession>();
        let _guard = session.lock().expect("QA session state poisoned");
        held.store(true, Ordering::SeqCst);
        // Deliberate, bounded contention lets the WebView verify that native window
        // commands still execute while a production session command waits here.
        std::thread::sleep(std::time::Duration::from_secs(2));
        held.store(false, Ordering::SeqCst);
    });
}

#[tauri::command]
pub(crate) fn gui_qa_session_held(state: State<'_, QaState>) -> bool {
    state.session_held.load(Ordering::SeqCst)
}

#[tauri::command]
pub(crate) fn gui_qa_focus(
    window: WebviewWindow,
    _state: State<'_, QaState>,
) -> Result<(), String> {
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn gui_qa_visibility(
    visible: bool,
    window: WebviewWindow,
    _state: State<'_, QaState>,
) -> Result<(), String> {
    if visible {
        window.show().and_then(|()| window.set_focus())
    } else {
        window.hide()
    }
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn gui_qa_stop_requested(state: State<'_, QaState>) -> Result<bool, String> {
    state
        .stop_file
        .as_ref()
        .ok_or_else(|| "Native GUI QA requires a private stop file".to_owned())?
        .try_exists()
        .map_err(|error| format!("cannot inspect GUI QA stop file: {error}"))
}

#[tauri::command]
pub(crate) fn gui_qa_checkpoint(
    name: String,
    publish: bool,
    state: State<'_, QaState>,
) -> Result<bool, String> {
    if !matches!(
        name.as_str(),
        "measurement-ready"
            | "measurement-start"
            | "measurement-end"
            | "measurement-saved"
            | "viewer-visible"
            | "publication-checked"
            | "initial-viewer"
            | "preset-economy-host"
            | "preset-economy-viewer"
            | "preset-balanced-host"
            | "preset-balanced-viewer"
            | "preset-high-host"
            | "preset-high-viewer"
            | "preset-standard-host"
            | "preset-standard-viewer"
            | "follow-host"
            | "follow-viewer"
            | "off-host"
            | "off-viewer"
            | "alternate-host"
            | "alternate-viewer"
            | "restored-host"
            | "restored-viewer"
            | "source-closed"
            | "closure-host"
    ) {
        return Err("Unknown native GUI QA checkpoint".into());
    }
    let path = state
        .stop_file
        .as_ref()
        .ok_or("Native GUI QA requires a private stop file")?
        .with_file_name(name);
    if publish {
        std::fs::write(&path, [])
            .map_err(|error| format!("cannot publish GUI QA checkpoint: {error}"))?;
    }
    path.try_exists()
        .map_err(|error| format!("cannot inspect GUI QA checkpoint: {error}"))
}

#[tauri::command]
pub(crate) fn gui_qa_report(payload: String, state: State<'_, QaState>) -> Result<(), String> {
    std::fs::write(&state.report_path, payload)
        .map_err(|error| format!("cannot save GUI QA evidence: {error}"))
}

#[tauri::command]
pub(crate) fn gui_qa_resize(
    width: u32,
    height: u32,
    window: WebviewWindow,
    _state: State<'_, QaState>,
) -> Result<(), String> {
    if !(320..=1600).contains(&width) || !(400..=1200).contains(&height) {
        return Err("GUI QA size is outside the supported test range".into());
    }
    window
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|error| format!("cannot resize GUI QA window: {error}"))
}

#[tauri::command]
pub(crate) fn gui_qa_finish(success: bool, app: tauri::AppHandle, _state: State<'_, QaState>) {
    app.exit(if success { 0 } else { 1 });
}

pub(crate) fn plugin() -> TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("gui-qa")
        .setup(|app, _| {
            let config_dir = std::env::var_os("VIDEO_P2P_MVP_CONFIG_DIR")
                .ok_or("GUI QA requires an isolated VIDEO_P2P_MVP_CONFIG_DIR")?;
            std::fs::create_dir_all(config_dir)?;
            if std::env::var_os("VIDEO_P2P_GUI_QA_NEGOTIATION_LOG").is_some() {
                // LaunchServices clients do not inherit the runner's stderr.
                static LOGGER: std::sync::OnceLock<NegotiationLogger> = std::sync::OnceLock::new();
                let file = std::env::var_os("VIDEO_P2P_GUI_QA_NEGOTIATION_FILE")
                    .map(std::fs::File::create_new)
                    .transpose()?;
                log::set_logger(LOGGER.get_or_init(|| NegotiationLogger(file)))
                    .map_err(|error| format!("cannot enable QA negotiation logging: {error}"))?;
                log::set_max_level(log::LevelFilter::Debug);
            }
            app.manage(QaState {
                configuration: Configuration {
                    scenario: std::env::var("VIDEO_P2P_GUI_QA_SCENARIO")?,
                    signaling_addr: std::env::var("VIDEO_P2P_GUI_QA_SIGNALING")?,
                    native_source_id: std::env::var("VIDEO_P2P_GUI_QA_NATIVE_SOURCE").ok(),
                    expected_source_id: std::env::var("VIDEO_P2P_GUI_QA_EXPECTED_SOURCE").ok(),
                    native_alternate_source_id: std::env::var("VIDEO_P2P_GUI_QA_ALTERNATE_SOURCE")
                        .ok(),
                    video_presets: std::env::var("VIDEO_P2P_GUI_QA_PRESETS")
                        .is_ok_and(|value| value == "true"),
                    measure_playback: std::env::var("VIDEO_P2P_GUI_QA_MEASURE")
                        .is_ok_and(|value| value == "true"),
                    silent_app: std::env::var("VIDEO_P2P_GUI_QA_SILENT_APP").ok(),
                    tone_app: std::env::var("VIDEO_P2P_GUI_QA_TONE_APP").ok(),
                    native_audio: std::env::var("VIDEO_P2P_GUI_QA_NATIVE_AUDIO")
                        .is_ok_and(|value| value == "true"),
                },
                report_path: std::env::var_os("VIDEO_P2P_GUI_QA_REPORT")
                    .ok_or("GUI QA requires VIDEO_P2P_GUI_QA_REPORT")?
                    .into(),
                stop_file: std::env::var_os("VIDEO_P2P_GUI_QA_STOP_FILE").map(PathBuf::from),
                session_held: Arc::new(AtomicBool::new(false)),
            });
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished
                && let Err(error) = webview
                    .window()
                    .set_focus()
                    .and_then(|()| webview.eval(include_str!("../../tests/gui-scenarios.js")))
            {
                eprintln!("cannot start GUI QA scenarios: {error}");
                webview.app_handle().exit(1);
            }
        })
        .build()
}
