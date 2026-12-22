import { describe, expect, it } from 'vitest';
import { type ItuMapGrid, isothermHeightKmP839, rainHeightKmP839 } from '../src/index';
import { P839_MAP_SPEC, readItuMapFile } from '../src/node/itu-maps-node';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

// Fixture: 2 x 2 cells of h0.txt (ITU-R P.839-4 supplement) around the eight SG3 ValEx sites, built by
// validation/reference/itu-maps-p839.py. Expected values: SG3 ValEx rev 8.3.0 sheet "P.839-4 Rain_Height" (h_0 column F, h_R
// column G) and, for off-node points, scipy RegularGridInterpolator in that script.
interface Tile {
  latStartDeg: number;
  lonStartDeg: number;
  rows: number;
  cols: number;
  values: number[];
}
interface Fx {
  sites: { sheetRow: number; lat: number; lon: number; expectedH0Km: number; expectedHrKm: number }[];
  tiles: Tile[];
  probes: { siteIndex: number; lat: number; lon: number; expected: number }[];
}
const fx = readPrivateJson<Fx>('validation/fixtures/itu-maps/p839-4-h0-tiles.json', {} as Fx);
const grid = (t: Tile): ItuMapGrid => ({
  latStartDeg: t.latStartDeg,
  latStepDeg: -1.5,
  lonStartDeg: t.lonStartDeg,
  lonStepDeg: 1.5,
  rows: 2,
  cols: 2,
  values: t.values,
});
// The workbook prints 15 significant digits; one bilinear combination of values near 1 to 5 km in double precision.
const TOL = 1e-12;

describe('P.839-4 h_0 map lookup', () => {
  it.skipIf(PRIVATE_ABSENT)('h_0 and h_R match SG3 ValEx at the eight sites', () => {
    fx.sites.forEach((s, i) => {
      const h0 = isothermHeightKmP839(grid(fx.tiles[i] as Tile), s.lat, s.lon);
      expect(Math.abs(h0 - s.expectedH0Km), `row ${s.sheetRow}`).toBeLessThan(TOL);
      expect(Math.abs(rainHeightKmP839(h0) - s.expectedHrKm), `row ${s.sheetRow} h_R`).toBeLessThan(TOL);
    });
  });
  it.skipIf(PRIVATE_ABSENT)('off-node points match scipy bilinear interpolation of the same cells', () => {
    for (const p of fx.probes) {
      expect(
        Math.abs(isothermHeightKmP839(grid(fx.tiles[p.siteIndex] as Tile), p.lat, p.lon) - p.expected),
        JSON.stringify(p),
      ).toBeLessThan(TOL);
    }
  });
});

// Optional heavy test: the full map from a directory the caller owns. RFTK_ITU_P839_DIR holds h0.txt.
const dir = process.env.RFTK_ITU_P839_DIR;
describe.skipIf(!dir || PRIVATE_ABSENT)('P.839-4 h_0 from the full map (RFTK_ITU_P839_DIR)', () => {
  it('matches SG3 ValEx at the eight sites', () => {
    const g = readItuMapFile(dir as string, 'h0.txt', P839_MAP_SPEC);
    for (const s of fx.sites)
      expect(Math.abs(isothermHeightKmP839(g, s.lat, s.lon) - s.expectedH0Km), `row ${s.sheetRow}`).toBeLessThan(TOL);
  });
});
