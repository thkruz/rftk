import { describe, expect, it } from 'vitest';
import { prepareSlantPathP676Annex1, slantPathGasAttenuationP676Annex1 } from '../src';
import { loadFixture } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { PRIVATE_P676_LINES } from './helpers/p676-private-tables';

// The prepared profile must give exactly what the one-shot function gives (the one-shot is built on it, so this
// guards reuse: one profile integrated at many elevations, in any order, must not carry state between rays).
// The one-shot function itself is validated against the SG3 workbook in gas.test.ts.
describe.skipIf(PRIVATE_ABSENT)('prepareSlantPathP676Annex1', () => {
  const base = {
    frequencyGHz: 22.235,
    lowerHeightKm: 0.03,
    upperHeightKm: 100,
    surfaceWaterVapourDensityGm3: 7.5,
    layering: 'scaled' as const,
    lines: PRIVATE_P676_LINES,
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

// Published values: SG3 validation workbook rev 8.3.0 sheets A_Gas_A1_2.2.1a (922 layers, 28 GHz, 30 deg) and
// A_Gas_A1_2.2.1b (two examples with iLower and iUpper). Expected numbers are the workbook's cached cell values.
describe.skipIf(PRIVATE_ABSENT)('prepareSlantPathP676Annex1 against the published SG3 examples', () => {
  const a = loadFixture(
    'sg3-valex-8.3.0/p676-13-annex1-slant-a-layers.json',
    { hMid: 'km', P: 'hPa', T: 'K', rho: 'g/m3', p_dry: 'hPa', e: 'hPa', n: '1', gammaO: 'dB/km', gammaW: 'dB/km' },
    922,
  );
  const ex = a.meta.example as { f_GHz: number; h_km: number; el_deg: number; bending_rad: number; Agas_dB: number };

  it('prepared profile, A_Gas_A1_2.2.1a: 28 GHz, 0 to 100 km, 30 deg total gas attenuation and bending', () => {
    const profile = prepareSlantPathP676Annex1({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: ex.f_GHz,
      lowerHeightKm: ex.h_km,
      upperHeightKm: 100,
      surfaceWaterVapourDensityGm3: 7.5,
      layering: 'fixed',
    });
    const r = profile.attenuationAt(ex.el_deg);
    expect(profile.layers).toBe(922);
    expect(Math.abs(r.attenuationDb - ex.Agas_dB)).toBeLessThan(1e-9);
    expect(Math.abs(r.bendingRad - ex.bending_rad)).toBeLessThan(1e-12 + 1e-8 * ex.bending_rad);
  });

  it('prepared profile, A_Gas_A1_2.2.1b: both examples (iLower, iUpper, m, total attenuation, bending)', () => {
    const b = loadFixture(
      'sg3-valex-8.3.0/p676-13-annex1-slant-b-examples.json',
      { f_GHz: 'GHz', hLower_km: 'km', hUpper_km: 'km', el_deg: 'deg', Agas_dB: 'dB' },
      2,
    );
    for (const row of b.rows) {
      const v = row.values as Record<string, number>;
      const r = prepareSlantPathP676Annex1({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: v.f_GHz!,
        lowerHeightKm: v.hLower_km!,
        upperHeightKm: v.hUpper_km!,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'scaled',
      }).attenuationAt(v.el_deg!);
      expect(r.iLower).toBe(v.iLower!);
      expect(r.iUpper).toBe(v.iUpper!);
      expect(Math.abs(r.m - v.m!)).toBeLessThan(1e-14 + 1e-10 * v.m!);
      expect(Math.abs(r.attenuationDb - v.Agas_dB!)).toBeLessThan(1e-9 + 1e-9 * v.Agas_dB!);
      expect(Math.abs(r.bendingRad - v.bending_rad!)).toBeLessThan(1e-12 + 1e-8 * v.bending_rad!);
    }
  });
});
