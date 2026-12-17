import { afterAll, describe, expect, it } from 'vitest';
import {
  P676_ANNEX2_ELEVATION_RANGE_DEG,
  P676_ANNEX2_FREQUENCY_RANGE_GHZ,
  P676_FREQUENCY_RANGE_GHZ,
  P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM,
  RftkDomainError,
  radioRefractiveIndexP453,
  referenceAtmosphereP835,
  slantPathGasAttenuationP676Annex1,
  slantPathGasAttenuationP676Annex2,
  specificGasAttenuationP676,
  vapourPressureHPa,
} from '../src';
import { loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';
import { PRIVATE_P676_H0, PRIVATE_P676_LINES } from './helpers/p676-private-tables';
import { SYNTHETIC_H0, SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';

const rec = recorder('gas');
afterAll(() => rec.flush());

// Same closed-form equations evaluated in IEEE double by Excel and V8; a 79-term line sum adds rounding of
// order 1e-15 relative per term. 1e-10 relative is far below any physical effect and far above rounding.
const DOUBLE_REPRO: Tolerance = { abs: 1e-14, rel: 1e-10, why: 'double-precision reproduction of SG3 workbook formulas' };

describe.skipIf(PRIVATE_ABSENT)('P.676-13 Annex 1 specific attenuation, SG3 rev 8.3.0 SpAtt sweep 1-350 GHz', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p676-13-specific-attenuation-sweep.json',
    { f: 'GHz', gammaO: 'dB/km', gammaW: 'dB/km', gamma: 'dB/km' },
    350,
  );
  const c = fx.meta.conditions as { p_dry_hPa: number; T_K: number; rho_gm3: number; e_hPa: number };

  it('declared conditions: dry pressure 1013.25 hPa, 288.15 K, 7.5 g/m3', () => {
    expect([c.p_dry_hPa, c.T_K, c.rho_gm3]).toEqual([1013.25, 288.15, 7.5]);
    expect(c.e_hPa).toBeCloseTo((7.5 * 288.15) / 216.7, 12);
  });

  it.each(fx.rows.map((r) => [r.values.f, r] as const))('%d GHz', (_f, row) => {
    const g = specificGasAttenuationP676({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: row.values.f!,
      dryPressureHPa: c.p_dry_hPa,
      temperatureK: c.T_K,
      waterVapourDensityGm3: c.rho_gm3,
    });
    rec.checkRow(fx, row, 'gammaO', g.oxygenDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaW', g.waterVapourDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gamma', g.totalDbPerKm, DOUBLE_REPRO);
  });
});

describe.skipIf(PRIVATE_ABSENT)("P.676-13 Annex 1 intermediates (d, N'') at 12, 20, 60, 90, 130 GHz", () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p676-13-specific-attenuation-intermediates.json',
    { f: 'GHz', p_dry: 'hPa', T: 'K', rho: 'g/m3' },
    5,
  );
  it.each(fx.rows.map((r) => [r.values.f, r] as const))('%d GHz', (_f, row) => {
    const v = row.values as Record<string, number>;
    const g = specificGasAttenuationP676({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: v.f!,
      dryPressureHPa: v.p_dry!,
      temperatureK: v.T!,
      waterVapourDensityGm3: v.rho!,
    });
    rec.checkRow(fx, row, 'e', g.vapourPressureHPa, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'd', g.debyeWidthGHz, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'NppOxygen', g.nppOxygen, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'NppWater', g.nppWater, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaO', g.oxygenDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaW', g.waterVapourDbPerKm, DOUBLE_REPRO);
  });
});

describe.skipIf(PRIVATE_ABSENT)('P.676-13 Annex 2 instantaneous slant path, SG3 rev 8.3.0 A_Gas_A2_INST', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p676-13-annex2-instantaneous.json',
    { Ps: 'hPa', Ts: 'K', f: 'GHz', rhoWs: 'g/m3', el: 'deg', ps: 'hPa', es: 'hPa', Agas: 'dB' },
    10,
  );
  // h0 coefficients are linearly interpolated from a 0.5 GHz table; every row here is at 38.5 or 39.5 GHz,
  // which are table nodes, so interpolation contributes no error and double reproduction is expected.
  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = slantPathGasAttenuationP676Annex2({
      lines: PRIVATE_P676_LINES,
      h0Table: PRIVATE_P676_H0,
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      surfacePressureHPa: v.Ps!,
      surfaceTemperatureK: v.Ts!,
      surfaceWaterVapourDensityGm3: v.rhoWs!,
    });
    rec.checkRow(fx, row, 'es', r.vapourPressureHPa, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'ps', r.dryPressureHPa, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaO', r.oxygenSpecificDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'hO', r.oxygenEquivalentHeightKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'AOzenith', r.oxygenZenithDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaW', r.waterVapourSpecificDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'hW', r.waterVapourEquivalentHeightKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'AWzenith', r.waterVapourZenithDb, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Agas', r.attenuationDb, DOUBLE_REPRO);
  });
});

