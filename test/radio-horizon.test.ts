import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { effectiveEarthRadiusM, maxLineOfSightDistanceM, RftkDomainError, radioHorizonDistanceM } from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/radio-horizon-reference.json', import.meta.url), 'utf8')) as {
  cases: { k: number; heightM: number; effectiveRadiusM: number; horizonM: number; tangentM: number; relBound: number }[];
  rule: { heightFt: number; printedMiles: number; exactMiles: number }[];
  los: { k: number; h1M: number; h2M: number; dMaxM: number }[];
};
const relErr = (a: number, b: number): number => (a === b ? 0 : Math.abs(a - b) / Math.abs(b));
// 1e-12 relative: a product, a sqrt and double-precision roundings against 60-digit mpmath.
const TIGHT = 1e-12;

describe('radio horizon (effective Earth radius)', () => {
  it('effectiveEarthRadiusM matches R_e = k a in 60 digits within 1e-12 relative', () => {
    for (const c of ref.cases) {
      expect(relErr(effectiveEarthRadiusM({ effectiveEarthRadiusFactor: c.k }), c.effectiveRadiusM), String(c.k)).toBeLessThan(TIGHT);
    }
  });
  it('radioHorizonDistanceM matches sqrt(2 k a h) in 60 digits within 1e-12 relative', () => {
    for (const c of ref.cases) {
      if (c.heightM === 0) {
        expect(radioHorizonDistanceM({ antennaHeightM: 0, effectiveEarthRadiusFactor: c.k })).toBe(0);
        continue;
      }
      const d = radioHorizonDistanceM({ antennaHeightM: c.heightM, effectiveEarthRadiusFactor: c.k });
      expect(relErr(d, c.horizonM), JSON.stringify(c)).toBeLessThan(TIGHT);
    }
  });
  it('radioHorizonDistanceM stays within h/(4 R_e) of the exact tangent length of the sphere geometry', () => {
    for (const c of ref.cases) {
      if (c.heightM === 0 || c.heightM > 30000) continue;
      const d = radioHorizonDistanceM({ antennaHeightM: c.heightM, effectiveEarthRadiusFactor: c.k });
      // sqrt(1 + x) - 1 <= x / 2 with x = h / (2 R_e), so the printed form is low by at most h / (4 R_e) relative.
      expect(relErr(d, c.tangentM), JSON.stringify(c)).toBeLessThanOrEqual(c.relBound * (1 + 1e-9));
      expect(d).toBeLessThanOrEqual(c.tangentM);
    }
  });
  it('reproduces the printed rule d = sqrt(2 h) miles (h in feet) for k = 4/3 within its rounding of 2.0006 to 2', () => {
    for (const r of ref.rule) {
      const d = radioHorizonDistanceM({ antennaHeightM: r.heightFt * 0.3048, effectiveEarthRadiusFactor: 4 / 3 }) / 1609.344;
      expect(relErr(d, r.printedMiles), String(r.heightFt)).toBeLessThan(3e-4);
      expect(relErr(d, r.exactMiles), String(r.heightFt)).toBeLessThan(TIGHT);
    }
  });
  it('maxLineOfSightDistanceM is the sum of the two horizon distances (60-digit reference, 1e-12 relative)', () => {
    for (const c of ref.los) {
      const d = maxLineOfSightDistanceM({ antenna1HeightM: c.h1M, antenna2HeightM: c.h2M, effectiveEarthRadiusFactor: c.k });
      expect(relErr(d, c.dMaxM), JSON.stringify(c)).toBeLessThan(TIGHT);
    }
  });
  it('takes the geometric Earth radius as a parameter', () => {
    const d = radioHorizonDistanceM({ antennaHeightM: 100, effectiveEarthRadiusFactor: 1, earthRadiusKm: 6378.137 });
    expect(relErr(d, Math.sqrt(2 * 6378137 * 100))).toBeLessThan(TIGHT);
  });
  it('requires k and rejects non-physical inputs', () => {
    expect(() => radioHorizonDistanceM({ antennaHeightM: 10 } as never)).toThrow(RftkDomainError);
    expect(() => radioHorizonDistanceM({ antennaHeightM: 10, effectiveEarthRadiusFactor: 0 })).toThrow(RftkDomainError);
    expect(() => radioHorizonDistanceM({ antennaHeightM: -1, effectiveEarthRadiusFactor: 4 / 3 })).toThrow(RftkDomainError);
    expect(() => radioHorizonDistanceM({ antennaHeightM: Number.NaN, effectiveEarthRadiusFactor: 4 / 3 })).toThrow(RftkDomainError);
    expect(() => effectiveEarthRadiusM({ effectiveEarthRadiusFactor: 4 / 3, earthRadiusKm: 0 })).toThrow(RftkDomainError);
    expect(() => maxLineOfSightDistanceM({ antenna1HeightM: 1, antenna2HeightM: -2, effectiveEarthRadiusFactor: 1 })).toThrow(
      RftkDomainError,
    );
  });
});
