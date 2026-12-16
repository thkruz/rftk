import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent, RftkDomainError } from '../src/index';

interface Case {
  stages: [number, number][];
  gainDb: number;
  coherentIip3Dbm: number;
  coherentOip3Dbm: number;
  incoherentIip3Dbm: number;
  incoherentOip3Dbm: number;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/ip3-cascade-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
};
const toStages = (c: Case) => c.stages.map(([gainDb, iip3Dbm]) => ({ gainDb, iip3Dbm }));
// 60-digit mpmath against double precision: a few ulp in the linear sums, 10 log10 of them below 1e-12 dB.
const DIGITS = 11;

describe('cascaded third-order intercept (Agilent, VanDyke 2007, p. 2)', () => {
  it('cascadeThirdOrderInterceptCoherent matches the 60-digit linear reciprocal sum within 1e-11 dB', () => {
    for (const c of ref.cases) {
      const r = cascadeThirdOrderInterceptCoherent(toStages(c));
      expect(r.iip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.coherentIip3Dbm, DIGITS);
      expect(r.oip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.coherentOip3Dbm, DIGITS);
      expect(r.gainDb).toBeCloseTo(c.gainDb, DIGITS);
    }
  });
  it('cascadeThirdOrderInterceptIncoherent matches the 60-digit reciprocal root-sum-square within 1e-11 dB', () => {
    for (const c of ref.cases) {
      const r = cascadeThirdOrderInterceptIncoherent(toStages(c));
      expect(r.iip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.incoherentIip3Dbm, DIGITS);
      expect(r.oip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.incoherentOip3Dbm, DIGITS);
    }
  });
  it('regression: stage IIP3 0 and 10 dBm with 10 dB first-stage gain gives -3.010300 dBm coherent and -1.505150 dBm incoherent', () => {
    const stages = [
      { gainDb: 10, iip3Dbm: 0 },
      { gainDb: 10, iip3Dbm: 10 },
    ];
    // Printed to six decimals: tolerance half a unit in the last place.
    expect(Math.abs(cascadeThirdOrderInterceptCoherent(stages).iip3Dbm - -3.0103)).toBeLessThan(5e-7);
    expect(Math.abs(cascadeThirdOrderInterceptIncoherent(stages).iip3Dbm - -1.50515)).toBeLessThan(5e-7);
  });
  it('a single stage returns its own intercept in both models and the coherent result is never above the incoherent one', () => {
    const one = [{ gainDb: 15, iip3Dbm: 10 }];
    for (const f of [cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent]) {
      expect(f(one).iip3Dbm).toBeCloseTo(10, 12);
      expect(f(one).oip3Dbm).toBeCloseTo(25, 12);
    }
    for (const c of ref.cases) {
      expect(cascadeThirdOrderInterceptCoherent(toStages(c)).iip3Dbm).toBeLessThanOrEqual(
        cascadeThirdOrderInterceptIncoherent(toStages(c)).iip3Dbm + 1e-12,
      );
    }
  });
  it('rejects an empty cascade and non-finite stage values', () => {
    for (const f of [cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent]) {
      expect(() => f([])).toThrow(RftkDomainError);
      expect(() => f([{ gainDb: Number.NaN, iip3Dbm: 10 }])).toThrow(RftkDomainError);
      expect(() => f([{ gainDb: 10, iip3Dbm: Number.POSITIVE_INFINITY }])).toThrow(RftkDomainError);
    }
  });
});
