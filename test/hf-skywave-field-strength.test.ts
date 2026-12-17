import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AuroralLossSeasonTablesP533,
  type AuroralLossTableP533,
  auroralLossControlPointsP533,
  auroralLossDbP533,
  auroralLossLatitudeBinP533,
  auroralLossPointDbP533,
  auroralLossSeasonP533,
  auroralLossTimeBinP533,
  basicTransmissionLossDbP533,
  combineModeFieldStrengthsP533,
  geomagneticLatitudeDegP533,
  modeFieldStrengthDbuvmP533,
  P533_AURORAL_LOSS_LATITUDE_BINS,
  P533_AURORAL_LOSS_MIN_GEOMAGNETIC_LATITUDE_DEG,
  P533_AURORAL_LOSS_SHORT_RANGE_LIMIT_KM,
  P533_AURORAL_LOSS_TIME_BINS,
  P533_EXCESS_LOSS_DB,
  RftkDomainError,
  standardModeFieldStrengthP533,
  virtualSlantRangeKmP533,
} from '../src/index';

type Hemi = 'N' | 'S';
interface Pt {
  hemi: Hemi;
  g: number;
  t: number;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p533-hf-field-strength-reference.json', import.meta.url), 'utf8')) as {
  points: { part: string; hemi: Hemi; month: number; g: number; t: number; rangeKm: number; lhDb: number }[];
  edge: { rangeKm: number; month: number; hemi: Hemi; g: number; t: number; lhDb: number }[];
  zero: { rangeKm: number; month: number; hemi: Hemi; g: number; t: number; lhDb: number }[];
  means: { rangeKm: number; month: number; points: Pt[]; lhDb: string }[];
  slant: { d: number; n: number; deltaDeg: number; pKm: string }[];
  assemble: {
    f: number;
    pt: number;
    gt: number;
    pPrime: number;
    li: number;
    lm: number;
    lg: number;
    lh: number;
    lz: number;
    lbDb: string;
    ewDb: string;
  }[];
  combine: { modes: { e: number; screened: boolean }[]; esDb: string }[];
  geomag: { lat: number; lon: number; gnDeg: string }[];
};
const fx = JSON.parse(readFileSync(new URL('./fixtures/p533-14-table2-cells.json', import.meta.url), 'utf8')) as {
  latitudeEdges: number[];
  timeStarts: number[];
  cells: { part: 'short' | 'long'; season: 'winter' | 'equinox' | 'summer'; latLowerDeg: number; timeStartHour: number; valueDb: number }[];
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

// Sparse table: only the transcribed cells hold printed values; every other cell is a marker that must never be returned.
const MARK = 1e6;
function buildTable(): AuroralLossTableP533 {
  const mk = (): AuroralLossSeasonTablesP533 => {
    const grid = () => Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => MARK));
    return { winter: grid() as number[][], equinox: grid() as number[][], summer: grid() as number[][] };
  };
  const table = { shortRange: mk(), longRange: mk() };
  for (const c of fx.cells) {
    const part = c.part === 'short' ? table.shortRange : table.longRange;
    (part[c.season][fx.latitudeEdges.indexOf(c.latLowerDeg)] as number[])[fx.timeStarts.indexOf(c.timeStartHour)] = c.valueDb;
  }
  return table;
}
const table = buildTable();

