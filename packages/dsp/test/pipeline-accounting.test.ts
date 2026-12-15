// Pipeline discontinuity, segment and counter accounting. Every expected number below is derived by hand from the index
// arithmetic of API.md 2.4 (decimation grid, FIR warm-up, window fill), not read from the pipeline. The same scenario runs on
// the TS backend and on both WASM builds, which must agree sample for sample.
import { readFileSync } from 'node:fs';
import type { BackendId, GraphSpec, IqFrame, IqStreamInfo, StreamEvent } from '@rftk/dsp-types';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { distDir, readManifest } from '../../dsp-wasm/src/node.js';
import { loadWasmBackend, Pipeline } from '../src/index.js';

const live: Pipeline[] = [];
const mk = (...a: ConstructorParameters<typeof Pipeline>): Pipeline => {
  const p = new Pipeline(...a);
  live.push(p);
  return p;
};
afterEach(() => {
  for (const p of live.splice(0)) p.dispose();
});
const BACKENDS = ['ts', 'wasm', 'wasm-simd'] as const;
beforeAll(async () => {
  for (const v of ['wasm', 'wasm-simd'] as const) {
    const a = readManifest().artifacts[v];
    await loadWasmBackend(v, { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 }, { force: true });
  }
});

const graph = (o: { mix?: number; taps: number[]; dec: number; size: number; frames?: number; block?: number }): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: o.mix ?? 0 },
    { id: 'lp', kind: 'fir', taps: o.taps, decimation: o.dec },
    {
      id: 'sp',
      kind: 'spectrum',
      size: o.size,
      window: 'rect',
      averaging: o.frames ? { mode: 'linear', frames: o.frames } : { mode: 'none' },
      detector: 'power-average',
    },
  ],
  edges: [
    { from: 'cv.out', to: 'mix.in' },
    { from: 'mix.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
  ...(o.block ? { options: { blockSamples: o.block } } : {}),
});
const ones = (n: number, start: bigint, events?: StreamEvent[]): IqFrame => {
  const data = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) data[2 * i] = 1;
  return { data, count: n, startSample: start, ...(events ? { events } : {}) };
};
const endFrame = (start: bigint): IqFrame => ({ data: new Float32Array(0), count: 0, startSample: start, events: [{ kind: 'end' }] });
const loss = (n: bigint): StreamEvent => ({ kind: 'loss', count: 'known', lostSamples: n, cause: 'file-gap' });
const unknownLoss: StreamEvent = { kind: 'loss', count: 'unknown', cause: 'usb-drop' };
const gain: StreamEvent = { kind: 'gain-change', hardware: { gainDb: 10 } };
const snap = (s: {
  segment: number;
  firstSample: bigint;
  lastSample: bigint;
  warmup: boolean;
  contiguous: boolean;
  centerFrequencyHz: number | null;
}) => ({
  segment: s.segment,
  first: s.firstSample,
  last: s.lastSample,
  warmup: s.warmup,
  contiguous: s.contiguous,
  centre: s.centerFrequencyHz,
});
const code = (fn: () => unknown): { code: string; message: string } | null => {
  try {
    fn();
  } catch (e) {
    return { code: (e as { code: string }).code, message: (e as Error).message };
  }
  return null;
};

// Decimating chain: fs 48 kHz, 3 taps, D = 2, 4-point rect FFT, no averaging, so one spectrum per 4 decimated samples.
const Y = graph({ taps: [0.25, 0.5, 0.25], dec: 2, size: 4 });
const yInfo: IqStreamInfo = { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: 1000 };

