import { describe, expect, it } from 'vitest';
import { prepareSlantPathP676Annex1, slantPathGasAttenuationP676Annex1 } from '../src';

// The prepared profile must give exactly what the one-shot function gives (the one-shot is built on it, so this
// guards reuse: one profile integrated at many elevations, in any order, must not carry state between rays).
// The one-shot function itself is validated against the SG3 workbook in gas.test.ts.
describe('prepareSlantPathP676Annex1', () => {
  const base = {
    frequencyGHz: 22.235,
    lowerHeightKm: 0.03,
    upperHeightKm: 100,
    surfaceWaterVapourDensityGm3: 7.5,
    layering: 'scaled' as const,
  };

  it('one profile, many elevations in shuffled order, equals fresh one-shot calls bit for bit', () => {
    const profile = prepareSlantPathP676Annex1(base);
    for (const el of [45, 0, 90, 0.25, 19.1, 5, 2.5, 89.5, 10]) {
      const fresh = slantPathGasAttenuationP676Annex1({ ...base, elevationDeg: el });
      const reused = profile.attenuationAt(el);
      expect(Object.is(reused.attenuationDb, fresh.attenuationDb)).toBe(true);
      expect(Object.is(reused.bendingRad, fresh.bendingRad)).toBe(true);
      expect(reused.layers).toBe(fresh.layers);
    }
  });

  it('exposes the layer set and validates elevation per ray', () => {
    const profile = prepareSlantPathP676Annex1({ ...base, lowerHeightKm: 0, layering: 'fixed' });
    expect(profile.iLower).toBe(1);
    expect(profile.iUpper).toBe(923);
    expect(profile.layers).toBe(922);
    expect(() => profile.attenuationAt(-1)).toThrow(RangeError);
    expect(() => profile.attenuationAt(90.5)).toThrow(RangeError);
    expect(() => profile.attenuationAt(Number.NaN)).toThrow();
  });

  it('validates the profile inputs up front', () => {
    expect(() => prepareSlantPathP676Annex1({ ...base, frequencyGHz: 0.5 })).toThrow(RangeError);
    expect(() => prepareSlantPathP676Annex1({ ...base, lowerHeightKm: 100 })).toThrow();
    expect(() => prepareSlantPathP676Annex1({ ...base, surfaceWaterVapourDensityGm3: -1 })).toThrow(RangeError);
  });
});
