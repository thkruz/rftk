import { expect } from 'vitest';
import { type AuroralLossSeasonTablesP533, type AuroralLossTableP533, auroralLossDbP533, auroralLossPointDbP533 } from '../../src/index';

export interface LhPoint {
  rangeKm: number;
  month: number;
  lat: number;
  g: number;
  t: number;
  lhDb: number;
}
export interface LhCases {
  points: LhPoint[];
  edge: LhPoint[];
  zero: LhPoint[];
  means: { rangeKm: number; month: number; midPathT: number; points: { lat: number; g: number }[]; lhDb: string }[];
}
export interface TableCell {
  part: 'short' | 'long';
  season: 'winter' | 'equinox' | 'summer';
  latLowerDeg: number;
  timeStartHour: number;
  valueDb: number;
}

export const LAT_EDGES = [42.5, 47.5, 52.5, 57.5, 62.5, 67.5, 72.5, 77.5];
export const TIME_STARTS = [1, 4, 7, 10, 13, 16, 19, 22];
/** A cell that is not transcribed holds this marker, which a correct lookup never returns. */
export const MARK = 1e6;

/** Builds an AuroralLossTableP533 from a list of cells; every cell not in the list holds the marker. */
export function buildTable(cells: readonly TableCell[]): AuroralLossTableP533 {
  const mk = (): AuroralLossSeasonTablesP533 => {
    const grid = () => Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => MARK));
    return { winter: grid() as number[][], equinox: grid() as number[][], summer: grid() as number[][] };
  };
  const table = { shortRange: mk(), longRange: mk() };
  for (const c of cells) {
    const part = c.part === 'short' ? table.shortRange : table.longRange;
    (part[c.season][LAT_EDGES.indexOf(c.latLowerDeg)] as number[])[TIME_STARTS.indexOf(c.timeStartHour)] = c.valueDb;
  }
  return table;
}

const point = (table: AuroralLossTableP533, c: LhPoint) =>
  auroralLossPointDbP533({
    table,
    rangeKm: c.rangeKm,
    month: c.month,
    latitudeDeg: c.lat,
    geomagneticLatitudeDeg: c.g,
    midPathLocalTimeHours: c.t,
  });

export function checkSelection(table: AuroralLossTableP533, cases: LhCases): void {
  for (const c of cases.points) {
    const got = point(table, c);
    expect(got).toBe(c.lhDb);
    expect(got).not.toBe(MARK);
  }
}
export function checkEdges(table: AuroralLossTableP533, cases: LhCases): void {
  expect(cases.edge.length).toBeGreaterThanOrEqual(5);
  for (const c of cases.edge) expect(point(table, c)).toBe(c.lhDb);
}
export function checkZero(table: AuroralLossTableP533, cases: LhCases): void {
  expect(cases.zero.length).toBeGreaterThanOrEqual(4);
  for (const c of cases.zero) expect(point(table, c)).toBe(0);
}
/** Mean over control points with one mid-path local time; relative 1e-14. Returns how many cases held a point below 42.5 deg. */
export function checkMeans(table: AuroralLossTableP533, cases: LhCases): number {
  let low = 0;
  for (const c of cases.means) {
    if (c.points.some((p) => Math.abs(p.g) < 42.5)) low++;
    const got = auroralLossDbP533({
      table,
      rangeKm: c.rangeKm,
      month: c.month,
      midPathLocalTimeHours: c.midPathT,
      points: c.points.map((p) => ({ latitudeDeg: p.lat, geomagneticLatitudeDeg: p.g })),
    });
    const want = Number(c.lhDb);
    expect(Math.abs(got - want)).toBeLessThanOrEqual(1e-14 * Math.max(1, Math.abs(want)));
  }
  return low;
}
