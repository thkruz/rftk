import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { estimateTones, packEstimate, unpackEstimate } from '../src/estimator.js';

interface Vec {
  id: string;
  n: number;
  count: number;
  iq: number[];
  truthCyclesPerSample: number[];
  truthTolCyclesPerSample: number[];
  specFreqsCyclesPerSample: number[];
  specAmpRe: number[];
  specAmpIm: number[];
  amps: number[];
}
const doc = JSON.parse(readFileSync(new URL('./vectors/estimator-vectors.json', import.meta.url), 'utf8')) as { cases: Vec[] };

describe('joint-ml estimator against the independent numpy sweep vectors', () => {
  for (const v of doc.cases) {
    const r = estimateTones(Float32Array.from(v.iq), v.count);
    it(`${v.id}: within 5 sigma of the generating frequency`, () => {
      expect(r.estimator).toBe('joint-ml');
      expect(r.converged).toBe(true);
      v.truthCyclesPerSample.forEach((t, i) => {
        expect(Math.abs((r.freqsCyclesPerSample[i] as number) - t)).toBeLessThanOrEqual(v.truthTolCyclesPerSample[i] as number);
      });
    });
    it(`${v.id}: matches the numpy specification and amplitudes`, () => {
      v.specFreqsCyclesPerSample.forEach((t, i) => {
        expect(Math.abs((r.freqsCyclesPerSample[i] as number) - t)).toBeLessThan(1e-11);
      });
      v.specAmpRe.forEach((t, i) => {
        expect(Math.abs((r.ampRe[i] as number) - t)).toBeLessThan(1e-9);
      });
      v.specAmpIm.forEach((t, i) => {
        expect(Math.abs((r.ampIm[i] as number) - t)).toBeLessThan(1e-9);
      });
      v.amps.forEach((a, i) => {
        expect(Math.abs(Math.hypot(r.ampRe[i] as number, r.ampIm[i] as number) - a)).toBeLessThan(0.05 * a);
      });
    });
  }
  it('wire packing round trips', () => {
    const v = doc.cases[0] as Vec;
    const r = estimateTones(Float32Array.from(v.iq), v.count);
    expect(unpackEstimate(packEstimate(r), v.count)).toEqual(r);
  });
  it('rejects bad parameters', () => {
    expect(() => estimateTones(new Float32Array(64), 0)).toThrow();
    expect(() => estimateTones(new Float32Array(64), 3)).toThrow();
    expect(() => estimateTones(new Float32Array(63), 1)).toThrow();
    const bad = new Float32Array(64);
    bad[3] = Number.NaN;
    expect(() => estimateTones(bad, 1)).toThrow();
  });
});
