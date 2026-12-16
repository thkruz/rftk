/**
 * Runs the shared fixture (conformance/dsp/phase1-cases.json, the same file the Rust runner reads) through the TS backend.
 * Expectations come from conformance/dsp/generate.py (numpy float64 + mpmath); nothing is derived from rftk output.
 */
import { readFileSync } from 'node:fs';
import type { GraphSpec, IqFormat, IqFrame } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { convertIq, Pipeline } from '../src/index.js';

const fx = JSON.parse(readFileSync(new URL('../../../conformance/dsp/phase1-cases.json', import.meta.url), 'utf8'));
const P = fx.params;
const T = fx.tolerances;

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const f64s = (hex: string) => {
  const b = bytes(hex);
  return new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8);
};
const wire = (fmt: IqFormat, hex: string) => {
  const b = bytes(hex);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  return fmt === 'cf32'
    ? new Float32Array(ab)
    : fmt === 'cs16'
      ? new Int16Array(ab)
      : fmt === 'cs8'
        ? new Int8Array(ab)
        : new Uint8Array(ab);
};

function graph(c: { mixHz: number; window: string }): GraphSpec {
  return {
    schema: 'rftk-dsp-graph/1',
    blocks: [
      { id: 'cv', kind: 'convert' },
      { id: 'mix', kind: 'nco-mix', freqHz: c.mixHz },
      { id: 'lp', kind: 'fir', taps: P.taps, decimation: P.decimation },
      {
        id: 'sp',
        kind: 'spectrum',
        size: P.fftSize,
        window: c.window as 'hann',
        averaging: { mode: 'linear', frames: P.averages },
        detector: 'power-average',
      },
    ],
    edges: [
      { from: 'cv.out', to: 'mix.in' },
      { from: 'mix.out', to: 'lp.in' },
      { from: 'lp.out', to: 'sp.in' },
    ],
    outputs: ['sp'],
  };
}

// biome-ignore lint/suspicious/noExplicitAny: c is a case from the untyped JSON fixture
function runPlan(c: any, plan: number[]) {
  const fmt = c.format as IqFormat;
  const data = wire(fmt, c.inputHex);
  const pipe = new Pipeline(
    graph(c),
    { format: fmt, sampleRateHz: P.sampleRateHz, centerFrequencyHz: null },
    { backend: 'ts', captureDecimated: true },
  );
  let off = 0;
  let start = BigInt(c.startSample);
  const outs = [];
  for (const n of plan) {
    const frame: IqFrame = { data: data.subarray(2 * off, 2 * (off + n)) as IqFrame['data'], count: n, startSample: start };
    outs.push(...pipe.push(frame));
    off += n;
    start += BigInt(n);
  }
  return { pipe, outs, dec: pipe.decimated };
}

describe('conversion tables (rails, zero/midpoint, clipping, every 8-bit code)', () => {
  for (const [name, tables] of [
    ['formats', fx.formats],
    ['allCodes', fx.allCodes],
  ] as const) {
    for (const fmt of Object.keys(tables) as IqFormat[]) {
      it(`${name} ${fmt} decodes exactly to the independent expectation`, () => {
        const t = tables[fmt];
        const src = wire(fmt, t.codesHex);
        const out = new Float32Array(src.length);
        convertIq(fmt, src, out);
        const exp: number[] = t.decodedF64;
        expect(out.length).toBe(exp.length);
        const bad = Array.from(out).filter((v, i) => v !== Math.fround(exp[i] as number));
        expect(bad).toEqual([]);
      });
    }
  }
  it('rails: cs8 -1 exact, +127/128 one code short; cu8 code 0 is -1 and 255 is +1', () => {
    const o = new Float32Array(2);
    convertIq('cs8', Int8Array.from([-128, 127]), o);
    expect(Array.from(o)).toEqual([-1, 127 / 128]);
    convertIq('cu8', Uint8Array.from([0, 255]), o);
    expect(Array.from(o)).toEqual([-1, 1]);
    convertIq('cs16', Int16Array.from([-32768, 32767]), o);
    expect(Array.from(o)).toEqual([-1, 32767 / 32768]);
  });
});

