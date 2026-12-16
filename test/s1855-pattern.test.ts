import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RftkDomainError,
  s1855ApertureDimensionM,
  s1855EarthStationPatternDbi,
  s1855EquivalentDiameterM,
  s1855MinimumAngleDeg,
} from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/s1855-pattern-reference.json', import.meta.url), 'utf8')) as {
  s1855: { r: number; phi: number; theta: number | null; gain: number }[];
  s1855PhiMin: { r: number; phiMin: number }[];
  s1855Eq1: { gLinear: number; lambdaM: number; eta: number; dEq: number }[];
  s1855Eq2: { dGso: number; dEq: number; theta: number; d: number }[];
};

// 1e-10 dB absolute: a handful of float64 operations (logs, powers) against 40-digit mpmath; the largest magnitudes are tens of dB.
const TOL = 1e-10;

describe('ITU-R S.1855-0 earth-station reference pattern', () => {
  it('phi_min matches the greater of 15.85 (D/lambda)^-0.6 and 118 (D/lambda)^-1.06 in 40 digits', () => {
    for (const c of ref.s1855PhiMin) expect(Math.abs(s1855MinimumAngleDeg(c.r) - c.phiMin), String(c.r)).toBeLessThan(TOL);
  });
  it('recommends 2.1 and 2.2 match the printed ranges in 40 digits within 1e-10 dB', () => {
    for (const c of ref.s1855) {
      const g = s1855EarthStationPatternDbi({
        diameterOverWavelength: c.r,
        offAxisDeg: c.phi,
        ...(c.theta === null ? {} : { rotationAngleDeg: c.theta }),
      });
      expect(Math.abs(g - c.gain), JSON.stringify(c)).toBeLessThan(TOL);
    }
  });
  it('Annex 1 equation (1) matches the equivalent diameter in 40 digits', () => {
    for (const c of ref.s1855Eq1) expect(Math.abs(s1855EquivalentDiameterM(c.gLinear, c.lambdaM, c.eta) / c.dEq - 1)).toBeLessThan(1e-13);
  });
  it('Annex 1 equation (2) matches the aperture dimension in 40 digits and equals D_GSO at theta = 0', () => {
    for (const c of ref.s1855Eq2) {
      expect(Math.abs(s1855ApertureDimensionM(c.dGso, c.dEq, c.theta) / c.d - 1), JSON.stringify(c)).toBeLessThan(1e-13);
      if (c.theta === 0) expect(Math.abs(s1855ApertureDimensionM(c.dGso, c.dEq, 0) / c.dGso - 1)).toBeLessThan(1e-13);
    }
  });
  it('rejects angles below phi_min, D/lambda below 15, and applies the 2.5 degree cap of Note 7 on request', () => {
    expect(() => s1855EarthStationPatternDbi({ diameterOverWavelength: 60, offAxisDeg: 0.5 })).toThrow(RftkDomainError);
    expect(() => s1855EarthStationPatternDbi({ diameterOverWavelength: 14.9, offAxisDeg: 20 })).toThrow(RftkDomainError);
    expect(() => s1855EarthStationPatternDbi({ diameterOverWavelength: 15, offAxisDeg: 20, receivingCoordination: true })).not.toThrow();
    // phi_min(15) = 118 * 15^-1.06 = 6.7 degrees, above the cap, so 2.5 deg becomes valid only with the cap
    expect(() => s1855EarthStationPatternDbi({ diameterOverWavelength: 15, offAxisDeg: 3 })).toThrow(RftkDomainError);
    expect(s1855EarthStationPatternDbi({ diameterOverWavelength: 15, offAxisDeg: 3, receivingCoordination: true })).toBeCloseTo(
      29 - 25 * Math.log10(3),
      10,
    );
  });
});