describe.skipIf(PRIVATE_ABSENT)(
  'P.835-6 reference atmosphere, P.453 index and per-layer specific attenuation (A_Gas_A1_2.2.1a, 922 layers, 28 GHz)',
  () => {
    const fx = loadFixture(
      'sg3-valex-8.3.0/p676-13-annex1-slant-a-layers.json',
      { hMid: 'km', P: 'hPa', T: 'K', rho: 'g/m3', p_dry: 'hPa', e: 'hPa', n: '1', gammaO: 'dB/km', gammaW: 'dB/km' },
      922,
    );
    const ex = fx.meta.example as { f_GHz: number; h_km: number; el_deg: number; bending_rad: number; Agas_dB: number };
    it.each(fx.rows.map((r) => [r.values.i, r] as const))('layer %i', (_i, row) => {
      const v = row.values as Record<string, number>;
      const a = referenceAtmosphereP835(v.hMid!, 7.5);
      rec.checkRow(fx, row, 'T', a.temperatureK, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'P', a.pressureHPa, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'rho', a.waterVapourDensityGm3, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'e', a.vapourPressureHPa, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'p_dry', a.dryPressureHPa, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'n', radioRefractiveIndexP453(v.p_dry!, v.e!, v.T!), DOUBLE_REPRO);
      const g = specificGasAttenuationP676({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: ex.f_GHz,
        dryPressureHPa: v.p_dry!,
        temperatureK: v.T!,
        waterVapourDensityGm3: v.rho!,
      });
      rec.checkRow(fx, row, 'gammaO', g.oxygenDbPerKm, DOUBLE_REPRO);
      rec.checkRow(fx, row, 'gammaW', g.waterVapourDbPerKm, DOUBLE_REPRO);
    });

    it('example 1 total: 28 GHz, 0 km, 30 deg', () => {
      const r = slantPathGasAttenuationP676Annex1({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: ex.f_GHz,
        elevationDeg: ex.el_deg,
        lowerHeightKm: ex.h_km,
        upperHeightKm: 100,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'fixed',
      });
      expect(r.layers).toBe(922);
      const base = {
        model: fx.meta.model,
        sourceId: fx.meta.sourceId,
        edition: fx.meta.edition,
        inputKey: 'f=28|h=0|el=30',
        evidence: 'published-vector' as const,
        domain: { f: 28, el: 30, h: 0 },
      };
      rec.check({
        data: 'private',
        ...base,
        caseId: `${fx.meta.sourceId}:A1a:Agas`,
        output: 'Agas',
        unit: 'dB',
        locator: `${fx.meta.sheet}!AB23`,
        expected: ex.Agas_dB,
        actual: r.attenuationDb,
        tol: { abs: 1e-9, rel: 1e-9, why: '922-layer sum in double precision' },
      });
      rec.check({
        data: 'private',
        ...base,
        caseId: `${fx.meta.sourceId}:A1a:bending`,
        output: 'bending',
        unit: 'rad',
        locator: `${fx.meta.sheet}!AA23`,
        expected: ex.bending_rad,
        actual: r.bendingRad,
        tol: { abs: 1e-12, rel: 1e-8, why: 'difference of nearly equal angles summed over 921 boundaries' },
      });
    });
  },
);

describe.skipIf(PRIVATE_ABSENT)('P.676-13 Annex 1 slant path between heights (A_Gas_A1_2.2.1b, eq. 16a-d)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p676-13-annex1-slant-b-examples.json',
    { f_GHz: 'GHz', hLower_km: 'km', hUpper_km: 'km', el_deg: 'deg', Agas_dB: 'dB' },
    2,
  );
  it.each(fx.rows.map((r) => [r.values.hUpper_km, r] as const))('upper %d km', (_h, row) => {
    const v = row.values as Record<string, number>;
    const r = slantPathGasAttenuationP676Annex1({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: v.f_GHz!,
      elevationDeg: v.el_deg!,
      lowerHeightKm: v.hLower_km!,
      upperHeightKm: v.hUpper_km!,
      surfaceWaterVapourDensityGm3: 7.5,
      layering: 'scaled',
    });
    rec.checkRow(fx, row, 'iLower', r.iLower, { abs: 0, why: 'integer index' });
    rec.checkRow(fx, row, 'iUpper', r.iUpper, { abs: 0, why: 'integer index' });
    rec.checkRow(fx, row, 'm', r.m, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Agas_dB', r.attenuationDb, { abs: 1e-9, rel: 1e-9, why: 'layer sum in double precision' });
    rec.checkRow(fx, row, 'bending_rad', r.bendingRad, { abs: 1e-12, rel: 1e-8, why: 'difference of nearly equal angles' });
  });
});