describe('conversion to spectrum, ts backend vs numpy', () => {
  for (const c of fx.cases) {
    const e = c.expect;
    const expDec = f64s(e.decimatedF64Hex);
    const expDb: number[] = e.dbfs;
    const runs: Record<string, ReturnType<typeof runPlan>> = {};
    for (const pname of ['single', 'irregular', 'small']) {
      describe(`${c.id} [${pname}]`, () => {
        // biome-ignore lint/suspicious/noAssignInExpressions: lazy memoisation of the shared run; rewriting would change test structure
        const r = (runs[pname] ??= runPlan(c, fx.chunkPlans[pname]));
        const o = r.outs[0]!;
        it('emits exactly one spectrum frame with the right counts and sample range', () => {
          expect(r.outs.length).toBe(1);
          expect(r.dec.length).toBe(expDec.length);
          expect(o.framesAveraged).toBe(e.framesAveraged);
          expect(o.firstSample).toBe(BigInt(e.firstSample));
          expect(o.lastSample).toBe(BigInt(e.lastSample));
          expect(o.sampleRateHz).toBe(P.outputRateHz);
          expect(o.binWidthHz).toBe(P.binWidthHz);
          expect(o.contiguous).toBe(true);
        });
        it('decimated IQ matches numpy (mixer sign, filter phase, decimation phase)', () => {
          let max = 0;
          for (let i = 0; i < expDec.length; i++) max = Math.max(max, Math.abs((r.dec[i] as number) - (expDec[i] as number)));
          expect(max).toBeLessThanOrEqual(T.decimatedAbs);
        });
        it('peak bin, peak level and every bin above the floor match numpy; sub-floor bins stay below the ceiling', () => {
          const db = o.dbfs;
          let pk = 0;
          for (let i = 1; i < db.length; i++) if ((db[i] as number) > (db[pk] as number)) pk = i;
          expect(pk).toBe(e.peakBin);
          expect(Math.abs((db[pk] as number) - e.peakDbfs)).toBeLessThanOrEqual(T.dbfsAbs);
          const viol: string[] = [];
          for (let i = 0; i < db.length; i++) {
            const x = db[i] as number;
            const w = expDb[i] as number;
            if (w > T.dbfsCompareAbove ? Math.abs(x - w) > T.dbfsAbs : x > T.dbfsBelowCeiling) viol.push(`bin ${i}: ${x} vs ${w}`);
          }
          expect(viol).toEqual([]);
        });
        it('NCO phase matches frac(n*f) within 1e-9 cycles', () => {
          expect(Math.abs(r.pipe.ncoPhaseCycles - e.finalNcoPhaseCycles)).toBeLessThanOrEqual(T.ncoPhaseAbs);
        });
        if (e.analytic) {
          it('closed-form bin (and level when bin-centred)', () => {
            const db = o.dbfs;
            let pk = 0;
            for (let i = 1; i < db.length; i++) if ((db[i] as number) > (db[pk] as number)) pk = i;
            expect(pk).toBe(e.analytic.bin);
            if (e.analytic.dbfs !== undefined) expect(Math.abs((db[pk] as number) - e.analytic.dbfs)).toBeLessThanOrEqual(T.analyticAbsDb);
          });
        }
        if (pname !== 'single') {
          it('is bit-identical to the single-block run (chunk invariance)', () => {
            // biome-ignore lint/suspicious/noAssignInExpressions: lazy memoisation of the shared run; rewriting would change test structure
            const s = (runs.single ??= runPlan(c, fx.chunkPlans.single));
            expect(Array.from(r.dec, (v) => Math.fround(v))).toEqual(Array.from(s.dec));
            expect(Array.from(o.dbfs)).toEqual(Array.from(s.outs[0]!.dbfs));
            expect(r.pipe.ncoPhaseCycles).toBe(s.pipe.ncoPhaseCycles);
            expect(r.pipe.manifest().counters.samplesProcessed).toBe(s.pipe.manifest().counters.samplesProcessed);
          });
        }
      });
    }
  }
});

describe('high-precision FIR (f64 accumulation)', () => {
  it('matches numpy to f32 output rounding on the first case', () => {
    const c = fx.cases[0];
    const g = graph(c);
    (g.blocks[2] as { precision?: string }).precision = 'high';
    const data = wire(c.format, c.inputHex) as Float32Array;
    const pipe = new Pipeline(
      g,
      { format: c.format, sampleRateHz: P.sampleRateHz, centerFrequencyHz: null },
      { backend: 'ts', captureDecimated: true },
    );
    pipe.push({ data, count: data.length / 2, startSample: BigInt(c.startSample) });
    const exp = f64s(c.expect.decimatedF64Hex);
    let max = 0;
    pipe.decimated.forEach((v, i) => {
      max = Math.max(max, Math.abs(v - (exp[i] as number)));
    });
    expect(max).toBeLessThanOrEqual(1e-7);
  });
});
