import { describe, expect, it } from 'vitest';
import {
  grazingHeightP676,
  radioRefractiveIndexP453,
  referenceAtmosphereP835,
  slantPathGasAttenuationP676Annex1,
  slantPathGasAttenuationP676Annex1NegativeElevation,
  specificGasAttenuationP676,
} from '../src';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { PRIVATE_P676_LINES } from './helpers/p676-private-tables';

/**
 * ITU-R P.676-13 Annex 1 section 2.2.2 (negative apparent elevation). The section prints no worked example and the SG3
 * workbook has no negative-elevation case, so the checks are analytical:
 *  - eq. 20 residual: n(h_g)(R + h_g) = n(h1)(R + h1) sin(zenith), evaluated directly from P.835 and P.453;
 *  - each leg (Path 1, Path 2) against the Bouguer closed-form chords of a spherically stratified medium
 *    (n r sin(beta) constant across boundaries; Born and Wolf, Principles of Optics, 3.2.1), with the layer set rebuilt
 *    from eq. 16a-16c. Only the layer geometry and the ray tracing are under test; the per-layer index and specific
 *    attenuation come from the functions validated against the workbook.
 */
const R = 6371;
const LN_E01 = Math.exp(0.01) - 1;
const RHO = 7.5;

function nAt(h: number): number {
  const a = referenceAtmosphereP835(h, RHO);
  return radioRefractiveIndexP453(a.dryPressureHPa, a.vapourPressureHPa, a.temperatureK);
}

/** Grazing leg at 0 deg apparent elevation from hl to hu, closed-form chords over eq. 16a-16c layers. */
function bouguerLegDb(fGHz: number, hl: number, hu: number): number {
  const iLower = Math.floor(100 * Math.log(1e4 * hl * LN_E01 + 1) + 1);
  const iUpper = Math.ceil(100 * Math.log(1e4 * hu * LN_E01 + 1) + 1);
  let s = 0;
  for (let i = iLower; i <= iUpper - 1; i++) s += Math.exp((i - 1) / 100);
  const m = (hu - hl) / s;
  const radius: number[] = [];
  const index: number[] = [];
  const gamma: number[] = [];
  let h = hl;
  for (let i = iLower; i <= iUpper - 1; i++) {
    const d = m * Math.exp((i - 1) / 100);
    const atm = referenceAtmosphereP835(h + d / 2, RHO);
    radius.push(R + h);
    index.push(radioRefractiveIndexP453(atm.dryPressureHPa, atm.vapourPressureHPa, atm.temperatureK));
    gamma.push(
      specificGasAttenuationP676({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: fGHz,
        dryPressureHPa: atm.dryPressureHPa,
        temperatureK: atm.temperatureK,
        waterVapourDensityGm3: atm.waterVapourDensityGm3,
      }).totalDbPerKm,
    );
    h += d;
  }
  radius.push(R + h);
  // The ray is horizontal at the bottom of the first layer, whose index is that of its mid-point (as in eq. 19 at 90 deg).
  const p = (index[0] as number) * (radius[0] as number);
  let total = 0;
  for (let k = 0; k < index.length; k++) {
    const q = p / (index[k] as number);
    const lo = Math.max(0, (radius[k] as number) ** 2 - q * q);
    total += (Math.sqrt((radius[k + 1] as number) ** 2 - q * q) - Math.sqrt(lo)) * (gamma[k] as number);
  }
  return total;
}

describe('P.676-13 Annex 1 section 2.2.2 negative apparent elevation', () => {
  it('grazing height satisfies eq. 20 within 1e-12 relative', () => {
    for (const [h1, el] of [
      [3, -0.1],
      [3, -1],
      [8, -2],
      [8, -2.5],
      [1.5, -0.5],
    ] as const) {
      const hg = grazingHeightP676({ stationHeightKm: h1, elevationDeg: el, surfaceWaterVapourDensityGm3: RHO });
      const lhs = nAt(hg) * (R + hg);
      const rhs = nAt(h1) * (R + h1) * Math.cos((el * Math.PI) / 180);
      expect(Math.abs(lhs - rhs) / rhs).toBeLessThan(1e-12);
      expect(hg).toBeLessThan(h1);
      expect(hg).toBeGreaterThanOrEqual(0);
    }
  });

  it.skipIf(PRIVATE_ABSENT)('Path 1 and Path 2 equal the closed-form chords within 1e-9 relative', () => {
    for (const fGHz of [11.7, 22.235, 30, 60]) {
      for (const [h1, el] of [
        [3, -0.1],
        [3, -1],
        [8, -2],
        [1.5, -0.5],
      ] as const) {
        const r = slantPathGasAttenuationP676Annex1NegativeElevation({
          lines: PRIVATE_P676_LINES,
          frequencyGHz: fGHz,
          stationHeightKm: h1,
          elevationDeg: el,
          surfaceWaterVapourDensityGm3: RHO,
        });
        const p1 = bouguerLegDb(fGHz, r.grazingHeightKm, h1);
        const p2 = bouguerLegDb(fGHz, r.grazingHeightKm, 100);
        expect(Math.abs(r.path1Db - p1) / p1).toBeLessThan(1e-9);
        expect(Math.abs(r.path2Db - p2) / p2).toBeLessThan(1e-9);
        expect(r.attenuationDb).toBeCloseTo(r.path1Db + r.path2Db, 12);
      }
    }
  });

  it.skipIf(PRIVATE_ABSENT)('is continuous with the non-negative method as the elevation approaches 0 deg from below', () => {
    const above = slantPathGasAttenuationP676Annex1({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: 22.235,
      elevationDeg: 0,
      lowerHeightKm: 3,
      upperHeightKm: 100,
      surfaceWaterVapourDensityGm3: RHO,
      layering: 'scaled',
    }).attenuationDb;
    const zero = slantPathGasAttenuationP676Annex1NegativeElevation({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: 22.235,
      stationHeightKm: 3,
      elevationDeg: 0,
      surfaceWaterVapourDensityGm3: RHO,
    });
    expect(Math.abs(zero.attenuationDb - above) / above).toBeLessThan(1e-6);
    const tiny = slantPathGasAttenuationP676Annex1NegativeElevation({
      lines: PRIVATE_P676_LINES,
      frequencyGHz: 22.235,
      stationHeightKm: 3,
      elevationDeg: -1e-4,
      surfaceWaterVapourDensityGm3: RHO,
    });
    expect(Math.abs(tiny.attenuationDb - above) / above).toBeLessThan(1e-3);
  });

  it.skipIf(PRIVATE_ABSENT)('attenuation grows as the ray dips deeper and throws when the ray meets the Earth', () => {
    const a = (el: number) =>
      slantPathGasAttenuationP676Annex1NegativeElevation({
        lines: PRIVATE_P676_LINES,
        frequencyGHz: 22.235,
        stationHeightKm: 3,
        elevationDeg: el,
        surfaceWaterVapourDensityGm3: RHO,
      }).attenuationDb;
    expect(a(-0.2)).toBeGreaterThan(a(-0.1));
    expect(a(-1)).toBeGreaterThan(a(-0.2));
    expect(() => a(-3)).toThrow(/meets the Earth/);
    expect(() => a(10)).toThrow();
    expect(() => grazingHeightP676({ stationHeightKm: -1, elevationDeg: -1, surfaceWaterVapourDensityGm3: RHO })).toThrow();
  });
});
