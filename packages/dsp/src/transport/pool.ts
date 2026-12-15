/**
 * Fallback transport when the page is not cross-origin isolated (no SharedArrayBuffer): a fixed pool of ArrayBuffers that are
 * transferred to the Worker with the frame and transferred back when it is done, so steady state allocates nothing. When
 * every buffer is out the frame is lost; the loss is counted here once, at the moment it happens.
 */
export class TransferPool {
  private free: ArrayBuffer[] = [];
  private outstanding = new Map<number, { samples: number }>();
  private nextId = 1;
  /** Pausable producers parked until a buffer comes back (FIFO). Parking is not loss and is never counted. */
  private waiters: Array<{ samples: number; resolve: (s: { id: number; buf: ArrayBuffer } | null) => void; off: () => void }> = [];
  lostFrames = 0;
  lostSamples = 0n;
  /** Frames whose buffer was never returned (worker restarted or died); counted when `reset` runs, not before. */
  strandedFrames = 0;
  strandedSamples = 0n;

  constructor(
    readonly count: number,
    readonly bufferBytes: number,
  ) {
    if (!Number.isInteger(count) || count < 1 || count > 4096) throw new RangeError('pool size must be 1..4096');
    if (!Number.isInteger(bufferBytes) || bufferBytes < 16 || bufferBytes > 64 << 20)
      throw new RangeError('bufferBytes must be 16..64 MiB');
    for (let i = 0; i < count; i++) this.free.push(new ArrayBuffer(bufferBytes));
  }
  get available(): number {
    return this.free.length;
  }
  get inFlight(): number {
    return this.outstanding.size;
  }
  /** Takes a buffer for a frame of `samples` samples, or null (counted as input loss) when the pool is empty. */
  acquire(samples: number): { id: number; buf: ArrayBuffer } | null {
    const buf = this.free.pop();
    if (!buf) {
      this.lostFrames++;
      this.lostSamples += BigInt(samples);
      return null;
    }
    const id = this.nextId++;
    this.outstanding.set(id, { samples });
    return { id, buf };
  }
  /**
   * Backpressure path for a source that can pause (a file): takes a buffer, or waits for one to come back. Never counts loss.
   * Resolves null, with nothing taken, when `signal` aborts or the pool is reset (worker gone) while it waits.
   */
  acquireWait(samples: number, signal?: AbortSignal): Promise<{ id: number; buf: ArrayBuffer } | null> {
    if (signal?.aborted) return Promise.resolve(null);
    if (this.free.length > 0 && this.waiters.length === 0) return Promise.resolve(this.take(samples));
    return new Promise((resolve) => {
      const onAbort = () => {
        this.waiters = this.waiters.filter((x) => x !== w);
        off();
        resolve(null);
      };
      const off = () => signal?.removeEventListener('abort', onAbort);
      const w = { samples, resolve, off };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(w);
    });
  }
  /** Releases every parked producer with null (stop, abort or worker gone). Nothing is counted. */
  cancelWaiters(): void {
    for (const w of this.waiters.splice(0)) {
      w.off();
      w.resolve(null);
    }
  }
  private take(samples: number): { id: number; buf: ArrayBuffer } {
    const buf = this.free.pop()!;
    const id = this.nextId++;
    this.outstanding.set(id, { samples });
    return { id, buf };
  }
  /** A buffer came back from the Worker. Unknown or duplicate ids are ignored (they must not inflate the pool). */
  release(id: number, buf: ArrayBuffer): boolean {
    if (!this.outstanding.delete(id) || buf.byteLength !== this.bufferBytes || this.free.length >= this.count) return false;
    this.free.push(buf);
    const w = this.waiters.shift();
    if (w) {
      w.off();
      w.resolve(this.take(w.samples));
    }
    return true;
  }
  /** Worker gone: buffers still out are lost along with their frames. Counts them once and refills the pool. */
  reset(): { frames: number; samples: bigint } {
    let samples = 0n;
    for (const v of this.outstanding.values()) samples += BigInt(v.samples);
    const frames = this.outstanding.size;
    this.strandedFrames += frames;
    this.strandedSamples += samples;
    this.outstanding.clear();
    this.cancelWaiters();
    this.free = [];
    for (let i = 0; i < this.count; i++) this.free.push(new ArrayBuffer(this.bufferBytes));
    return { frames, samples };
  }
}