describe('gas: limits, properties and invalid input', () => {
  const base = { frequencyGHz: 12, dryPressureHPa: 1013.25, temperatureK: 288.15, waterVapourDensityGm3: 7.5 };
  it.skipIf(PRIVATE_ABSENT)('vacuum (p = 0, rho = 0) gives exactly zero; dry air gives zero water-vapour term', () => {
    const v = specificGasAttenuationP676({ lines: PRIVATE_P676_LINES, ...base, dryPressureHPa: 0, waterVapourDensityGm3: 0 });
    expect(v.totalDbPerKm).toBe(0);
    expect(specificGasAttenuationP676({ lines: PRIVATE_P676_LINES, ...base, waterVapourDensityGm3: 0 }).waterVapourDbPerKm).toBe(0);
  });
  it.skipIf(PRIVATE_ABSENT)('absorption features: 22.235 GHz water line and 60 GHz oxygen complex are local maxima', () => {
    const g = (f: number) => specificGasAttenuationP676({ lines: PRIVATE_P676_LINES, ...base, frequencyGHz: f });
    expect(g(22.235).waterVapourDbPerKm).toBeGreaterThan(g(18).waterVapourDbPerKm);
    expect(g(22.235).waterVapourDbPerKm).toBeGreaterThan(g(28).waterVapourDbPerKm);
    expect(g(60).oxygenDbPerKm).toBeGreaterThan(10 * g(45).oxygenDbPerKm);
    expect(g(118.75).oxygenDbPerKm).toBeGreaterThan(g(100).oxygenDbPerKm);
  });
  it.skipIf(PRIVATE_ABSENT)('more water vapour means more attenuation (C and Ku band)', () => {
    for (const f of [4, 6, 11.7, 12.5, 14.25]) {
      const dry = specificGasAttenuationP676({
        lines: PRIVATE_P676_LINES,
        ...base,
        frequencyGHz: f,
        waterVapourDensityGm3: 2,
      }).totalDbPerKm;
      const wet = specificGasAttenuationP676({
        lines: PRIVATE_P676_LINES,
        ...base,
        frequencyGHz: f,
        waterVapourDensityGm3: 20,
      }).totalDbPerKm;
      expect(wet).toBeGreaterThan(dry);
    }
  });
  it.skipIf(PRIVATE_ABSENT)('Annex 1 slant path decreases monotonically with elevation and scales near 1/sin at high elevation', () => {
    const at = (el: number) =>
      slantPathGasAttenuationP676Annex1({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: 12,
        elevationDeg: el,
        lowerHeightKm: 0,
        upperHeightKm: 100,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'scaled',
      }).attenuationDb;
    const z = at(90);
    expect(at(30)).toBeGreaterThan(at(60));
    expect(at(5)).toBeGreaterThan(at(10));
    // Curvature shortens the path relative to the flat-Earth 1/sin(30 deg) = 2 mapping; refraction is minor.
    expect(at(30) / z).toBeLessThan(2);
    expect(at(30) / z).toBeGreaterThan(1.99);
    expect(at(0)).toBeGreaterThan(at(1)); // horizon allowed for Annex 1
  });
  it.skipIf(PRIVATE_ABSENT)(
    'Annex 2 and Annex 1 agree to within the Annex 2 approximation at Ku band, 30 deg, global mean atmosphere',
    () => {
      const a1 = slantPathGasAttenuationP676Annex1({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: 12,
        elevationDeg: 30,
        lowerHeightKm: 0,
        upperHeightKm: 100,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'scaled',
      }).attenuationDb;
      const a2 = slantPathGasAttenuationP676Annex2({
        lines: PRIVATE_P676_LINES,
        h0Table: PRIVATE_P676_H0,
        frequencyGHz: 12,
        elevationDeg: 30,
        surfacePressureHPa: 1013.25,
        surfaceTemperatureK: 288.15,
        surfaceWaterVapourDensityGm3: 7.5,
      }).attenuationDb;
      expect(Math.abs(a2 - a1) / a1).toBeLessThan(0.1);
    },
  );
  it('rejects invalid inputs instead of clamping', () => {
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 0.5 })).toThrow(RftkDomainError);
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 1001 })).toThrow(RftkDomainError);
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, temperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, waterVapourDensityGm3: -1 })).toThrow(RftkDomainError);
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 12e9 })).toThrow(RftkDomainError); // Hz vs GHz slip
    const a2 = {
      frequencyGHz: 12,
      elevationDeg: 30,
      surfacePressureHPa: 1013,
      surfaceTemperatureK: 288,
      surfaceWaterVapourDensityGm3: 7.5,
    };
    expect(() => slantPathGasAttenuationP676Annex2({ lines: SYNTHETIC_LINES, h0Table: SYNTHETIC_H0, ...a2, elevationDeg: 4 })).toThrow(
      RftkDomainError,
    );
    expect(() => slantPathGasAttenuationP676Annex2({ lines: SYNTHETIC_LINES, h0Table: SYNTHETIC_H0, ...a2, frequencyGHz: 400 })).toThrow(
      RftkDomainError,
    );
    expect(
      () =>
        slantPathGasAttenuationP676Annex2({
          lines: SYNTHETIC_LINES,
          h0Table: SYNTHETIC_H0,
          ...a2,
          surfaceTemperatureK: 15 + 0 * 273.15,
          surfaceWaterVapourDensityGm3: 7.5,
        }).attenuationDb,
    ).not.toThrow(); // 15 K is valid input, just cold
    expect(() => referenceAtmosphereP835(101, 7.5)).toThrow(RftkDomainError);
    expect(() =>
      slantPathGasAttenuationP676Annex1({
        lines: SYNTHETIC_LINES,
        frequencyGHz: 12,
        elevationDeg: -1,
        lowerHeightKm: 0,
        upperHeightKm: 100,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'scaled',
      }),
    ).toThrow(RftkDomainError);
    expect(() =>
      slantPathGasAttenuationP676Annex1({
        lines: SYNTHETIC_LINES,
        frequencyGHz: 12,
        elevationDeg: 30,
        lowerHeightKm: 5,
        upperHeightKm: 5,
        surfaceWaterVapourDensityGm3: 7.5,
        layering: 'scaled',
      }),
    ).toThrow(RftkDomainError);
  });
});

