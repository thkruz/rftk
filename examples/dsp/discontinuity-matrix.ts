/**
 * The discontinuity matrix (conformance/dsp/discontinuity-cases.json, expectations from conformance/dsp/discontinuity.py plus the
 * hand-derived rows of packages/iq-sources/test/discontinuity.test.ts) run through `Pipeline` on one named backend. The same check
 * ids run on every backend, so a result JSON per backend has the same denominator. Expected values come from the case file only.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type BackendId,
  type DspError,
  type GraphSpec,
  type IqFrame,
  type IqStreamInfo,
  parseJson,
  type StreamEvent,
} from '@rftk/dsp-types';
import { Pipeline } from '../../packages/dsp/src/index.js';

type Big = bigint | number;
interface Case {
  id: string;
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
}>(readFileSync(fileURLToPath(new URL('../../conformance/dsp/discontinuity-cases.json', import.meta.url)), 'utf8'));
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

export interface MatrixCheck {
  id: string;
  pass: boolean;
  detail: string;
}
export interface MatrixResult {
  backend: BackendId;
  passed: number;
  failed: number;
  missing: number;
  total: number;
  checks: MatrixCheck[];
  missingIds: string[];
}

const N_COUNTERS = 'counters match: loss known and unknown, discontinuities, index range';
const N_SEGMENTS = 'segments: one per boundary, anchoring, first output, first valid output and discards';
const N_SPECTRA = 'spectra: only whole in-segment windows, power, warmup flag and the centre they were measured at';
const N_DECIMATED = 'decimated samples equal the model: NCO phase is index-anchored or re-anchored exactly as the rules say';
const N_END = 'end: the declared partial-frame policy discards the unfinished window and counts it';
const N_FILE = 'the case file has both the small and the beyond-2^53 variants';

class Fail extends Error {}
const eq = (what: string, got: unknown, want: unknown): void => {
  if (typeof got === 'bigint' || typeof want === 'bigint' ? got !== want : JSON.stringify(got) !== JSON.stringify(want))
    throw new Fail(`${what}: got ${String(got)}, want ${String(want)}`);
};

const small = spec(1, 'rect');
const mkFrame = (n: number, start: bigint, events?: StreamEvent[]): IqFrame => ({
  data: new Int16Array(2 * n).fill(1000),
  count: n,
  startSample: start,
  ...(events ? { events } : {}),
});

/** Expected check ids of the whole matrix; independent of any backend. */
export function expectedIds(): string[] {
  const ids = [N_FILE];
  for (const c of file.cases)
    for (const n of [N_COUNTERS, N_SEGMENTS, N_SPECTRA, N_DECIMATED, ...(c.end !== null ? [N_END] : [])]) ids.push(`${c.id} :: ${n}`);
  return [...ids, ...HAND];
}
const HAND = [
  'hand :: seek backward: new epoch, loss counters stay zero, index recomputed',
  'hand :: a backward index jump with no seek event is an inferred unknown loss, not a negative loss',
  'hand :: a seek whose toSample disagrees with the frame is malformed and leaves state untouched',
  'hand :: a known loss count that disagrees with the index is rejected',
  'hand :: rate change requires reconfiguration and the old pipeline keeps the old rate',
  'hand :: retune plus overflow at one boundary: one reset, both events kept, centre relabelled',
];

