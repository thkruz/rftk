import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { DisplaySink, type MeasuredFrame, MeasurementWindow } from '../src/transport/measurement.js';
import { TransferPool } from '../src/transport/pool.js';
import { createRingBuffer, RingConsumer, RingProducer } from '../src/transport/ring.js';

const frame = (n: number, v: number) => new Uint8Array(n).fill(v);

describe('IQ ring', () => {
  it('delivers frames in order with their start samples and sample counts', () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 64 });
    const p = new RingProducer(sab);
    const c = new RingConsumer(sab);
    expect(p.write(frame(16, 1), 0n, 8)).toBe(true);
    expect(p.write(frame(32, 2), 8n, 16)).toBe(true);
    const a = c.read()!;
    const b = c.read()!;
    expect([a.bytes.length, a.startSample, a.sampleCount, a.bytes[0]]).toEqual([16, 0n, 8, 1]);
    expect([b.bytes.length, b.startSample, b.sampleCount, b.bytes[0]]).toEqual([32, 8n, 16, 2]);
    expect(c.read()).toBeNull();
  });

  it('overflow drops the newest frames and counts each exactly once, with samples', () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 64 });
    const p = new RingProducer(sab);
    const c = new RingConsumer(sab);
    const ok = [0, 1, 2, 3, 4, 5, 6].map((i) => p.write(frame(16, i), BigInt(i * 8), 8));
    expect(ok).toEqual([true, true, true, true, false, false, false]);
    expect(c.stats()).toMatchObject({ accepted: 4, lostFrames: 3, lostSamples: 24n, queued: 4 });
    // reading everything back does not change the loss counters (a consumer cannot double count)
    while (c.read());
    expect(c.stats()).toMatchObject({ accepted: 4, lostFrames: 3, lostSamples: 24n, queued: 0 });
    expect(p.write(frame(16, 9), 56n, 8)).toBe(true);
    expect(c.stats().accepted).toBe(5);
  });

  it('wraps slots many times, and the free-running counters across 2^32', () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 32, startSeq: -6 }); // 0xFFFFFFFA
    const p = new RingProducer(sab);
    const c = new RingConsumer(sab);
    for (let i = 0; i < 40; i++) {
      expect(p.write(frame(8, i & 0xff), BigInt(i), 4)).toBe(true);
      const f = c.read()!;
      expect(f.bytes[0]).toBe(i & 0xff);
      expect(f.startSample).toBe(BigInt(i));
    }
    // fill across the counter wrap while the consumer lags
    for (let i = 0; i < 4; i++) p.write(frame(8, 100 + i), BigInt(i), 4);
    expect(p.write(frame(8, 0), 0n, 4)).toBe(false);
    expect(c.stats().lostFrames).toBe(1);
    for (let i = 0; i < 4; i++) expect(c.read()!.bytes[0]).toBe(100 + i);
  });

  it('carries start samples beyond 2^53 and rejects oversize or empty frames', () => {
    const sab = createRingBuffer({ slots: 2, slotBytes: 16 });
    const p = new RingProducer(sab);
    const c = new RingConsumer(sab);
    const big = 0xfedc_ba98_7654_3210n;
    p.write(frame(8, 1), big, 4);
    expect(c.read()!.startSample).toBe(big);
    expect(() => p.write(frame(17, 1), 0n, 1)).toThrow(RangeError);
    expect(() => p.write(new Uint8Array(0), 0n, 1)).toThrow(RangeError);
    expect(() => createRingBuffer({ slots: 3, slotBytes: 16 })).toThrow(RangeError);
  });

  it('abort and close stop writes; later writes count as loss once', () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 16 });
    const p = new RingProducer(sab);
    p.abort();
    expect(p.write(frame(8, 1), 0n, 4)).toBe(false);
    expect(new RingConsumer(sab).stats()).toMatchObject({ lostFrames: 1, lostSamples: 4n });
  });

  it('an async wait is woken by abort and by data, and times out otherwise', async () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 16 });
    const p = new RingProducer(sab);
    const c = new RingConsumer(sab);
    expect(await c.waitAsync(20)).toBe('timeout');
    const t = Date.now();
    const w = c.waitAsync(5000);
    setTimeout(() => p.write(frame(8, 1), 0n, 4), 20);
    expect(await w).toBe('data');
    expect(Date.now() - t).toBeLessThan(2000);
    c.read();
    const w2 = c.waitAsync(5000);
    setTimeout(() => p.abort(), 20);
    expect(await w2).toBe('abort');
  });

  it('a blocking wait in a worker thread wakes promptly when the main thread aborts', async () => {
    const sab = createRingBuffer({ slots: 4, slotBytes: 16 });
    const src = `
      const { workerData, parentPort } = require('node:worker_threads');
      const h = new Int32Array(workerData.sab, 0, 16);
      parentPort.postMessage('waiting');
      const t = Date.now();
      // same protocol as RingConsumer.waitSync: wait on the write counter, then look at the abort flag
      Atomics.wait(h, 0, Atomics.load(h, 1), 10000);
      parentPort.postMessage({ aborted: Atomics.load(h, 2) === 1, ms: Date.now() - t });`;
    const w = new Worker(src, { eval: true, workerData: { sab } });
    await new Promise((r) => w.once('message', r));
    await new Promise((r) => setTimeout(r, 50));
    new RingProducer(sab).abort();
    const m = (await new Promise((r) => w.once('message', r))) as { aborted: boolean; ms: number };
    await w.terminate();
    expect(m.aborted).toBe(true);
    expect(m.ms).toBeLessThan(2000);
    // and the real consumer's own waitSync sees the flag without blocking
    expect(new RingConsumer(sab).waitSync(5000)).toBe('abort');
  });
});

