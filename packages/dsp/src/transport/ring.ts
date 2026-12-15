/**
 * Single-producer single-consumer ring of fixed-size IQ slots over a SharedArrayBuffer.
 *
 * Counters are free-running uint32 (slot index = seq & (slots - 1), so the slot count is a power of two and the counters may
 * wrap 2^32 without breaking anything; `startSeq` lets tests begin just below the wrap). Overflow policy is drop-newest:
 * when the ring is full the producer does not write, and adds the frame and its samples to the loss counters in the shared
 * header. The producer is the only writer of those counters and increments them once per dropped frame, so a consumer that
 * reads them sees every input loss exactly once. Display drops are a different thing (output side) and never touch them.
 */
export const HEADER_BYTES = 128;
const W = 0; // slots written
const R = 1; // slots read
const ABORT = 2;
const CLOSED = 3;
const SLOTS = 4;
const SLOT_BYTES = 5;
const LOST_FRAMES = 6;
const ACCEPTED = 7;
const L64_LOST_SAMPLES = 0; // BigInt64 view starts at byte 64
const L64_ACCEPTED_SAMPLES = 1;
const SLOT_META = 16;

export interface RingOptions {
  slots: number;
  slotBytes: number;
  /** Test hook: initial value of both free-running counters. */
  startSeq?: number;
}
export type WaitResult = 'data' | 'timeout' | 'abort' | 'closed';
export interface RingStats {
  accepted: number;
  acceptedSamples: bigint;
  lostFrames: number;
  lostSamples: bigint;
  queued: number;
}

const isPow2 = (n: number) => Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0;

export function createRingBuffer(o: RingOptions): SharedArrayBuffer {
  if (!isPow2(o.slots) || o.slots > 1 << 16) throw new RangeError('ring slots must be a power of two in 2..65536');
  if (!Number.isInteger(o.slotBytes) || o.slotBytes < 16 || o.slotBytes > 64 << 20) throw new RangeError('slotBytes must be 16..64 MiB');
  const stride = SLOT_META + ((o.slotBytes + 15) & ~15);
  const total = HEADER_BYTES + o.slots * stride;
  if (total > 512 << 20) throw new RangeError('ring larger than 512 MiB');
  const sab = new SharedArrayBuffer(total);
  const h = new Int32Array(sab, 0, 16);
  h[SLOTS] = o.slots;
  h[SLOT_BYTES] = o.slotBytes;
  const s = (o.startSeq ?? 0) | 0;
  h[W] = s;
  h[R] = s;
  return sab;
}

class RingBase {
  protected readonly h: Int32Array;
  protected readonly h64: BigInt64Array;
  protected readonly u8: Uint8Array;
  readonly slots: number;
  readonly slotBytes: number;
  protected readonly stride: number;
  constructor(readonly sab: SharedArrayBuffer) {
    if (sab.byteLength < HEADER_BYTES + 32) throw new RangeError('not a ring buffer');
    this.h = new Int32Array(sab, 0, 16);
    this.h64 = new BigInt64Array(sab, 64, 8);
    this.u8 = new Uint8Array(sab);
    this.slots = this.h[SLOTS]!;
    this.slotBytes = this.h[SLOT_BYTES]!;
    if (!isPow2(this.slots)) throw new RangeError('ring header corrupt (slots)');
    this.stride = SLOT_META + ((this.slotBytes + 15) & ~15);
    if (HEADER_BYTES + this.slots * this.stride !== sab.byteLength) throw new RangeError('ring header does not match buffer size');
  }
  protected slotOffset(seq: number): number {
    return HEADER_BYTES + (seq & (this.slots - 1)) * this.stride;
  }
  queued(): number {
    return (Atomics.load(this.h, W) - Atomics.load(this.h, R)) >>> 0;
  }
  stats(): RingStats {
    return {
      accepted: Atomics.load(this.h, ACCEPTED) >>> 0,
      acceptedSamples: Atomics.load(this.h64, L64_ACCEPTED_SAMPLES),
      lostFrames: Atomics.load(this.h, LOST_FRAMES) >>> 0,
      lostSamples: Atomics.load(this.h64, L64_LOST_SAMPLES),
      queued: this.queued(),
    };
  }
  /** Raises the abort flag and wakes any waiter. Callable from either side. */
  abort(): void {
    Atomics.store(this.h, ABORT, 1);
    Atomics.notify(this.h, W);
  }
  get aborted(): boolean {
    return Atomics.load(this.h, ABORT) === 1;
  }
  /** Producer finished: the consumer drains what is queued, then sees 'closed'. */
  close(): void {
    Atomics.store(this.h, CLOSED, 1);
    Atomics.notify(this.h, W);
  }
}