describe('vapourPressureHPa and gas domain constants against printed values', () => {
  it.skipIf(PRIVATE_ABSENT)('vapourPressureHPa: e = rho T / 216.7 reproduces the published SG3 e column (P.676-13 eq 4)', () => {
    const fx = loadFixture(
      'sg3-valex-8.3.0/p676-13-specific-attenuation-intermediates.json',
      { f: 'GHz', p_dry: 'hPa', T: 'K', rho: 'g/m3' },
      5,
    );
    for (const row of fx.rows) {
      const v = row.values as Record<string, number>;
      expect(Math.abs(vapourPressureHPa(v.rho!, v.T!) - v.e!)).toBeLessThan(1e-14 + 1e-12 * v.e!);
    }
    expect(vapourPressureHPa(0, 288.15)).toBe(0);
  });

  it('P676_FREQUENCY_RANGE_GHZ is the 1 to 1000 GHz range of P.676-13 Annex 1 and bounds the line-by-line function', () => {
    expect([...P676_FREQUENCY_RANGE_GHZ]).toEqual([1, 1000]);
    const base = { dryPressureHPa: 1013.25, temperatureK: 288.15, waterVapourDensityGm3: 7.5 };
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 1 })).not.toThrow();
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 1000 })).not.toThrow();
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 0.99 })).toThrow(RangeError);
    expect(() => specificGasAttenuationP676({ lines: SYNTHETIC_LINES, ...base, frequencyGHz: 1000.01 })).toThrow(RangeError);
  });

  it('P676_ANNEX2_FREQUENCY_RANGE_GHZ and P676_ANNEX2_ELEVATION_RANGE_DEG are 1 to 350 GHz and 5 to 90 degrees (P.676-13 Annex 2 introduction)', () => {
    expect([...P676_ANNEX2_FREQUENCY_RANGE_GHZ]).toEqual([1, 350]);
    expect([...P676_ANNEX2_ELEVATION_RANGE_DEG]).toEqual([5, 90]);
    const base = { surfacePressureHPa: 1013.25, surfaceTemperatureK: 288.15, surfaceWaterVapourDensityGm3: 7.5 };
    expect(() =>
      slantPathGasAttenuationP676Annex2({
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
        ...base,
        frequencyGHz: 350,
        elevationDeg: 5,
      }),
    ).not.toThrow();
    expect(() =>
      slantPathGasAttenuationP676Annex2({
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
        ...base,
        frequencyGHz: 350.1,
        elevationDeg: 45,
      }),
    ).toThrow(RangeError);
    expect(() =>
      slantPathGasAttenuationP676Annex2({
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
        ...base,
        frequencyGHz: 20,
        elevationDeg: 4.9,
      }),
    ).toThrow(RangeError);
  });

  it('P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM is the geometric height of the 84.852 km geopotential top, printed as 86 km (P.835-6 eq 1b)', () => {
    expect(Math.abs(P835_GEOPOTENTIAL_TOP_GEOMETRIC_KM - 86)).toBeLessThan(1e-4);
  });
});
