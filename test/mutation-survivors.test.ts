import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Tests added after the StrykerJS mutation pilot (docs/validation/MUTATION.md): each one kills a mutant that survived in
 * a Verified function. Expected values are independent of rftk: closed forms stated in the comments, or mpmath (40 digits)
 * values for sinc and log10 where a number is printed.
 */
const RS = 1e6;

describe('mutation survivors: roll-off validation of the six pulse-shaping exports (documented range [0, 1])', () => {
  const calls: Record<string, (rollOff: number) => number> = {
    raisedCosineImpulse: (rollOff) => rf.raisedCosineImpulse({ timeS: 0.3 / RS, symbolRateHz: RS, rollOff }),
    rootRaisedCosineImpulse: (rollOff) => rf.rootRaisedCosineImpulse({ timeS: 0.3 / RS, symbolRateHz: RS, rollOff }),
    occupiedBandwidthHz: (rollOff) => rf.occupiedBandwidthHz({ symbolRateHz: RS, rollOff }),
    symbolRateFromOccupiedBandwidthHz: (rollOff) => rf.symbolRateFromOccupiedBandwidthHz({ occupiedBandwidthHz: RS, rollOff }),
    matchedFilterNoiseBandwidthHz: (rollOff) => rf.matchedFilterNoiseBandwidthHz({ symbolRateHz: RS, rollOff }),
    raisedCosinePowerIntegralHz: (rollOff) =>
      rf.raisedCosinePowerIntegralHz({ lowOffsetHz: 0, highOffsetHz: 0.3 * RS, symbolRateHz: RS, rollOff }),
  };
  for (const [name, call] of Object.entries(calls)) {
    it(`${name} rejects a roll-off outside [0, 1] and accepts both endpoints`, () => {
      expect(() => call(1.5)).toThrow(rf.RftkDomainError);
      expect(() => call(-0.1)).toThrow(rf.RftkDomainError);
      expect(Number.isFinite(call(0))).toBe(true);
      expect(Number.isFinite(call(1))).toBe(true);
    });
  }
});

describe('mutation survivors: raised-cosine impulse at roll-off 0', () => {
  it('equals sinc(Rs t) at roll-off 0 (the near-singular branch must not run: it would be NaN), x = 0.3 and 1.25', () => {
    // mpmath 40 digits: sin(pi x) / (pi x)
    const cases: Array<[number, number]> = [
      [0.3, 0.8583936913341398],
      [1.25, -0.18006326323142122],
    ];
    for (const [x, want] of cases) {
      const got = rf.raisedCosineImpulse({ timeS: x / RS, symbolRateHz: RS, rollOff: 0 });
      expect(Math.abs(got - want) / Math.abs(want), `x = ${x}`).toBeLessThan(1e-12);
    }
  });
});

describe('mutation survivors: raisedCosinePowerIntegralHz beyond the skirt and at roll-off 0', () => {
  const integral = (lowOffsetHz: number, highOffsetHz: number, rollOff: number): number =>
    rf.raisedCosinePowerIntegralHz({ lowOffsetHz: lowOffsetHz * RS, highOffsetHz: highOffsetHz * RS, symbolRateHz: RS, rollOff });
  it('integrates to exactly Rs over a band wider than the occupied bandwidth (RC integrates to Rs, Nyquist) for every roll-off', () => {
    for (const rollOff of [0, 0.2, 0.35, 1]) expect(integral(-2, 2, rollOff), `a = ${rollOff}`).toBeCloseTo(RS, 6);
  });
  it('is zero past the outer skirt edge (1 + a) Rs / 2', () => {
    expect(integral(0.9, 3, 0.35)).toBeCloseTo(0, 6);
    expect(integral(-3, -0.9, 0.35)).toBeCloseTo(0, 6);
  });
  it('is a brick wall at roll-off 0: the integral of a unit-height band is its overlap with [-Rs/2, Rs/2]', () => {
    expect(integral(0.1, 0.3, 0)).toBeCloseTo(0.2 * RS, 6);
    expect(integral(0.2, 0.9, 0)).toBeCloseTo(0.3 * RS, 6);
    expect(integral(0.6, 0.9, 0)).toBeCloseTo(0, 6);
    expect(integral(-0.9, 0.2, 0)).toBeCloseTo(0.7 * RS, 6);
  });
});