export class RingProducer extends RingBase {
  /** True when a `write` would be accepted right now (space, and not aborted or closed). Never counts anything. */
  hasSpace(): boolean {
    const w = Atomics.load(this.h, W);
    const r = Atomics.load(this.h, R);
    return !this.aborted && Atomics.load(this.h, CLOSED) !== 1 && (w - r) >>> 0 < this.slots;
  }
  get closedOrAborted(): boolean {
    return this.aborted || Atomics.load(this.h, CLOSED) === 1;
  }
  /**
   * Copies `bytes` into the next slot. Returns false (and counts the frame and its samples as input loss, once) when the ring
   * is full or aborted/closed. Oversize frames throw: that is a caller bug, not loss.
   */
  write(bytes: Uint8Array, startSample: bigint, sampleCount: number): boolean {
    if (bytes.length > this.slotBytes) throw new RangeError(`frame of ${bytes.length} bytes exceeds slot size ${this.slotBytes}`);
    if (bytes.length === 0) throw new RangeError('empty frame');
    const w = Atomics.load(this.h, W);
    const r = Atomics.load(this.h, R);
    if (this.aborted || Atomics.load(this.h, CLOSED) === 1 || (w - r) >>> 0 >= this.slots) {
      Atomics.add(this.h, LOST_FRAMES, 1);
      Atomics.add(this.h64, L64_LOST_SAMPLES, BigInt(sampleCount));
      return false;
    }
    const o = this.slotOffset(w);
    const m = new Int32Array(this.sab, o, 4);
    m[0] = bytes.length;
    m[1] = Number(startSample & 0xffff_ffffn) | 0;
    m[2] = Number((startSample >> 32n) & 0xffff_ffffn) | 0;
    m[3] = sampleCount;
    this.u8.set(bytes, o + SLOT_META);
    Atomics.add(this.h, ACCEPTED, 1);
    Atomics.add(this.h64, L64_ACCEPTED_SAMPLES, BigInt(sampleCount));
    Atomics.store(this.h, W, (w + 1) | 0);
    Atomics.notify(this.h, W);
    return true;
  }
}

export interface RingFrame {
  bytes: Uint8Array;
  startSample: bigint;
  sampleCount: number;
}

export class RingConsumer extends RingBase {
  /** Copies out the oldest frame, or null when empty. The copy is the caller's; the slot is free again on return. */
  read(): RingFrame | null {
    const r = Atomics.load(this.h, R);
    if (r === Atomics.load(this.h, W)) return null;
    const o = this.slotOffset(r);
    const m = new Int32Array(this.sab, o, 4);
    const len = m[0]!;
    const bytes = this.u8.slice(o + SLOT_META, o + SLOT_META + len);
    const startSample = (BigInt(m[2]! >>> 0) << 32n) | BigInt(m[1]! >>> 0);
    const sampleCount = m[3]!;
    Atomics.store(this.h, R, (r + 1) | 0);
    return { bytes, startSample, sampleCount };
  }
  private state(seen: number): WaitResult | null {
    if (this.aborted) return 'abort';
    if (Atomics.load(this.h, W) !== seen) return 'data';
    if (Atomics.load(this.h, CLOSED) === 1) return 'closed';
    return null;
  }
  /** Blocking wait (dedicated Worker or Node worker thread only). Wakes on data, abort, close or timeout. */
  waitSync(timeoutMs: number): WaitResult {
    const r = Atomics.load(this.h, R);
    const now = this.state(r);
    if (now) return now;
    Atomics.wait(this.h, W, r, timeoutMs);
    return this.state(r) ?? 'timeout';
  }
  /** Non-blocking-the-thread wait: leaves the event loop free so messages keep flowing. */
  async waitAsync(timeoutMs: number): Promise<WaitResult> {
    const r = Atomics.load(this.h, R);
    const now = this.state(r);
    if (now) return now;
    const res = Atomics.waitAsync(this.h, W, r, timeoutMs);
    if (res.async) await res.value;
    return this.state(r) ?? 'timeout';
  }
}
