// Statistics helpers of the estimator coverage script: closed forms of the chi-square distribution and the summary of a series.
import { describe, expect, it } from 'vitest';
import { chi2TwoSided, gammaP, summarise } from '../validation/hw/coverage-stats.js';

describe('coverage statistics', () => {
  it('gammaP matches the closed forms', () => {
    expect(gammaP(1, 2)).toBeCloseTo(1 - Math.exp(-2), 9);
    expect(gammaP(0.5, 0.5)).toBeCloseTo(0.682689492, 7); // chi-square, 1 dof, x = 1
    expect(gammaP(10, 40)).toBeCloseTo(1, 7);
  });
  it('chi-square p is 1 at the median and small in the tails', () => {
    expect(chi2TwoSided(99.3341, 100)).toBeCloseTo(1, 2);
    expect(chi2TwoSided(200, 100)).toBeLessThan(1e-6);
    expect(chi2TwoSided(40, 100)).toBeLessThan(1e-4);
  });
  it('summarise recovers the ratio of a known series', () => {
    const v = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 1 : -1));
    const r = summarise('g', 'm', 'u', v, new Array(100).fill(1));
    expect(r.ratio).toBeCloseTo(1.005, 2);
    expect(r.fractionBeyondK).toBe(0);
    expect(r.lag1).toBeCloseTo(-1, 1);
  });
});
