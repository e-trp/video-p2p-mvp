//! Small, optional clock exchange on the existing encrypted control channel.
use bytes::Bytes;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use webrtc::data_channel::RTCDataChannel;

const MAGIC: &[u8; 4] = b"VPC1";
const REPLY_INTERVAL: Duration = Duration::from_millis(500);
// JS must represent every microsecond exactly before converting to milliseconds.
const MAX_SAFE_MICROS: u64 = (1_u64 << 53) - 1;

#[derive(Default)]
struct Responder {
    last_reply: Option<Instant>,
}

impl Responder {
    fn reply(
        &mut self,
        request: &[u8],
        is_string: bool,
        received_micros: u64,
        sent_micros: u64,
        now: Instant,
    ) -> Option<Bytes> {
        if is_string
            || request.len() != 8
            || &request[..4] != MAGIC
            || received_micros == 0
            || sent_micros < received_micros
            || sent_micros > MAX_SAFE_MICROS
            || self.last_reply.is_some_and(|last| {
                now.checked_duration_since(last)
                    .is_none_or(|elapsed| elapsed < REPLY_INTERVAL)
            })
        {
            return None;
        }
        let mut reply = Vec::with_capacity(24);
        reply.extend_from_slice(request);
        reply.extend_from_slice(&received_micros.to_be_bytes());
        reply.extend_from_slice(&sent_micros.to_be_bytes());
        self.last_reply = Some(now);
        Some(Bytes::from(reply))
    }
}

fn unix_micros() -> Option<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|time| u64::try_from(time.as_micros()).ok())
}

pub(crate) fn install(channel: &Arc<RTCDataChannel>) {
    let weak_channel = Arc::downgrade(channel);
    let responder = Arc::new(Mutex::new(Responder::default()));
    channel.on_message(Box::new(move |message| {
        let received = unix_micros();
        let channel = weak_channel.clone();
        let responder = responder.clone();
        Box::pin(async move {
            let Some(channel) = channel.upgrade() else {
                return;
            };
            // Do not queue clock replies behind congested reliable control data.
            if channel.buffered_amount().await != 0 {
                return;
            }
            let (Some(received), Some(sent)) = (received, unix_micros()) else {
                return;
            };
            let reply = responder.lock().expect("clock responder poisoned").reply(
                &message.data,
                message.is_string,
                received,
                sent,
                Instant::now(),
            );
            if let Some(reply) = reply {
                // Optional diagnostics must not hold up media or channel teardown.
                let _ =
                    tokio::time::timeout(Duration::from_millis(200), channel.send(&reply)).await;
            }
        })
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echoes_request_identity_and_big_endian_microseconds() {
        let reply = Responder::default()
            .reply(
                b"VPC1\x00\x00\x00\x07",
                false,
                1_000_000,
                1_000_250,
                Instant::now(),
            )
            .unwrap();
        assert_eq!(&reply[..8], b"VPC1\x00\x00\x00\x07");
        assert_eq!(&reply[8..16], &1_000_000_u64.to_be_bytes());
        assert_eq!(&reply[16..], &1_000_250_u64.to_be_bytes());
    }

    #[test]
    fn rejects_bad_messages_clocks_and_floods_without_spending_valid_reply() {
        let now = Instant::now();
        let mut responder = Responder::default();
        for request in [b"".as_slice(), b"VPC1", b"VPC2abcd", b"VPC1abcdefgh"] {
            assert!(responder.reply(request, false, 1, 2, now).is_none());
        }
        let request = b"VPC1abcd";
        assert!(responder.reply(request, true, 1, 2, now).is_none());
        for (received, sent) in [(0, 0), (2, 1), (1, MAX_SAFE_MICROS + 1)] {
            assert!(
                responder
                    .reply(request, false, received, sent, now)
                    .is_none()
            );
        }
        assert!(responder.reply(request, false, 1, 2, now).is_some());
        assert!(responder.reply(request, false, 1, 2, now).is_none());
        assert!(
            responder
                .reply(
                    request,
                    false,
                    1,
                    2,
                    now + REPLY_INTERVAL - Duration::from_nanos(1)
                )
                .is_none()
        );
        assert!(
            responder
                .reply(request, false, 1, MAX_SAFE_MICROS, now + REPLY_INTERVAL)
                .is_some()
        );
    }
}