describe.each(BACKENDS)('segment and counter accounting on %s', (backend) => {
  it('walks every boundary reason with exact segment records, spectra and counters', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    // F1: first segment. Outputs at inputs 0,2,4,6,8 = decimated 0..4; window 0..3 completes: samples 0..6, inside warm-up (valid from 2).
    const s1 = p.push(ones(10, 0n));
    expect(s1.map(snap)).toEqual([{ segment: 0, first: 0n, last: 6n, warmup: true, contiguous: true, centre: 1000 }]);
    expect(s1[0]).toMatchObject({
      kind: 'spectrum',
      binCount: 4,
      sampleRateHz: 24000,
      binWidthHz: 6000,
      enbwBins: 1,
      window: 'rect',
      framesAveraged: 1,
      calibration: { state: 'uncalibrated' },
      validity: { coherent: true, segment: 0 },
    });
    expect(s1[0]?.dbfs.length).toBe(4);
    // F2: contiguous. Decimated 5..9; window 4..7 completes: samples 8..14, past warm-up.
    expect(p.push(ones(10, 10n)).map(snap)).toEqual([{ segment: 0, first: 8n, last: 14n, warmup: false, contiguous: true, centre: 1000 }]);
    expect(p.segments).toHaveLength(1);
    expect(p.segments[0]).toEqual({
      segment: 0,
      reason: 'start',
      events: [],
      startSample: 0n,
      ncoAnchor: 'phase0',
      centerFrequencyHz: 1000,
      firstOutputSample: 0n,
      firstValidOutputSample: 2n,
      firstValidSpectrumSample: 8n,
      discarded: { spectra: 0, fftFrames: 0, windowSamples: 0, inputSamples: 0n },
    });
    // F3: gain change. Two window samples (decimated 8, 9) are open: first input of that window is 0 + (10-2)*2 = 16, expected next is 20.
    expect(p.push(ones(4, 20n, [gain]))).toEqual([]);
    expect(p.segments[1]).toEqual({
      segment: 1,
      reason: 'gain-change',
      events: [gain],
      startSample: 20n,
      ncoAnchor: 'index',
      centerFrequencyHz: 1000,
      firstOutputSample: 20n,
      firstValidOutputSample: 22n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 2, inputSamples: 4n },
    });
    // F4: expected 24, got 30 with no event: an inferred unknown loss that re-anchors.
    expect(p.push(ones(6, 30n))).toEqual([]);
    expect(p.segments[2]).toEqual({
      segment: 2,
      reason: 'unknown-loss',
      events: [],
      startSample: 30n,
      ncoAnchor: 'phase0',
      centerFrequencyHz: 1000,
      firstOutputSample: 30n,
      firstValidOutputSample: 32n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 2, inputSamples: 4n },
    });
    // F5: expected 36, known loss of 4 starts at 40; the anchor stays at 30. Three window samples were open (inputs 30..35: first input 30).
    expect(p.push(ones(5, 40n, [loss(4n)]))).toEqual([]);
    expect(p.segments[3]).toEqual({
      segment: 3,
      reason: 'known-loss',
      events: [loss(4n)],
      startSample: 40n,
      ncoAnchor: 'index',
      centerFrequencyHz: 1000,
      firstOutputSample: 40n,
      firstValidOutputSample: 42n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 3, inputSamples: 6n },
    });
    // F6: authoritative seek to 47. 47 - anchor 30 = 17 is odd, so the next grid index is 48; warm = 47 + 2 = 49 > 48, so valid from 48 + 2 = 50.
    const seek47: StreamEvent = { kind: 'seek', toSample: 47n, indexAuthoritative: true };
    expect(p.push(ones(6, 47n, [seek47]))).toEqual([]);
    expect(p.segments[4]).toEqual({
      segment: 4,
      reason: 'seek',
      events: [seek47],
      startSample: 47n,
      ncoAnchor: 'index',
      centerFrequencyHz: 1000,
      firstOutputSample: 48n,
      firstValidOutputSample: 50n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 3, inputSamples: 5n },
    });
    // F7: a seek that is not authoritative re-anchors. Outputs at 53,55,57,59 fill exactly one window, still inside warm-up (valid from 55);
    // this is the first frame after a boundary, so contiguous is false.
    const seek53: StreamEvent = { kind: 'seek', toSample: 53n, indexAuthoritative: false };
    expect(p.push(ones(7, 53n, [seek53])).map(snap)).toEqual([
      { segment: 5, first: 53n, last: 59n, warmup: true, contiguous: false, centre: 1000 },
    ]);
    expect(p.segments[5]).toEqual({
      segment: 5,
      reason: 'seek',
      events: [seek53],
      startSample: 53n,
      ncoAnchor: 'phase0',
      centerFrequencyHz: 1000,
      firstOutputSample: 53n,
      firstValidOutputSample: 55n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 3, inputSamples: 5n },
    });
    // F8: retune. The previous window was empty (F7 completed it), so nothing is discarded.
    const retune: StreamEvent = { kind: 'retune', centerFrequencyHz: 2000 };
    expect(p.push(ones(3, 60n, [retune]))).toEqual([]);
    expect(p.segments[6]).toEqual({
      segment: 6,
      reason: 'retune',
      events: [retune],
      startSample: 60n,
      ncoAnchor: 'phase0',
      centerFrequencyHz: 2000,
      firstOutputSample: 60n,
      firstValidOutputSample: 62n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 0, fftFrames: 0, windowSamples: 0, inputSamples: 0n },
    });
    // F9: gain-change and a known loss of 7 share a boundary: the stronger reason (known-loss) wins whatever the order.
    const loss7 = loss(7n);
    expect(p.push(ones(4, 70n, [gain, loss7]))).toEqual([]);
    expect(p.segments[7]).toEqual({
      segment: 7,
      reason: 'known-loss',
      events: [gain, loss7],
      startSample: 70n,
      ncoAnchor: 'index',
      centerFrequencyHz: 2000,
      firstOutputSample: 70n,
      firstValidOutputSample: 72n,
      firstValidSpectrumSample: null,
      discarded: { spectra: 1, fftFrames: 0, windowSamples: 2, inputSamples: 3n },
    });
    // F10: contiguous again; decimated 2..4 at inputs 74,76,78 complete the window 0..3 (samples 70..76), warm-up, centre 2000 after the retune.
    expect(p.push(ones(6, 74n)).map(snap)).toEqual([{ segment: 7, first: 70n, last: 76n, warmup: true, contiguous: true, centre: 2000 }]);
    // End: one window sample is open; its first input is 70 + (5-1)*2 = 78, expected next is 80.
    expect(p.endReport).toBeNull();
    expect(p.push(endFrame(80n))).toEqual([]);
    expect(p.endReport).toEqual({ policy: 'discard', discardedFftFrames: 0, discardedWindowSamples: 1, discardedInputSamples: 2n });
    const m = p.manifest();
    expect(m.counters).toEqual({
      framesProcessed: 10n,
      samplesProcessed: 61n,
      firstSample: 0n,
      nextSample: 80n,
      discontinuities: 7n,
      lostSamplesKnown: 11n,
      unknownLossEvents: 1n,
      spectraEmitted: 4n,
    });
    expect(p.segments.map((s) => s.reason)).toEqual([
      'start',
      'gain-change',
      'unknown-loss',
      'known-loss',
      'seek',
      'seek',
      'retune',
      'known-loss',
    ]);
    expect(p.segments.map((s) => s.segment)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(p.segments[0]?.firstValidSpectrumSample).toBe(8n);
    // a frame after the end event is refused
    expect(code(() => p.push(ones(2, 80n)))).toMatchObject({ code: 'SourceFailed' });
    p.dispose();
    expect(code(() => p.push(ones(2, 80n)))).toMatchObject({ code: 'Disposed' });
  });

  it('the ranking is by strength, in either event order', () => {
    const reasonFor = (events: StreamEvent[], start: bigint): string => {
      const p = mk(Y, yInfo, { backend: backend as BackendId });
      p.push(ones(4, 0n));
      p.push(ones(4, start, events));
      const r = (p.segments[1] as { reason: string }).reason;
      p.dispose();
      return r;
    };
    const seek8: StreamEvent = { kind: 'seek', toSample: 8n, indexAuthoritative: true };
    const retune: StreamEvent = { kind: 'retune', centerFrequencyHz: 5 };
    expect(reasonFor([loss(4n), gain], 8n)).toBe('known-loss');
    expect(reasonFor([gain, loss(4n)], 8n)).toBe('known-loss');
    expect(reasonFor([loss(4n), seek8], 8n)).toBe('seek');
    expect(reasonFor([seek8, loss(4n)], 8n)).toBe('seek');
    expect(reasonFor([seek8, retune], 8n)).toBe('retune');
    expect(reasonFor([retune, seek8], 8n)).toBe('retune');
    expect(reasonFor([retune, unknownLoss], 8n)).toBe('unknown-loss');
    expect(reasonFor([unknownLoss, retune], 8n)).toBe('unknown-loss');
    expect(reasonFor([unknownLoss, loss(4n)], 8n)).toBe('unknown-loss');
    expect(reasonFor([gain, seek8], 8n)).toBe('seek');
  });

  it('counts unknown losses and known losses separately, and an unknown-loss event on a gap counts once', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    p.push(ones(4, 0n));
    p.push(ones(4, 10n, [unknownLoss, unknownLoss]));
    p.push(ones(4, 14n, [loss(0n)]));
    const c = p.manifest().counters;
    expect(c.unknownLossEvents).toBe(2n);
    expect(c.lostSamplesKnown).toBe(0n);
    expect(c.discontinuities).toBe(2n);
    // an inferred loss adds one more
    p.push(ones(4, 40n));
    expect(p.manifest().counters.unknownLossEvents).toBe(3n);
    // a backward jump with no seek is an unknown loss too
    p.push(ones(4, 3n));
    expect(p.manifest().counters).toMatchObject({
      unknownLossEvents: 4n,
      discontinuities: 4n,
      nextSample: 7n,
      firstSample: 0n,
      framesProcessed: 5n,
      samplesProcessed: 20n,
    });
  });

  it('the first frame may carry loss or retune events without being a boundary', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    p.push(ones(4, 100n, [loss(5n)]));
    expect(p.segments).toHaveLength(1);
    expect(p.segments[0]).toMatchObject({ reason: 'start', startSample: 100n, ncoAnchor: 'phase0' });
    expect(p.manifest().counters).toMatchObject({ discontinuities: 0n, firstSample: 100n, nextSample: 104n });
  });

  it('refuses inconsistent events with MalformedFrame and a sample-rate change with ReconfigurationRequired', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    p.push(ones(4, 0n));
    expect(code(() => p.push(ones(4, 8n, [loss(3n)])))).toMatchObject({ code: 'MalformedFrame' });
    expect(code(() => p.push(ones(4, 8n, [{ kind: 'seek', toSample: 9n, indexAuthoritative: true }])))).toMatchObject({
      code: 'MalformedFrame',
    });
    expect(code(() => p.push(ones(4, 4n, [{ kind: 'rate-change', sampleRateHz: 96000 }])))).toMatchObject({
      code: 'ReconfigurationRequired',
    });
    // a refused frame did not move the stream
    expect(p.manifest().counters).toMatchObject({ framesProcessed: 1n, nextSample: 4n, discontinuities: 0n });
  });

  it('an end event on a frame that carries samples is not an end-of-stream marker', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    p.push(ones(4, 0n));
    p.push(ones(4, 4n, [{ kind: 'end' }]));
    expect(p.endReport).toBeNull();
    expect(p.manifest().counters).toMatchObject({ framesProcessed: 2n, nextSample: 8n });
    // an empty frame with two events is not the end marker either
    const q = mk(Y, yInfo, { backend: backend as BackendId });
    q.push(ones(4, 0n));
    expect(code(() => q.push({ data: new Float32Array(0), count: 0, startSample: 4n, events: [{ kind: 'end' }, gain] }))).toMatchObject({
      code: 'MalformedFrame',
    });
    expect(q.endReport).toBeNull();
    expect(q.manifest().counters.framesProcessed).toBe(1n);
    // an empty frame with a single non-end event is no marker
    const r = mk(Y, yInfo, { backend: backend as BackendId });
    r.push(ones(4, 0n));
    expect(code(() => r.push({ data: new Float32Array(0), count: 0, startSample: 4n, events: [gain] }))).toMatchObject({
      code: 'MalformedFrame',
    });
    expect(r.endReport).toBeNull();
  });

  it('averaging reports the complete FFT frames and window samples a boundary or the end discards', () => {
    const g = graph({ taps: [1], dec: 1, size: 4, frames: 2 });
    const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: null };
    const p = mk(g, info, { backend: backend as BackendId });
    // 6 decimated samples = one complete FFT frame and 2 samples of the next, no spectrum yet (needs two frames)
    expect(p.push(ones(6, 0n))).toEqual([]);
    p.push(ones(3, 100n, [unknownLoss]));
    expect(p.segments[1]?.discarded).toEqual({ spectra: 1, fftFrames: 1, windowSamples: 2, inputSamples: 6n });
    expect(p.segments[1]).toMatchObject({ firstOutputSample: 100n, firstValidOutputSample: 100n, centerFrequencyHz: null });
    p.push(endFrame(103n));
    expect(p.endReport).toEqual({ policy: 'discard', discardedFftFrames: 0, discardedWindowSamples: 3, discardedInputSamples: 3n });
  });

  it('small blocks give the same results as one big block', () => {
    const big = mk(Y, yInfo, { backend: backend as BackendId });
    const small = mk(graph({ taps: [0.25, 0.5, 0.25], dec: 2, size: 4, block: 3 }), yInfo, { backend: backend as BackendId });
    const a = big.push(ones(20, 0n));
    const b = small.push(ones(20, 0n));
    expect(b.map(snap)).toEqual(a.map(snap));
    expect(a.map(snap)).toEqual([
      { segment: 0, first: 0n, last: 6n, warmup: true, contiguous: true, centre: 1000 },
      { segment: 0, first: 8n, last: 14n, warmup: false, contiguous: true, centre: 1000 },
    ]);
    for (let k = 0; k < a.length; k++) expect(Array.from(b[k]?.dbfs ?? [])).toEqual(Array.from(a[k]?.dbfs ?? []));
  });

  it('manifest names the backend, the source and the optional fields only when set', () => {
    const p = mk(Y, { ...yInfo, label: 'rig' }, { backend: backend as BackendId, inputSha256: 'ab'.repeat(32) });
    const m = p.manifest();
    expect(m.schema).toBe('rftk-dsp-run/1');
    expect(m.backend.id).toBe(backend);
    expect(m.backend.selection.requested).toBe(backend);
    expect(m.source).toEqual({ label: 'rig', format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: 1000, inputSha256: 'ab'.repeat(32) });
    expect(m.calibration).toEqual({ state: 'uncalibrated' });
    expect(m.counters).toMatchObject({ framesProcessed: 0n, samplesProcessed: 0n, firstSample: null, nextSample: null });
    const bare = mk(Y, yInfo, { backend: backend as BackendId }).manifest();
    expect(bare.source).toEqual({ format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: 1000 });
    expect('label' in bare.source).toBe(false);
    expect('inputSha256' in bare.source).toBe(false);
    if (backend !== 'ts') expect(p.ncoPhaseCycles).toBe(0);
  });

  it('release() is called once per frame, on success and on failure', () => {
    const p = mk(Y, yInfo, { backend: backend as BackendId });
    let released = 0;
    const f = (start: bigint, events?: StreamEvent[]): IqFrame => ({ ...ones(4, start, events), release: () => void released++ });
    p.push(f(0n));
    expect(released).toBe(1);
    expect(code(() => p.push(f(9n, [{ kind: 'rate-change', sampleRateHz: 1 }])))).not.toBeNull();
    expect(released).toBe(2);
    p.push(endFrame(4n));
    p.dispose();
    expect(code(() => p.push(f(4n)))).toMatchObject({ code: 'Disposed' });
    expect(released).toBe(3);
  });
});

