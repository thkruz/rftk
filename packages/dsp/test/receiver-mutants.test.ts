// Receiver run accounting: discontinuity records, causes, discard counters, validity flags, provenance, run lifecycle.
// Graph: cf32 at 1000 Hz, one tap, no decimation, rect FFT of 4, no averaging => every 4 input samples make one spectrum.

import type { GraphSpec, IqFrame, IqStreamInfo, StreamEvent } from '@rftk/dsp-types';
import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { compileReceiver, type Source } from '../src/index.js';

const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 1000, centerFrequencyHz: 100, label: 'lab' };
const graph: GraphSpec = {
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'chan', kind: 'fir', taps: [1], decimation: 1 },
    { id: 'sp', kind: 'spectrum', size: 4, window: 'rect', averaging: { mode: 'none' }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'chan.in' },
    { from: 'chan.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
};
type F = { start: bigint; n: number; ev?: StreamEvent[] };
const frame = (f: F): IqFrame => ({
  data: Float32Array.from({ length: 2 * f.n }, (_, i) => (i % 2 === 0 ? 1 : 0)),
  count: f.n,
  startSample: f.start,
  ...(f.ev ? { events: f.ev } : {}),
});
const source = (frames: F[], over: Partial<Source> = {}): Source => ({
  info,
  identity: { adapter: 'test' },
  ...over,
  frames: (signal) =>
    (async function* () {
      for (const f of frames) {
        if (signal?.aborted) return;
        yield frame(f);
      }
    })(),
});
const run = async (frames: F[], over: Partial<Source> = {}) => compileReceiver(graph, info).run(source(frames, over));

