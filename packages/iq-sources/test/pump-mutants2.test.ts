// RunSource frame pump, second mutation round: centre bookkeeping, sink handshake, pacing, lifecycle.

import type { IqFrame, StreamEvent } from '@rftk/dsp-types';
import { describe, expect, it, vi } from 'vitest';
import { type IqSink, type PumpConfig, type Run, RunSource, type SourceInfo } from '../src/index.js';
import { collector } from './util.js';

const info = (over: Partial<SourceInfo['capabilities']> = {}, centre: number | null = 100): SourceInfo => ({
  format: 'cf32',
  sampleRateHz: 1000,
  centerFrequencyHz: centre,
  centerFrequencyKnown: centre !== null,
  calibration: { state: 'uncalibrated' },
  capabilities: { live: false, seekable: true, retunable: false, finite: true, exactLossCounts: true, ...over },
  provenance: { kind: 'synthetic' },
});
const run = (firstIndex: bigint, count: number, centre: number | null = 100, before: StreamEvent[] = []): Run => ({
  firstIndex,
  dataPos: Number(firstIndex),
  count,
  centre,
  before,
});
/** I = absolute stream index, Q = -index, so a frame says which samples it carries. */
const make = (
  runs: Run[],
  over: Partial<PumpConfig> = {},
  capsOver: Partial<SourceInfo['capabilities']> = {},
  centre: number | null = 100,
): RunSource =>
  new RunSource({
    info: info(capsOver, centre),
    format: 'cf32',
    frameSamples: 4,
    plan: async () => ({ runs, truncatedBytes: 7n }),
    produce: async (r, off, n) => {
      const d = new Float32Array(2 * n);
      for (let i = 0; i < n; i++) {
        const idx = Number(r.firstIndex) + off + i;
        d[2 * i] = idx;
        d[2 * i + 1] = -idx;
      }
      return d;
    },
    ...over,
  });

// Second round (mutcov2): expected values are derived from the pump's documented rules, not read off its output.
const sinkOf = (push: IqSink['push'], extra: Partial<IqSink> = {}): IqSink => ({
  pressure: 'ok',
  whenReady: async () => {},
  fail: () => {},
  push,
  ...extra,
});
const seekEvents = (frames: IqFrame[]) => frames.flatMap((f) => f.events ?? []).filter((e) => e.kind === 'seek' || e.kind === 'retune');

describe('RunSource: centre bookkeeping', () => {
  /** Runs `act(n)` from inside the push of frame number n, then lets the source finish. */
  const playWith = async (s: RunSource, act: (n: number) => void): Promise<IqFrame[]> => {
    const frames: IqFrame[] = [];
    await s.start(
      sinkOf((f) => {
        frames.push({ ...f, data: f.data.slice() as IqFrame['data'] });
        act(frames.length);
        return { accepted: f.count, droppedSamples: 0n };
      }),
    );
    await s.completed;
    return frames;
  };

  it('a loop that wraps to a run with another centre announces the retune once', async () => {
    const s = make([run(0n, 4, 200)], { loop: true, frameSamples: 4 }, {}, 100);
    const c = collector();
    let n = 0;
    await s.start({
      ...c,
      push: (f) => {
        if (++n === 3) void s.stop();
        return c.push(f);
      },
    });
    await s.completed;
    expect(c.frames[1]?.events).toEqual([
      { kind: 'seek', toSample: 0n, indexAuthoritative: true },
      { kind: 'retune', centerFrequencyHz: 200 },
    ]);
    // the centre is now 200: the second wrap announces no retune
    expect(c.frames[2]?.events).toEqual([{ kind: 'seek', toSample: 0n, indexAuthoritative: true }]);
  });
  it("a retune in a run's before-events becomes the centre, so a seek into that run adds no retune", async () => {
    const retune: StreamEvent = { kind: 'retune', centerFrequencyHz: 555 };
    const s = make([run(0n, 4, 100), run(10n, 8, 555, [retune])], { frameSamples: 4 });
    const frames = await playWith(s, (n) => n === 2 && void s.seek(14n));
    expect(seekEvents(frames)).toEqual([
      { kind: 'retune', centerFrequencyHz: 555 },
      { kind: 'seek', toSample: 14n, indexAuthoritative: true },
    ]);
  });
  it("a known loss in a run's before-events leaves the centre alone and adds exactly its lost samples", async () => {
    const loss: StreamEvent = { kind: 'loss', count: 'known', lostSamples: 6n, cause: 'file-gap' };
    const s = make([run(0n, 4, 100), run(10n, 8, 100, [loss])], { frameSamples: 4 });
    const frames = await playWith(s, (n) => n === 2 && void s.seek(14n));
    expect(seekEvents(frames)).toEqual([{ kind: 'seek', toSample: 14n, indexAuthoritative: true }]);
    expect(s.stats.samplesLost).toBe(6n);
  });
  it('an unknown-count loss in before-events is passed on and adds nothing to the lost count', async () => {
    const loss = { kind: 'loss', count: 'unknown', cause: 'file-gap' } as unknown as StreamEvent;
    const s = make([run(0n, 4), run(10n, 4, 100, [loss])], { frameSamples: 4 });
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.error).toBeNull();
    expect(c.frames[1]?.events).toEqual([loss]);
    expect(s.stats.samplesLost).toBe(0n);
  });
  it('queued retunes become the centre; other queued events do not', async () => {
    const a = make([run(0n, 12, 100), run(100n, 8, 777)], { frameSamples: 4 });
    const framesA = await playWith(a, (n) => {
      if (n === 1) a.queueEvent({ kind: 'retune', centerFrequencyHz: 777 });
      if (n === 2) void a.seek(104n);
    });
    // the queued retune rides on frame 2; the later seek adds none because the centre is already 777
    expect(seekEvents(framesA)).toEqual([
      { kind: 'retune', centerFrequencyHz: 777 },
      { kind: 'seek', toSample: 104n, indexAuthoritative: true },
    ]);
    // a queued loss must not overwrite the centre
    const loss: StreamEvent = { kind: 'loss', count: 'known', lostSamples: 1n, cause: 'file-gap' };
    const b = make([run(0n, 12, 100), run(100n, 8, 100)], { frameSamples: 4 });
    const framesB = await playWith(b, (n) => {
      if (n === 1) b.queueEvent(loss);
      if (n === 2) void b.seek(104n);
    });
    expect(seekEvents(framesB)).toEqual([{ kind: 'seek', toSample: 104n, indexAuthoritative: true }]);
  });
});

