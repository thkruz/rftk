import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  grazingHeightP676,
  prepareSlantPathP676Annex1,
  slantPathGasAttenuationP676Annex1,
  slantPathGasAttenuationP676Annex1NegativeElevation,
} from '../src';

// SYNTHETIC line table (made-up numbers, not ITU data) and made-up surface water-vapour densities on the P.835-6
// reference profile. Expected values: validation/reference/p676-annex1-layered-synthetic.py, which evaluates P.676-13
// Annex 1 eq. 13-19c, 16a-16d, 20 and 22 (layers, P.453 index, Bouguer ray path by the polar Snell invariant of
// eq. 19b/19c, per-layer line-shape sum of eq. 1-9) in 40-digit arithmetic. It does not call rftk.
// Tolerances are those of the SG3 workbook tests of the same functions (test/gas-annex1-profile.test.ts):
// attenuation 1e-9 dB + 1e-9 relative, bending 1e-12 + 1e-8 relative, scale m 1e-14 + 1e-10 relative.
interface Pos {
  f: number;
  hl: number;
  hu: number;
  el: number;
  rho0: number;
  layering: 'fixed' | 'scaled';
  attenuation: string;
  bending: string;
  iLower: number;
  iUpper: number;
  m: string;
  layers: number;
}
interface Neg {
  f: number;
  h1: number;
  el: number;
  rho0: number;
  grazing: string;
  path1: string;
  path2: string;
  attenuation: string;
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/p676-annex1-layered-synthetic-reference.json', import.meta.url), 'utf8'),
) as { oxygen: number[][]; waterVapour: number[][]; positive: Pos[]; negative: Neg[] };
const lines = { oxygen: ref.oxygen, waterVapour: ref.waterVapour };
const dbOk = (a: number, e: string) => Math.abs(a - Number(e)) < 1e-9 + 1e-9 * Number(e);

describe('P.676-13 Annex 1 layered slant path on synthetic lines (independent 40-digit reference)', () => {
  it('positive and low elevation: attenuation, bending, layer set and scale m (one-shot and prepared profile)', () => {
    expect(ref.positive.some((c) => c.el >= 30)).toBe(true);
    expect(ref.positive.some((c) => c.el > 0 && c.el <= 5)).toBe(true);
    for (const c of ref.positive) {
      const base = {
        frequencyGHz: c.f,
        lowerHeightKm: c.hl,
        upperHeightKm: c.hu,
        surfaceWaterVapourDensityGm3: c.rho0,
        layering: c.layering,
        lines,
      };
      const one = slantPathGasAttenuationP676Annex1({ ...base, elevationDeg: c.el });
      const prep = prepareSlantPathP676Annex1(base).attenuationAt(c.el);
      for (const r of [one, prep]) {
        expect(r.iLower).toBe(c.iLower);
        expect(r.iUpper).toBe(c.iUpper);
        expect(r.layers).toBe(c.layers);
        expect(Math.abs(r.m - Number(c.m))).toBeLessThan(1e-14 + 1e-10 * Number(c.m));
        expect(dbOk(r.attenuationDb, c.attenuation)).toBe(true);
        expect(Math.abs(r.bendingRad - Number(c.bending))).toBeLessThan(1e-12 + 1e-8 * Number(c.bending));
      }
    }
  });

  it('negative elevation: grazing height (eq. 20), Path 1, Path 2 and the sum', () => {
    expect(ref.negative.length).toBeGreaterThanOrEqual(3);
    for (const c of ref.negative) {
      const hg = grazingHeightP676({ stationHeightKm: c.h1, elevationDeg: c.el, surfaceWaterVapourDensityGm3: c.rho0 });
      expect(Math.abs(hg - Number(c.grazing))).toBeLessThan(1e-9);
      const r = slantPathGasAttenuationP676Annex1NegativeElevation({
        frequencyGHz: c.f,
        stationHeightKm: c.h1,
        elevationDeg: c.el,
        surfaceWaterVapourDensityGm3: c.rho0,
        lines,
      });
      expect(Math.abs(r.grazingHeightKm - Number(c.grazing))).toBeLessThan(1e-9);
      expect(dbOk(r.path1Db, c.path1)).toBe(true);
      expect(dbOk(r.path2Db, c.path2)).toBe(true);
      expect(dbOk(r.attenuationDb, c.attenuation)).toBe(true);
    }
  });
});
