import { describe, expect, it } from 'vitest';
import { f1245Applicability, f1245AveragePatternDbi, RftkDomainError } from '../src';

// Expected values: validation/benchmarks/f1245-applicability.py (mpmath, 40 digits, printed F.1245-3 formulas, not
// computed with rftk). Tolerance 1e-10 absolute (a few double-precision operations, error below 1e-13).
const near = (a: number | null, b: number) => {
  expect(a).not.toBeNull();
  expect(Math.abs((a as number) - b)).toBeLessThan(1e-10);
};

describe('F.1245-3 applicability diagnostic, D/lambda <= 100', () => {
  it('Gmax = G1 at D/lambda = 100 (32 dBi): exceeds Gmax below 0.7585775750291838 deg, phi_m = 0, infinite log segment', () => {
    const r = f1245Applicability(100, 32);
    expect(r.applicable).toBe(false);
    expect(r.exceedsGmax).toBe(true);
    near(r.exceedsGmaxBelowDeg, 0.7585775750291838);
    expect(r.phiMDeg).toBe(0);
    expect(r.logSegmentAtPhiMDbi).toBe(Number.POSITIVE_INFINITY);
    expect(r.stepsUpAtPhiM).toBe(true);
    expect(r.reasons.length).toBe(2);
  });
  it('Gmax = G1 at D/lambda = 50 and 10: exceedance angles 1.320760270490928 and 4.786300923226383 deg', () => {
    const g1 = (dl: number) => 2 + 15 * Math.log10(dl);
    near(f1245Applicability(50, g1(50)).exceedsGmaxBelowDeg, 1.320760270490928);
    near(f1245Applicability(10, g1(10)).exceedsGmaxBelowDeg, 4.786300923226383);
  });
  it('the diagnostic angle matches the printed pattern: 104 dBi at 0.001 deg for D/lambda = 100, Gmax = 32', () => {
    // 39 - 5 log10(100) - 25 log10(0.001) = 39 - 10 + 75 = 104, typed from the printed segment
    expect(f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 32, offAxisDeg: 0.001 })).toBeCloseTo(104, 10);
  });
  it('Gmax - G1 = 1 dB at D/lambda = 100: phi_m = 0.2 deg, log segment 46.47425010840047, step 14.47425010840047 dB', () => {
    const r = f1245Applicability(100, 33);
    expect(r.applicable).toBe(false);
    near(r.phiMDeg, 0.2);
    near(r.logSegmentAtPhiMDbi, 46.47425010840047);
    near(r.stepAtPhiMDb, 14.47425010840047);
    expect(r.stepsUpAtPhiM).toBe(true);
    near(r.exceedsGmaxBelowDeg, 0.6918309709189365);
  });
  it('the Note 2 default Gmax is applicable: step -0.4744955467149516 dB at D/lambda = 100, -1.432534973259956 dB at 50', () => {
    const a = f1245Applicability(100, 47.7);
    expect(a.applicable).toBe(true);
    expect(a.reasons).toEqual([]);
    expect(a.exceedsGmax).toBe(false);
    expect(a.exceedsGmaxBelowDeg).toBeNull();
    near(a.stepAtPhiMDb, -0.4744955467149516);
    const dl50 = 20 * Math.log10(50) + 7.7;
    const b = f1245Applicability(50, dl50);
    expect(b.applicable).toBe(true);
    near(b.stepAtPhiMDb, -1.432534973259956);
  });
  it('just below the continuity threshold (Gmax = 46.4 dBi at D/lambda = 100) the step is -0.005281042790150573 dB: applicable', () => {
    const r = f1245Applicability(100, 46.4);
    near(r.stepAtPhiMDb, -0.005281042790150573);
    expect(r.applicable).toBe(true);
  });
});

describe('F.1245-3 applicability diagnostic, D/lambda > 100', () => {
  it('Gmax = G1: plateau to 0.392312110519298 deg at D/lambda = 300 against half-power 0.1154700538379252 deg', () => {
    const r = f1245Applicability(300, 2 + 15 * Math.log10(300));
    expect(r.applicable).toBe(false);
    expect(r.plateauBeyondHalfPower).toBe(true);
    near(r.plateauEndDeg, 0.392312110519298);
    near(r.g1Dbi, 39.15681882079494);
    near(r.halfPowerAngleDeg, 35 / 300);
    expect(r.exceedsGmax).toBe(false);
    expect(r.stepAtPhiMDb).toBeNull();
  });
  it('D/lambda = 1000, Gmax = G1 = 47 dBi: plateau to 0.1905041617338258 deg', () => {
    const r = f1245Applicability(1000, 47);
    near(r.plateauEndDeg, 0.1905041617338258);
    expect(r.plateauBeyondHalfPower).toBe(true);
  });
  it('Gmax - G1 = 2 dB at D/lambda = 300: phi_m = 0.09428090415820634 deg, plateau still past half-power: not applicable', () => {
    const r = f1245Applicability(300, 2 + 15 * Math.log10(300) + 2);
    near(r.phiMDeg, 0.09428090415820634);
    expect(r.applicable).toBe(false);
  });
  it('Gmax - G1 = 3 dB at D/lambda = 300 is applicable (phi_m = 0.1154700538379252 deg = the exact half-power angle)', () => {
    const r = f1245Applicability(300, 2 + 15 * Math.log10(300) + 3);
    near(r.phiMDeg, 0.1154700538379252);
    expect(r.applicable).toBe(true);
  });
  it('the Note 2 default Gmax at D/lambda = 300 is applicable (phi_m = 0.2835145010878696 deg)', () => {
    const r = f1245Applicability(300, 20 * Math.log10(300) + 7.7);
    near(r.phiMDeg, 0.2835145010878696);
    expect(r.applicable).toBe(true);
  });
});

describe('F.1245-3 applicability diagnostic, inputs', () => {
  it('Gmax below G1 reports gmaxBelowG1 where the pattern function throws; the pattern function is unchanged', () => {
    const r = f1245Applicability(100, 31.9);
    expect(r.gmaxBelowG1).toBe(true);
    expect(r.applicable).toBe(false);
    expect(Number.isNaN(r.phiMDeg)).toBe(true);
    expect(() => f1245AveragePatternDbi({ diameterOverWavelength: 100, gmaxDbi: 31.9, offAxisDeg: 1 })).toThrow(RftkDomainError);
  });
  it('rejects non-positive or non-finite D/lambda and non-finite Gmax', () => {
    expect(() => f1245Applicability(0, 32)).toThrow(RftkDomainError);
    expect(() => f1245Applicability(Number.NaN, 32)).toThrow(RftkDomainError);
    expect(() => f1245Applicability(100, Number.POSITIVE_INFINITY)).toThrow(RftkDomainError);
  });
});
