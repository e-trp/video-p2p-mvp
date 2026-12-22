use capture_core::{CapturePermissionState, CaptureSelection, CaptureSource, CaptureStreamRuntime};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptureCatalogSnapshot {
    pub backend: String,
    pub permission_state: CapturePermissionState,
    pub origin: String,
    pub notes: Vec<String>,
    pub sources: Vec<CaptureSource>,
}

pub fn current_capture_catalog() -> CaptureCatalogSnapshot {
    cfg_if::cfg_if! {
        if #[cfg(target_os = "macos")] {
            let catalog = capture_macos::current_catalog();
            CaptureCatalogSnapshot {
                backend: catalog.backend_label,
                permission_state: catalog.permission_state,
                origin: format!("{:?}", catalog.origin).to_lowercase(),
                notes: catalog.notes,
                sources: catalog.sources,
            }
        } else if #[cfg(target_os = "linux")] {
            let catalog = capture_linux::current_catalog();
            CaptureCatalogSnapshot {
                backend: catalog.backend_label,
                permission_state: catalog.permission_state,
                origin: format!("{:?}", catalog.origin).to_lowercase(),
                notes: catalog.notes,
                sources: catalog.sources,
            }
        } else {
            CaptureCatalogSnapshot {
                backend: "unsupported_platform".to_string(),
                permission_state: CapturePermissionState::Unknown,
                origin: "unavailable".to_string(),
                notes: vec!["runtime capture catalog is not implemented for this platform".to_string()],
                sources: Vec::new(),
            }
        }
    }
}

pub(crate) fn routed_capture_runtime(
    application_id: Option<&str>,
) -> Result<Box<dyn CaptureStreamRuntime + Send>, String> {
    if let Some(id) = application_id {
        #[cfg(target_os = "macos")]
        return capture_macos::runtime_with_application_audio(id)
            .map(|runtime| Box::new(runtime) as Box<dyn CaptureStreamRuntime + Send>)
            .map_err(|error| error.to_string());
        #[cfg(not(target_os = "macos"))]
        return Err(format!(
            "Application audio is unavailable on this platform: {id}"
        ));
    }
    new_capture_runtime().ok_or_else(|| "native capture runtime is unavailable".to_string())
}

pub fn new_capture_runtime() -> Option<Box<dyn CaptureStreamRuntime + Send>> {
    cfg_if::cfg_if! {
        if #[cfg(target_os = "macos")] {
            Some(Box::new(capture_macos::runtime()))
        } else if #[cfg(target_os = "linux")] {
            Some(Box::new(capture_linux::runtime()))
        } else {
            None
        }
    }
}

pub fn describe_permission_state(state: CapturePermissionState) -> &'static str {
    match state {
        CapturePermissionState::Unknown => "unknown",
        CapturePermissionState::Required => "required",
        CapturePermissionState::Granted => "granted",
        CapturePermissionState::Denied => "denied",
    }
}

pub fn selected_source_label(
    catalog: &CaptureCatalogSnapshot,
    selection: Option<&CaptureSelection>,
) -> Option<String> {
    let selection = selection?;
    catalog
        .sources
        .iter()
        .find(|source| source.id == selection.source_id)
        .map(CaptureSource::label)
}

#[cfg(test)]
mod tests {
    use super::{
        CaptureCatalogSnapshot, current_capture_catalog, describe_permission_state,
        selected_source_label,
    };
    use capture_core::{
        CapturePermissionState, CaptureSelection, CaptureSource, CaptureSourceKind,
    };

    #[test]
    fn selected_source_label_uses_catalog_source_label() {
        let catalog = CaptureCatalogSnapshot {
            backend: "test".to_string(),
            permission_state: CapturePermissionState::Granted,
            origin: "runtime".to_string(),
            notes: vec!["test note".to_string()],
            sources: vec![CaptureSource {
                id: "source-1".to_string(),
                kind: CaptureSourceKind::Window,
                display_name: "Player".to_string(),
                app_name: Some("mpv".to_string()),
                has_audio: true,
            }],
        };

        let label = selected_source_label(
            &catalog,
            Some(&CaptureSelection {
                source_id: "source-1".to_string(),
                include_audio: true,
            }),
        );

        assert_eq!(label.as_deref(), Some("mpv - Player"));
    }

    #[test]
    fn permission_state_description_is_stable() {
        assert_eq!(
            describe_permission_state(CapturePermissionState::Required),
            "required"
        );
    }

    #[test]
    fn current_platform_catalog_has_backend_name() {
        let catalog = current_capture_catalog();
        assert!(!catalog.backend.is_empty());
    }
}
