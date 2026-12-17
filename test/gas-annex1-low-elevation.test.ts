import { describe, expect, it } from 'vitest';
import {
  type P676LineTables,
  radioRefractiveIndexP453,
  referenceAtmosphereP835,
  slantPathGasAttenuationP676Annex1,
  specificGasAttenuationP676,
} from '../src';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { PRIVATE_P676_LINES } from './helpers/p676-private-tables';
import { SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';

/**
 * Independent check of the Annex 1 ray geometry below 5 deg, where the SG3 workbook has no slant-path case
 * (its Annex 1 examples are at 30 and 45 deg).
 *
 * P.676-13 integrates the ray layer by layer: eq. 17 (chord length from the incidence angle), eq. 18b (angle at the
 * top of the layer) and eq. 19 (Snell's law into the next layer), each step feeding the next. In a spherically
 * stratified medium with a constant index inside each shell, the ray is straight within a shell and n r sin(beta) is
 * the same at every boundary (Bouguer's invariant, Born and Wolf, Principles of Optics, section 3.2.1). With
 * p = n_0 r_0 cos(el), the chord through shell k (radii r_k to r_k+1, index n_k) is closed-form:
 *   a_k = sqrt(r_k+1^2 - (p / n_k)^2) - sqrt(r_k^2 - (p / n_k)^2)
 * which does not iterate, so an error in the eq. 17-19 recursion (accumulating with the many steep shells at grazing
 * incidence) would show here. Shell boundaries and per-shell index and specific attenuation are rebuilt from eq. 14-16
 * and the P.835 / P.453 / eq. 1 functions validated elsewhere; only the geometry is under test.
 */
const EARTH_RADIUS_KM = 6371;

function bouguerAttenuationDb(lines: P676LineTables, fGHz: number, el: number, hl: number, rho: number): number {
  const ref = slantPathGasAttenuationP676Annex1({
    lines,
    frequencyGHz: fGHz,
    elevationDeg: el,
    lowerHeightKm: hl,
    upperHeightKm: 100,
    surfaceWaterVapourDensityGm3: rho,
    layering: 'scaled',
  });
  const n = ref.iUpper - ref.iLower;
  const radius: number[] = [];
  const index: number[] = [];
  const gamma: number[] = [];
  let h = hl;
  for (let k = 0; k < n; k++) {
    const d = ref.m * Math.exp((ref.iLower + k - 1) / 100);
    const atm = referenceAtmosphereP835(h + d / 2, rho);
    radius.push(EARTH_RADIUS_KM + h);
    index.push(radioRefractiveIndexP453(atm.dryPressureHPa, atm.vapourPressureHPa, atm.temperatureK));
    gamma.push(
      specificGasAttenuationP676({
        lines,
        frequencyGHz: fGHz,
        dryPressureHPa: atm.dryPressureHPa,
        temperatureK: atm.temperatureK,
        waterVapourDensityGm3: atm.waterVapourDensityGm3,
      }).totalDbPerKm,
    );
    h += d;
  }
  radius.push(EARTH_RADIUS_KM + h);
  const p = (index[0] as number) * (radius[0] as number) * Math.cos((el * Math.PI) / 180);
  let total = 0;
  for (let k = 0; k < n; k++) {
    const q = p / (index[k] as number);
    const lo = Math.max(0, (radius[k] as number) ** 2 - q * q);
    total += (Math.sqrt((radius[k + 1] as number) ** 2 - q * q) - Math.sqrt(lo)) * (gamma[k] as number);
  }
  return total;
}

describe.skipIf(PRIVATE_ABSENT)('P.676-13 Annex 1 ray geometry below 5 deg against the Bouguer closed form', () => {
  for (const fGHz of [11.7, 22.235, 30, 50]) {
    for (const hl of [0, 1.5]) {
      for (const el of [0, 0.1, 0.5, 1, 2, 3, 5]) {
        it(`${fGHz} GHz, station ${hl} km, ${el} deg: eq. 17-19 recursion equals the closed-form chords within 1e-9 relative`, () => {
          const recursion = slantPathGasAttenuationP676Annex1({
            lines: PRIVATE_P676_LINES,
            frequencyGHz: fGHz,
            elevationDeg: el,
            lowerHeightKm: hl,
            upperHeightKm: 100,
            surfaceWaterVapourDensityGm3: 7.5,
            layering: 'scaled',
          }).attenuationDb;
          const closed = bouguerAttenuationDb(PRIVATE_P676_LINES, fGHz, el, hl, 7.5);
          expect(Math.abs(recursion - closed) / closed).toBeLessThan(1e-9);
        });
      }
    }
  }
});

// Public run of the same geometry check with synthetic line tables (made-up lines, not ITU data): the Bouguer closed form is
// independent of the line data, so it checks eq. 17-19 for any specific attenuation profile.
describe('P.676-13 Annex 1 ray geometry below 5 deg against the Bouguer closed form (synthetic lines)', () => {
  for (const fGHz of [22.5, 57.3]) {
    for (const hl of [0, 1.5]) {
      for (const el of [0, 0.5, 2, 5]) {
        it(`${fGHz} GHz, station ${hl} km, ${el} deg: eq. 17-19 recursion equals the closed-form chords within 1e-9 relative`, () => {
          const recursion = slantPathGasAttenuationP676Annex1({
            lines: SYNTHETIC_LINES,
            frequencyGHz: fGHz,
            elevationDeg: el,
            lowerHeightKm: hl,
            upperHeightKm: 100,
            surfaceWaterVapourDensityGm3: 7.5,
            layering: 'scaled',
          }).attenuationDb;
          const closed = bouguerAttenuationDb(SYNTHETIC_LINES, fGHz, el, hl, 7.5);
          expect(Math.abs(recursion - closed) / closed).toBeLessThan(1e-9);
        });
      }
    }
  }
});