describe('RunSource: sink handshake', () => {
  it('whenReady is awaited once per frame when the sink takes everything, and once more per partial acceptance', async () => {
    const s = make([run(0n, 12)], { frameSamples: 4 });
    let ready = 0;
    await s.start(sinkOf((f) => ({ accepted: f.count, droppedSamples: 0n }), { whenReady: async () => void ready++ }));
    await s.completed;
    expect(ready).toBe(3);
    const t = make([run(0n, 8)], { frameSamples: 4 });
    let readyT = 0;
    let call = 0;
    await t.start(sinkOf((f) => ({ accepted: ++call === 1 ? 1 : f.count, droppedSamples: 0n }), { whenReady: async () => void readyT++ }));
    await t.completed;
    // frame 1: one before the push and one after the partial acceptance; frame 2: one
    expect(readyT).toBe(3);
  });
  it('the first slice of a frame is the produced buffer itself, later slices are views at 2 * sent', async () => {
    const buf = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const s = make([run(0n, 4)], { frameSamples: 4, produce: async () => buf });
    const seen: IqFrame['data'][] = [];
    let k = 0;
    await s.start(
      sinkOf((f) => {
        seen.push(f.data);
        return { accepted: ++k === 1 ? 3 : f.count, droppedSamples: 0n };
      }),
    );
    await s.completed;
    expect(seen[0]).toBe(buf);
    expect(seen[1]).not.toBe(buf);
    expect(Array.from(seen[1] as Float32Array)).toEqual([7, 8]);
  });
  it('a live source under full pressure that is accepting part of each frame loses nothing', async () => {
    const s = make([run(0n, 8)], { frameSamples: 8 }, { live: true });
    const got: number[] = [];
    let k = 0;
    await s.start(
      sinkOf(
        (f) => {
          const take = ++k === 1 ? 3 : f.count;
          got.push(take);
          return { accepted: take, droppedSamples: 0n };
        },
        { pressure: 'full' },
      ),
    );
    await s.completed;
    expect(got.slice(0, 2)).toEqual([3, 5]);
    expect(s.stats.samplesLost).toBe(0n);
  });
  it('a live source retries a refused frame while the pressure is not full', async () => {
    const s = make([run(0n, 4)], { frameSamples: 4 }, { live: true });
    let k = 0;
    await s.start(sinkOf((f) => ({ accepted: ++k === 1 ? 0 : f.count, droppedSamples: 0n }), { pressure: 'ok' }));
    await s.completed;
    expect(k).toBe(3); // refused, accepted, end frame
    expect(s.stats.samplesLost).toBe(0n);
  });
  it('a stop requested while the sink is not ready sends no frame and counts none', async () => {
    const s = make([run(0n, 8)], { frameSamples: 4 });
    const pushes: IqFrame[] = [];
    await s.start(
      sinkOf(
        (f) => {
          pushes.push(f);
          return { accepted: f.count, droppedSamples: 0n };
        },
        {
          whenReady: async () => void s.stop(),
        },
      ),
    );
    await s.completed;
    expect(pushes).toEqual([]);
    expect(s.stats.framesOut).toBe(0n);
    expect(s.stats.samplesOut).toBe(0n);
  });
});

describe('RunSource: pacing and lifecycle', () => {
  it('sleeps only while a frame is ahead of its due time, and never longer than the time until it is due', async () => {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (typeof ms === 'number') delays.push(ms);
      return real(fn, ms, ...rest);
    }) as typeof setTimeout);
    try {
      // 10 samples per second, one sample per frame: frames are due at 0, 100 and 200 ms after the start
      const s = make([run(0n, 3)], { frameSamples: 1, realtimeHz: 10 });
      await s.start(collector());
      await s.completed;
    } finally {
      spy.mockRestore();
    }
    // frame 0 is due at once and does not sleep; frames 1 and 2 each wait for the time still ahead of them
    expect(delays.length).toBe(2);
    // frame 1 waits for its 100 ms minus the time already spent; timers may fire a little early, so frame 2 gets a margin
    expect(delays[0]).toBeGreaterThan(0);
    expect(delays[0]).toBeLessThanOrEqual(100);
    expect(delays[1]).toBeGreaterThan(0);
    expect(delays[1]).toBeLessThanOrEqual(110);
  });
  it('stop() before start still resolves completed', async () => {
    const s = make([run(0n, 4)]);
    await s.stop();
    const state = await Promise.race([s.completed.then(() => 'done'), new Promise<string>((r) => setTimeout(() => r('pending'), 20))]);
    expect(state).toBe('done');
  });
  it('dispose() works without a close hook and calls the hook when there is one', async () => {
    const s = make([run(0n, 4)]);
    await s.dispose();
    let closed = 0;
    const t = make([run(0n, 4)], { close: async () => void closed++ });
    await t.dispose();
    expect(closed).toBe(1);
  });
});
