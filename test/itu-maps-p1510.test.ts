import { describe, expect, it } from 'vitest';
import { type ItuMapGrid, monthlyRainfallMapValueP837, rainRateExceededP837, surfaceTemperatureMapValueP1510 } from '../src/index';
import { P1510_T_MAP_SPEC, readItuMapFile } from '../src/node/itu-maps-node';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

// Fixture: 2 x 2 cells of T_Annual.TXT and T_Month01..12.TXT (ITU-R P.1510-1 supplement) around the fifteen SG3 ValEx sites, built by
// validation/reference/itu-maps-p1510.py. Expected values: SG3 ValEx rev 8.3.0 sheet "P.1510 Surf_temp" (annual T column E, T_ii
// columns F to Q) and, for off-node points, scipy RegularGridInterpolator in that script. The P.837-8 fixture supplies the MT cells.
interface Tile {
  latStartDeg: number;
  lonStartDeg: number;
  rows: number;
  cols: number;
  values: number[];
}
interface Fx {
  sites: { sheetRow: number; lat: number; lon: number; annual: number; monthly: number[] }[];
  tiles: Tile[][]; // [0] annual, [1..12] months; then per site
  rainSites: { sheetRow: number; lat: number; lon: number; tiiC: number[] }[];
  rainTiles: Tile[][]; // [month][rain site]
  probes: { siteIndex: number; lat: number; lon: number; map: number; expected: number }[];
}
interface Fx837 {
  sites: { sheetRow: number; lat: number; lon: number; mt: number[]; rp001: number }[];
  mtTiles: Tile[][];
}
const read = <T>(name: string): T => readPrivateJson<T>(`validation/fixtures/itu-maps/${name}`, {} as T);
const fx = read<Fx>('p1510-1-tiles.json');
const fx837 = read<Fx837>('p837-8-tiles.json');
const grid = (t: Tile, step: number): ItuMapGrid => ({
  latStartDeg: t.latStartDeg,
  latStepDeg: step,
  lonStartDeg: t.lonStartDeg,
  lonStepDeg: step,
  rows: 2,
  cols: 2,
  values: t.values,
});
const tg = (map: number, site: number): ItuMapGrid => grid((fx.tiles[map] as Tile[])[site] as Tile, 0.75);
// The workbook prints 15 significant digits; one bilinear combination of values near 200 to 310 K in double precision.
const TOL_K = 1e-9;
// rainRateExceededP837 solves to the double-precision limit; the workbook bisection stops at 1e-5 relative in P, which is at most
// 1.22e-5 relative in R (slope of the annual mixture at least 0.82, see test/rain-rate.test.ts); 2e-5 keeps a margin.
const SHEET_STOP_REL = 2e-5;
const SHEET_STOP_ABS = 1e-6;

describe('P.1510-1 surface temperature map lookup', () => {
  it.skipIf(PRIVATE_ABSENT)('annual and monthly T match SG3 ValEx at the fifteen sites (poles, date line and equator included)', () => {
    fx.sites.forEach((s, i) => {
      expect(Math.abs(surfaceTemperatureMapValueP1510(tg(0, i), s.lat, s.lon) - s.annual), `row ${s.sheetRow} annual`).toBeLessThan(TOL_K);
      s.monthly.forEach((expected, m) => {
        const v = surfaceTemperatureMapValueP1510(tg(m + 1, i), s.lat, s.lon);
        expect(Math.abs(v - expected), `row ${s.sheetRow} month ${m + 1}`).toBeLessThan(TOL_K);
      });
    });
  });
  it.skipIf(PRIVATE_ABSENT)('off-node points match scipy bilinear interpolation of the same cells', () => {
    expect(fx.probes.length).toBeGreaterThan(0);
    for (const p of fx.probes) {
      expect(Math.abs(surfaceTemperatureMapValueP1510(tg(p.map, p.siteIndex), p.lat, p.lon) - p.expected), JSON.stringify(p)).toBeLessThan(
        1e-9,
      );
    }
  });
  it.skipIf(PRIVATE_ABSENT)(
    'MT maps (P.837-8) and T maps (P.1510-1) drive the P.837-8 method to the ValEx R_p at 0.01 % at the eight rain sites',
    () => {
      fx837.sites.forEach((s, i) => {
        const rs = fx.rainSites[i] as Fx['rainSites'][number];
        expect(rs.lat === s.lat && rs.lon === s.lon, `row ${s.sheetRow} same site`).toBe(true);
        const mt = s.mt.map((_, m) => monthlyRainfallMapValueP837(grid((fx837.mtTiles[m] as Tile[])[i] as Tile, 0.25), s.lat, s.lon));
        const t = s.mt.map(
          (_, m) => surfaceTemperatureMapValueP1510(grid((fx.rainTiles[m] as Tile[])[i] as Tile, 0.75), s.lat, s.lon) - 273.15,
        );
        for (const [m, v] of t.entries())
          expect(Math.abs(v - (rs.tiiC[m] as number)), `row ${s.sheetRow} T_ii month ${m + 1}`).toBeLessThan(TOL_K);
        const rp = rainRateExceededP837({ monthlyRainfallMm: mt, monthlyTemperatureC: t, percent: 0.01 });
        expect(Math.abs(rp - s.rp001), `row ${s.sheetRow}: ${rp} vs ${s.rp001}`).toBeLessThan(SHEET_STOP_ABS + SHEET_STOP_REL * s.rp001);
      });
    },
  );
});

// Optional heavy test: the full maps from a directory the caller owns. RFTK_ITU_P1510_DIR holds T_Annual.TXT and T_Month01..12.TXT.
const dir = process.env.RFTK_ITU_P1510_DIR;
describe.skipIf(!dir || PRIVATE_ABSENT)('P.1510-1 from the full maps (RFTK_ITU_P1510_DIR)', () => {
  it('matches SG3 ValEx at the fifteen sites', () => {
    const annual = readItuMapFile(dir as string, 'T_Annual.TXT', P1510_T_MAP_SPEC);
    const months = Array.from({ length: 12 }, (_, m) =>
      readItuMapFile(dir as string, `T_Month${String(m + 1).padStart(2, '0')}.TXT`, P1510_T_MAP_SPEC),
    );
    for (const s of fx.sites) {
      expect(Math.abs(surfaceTemperatureMapValueP1510(annual, s.lat, s.lon) - s.annual), `row ${s.sheetRow}`).toBeLessThan(TOL_K);
      for (const [m, e] of s.monthly.entries())
        expect(
          Math.abs(surfaceTemperatureMapValueP1510(months[m] as ItuMapGrid, s.lat, s.lon) - e),
          `row ${s.sheetRow} m${m + 1}`,
        ).toBeLessThan(TOL_K);
    }
  });
});
