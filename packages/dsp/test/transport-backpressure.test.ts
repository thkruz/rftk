import { describe, expect, it } from 'vitest';
import { DspWorkerClient } from '../src/transport/client.js';
import type { FromWorker, PipelineInit, ToWorker, WorkerLike } from '../src/transport/protocol.js';

/**
 * A scripted Worker that holds every frame until the test releases it, so the consumer is slow by construction (no clocks, no
 * load dependence). It acknowledges `init`, returns buffers on release, and answers `stop` / `abort`.
 */
class GatedWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  held: Array<{ id: number; buf: ArrayBuffer }> = [];
  received = 0;
  private processed = 0;
  postMessage(msg: ToWorker): void {
    queueMicrotask(() => {
      if (msg.type === 'init')
        this.emit({
          type: 'ready',
          abi: 1,
          variant: 'wasm-scalar',
          simd: false,
          buildInfo: '',
          sha256: '',
          isolated: false,
        } as unknown as FromWorker);
      else if (msg.type === 'iq') {
        this.received++;
        this.held.push({ id: msg.id, buf: msg.buf });
      } else if (msg.type === 'stop' || msg.type === 'abort')
        this.emit({ type: 'stopped', reason: msg.type, processedFrames: this.processed, processedSamples: '0' });
    });
  }
  /** Finishes the oldest held frame: the buffer goes back to the client. */
  release(n = 1): void {
    for (let i = 0; i < n; i++) {
      const f = this.held.shift();
      if (!f) return;
      this.processed++;
      this.emit({ type: 'recycle', id: f.id, buf: f.buf });
    }
  }
  terminate(): void {}
  private emit(m: FromWorker): void {
    this.onmessage?.({ data: m });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const pipeline = {
  format: 'cs8',
  sampleRateHz: 48000,
  mixHz: 0,
  taps: [1],
  decimation: 1,
  fftSize: 256,
  window: 'hann',
  averages: 2,
  maxFrameBytes: 2048,
} as const;
const frame = () => new Uint8Array(2048);

async function make(slots: number) {
  const w = new GatedWorker();
  const c = new DspWorkerClient({
    mode: 'transfer',
    variant: 'wasm-scalar',
    wasmBytes: new Uint8Array(4),
    pipeline: pipeline as unknown as PipelineInit,
    createWorker: () => w,
    slots,
  });
  await c.start();
  return { c, w };
}

describe('transfer transport: slow consumer', () => {
  it('a pausable source waits for a free buffer and loses nothing', async () => {
    const { c, w } = await make(2);
    let done = 0;
    const producer = (async () => {
      for (let i = 0; i < 10; i++) {
        expect(await c.pushWait(frame(), BigInt(i * 1024))).toBe(true);
        done++;
      }
    })();
    await tick();
    await tick();
    // Consumer is gated: exactly the 2 pool buffers are out and the producer is parked on the third frame.
    expect(w.received).toBe(2);
    expect(done).toBe(2);
    for (let k = 0; k < 8; k++) {
      w.release();
      await tick();
      await tick();
    }
    w.release(2);
    await producer;
    const s = c.stats();
    expect(s).toMatchObject({ pushed: 10, accepted: 10, inputLostFrames: 0 });
    expect(s.inputLostSamples).toBe(0n);
    expect(w.received).toBe(10);
  });

  it('a live source is refused and counted exactly once per refused frame while the consumer is gated', async () => {
    const { c, w } = await make(2);
    const results = [0, 1, 2, 3, 4].map((i) => c.push(frame(), BigInt(i * 1024)));
    expect(results).toEqual([true, true, false, false, false]);
    const s = c.stats();
    expect(s).toMatchObject({ pushed: 5, accepted: 2, inputLostFrames: 3 });
    expect(s.inputLostSamples).toBe((3n * 2048n) / 2n);
    await tick();
    w.release(2);
    await tick();
    expect(c.push(frame(), 9n)).toBe(true);
    expect(c.stats()).toMatchObject({ pushed: 6, accepted: 3, inputLostFrames: 3 });
  });

  it('a parked pushWait is released by its AbortSignal without counting loss or accepting the frame', async () => {
    const { c } = await make(1);
    expect(await c.pushWait(frame(), 0n)).toBe(true);
    const ac = new AbortController();
    const p = c.pushWait(frame(), 1024n, ac.signal);
    await tick();
    ac.abort();
    expect(await p).toBe(false);
    expect(c.stats()).toMatchObject({ pushed: 1, accepted: 1, inputLostFrames: 0 });
  });

  it('a parked pushWait is released by abort() and stop() without counting loss', async () => {
    for (const how of ['abort', 'stop'] as const) {
      const { c } = await make(1);
      expect(await c.pushWait(frame(), 0n)).toBe(true);
      const p = c.pushWait(frame(), 1024n);
      await tick();
      await c[how]();
      expect(await p).toBe(false);
      const s = c.stats();
      expect(s.pushed).toBe(1);
      expect(s.accepted + s.inputLostFrames).toBe(1);
    }
  });
});
