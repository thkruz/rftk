import { describe, expect, it } from 'vitest';
import {
  ccdfMapValueP840,
  gridValueBilinearP1144,
  type ItuCcdfMapLevel,
  type ItuMapGrid,
  parseItuMapText,
  RftkDomainError,
} from '../src/index';
import { P840_ANNUAL_LEVELS, P840_MAP_SPEC, readItuMapFile } from '../src/node/itu-maps-node';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

// Fixture: only the 2 x 2 grid cells around each ValEx location, from the ITU-R P.840-9 supplement L_*.TXT maps, built by
// validation/reference/itu-maps-p840.py. Expected values: SG3 ValEx rev 8.3.0 sheet P840_9_L (workbook) and, for points
// between grid nodes, scipy RegularGridInterpolator plus numpy log10 interpolation in that script.
interface Tile {
  latStartDeg: number;
  lonStartDeg: number;
  rows: number;
  cols: number;
  values: number[];
}
interface Level {
  percent: number;
  file: string;
  tiles: Tile[];
}
interface Fx {
  locations: { lat: number; lon: number }[];
  annualLevels: Level[];
  monthlyLevels: Record<string, Level[]>;
  annualCases: { sheetRow: number; lat: number; lon: number; percent: number; expected: number }[];
  monthlyCases: { sheetRow: number; lat: number; lon: number; percent: number; expected: Record<string, number> }[];
  probes: { lat: number; lon: number; percent: number; month: number | null; expected: number }[];
}
const fx = readPrivateJson<Fx>('validation/fixtures/itu-maps/p840-9-l-tiles.json', {} as Fx);

const grid = (t: Tile): ItuMapGrid => ({
  latStartDeg: t.latStartDeg,
  latStepDeg: 0.25,
  lonStartDeg: t.lonStartDeg,
  lonStepDeg: 0.25,
  rows: t.rows,
  cols: t.cols,
  values: t.values,
});
const levelsAt = (levels: Level[], lat: number, lon: number): ItuCcdfMapLevel[] => {
  const i = fx.locations.findIndex((l) => l.lat === lat && l.lon === lon);
  return levels.map((l) => ({ exceedancePercent: l.percent, grid: grid(l.tiles[i] as Tile) }));
};
// The workbook prints 15 significant digits and Excel evaluates the same bilinear and log10 steps in double precision.
const TOL = 1e-10;
// Monthly workbook values differ from a double-precision evaluation of the published maps by up to 2.9e-8 (kg/m2), random in sign,
// about the single-precision epsilon times the value. The cause is suspected (the workbook author's map storage), not observed.
// 1e-7 is the smallest round bound above that measured deviation; the annual cases agree to 1e-10 with the same code.
const TOL_MONTHLY = 1e-7;

describe('P.840-9 section 4.2.1 integrated cloud liquid water L(p) lookup', () => {
  it.skipIf(PRIVATE_ABSENT)('annual L(p) matches SG3 ValEx P840_9_L case 1', () => {
    for (const c of fx.annualCases) {
      const v = ccdfMapValueP840(levelsAt(fx.annualLevels, c.lat, c.lon), c.percent, c.lat, c.lon);
      expect(Math.abs(v - c.expected), `row ${c.sheetRow}`).toBeLessThan(TOL);
    }
  });
  it.skipIf(PRIVATE_ABSENT)('monthly L(p) matches SG3 ValEx P840_9_L case 2', () => {
    for (const c of fx.monthlyCases) {
      for (const m of ['2', '5', '8', '11']) {
        const v = ccdfMapValueP840(levelsAt(fx.monthlyLevels[m] as Level[], c.lat, c.lon), c.percent, c.lat, c.lon);
        expect(Math.abs(v - (c.expected[m] as number)), `row ${c.sheetRow} month ${m}`).toBeLessThan(TOL_MONTHLY);
      }
    }
  });
  it.skipIf(PRIVATE_ABSENT)('off-node points match scipy bilinear plus numpy log10 interpolation', () => {
    for (const p of fx.probes) {
      const levels = p.month === null ? fx.annualLevels : (fx.monthlyLevels[String(p.month)] as Level[]);
      const loc = fx.locations.find((l) => p.lat >= l.lat && p.lat <= l.lat + 0.25 && p.lon >= l.lon && p.lon <= l.lon + 0.25);
      const v = ccdfMapValueP840(levelsAt(levels, (loc as { lat: number }).lat, (loc as { lon: number }).lon), p.percent, p.lat, p.lon);
      expect(Math.abs(v - p.expected), JSON.stringify(p)).toBeLessThan(TOL);
    }
  });
  it('rejects a probability outside the tabulated range and a location outside the tile', () => {
    const sg = { latStartDeg: 0, latStepDeg: 0.25, lonStartDeg: 0, lonStepDeg: 0.25, rows: 2, cols: 2, values: [1, 2, 3, 4] };
    const lv: ItuCcdfMapLevel[] = [0.1, 1, 10].map((p, k) => ({
      exceedancePercent: p,
      grid: { ...sg, values: sg.values.map((x) => x / (k + 1)) },
    }));
    expect(() => ccdfMapValueP840(lv, 0.005, 0, 0)).toThrow(RftkDomainError);
    expect(() => ccdfMapValueP840(lv, 90, 0, 0)).toThrow(RftkDomainError);
    expect(() => ccdfMapValueP840(lv, 1, 10, 0)).toThrow(RftkDomainError);
    expect(() => ccdfMapValueP840([], 1, 0, 0)).toThrow(RftkDomainError);
  });
});

