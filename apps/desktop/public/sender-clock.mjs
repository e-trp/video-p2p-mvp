// Application clock calibration, independent of browser captureTime interpolation.
// VPC1: 8-byte request (magic + u32 sequence); 24-byte reply adds two u64 Unix
// microsecond timestamps. All integers use network byte order. No media payloads.
// VPC2 echoes an extra u32 video RTP timestamp and appends the matched u64
// source Unix microseconds (zero if unavailable) after the two clock fields.
const FRAME_MAGIC = 0x56504332;
const MAGIC = 0x56504331;
const INTERVAL_MS = 1000;
const MAX_RTT_MS = 1000;
const MAX_AGE_MS = 5000;
const MAX_CAPTURE_AGE_MICROS = 5_000_000;
const RESOLUTION_MS = 1;

export class SenderClock {
  constructor() {
    this.sequence = 0;
    this.lastRequest = null;
    this.reset();
  }

  reset() {
    // Keep sequence and rate limit across send failures and reconnects.
    this.retryFramesAt = 0;
    this.pending = null;
    this.displaySample = null;
    this.sample = null;
    this.consistent = 0;
  }

  expire(now) {
    if (this.sample && (now < this.sample.observed || now - this.sample.observed >= MAX_AGE_MS)) {
      this.sample = null;
      this.consistent = 0;
    }
  }

  clearFrames() {
    this.displaySample = null;
    if (this.pending) this.pending.frame = null;
  }

  request(now, frame) {
    if (!Number.isFinite(now) || now < 0) return null;
    this.expire(now);
    if (this.lastRequest !== null && now - this.lastRequest < INTERVAL_MS) return null;
    this.sequence = (this.sequence + 1) >>> 0;
    // Older hosts ignore VPC2. Give VPC1 time to calibrate before probing
    // again so one delayed reply cannot disable video timing permanently.
    if (this.pending?.rtp != null) this.retryFramesAt = now + MAX_AGE_MS;
    const rtp = now >= this.retryFramesAt && Number.isInteger(frame?.rtpTimestamp)
      && frame.rtpTimestamp >= 0 && frame.rtpTimestamp <= 0xffffffff
      && now >= frame.observed && now - frame.observed < INTERVAL_MS ? frame.rtpTimestamp : null;
    const request = new ArrayBuffer(rtp === null ? 8 : 12);
    const view = new DataView(request);
    view.setUint32(0, rtp === null ? MAGIC : FRAME_MAGIC);
    if (rtp !== null) view.setUint32(8, rtp);
    view.setUint32(4, this.sequence);
    this.pending = { sequence: this.sequence, sent: now, rtp, frame: rtp === null ? null : frame };
    this.lastRequest = now;
    return request;
  }

  accept(data, now) {
    this.expire(now);
    if (!(data instanceof ArrayBuffer) || !this.pending) return false;
    const { rtp, sequence, sent, frame } = this.pending;
    const header = rtp === null ? 8 : 12;
    if (data.byteLength !== (rtp === null ? 24 : 36)) return false;
    const view = new DataView(data);
    if (view.getUint32(0) !== (rtp === null ? MAGIC : FRAME_MAGIC)
        || view.getUint32(4) !== sequence || (rtp !== null && view.getUint32(8) !== rtp)) return false;
    this.pending = null;
    const receivedMicros = Number(view.getBigUint64(header));
    const sentMicros = Number(view.getBigUint64(header + 8));
    const elapsed = now - sent;
    const processing = (sentMicros - receivedMicros) / 1000;
    if (![receivedMicros, sentMicros].every((value) => Number.isSafeInteger(value) && value > 0)
        || !Number.isFinite(now) || elapsed < 0 || elapsed > MAX_RTT_MS
        || processing < 0 || processing >= elapsed + RESOLUTION_MS) {
      this.reset();
      return false;
    }
    // WebKit can report identical millisecond ticks around a complete exchange.
    // The resolution allowance below covers a sub-tick processing excess.
    const rtt = Math.max(0, elapsed - processing);
    // Four timestamps remove sender processing time. Asymmetry contributes up
    // to half the remaining RTT; this is an estimate, not clock discipline.
    const offset = ((receivedMicros / 1000 - sent) + (sentMicros / 1000 - now)) / 2;
    const uncertainty = rtt / 2 + RESOLUTION_MS;
    const compatible = this.sample && Math.abs(offset - this.sample.offset) <= uncertainty + this.sample.uncertainty;
    this.consistent = compatible ? Math.min(3, this.consistent + 1) : 1;
    this.sample = { offset, uncertainty, rtt, observed: now };
    this.displaySample = null;
    if (frame && this.consistent >= 3) {
      const capture = Number(view.getBigUint64(28));
      const mapped = capture / 1000 - offset;
      if (Number.isSafeInteger(capture) && capture > 0 && capture <= receivedMicros
          && receivedMicros - capture <= MAX_CAPTURE_AGE_MICROS
          && mapped <= frame.receiveTime && mapped <= frame.expectedDisplayTime) {
        this.displaySample = { delay: frame.expectedDisplayTime - mapped, observed: frame.observed };
      }
    }
    return true;
  }

  estimate(now) {
    this.expire(now);
    if (!Number.isFinite(now) || this.consistent < 3 || !this.sample) return null;
    // Allow 1 ms/s of unmeasured relative drift over the short validity window.
    // A detected discontinuity requires three fresh compatible exchanges.
    const display = this.displaySample;
    const captureToDisplay = display && now >= display.observed && now - display.observed < 2 * INTERVAL_MS
      ? display.delay : null;
    return { ...this.sample, captureToDisplay, uncertainty: this.sample.uncertainty + (now - this.sample.observed) / 1000 };
  }

  toReceiverTime(senderUnixMs, now) {
    const estimate = this.estimate(now);
    if (!estimate || !Number.isFinite(senderUnixMs)) return null;
    return { time: senderUnixMs - estimate.offset, uncertainty: estimate.uncertainty };
  }
}