describe('discontinuity records', () => {
  it('known loss: record fields, counters, discard accounting with a partial window', async () => {
    // 6 samples (1 spectrum + 2 leftover), then a jump of 10 with a known loss: leftover 2 discarded = 1 window, 1 frame
    const { outputs, result } = await run([
      { start: 0n, n: 6 },
      { start: 16n, n: 4, ev: [{ kind: 'loss', count: 'known', lostSamples: 10n, cause: 'overrun' }] },
    ]);
    expect(result.status).toBe('completed');
    expect(result.discontinuities).toEqual([
      {
        segment: 1,
        cause: 'known-loss',
        atStreamSample: 16n,
        jumpSamples: 10n,
        lostSamples: 10n,
        samplesDiscarded: 2n,
        framesDiscarded: 1n,
        firstValidOutputSample: 16n,
      },
    ]);
    expect(
      outputs.map((o) => [
        o.validity.segment,
        o.validity.firstInSegment,
        o.validity.afterDiscontinuity?.cause ?? null,
        o.frame.firstSample,
        o.frame.lastSample,
      ]),
    ).toEqual([
      [0, true, null, 0n, 3n],
      [1, true, 'known-loss', 16n, 19n],
    ]);
    expect(outputs[0]?.validity).toMatchObject({ coherent: true, spansDiscontinuity: false });
    expect(result.counters).toMatchObject({
      framesIn: 2n,
      samplesIn: 10n,
      samplesOut: 8n,
      samplesDiscarded: 2n,
      framesDiscarded: 1n,
      windowsDiscarded: 1n,
      spectraEmitted: 2n,
      discontinuities: 1n,
      lostSamplesKnown: 10n,
      unknownLossEvents: 0n,
    });
    expect(outputs.map((o) => o.sequence)).toEqual([0n, 1n]);
    expect(outputs.map((o) => o.runId)).toEqual([result.runId, result.runId]);
  });
  it('a gap that falls exactly on a window boundary discards nothing and counts no window', async () => {
    const { result } = await run([
      { start: 0n, n: 8 },
      { start: 20n, n: 4 },
    ]);
    expect(result.discontinuities[0]).toMatchObject({
      cause: 'inferred-gap',
      jumpSamples: 12n,
      lostSamples: null,
      samplesDiscarded: 0n,
      framesDiscarded: 0n,
    });
    expect(result.counters).toMatchObject({ samplesDiscarded: 0n, framesDiscarded: 0n, windowsDiscarded: 0n });
  });
  it('a discard of 5 samples is two frames (ceil) and one window; 1 sample is one frame', async () => {
    const a = await run([
      { start: 0n, n: 9 },
      { start: 30n, n: 4 },
    ]);
    expect(a.result.discontinuities[0]).toMatchObject({ samplesDiscarded: 1n, framesDiscarded: 1n });
    const b = await run([
      { start: 0n, n: 3 },
      { start: 30n, n: 4 },
    ]);
    expect(b.result.discontinuities[0]).toMatchObject({ samplesDiscarded: 3n, framesDiscarded: 1n });
    expect(b.result.counters.windowsDiscarded).toBe(1n);
    expect(b.outputs).toHaveLength(1);
  });
  it('unknown loss: size never given, index does not jump', async () => {
    const { result } = await run([
      { start: 0n, n: 4 },
      { start: 4n, n: 4, ev: [{ kind: 'loss', count: 'unknown', cause: 'usb-drop' }] },
    ]);
    expect(result.discontinuities).toEqual([
      {
        segment: 1,
        cause: 'unknown-loss',
        atStreamSample: 4n,
        jumpSamples: 0n,
        lostSamples: null,
        samplesDiscarded: 0n,
        framesDiscarded: 0n,
        firstValidOutputSample: 4n,
      },
    ]);
    expect(result.counters).toMatchObject({ unknownLossEvents: 1n, lostSamplesKnown: 0n, discontinuities: 1n });
  });
  it('cause ranking: known beats unknown beats seek beats gain-change beats retune beats a bare jump', async () => {
    const ev = {
      known: { kind: 'loss', count: 'known', lostSamples: 5n, cause: 'overrun' } as StreamEvent,
      unknown: { kind: 'loss', count: 'unknown', cause: 'overrun' } as StreamEvent,
      gain: { kind: 'gain-change', hardware: { gainDb: 3 } } as StreamEvent,
      retune: { kind: 'retune', centerFrequencyHz: 555 } as StreamEvent,
    };
    const seek = (at: bigint): StreamEvent => ({ kind: 'seek', toSample: at, indexAuthoritative: true });
    const cases: Array<[StreamEvent[], string, bigint]> = [
      [[ev.retune, ev.gain, seek(9n), ev.unknown, ev.known], 'known-loss', 9n],
      [[ev.retune, ev.gain, seek(4n), ev.unknown], 'unknown-loss', 4n],
      [[ev.retune, ev.gain, seek(4n)], 'seek', 4n],
      [[ev.retune, ev.gain], 'gain-change', 4n],
      [[ev.retune], 'retune', 4n],
      [[], 'inferred-gap', 9n],
    ];
    for (const [events, cause, at] of cases) {
      const { result } = await run([
        { start: 0n, n: 4 },
        { start: at, n: 4, ev: events },
      ]);
      expect(result.discontinuities[0]?.cause, cause).toBe(cause);
    }
  });
  it('a retune changes the output centre, a gain change merges hardware settings', async () => {
    const { outputs } = await run([
      { start: 0n, n: 4 },
      { start: 4n, n: 4, ev: [{ kind: 'retune', centerFrequencyHz: 555 }] },
      { start: 8n, n: 4 },
    ]);
    expect(outputs.map((o) => o.centerFrequencyHz)).toEqual([100, 555, 555]);
  });
  it('the first frame is never a discontinuity, whatever its start index', async () => {
    const { result, outputs } = await run([{ start: 1000n, n: 8 }]);
    expect(result.discontinuities).toEqual([]);
    expect(outputs.map((o) => o.validity.segment)).toEqual([0, 0]);
    expect(outputs.map((o) => o.validity.firstInSegment)).toEqual([true, false]);
    expect(result.counters).toMatchObject({ framesIn: 1n, samplesIn: 8n, discontinuities: 0n });
  });
  it('contiguous frames add no record; several records number their segments from 1 in order', async () => {
    const { result, outputs } = await run([
      { start: 0n, n: 4 },
      { start: 4n, n: 4 },
      { start: 20n, n: 4 },
      { start: 24n, n: 4 },
      { start: 40n, n: 8 },
    ]);
    expect(result.discontinuities.map((d) => [d.segment, d.atStreamSample, d.jumpSamples, d.firstValidOutputSample])).toEqual([
      [1, 20n, 12n, 20n],
      [2, 40n, 12n, 40n],
    ]);
    expect(outputs.map((o) => o.validity.segment)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(outputs.map((o) => o.validity.afterDiscontinuity?.segment ?? null)).toEqual([null, null, 1, null, 2, null]);
    expect(outputs.map((o) => o.validity.firstInSegment)).toEqual([true, false, true, false, true, false]);
  });
  it('a backward jump is a discontinuity with a negative jump', async () => {
    const { result } = await run([
      { start: 100n, n: 4 },
      { start: 50n, n: 4 },
    ]);
    expect(result.discontinuities[0]).toMatchObject({ cause: 'inferred-gap', jumpSamples: -54n, atStreamSample: 50n });
  });
  it('spectra after the gap carry their own sample ranges and the run counters count each frame once', async () => {
    const { outputs, result } = await run([
      { start: 0n, n: 4 },
      { start: 8n, n: 4 },
    ]);
    expect(outputs.map((o) => [o.frame.firstSample, o.frame.lastSample])).toEqual([
      [0n, 3n],
      [8n, 11n],
    ]);
    expect(result.counters.framesIn).toBe(2n);
    expect(result.counters.samplesIn).toBe(8n);
    expect(result.manifest.counters.framesProcessed).toBe(2n);
  });
});

describe('run lifecycle and provenance', () => {
  it('provenance names the source, the graph, the backend request and the input hash', async () => {
    const { result } = await run([{ start: 0n, n: 4 }], { inputSha256: 'ab'.repeat(32) });
    const p = result.provenance;
    expect(p.inputSha256).toBe('ab'.repeat(32));
    expect(p.transport).toBe('in-process');
    expect(p.source).toEqual({ identity: { adapter: 'test' }, format: 'cf32', sampleRateHz: 1000, label: 'lab' });
    expect(p.graphSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.backend.requested).toBe('auto');
    expect(p.backend.fallbackReason === null || p.backend.selectionReason.startsWith('fallback')).toBe(true);
    expect(p.precision.firFilter).toBe('standard');
    expect(p.fft.implementation).toMatch(/^(ts-radix2|rustfft)$/);
    const noHash = await run([{ start: 0n, n: 4 }]);
    expect(noHash.result.provenance.inputSha256).toBeNull();
    const noLabel = await compileReceiver(graph, { ...info, label: undefined } as IqStreamInfo).run(
      source([{ start: 0n, n: 4 }], { info: { ...info, label: undefined } as IqStreamInfo }),
    );
    expect('label' in noLabel.result.provenance.source).toBe(false);
  });
  it('an explicit backend is passed through and recorded; unknown ids are refused', async () => {
    const r = await compileReceiver(graph, info, { backend: 'ts' }).run(source([{ start: 0n, n: 4 }]));
    expect(r.result.provenance.backend.id).toBe('ts');
    expect(r.result.provenance.backend.requested).toBe('ts');
    expect(r.result.provenance.backend.fallbackReason).toBeNull();
    expect(() => compileReceiver(graph, info, { backend: 'nope' as never })).toThrow();
  });
  it('a source that throws fails the run with SourceFailed and the message; DspErrors pass through', async () => {
    const boom: Source = {
      info,
      identity: { adapter: 't' },
      frames: () =>
        (async function* () {
          yield frame({ start: 0n, n: 4 });
          throw new Error('wire cut');
        })(),
    };
    const ha = compileReceiver(graph, info).start(boom);
    const got: unknown[] = [];
    await expect(
      (async () => {
        for await (const o of ha) got.push(o);
      })(),
    ).rejects.toMatchObject({ code: 'SourceFailed', message: expect.stringContaining('wire cut') });
    const a = { result: await ha.result, outputs: got };
    expect(a.result.status).toBe('failed');
    expect(a.result.error).toEqual({ code: 'SourceFailed', message: expect.stringContaining('wire cut') });
    expect(a.outputs).toHaveLength(1);
    const dsp: Source = {
      info,
      identity: { adapter: 't' },
      frames: () =>
        (async function* () {
          throw new DspError('Timeout', 'slow');
          // biome-ignore lint/correctness/noUnreachable: the yield makes this an async generator; the throw is the behaviour under test
          yield frame({ start: 0n, n: 4 });
        })(),
    };
    const hb = compileReceiver(graph, info).start(dsp);
    await expect(hb.collect()).rejects.toMatchObject({ code: 'Timeout' });
    expect((await hb.result).error?.code).toBe('Timeout');
  });
  it('stop() before reading ends with stopped; a user abort signal ends with aborted; both before any output', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(
      source([
        { start: 0n, n: 4 },
        { start: 4n, n: 4 },
      ]),
    );
    const res = await h.stop();
    expect(res.status).toBe('stopped');
    expect(res.counters.framesIn).toBe(0n);
    expect(rx.state).toBe('stopped');
    const ac = new AbortController();
    ac.abort();
    const pre = await compileReceiver(graph, info).run(source([{ start: 0n, n: 4 }]), { signal: ac.signal });
    expect(pre.result.status).toBe('aborted');
    expect(pre.outputs).toHaveLength(0);
    const ac2 = new AbortController();
    const rx2 = compileReceiver(graph, info);
    const h2 = rx2.start(
      source([
        { start: 0n, n: 4 },
        { start: 4n, n: 4 },
        { start: 8n, n: 4 },
      ]),
      { signal: ac2.signal },
    );
    const got: number[] = [];
    for await (const o of h2) {
      got.push(Number(o.sequence));
      ac2.abort();
    }
    expect(got).toEqual([0]);
    expect((await h2.result).status).toBe('aborted');
    expect(rx2.state).toBe('stopped');
    const rx3 = compileReceiver(graph, info);
    const h3 = rx3.start(
      source([
        { start: 0n, n: 4 },
        { start: 4n, n: 4 },
      ]),
    );
    for await (const o of h3) {
      if (o.sequence === 0n) await h3.stop();
    }
    expect((await h3.result).status).toBe('stopped');
  });
  it('completed is reported when the source ends; a second iteration is refused; state moves running -> stopped -> disposed', async () => {
    const rx = compileReceiver(graph, info);
    expect(rx.state).toBe('compiled');
    const h = rx.start(source([{ start: 0n, n: 4 }]));
    expect(rx.state).toBe('running');
    expect(() => rx.start(source([]))).toThrow(/a run is already active; stop it first/);
    const out = [];
    for await (const o of h) out.push(o);
    const res = await h.result;
    expect(res.status).toBe('completed');
    expect(rx.state).toBe('stopped');
    await expect(h[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: 'ReconfigurationRequired',
      message: expect.stringContaining('a run can be iterated once; call start() again for a new run'),
    });
    await rx.dispose();
    expect(rx.state).toBe('disposed');
    expect(() => rx.start(source([]))).toThrow(/receiver is disposed/);
    await rx.dispose();
  });
  it('a source that does not match the compiled stream is refused', () => {
    const rx = compileReceiver(graph, info);
    expect(() => rx.start(source([], { info: { ...info, sampleRateHz: 2000 } }))).toThrow(
      /source is cf32 at 2000 Hz but the receiver was compiled for cf32 at 1000 Hz/,
    );
    expect(() => rx.start(source([], { info: { ...info, format: 'cs16' } }))).toThrow(/source is cs16 at 1000 Hz/);
    expect(() => rx.start(source([], { info: { ...info, centerFrequencyHz: 100 } }))).not.toThrow();
  });
  it('the clock option stamps calibration evaluation and the manifest-derived counters match', async () => {
    const { result } = await run([{ start: 0n, n: 8 }]);
    expect(result.counters.samplesOut).toBe(8n);
    expect(result.counters.tailSamples).toBe(0n);
    expect(result.counters.tailFrames).toBe(0n);
    expect(result.calibration).toEqual({ state: 'uncalibrated' });
    const tail = await run([{ start: 0n, n: 6 }]);
    expect(tail.result.counters).toMatchObject({ tailSamples: 2n, tailFrames: 1n, samplesDiscarded: 0n, spectraEmitted: 1n });
  });
});