describe('bilinear grid interpolation (P.1144 Annex 1 as cited by P.837-8, P.839-4, P.840-9, P.2145-0)', () => {
  const g: ItuMapGrid = { latStartDeg: 10, latStepDeg: -1, lonStartDeg: 0, lonStepDeg: 1, rows: 2, cols: 3, values: [1, 2, 4, 3, 5, 9] };
  it('returns grid values at nodes and the exact bilinear value inside a cell (hand calculation)', () => {
    expect(gridValueBilinearP1144(g, 10, 0)).toBe(1);
    expect(gridValueBilinearP1144(g, 9, 2)).toBe(9);
    // lat 9.75 (25 % toward row 1), lon 0.5: (1*.75*.5 + 2*.75*.5 + 3*.25*.5 + 5*.25*.5) = 2.125
    expect(gridValueBilinearP1144(g, 9.75, 0.5)).toBeCloseTo(2.125, 14);
  });
  it('wraps longitude modulo 360 and rejects points outside the span', () => {
    expect(gridValueBilinearP1144(g, 10, 360)).toBe(1);
    expect(gridValueBilinearP1144(g, 10, -358)).toBeCloseTo(4, 12);
    expect(() => gridValueBilinearP1144(g, 10, 180)).toThrow(RftkDomainError);
    expect(() => gridValueBilinearP1144(g, 11, 0)).toThrow(RftkDomainError);
    expect(() => gridValueBilinearP1144({ ...g, values: [1, 2] }, 10, 0)).toThrow(RftkDomainError);
  });
  it('parses an ITU text map and rejects a short or malformed file', () => {
    const p = parseItuMapText('1 2 4\r\n3\t5 9\r\n', { latStartDeg: 10, latStepDeg: -1, lonStartDeg: 0, lonStepDeg: 1, rows: 2, cols: 3 });
    expect(Array.from(p.values)).toEqual([1, 2, 4, 3, 5, 9]);
    expect(() => parseItuMapText('1 2 3', { latStartDeg: 10, latStepDeg: -1, lonStartDeg: 0, lonStepDeg: 1, rows: 2, cols: 3 })).toThrow(
      RftkDomainError,
    );
    expect(() =>
      parseItuMapText('1 x 3 4 5 6', { latStartDeg: 10, latStepDeg: -1, lonStartDeg: 0, lonStepDeg: 1, rows: 2, cols: 3 }),
    ).toThrow(RftkDomainError);
  });
});

// Optional heavy test: the full ITU maps, read from a directory the caller owns (never shipped with rftk).
// RFTK_ITU_P840_ANNUAL_DIR holds the extracted annual L_*.TXT files of the P.840-9 supplement.
const dir = process.env.RFTK_ITU_P840_ANNUAL_DIR;
describe.skipIf(!dir || PRIVATE_ABSENT)('P.840-9 L(p) from the full annual maps (RFTK_ITU_P840_ANNUAL_DIR)', () => {
  it('matches the SG3 ValEx annual cases', () => {
    const levels = P840_ANNUAL_LEVELS.map((l) => ({
      exceedancePercent: l.percent,
      grid: readItuMapFile(dir as string, l.file, P840_MAP_SPEC),
    }));
    for (const c of fx.annualCases) {
      expect(Math.abs(ccdfMapValueP840(levels, c.percent, c.lat, c.lon) - c.expected), `row ${c.sheetRow}`).toBeLessThan(TOL);
    }
  });
});