describe.each(BACKENDS)('NCO phase after a boundary on %s', (backend) => {
  // fs 48 kHz, mix 3 kHz => step 1/16 cycle per sample; taps [1], D = 1, so the decimated stream is exp(j 2 pi k / 16) for the k-th NCO index.
  const Z = graph({ mix: 3000, taps: [1], dec: 1, size: 2 });
  const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: null };
  const expectIdx = (got: Float32Array, idx: number[]): void => {
    expect(got.length).toBe(2 * idx.length);
    idx.forEach((k, i) => {
      expect(got[2 * i]).toBeCloseTo(Math.cos((2 * Math.PI * k) / 16), 6);
      expect(got[2 * i + 1]).toBeCloseTo(Math.sin((2 * Math.PI * k) / 16), 6);
    });
  };
  it('index-anchored boundaries continue the phase from the anchor, re-anchoring boundaries restart it', () => {
    const p = mk(Z, info, { backend: backend as BackendId, captureDecimated: true });
    p.push(ones(2, 10n)); // anchor 10: phase indices 0,1
    p.push(ones(3, 15n, [gain])); // 15 - 10 = 5: phase indices 5,6,7
    p.push(ones(2, 18n, [unknownLoss])); // re-anchor at 18: phase indices 0,1
    p.push(ones(2, 25n, [{ kind: 'seek', toSample: 25n, indexAuthoritative: true }])); // 25 - 18 = 7: indices 7,8
    p.push(ones(2, 27n, [{ kind: 'retune', centerFrequencyHz: 1 }])); // retune re-anchors at 27: indices 0,1
    p.push(ones(1, 40n)); // inferred unknown loss re-anchors: index 0
    expectIdx(p.decimated, [0, 1, 5, 6, 7, 0, 1, 7, 8, 0, 1, 0]);
  });
  it('very large indices stay exact (the phase is not a floating accumulation)', () => {
    const p = mk(Z, info, { backend: backend as BackendId, captureDecimated: true });
    p.push(ones(1, 0n));
    // 2^40 + 3 samples after the anchor; 2^40 is a multiple of 16, so the phase index is 3
    p.push(ones(1, (1n << 40n) + 3n, [{ kind: 'seek', toSample: (1n << 40n) + 3n, indexAuthoritative: true }]));
    expectIdx(p.decimated, [0, 3]);
  });
});
