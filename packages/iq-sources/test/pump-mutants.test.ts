// RunSource frame pump: run switching, events, seeks, partial acceptance, loss accounting, lifecycle errors, pacing.

import type { IqFrame, StreamEvent } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { type IqSink, type PumpConfig, type Run, RunSource, type SourceInfo } from '../src/index.js';
import { code, collector } from './util.js';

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
const sum = (c: ReturnType<typeof collector>) =>
  c.frames.map((f) => ({
    start: f.startSample,
    count: f.count,
    ev: (f.events ?? []).map((e) => e.kind),
    first: f.count ? (f.data as Float32Array)[0] : null,
  }));

describe('RunSource', () => {
  it('rejects a bad frameSamples at construction', async () => {
    for (const v of [0, -1, 1.5, Number.NaN]) expect(await code(() => make([run(0n, 4)], { frameSamples: v }))).toBe('InvalidParameter');
    expect(() => make([run(0n, 4)], { frameSamples: 0 })).toThrow('frameSamples must be a positive integer');
    expect(make([run(0n, 4)], { frameSamples: 1 }).info.format).toBe('cf32');
  });
  it("plays runs in order, applies each run's before-events at the join, and ends with one end frame", async () => {
    const lossEv: StreamEvent = { kind: 'loss', count: 'known', lostSamples: 10n, cause: 'file-gap' };
    const retune: StreamEvent = { kind: 'retune', centerFrequencyHz: 555 };
    const s = make([run(0n, 6), run(16n, 5, 100, [lossEv]), run(30n, 2, 555, [retune])]);
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(sum(c)).toEqual([
      { start: 0n, count: 4, ev: [], first: 0 },
      { start: 4n, count: 2, ev: [], first: 4 },
      { start: 16n, count: 4, ev: ['loss'], first: 16 },
      { start: 20n, count: 1, ev: [], first: 20 },
      { start: 30n, count: 2, ev: ['retune'], first: 30 },
      { start: 32n, count: 0, ev: ['end'], first: null },
    ]);
    expect(s.stats).toEqual({ framesOut: 5n, samplesOut: 13n, samplesLost: 10n, deviceOverruns: 0n, truncatedBytes: 7n });
    expect(c.error).toBeNull();
  });
  it('the first frame carries no before-events, even for the first run', async () => {
    const s = make([run(0n, 4, 100, [{ kind: 'loss', count: 'known', lostSamples: 1n, cause: 'file-gap' }])]);
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.frames[0]?.events).toBeUndefined();
    expect(s.stats.samplesLost).toBe(0n);
  });
  it('a frame in the middle of a run has no events field at all', async () => {
    const s = make([run(0n, 12)]);
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.frames.slice(0, 3).map((f) => 'events' in f)).toEqual([false, false, false]);
    expect(c.frames[3]?.events).toEqual([{ kind: 'end' }]);
  });
  it('seek() jumps to the target with an authoritative seek event and a retune when the centre differs', async () => {
    const s = make([run(0n, 8, 100), run(100n, 8, 200)], { frameSamples: 2 });
    let first = true;
    const frames: IqFrame[] = [];
    const sink: IqSink = {
      pressure: 'ok',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        frames.push({ ...f, data: f.data.slice() as IqFrame['data'] });
        if (first) {
          first = false;
          void s.seek(102n);
        }
        return { accepted: f.count, droppedSamples: 0n };
      },
    };
    await s.start(sink);
    await s.completed;
    const seekFrame = frames.find((f) => f.events?.some((e) => e.kind === 'seek'));
    expect(seekFrame?.startSample).toBe(102n);
    expect(seekFrame?.events).toEqual([
      { kind: 'seek', toSample: 102n, indexAuthoritative: true },
      { kind: 'retune', centerFrequencyHz: 200 },
    ]);
    // after the seek it plays on to the end of the second run, then ends
    expect(frames.at(-1)?.events).toEqual([{ kind: 'end' }]);
    expect(frames.at(-1)?.startSample).toBe(108n);
  });
  it('seek to an index inside a run boundary, at its first and last sample; outside is an error', async () => {
    const s = make([run(10n, 4), run(50n, 4)], { frameSamples: 4 });
    expect(await code(() => s.seek(5n as never))).toBe('no error'); // the target is checked when the pump reaches it
    await s.seek(13n);
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.frames[0]?.startSample).toBe(13n);
    expect(c.frames[0]?.count).toBe(1);
    const t = make([run(10n, 4), run(50n, 4)]);
    await t.seek(14n); // one past the end of run 0
    const c2 = collector();
    await t.start(c2);
    await t.completed;
    expect(c2.error?.code).toBe('InvalidParameter');
    expect(c2.error?.message).toContain('seek target 14 is outside the delivered samples');
    const u = make([run(10n, 4), run(50n, 4)]);
    await u.seek(9n);
    const c3 = collector();
    await u.start(c3);
    await u.completed;
    expect(c3.error?.message).toContain('seek target 9 is outside');
    const w = make([run(10n, 4), run(50n, 4)]);
    await w.seek(50n);
    const c4 = collector();
    await w.start(c4);
    await w.completed;
    expect(c4.frames[0]?.startSample).toBe(50n);
  });
  it('seek rules: only seekable sources, only bigint targets', async () => {
    const fixed = make([run(0n, 4)], {}, { seekable: false });
    await expect(fixed.seek(0n)).rejects.toMatchObject({
      code: 'UnsupportedOperation',
      message: expect.stringContaining('this source cannot seek'),
    });
    const s = make([run(0n, 4)]);
    await expect(s.seek(1 as never)).rejects.toMatchObject({
      code: 'InvalidParameter',
      message: expect.stringContaining('seek target must be a bigint'),
    });
  });
  it('loop: true wraps with a seek event to the first run (and a retune if its centre differs)', async () => {
    const s = make([run(0n, 4, 100)], { loop: true });
    let n = 0;
    const frames: IqFrame[] = [];
    await s.start({
      pressure: 'ok',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        frames.push({ ...f, data: f.data.slice() as IqFrame['data'] });
        if (++n === 3) void s.stop();
        return { accepted: f.count, droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(frames[0]?.events).toBeUndefined();
    expect(frames[1]?.events).toEqual([{ kind: 'seek', toSample: 0n, indexAuthoritative: true }]);
    expect(frames[1]?.startSample).toBe(0n);
    expect(frames[2]?.events).toEqual([{ kind: 'seek', toSample: 0n, indexAuthoritative: true }]);
    // no end frame after stop()
    expect(frames.some((f) => f.events?.some((e) => e.kind === 'end'))).toBe(false);
  });
  it('queued events ride on the next frame, a queued retune updates the centre used for later seeks', async () => {
    const s = make([run(0n, 8, 100)], { frameSamples: 4 });
    s.queueEvent({ kind: 'retune', centerFrequencyHz: 100 });
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.frames[0]?.events).toEqual([{ kind: 'retune', centerFrequencyHz: 100 }]);
    expect(c.frames[1]?.events).toBeUndefined();
    // queued retune to 200, then a seek back into a run whose centre is 100: the seek reports the retune back
    const t = make([run(0n, 8, 100)], { frameSamples: 4 });
    t.queueEvent({ kind: 'retune', centerFrequencyHz: 200 });
    await t.seek(4n);
    const c2 = collector();
    await t.start(c2);
    await t.completed;
    expect(c2.frames[0]?.events?.map((e) => e.kind)).toEqual(['seek', 'retune']);
  });
  it('a seek whose run centre equals the current centre adds no retune; null centres compare equal', async () => {
    const s = make([run(0n, 8, null)], { frameSamples: 4 }, {}, null);
    await s.seek(4n);
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.frames[0]?.events).toEqual([{ kind: 'seek', toSample: 4n, indexAuthoritative: true }]);
  });
  it('a sink that accepts part of a frame gets the rest, with the right start and data', async () => {
    const s = make([run(0n, 8)], { frameSamples: 8 });
    const got: Array<[bigint, number, number | undefined, string[]]> = [];
    let ready = 0;
    await s.start({
      pressure: 'ok',
      whenReady: async () => void ready++,
      fail: () => {},
      push: (f) => {
        got.push([f.startSample, f.count, (f.data as Float32Array)[0], (f.events ?? []).map((e) => e.kind)]);
        return { accepted: f.count === 8 ? 3 : f.count, droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(got).toEqual([
      [0n, 8, 0, []],
      [3n, 5, 3, []],
      [8n, 0, undefined, ['end']],
    ]);
    expect(ready).toBeGreaterThanOrEqual(2);
    expect(s.stats.samplesOut).toBe(8n);
    expect(s.stats.framesOut).toBe(1n);
  });
  it('first-frame events go only on the first slice of a split frame', async () => {
    const s = make([run(0n, 4), run(10n, 8, 100, [{ kind: 'loss', count: 'unknown', cause: 'usb-drop' }])], { frameSamples: 8 });
    const got: Array<[bigint, string[]]> = [];
    await s.start({
      pressure: 'ok',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        got.push([f.startSample, (f.events ?? []).map((e) => e.kind)]);
        return { accepted: Math.min(f.count, 3), droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(got.filter(([st]) => st >= 10n && st < 18n)).toEqual([
      [10n, ['loss']],
      [13n, []],
      [16n, []],
    ]);
  });
  it('a live source that cannot deliver under full pressure counts the rest as lost', async () => {
    const s = make([run(0n, 8)], { frameSamples: 8 }, { live: true });
    const accepted = [0, 8];
    let k = 0;
    await s.start({
      pressure: 'full',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        let n = f.count;
        if (f.count === 8 && k === 0) {
          k++;
          n = accepted[0] as number;
        }
        return { accepted: n, droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(s.stats.samplesLost).toBe(8n);
    // not live: the same sink makes the pump retry until the frame is taken
    const t = make([run(0n, 8)], { frameSamples: 8 });
    let calls = 0;
    await t.start({
      pressure: 'full',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        calls++;
        return { accepted: calls === 1 ? 0 : f.count, droppedSamples: 0n };
      },
    });
    await t.completed;
    expect(t.stats.samplesLost).toBe(0n);
    // live but only 'slow': no loss either
    const u = make([run(0n, 8)], { frameSamples: 8 }, { live: true });
    let m = 0;
    await u.start({
      pressure: 'slow',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => ({ accepted: ++m === 1 ? 0 : f.count, droppedSamples: 0n }),
    });
    await u.completed;
    expect(u.stats.samplesLost).toBe(0n);
    expect(u.stats.samplesOut).toBe(8n);
  });
  it('live loss counts only the unaccepted tail', async () => {
    const s = make([run(0n, 8)], { frameSamples: 8 }, { live: true });
    let first = true;
    await s.start({
      pressure: 'full',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        if (first) {
          first = false;
          return { accepted: 3, droppedSamples: 0n };
        }
        return { accepted: f.count === 5 ? 0 : f.count, droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(s.stats.samplesLost).toBe(5n);
  });
  it('lifecycle: start twice and start after dispose are refused; plan errors propagate and resolve completed', async () => {
    const s = make([run(0n, 4)]);
    await s.start(collector());
    await s.completed;
    await expect(s.start(collector())).rejects.toMatchObject({
      code: 'UnsupportedOperation',
      message: expect.stringContaining('source already started'),
    });
    let closed = 0;
    const d = make([run(0n, 4)], { close: async () => void closed++ });
    await d.start(collector());
    await d.dispose();
    expect(closed).toBe(1);
    await expect(d.start(collector())).rejects.toMatchObject({ code: 'Disposed', message: expect.stringContaining('source is disposed') });
    const bad = make([run(0n, 4)], {
      plan: async () => {
        throw new Error('boom');
      },
    });
    await expect(bad.start(collector())).rejects.toThrow('boom');
    await bad.completed;
    const none = make([], {});
    await expect(none.start(collector())).rejects.toMatchObject({ code: 'InvalidParameter' });
    await none.completed;
  });
  it('a produce failure reaches the sink as SourceFailed (non-Dsp errors are wrapped) and completed resolves', async () => {
    const s = make([run(0n, 4)], {
      produce: async () => {
        throw new Error('disk gone');
      },
    });
    const c = collector();
    await s.start(c);
    await s.completed;
    expect(c.error?.code).toBe('SourceFailed');
    expect(c.error?.message).toContain('disk gone');
  });
  it('stop() ends the pump without an end frame and is repeatable', async () => {
    const s = make([run(0n, 400)], { frameSamples: 4 });
    const c = collector();
    let gate: () => void = () => {};
    const blocked = new Promise<void>((r) => (gate = r));
    let n = 0;
    await s.start({
      ...c,
      pressure: 'ok',
      whenReady: async () => {
        if (++n === 3) await blocked;
      },
      fail: () => {},
      push: (f) => {
        c.frames.push(f);
        return { accepted: f.count, droppedSamples: 0n };
      },
    } as IqSink);
    await new Promise((r) => setTimeout(r, 20));
    const stopping = s.stop();
    gate();
    await stopping;
    await s.stop();
    await s.completed;
    expect(c.frames.length).toBeLessThan(100);
    expect(c.frames.some((f) => f.events?.some((e) => e.kind === 'end'))).toBe(false);
  });
  it('realtimeHz paces delivery and stamps arrival times', async () => {
    const s = make([run(0n, 40)], { frameSamples: 10, realtimeHz: 1000 });
    const t0 = Date.now();
    const c = collector();
    await s.start(c);
    await s.completed;
    const dt = Date.now() - t0;
    // frames are due at 0, 10, 20 and 30 ms of stream time; the last cannot arrive before about 30 ms
    expect(dt).toBeGreaterThanOrEqual(25);
    expect(dt).toBeLessThan(2000);
    expect(c.frames.slice(0, 4).every((f) => typeof (f as { arrivalNs?: bigint }).arrivalNs === 'bigint')).toBe(true);
    const free = make([run(0n, 8)], { frameSamples: 4 });
    const c2 = collector();
    await free.start(c2);
    await free.completed;
    expect(c2.frames.some((f) => 'arrivalNs' in f)).toBe(false);
  });
});
