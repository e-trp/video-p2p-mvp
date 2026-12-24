use bytes::Bytes;
use capture_core::{AudioBuffer, VideoFrame, VideoPixelFormat};
use interceptor::registry::Registry;
use media::Sample;
use media_codec::{EncodedAudioPacket, EncodedVideoFrame, H264_FMTP};
mod capture_time;
mod clock_sync;
mod frame_timing;
mod keyframe;
mod sender_clock;
use keyframe::KeyframeRecovery;
use std::collections::HashMap;
use std::error::Error;
use std::fmt::{Display, Formatter};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::runtime::Runtime;
use webrtc::api::APIBuilder;
use webrtc::api::interceptor_registry::register_default_interceptors;
use webrtc::api::media_engine::{MIME_TYPE_H264, MIME_TYPE_OPUS, MediaEngine};
use webrtc::api::setting_engine::SettingEngine;
use webrtc::ice_transport::ice_candidate::RTCIceCandidateInit;
use webrtc::ice_transport::ice_server::RTCIceServer;
use webrtc::peer_connection::RTCPeerConnection;
use webrtc::peer_connection::configuration::RTCConfiguration;
use webrtc::peer_connection::peer_connection_state::RTCPeerConnectionState;
use webrtc::peer_connection::sdp::sdp_type::RTCSdpType;
use webrtc::peer_connection::sdp::session_description::RTCSessionDescription;
use webrtc::rtcp::payload_feedbacks::picture_loss_indication::PictureLossIndication;
use webrtc::rtp_transceiver::RTCPFeedback;
use webrtc::rtp_transceiver::rtp_codec::{
    RTCRtpCodecCapability, RTCRtpCodecParameters, RTCRtpHeaderExtensionCapability, RTPCodecType,
};
use webrtc::stats::{ICECandidatePairStats, ICECandidateStats, StatsReport, StatsReportType};
use webrtc::track::track_local::TrackLocal;
use webrtc::track::track_local::track_local_static_sample::TrackLocalStaticSample;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportStage {
    Planned,
    SignalingReady,
    PeerConnecting,
    OfferCreated,
    AnswerCreated,
    AnswerAccepted,
    Streaming,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DescriptionKind {
    Offer,
    Answer,
}

#[derive(Debug, Clone)]
pub struct IceServer {
    pub urls: Vec<String>,
    pub username: Option<String>,
    pub credential: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WebRtcConfig {
    pub room: String,
    pub role: String,
    pub signaling_url: String,
    pub ice_servers: Vec<IceServer>,
}

#[derive(Debug, Clone)]
pub struct TransportBlueprint {
    pub config: WebRtcConfig,
    pub stage: TransportStage,
    pub notes: Vec<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebRtcSignal {
    SessionDescription {
        kind: DescriptionKind,
        sdp: String,
    },
    IceCandidate {
        candidate: String,
        sdp_mid: Option<String>,
        sdp_mline_index: Option<u16>,
    },
}

pub struct TransportSession {
    config: WebRtcConfig,
    runtime: Runtime,
    peer_connection: Arc<RTCPeerConnection>,
    local_media_tracks: Option<LocalMediaTracks>,
    shared: Arc<Mutex<SharedState>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TransportSnapshot {
    pub room: String,
    pub role: String,
    pub signaling_url: String,
    pub stage: TransportStage,
    pub connection_state: String,
    pub local_description_kind: Option<DescriptionKind>,
    pub remote_description_kind: Option<DescriptionKind>,
    pub local_description_ready: bool,
    pub remote_description_ready: bool,
    pub local_candidate_count: usize,
    pub remote_candidate_count: usize,
    pub local_media_track_count: usize,
    pub local_video_track_attached: bool,
    pub local_audio_track_attached: bool,
    pub published_video_sample_count: usize,
    pub published_audio_sample_count: usize,
    pub encoded_video_frame_count: usize,
    pub encoded_audio_packet_count: usize,
    pub received_keyframe_request_count: usize,
    pub published_keyframe_count: usize,
    pub keyframe_request_pending: bool,
    pub received_video_packet_count: usize,
    pub received_audio_packet_count: usize,
    pub last_video_sample_bytes: usize,
    pub last_audio_sample_bytes: usize,
    pub last_video_capture_summary: Option<String>,
    pub last_audio_capture_summary: Option<String>,
    pub local_data_channel_ready: bool,
    pub stats_report_count: usize,
    pub ice_path_kind: String,
    pub ice_path_summary: String,
    pub rtt_ms: Option<f64>,
    pub available_outgoing_bitrate_bps: Option<f64>,
    pub available_incoming_bitrate_bps: Option<f64>,
    pub bytes_sent: Option<u64>,
    pub bytes_received: Option<u64>,
    pub packet_loss_fraction: Option<f64>,
    pub packets_lost: Option<i64>,
    pub notes: Vec<String>,
}

#[derive(Debug, Default)]
struct SharedState {
    stage: Option<TransportStage>,
    connection_state: String,
    local_description_kind: Option<DescriptionKind>,
    remote_description_kind: Option<DescriptionKind>,
    local_candidates: Vec<WebRtcSignal>,
    remote_candidate_count: usize,
    local_data_channel_ready: bool,
    #[cfg(test)]
    control_channel: std::sync::Weak<webrtc::data_channel::RTCDataChannel>,
    published_video_sample_count: usize,
    published_audio_sample_count: usize,
    encoded_video_frame_count: usize,
    encoded_audio_packet_count: usize,
    keyframes: KeyframeRecovery,
    received_video_packet_count: usize,
    received_audio_packet_count: usize,
    last_video_sample_bytes: usize,
    last_audio_sample_bytes: usize,
    last_video_capture_summary: Option<String>,
    last_audio_capture_summary: Option<String>,
    last_video_timestamp_micros: Option<u64>,
    stats_report_count: usize,
}

struct LocalMediaTracks {
    video: Arc<TrackLocalStaticSample>,
    audio: Arc<TrackLocalStaticSample>,
}

struct TransportMetrics {
    rtt_ms: Option<f64>,
    available_outgoing_bitrate_bps: Option<f64>,
    available_incoming_bitrate_bps: Option<f64>,
    bytes_sent: Option<u64>,
    bytes_received: Option<u64>,
    packet_loss_fraction: Option<f64>,
    packets_lost: Option<i64>,
}

#[derive(Debug)]
pub struct TransportError(String);

impl Display for TransportError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl Error for TransportError {}

pub type TransportResult<T> = Result<T, TransportError>;

pub fn blueprint(config: WebRtcConfig) -> TransportBlueprint {
    TransportBlueprint {
        config,
        stage: TransportStage::Planned,
        notes: vec![
            "peer connection is created eagerly with real ICE gathering",
            "host role attaches H264/Opus sample tracks before offer creation",
            "a bootstrap data channel keeps negotiation real before media tracks land",
            "signaling exchange still runs through the project signaling server",
            "future capture backends should feed encoded samples into the attached tracks",
        ],
    }
}

impl TransportSession {
    pub fn new(config: WebRtcConfig) -> TransportResult<Self> {
        let runtime = tokio_runtime()?;
        let shared = Arc::new(Mutex::new(SharedState {
            stage: Some(TransportStage::SignalingReady),
            connection_state: RTCPeerConnectionState::New.to_string(),
            ..Default::default()
        }));

        let history = frame_timing::VideoHistory::default();
        let peer_connection = runtime.block_on(async {
            let mut media_engine = MediaEngine::default();
            for (capability, payload_type, kind) in [
                (video_codec(), 102, RTPCodecType::Video),
                (audio_codec(), 111, RTPCodecType::Audio),
            ] {
                media_engine
                    .register_codec(
                        RTCRtpCodecParameters {
                            capability,
                            payload_type,
                            ..Default::default()
                        },
                        kind,
                    )
                    .map_err(map_webrtc_error)?;
                media_engine
                    .register_header_extension(
                        RTCRtpHeaderExtensionCapability {
                            uri: capture_time::URI.into(),
                        },
                        kind,
                        None,
                    )
                    .map_err(map_webrtc_error)?;
                media_engine.register_feedback(
                    RTCPFeedback {
                        typ: "rrtr".into(),
                        parameter: String::new(),
                    },
                    kind,
                );
            }

            let mut registry = Registry::new();
            registry = register_default_interceptors(registry, &mut media_engine)
                .map_err(map_webrtc_error)?;
            media_engine.register_feedback(
                RTCPFeedback {
                    typ: "ccm".into(),
                    parameter: "fir".into(),
                },
                RTPCodecType::Video,
            );

            if role_is_offerer(&config.role) {
                registry.add(Box::new(history.clone()));
            }
            let mut settings = SettingEngine::default();
            // Browser answerers check our numeric candidates. Learn their authenticated
            // peer-reflexive address instead of letting a late mDNS answer change the path.
            settings.set_ice_multicast_dns_mode(webrtc::ice::mdns::MulticastDnsMode::Disabled);
            let api = APIBuilder::new()
                .with_media_engine(media_engine)
                .with_interceptor_registry(registry)
                .with_setting_engine(settings)
                .build();

            let connection = api
                .new_peer_connection(rtc_configuration(&config))
                .await
                .map_err(map_webrtc_error)?;
            Ok::<Arc<RTCPeerConnection>, TransportError>(Arc::new(connection))
        })?;

        install_callbacks(&peer_connection, &shared);

        let local_media_tracks = if role_is_offerer(&config.role) {
            Some(attach_local_media_tracks(
                &runtime,
                &peer_connection,
                &config,
                &shared,
            )?)
        } else {
            None
        };

        if role_is_offerer(&config.role) {
            let data_channel = runtime
                .block_on(peer_connection.create_data_channel("bootstrap-control", None))
                .map_err(map_webrtc_error)?;
            install_data_channel_callbacks(&data_channel, &shared);
            sender_clock::install(&data_channel, history);
        }

        Ok(Self {
            config,
            runtime,
            peer_connection,
            local_media_tracks,
            shared,
        })
    }

    pub fn create_local_offer(&mut self) -> TransportResult<WebRtcSignal> {
        let offer = self.runtime.block_on(async {
            let offer = self
                .peer_connection
                .create_offer(None)
                .await
                .map_err(map_webrtc_error)?;
            self.peer_connection
                .set_local_description(offer.clone())
                .await
                .map_err(map_webrtc_error)?;
            Ok::<RTCSessionDescription, TransportError>(offer)
        })?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.stage = Some(TransportStage::OfferCreated);
        shared.local_description_kind = Some(DescriptionKind::Offer);

        Ok(WebRtcSignal::SessionDescription {
            kind: DescriptionKind::Offer,
            sdp: offer.sdp,
        })
    }

    pub fn accept_remote_offer(&mut self, sdp: String) -> TransportResult<WebRtcSignal> {
        let answer = self.runtime.block_on(async {
            let offer = RTCSessionDescription::offer(sdp).map_err(map_webrtc_error)?;
            self.peer_connection
                .set_remote_description(offer)
                .await
                .map_err(map_webrtc_error)?;
            let answer = self
                .peer_connection
                .create_answer(None)
                .await
                .map_err(map_webrtc_error)?;
            self.peer_connection
                .set_local_description(answer.clone())
                .await
                .map_err(map_webrtc_error)?;
            Ok::<RTCSessionDescription, TransportError>(answer)
        })?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.stage = Some(TransportStage::AnswerCreated);
        shared.local_description_kind = Some(DescriptionKind::Answer);
        shared.remote_description_kind = Some(DescriptionKind::Offer);

        Ok(WebRtcSignal::SessionDescription {
            kind: DescriptionKind::Answer,
            sdp: answer.sdp,
        })
    }

    pub fn accept_remote_answer(&mut self, sdp: String) -> TransportResult<()> {
        self.runtime.block_on(async {
            let answer = RTCSessionDescription::answer(sdp).map_err(map_webrtc_error)?;
            self.peer_connection
                .set_remote_description(answer)
                .await
                .map_err(map_webrtc_error)?;
            Ok::<(), TransportError>(())
        })?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.stage = Some(TransportStage::AnswerAccepted);
        shared.remote_description_kind = Some(DescriptionKind::Answer);
        Ok(())
    }

    pub fn add_remote_ice_candidate(
        &mut self,
        candidate: String,
        sdp_mid: Option<String>,
        sdp_mline_index: Option<u16>,
    ) -> TransportResult<()> {
        self.runtime.block_on(async {
            self.peer_connection
                .add_ice_candidate(RTCIceCandidateInit {
                    candidate,
                    sdp_mid,
                    sdp_mline_index,
                    username_fragment: None,
                })
                .await
                .map_err(map_webrtc_error)?;
            Ok::<(), TransportError>(())
        })?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.remote_candidate_count += 1;
        if shared.remote_description_kind.is_some() {
            shared.stage = Some(TransportStage::PeerConnecting);
        }
        Ok(())
    }

    pub fn drain_local_signals(&mut self) -> Vec<WebRtcSignal> {
        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        std::mem::take(&mut shared.local_candidates)
    }

    pub fn publish_video_sample(
        &mut self,
        data: Vec<u8>,
        duration: Duration,
    ) -> TransportResult<()> {
        let track = self
            .local_media_tracks
            .as_ref()
            .map(|tracks| Arc::clone(&tracks.video))
            .ok_or_else(|| {
                TransportError("video track is not attached for this role".to_string())
            })?;
        let sample_len = data.len();
        self.runtime
            .block_on(track.write_sample(&Sample {
                data: Bytes::from(data),
                duration,
                ..Default::default()
            }))
            .map_err(map_webrtc_error)?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.published_video_sample_count += 1;
        shared.last_video_sample_bytes = sample_len;
        Ok(())
    }

    pub fn publish_video_frame(&mut self, frame: VideoFrame) -> TransportResult<()> {
        let duration = duration_from_timestamp_delta(
            self.shared
                .lock()
                .expect("transport shared state poisoned")
                .last_video_timestamp_micros,
            frame.timestamp_micros,
            Duration::from_millis(33),
        );
        let summary = summarize_video_frame(&frame);
        let timestamp_micros = frame.timestamp_micros;

        self.publish_video_sample(frame.bytes, duration)?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.last_video_capture_summary = Some(summary);
        shared.last_video_timestamp_micros = Some(timestamp_micros);
        Ok(())
    }

    pub fn publish_audio_sample(
        &mut self,
        data: Vec<u8>,
        duration: Duration,
    ) -> TransportResult<()> {
        let track = self
            .local_media_tracks
            .as_ref()
            .map(|tracks| Arc::clone(&tracks.audio))
            .ok_or_else(|| {
                TransportError("audio track is not attached for this role".to_string())
            })?;
        let sample_len = data.len();
        self.runtime
            .block_on(track.write_sample(&Sample {
                data: Bytes::from(data),
                duration,
                ..Default::default()
            }))
            .map_err(map_webrtc_error)?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.published_audio_sample_count += 1;
        shared.last_audio_sample_bytes = sample_len;
        Ok(())
    }

    pub fn publish_audio_buffer(&mut self, buffer: AudioBuffer) -> TransportResult<()> {
        let duration = audio_buffer_duration(&buffer);
        let summary = summarize_audio_buffer(&buffer);
        let data = encode_audio_buffer(&buffer);

        self.publish_audio_sample(data, duration)?;

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.last_audio_capture_summary = Some(summary);
        Ok(())
    }

    /// Read the current peer state without collecting the full WebRTC stats report.
    pub fn is_connected(&self) -> bool {
        self.peer_connection.connection_state() == RTCPeerConnectionState::Connected
    }

    pub fn snapshot(&self) -> TransportSnapshot {
        let stats_report = self
            .runtime
            .block_on(async { self.peer_connection.get_stats().await });
        let stats_report_count = stats_report.reports.len();
        let (ice_path_kind, ice_path_summary) = summarize_ice_path(&stats_report);
        let metrics = summarize_transport_metrics(&stats_report);

        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.stats_report_count = stats_report_count;

        let stage = shared.stage.unwrap_or(TransportStage::SignalingReady);
        let mut notes = Vec::new();
        notes.push(format!("peer connection state={}", shared.connection_state));
        notes.push(format!("stats reports={}", shared.stats_report_count));
        notes.push(format!("ICE path={ice_path_summary}"));
        notes.push(format!(
            "transport metrics: rtt={} out={} in={} sent={} recv={} loss={}",
            format_optional_ms(metrics.rtt_ms),
            format_optional_bitrate(metrics.available_outgoing_bitrate_bps),
            format_optional_bitrate(metrics.available_incoming_bitrate_bps),
            format_optional_bytes(metrics.bytes_sent),
            format_optional_bytes(metrics.bytes_received),
            format_optional_loss(metrics.packet_loss_fraction, metrics.packets_lost),
        ));
        if shared.local_data_channel_ready {
            notes.push("bootstrap data channel opened".to_string());
        } else {
            notes.push("bootstrap data channel not open yet".to_string());
        }
        notes.push(format!(
            "codecs=H264/Opus; encoded video={} audio={}; received RTP video={} audio={}",
            shared.encoded_video_frame_count,
            shared.encoded_audio_packet_count,
            shared.received_video_packet_count,
            shared.received_audio_packet_count
        ));
        if self.local_media_tracks.is_some() {
            notes.push(format!(
                "keyframe recovery: requests={} published={} pending={}",
                shared.keyframes.requests, shared.keyframes.published, shared.keyframes.pending
            ));
        }
        let (local_media_track_count, local_video_track_attached, local_audio_track_attached) =
            self.local_media_tracks
                .as_ref()
                .map_or((0, false, false), |tracks| {
                    let video_attached = !tracks.video.id().is_empty();
                    let audio_attached = !tracks.audio.id().is_empty();
                    (
                        usize::from(video_attached as u8) + usize::from(audio_attached as u8),
                        video_attached,
                        audio_attached,
                    )
                });
        if local_media_track_count > 0 {
            notes.push(format!(
                "local media tracks attached: video={} audio={}",
                local_video_track_attached, local_audio_track_attached
            ));
            notes.push(format!(
                "published samples: video={} (last={}B) audio={} (last={}B)",
                shared.published_video_sample_count,
                shared.last_video_sample_bytes,
                shared.published_audio_sample_count,
                shared.last_audio_sample_bytes
            ));
            if let Some(summary) = shared.last_video_capture_summary.as_deref() {
                notes.push(format!("last video payload: {summary}"));
            }
            if let Some(summary) = shared.last_audio_capture_summary.as_deref() {
                notes.push(format!("last audio payload: {summary}"));
            }
        } else {
            notes.push("local media tracks not attached for this role".to_string());
        }

        TransportSnapshot {
            room: self.config.room.clone(),
            role: self.config.role.clone(),
            signaling_url: self.config.signaling_url.clone(),
            stage,
            connection_state: shared.connection_state.clone(),
            local_description_kind: shared.local_description_kind,
            remote_description_kind: shared.remote_description_kind,
            local_description_ready: shared.local_description_kind.is_some(),
            remote_description_ready: shared.remote_description_kind.is_some(),
            local_candidate_count: shared.local_candidates.len(),
            remote_candidate_count: shared.remote_candidate_count,
            local_media_track_count,
            local_video_track_attached,
            local_audio_track_attached,
            published_video_sample_count: shared.published_video_sample_count,
            published_audio_sample_count: shared.published_audio_sample_count,
            encoded_video_frame_count: shared.encoded_video_frame_count,
            encoded_audio_packet_count: shared.encoded_audio_packet_count,
            received_keyframe_request_count: shared.keyframes.requests,
            published_keyframe_count: shared.keyframes.published,
            keyframe_request_pending: shared.keyframes.pending,
            received_video_packet_count: shared.received_video_packet_count,
            received_audio_packet_count: shared.received_audio_packet_count,
            last_video_sample_bytes: shared.last_video_sample_bytes,
            last_audio_sample_bytes: shared.last_audio_sample_bytes,
            last_video_capture_summary: shared.last_video_capture_summary.clone(),
            last_audio_capture_summary: shared.last_audio_capture_summary.clone(),
            local_data_channel_ready: shared.local_data_channel_ready,
            stats_report_count: shared.stats_report_count,
            ice_path_kind,
            ice_path_summary,
            rtt_ms: metrics.rtt_ms,
            available_outgoing_bitrate_bps: metrics.available_outgoing_bitrate_bps,
            available_incoming_bitrate_bps: metrics.available_incoming_bitrate_bps,
            bytes_sent: metrics.bytes_sent,
            bytes_received: metrics.bytes_received,
            packet_loss_fraction: metrics.packet_loss_fraction,
            packets_lost: metrics.packets_lost,
            notes,
        }
    }

    pub fn encoded_publisher(&self) -> TransportResult<TransportPublisher> {
        let tracks = self.local_media_tracks.as_ref().ok_or_else(|| {
            TransportError("encoded media publication requires a host session".to_string())
        })?;
        Ok(TransportPublisher {
            runtime: self.runtime.handle().clone(),
            video: tracks.video.clone(),
            audio: tracks.audio.clone(),
            shared: self.shared.clone(),
        })
    }

    pub fn close(&mut self) -> TransportResult<()> {
        self.runtime
            .block_on(self.peer_connection.close())
            .map_err(map_webrtc_error)?;
        let mut shared = self.shared.lock().expect("transport shared state poisoned");
        shared.stage = Some(TransportStage::Closed);
        shared.connection_state = RTCPeerConnectionState::Closed.to_string();
        shared.keyframes.reset_pending();
        Ok(())
    }

    /// Ask the remote encoder to refresh the received video (used by diagnostic Rust viewers).
    /// Desktop viewers send decoder feedback through their WebView WebRTC stack.
    pub fn request_remote_video_keyframe(&self) -> TransportResult<()> {
        if self
            .shared
            .lock()
            .expect("transport state poisoned")
            .connection_state
            != "connected"
        {
            return Err(TransportError(
                "keyframe feedback requires a connected peer".into(),
            ));
        }
        self.runtime.block_on(async {
            let mut packets: Vec<Box<dyn webrtc::rtcp::packet::Packet + Send + Sync>> = Vec::new();
            for receiver in self.peer_connection.get_receivers().await {
                for track in receiver.tracks().await {
                    if track.kind() == RTPCodecType::Video && track.ssrc() != 0 {
                        packets.push(Box::new(PictureLossIndication {
                            media_ssrc: track.ssrc(),
                            ..Default::default()
                        }));
                    }
                }
            }
            if packets.is_empty() {
                return Err(TransportError(
                    "no received video track is available for keyframe feedback".into(),
                ));
            }
            self.peer_connection
                .write_rtcp(&packets)
                .await
                .map_err(map_webrtc_error)?;
            Ok(())
        })
    }
}

/// A host media sink used by the capture worker. The owner must stop workers before dropping the session runtime.
#[derive(Clone)]
pub struct TransportPublisher {
    runtime: tokio::runtime::Handle,
    video: Arc<TrackLocalStaticSample>,
    audio: Arc<TrackLocalStaticSample>,
    shared: Arc<Mutex<SharedState>>,
}

impl TransportPublisher {
    pub fn is_connected(&self) -> bool {
        self.shared
            .lock()
            .expect("transport state poisoned")
            .connection_state
            == "connected"
    }

    /// Reports pending feedback once the cooldown expires; checking does not consume it.
    pub fn keyframe_requested(&self) -> bool {
        let shared = self.shared.lock().expect("transport state poisoned");
        shared.connection_state == "connected" && shared.keyframes.should_force(Instant::now())
    }

    fn write(
        &self,
        track: &TrackLocalStaticSample,
        bytes: Vec<u8>,
        duration: Duration,
        capture_time_unix_micros: Option<u64>,
    ) -> TransportResult<()> {
        if !self.is_connected() {
            return Err(TransportError(
                "encoded media publication requires a connected peer".to_string(),
            ));
        }
        let extensions: Vec<_> = capture_time_unix_micros
            .map(capture_time::extension)
            .into_iter()
            .collect();
        self.runtime
            .block_on(async {
                tokio::time::timeout(
                    Duration::from_millis(200),
                    track.write_sample_with_extensions(
                        &Sample {
                            data: Bytes::from(bytes),
                            duration,
                            ..Default::default()
                        },
                        &extensions,
                    ),
                )
                .await
            })
            .map_err(|_| TransportError("encoded media publication timed out".to_string()))?
            .map_err(map_webrtc_error)
    }

    pub fn publish_video(&self, frame: EncodedVideoFrame) -> TransportResult<()> {
        if frame.bytes.len() < 5
            || !frame.bytes.starts_with(&[0, 0, 0, 1])
            || frame.duration.is_zero()
        {
            return Err(TransportError(
                "encoded video requires an H264 Annex B access unit and a nonzero duration"
                    .to_string(),
            ));
        }
        let length = frame.bytes.len();
        let summary = format!(
            "H264 {}x{} / {}B / {}us / keyframe={}",
            frame.width, frame.height, length, frame.timestamp_micros, frame.keyframe
        );
        let requests_before_write = self
            .shared
            .lock()
            .expect("transport state poisoned")
            .keyframes
            .requests;
        self.write(
            &self.video,
            frame.bytes,
            frame.duration,
            frame.capture_time_unix_micros,
        )?;
        let mut shared = self.shared.lock().expect("transport state poisoned");
        if frame.keyframe {
            shared
                .keyframes
                .published(Instant::now(), requests_before_write);
        }
        shared.published_video_sample_count += 1;
        shared.encoded_video_frame_count += 1;
        shared.last_video_sample_bytes = length;
        shared.last_video_capture_summary = Some(summary);
        Ok(())
    }

    pub fn publish_audio(&self, packet: EncodedAudioPacket) -> TransportResult<()> {
        if packet.bytes.is_empty()
            || packet.bytes.len() > 1275
            || !(1..=2).contains(&packet.channels)
            || packet.duration != Duration::from_millis(20)
        {
            return Err(TransportError(
                "encoded audio requires a 20 ms mono/stereo Opus packet".to_string(),
            ));
        }
        let length = packet.bytes.len();
        let summary = format!(
            "Opus 48000Hz / {}ch / {}B / {}us",
            packet.channels, length, packet.timestamp_micros
        );
        self.write(
            &self.audio,
            packet.bytes,
            packet.duration,
            packet.capture_time_unix_micros,
        )?;
        let mut shared = self.shared.lock().expect("transport state poisoned");
        shared.published_audio_sample_count += 1;
        shared.encoded_audio_packet_count += 1;
        shared.last_audio_sample_bytes = length;
        shared.last_audio_capture_summary = Some(summary);
        Ok(())
    }
}

fn tokio_runtime() -> TransportResult<Runtime> {
    Runtime::new()
        .map_err(|error| TransportError(format!("failed to create tokio runtime: {error}")))
}

fn video_codec() -> RTCRtpCodecCapability {
    RTCRtpCodecCapability {
        mime_type: MIME_TYPE_H264.to_owned(),
        clock_rate: 90_000,
        sdp_fmtp_line: H264_FMTP.to_string(),
        ..Default::default()
    }
}

fn audio_codec() -> RTCRtpCodecCapability {
    RTCRtpCodecCapability {
        mime_type: MIME_TYPE_OPUS.to_owned(),
        clock_rate: 48_000,
        channels: 2,
        sdp_fmtp_line: "minptime=10;useinbandfec=1;stereo=1".to_string(),
        ..Default::default()
    }
}

fn attach_local_media_tracks(
    runtime: &Runtime,
    peer_connection: &Arc<RTCPeerConnection>,
    config: &WebRtcConfig,
    shared: &Arc<Mutex<SharedState>>,
) -> TransportResult<LocalMediaTracks> {
    let stream_id = format!("desktop-room-{}", config.room);
    let video = Arc::new(TrackLocalStaticSample::new(
        video_codec(),
        "screen-video".to_string(),
        stream_id.clone(),
    ));
    let audio = Arc::new(TrackLocalStaticSample::new(
        audio_codec(),
        "system-audio".to_string(),
        stream_id,
    ));

    runtime.block_on(async {
        let video_sender = peer_connection
            .add_track(Arc::clone(&video) as Arc<dyn TrackLocal + Send + Sync>)
            .await
            .map_err(map_webrtc_error)?;
        let audio_sender = peer_connection
            .add_track(Arc::clone(&audio) as Arc<dyn TrackLocal + Send + Sync>)
            .await
            .map_err(map_webrtc_error)?;
        let video_ssrc = video_sender
            .get_parameters()
            .await
            .encodings
            .first()
            .ok_or_else(|| TransportError("video sender has no RTP encoding".into()))?
            .ssrc;
        let audio_ssrc = audio_sender
            .get_parameters()
            .await
            .encodings
            .first()
            .ok_or_else(|| TransportError("audio sender has no RTP encoding".into()))?
            .ssrc;
        for (sender, ssrc, is_video) in [
            (video_sender, video_ssrc, true),
            (audio_sender, audio_ssrc, false),
        ] {
            let feedback_state = shared.clone();
            let peer = Arc::downgrade(peer_connection);
            tokio::spawn(async move {
                let mut clock_sync = clock_sync::ClockSyncResponder::default();
                while let Ok((packets, _)) = sender.read_rtcp().await {
                    let received = Instant::now();
                    {
                        let mut shared = feedback_state.lock().expect("transport state poisoned");
                        if shared.connection_state != "connected" {
                            clock_sync = clock_sync::ClockSyncResponder::default();
                            continue;
                        }
                        if is_video {
                            for packet in &packets {
                                shared.keyframes.observe(packet.as_ref(), ssrc);
                            }
                        }
                    }
                    let Some(peer) = peer.upgrade() else { break };
                    if let Some(reply) = clock_sync.reply(&packets, ssrc, received, Instant::now())
                    {
                        // Optional clock feedback is best effort, like sender reports.
                        // No state lock crosses I/O; the next RRTR can retry a failure.
                        let _ = peer.write_rtcp(&[Box::new(reply)]).await;
                    }
                }
            });
        }
        Ok::<(), TransportError>(())
    })?;

    Ok(LocalMediaTracks { video, audio })
}

fn rtc_configuration(config: &WebRtcConfig) -> RTCConfiguration {
    RTCConfiguration {
        ice_servers: config
            .ice_servers
            .iter()
            .map(|server| RTCIceServer {
                urls: server.urls.clone(),
                username: server.username.clone().unwrap_or_default(),
                credential: server.credential.clone().unwrap_or_default(),
            })
            .collect(),
        ..Default::default()
    }
}

fn role_is_offerer(role: &str) -> bool {
    matches!(role, "host" | "sender")
}

fn duration_from_timestamp_delta(
    previous_timestamp_micros: Option<u64>,
    current_timestamp_micros: u64,
    fallback: Duration,
) -> Duration {
    let Some(previous_timestamp_micros) = previous_timestamp_micros else {
        return fallback;
    };
    let delta_micros = current_timestamp_micros.saturating_sub(previous_timestamp_micros);
    if delta_micros == 0 {
        fallback
    } else {
        Duration::from_micros(delta_micros)
    }
}

fn audio_buffer_duration(buffer: &AudioBuffer) -> Duration {
    if buffer.sample_rate_hz == 0 {
        return Duration::from_millis(20);
    }

    Duration::from_micros((u64::from(buffer.frames) * 1_000_000) / u64::from(buffer.sample_rate_hz))
}

fn encode_audio_buffer(buffer: &AudioBuffer) -> Vec<u8> {
    let mut encoded = Vec::with_capacity(buffer.samples.len() * std::mem::size_of::<f32>());
    for sample in &buffer.samples {
        encoded.extend_from_slice(&sample.to_le_bytes());
    }
    encoded
}

fn summarize_video_frame(frame: &VideoFrame) -> String {
    format!(
        "{} {}x{} @ {}us",
        format_video_pixel_format(frame.format),
        frame.width,
        frame.height,
        frame.timestamp_micros
    )
}

fn summarize_audio_buffer(buffer: &AudioBuffer) -> String {
    format!(
        "{}Hz {}ch {}f @ {}us",
        buffer.sample_rate_hz, buffer.channels, buffer.frames, buffer.timestamp_micros
    )
}

fn format_video_pixel_format(format: VideoPixelFormat) -> &'static str {
    match format {
        VideoPixelFormat::Bgra8 => "bgra8",
        VideoPixelFormat::Nv12 => "nv12",
    }
}

fn summarize_ice_path(report: &StatsReport) -> (String, String) {
    let mut local_candidates = HashMap::<String, &ICECandidateStats>::new();
    let mut remote_candidates = HashMap::<String, &ICECandidateStats>::new();
    let mut candidate_pairs = Vec::<&ICECandidatePairStats>::new();

    for stats in report.reports.values() {
        match stats {
            StatsReportType::LocalCandidate(candidate) => {
                local_candidates.insert(candidate.id.clone(), candidate);
            }
            StatsReportType::RemoteCandidate(candidate) => {
                remote_candidates.insert(candidate.id.clone(), candidate);
            }
            StatsReportType::CandidatePair(pair) => candidate_pairs.push(pair),
            _ => {}
        }
    }

    let Some(pair) = select_active_candidate_pair(&candidate_pairs) else {
        return (
            "unknown".to_string(),
            "candidate pair not selected yet".to_string(),
        );
    };

    let local = local_candidates.get(&pair.local_candidate_id).copied();
    let remote = remote_candidates.get(&pair.remote_candidate_id).copied();
    let kind = derive_ice_path_kind(local, remote).to_string();
    let pair_state = pair.state.to_string();
    let rtt_ms = pair.current_round_trip_time * 1000.0;
    let nominated = if pair.nominated {
        "nominated"
    } else {
        "not nominated"
    };

    let summary = format!(
        "{kind} via {} <-> {} ({pair_state}, {nominated}, rtt={rtt_ms:.1}ms)",
        describe_candidate_endpoint("local", local),
        describe_candidate_endpoint("remote", remote),
    );

    (kind, summary)
}

fn summarize_transport_metrics(report: &StatsReport) -> TransportMetrics {
    let mut candidate_pairs = Vec::<&ICECandidatePairStats>::new();
    let mut remote_inbound_reports = Vec::new();

    for stats in report.reports.values() {
        match stats {
            StatsReportType::CandidatePair(pair) => candidate_pairs.push(pair),
            StatsReportType::RemoteInboundRTP(stats) => remote_inbound_reports.push(stats),
            _ => {}
        }
    }

    let active_pair = select_active_candidate_pair(&candidate_pairs);
    let (packet_loss_fraction, packets_lost) = summarize_packet_loss(&remote_inbound_reports);

    TransportMetrics {
        rtt_ms: active_pair.map(|pair| pair.current_round_trip_time * 1000.0),
        available_outgoing_bitrate_bps: active_pair
            .map(|pair| pair.available_outgoing_bitrate)
            .filter(|value| *value > 0.0),
        available_incoming_bitrate_bps: active_pair
            .map(|pair| pair.available_incoming_bitrate)
            .filter(|value| *value > 0.0),
        bytes_sent: active_pair.map(|pair| pair.bytes_sent),
        bytes_received: active_pair.map(|pair| pair.bytes_received),
        packet_loss_fraction,
        packets_lost,
    }
}

fn summarize_packet_loss(
    reports: &[&webrtc::stats::RemoteInboundRTPStats],
) -> (Option<f64>, Option<i64>) {
    if reports.is_empty() {
        return (None, None);
    }

    let packets_lost = reports
        .iter()
        .map(|report| report.packets_lost.max(0))
        .sum::<i64>();
    let packets_received = reports
        .iter()
        .map(|report| report.packets_received)
        .sum::<u64>();
    let total_packets = packets_received.saturating_add(packets_lost as u64);
    let fraction = if total_packets == 0 {
        None
    } else {
        Some(packets_lost as f64 / total_packets as f64)
    };

    (fraction, Some(packets_lost))
}

fn format_optional_ms(value: Option<f64>) -> String {
    value
        .map(|value| format!("{value:.1}ms"))
        .unwrap_or_else(|| "n/a".to_string())
}

fn format_optional_bitrate(value: Option<f64>) -> String {
    value
        .map(format_bitrate)
        .unwrap_or_else(|| "n/a".to_string())
}

fn format_bitrate(value: f64) -> String {
    if value >= 1_000_000.0 {
        format!("{:.2} Mbps", value / 1_000_000.0)
    } else if value >= 1_000.0 {
        format!("{:.1} kbps", value / 1_000.0)
    } else {
        format!("{value:.0} bps")
    }
}

fn format_optional_bytes(value: Option<u64>) -> String {
    value.map(format_bytes).unwrap_or_else(|| "n/a".to_string())
}

fn format_bytes(value: u64) -> String {
    const KIB: f64 = 1024.0;
    const MIB: f64 = KIB * 1024.0;
    let value_f64 = value as f64;

    if value_f64 >= MIB {
        format!("{:.2} MiB", value_f64 / MIB)
    } else if value_f64 >= KIB {
        format!("{:.1} KiB", value_f64 / KIB)
    } else {
        format!("{value} B")
    }
}

fn format_optional_loss(fraction: Option<f64>, packets_lost: Option<i64>) -> String {
    match (fraction, packets_lost) {
        (Some(fraction), Some(packets_lost)) => {
            format!("{:.2}% ({packets_lost} lost)", fraction * 100.0)
        }
        (None, Some(packets_lost)) => format!("{packets_lost} lost"),
        _ => "n/a".to_string(),
    }
}

fn select_active_candidate_pair<'a>(
    pairs: &[&'a ICECandidatePairStats],
) -> Option<&'a ICECandidatePairStats> {
    fn score(pair: &ICECandidatePairStats) -> (u8, u8, u64) {
        let state = pair.state.to_string();
        let is_succeeded = state == "succeeded";
        let has_traffic = pair.bytes_sent.saturating_add(pair.bytes_received);
        (
            u8::from(pair.nominated && is_succeeded),
            u8::from(is_succeeded),
            has_traffic,
        )
    }

    pairs.iter().copied().max_by_key(|pair| score(pair))
}

fn derive_ice_path_kind(
    local: Option<&ICECandidateStats>,
    remote: Option<&ICECandidateStats>,
) -> &'static str {
    if local
        .iter()
        .chain(remote.iter())
        .any(|candidate| candidate.candidate_type.to_string() == "relay")
    {
        "relay"
    } else if local.is_some() && remote.is_some() {
        "direct"
    } else {
        "unknown"
    }
}

fn describe_candidate_endpoint(label: &str, candidate: Option<&ICECandidateStats>) -> String {
    let Some(candidate) = candidate else {
        return format!("{label} unknown");
    };

    let mut summary = format!(
        "{label} {} {}:{} {}",
        candidate.candidate_type, candidate.ip, candidate.port, candidate.network_type
    );
    if !candidate.relay_protocol.is_empty() {
        summary.push_str(&format!(" relay/{}", candidate.relay_protocol));
    }
    summary
}

fn install_callbacks(peer_connection: &Arc<RTCPeerConnection>, shared: &Arc<Mutex<SharedState>>) {
    let shared_state = Arc::clone(shared);
    peer_connection.on_ice_candidate(Box::new(move |candidate| {
        let shared_state = Arc::clone(&shared_state);
        Box::pin(async move {
            let Some(candidate) = candidate else {
                return;
            };

            if let Ok(candidate) = candidate.to_json() {
                let mut shared = shared_state
                    .lock()
                    .expect("transport shared state poisoned");
                shared.local_candidates.push(WebRtcSignal::IceCandidate {
                    candidate: candidate.candidate,
                    sdp_mid: candidate.sdp_mid,
                    sdp_mline_index: candidate.sdp_mline_index,
                });
            }
        })
    }));

    let shared_state = Arc::clone(shared);
    peer_connection.on_peer_connection_state_change(Box::new(move |state| {
        let shared_state = Arc::clone(&shared_state);
        Box::pin(async move {
            let mut shared = shared_state
                .lock()
                .expect("transport shared state poisoned");
            shared.connection_state = state.to_string();
            if state != RTCPeerConnectionState::Connected {
                shared.keyframes.reset_pending();
            }
            shared.stage = Some(match state {
                RTCPeerConnectionState::Connected => TransportStage::Streaming,
                RTCPeerConnectionState::Connecting => TransportStage::PeerConnecting,
                RTCPeerConnectionState::Closed => TransportStage::Closed,
                _ => shared.stage.unwrap_or(TransportStage::SignalingReady),
            });
        })
    }));

    let receive_state = Arc::clone(shared);
    peer_connection.on_track(Box::new(move |track, _, _| {
        let state = receive_state.clone();
        Box::pin(async move {
            tokio::spawn(async move {
                let video = track.kind() == webrtc::rtp_transceiver::rtp_codec::RTPCodecType::Video;
                while track.read_rtp().await.is_ok() {
                    let mut shared = state.lock().expect("transport state poisoned");
                    if video {
                        shared.received_video_packet_count += 1;
                    } else {
                        shared.received_audio_packet_count += 1;
                    }
                }
            });
        })
    }));

    let shared_state = Arc::clone(shared);
    peer_connection.on_data_channel(Box::new(move |data_channel| {
        let shared_state = Arc::clone(&shared_state);
        Box::pin(async move {
            install_data_channel_callbacks(&data_channel, &shared_state);
        })
    }));
}

fn install_data_channel_callbacks(
    data_channel: &Arc<webrtc::data_channel::RTCDataChannel>,
    shared: &Arc<Mutex<SharedState>>,
) {
    let shared_state = Arc::clone(shared);
    #[cfg(test)]
    {
        shared.lock().unwrap().control_channel = Arc::downgrade(data_channel);
    }
    data_channel.on_open(Box::new(move || {
        let shared_state = Arc::clone(&shared_state);
        Box::pin(async move {
            let mut shared = shared_state
                .lock()
                .expect("transport shared state poisoned");
            shared.local_data_channel_ready = true;
        })
    }));
}

fn map_webrtc_error<E: Display>(error: E) -> TransportError {
    TransportError(format!("webrtc transport error: {error}"))
}

impl From<RTCSdpType> for DescriptionKind {
    fn from(value: RTCSdpType) -> Self {
        match value {
            RTCSdpType::Offer => DescriptionKind::Offer,
            RTCSdpType::Answer => DescriptionKind::Answer,
            _ => DescriptionKind::Offer,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{TransportSession, WebRtcConfig};
    use capture_core::{AudioBuffer, VideoFrame, VideoPixelFormat};
    use std::time::Duration;

    pub(super) fn close_connected_pair(host: &mut TransportSession, viewer: &mut TransportSession) {
        use webrtc::data_channel::data_channel_state::RTCDataChannelState;

        // Peer connection readiness can precede the SCTP handshake. Keep both
        // associations alive until the viewer observes the host's stream reset.
        let channel =
            |peer: &TransportSession| peer.shared.lock().unwrap().control_channel.upgrade();
        let wait_for = |expected| {
            let deadline = std::time::Instant::now() + Duration::from_secs(5);
            loop {
                let states =
                    [&*host, &*viewer].map(|peer| channel(peer).map(|dc| dc.ready_state()));
                if states == [Some(expected); 2] {
                    return;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "waiting for {expected:?} control channels, got {states:?}"
                );
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        wait_for(RTCDataChannelState::Open);
        let control = channel(host).expect("open host control channel");
        host.runtime.block_on(control.close()).unwrap();
        wait_for(RTCDataChannelState::Closed);

        host.close().unwrap();
        viewer.close().unwrap();
        assert_eq!(
            host.peer_connection.connection_state(),
            super::RTCPeerConnectionState::Closed
        );
        assert_eq!(
            viewer.peer_connection.connection_state(),
            super::RTCPeerConnectionState::Closed
        );
    }

    #[test]
    fn browser_mdns_answer_connects_through_authenticated_peer_reflexive_checks() {
        let config = |role: &str| WebRtcConfig {
            room: "browser-mdns".into(),
            role: role.into(),
            signaling_url: "127.0.0.1:7000".into(),
            ice_servers: Vec::new(),
        };
        let mut host = TransportSession::new(config("host")).unwrap();
        let mut viewer = TransportSession::new(config("viewer")).unwrap();
        let super::WebRtcSignal::SessionDescription { sdp, .. } =
            host.create_local_offer().unwrap()
        else {
            panic!("host offer");
        };
        let super::WebRtcSignal::SessionDescription { sdp, .. } =
            viewer.accept_remote_offer(sdp).unwrap()
        else {
            panic!("viewer answer");
        };
        host.accept_remote_answer(sdp).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut browser_candidates = 0;
        loop {
            for signal in host.drain_local_signals() {
                if let super::WebRtcSignal::IceCandidate {
                    candidate,
                    sdp_mid,
                    sdp_mline_index,
                } = signal
                {
                    viewer
                        .add_remote_ice_candidate(candidate, sdp_mid, sdp_mline_index)
                        .unwrap();
                }
            }
            for signal in viewer.drain_local_signals() {
                if let super::WebRtcSignal::IceCandidate {
                    candidate,
                    sdp_mid,
                    sdp_mline_index,
                } = signal
                {
                    let mut fields: Vec<_> = candidate.split_whitespace().collect();
                    fields[4] = "browser-private-address.local";
                    host.add_remote_ice_candidate(fields.join(" "), sdp_mid, sdp_mline_index)
                        .unwrap();
                    browser_candidates += 1;
                }
            }
            if host.encoded_publisher().unwrap().is_connected() {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "mDNS-only answer never connected"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            browser_candidates > 0,
            "browser-style ICE candidates were exercised"
        );
        assert_eq!(host.snapshot().connection_state, "connected");
        close_connected_pair(&mut host, &mut viewer);
    }

    #[test]
    fn host_role_attaches_h264_and_opus_tracks() {
        let session = TransportSession::new(WebRtcConfig {
            room: "demo".to_string(),
            role: "host".to_string(),
            signaling_url: "127.0.0.1:7000".to_string(),
            ice_servers: Vec::new(),
        })
        .expect("host transport session");

        let snapshot = session.snapshot();
        assert_eq!(snapshot.local_media_track_count, 2);
        assert!(snapshot.local_video_track_attached);
        assert!(snapshot.local_audio_track_attached);
    }

    #[test]
    fn viewer_role_starts_without_local_media_publishers() {
        let session = TransportSession::new(WebRtcConfig {
            room: "demo".to_string(),
            role: "viewer".to_string(),
            signaling_url: "127.0.0.1:7000".to_string(),
            ice_servers: Vec::new(),
        })
        .expect("viewer transport session");

        let snapshot = session.snapshot();
        assert_eq!(snapshot.local_media_track_count, 0);
        assert!(!snapshot.local_video_track_attached);
        assert!(!snapshot.local_audio_track_attached);
        assert!(session.encoded_publisher().is_err());
    }

    #[test]
    fn encoded_publication_requires_valid_packets_and_a_connected_host() {
        use super::WebRtcSignal;
        use media_codec::{EncodedAudioPacket, EncodedVideoFrame, H264_FMTP};
        let mut session = TransportSession::new(WebRtcConfig {
            room: "encoded".into(),
            role: "host".into(),
            signaling_url: "local".into(),
            ice_servers: Vec::new(),
        })
        .unwrap();
        let WebRtcSignal::SessionDescription { sdp, .. } = session.create_local_offer().unwrap()
        else {
            panic!("expected SDP");
        };
        assert!(sdp.contains("H264/90000"));
        assert!(!sdp.contains("VP8/90000"));
        assert!(sdp.contains(H264_FMTP));
        assert!(sdp.contains("opus/48000/2"));
        assert!(sdp.contains("a=rtcp-fb:102 nack pli"));
        assert!(sdp.contains("a=rtcp-fb:102 ccm fir"));
        assert!(sdp.contains("a=rtcp-fb:102 rrtr"));
        assert!(sdp.contains("a=rtcp-fb:111 rrtr"));
        let publisher = session.encoded_publisher().unwrap();
        assert!(!publisher.is_connected());
        let mut video = EncodedVideoFrame {
            bytes: vec![0, 0, 0, 1, 0x65],
            width: 64,
            height: 36,
            timestamp_micros: 0,
            capture_time_unix_micros: None,
            duration: Duration::from_millis(33),
            keyframe: true,
        };
        assert!(
            publisher
                .publish_video(video.clone())
                .unwrap_err()
                .to_string()
                .contains("connected peer")
        );
        video.bytes = vec![0; 64 * 36 * 4];
        assert!(
            publisher
                .publish_video(video)
                .unwrap_err()
                .to_string()
                .contains("Annex B")
        );
        let mut audio = EncodedAudioPacket {
            bytes: vec![0xf8, 0xff, 0xfe],
            channels: 2,
            timestamp_micros: 0,
            capture_time_unix_micros: None,
            duration: Duration::from_millis(20),
        };
        assert!(
            publisher
                .publish_audio(audio.clone())
                .unwrap_err()
                .to_string()
                .contains("connected peer")
        );
        audio.duration = Duration::from_millis(10);
        assert!(
            publisher
                .publish_audio(audio)
                .unwrap_err()
                .to_string()
                .contains("20 ms")
        );
        assert_eq!(session.snapshot().encoded_video_frame_count, 0);
        assert_eq!(session.snapshot().encoded_audio_packet_count, 0);
    }

    #[test]
    fn keyframe_feedback_crosses_srtcp_and_ignores_audio_and_duplicate_fir() {
        use super::WebRtcSignal;
        use media_codec::EncodedVideoFrame;
        use std::{thread, time::Instant};
        use webrtc::rtcp::{
            packet::Packet,
            payload_feedbacks::{
                full_intra_request::{FirEntry, FullIntraRequest},
                picture_loss_indication::PictureLossIndication,
            },
        };
        let config = |role: &str| WebRtcConfig {
            room: "keyframe-test".into(),
            role: role.into(),
            signaling_url: "local".into(),
            ice_servers: Vec::new(),
        };
        let mut host = TransportSession::new(config("host")).unwrap();
        let mut viewer = TransportSession::new(config("viewer")).unwrap();
        let publisher = host.encoded_publisher().unwrap();
        assert!(viewer.request_remote_video_keyframe().is_err());
        let WebRtcSignal::SessionDescription { sdp, .. } = host.create_local_offer().unwrap()
        else {
            panic!("expected offer");
        };
        let WebRtcSignal::SessionDescription { sdp, .. } = viewer.accept_remote_offer(sdp).unwrap()
        else {
            panic!("expected answer");
        };
        host.accept_remote_answer(sdp).unwrap();
        fn relay_ice(sender: &mut TransportSession, receiver: &mut TransportSession) {
            for signal in sender.drain_local_signals() {
                if let WebRtcSignal::IceCandidate {
                    candidate,
                    sdp_mid,
                    sdp_mline_index,
                } = signal
                {
                    receiver
                        .add_remote_ice_candidate(candidate, sdp_mid, sdp_mline_index)
                        .unwrap();
                }
            }
        }
        let started = Instant::now();
        while !publisher.is_connected() || viewer.snapshot().connection_state != "connected" {
            relay_ice(&mut host, &mut viewer);
            relay_ice(&mut viewer, &mut host);
            assert!(
                started.elapsed() < Duration::from_secs(10),
                "local ICE timed out"
            );
            thread::sleep(Duration::from_millis(10));
        }
        let (video_ssrc, audio_ssrc) = host.runtime.block_on(async {
            let senders = host.peer_connection.get_senders().await;
            (
                senders[0].get_parameters().await.encodings[0].ssrc,
                senders[1].get_parameters().await.encodings[0].ssrc,
            )
        });
        let send = |packets: Vec<Box<dyn Packet + Send + Sync>>| {
            viewer
                .runtime
                .block_on(viewer.peer_connection.write_rtcp(&packets))
                .unwrap();
        };
        let fir = |sequence_number| FullIntraRequest {
            sender_ssrc: 7,
            media_ssrc: 0,
            fir: vec![FirEntry {
                ssrc: video_ssrc,
                sequence_number,
            }],
        };
        send(vec![
            Box::new(PictureLossIndication {
                sender_ssrc: 7,
                media_ssrc: audio_ssrc,
            }),
            Box::new(fir(1)),
            Box::new(fir(1)),
            Box::new(fir(2)),
            Box::new(PictureLossIndication {
                sender_ssrc: 7,
                media_ssrc: video_ssrc,
            }),
        ]);
        let started = Instant::now();
        while host.snapshot().received_keyframe_request_count < 3 {
            assert!(
                started.elapsed() < Duration::from_secs(3),
                "video RTCP feedback timed out"
            );
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(host.snapshot().received_keyframe_request_count, 3);
        assert!(publisher.keyframe_requested());
        assert!(publisher.keyframe_requested());
        let mut frame = EncodedVideoFrame {
            bytes: vec![0, 0, 0, 1, 0x41],
            width: 64,
            height: 36,
            timestamp_micros: 1_000_000,
            capture_time_unix_micros: None,
            duration: Duration::from_millis(33),
            keyframe: false,
        };
        publisher.publish_video(frame.clone()).unwrap();
        assert!(publisher.keyframe_requested()); // A delta frame cannot satisfy decoder feedback.
        frame.bytes[4] = 0x65;
        frame.keyframe = true;
        publisher.publish_video(frame).unwrap();
        let refreshed = host.snapshot();
        assert_eq!(refreshed.published_keyframe_count, 1);
        assert!(!refreshed.keyframe_request_pending);
        close_connected_pair(&mut host, &mut viewer);
        assert!(!publisher.keyframe_requested());
        assert!(!host.snapshot().keyframe_request_pending);
    }

    #[test]
    fn host_role_can_publish_placeholder_audio_and_video_samples() {
        let mut session = TransportSession::new(WebRtcConfig {
            room: "demo".to_string(),
            role: "host".to_string(),
            signaling_url: "127.0.0.1:7000".to_string(),
            ice_servers: Vec::new(),
        })
        .expect("host transport session");

        session
            .publish_video_sample(vec![0x11, 0x22, 0x33], Duration::from_millis(33))
            .expect("publish video sample");
        session
            .publish_audio_sample(vec![0x44, 0x55], Duration::from_millis(20))
            .expect("publish audio sample");

        let snapshot = session.snapshot();
        assert_eq!(snapshot.published_video_sample_count, 1);
        assert_eq!(snapshot.published_audio_sample_count, 1);
        assert_eq!(snapshot.last_video_sample_bytes, 3);
        assert_eq!(snapshot.last_audio_sample_bytes, 2);
    }

    #[test]
    fn host_role_can_publish_capture_core_payloads() {
        let mut session = TransportSession::new(WebRtcConfig {
            room: "demo".to_string(),
            role: "host".to_string(),
            signaling_url: "127.0.0.1:7000".to_string(),
            ice_servers: Vec::new(),
        })
        .expect("host transport session");

        session
            .publish_video_frame(VideoFrame {
                format: VideoPixelFormat::Bgra8,
                width: 64,
                height: 36,
                timestamp_micros: 1_000,
                capture_time_unix_micros: None,
                bytes: vec![0x7A; 64 * 36 * 4],
            })
            .expect("publish capture-core video frame");
        session
            .publish_audio_buffer(AudioBuffer {
                sample_rate_hz: 48_000,
                channels: 2,
                frames: 960,
                timestamp_micros: 2_000,
                capture_time_unix_micros: None,
                samples: vec![0.0; 960 * 2],
            })
            .expect("publish capture-core audio buffer");

        let snapshot = session.snapshot();
        assert_eq!(snapshot.published_video_sample_count, 1);
        assert_eq!(snapshot.published_audio_sample_count, 1);
        assert_eq!(snapshot.last_video_sample_bytes, 64 * 36 * 4);
        assert_eq!(snapshot.last_audio_sample_bytes, 960 * 2 * 4);
        assert_eq!(
            snapshot.last_video_capture_summary.as_deref(),
            Some("bgra8 64x36 @ 1000us")
        );
        assert_eq!(
            snapshot.last_audio_capture_summary.as_deref(),
            Some("48000Hz 2ch 960f @ 2000us")
        );
    }
}
