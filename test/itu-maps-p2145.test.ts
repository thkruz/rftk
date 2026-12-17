import { describe, expect, it } from 'vitest';
import {
  gridCellP1144,
  type ItuCcdfMapLevel,
  type ItuMapGrid,
  type P2145Quantity,
  RftkDomainError,
  scaleToHeightP2145,
  surfaceMeanP2145,
  surfaceStatisticP2145,
} from '../src/index';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

// Fixture: only the 2 x 2 grid cells around each ValEx location, from the ITU-R P.2145-0 annual supplement maps, built by
// validation/scripts/extract_p2145_tiles.py. Expected values: SG3 ValEx rev 8.3.0 sheet "P.2145 CLIMATIC_MAPS_GAS_ATT", case 1.
type Cell = number[];
interface Site {
  lat: number;
  lon: number;
  latStartDeg: number;
  lonStartDeg: number;
  groundHeightKm: Cell;
  scaleHeight: Record<P2145Quantity, Cell>;
  mean: Record<P2145Quantity, Cell>;
  levels: Record<P2145Quantity, { percent: number; values: Cell }[]>;
}
interface Case {
  sheetRow: number;
  lat: number;
  lon: number;
  heightKm: number;
  percent: number;
  expected: { mean: Record<P2145Quantity, number>; exceeded: Record<P2145Quantity, number> };
}
const fx = readPrivateJson<{
  sites: Site[];
  cases: Case[];
  mapValueCount: number;
}>('validation/fixtures/itu-maps/p2145-0-gas-tiles.json', { sites: [], cases: [], mapValueCount: 0 });

const QUANTITIES: P2145Quantity[] = ['waterVapourDensity', 'pressure', 'temperature', 'integratedWaterVapour'];
const grid = (s: Site, values: Cell): ItuMapGrid => ({
  latStartDeg: s.latStartDeg,
  latStepDeg: 0.25,
  lonStartDeg: s.lonStartDeg,
  lonStepDeg: 0.25,
  rows: 2,
  cols: 2,
  values,
});
const siteOf = (c: { lat: number; lon: number }) => fx.sites.find((s) => s.lat === c.lat && s.lon === c.lon) as Site;
const mapsOf = (s: Site, q: P2145Quantity) => ({ scaleHeight: grid(s, s.scaleHeight[q]), groundHeightKm: grid(s, s.groundHeightKm) });
const levelsOf = (s: Site, q: P2145Quantity): ItuCcdfMapLevel[] =>
  s.levels[q].map((l) => ({ exceedancePercent: l.percent, grid: grid(s, l.values) }));

// The workbook prints 15 significant digits and evaluates the same scaling, bilinear and log10 steps in double precision:
// observed worst relative error 4.9e-15 (mean 2.5e-15), so 1e-12 leaves a 200-fold margin for operation order.
const TOL = 1e-12;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('P.2145-0 section 2 gas-attenuation map interpolation', () => {
  it.skipIf(PRIVATE_ABSENT)('fixture stays within the PR #49 scale of about 1,800 map numbers', () => {
    expect(fx.mapValueCount).toBeLessThanOrEqual(1800);
  });

  it.skipIf(PRIVATE_ABSENT)('annual mean maps (2.2) match SG3 ValEx P.2145 case 1', () => {
    let worst = 0;
    for (const c of fx.cases) {
      const s = siteOf(c);
      for (const q of QUANTITIES) {
        const v = surfaceMeanP2145(q, grid(s, s.mean[q]), mapsOf(s, q), c.heightKm, c.lat, c.lon);
        worst = Math.max(worst, rel(v, c.expected.mean[q]));
      }
    }
    expect(worst).toBeLessThan(TOL);
  });

  it.skipIf(PRIVATE_ABSENT)('annual CCDF maps (2.1) match SG3 ValEx P.2145 case 1', () => {
    let worst = 0;
    for (const c of fx.cases) {
      const s = siteOf(c);
      for (const q of QUANTITIES) {
        const v = surfaceStatisticP2145(q, levelsOf(s, q), mapsOf(s, q), c.heightKm, c.percent, c.lat, c.lon);
        worst = Math.max(worst, rel(v, c.expected.exceeded[q]));
      }
    }
    expect(worst).toBeLessThan(TOL);
  });

  it('height scaling step f: exponential for pressure and vapour, linear lapse for temperature', () => {
    expect(scaleToHeightP2145('pressure', 1000, 7, 0, 7)).toBeCloseTo(1000 / Math.E, 12);
    expect(scaleToHeightP2145('waterVapourDensity', 10, 2, 1, 0)).toBeCloseTo(10 * Math.exp(0.5), 12);
    expect(scaleToHeightP2145('integratedWaterVapour', 10, 2, 1, 3)).toBeCloseTo(10 * Math.exp(-1), 12);
    expect(scaleToHeightP2145('temperature', 280, -6.5, 0, 2)).toBe(267);
  });

  it('rejects a probability outside the tabulated range and an empty level set', () => {
    const sg = (values: number[]): ItuMapGrid => ({
      latStartDeg: 10,
      latStepDeg: 0.25,
      lonStartDeg: 20,
      lonStepDeg: 0.25,
      rows: 2,
      cols: 2,
      values,
    });
    const q: P2145Quantity = 'pressure';
    const maps = { scaleHeight: sg([2, 2, 2, 2]), groundHeightKm: sg([0.1, 0.2, 0.3, 0.4]) };
    const levels: ItuCcdfMapLevel[] = [0.1, 1, 10].map((p, k) => ({
      exceedancePercent: p,
      grid: sg([1, 2, 3, 4].map((x) => 900 + x + k)),
    }));
    expect(() => surfaceStatisticP2145(q, levels, maps, 0, 50, 10.1, 20.1)).toThrow(RftkDomainError);
    expect(() => surfaceStatisticP2145(q, [], maps, 0, 1, 10.1, 20.1)).toThrow(RftkDomainError);
  });

  it('gridCellP1144 gives the four surrounding points and bilinear weights (hand calculation)', () => {
    const g: ItuMapGrid = {
      latStartDeg: 10,
      latStepDeg: 0.25,
      lonStartDeg: 20,
      lonStepDeg: 0.25,
      rows: 2,
      cols: 3,
      values: [0, 1, 2, 3, 4, 5],
    };
    // 10.1 and 20.05 are not exact doubles, hence 12 digits. fr = 0.1/0.25 = 0.4 and fc = 0.05/0.25 = 0.2 in the first cell: weights (0.6 x 0.8, 0.6 x 0.2, 0.4 x 0.8, 0.4 x 0.2)
    const c = gridCellP1144(g, 10.1, 20.05);
    expect([...c.indices]).toEqual([0, 1, 3, 4]);
    expect(c.weights[0]).toBeCloseTo(0.48, 12);
    expect(c.weights[1]).toBeCloseTo(0.12, 12);
    expect(c.weights[2]).toBeCloseTo(0.32, 12);
    expect(c.weights[3]).toBeCloseTo(0.08, 12);
    expect(c.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    // second cell: a point in column 1 to 2
    expect([...gridCellP1144(g, 10.25, 20.4).indices]).toEqual([1, 2, 4, 5]);
    expect(() => gridCellP1144(g, 11, 20.1)).toThrow(RftkDomainError);
  });
});
