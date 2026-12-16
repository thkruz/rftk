import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent, RftkDomainError } from '../src/index';

interface Case {
  stages: [number, number][];
  gainDb: number;
  organizedIip3Dbm: number;
  organizedOip3Dbm: number;
  unorganizedIip3Dbm: number;
  unorganizedOip3Dbm: number;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/ip3-cascade-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
  example: Record<string, number | number[][]>;
};
const toStages = (c: Case) => c.stages.map(([gainDb, oip3Dbm]) => ({ gainDb, oip3Dbm }));
// 60-digit mpmath against double precision: a few ulp in the linear sums, 10 log10 of them below 1e-12 dB.
const DIGITS = 11;

describe('cascaded third-order intercept (Steer, Modules, section 7.2)', () => {
  it('cascadeThirdOrderInterceptCoherent matches the input-referred 60-digit eq. 7.2.13 within 1e-11 dB', () => {
    for (const c of ref.cases) {
      const r = cascadeThirdOrderInterceptCoherent(toStages(c));
      expect(r.oip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.organizedOip3Dbm, DIGITS);
      expect(r.iip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.organizedIip3Dbm, DIGITS);
      expect(r.gainDb).toBeCloseTo(c.gainDb, DIGITS);
    }
  });
  it('cascadeThirdOrderInterceptIncoherent matches the input-referred 60-digit eq. 7.2.16 within 1e-11 dB', () => {
    for (const c of ref.cases) {
      const r = cascadeThirdOrderInterceptIncoherent(toStages(c));
      expect(r.oip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.unorganizedOip3Dbm, DIGITS);
      expect(r.iip3Dbm, JSON.stringify(c.stages)).toBeCloseTo(c.unorganizedIip3Dbm, DIGITS);
    }
  });
  it('reproduces the printed Steer Example 7.2.3 (5772 mW organized, 9091 mW unorganized)', () => {
    const stages = [
      { gainDb: 20, oip3Dbm: 30 },
      { gainDb: 20, oip3Dbm: 40 },
    ];
    const co = cascadeThirdOrderInterceptCoherent(stages);
    const inc = cascadeThirdOrderInterceptIncoherent(stages);
    // The book rounds to 4 significant digits (mW) and 3 digits (dBm).
    expect(Math.abs(10 ** (co.oip3Dbm / 10) - 5772)).toBeLessThan(0.5);
    expect(Math.abs(co.oip3Dbm - 37.6)).toBeLessThan(0.05);
    expect(Math.abs(10 ** (inc.oip3Dbm / 10) - 9091)).toBeLessThan(0.5);
    expect(Math.abs(inc.oip3Dbm - 39.6)).toBeLessThan(0.05);
  });
  it('a single stage returns its own intercept in both models and the coherent result is never above the incoherent one', () => {
    const one = [{ gainDb: 15, oip3Dbm: 25 }];
    for (const f of [cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent]) {
      expect(f(one).oip3Dbm).toBeCloseTo(25, 12);
      expect(f(one).iip3Dbm).toBeCloseTo(10, 12);
    }
    for (const c of ref.cases) {
      expect(cascadeThirdOrderInterceptCoherent(toStages(c)).oip3Dbm).toBeLessThanOrEqual(
        cascadeThirdOrderInterceptIncoherent(toStages(c)).oip3Dbm + 1e-12,
      );
    }
  });
  it('rejects an empty cascade and non-finite stage values', () => {
    for (const f of [cascadeThirdOrderInterceptCoherent, cascadeThirdOrderInterceptIncoherent]) {
      expect(() => f([])).toThrow(RftkDomainError);
      expect(() => f([{ gainDb: Number.NaN, oip3Dbm: 10 }])).toThrow(RftkDomainError);
      expect(() => f([{ gainDb: 10, oip3Dbm: Number.POSITIVE_INFINITY }])).toThrow(RftkDomainError);
    }
  });
});
