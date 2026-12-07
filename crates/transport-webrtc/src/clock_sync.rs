//! RTCP XR replies let receive-only peers estimate RTT for their clock mapping.
use std::time::{Duration, Instant};
use webrtc::rtcp::{
    extended_report::{
        DLRRReport, DLRRReportBlock, ExtendedReport, ReceiverReferenceTimeReportBlock,
    },
    packet::Packet,
};

// One peer per sender, constant storage, and at most one reply per second even
// when a peer changes its SSRC or floods reference-time reports.
const REPLY_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Default)]
pub(crate) struct ClockSyncResponder {
    last_reply: Option<(u32, u64, Instant)>,
}

impl ClockSyncResponder {
    pub(crate) fn reply(
        &mut self,
        packets: &[Box<dyn Packet + Send + Sync>],
        local_ssrc: u32,
        received: Instant,
        now: Instant,
    ) -> Option<ExtendedReport> {
        let delay = now.checked_duration_since(received)?;
        // DLRR is unsigned 16.16 seconds. Do not wrap an expired observation.
        let ticks = delay.as_nanos().checked_mul(65_536)? / 1_000_000_000;
        let dlrr = u32::try_from(ticks).ok()?;
        if let Some((_, _, previous)) = self.last_reply
            && now.checked_duration_since(previous)? < REPLY_INTERVAL
        {
            return None;
        }
        for packet in packets {
            let Some(xr) = packet.as_any().downcast_ref::<ExtendedReport>() else {
                continue;
            };
            for block in &xr.reports {
                let Some(reference) = block
                    .as_any()
                    .downcast_ref::<ReceiverReferenceTimeReportBlock>()
                else {
                    continue;
                };
                let ntp = reference.ntp_timestamp;
                // Zero explicitly denotes an unavailable clock (RFC 3611).
                if ntp == 0
                    || self.last_reply.is_some_and(|(ssrc, previous, _)| {
                        ssrc == xr.sender_ssrc && previous == ntp
                    })
                {
                    continue;
                }
                self.last_reply = Some((xr.sender_ssrc, ntp, now));
                return Some(ExtendedReport {
                    sender_ssrc: local_ssrc,
                    reports: vec![Box::new(DLRRReportBlock {
                        reports: vec![DLRRReport {
                            ssrc: xr.sender_ssrc,
                            // RFC 3611 echoes the middle 32 NTP bits, including
                            // their intentional wrap at the NTP era boundary.
                            last_rr: ((ntp >> 16) & u64::from(u32::MAX)) as u32,
                            dlrr,
                        }],
                    })],
                });
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use webrtc::rtcp::receiver_report::ReceiverReport;
    use webrtc::util::Marshal;

    fn reference(ssrc: u32, ntp_timestamp: u64) -> Vec<Box<dyn Packet + Send + Sync>> {
        vec![Box::new(ExtendedReport {
            sender_ssrc: ssrc,
            reports: vec![Box::new(ReceiverReferenceTimeReportBlock { ntp_timestamp })],
        })]
    }

    #[test]
    fn echoes_receiver_reference_and_monotonic_processing_delay() {
        let start = Instant::now();
        let mut responder = ClockSyncResponder::default();
        let reply = responder
            .reply(
                &reference(17, 0xffff_abcd_1234_5678),
                42,
                start,
                start + Duration::from_millis(250),
            )
            .unwrap();
        assert_eq!(reply.sender_ssrc, 42);
        assert_eq!(
            reply.marshal().unwrap().as_ref(),
            &[
                0x80, 207, 0, 5, 0, 0, 0, 42, 5, 0, 0, 3, 0, 0, 0, 17, 0xab, 0xcd, 0x12, 0x34, 0,
                0, 0x40, 0
            ]
        );
        let block = reply.reports[0]
            .as_any()
            .downcast_ref::<DLRRReportBlock>()
            .unwrap();
        assert_eq!(
            block.reports,
            vec![DLRRReport {
                ssrc: 17,
                last_rr: 0xabcd_1234,
                dlrr: 16_384
            }]
        );
        // An NTP era rollover is a valid new reference, not a backwards clock.
        let reply = responder
            .reply(
                &reference(17, 0x1234_0000),
                42,
                start + Duration::from_secs(2),
                start + Duration::from_secs(2),
            )
            .unwrap();
        let block = reply.reports[0]
            .as_any()
            .downcast_ref::<DLRRReportBlock>()
            .unwrap();
        assert_eq!(block.reports[0].last_rr, 0x1234);
        assert_eq!(block.reports[0].dlrr, 0);
    }

    #[test]
    fn bounds_replies_and_ignores_duplicates_unavailable_and_unrelated_packets() {
        let start = Instant::now();
        let mut responder = ClockSyncResponder::default();
        assert!(responder.reply(&[], 42, start, start).is_none());
        assert!(
            responder
                .reply(&[Box::new(ReceiverReport::default())], 42, start, start)
                .is_none()
        );
        assert!(
            responder
                .reply(&reference(17, 0), 42, start, start)
                .is_none()
        );
        assert!(
            responder
                .reply(&reference(17, 1 << 16), 42, start, start)
                .is_some()
        );
        let second = start + Duration::from_secs(1);
        assert!(
            responder
                .reply(
                    &reference(18, 2 << 16),
                    42,
                    start,
                    second - Duration::from_nanos(1)
                )
                .is_none()
        );
        assert!(
            responder
                .reply(&reference(17, 1 << 16), 42, second, second)
                .is_none()
        );
        let reply = responder
            .reply(&reference(18, 2 << 16), 42, second, second)
            .unwrap();
        assert!(
            ClockSyncResponder::default()
                .reply(&[Box::new(reply)], 42, second, second)
                .is_none()
        );
    }

    #[test]
    fn rejects_invalid_and_unrepresentable_elapsed_time_without_consuming_reference() {
        let start = Instant::now();
        let mut responder = ClockSyncResponder::default();
        let packets = reference(17, 1 << 16);
        assert!(
            responder
                .reply(&packets, 42, start + Duration::from_secs(1), start)
                .is_none()
        );
        assert!(
            responder
                .reply(&packets, 42, start, start + Duration::from_secs(65_536))
                .is_none()
        );
        let reply = responder
            .reply(
                &packets,
                42,
                start,
                start + Duration::from_secs(65_536) - Duration::from_nanos(1),
            )
            .unwrap();
        let block = reply.reports[0]
            .as_any()
            .downcast_ref::<DLRRReportBlock>()
            .unwrap();
        assert_eq!(block.reports[0].dlrr, u32::MAX);
    }
}
