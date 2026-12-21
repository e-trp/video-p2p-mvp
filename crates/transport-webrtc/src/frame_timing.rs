//! Match the single outbound video stream's RTP timestamps to the exact
//! Absolute Capture Time headers sent on the wire, without retaining media.
use crate::{MIME_TYPE_H264, capture_time};
use async_trait::async_trait;
use interceptor::{
    Attributes, Error, Interceptor, InterceptorBuilder, RTCPReader, RTCPWriter, RTPReader,
    RTPWriter, stream_info::StreamInfo,
};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use webrtc::rtp::packet::Packet;

const CAPACITY: usize = 90;
const MAX_AGE: Duration = Duration::from_secs(3);

struct Stamp {
    rtp: u32,
    ntp: u64,
    sent: Instant,
}

#[derive(Clone, Default)]
pub(crate) struct VideoHistory(Arc<Mutex<VecDeque<Stamp>>>);

impl VideoHistory {
    fn record(&self, stamp: Stamp) {
        let mut frames = self.0.lock().expect("video history poisoned");
        if frames.len() == CAPACITY {
            frames.pop_front();
        }
        frames.push_back(stamp);
    }

    pub(crate) fn capture_micros(&self, rtp: u32, now: Instant, unix_micros: u64) -> Option<u64> {
        let frames = self.0.lock().expect("video history poisoned");
        let mut matches = frames.iter().filter(|item| {
            item.rtp == rtp
                && now
                    .checked_duration_since(item.sent)
                    .is_some_and(|age| age <= MAX_AGE)
        });
        let ntp = matches.next()?.ntp;
        if matches.next().is_some() {
            return None;
        }
        // Recover the NTP era relative to the sender's current clock, including
        // samples immediately preceding a seconds rollover. Reject clock steps.
        let elapsed = capture_time::ntp_timestamp(unix_micros).wrapping_sub(ntp);
        let age_micros = (u128::from(elapsed) * 1_000_000 + (1 << 31)) >> 32;
        if age_micros > 5_000_000 {
            return None;
        }
        unix_micros.checked_sub(u64::try_from(age_micros).ok()?)
    }
}

impl InterceptorBuilder for VideoHistory {
    fn build(&self, _: &str) -> Result<Arc<dyn Interceptor + Send + Sync>, Error> {
        Ok(Arc::new(self.clone()))
    }
}

type Writer = Arc<dyn RTPWriter + Send + Sync>;
struct VideoWriter {
    inner: Writer,
    history: VideoHistory,
    extension_id: u8,
}

#[async_trait]
impl RTPWriter for VideoWriter {
    async fn write(&self, packet: &Packet, attributes: &Attributes) -> Result<usize, Error> {
        let written = self.inner.write(packet, attributes).await?;
        // Only the last fragment completes the access unit.
        if written > 0
            && packet.header.marker
            && let Some(data) = packet.header.get_extension(self.extension_id)
            && let Ok(bytes) = data.as_ref().try_into()
        {
            self.history.record(Stamp {
                rtp: packet.header.timestamp,
                ntp: u64::from_be_bytes(bytes),
                sent: Instant::now(),
            });
        }
        Ok(written)
    }
}

#[async_trait]
impl Interceptor for VideoHistory {
    async fn bind_local_stream(&self, info: &StreamInfo, writer: Writer) -> Writer {
        if info.mime_type.eq_ignore_ascii_case(MIME_TYPE_H264)
            && let Some(id) = info
                .rtp_header_extensions
                .iter()
                .find(|ext| ext.uri == capture_time::URI)
                .and_then(|ext| u8::try_from(ext.id).ok())
        {
            return Arc::new(VideoWriter {
                inner: writer,
                history: self.clone(),
                extension_id: id,
            });
        }
        writer
    }

    async fn unbind_local_stream(&self, info: &StreamInfo) {
        if info.mime_type.eq_ignore_ascii_case(MIME_TYPE_H264) {
            self.0.lock().expect("video history poisoned").clear();
        }
    }

