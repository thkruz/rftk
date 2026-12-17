import { describe, expect, it } from 'vitest';
import { type ItuMapGrid, monthlyRainfallMapValueP837, rainRate001MapValueP837 } from '../src/index';
import { P837_MT_MAP_SPEC, P837_R001_MAP_SPEC, readItuMapFile } from '../src/node/itu-maps-node';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

// Fixture: 2 x 2 cells of MT_Month01..12.TXT and R001.TXT (ITU-R P.837-8 supplement) around eight SG3 ValEx sites, built by
// validation/reference/itu-maps-p837.py. Expected values: SG3 ValEx rev 8.3.0 sheet "P.837-7 Rp" (MT_ii columns F to Q, R_p at
// 0.01 % column AQ) and, for off-node points, scipy RegularGridInterpolator in that script.
interface Tile {
  latStartDeg: number;
  lonStartDeg: number;
  rows: number;
  cols: number;
  values: number[];
}
interface Fx {
  sites: { sheetRow: number; lat: number; lon: number; mt: number[]; rp001: number }[];
  mtTiles: Tile[][];
  r001Tiles: Tile[];
  probes: { kind: 'mt' | 'r001'; siteIndex: number; lat: number; lon: number; month?: number; expected: number }[];
}
const fx = readPrivateJson<Fx>('validation/fixtures/itu-maps/p837-8-tiles.json', {} as Fx);
const grid = (t: Tile, step: number): ItuMapGrid => ({
  latStartDeg: t.latStartDeg,
  latStepDeg: step,
  lonStartDeg: t.lonStartDeg,
  lonStepDeg: step,
  rows: 2,
  cols: 2,
  values: t.values,
});
// Measured maximum deviation 3.4e-12 mm over 96 values of 0 to 300 mm (double-precision bilinear against an Excel-evaluated workbook).
const TOL_MT = 1e-10;
// P.837-8 Annex 1 note 1: the R001 map differs from the full method by less than 0.3 mm/h over more than 99.9 % of the Earth.
const NOTE1_MM_PER_H = 0.3;

describe('P.837-8 map lookups', () => {
  it.skipIf(PRIVATE_ABSENT)('MT_ii matches SG3 ValEx at the eight sites for all twelve months', () => {
    fx.sites.forEach((s, i) => {
      s.mt.forEach((expected, m) => {
        const v = monthlyRainfallMapValueP837(grid((fx.mtTiles[m] as Tile[])[i] as Tile, 0.25), s.lat, s.lon);
        expect(Math.abs(v - expected), `row ${s.sheetRow} month ${m + 1}`).toBeLessThan(TOL_MT);
      });
    });
  });
  it.skipIf(PRIVATE_ABSENT)('R_0.01 map value agrees with the ValEx full-method R_p within the P.837-8 note 1 bound', () => {
    fx.sites.forEach((s, i) => {
      const v = rainRate001MapValueP837(grid(fx.r001Tiles[i] as Tile, 0.125), s.lat, s.lon);
      expect(Math.abs(v - s.rp001), `row ${s.sheetRow}`).toBeLessThan(NOTE1_MM_PER_H);
    });
  });
  it.skipIf(PRIVATE_ABSENT)('off-node points match scipy bilinear interpolation of the same cells', () => {
    for (const p of fx.probes) {
      const g =
        p.kind === 'mt'
          ? grid((fx.mtTiles[(p.month as number) - 1] as Tile[])[p.siteIndex] as Tile, 0.25)
          : grid(fx.r001Tiles[p.siteIndex] as Tile, 0.125);
      const v = p.kind === 'mt' ? monthlyRainfallMapValueP837(g, p.lat, p.lon) : rainRate001MapValueP837(g, p.lat, p.lon);
      expect(Math.abs(v - p.expected), JSON.stringify(p)).toBeLessThan(1e-9);
    }
  });
});

// Optional heavy test: the full maps from a directory the caller owns. RFTK_ITU_P837_DIR holds R001.TXT and MT_Month01..12.TXT.
const dir = process.env.RFTK_ITU_P837_DIR;
describe.skipIf(!dir || PRIVATE_ABSENT)('P.837-8 from the full maps (RFTK_ITU_P837_DIR)', () => {
  it('matches SG3 ValEx', () => {
    const r = readItuMapFile(dir as string, 'R001.TXT', P837_R001_MAP_SPEC);
    const mt = Array.from({ length: 12 }, (_, m) =>
      readItuMapFile(dir as string, `MT_Month${String(m + 1).padStart(2, '0')}.TXT`, P837_MT_MAP_SPEC),
    );
    for (const s of fx.sites) {
      expect(Math.abs(rainRate001MapValueP837(r, s.lat, s.lon) - s.rp001), `row ${s.sheetRow}`).toBeLessThan(NOTE1_MM_PER_H);
      for (const [m, e] of s.mt.entries())
        expect(Math.abs(monthlyRainfallMapValueP837(mt[m] as ItuMapGrid, s.lat, s.lon) - e)).toBeLessThan(TOL_MT);
    }
  });
});