describe('ITU-R P.533-14 L_h lookup (section 5.2.2, Table 2 selection; caller-supplied table)', () => {
  it('fixture holds 22 transcribed cells', () => {
    expect(fx.cells.length).toBe(22);
  });

  it('selects the printed cell for 200 random points (range class, season incl. Southern reversal, latitude and time bin, time wrap, sign of G_n)', () => {
    for (const c of ref.points) {
      const got = auroralLossPointDbP533({
        table,
        rangeKm: c.rangeKm,
        month: c.month,
        hemisphere: c.hemi,
        geomagneticLatitudeDeg: c.g,
        localTimeHours: c.t,
      });
      expect(got).toBe(c.lhDb);
      expect(got).not.toBe(MARK);
    }
  });

  it('bin edges: range 2500 km is part a), 42.5 deg is in the lowest bin, t = 22 and t = 0.5 are in the 22-01 bin', () => {
    expect(ref.edge.length).toBeGreaterThanOrEqual(5);
    for (const c of ref.edge) {
      expect(
        auroralLossPointDbP533({
          table,
          rangeKm: c.rangeKm,
          month: c.month,
          hemisphere: c.hemi,
          geomagneticLatitudeDeg: c.g,
          localTimeHours: c.t,
        }),
      ).toBe(c.lhDb);
    }
  });

  it('is exactly 0 dB below 42.5 deg absolute geomagnetic latitude, in either hemisphere', () => {
    for (const c of ref.zero) {
      expect(
        auroralLossPointDbP533({
          table,
          rangeKm: c.rangeKm,
          month: c.month,
          hemisphere: c.hemi,
          geomagneticLatitudeDeg: c.g,
          localTimeHours: c.t,
        }),
      ).toBe(0);
    }
  });

  it('mean over control points (60 cases of 1 to 5 points, some below 42.5 deg counted as 0): relative 1e-14', () => {
    for (const c of ref.means) {
      const got = auroralLossDbP533({
        table,
        rangeKm: c.rangeKm,
        month: c.month,
        points: c.points.map((p) => ({ hemisphere: p.hemi, geomagneticLatitudeDeg: p.g, localTimeHours: p.t })),
      });
      const want = Number(c.lhDb);
      expect(Math.abs(got - want)).toBeLessThanOrEqual(1e-14 * Math.max(1, Math.abs(want)));
    }
  });

  it('bin helpers: latitude bins by printed edges, time bins by printed ranges with the 22-01 wrap; constants as printed', () => {
    expect([42.5, 47.4999, 47.5, 52.5, 57.5, 62.5, 67.5, 72.5, 77.4999, 77.5, 90].map(auroralLossLatitudeBinP533)).toEqual([
      0, 0, 1, 2, 3, 4, 5, 6, 6, 7, 7,
    ]);
    expect(() => auroralLossLatitudeBinP533(42.4999)).toThrow(RftkDomainError);
    expect([1, 3.9999, 4, 7, 10, 13, 16, 19, 22, 23.9999, 0, 0.9999, 24, 25].map(auroralLossTimeBinP533)).toEqual([
      0, 0, 1, 2, 3, 4, 5, 6, 7, 7, 7, 7, 7, 0,
    ]);
    expect(P533_AURORAL_LOSS_MIN_GEOMAGNETIC_LATITUDE_DEG).toBe(42.5);
    expect(P533_AURORAL_LOSS_SHORT_RANGE_LIMIT_KM).toBe(2500);
    expect(P533_AURORAL_LOSS_LATITUDE_BINS).toBe(8);
    expect(P533_AURORAL_LOSS_TIME_BINS).toBe(8);
  });

  it('seasons: December to February winter, June to August summer, reversed in the south, equinox unchanged', () => {
    expect(auroralLossSeasonP533(12, 'N')).toBe('winter');
    expect(auroralLossSeasonP533(12, 'S')).toBe('summer');
    expect(auroralLossSeasonP533(6, 'S')).toBe('winter');
    expect(auroralLossSeasonP533(9, 'S')).toBe('equinox');
    expect(auroralLossSeasonP533(5, 'N')).toBe('equinox');
  });

  it('Table 1d control points by mode and path length', () => {
    expect(auroralLossControlPointsP533('F2', 1500, 3000)).toEqual(['M']);
    expect(auroralLossControlPointsP533('E', 3000, 0)).toEqual(['T+1000', 'M', 'R-1000']);
    expect(auroralLossControlPointsP533('F2', 3000, 3500)).toEqual(['T+1000', 'M', 'R-1000']);
    expect(auroralLossControlPointsP533('F2', 6000, 3500)).toEqual(['T+1000', 'T+d0/2', 'M', 'R-d0/2', 'R-1000']);
    expect(() => auroralLossControlPointsP533('E', 5000, 0)).toThrow(RftkDomainError);
    expect(() => auroralLossControlPointsP533('F2', 9000, 3500)).toThrow(RftkDomainError);
  });

  it('dipole geomagnetic latitude matches the 40-digit evaluation (60 points)', () => {
    for (const c of ref.geomag) expect(Math.abs(geomagneticLatitudeDegP533(c.lat, c.lon) - Number(c.gnDeg))).toBeLessThan(1e-11);
    expect(geomagneticLatitudeDegP533(78.5, -68.2)).toBeCloseTo(90, 9);
  });
});