export function runMatrix(backend: BackendId): MatrixResult {
  const checks: MatrixCheck[] = [];
  const check = (id: string, f: () => void): void => {
    try {
      f();
      checks.push({ id, pass: true, detail: '' });
    } catch (e) {
      checks.push({ id, pass: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };
  check(N_FILE, () => {
    eq('cases', file.cases.length, 38);
    if (!file.cases.some((c) => B(c.frames[0]!.start) > 2n ** 60n)) throw new Fail('no start index above 2^60');
    if (!file.cases.some((c) => c.frames.some((f) => f.events.some((e) => e.kind === 'loss' && B(e.lostSamples as Big) > 2n ** 53n))))
      throw new Fail('no loss above 2^53');
  });
  for (const c of file.cases) {
    let p: Pipeline | undefined;
    let spectra: ReturnType<Pipeline['push']> = [];
    let runError = '';
    try {
      p = new Pipeline(spec(c.avg, c.window), info, { backend, captureDecimated: true });
      spectra = c.frames.flatMap((f) => p!.push(frameOf(f)));
      if (c.end !== null) p.push(endFrame(B(c.counters.nextSample)));
    } catch (e) {
      runError = e instanceof Error ? e.message : String(e);
    }
    const run = (name: string, f: (p: Pipeline) => void): void => {
      check(`${c.id} :: ${name}`, () => {
        if (!p || runError) throw new Fail(`run failed: ${runError}`);
        f(p);
      });
    };
    run(N_COUNTERS, (p) => {
      const m = p.manifest().counters;
      for (const k of [
        'discontinuities',
        'lostSamplesKnown',
        'unknownLossEvents',
        'samplesProcessed',
        'firstSample',
        'nextSample',
        'spectraEmitted',
      ] as const)
        eq(k, m[k], B(c.counters[k]));
    });
    run(N_SEGMENTS, (p) => {
      eq('segment count', p.segments.length, c.segments.length);
      c.segments.forEach((e, i) => {
        const s = p.segments[i]!;
        eq(`seg${i}.segment`, s.segment, e.segment);
        eq(`seg${i}.start`, s.startSample, B(e.startSample));
        eq(`seg${i}.anchor`, s.ncoAnchor, e.ncoAnchor);
        eq(`seg${i}.centre`, s.centerFrequencyHz, e.centre);
        eq(`seg${i}.firstOutput`, s.firstOutputSample, B(e.firstOutputSample));
        eq(`seg${i}.firstValidOutput`, s.firstValidOutputSample, B(e.firstValidOutputSample));
        eq(
          `seg${i}.firstValidSpectrum`,
          s.firstValidSpectrumSample,
          e.firstValidSpectrumSample === null ? null : B(e.firstValidSpectrumSample),
        );
        eq(`seg${i}.discarded.spectra`, s.discarded.spectra, e.discarded.spectra);
        eq(`seg${i}.discarded.fftFrames`, s.discarded.fftFrames, e.discarded.fftFrames);
        eq(`seg${i}.discarded.windowSamples`, s.discarded.windowSamples, e.discarded.windowSamples);
        eq(`seg${i}.discarded.inputSamples`, s.discarded.inputSamples, B(e.discarded.inputSamples));
        eq(
          `seg${i}.eventKinds`,
          s.events.map((x) => x.kind),
          e.eventKinds,
        );
      });
    });
    run(N_SPECTRA, (p) => {
      eq('spectrum count', spectra.length, c.spectra.length);
      c.spectra.forEach((e, i) => {
        const s = spectra[i]!;
        eq(`sp${i}.segment`, s.segment, e.segment);
        eq(`sp${i}.first`, s.firstSample, B(e.first));
        eq(`sp${i}.last`, s.lastSample, B(e.last));
        eq(`sp${i}.warmup`, s.warmup, e.warmup);
        eq(`sp${i}.centre`, s.centerFrequencyHz, e.centre);
        const peak = Math.max(...e.power);
        for (let k = 0; k < e.power.length; k++) {
          const lin = 10 ** (s.dbfs[k]! / 10);
          if (!(Math.abs(lin - e.power[k]!) <= 2e-5 * peak + 1e-12)) throw new Fail(`sp${i} bin ${k}: power ${lin}, want ${e.power[k]}`);
        }
      });
      for (const s of spectra) {
        const seg = p.segments[s.segment]!;
        if (!(s.firstSample >= seg.startSample)) throw new Fail('a spectrum starts before its own segment');
        const next = p.segments[s.segment + 1];
        if (next && !(s.lastSample < next.startSample || next.startSample < seg.startSample)) throw new Fail('a spectrum spans a boundary');
      }
    });
    run(N_DECIMATED, (p) => {
      const got = p.decimated;
      eq('decimated length', got.length, 2 * c.decimated.length);
      c.decimated.forEach(([re, im], i) => {
        if (!(Math.abs(got[2 * i]! - re) < 2e-6 && Math.abs(got[2 * i + 1]! - im) < 2e-6))
          throw new Fail(`decimated ${i}: (${got[2 * i]}, ${got[2 * i + 1]}) want (${re}, ${im})`);
      });
    });
    if (c.end !== null) {
      const e = c.end;
      run(N_END, (p) => {
        const r = p.endReport;
        if (!r) throw new Fail('no end report');
        eq('policy', r.policy, 'discard');
        eq('fftFrames', r.discardedFftFrames, e.fftFrames);
        eq('windowSamples', r.discardedWindowSamples, e.windowSamples);
        eq('inputSamples', r.discardedInputSamples, B(e.inputSamples));
      });
    }
    p?.dispose();
  }

  const mk = (s: GraphSpec = small): Pipeline => new Pipeline(s, info, { backend });
  check(HAND[0]!, () => {
    const p = mk();
    p.push(mkFrame(100, 1000n));
    p.push(mkFrame(100, 50n, [{ kind: 'seek', toSample: 50n, indexAuthoritative: true }]));
    const c = p.manifest().counters;
    eq('lostSamplesKnown', c.lostSamplesKnown, 0n);
    eq('unknownLossEvents', c.unknownLossEvents, 0n);
    eq('discontinuities', c.discontinuities, 1n);
    eq('nextSample', c.nextSample, 150n);
    eq(
      'reasons',
      p.segments.map((s) => s.reason),
      ['start', 'seek'],
    );
    p.dispose();
  });
  check(HAND[1]!, () => {
    const p = mk();
    p.push(mkFrame(100, 1000n));
    p.push(mkFrame(100, 50n));
    const c = p.manifest().counters;
    eq('lostSamplesKnown', c.lostSamplesKnown, 0n);
    eq('unknownLossEvents', c.unknownLossEvents, 1n);
    p.dispose();
  });
  const throws = (f: () => void, re: RegExp): void => {
    try {
      f();
    } catch (e) {
      if (!re.test((e as Error).message)) throw new Fail(`threw '${(e as Error).message}', want ${re}`);
      return;
    }
    throw new Fail('did not throw');
  };
  check(HAND[2]!, () => {
    const p = mk();
    p.push(mkFrame(10, 0n));
    throws(() => p.push(mkFrame(10, 0n, [{ kind: 'seek', toSample: 5n, indexAuthoritative: true }])), /seek (toSample|to_sample)/);
    eq('framesProcessed', p.manifest().counters.framesProcessed, 1n);
    p.dispose();
  });
  check(HAND[3]!, () => {
    const p = mk();
    p.push(mkFrame(10, 0n));
    throws(() => p.push(mkFrame(10, 30n, [{ kind: 'loss', count: 'known', lostSamples: 5n, cause: 'file-gap' }])), /known loss count/);
    p.dispose();
  });
  check(HAND[4]!, () => {
    const p = mk();
    p.push(mkFrame(10, 0n));
    let code = '';
    try {
      p.push(mkFrame(10, 10n, [{ kind: 'rate-change', sampleRateHz: 96000 }]));
    } catch (e) {
      code = (e as DspError).code;
    }
    eq('code', code, 'ReconfigurationRequired');
    const c = p.manifest().counters;
    eq('framesProcessed', c.framesProcessed, 1n);
    eq('nextSample', c.nextSample, 10n);
    eq('rate', p.manifest().source.sampleRateHz, 48000);
    p.push(mkFrame(10, 10n));
    eq('discontinuities', p.manifest().counters.discontinuities, 0n);
    p.dispose();
  });
  check(HAND[5]!, () => {
    const p = mk(spec(2, 'rect'));
    const before = p.push(mkFrame(30, 0n));
    const after = p.push(
      mkFrame(60, 40n, [
        { kind: 'loss', count: 'known', lostSamples: 10n, cause: 'overrun' },
        { kind: 'retune', centerFrequencyHz: 101e6 },
      ]),
    );
    eq('before', before.length, 0);
    eq('segments', p.segments.length, 2);
    eq(
      'events',
      p.segments[1]!.events.map((e) => e.kind),
      ['loss', 'retune'],
    );
    eq('anchor', p.segments[1]!.ncoAnchor, 'phase0');
    eq('discontinuities', p.manifest().counters.discontinuities, 1n);
    eq('after', after.length, 1);
    if (!after.every((s) => s.centerFrequencyHz === 101e6 && s.segment === 1)) throw new Fail('centre or segment wrong');
    p.dispose();
  });

  const want = expectedIds();
  const have = new Set(checks.map((c) => c.id));
  const missingIds = want.filter((id) => !have.has(id));
  const passed = checks.filter((c) => c.pass && want.includes(c.id)).length;
  return {
    backend,
    passed,
    failed: checks.filter((c) => !c.pass).length,
    missing: missingIds.length,
    total: want.length,
    checks,
    missingIds,
  };
}
