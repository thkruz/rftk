import { DspError } from '@rftk/dsp-types';
import { DisplaySink, type MeasuredFrame, MeasurementWindow } from './measurement.js';
import { TransferPool } from './pool.js';
import type { FromWorker, PipelineInit, SpectrumMsg, TransportMode, WasmVariantId, WorkerInit, WorkerLike } from './protocol.js';
import { createRingBuffer, RingProducer } from './ring.js';

const BYTES_PER_SAMPLE = { cf32: 8, cs16: 4, cs8: 2, cu8: 2 } as const;

export interface ClientOptions {
  mode: TransportMode;
  variant: WasmVariantId;
  wasmBytes: Uint8Array;
  expectedSha256?: string;
  pipeline: PipelineInit;
  createWorker: () => WorkerLike;
  /** Ring slots (power of two) or pool buffers. */
  slots?: number;
  debug?: WorkerInit['debug'];
  /** Test hook: starts the ring's free-running counters near the uint32 wrap. */
  ringStartSeq?: number;
  startTimeoutMs?: number;
}

export interface TransportStats {
  mode: TransportMode;
  generation: number;
  /** Frames handed to `push`. accepted + inputLostFrames === pushed, always. */
  pushed: number;
  accepted: number;
  inputLostFrames: number;
  inputLostSamples: bigint;
  /** Input frames lost with a worker that went away (queued in the ring or in flight); already included in inputLost*. */
  strandedFrames: number;
  processedFrames: number;
  /** Spectrum frames received / skipped by output sequence gaps / replaced before the display read them. */
  outputsReceived: number;
  outputGaps: number;
  displayDropped: number;
  generations: number;
}

/**
 * Main-thread side. Owns the ring or pool, the Worker, the display sink and the measurement windows.
 * Loss accounting: every `push` ends as exactly one of accepted or lost; the lost counters live in one place per generation
 * (shared header for the ring, the pool for transfer mode) and are folded into the totals when a generation ends.
 */
export class DspWorkerClient {
  private worker: WorkerLike | null = null;
  private ring: RingProducer | null = null;
  private pool: TransferPool | null = null;
  readonly display = new DisplaySink<MeasuredFrame>();
  private windows = new Set<MeasurementWindow>();
  private generation = 0;
  private generationsStarted = 0;
  private lastOutSeq = -1;
  private pushed = 0;
  private closedLostFrames = 0;
  private closedLostSamples = 0n;
  private closedAccepted = 0;
  private stranded = 0;
  private outputsReceived = 0;
  private outputGaps = 0;
  private processedFrames = 0;
  private stoppedMsg: Extract<FromWorker, { type: 'stopped' }> | null = null;
  private stopWaiters: Array<() => void> = [];
  private readyInfo: Extract<FromWorker, { type: 'ready' }> | null = null;
  private readonly bps: number;
  workerError: string | null = null;

  constructor(private readonly o: ClientOptions) {
    if (o.mode === 'sab' && typeof SharedArrayBuffer === 'undefined')
      throw new DspError(
        'BackendUnavailable',
        'SharedArrayBuffer is not available (page is not cross-origin isolated); use mode "transfer"',
      );
    this.bps = BYTES_PER_SAMPLE[o.pipeline.format];
  }

  get info(): Extract<FromWorker, { type: 'ready' }> | null {
    return this.readyInfo;
  }

