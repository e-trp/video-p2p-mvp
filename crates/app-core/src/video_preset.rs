use capture_core::{CaptureSelection, CaptureStreamConfig};
use media_codec::VideoEncoderSettings;
use serde::Serialize;

/// A validated desktop video profile shared by native capture and H.264 encoding.
/// Only the stable ID is persisted. Dimensions and frame rate are upper bounds.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
pub struct VideoPreset {
    id: &'static str,
    max_width: u32,
    max_height: u32,
    fps: u32,
    bitrate_bps: u32,
}

impl VideoPreset {
    const STANDARD: Self = Self::new("standard", 1280, 720, 30, 2_000_000);

    /// Presets in picker order, bounded by the negotiated H.264 level.
    pub const ALL: &'static [Self] = &[
        Self::new("economy", 640, 360, 15, 500_000),
        Self::new("balanced", 960, 540, 24, 1_200_000),
        Self::STANDARD,
        Self::new("high", 1280, 720, 30, 4_000_000),
    ];

    const fn new(
        id: &'static str,
        max_width: u32,
        max_height: u32,
        fps: u32,
        bitrate_bps: u32,
    ) -> Self {
        Self {
            id,
            max_width,
            max_height,
            fps,
            bitrate_bps,
        }
    }

    /// Stable identifier used by preferences and desktop commands.
    pub fn id(self) -> &'static str {
        self.id
    }

    pub(crate) fn from_id(id: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|preset| preset.id == id)
    }

    pub(crate) fn capture_config(self, selection: CaptureSelection) -> CaptureStreamConfig {
        CaptureStreamConfig {
            selection,
            target_fps: Some(self.fps),
            max_width: Some(self.max_width),
            max_height: Some(self.max_height),
        }
    }

    pub(crate) fn encoder_settings(self) -> VideoEncoderSettings {
        VideoEncoderSettings {
            frame_rate: self.fps,
            bitrate_bps: self.bitrate_bps,
        }
    }
}

impl Default for VideoPreset {
    fn default() -> Self {
        Self::STANDARD
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use media_codec::H264Encoder;

    #[test]
    fn presets_keep_capture_and_encoder_within_the_same_video_limits() {
        let selection = CaptureSelection {
            source_id: "window".into(),
            include_audio: true,
        };
        for &preset in VideoPreset::ALL {
            assert_eq!(VideoPreset::from_id(preset.id()), Some(preset));
            let config = preset.capture_config(selection.clone());
            assert_eq!(config.selection, selection);
            assert!(matches!(config.max_width, Some(1..=1280)));
            assert!(matches!(config.max_height, Some(1..=720)));
            let settings = preset.encoder_settings();
            assert_eq!(config.target_fps, Some(settings.frame_rate));
            H264Encoder::new(settings).unwrap();
        }
        let economy = VideoPreset::from_id("economy").unwrap();
        let config = economy.capture_config(selection);
        assert_eq!(
            (config.max_width, config.max_height, config.target_fps),
            (Some(640), Some(360), Some(15))
        );
        assert_eq!(economy.encoder_settings().bitrate_bps, 500_000);
        assert_eq!(
            VideoPreset::default().encoder_settings(),
            VideoEncoderSettings::default()
        );
    }
}
