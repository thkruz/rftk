/**
 * Discontinuity matrix, driven end to end through the phase 1 TypeScript pipeline. Every expected value comes from
 * conformance/dsp/discontinuity.py (a Python model of API.md 2.4 in exact Fraction arithmetic) or from a hand derivation in
 * this file; nothing is taken from rftk output.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pipeline } from '@rftk/dsp';
import { type DspError, type GraphSpec, type IqFrame, type IqStreamInfo, parseJson, type StreamEvent } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';

type Big = bigint | number;
interface Case {
  id: string;
  title: string;
  avg: number;
  window: 'hann' | 'rect';
  end: { fftFrames: number; windowSamples: number; inputSamples: Big } | null;
  frames: Array<{ start: Big; count: number; events: Array<Record<string, unknown>>; data: number[] }>;
  segments: Array<{
    segment: number;
    startSample: Big;
    ncoAnchor: string;
    centre: number | null;
    firstOutputSample: Big;
    firstValidOutputSample: Big;
    firstValidSpectrumSample: Big | null;
    discarded: { spectra: number; fftFrames: number; windowSamples: number; inputSamples: Big };
    eventKinds: string[];
  }>;
  spectra: Array<{ segment: number; first: Big; last: Big; warmup: boolean; centre: number | null; power: number[] }>;
  decimated: Array<[number, number]>;
  counters: Record<string, Big | null>;
}
const file = parseJson<{
  graph: {
    format: 'cs16';
    sampleRateHz: number;
    centerFrequencyHz: number;
    mixHz: number;
    phaseRad: number;
    taps: number[];
    decimation: number;
    fftSize: number;
  };
  cases: Case[];
}>(readFileSync(fileURLToPath(new URL('../../../conformance/dsp/discontinuity-cases.json', import.meta.url)), 'utf8'));
const g = file.graph;
const B = (v: Big | null | undefined): bigint => BigInt(v as Big);

const info: IqStreamInfo = { format: g.format, sampleRateHz: g.sampleRateHz, centerFrequencyHz: g.centerFrequencyHz };
const spec = (avg: number, window: 'hann' | 'rect'): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: g.mixHz, phaseRad: g.phaseRad },
    { id: 'lp', kind: 'fir', taps: g.taps, decimation: g.decimation, precision: 'high' },
    { id: 'sp', kind: 'spectrum', size: g.fftSize, window, averaging: { mode: 'linear', frames: avg }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'mix.in' },
    { from: 'mix.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
});

const toEvent = (e: Record<string, unknown>): StreamEvent => {
  if (e.kind === 'loss' && e.count === 'known')
    return { kind: 'loss', count: 'known', lostSamples: B(e.lostSamples as Big), cause: e.cause as 'file-gap' };
  if (e.kind === 'loss') return { kind: 'loss', count: 'unknown', cause: e.cause as 'usb-drop' };
  if (e.kind === 'seek') return { kind: 'seek', toSample: B(e.toSample as Big), indexAuthoritative: e.indexAuthoritative as boolean };
  if (e.kind === 'retune') return { kind: 'retune', centerFrequencyHz: e.centerFrequencyHz as number | null };
  return e as unknown as StreamEvent;
};
const frameOf = (f: Case['frames'][number]): IqFrame => ({
  data: Int16Array.from(f.data),
  count: f.count,
  startSample: B(f.start),
  ...(f.events.length ? { events: f.events.map(toEvent) } : {}),
});
const endFrame = (at: bigint): IqFrame => ({ data: new Int16Array(0), count: 0, startSample: at, events: [{ kind: 'end' }] });

function run(c: Case) {
  const p = new Pipeline(spec(c.avg, c.window), info, { backend: 'ts', captureDecimated: true });
  const spectra = c.frames.flatMap((f) => p.push(frameOf(f)));
  if (c.end !== null) p.push(endFrame(B(c.counters.nextSample)));
  return { p, spectra };
}

describe('discontinuity matrix against the Python model', () => {
  it('the case file has both the small and the beyond-2^53 variants', () => {
    expect(file.cases.length).toBe(38);
    expect(file.cases.some((c) => B(c.frames[0]!.start) > 2n ** 60n)).toBe(true);
    expect(
      file.cases.some((c) => c.frames.some((f) => f.events.some((e) => e.kind === 'loss' && B(e.lostSamples as Big) > 2n ** 53n))),
    ).toBe(true);
  });

  for (const c of file.cases) {
    describe(c.id, () => {
      const { p, spectra } = run(c);
      const m = p.manifest().counters;

      it('counters match: loss known and unknown, discontinuities, index range', () => {
        expect(m.discontinuities).toBe(B(c.counters.discontinuities));
        expect(m.lostSamplesKnown).toBe(B(c.counters.lostSamplesKnown));
        expect(m.unknownLossEvents).toBe(B(c.counters.unknownLossEvents));
        expect(m.samplesProcessed).toBe(B(c.counters.samplesProcessed));
        expect(m.firstSample).toBe(B(c.counters.firstSample));
        expect(m.nextSample).toBe(B(c.counters.nextSample));
        expect(m.spectraEmitted).toBe(B(c.counters.spectraEmitted));
      });

      it('segments: one per boundary, anchoring, first output, first valid output and discards', () => {
        expect(p.segments.length).toBe(c.segments.length);
        c.segments.forEach((e, i) => {
          const s = p.segments[i]!;
          expect(s.segment).toBe(e.segment);
          expect(s.startSample).toBe(B(e.startSample));
          expect(s.ncoAnchor).toBe(e.ncoAnchor);
          expect(s.centerFrequencyHz).toBe(e.centre);
          expect(s.firstOutputSample).toBe(B(e.firstOutputSample));
          expect(s.firstValidOutputSample).toBe(B(e.firstValidOutputSample));
          expect(s.firstValidSpectrumSample).toEqual(e.firstValidSpectrumSample === null ? null : B(e.firstValidSpectrumSample));
          expect(s.discarded.spectra).toBe(e.discarded.spectra);
          expect(s.discarded.fftFrames).toBe(e.discarded.fftFrames);
          expect(s.discarded.windowSamples).toBe(e.discarded.windowSamples);
          expect(s.discarded.inputSamples).toBe(B(e.discarded.inputSamples));
          expect(s.events.map((x) => x.kind)).toEqual(e.eventKinds);
        });
      });

      it('spectra: only whole in-segment windows, power, warmup flag and the centre they were measured at', () => {
        expect(spectra.length).toBe(c.spectra.length);
        c.spectra.forEach((e, i) => {
          const s = spectra[i]!;
          expect(s.segment).toBe(e.segment);
          expect(s.firstSample).toBe(B(e.first));
          expect(s.lastSample).toBe(B(e.last));
          expect(s.warmup).toBe(e.warmup);
          expect(s.centerFrequencyHz).toBe(e.centre);
          const peak = Math.max(...e.power);
          for (let k = 0; k < e.power.length; k++) {
            const lin = 10 ** (s.dbfs[k]! / 10);
            expect(Math.abs(lin - e.power[k]!)).toBeLessThanOrEqual(2e-5 * peak + 1e-12);
          }
        });
        // No spectrum spans a boundary: a spectrum's samples all lie inside its own segment.
        for (const s of spectra) {
          const seg = p.segments[s.segment]!;
          expect(s.firstSample >= seg.startSample).toBe(true);
          const next = p.segments[s.segment + 1];
          if (next) expect(s.lastSample < next.startSample || next.startSample < seg.startSample).toBe(true);
        }
      });

      it('decimated samples equal the model: NCO phase is index-anchored or re-anchored exactly as the rules say', () => {
        const got = p.decimated;
        expect(got.length).toBe(2 * c.decimated.length);
        c.decimated.forEach(([re, im], i) => {
          expect(Math.abs(got[2 * i]! - re)).toBeLessThan(2e-6);
          expect(Math.abs(got[2 * i + 1]! - im)).toBeLessThan(2e-6);
        });
      });

      if (c.end !== null) {
        it('end: the declared partial-frame policy discards the unfinished window and counts it', () => {
          const e = c.end!;
          const r = p.endReport!;
          expect(r.policy).toBe('discard');
          expect(r.discardedFftFrames).toBe(e.fftFrames);
          expect(r.discardedWindowSamples).toBe(e.windowSamples);
          expect(r.discardedInputSamples).toBe(B(e.inputSamples));
        });
      }
    });
  }
});

// ---- hand-derived cases ------------------------------------------------------------------------------------------------
const small = spec(1, 'rect');
const mkFrame = (n: number, start: bigint, events?: StreamEvent[]): IqFrame => ({
  data: new Int16Array(2 * n).fill(1000),
  count: n,
  startSample: start,
  ...(events ? { events } : {}),
});

describe('named hand-derived matrix rows', () => {
  it('seek backward: new epoch, loss counters stay zero (no negative loss), index is recomputed', () => {
    const p = new Pipeline(small, info, { backend: 'ts' });
    p.push(mkFrame(100, 1000n));
    p.push(mkFrame(100, 50n, [{ kind: 'seek', toSample: 50n, indexAuthoritative: true }]));
    const c = p.manifest().counters;
    expect(c.lostSamplesKnown).toBe(0n);
    expect(c.unknownLossEvents).toBe(0n);
    expect(c.discontinuities).toBe(1n);
    expect(c.nextSample).toBe(150n);
    expect(p.segments.map((s) => s.reason)).toEqual(['start', 'seek']);
  });

  it('a backward index jump with no seek event is an inferred unknown loss, not a negative loss', () => {
    const p = new Pipeline(small, info, { backend: 'ts' });
    p.push(mkFrame(100, 1000n));
    p.push(mkFrame(100, 50n));
    const c = p.manifest().counters;
    expect(c.lostSamplesKnown).toBe(0n);
    expect(c.unknownLossEvents).toBe(1n);
  });

  it('a seek whose toSample disagrees with the frame is malformed and leaves state untouched', () => {
    const p = new Pipeline(small, info, { backend: 'ts' });
    p.push(mkFrame(10, 0n));
    expect(() => p.push(mkFrame(10, 0n, [{ kind: 'seek', toSample: 5n, indexAuthoritative: true }]))).toThrow(/seek toSample/);
    expect(p.manifest().counters.framesProcessed).toBe(1n);
  });

  it('a known loss count that disagrees with the index is rejected rather than silently advancing the NCO', () => {
    const p = new Pipeline(small, info, { backend: 'ts' });
    p.push(mkFrame(10, 0n));
    expect(() => p.push(mkFrame(10, 30n, [{ kind: 'loss', count: 'known', lostSamples: 5n, cause: 'file-gap' }]))).toThrow(
      /known loss count/,
    );
  });

  it('rate change requires reconfiguration, leaves buffered state alone and the old pipeline keeps the old rate', () => {
    const p = new Pipeline(small, info, { backend: 'ts' });
    p.push(mkFrame(10, 0n));
    let code = '';
    try {
      p.push(mkFrame(10, 10n, [{ kind: 'rate-change', sampleRateHz: 96000 }]));
    } catch (e) {
      code = (e as DspError).code;
    }
    expect(code).toBe('ReconfigurationRequired');
    const c = p.manifest().counters;
    expect(c.framesProcessed).toBe(1n);
    expect(c.nextSample).toBe(10n);
    expect(p.manifest().source.sampleRateHz).toBe(48000);
    p.push(mkFrame(10, 10n)); // the same frame without the event continues seamlessly
    expect(p.manifest().counters.discontinuities).toBe(0n);
  });

  it('retune plus overflow at one boundary: one reset, both events kept, centre relabelled, no blend across centres', () => {
    const p = new Pipeline(spec(2, 'rect'), info, { backend: 'ts' });
    // 8-point FFT, decimation 3, average of 2: a spectrum needs 48 input samples. 30 before the boundary, 60 after.
    const before = p.push(mkFrame(30, 0n));
    const after = p.push(
      mkFrame(60, 40n, [
        { kind: 'loss', count: 'known', lostSamples: 10n, cause: 'overrun' },
        { kind: 'retune', centerFrequencyHz: 101e6 },
      ]),
    );
    expect(before).toEqual([]);
    expect(p.segments.length).toBe(2);
    expect(p.segments[1]!.events.map((e) => e.kind)).toEqual(['loss', 'retune']);
    expect(p.segments[1]!.ncoAnchor).toBe('phase0'); // the conservative reading: [loss(known), retune] re-anchors
    expect(p.manifest().counters.discontinuities).toBe(1n);
    expect(after.length).toBe(1);
    expect(after.every((s) => s.centerFrequencyHz === 101e6 && s.segment === 1)).toBe(true);
  });
});