  async start(): Promise<Extract<FromWorker, { type: 'ready' }>> {
    this.generationsStarted++;
    this.pushedAtGenStart = this.pushed;
    this.stoppedMsg = null;
    this.workerError = null;
    this.lastOutSeq = -1;
    const slots = this.o.slots ?? 8;
    const frameBytes = this.o.pipeline.maxFrameBytes;
    let ring: SharedArrayBuffer | undefined;
    if (this.o.mode === 'sab') {
      ring = createRingBuffer({
        slots,
        slotBytes: frameBytes,
        ...(this.o.ringStartSeq !== undefined ? { startSeq: this.o.ringStartSeq } : {}),
      });
      this.ring = new RingProducer(ring);
    } else this.pool = new TransferPool(slots, frameBytes);
    const w = this.o.createWorker();
    this.worker = w;
    const ready = new Promise<Extract<FromWorker, { type: 'ready' }>>((res, rej) => {
      const t = setTimeout(() => rej(new DspError('BackendUnavailable', 'worker did not become ready')), this.o.startTimeoutMs ?? 20000);
      w.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'ready') {
          clearTimeout(t);
          res(m);
        } else if (m.type === 'init-error') {
          clearTimeout(t);
          rej(new DspError((m.code as 'InternalError') ?? 'InternalError', m.message));
        } else this.onMessage(m);
      };
      w.onerror = (e) => {
        clearTimeout(t);
        this.workerError = String((e as { message?: string }).message ?? e);
        rej(new DspError('BackendUnavailable', `worker failed: ${this.workerError}`));
      };
    });
    const bytes = this.o.wasmBytes.slice().buffer as ArrayBuffer;
    const init: WorkerInit = {
      mode: this.o.mode,
      variant: this.o.variant,
      wasmBytes: bytes,
      pipeline: this.o.pipeline,
      ...(this.o.expectedSha256 ? { expectedSha256: this.o.expectedSha256 } : {}),
      ...(ring ? { ring } : {}),
      ...(this.o.debug ? { debug: this.o.debug } : {}),
    };
    w.postMessage({ type: 'init', init }, [bytes]);
    this.readyInfo = await ready;
    // After ready, route every message, including later errors.
    return this.readyInfo;
  }

  private onMessage(m: FromWorker): void {
    switch (m.type) {
      case 'spectrum':
        this.onSpectrum(m);
        break;
      case 'recycle':
        this.pool?.release(m.id, m.buf);
        break;
      case 'stopped':
        this.stoppedMsg = m;
        this.processedFrames += m.processedFrames;
        if (m.reason === 'error') {
          this.workerError = m.message ?? 'worker error';
          for (const w of this.windows) w.mark('worker-error');
        }
        for (const f of this.stopWaiters.splice(0)) f();
        break;
      case 'error':
        this.workerError = m.message;
        break;
      default:
        break;
    }
  }

  private onSpectrum(m: SpectrumMsg): void {
    // A frame from a generation that has been replaced can still be in flight; only the current worker's messages reach here
    // because restart() clears the old worker's handlers before terminating it.
    if (m.outSeq !== this.lastOutSeq + 1) {
      const missing = (m.outSeq - this.lastOutSeq - 1) >>> 0;
      this.outputGaps += missing;
    }
    this.lastOutSeq = m.outSeq;
    this.outputsReceived++;
    const f: MeasuredFrame = {
      generation: this.generation,
      outSeq: m.outSeq,
      segment: BigInt(m.segment),
      first: BigInt(m.first),
      last: BigInt(m.last),
      framesAveraged: m.framesAveraged,
      dbfs: new Float32Array(m.dbfs),
    };
    for (const w of this.windows) w.observe(f);
    this.display.offer(f);
  }

  /** Hands one wire frame to the DSP. Returns whether it was accepted; a refusal has already been counted as input loss. */
  push(bytes: Uint8Array, startSample: bigint): boolean {
    if (!this.worker) throw new DspError('Disposed', 'client is not running');
    if (bytes.length === 0 || bytes.length % this.bps !== 0)
      throw new DspError('MalformedFrame', `${bytes.length} bytes is not a whole number of ${this.bps}-byte samples`);
    if (bytes.length > this.o.pipeline.maxFrameBytes)
      throw new DspError('ResourceLimitExceeded', `frame of ${bytes.length} bytes exceeds ${this.o.pipeline.maxFrameBytes}`);
    const samples = bytes.length / this.bps;
    this.pushed++;
    if (this.ring) return this.ring.write(bytes, startSample, samples);
    const slot = this.pool!.acquire(samples);
    if (!slot) return false;
    new Uint8Array(slot.buf).set(bytes);
    this.worker.postMessage({ type: 'iq', id: slot.id, buf: slot.buf, bytes: bytes.length, start: startSample.toString(), samples }, [
      slot.buf,
    ]);
    return true;
  }

  /**
   * Backpressure push for a source that can pause (a file source): waits for a free slot or buffer instead of dropping, so
   * nothing is lost and nothing is counted as loss. Resolves true once the frame is accepted. Resolves false, with the frame
   * not accepted and not counted (the caller still holds it), when `signal` aborts or the client stops, aborts or restarts
   * while it waits. A live source uses `push`, which refuses and counts instead. Single producer: do not overlap calls on a ring.
   */
  async pushWait(bytes: Uint8Array, startSample: bigint, signal?: AbortSignal): Promise<boolean> {
    const w = this.worker;
    if (!w) throw new DspError('Disposed', 'client is not running');
    if (bytes.length === 0 || bytes.length % this.bps !== 0)
      throw new DspError('MalformedFrame', `${bytes.length} bytes is not a whole number of ${this.bps}-byte samples`);
    if (bytes.length > this.o.pipeline.maxFrameBytes)
      throw new DspError('ResourceLimitExceeded', `frame of ${bytes.length} bytes exceeds ${this.o.pipeline.maxFrameBytes}`);
    const samples = bytes.length / this.bps;
    const ring = this.ring;
    if (ring) {
      while (!ring.hasSpace()) {
        if (signal?.aborted || ring.closedOrAborted || this.worker !== w) return false;
        await new Promise((r) => setTimeout(r, 1));
      }
      if (signal?.aborted || this.worker !== w) return false;
      this.pushed++;
      return ring.write(bytes, startSample, samples);
    }
    const slot = await this.pool!.acquireWait(samples, signal);
    if (!slot) return false;
    if (this.worker !== w) return false;
    this.pushed++;
    new Uint8Array(slot.buf).set(bytes);
    w.postMessage({ type: 'iq', id: slot.id, buf: slot.buf, bytes: bytes.length, start: startSample.toString(), samples }, [slot.buf]);
    return true;
  }

  private lostTotal(): number {
    return this.closedLostFrames + (this.ring ? this.ring.stats().lostFrames : this.pool ? this.pool.lostFrames : 0);
  }

  /** Opens a measurement. It turns invalid on any missing output, input loss, restart or discontinuity while open. */
  beginMeasurement(): MeasurementWindow {
    const w = new MeasurementWindow(this.lostTotal(), () => this.lostTotal(), this.generation);
    this.windows.add(w);
    return w;
  }
  endMeasurement(w: MeasurementWindow) {
    this.windows.delete(w);
    return w.finish();
  }

  stats(): TransportStats {
    const r = this.ring?.stats();
    const lostFrames = this.closedLostFrames + (r ? r.lostFrames : this.pool ? this.pool.lostFrames : 0);
    const lostSamples = this.closedLostSamples + (r ? r.lostSamples : this.pool ? this.pool.lostSamples : 0n);
    const accepted = this.closedAccepted + (r ? r.accepted : this.pool ? this.pushed - this.pushedAtGenStart - this.pool.lostFrames : 0);
    return {
      mode: this.o.mode,
      generation: this.generation,
      pushed: this.pushed,
      accepted,
      inputLostFrames: lostFrames,
      inputLostSamples: lostSamples,
      strandedFrames: this.stranded,
      processedFrames: this.processedFrames,
      outputsReceived: this.outputsReceived,
      outputGaps: this.outputGaps,
      displayDropped: this.display.displayDropped,
      generations: this.generationsStarted,
    };
  }
  private pushedAtGenStart = 0;

  /** Waits (bounded) for the Worker to report 'stopped'. */
  private waitStopped(ms: number): Promise<boolean> {
    if (this.stoppedMsg) return Promise.resolve(true);
    return new Promise((res) => {
      const t = setTimeout(() => res(false), ms);
      this.stopWaiters.push(() => {
        clearTimeout(t);
        res(true);
      });
    });
  }

  /** Folds the current generation's counters into the totals and counts frames that never reached the DSP as input loss. */
  private closeGeneration(): void {
    const ring = this.ring;
    const pool = this.pool;
    if (ring) {
      const s = ring.stats();
      // Frames still queued were accepted but will never be processed: one loss each, counted here and nowhere else.
      const strandedFrames = s.queued;
      this.closedLostFrames += s.lostFrames + strandedFrames;
      this.closedLostSamples += s.lostSamples + (strandedFrames ? sumQueuedSamples(ring.sab) : 0n);
      this.closedAccepted += s.accepted - strandedFrames;
      this.stranded += strandedFrames;
    } else if (pool) {
      const acceptedHere = this.pushed - this.pushedAtGenStart - pool.lostFrames;
      const st = pool.reset();
      this.closedLostFrames += pool.lostFrames + st.frames;
      this.closedLostSamples += pool.lostSamples + st.samples;
      this.closedAccepted += acceptedHere - st.frames;
      this.stranded += st.frames;
    }
    this.ring = null;
    this.pool = null;
  }
  /** Orderly stop: ask the Worker to finish, wait, then close the generation. */
  async stop(timeoutMs = 5000): Promise<void> {
    const w = this.worker;
    if (!w) return;
    this.ring?.close();
    this.pool?.cancelWaiters();
    if (!this.ring) w.postMessage({ type: 'stop' });
    await this.waitStopped(timeoutMs);
    this.teardown(w);
  }

  /** Abort: raises the shared abort flag (waking a Worker blocked in its wait) and terminates without draining. */
  async abort(timeoutMs = 2000): Promise<'abort' | 'stop' | 'closed' | 'error' | 'timeout'> {
    const w = this.worker;
    if (!w) return 'stop';
    this.ring?.abort();
    this.pool?.cancelWaiters();
    if (!this.ring) w.postMessage({ type: 'abort' });
    const ok = await this.waitStopped(timeoutMs);
    const reason = ok ? this.stoppedMsg!.reason : 'timeout';
    this.teardown(w);
    return reason;
  }

  private teardown(w: WorkerLike): void {
    w.onmessage = null;
    w.onerror = null;
    void w.terminate();
    this.worker = null;
    this.closeGeneration();
    this.generation++;
  }

  /** Kills the Worker without a goodbye (a crash or a user restart) and starts a new one. Open measurements turn invalid. */
  async restart(): Promise<Extract<FromWorker, { type: 'ready' }>> {
    const w = this.worker;
    if (w) {
      for (const win of this.windows) win.mark('worker-restart');
      // Ask the worker to stop and wait briefly so its processed-frame count reaches us; a crashed worker has already reported.
      this.ring?.abort();
      if (!this.ring) w.postMessage({ type: 'abort' });
      await this.waitStopped(2000);
      this.teardown(w);
    }
    return this.start();
  }
}

/** Sums the sample counts stored in the unread slots of a ring. */
function sumQueuedSamples(sab: SharedArrayBuffer): bigint {
  const h = new Int32Array(sab, 0, 16);
  const slots = h[4]!;
  const slotBytes = h[5]!;
  const stride = 16 + ((slotBytes + 15) & ~15);
  let r = Atomics.load(h, 1);
  const w = Atomics.load(h, 0);
  let total = 0n;
  while (r !== w) {
    const m = new Int32Array(sab, 128 + (r & (slots - 1)) * stride, 4);
    total += BigInt(m[3]!);
    r = (r + 1) | 0;
  }
  return total;
}
