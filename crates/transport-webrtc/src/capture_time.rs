//! Optional absolute source timestamps; capture and RTCP use the sender's system clock.
use webrtc::rtp::extension::HeaderExtension;
use webrtc::util::{Marshal, MarshalSize};

pub(crate) const URI: &str = "http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time";

struct CaptureTime(u64);

pub(crate) fn ntp_timestamp(unix_micros: u64) -> u64 {
    // NTP's seconds field deliberately wraps at its 2036 era boundary. Compute
    // from whole microseconds so a large Unix timestamp cannot lose its fraction.
    let seconds = unix_micros / 1_000_000 + 2_208_988_800;
    let fraction = ((unix_micros % 1_000_000) << 32) / 1_000_000;
    ((seconds & u64::from(u32::MAX)) << 32) | fraction
}

pub(crate) fn extension(unix_micros: u64) -> HeaderExtension {
    let timestamp = ntp_timestamp(unix_micros);
    HeaderExtension::Custom {
        uri: URI.into(),
        extension: Box::new(CaptureTime(timestamp)),
    }
}

impl MarshalSize for CaptureTime {
    fn marshal_size(&self) -> usize {
        8
    }
}

impl Marshal for CaptureTime {
    fn marshal_to(&self, buffer: &mut [u8]) -> webrtc::util::Result<usize> {
        let bytes = buffer.get_mut(..8).ok_or_else(|| {
            webrtc::util::Error::Other("absolute capture timestamp needs eight bytes".into())
        })?;
        bytes.copy_from_slice(&self.0.to_be_bytes());
        Ok(8)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absolute_time_has_network_byte_order_fraction_and_ntp_era_wrap() {
        for (micros, expected) in [
            (0, 0x83aa_7e80_0000_0000_u64),
            (500_000, 0x83aa_7e80_8000_0000),
            (2_085_978_496_000_000, 0), // February 7, 2036: NTP era one.
            (2_085_978_496_250_000, 0x0000_0000_4000_0000),
        ] {
            let value = extension(micros);
            assert_eq!(value.uri(), URI);
            assert_eq!(value.marshal().unwrap().as_ref(), expected.to_be_bytes());
        }
        assert_eq!(extension(u64::MAX).marshal().unwrap().len(), 8);
    }

    #[test]
    fn short_output_is_rejected_without_writing_partial_metadata() {
        let mut buffer = [0xff; 7];
        assert!(extension(0).marshal_to(&mut buffer).is_err());
        assert_eq!(buffer, [0xff; 7]);
    }
}

#[cfg(test)]
mod wire_tests {
    use super::URI;
    use crate::{TransportSession, WebRtcConfig, WebRtcSignal};
    use media_codec::{EncodedAudioPacket, EncodedVideoFrame};
    use std::{
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };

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

    #[test]
    fn source_timestamps_cross_srtp_only_when_present_and_negotiated() {
        for negotiate_extension in [true, false] {
            let config = |role: &str| WebRtcConfig {
                room: "capture-time".into(),
                role: role.into(),
                signaling_url: "local".into(),
                ice_servers: Vec::new(),
            };
            let mut host = TransportSession::new(config("host")).unwrap();
            let mut viewer = TransportSession::new(config("viewer")).unwrap();
            let (send, receive) = mpsc::channel();
            viewer
                .peer_connection
                .on_track(Box::new(move |track, receiver, _| {
                    let send = send.clone();
                    Box::pin(async move {
                        let parameters = receiver.get_parameters().await;
                        let extension_id = parameters
                            .header_extensions
                            .iter()
                            .find(|ext| ext.uri == URI)
                            .map(|ext| u8::try_from(ext.id).unwrap());
                        tokio::spawn(async move {
                            while let Ok((packet, _)) = track.read_rtp().await {
                                if send.send((extension_id, packet)).is_err() {
                                    break;
                                }
                            }
                        });
                    })
                }));
            let WebRtcSignal::SessionDescription { mut sdp, .. } =
                host.create_local_offer().unwrap()
            else {
                panic!("missing host offer");
            };
            assert_eq!(sdp.lines().filter(|line| line.contains(URI)).count(), 2);
            if !negotiate_extension {
                sdp = sdp
                    .split("\r\n")
                    .filter(|line| !line.contains(URI))
                    .collect::<Vec<_>>()
                    .join("\r\n");
            }
            let WebRtcSignal::SessionDescription { sdp, .. } =
                viewer.accept_remote_offer(sdp).unwrap()
            else {
                panic!("missing viewer answer");
            };
            assert_eq!(sdp.contains(URI), negotiate_extension);
            host.accept_remote_answer(sdp).unwrap();
            let publisher = host.encoded_publisher().unwrap();
            let deadline = Instant::now() + Duration::from_secs(10);
            while !publisher.is_connected()
                || !host.snapshot().local_data_channel_ready
                || !viewer.snapshot().local_data_channel_ready
            {
                assert!(
                    Instant::now() < deadline,
                    "local media/control connection timed out"
                );
                relay_ice(&mut host, &mut viewer);
                relay_ice(&mut viewer, &mut host);
                thread::sleep(Duration::from_millis(10));
            }
            let mut video = EncodedVideoFrame {
                bytes: [vec![0, 0, 0, 1, 0x65], vec![0x11; 4000]].concat(),
                width: 64,
                height: 36,
                timestamp_micros: 1_000_000,
                capture_time_unix_micros: Some(500_000),
                duration: Duration::from_millis(33),
                keyframe: true,
            };
            publisher.publish_video(video.clone()).unwrap();
            let mut fragments = 0;
            loop {
                let (id, packet) = receive.recv_timeout(Duration::from_secs(3)).unwrap();
                assert_eq!(id.is_some(), negotiate_extension);
                if let Some(id) = id {
                    assert_eq!(
                        packet.header.get_extension(id).unwrap().as_ref(),
                        0x83aa_7e80_8000_0000_u64.to_be_bytes()
                    );
                } else {
                    assert!(packet.header.extensions.is_empty());
                }
                fragments += 1;
                if packet.header.marker {
                    break;
                }
            }
            assert!(
                fragments > 1,
                "large access unit must exercise multiple RTP fragments"
            );
            video.capture_time_unix_micros = None;
            video.bytes = vec![0, 0, 0, 1, 0x41, 0x11];
            video.timestamp_micros += 33_000;
            video.keyframe = false;
            publisher.publish_video(video).unwrap();
            let (id, packet) = receive.recv_timeout(Duration::from_secs(3)).unwrap();
            assert!(
                id.and_then(|id| packet.header.get_extension(id)).is_none(),
                "unmapped media must not inherit a previous capture time"
            );
            publisher
                .publish_audio(EncodedAudioPacket {
                    bytes: vec![0xf8, 0xff, 0xfe],
                    channels: 2,
                    timestamp_micros: 1_000_000,
                    capture_time_unix_micros: Some(750_000),
                    duration: Duration::from_millis(20),
                })
                .unwrap();
            let (id, packet) = receive.recv_timeout(Duration::from_secs(3)).unwrap();
            assert_eq!(packet.payload.as_ref(), &[0xf8, 0xff, 0xfe]);
            if let Some(id) = id {
                assert_eq!(
                    packet.header.get_extension(id).unwrap().as_ref(),
                    0x83aa_7e80_c000_0000_u64.to_be_bytes()
                );
            } else {
                assert!(!negotiate_extension);
                assert!(packet.header.extensions.is_empty());
            }
            crate::tests::close_connected_pair(&mut host, &mut viewer);
        }
    }
}
