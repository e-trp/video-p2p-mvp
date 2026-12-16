// Application clock calibration, independent of browser captureTime interpolation.
// VPC1: 8-byte request (magic + u32 sequence); 24-byte reply adds two u64 Unix
// microsecond timestamps. All integers use network byte order. No media payloads.
const MAGIC = 0x56504331;
const INTERVAL_MS = 1000;
const MAX_RTT_MS = 1000;
const MAX_AGE_MS = 5000;
const RESOLUTION_MS = 1;

export class SenderClock {
  constructor() {
    this.sequence = 0;
    this.lastRequest = null;
    this.reset();
  }

  reset() {
    // Keep sequence and rate limit across send failures and reconnects.
    this.pending = null;
    this.sample = null;
    this.consistent = 0;
  }

  expire(now) {
    if (this.sample && (now < this.sample.observed || now - this.sample.observed >= MAX_AGE_MS)) {
      this.sample = null;
      this.consistent = 0;
    }
  }

  request(now) {
    if (!Number.isFinite(now) || now < 0) return null;
    this.expire(now);
    if (this.lastRequest !== null && now - this.lastRequest < INTERVAL_MS) return null;
    this.sequence = (this.sequence + 1) >>> 0;
    const request = new ArrayBuffer(8);
    const view = new DataView(request);
    view.setUint32(0, MAGIC);
    view.setUint32(4, this.sequence);
    this.pending = { sequence: this.sequence, sent: now };
    this.lastRequest = now;
    return request;
  }

  accept(data, now) {
    this.expire(now);
    if (!(data instanceof ArrayBuffer) || data.byteLength !== 24 || !this.pending) return false;
    const view = new DataView(data);
    if (view.getUint32(0) !== MAGIC || view.getUint32(4) !== this.pending.sequence) return false;
    const sent = this.pending.sent;
    this.pending = null;
    const receivedMicros = Number(view.getBigUint64(8));
    const sentMicros = Number(view.getBigUint64(16));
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
    return true;
  }

  estimate(now) {
    this.expire(now);
    if (!Number.isFinite(now) || this.consistent < 3 || !this.sample) return null;
    // Allow 1 ms/s of unmeasured relative drift over the short validity window.
    // A detected discontinuity requires three fresh compatible exchanges.
    return { ...this.sample, uncertainty: this.sample.uncertainty + (now - this.sample.observed) / 1000 };
  }

  toReceiverTime(senderUnixMs, now) {
    const estimate = this.estimate(now);
    if (!estimate || !Number.isFinite(senderUnixMs)) return null;
    return { time: senderUnixMs - estimate.offset, uncertainty: estimate.uncertainty };
  }
}
