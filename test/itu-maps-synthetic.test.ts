import { describe, expect, it } from 'vitest';
import {
  type ItuMapGrid,
  isothermHeightKmP839,
  monthlyRainfallMapValueP837,
  P838_FREQUENCY_RANGE_GHZ,
  RftkDomainError,
  rainCoefficientsP838,
  rainHeightKmP839,
  rainRate001MapValueP837,
  surfaceTemperatureMapValueP1510,
} from '../src';

// Synthetic grids with distinct entries (not ITU data). Expected values are the bilinear interpolation of P.1144 Annex 1
// evaluated here from first principles (fractions of the surrounding cell), independent of the library.
const grid: ItuMapGrid = {
  latStartDeg: 10,
  latStepDeg: 0.25,
  lonStartDeg: 20,
  lonStepDeg: 0.25,
  rows: 3,
  cols: 4,
  values: [3.5, 7.25, 11, 2, 9.5, 4, 13.75, 8, 1.25, 6, 5.5, 12],
};
const at = (r: number, c: number): number => grid.values[r * grid.cols + c] as number;
const expected = (lat: number, lon: number): number => {
  const fr = (lat - grid.latStartDeg) / grid.latStepDeg;
  const fc = (lon - grid.lonStartDeg) / grid.lonStepDeg;
  const r = Math.floor(fr);
  const c = Math.floor(fc);
  const a = fr - r;
  const b = fc - c;
  return (1 - a) * (1 - b) * at(r, c) + (1 - a) * b * at(r, c + 1) + a * (1 - b) * at(r + 1, c) + a * b * at(r + 1, c + 1);
};
const points: readonly (readonly [number, number])[] = [
  [10, 20],
  [10.1, 20.05],
  [10.3, 20.6],
  [10.49, 20.74],
  [10.25, 20.5],
];

describe('map lookups on synthetic grids (P.1144 Annex 1 bilinear interpolation, independent expectation)', () => {
  it.each([
    ['P.1510-1 surface temperature', surfaceTemperatureMapValueP1510],
    ['P.837-8 monthly rainfall MT', monthlyRainfallMapValueP837],
    ['P.837-8 R_0.01 map', rainRate001MapValueP837],
    ['P.839-4 isotherm height h_0', isothermHeightKmP839],
  ] as const)('%s lookup equals the hand-evaluated bilinear value at nodes and inside cells', (_name, fn) => {
    for (const [lat, lon] of points) expect(Math.abs(fn(grid, lat, lon) - expected(lat, lon))).toBeLessThan(1e-12);
  });

  it('longitude wraps modulo 360 and a point outside the grid is rejected', () => {
    expect(Math.abs(surfaceTemperatureMapValueP1510(grid, 10.1, 20.05 + 360) - expected(10.1, 20.05))).toBeLessThan(1e-9);
    expect(() => surfaceTemperatureMapValueP1510(grid, 12, 20.1)).toThrow(RftkDomainError);
  });

  it('P.839-4 rain height is h_0 + 0.36 km', () => {
    for (const h0 of [0, 1.234, 4.9]) expect(rainHeightKmP839(h0)).toBeCloseTo(h0 + 0.36, 12);
  });
});

describe('P.838-3 frequency range, synthetic edge checks', () => {
  it('range is 1 to 1000 GHz: both edges accepted, outside rejected', () => {
    expect([...P838_FREQUENCY_RANGE_GHZ]).toEqual([1, 1000]);
    expect(() => rainCoefficientsP838(1)).not.toThrow();
    expect(() => rainCoefficientsP838(1000)).not.toThrow();
    expect(() => rainCoefficientsP838(0.99)).toThrow(RftkDomainError);
    expect(() => rainCoefficientsP838(1000.1)).toThrow(RftkDomainError);
  });
});