describe('mutation survivors: square QAM order must be a power of 4 (documented M = 4^k, 4 to 2^20)', () => {
  for (const m of [0, 1, 2, 8, 36, 100, 2 ** 22]) {
    it(`squareQamSymbolErrorRate rejects m = ${m}`, () => {
      expect(() => rf.squareQamSymbolErrorRate({ esN0Db: 10, m })).toThrow(RangeError);
    });
  }
});

describe('mutation survivors: polarization', () => {
  it('circularPolarizationEfficiency rejects an unknown hand instead of treating it as opposite', () => {
    expect(() => rf.circularPolarizationEfficiency({ axialRatio: 2, hand: 'orthogonal' as 'matched' })).toThrow(rf.RftkDomainError);
  });
  it('axialRatioFromOppositeHandLossDb returns +Infinity at the linear limit 10 log10 2 and just inside the 1e-12 tolerance', () => {
    const limit = 10 * Math.log10(2);
    expect(rf.axialRatioFromOppositeHandLossDb(limit)).toBe(Number.POSITIVE_INFINITY);
    // rho = 1/2 + 1e-14 ish: 1 - 2 rho is about -2.3e-14, inside the tolerance; a negative axial ratio (about -9e13) is wrong
    expect(rf.axialRatioFromOppositeHandLossDb(limit - 1e-13)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('mutation survivors: ITU-R F.1245 at phi = phi_m', () => {
  it('uses the side-lobe branch at exactly phi_m (the Recommendation gives phi_m <= phi < 48 deg), D/lambda 10, Gmax 21', () => {
    // G1 = 2 + 15 log10 10 = 17 dBi; phi_m = (20 / 10) sqrt(21 - 17) = 4 deg exactly.
    // Side-lobe branch, D/lambda <= 100: 39 - 5 log10 10 - 25 log10 4 = 34 - 25 log10 4 = 18.94850021680094 (mpmath).
    const got = rf.f1245AveragePatternDbi({ diameterOverWavelength: 10, gmaxDbi: 21, offAxisDeg: 4 });
    expect(Math.abs(got - 18.94850021680094)).toBeLessThan(1e-12);
  });
});

describe('mutation survivors: ITU-R F.1245 at phi = phi_r', () => {
  it('uses the logarithmic branch 29 - 25 log10(phi) at exactly phi_r = 12.02 (D/lambda)^-0.6 (phi_r <= phi < 48 deg), D/lambda 200', () => {
    const phiR = 12.02 * 200 ** -0.6; // 0.50036447764852576, the Recommendation's own expression, used as the input angle
    // 29 - 25 log10(0.50036447764852576) = 36.5178382432917 (mpmath); the G1 plateau value would be 36.5154499...
    const got = rf.f1245AveragePatternDbi({ diameterOverWavelength: 200, offAxisDeg: phiR });
    expect(Math.abs(got - 36.5178382432917)).toBeLessThan(1e-12);
  });
});

describe('mutation survivors: DVB-S2 table lookups', () => {
  it('dvbS2QefEsN0Db throws a RangeError (not a TypeError) for an unknown modulation family', () => {
    const run = () => rf.dvbS2QefEsN0Db({ family: '64APSK' as 'QPSK', codeRate: '1/2' });
    expect(run).toThrow(RangeError);
    expect(run).not.toThrow(TypeError);
  });
  it('the short FECFRAME has no 9/10 entry (Table 5b "NA"): LDPC rate, FEC rate and total spectral efficiency throw', () => {
    expect(() => rf.dvbS2LdpcRate({ frame: 'short', codeRate: '9/10' })).toThrow(RangeError);
    expect(() => rf.dvbS2FecRate({ frame: 'short', codeRate: '9/10' })).toThrow(RangeError);
    expect(() => rf.dvbS2TotalSpectralEfficiency({ frame: 'short', family: 'QPSK', codeRate: '9/10' })).toThrow(RangeError);
  });
});