    async fn bind_rtcp_reader(
        &self,
        reader: Arc<dyn RTCPReader + Send + Sync>,
    ) -> Arc<dyn RTCPReader + Send + Sync> {
        reader
    }
    async fn bind_rtcp_writer(
        &self,
        writer: Arc<dyn RTCPWriter + Send + Sync>,
    ) -> Arc<dyn RTCPWriter + Send + Sync> {
        writer
    }
    async fn bind_remote_stream(
        &self,
        _: &StreamInfo,
        reader: Arc<dyn RTPReader + Send + Sync>,
    ) -> Arc<dyn RTPReader + Send + Sync> {
        reader
    }
    async fn unbind_remote_stream(&self, _: &StreamInfo) {}
    async fn close(&self) -> Result<(), Error> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_successful_final_video_fragments_supply_capture_times() {
        use interceptor::{RTPWriterFn, stream_info::RTPHeaderExtension};
        crate::tokio_runtime().unwrap().block_on(async {
            let history = VideoHistory::default();
            let sink: Writer = Arc::new(RTPWriterFn(Box::new(|packet, _| {
                let timestamp = packet.header.timestamp;
                Box::pin(async move {
                    match timestamp {
                        2 => Err(Error::ErrIoEOF),
                        3 => Ok(0),
                        _ => Ok(42),
                    }
                })
            })));
            let mut info = StreamInfo {
                mime_type: MIME_TYPE_H264.into(),
                ..Default::default()
            };
            assert!(Arc::ptr_eq(
                &history.bind_local_stream(&info, sink.clone()).await,
                &sink
            ));
            info.rtp_header_extensions.push(RTPHeaderExtension {
                uri: capture_time::URI.into(),
                id: 3,
            });
            let writer = history.bind_local_stream(&info, sink).await;
            let mut packet = Packet::default();
            packet.header.timestamp = 1;
            packet
                .header
                .set_extension(
                    3,
                    capture_time::ntp_timestamp(100)
                        .to_be_bytes()
                        .to_vec()
                        .into(),
                )
                .unwrap();
            let attributes = Attributes::new();
            assert_eq!(writer.write(&packet, &attributes).await, Ok(42));
            assert_eq!(history.capture_micros(1, Instant::now(), 200), None);
            packet.header.marker = true;
            assert_eq!(writer.write(&packet, &attributes).await, Ok(42));
            assert_eq!(history.capture_micros(1, Instant::now(), 200), Some(100));
            packet.header.timestamp = 2;
            assert_eq!(
                writer.write(&packet, &attributes).await,
                Err(Error::ErrIoEOF)
            );
            assert_eq!(history.capture_micros(2, Instant::now(), 200), None);
            packet.header.timestamp = 3;
            assert_eq!(writer.write(&packet, &attributes).await, Ok(0));
            assert_eq!(history.capture_micros(3, Instant::now(), 200), None);
            history.unbind_local_stream(&info).await;
            assert_eq!(history.capture_micros(1, Instant::now(), 200), None);
        });
    }

    #[test]
    fn exact_match_across_rollovers_rejects_ambiguous_stale_and_evicted_frames() {
        let history = VideoHistory::default();
        let now = Instant::now();
        let rollover = 2_085_978_496_000_000;
        let capture = rollover - 123_456;
        let add = |rtp| {
            history.record(Stamp {
                rtp,
                ntp: capture_time::ntp_timestamp(capture),
                sent: now,
            })
        };
        add(u32::MAX);
        add(0);
        assert_eq!(
            history.capture_micros(u32::MAX, now, rollover),
            Some(capture)
        );
        assert_eq!(history.capture_micros(0, now, rollover), Some(capture));
        assert_eq!(history.capture_micros(1, now, rollover), None);
        assert_eq!(history.capture_micros(0, now, capture - 1), None);
        assert_eq!(history.capture_micros(0, now, capture + 5_000_001), None);
        assert_eq!(
            history.capture_micros(0, now + MAX_AGE + Duration::from_nanos(1), rollover),
            None
        );
        add(0);
        assert_eq!(history.capture_micros(0, now, rollover), None);
        for rtp in 1..=90 {
            add(rtp);
        }
        assert_eq!(history.capture_micros(u32::MAX, now, rollover), None);
        assert_eq!(history.capture_micros(90, now, rollover), Some(capture));
    }
}