describe('ITU-R P.533-14 field-strength assembly (equations 17, 18, 19, 28)', () => {
  it('virtual slant range, equation 19, matches 40 digits (relative 1e-13)', () => {
    for (const c of ref.slant)
      expect(rel(virtualSlantRangeKmP533({ hopLengthKm: c.d, hops: c.n, elevationDeg: c.deltaDeg }), Number(c.pKm))).toBeLessThan(1e-13);
  });

  it('L_b and E_w, equations 18 and 17, match 40 digits (absolute 1e-11 dB)', () => {
    for (const c of ref.assemble) {
      const lb = basicTransmissionLossDbP533({
        frequencyMHz: c.f,
        virtualSlantRangeKm: c.pPrime,
        absorptionLossDb: c.li,
        aboveMufLossDb: c.lm,
        groundReflectionLossDb: c.lg,
        auroralLossDb: c.lh,
        excessLossDb: c.lz,
      });
      expect(Math.abs(lb - Number(c.lbDb))).toBeLessThan(1e-11);
      const ew = modeFieldStrengthDbuvmP533({
        frequencyMHz: c.f,
        transmitterPowerDbkw: c.pt,
        transmitAntennaGainDb: c.gt,
        basicTransmissionLossDb: lb,
      });
      expect(Math.abs(ew - Number(c.ewDb))).toBeLessThan(1e-11);
    }
  });

  it('mode combination, equation 28, matches 40 digits and excludes screened modes (40 cases)', () => {
    for (const c of ref.combine) {
      const got = combineModeFieldStrengthsP533(c.modes.map((m) => ({ fieldStrengthDbuvm: m.e, screened: m.screened })));
      expect(Math.abs(got - Number(c.esDb))).toBeLessThan(1e-12);
    }
    expect(
      combineModeFieldStrengthsP533([
        { fieldStrengthDbuvm: 20, screened: false },
        { fieldStrengthDbuvm: 20, screened: false },
      ]),
    ).toBeCloseTo(20 + 10 * Math.log10(2), 12);
    expect(() => combineModeFieldStrengthsP533([{ fieldStrengthDbuvm: 20, screened: true }])).toThrow(RftkDomainError);
  });

  it('P533_EXCESS_LOSS_DB is 8.72 and the standard wrapper uses it unless overridden', () => {
    expect(P533_EXCESS_LOSS_DB).toBe(8.72);
    const base = {
      frequencyMHz: 10,
      transmitterPowerDbkw: 0,
      transmitAntennaGainDb: 0,
      virtualSlantRangeKm: 1000,
      absorptionLossDb: 5,
      aboveMufLossDb: 0,
      groundReflectionLossDb: 0,
      auroral: { table, rangeKm: 1000, month: 1, points: [{ hemisphere: 'N' as const, geomagneticLatitudeDeg: 62.5, localTimeHours: 5 }] },
    };
    const a = standardModeFieldStrengthP533(base);
    expect(a.auroralLossDb).toBe(16);
    // 32.45 + 20 + 60 + 5 + 16 + 8.72
    expect(a.basicTransmissionLossDb).toBeCloseTo(142.17, 12);
    expect(a.fieldStrengthDbuvm).toBeCloseTo(136.6 + 20 - 142.17, 12);
    expect(standardModeFieldStrengthP533({ ...base, excessLossDb: 0 }).basicTransmissionLossDb).toBeCloseTo(133.45, 12);
  });
});