describe('transfer pool', () => {
  it('counts exhaustion as input loss once, recycles buffers and ignores duplicate or foreign returns', () => {
    const pool = new TransferPool(2, 64);
    const a = pool.acquire(8)!;
    const b = pool.acquire(8)!;
    expect(pool.acquire(8)).toBeNull();
    expect(pool.acquire(4)).toBeNull();
    expect([pool.lostFrames, pool.lostSamples]).toEqual([2, 12n]);
    expect(pool.release(a.id, a.buf)).toBe(true);
    expect(pool.release(a.id, a.buf)).toBe(false); // duplicate
    expect(pool.release(999, new ArrayBuffer(64))).toBe(false); // foreign
    expect(pool.available).toBe(1);
    expect(pool.acquire(8)).not.toBeNull();
    expect(pool.lostFrames).toBe(2);
    // restart: buffers still out are stranded and counted once
    const st = pool.reset();
    expect(st).toEqual({ frames: 2, samples: 16n });
    expect(pool.available).toBe(2);
    void b;
  });
});

describe('measurement windows and the display sink', () => {
  const mf = (outSeq: number, segment = 0n, generation = 0): MeasuredFrame => ({
    generation,
    outSeq,
    segment,
    first: 0n,
    last: 0n,
    framesAveraged: 1,
    dbfs: new Float32Array(1),
  });
  it('is valid with contiguous frames, invalid on an output gap, loss, restart or discontinuity', () => {
    let lost = 0;
    const ok = new MeasurementWindow(0, () => lost, 0);
    [0, 1, 2].forEach((i) => {
      ok.observe(mf(i));
    });
    expect(ok.finish()).toMatchObject({ valid: true, reasons: [] });

    const gap = new MeasurementWindow(0, () => lost, 0);
    [0, 1, 4].forEach((i) => {
      gap.observe(mf(i));
    });
    expect(gap.finish()).toMatchObject({ valid: false, reasons: ['output-gap'], missingOutputs: 2 });

    const loss = new MeasurementWindow(0, () => lost, 0);
    loss.observe(mf(0));
    lost = 1;
    expect(loss.finish()).toMatchObject({ valid: false, reasons: ['input-loss'], inputLostFrames: 1 });

    const rs = new MeasurementWindow(1, () => lost, 0);
    rs.observe(mf(0, 0n, 1));
    expect(rs.finish().reasons).toContain('worker-restart');

    const dc = new MeasurementWindow(1, () => lost, 0);
    dc.observe(mf(0, 0n));
    dc.observe(mf(1, 1n));
    expect(dc.finish().reasons).toEqual(['discontinuity']);
  });
  it('counts a display drop only when an unread frame is replaced, and it does not invalidate a window', () => {
    const sink = new DisplaySink<number>();
    sink.offer(1);
    sink.offer(2);
    sink.offer(3);
    expect(sink.take()).toBe(3);
    expect(sink.take()).toBeNull();
    sink.offer(4);
    expect([sink.displayDropped, sink.delivered]).toEqual([2, 1]);
    const w = new MeasurementWindow(0, () => 0, 0);
    [0, 1, 2].forEach((i) => {
      w.observe(mf(i));
    });
    expect(w.finish().valid).toBe(true);
  });
});
