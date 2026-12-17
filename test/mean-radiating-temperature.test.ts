import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { meanRadiatingTemperatureP372, type P372TmrTable, parseP372TmrTable, RftkDomainError } from '../src/index';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';
import { privateRuntimeTableText } from './helpers/private-data';

interface PrivateRef {
  columnSums: number[];
  everyTenthRow: number[][];
  cases: { f: number; ts: number; ps: number; rho: number; tmr: number }[];
}
interface SyntheticRef {
  tmrTable: number[][];
  tmrCases: { f: number; ts: number; ps: number; rho: number; tmr: number }[];
}
const syn = JSON.parse(
  readFileSync(new URL('../validation/reference/frequency-table-synthetic-reference.json', import.meta.url), 'utf8'),
) as SyntheticRef;
const synTable: P372TmrTable = { rows: syn.tmrTable };
const ok = { frequencyGHz: 20, surfaceTemperatureK: 288, surfacePressureHPa: 1013, surfaceWaterVapourGm3: 8 };

describe('ITU-R P.372-18 mean radiating temperature (equations 11 and 13)', () => {
  it.skipIf(PRIVATE_ABSENT)('the embedded table equals the Tmr_approx.txt data file: 399 rows, column sums and every tenth row', () => {
    const table = parseP372TmrTable(privateRuntimeTableText('p372Tmr') as string);
    const ref = readPrivateJson<PrivateRef>('validation/reference/p372-tmr-reference.json', {
      columnSums: [],
      everyTenthRow: [],
      cases: [],
    });
    expect(table.rows.length).toBe(399);
    for (let k = 0; k < 5; k++) {
      const sum = table.rows.reduce((s, row) => s + (row[k] as number), 0);
      expect(Math.abs(sum / (ref.columnSums[k] as number) - 1), `column ${k}`).toBeLessThan(1e-12);
    }
    ref.everyTenthRow.forEach((row, n) => {
      expect([...(table.rows[n * 10] as readonly number[])]).toEqual(row);
    });
  });
  it.skipIf(PRIVATE_ABSENT)('clear-sky T_mr with frequency interpolation matches 40-digit mpmath from the data file at 64 cases', () => {
    const table = parseP372TmrTable(privateRuntimeTableText('p372Tmr') as string);
    const ref = readPrivateJson<PrivateRef>('validation/reference/p372-tmr-reference.json', {
      columnSums: [],
      everyTenthRow: [],
      cases: [],
    });
    for (const c of ref.cases) {
      const t = meanRadiatingTemperatureP372({
        frequencyGHz: c.f,
        surfaceTemperatureK: c.ts,
        surfacePressureHPa: c.ps,
        surfaceWaterVapourGm3: c.rho,
        weather: 'clear',
        table,
      });
      expect(Math.abs(t / c.tmr - 1), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });
  it('clear-sky T_mr interpolates a synthetic non-uniform table and matches exact rational arithmetic at 7 cases', () => {
    for (const c of syn.tmrCases) {
      const t = meanRadiatingTemperatureP372({
        frequencyGHz: c.f,
        surfaceTemperatureK: c.ts,
        surfacePressureHPa: c.ps,
        surfaceWaterVapourGm3: c.rho,
        weather: 'clear',
        table: synTable,
      });
      expect(Math.abs(t / c.tmr - 1), JSON.stringify(c)).toBeLessThan(1e-14);
    }
  });
  it('clear-sky T_mr is linear in surface temperature, pressure and water vapour (eq 11) and linear in frequency inside a table cell (eq 13), synthetic inputs', () => {
    const base = {
      frequencyGHz: 15,
      surfaceTemperatureK: 288,
      surfacePressureHPa: 1013,
      surfaceWaterVapourGm3: 8,
      weather: 'clear' as const,
      table: synTable,
    };
    const t = (o: Partial<typeof base>) => meanRadiatingTemperatureP372({ ...base, ...o });
    const t0 = t({});
    const cTs = (t({ surfaceTemperatureK: 298 }) - t0) / 10;
    const cPs = (t({ surfacePressureHPa: 1113 }) - t0) / 100;
    const cRho = (t({ surfaceWaterVapourGm3: 18 }) - t0) / 10;
    const lin = (ts: number, ps: number, rho: number) => t0 + cTs * (ts - 288) + cPs * (ps - 1013) + cRho * (rho - 8);
    for (const [ts, ps, rho] of [
      [250, 900, 0],
      [310, 1050, 25],
      [273.15, 500, 3.3],
    ] as const) {
      expect(
        Math.abs(t({ surfaceTemperatureK: ts, surfacePressureHPa: ps, surfaceWaterVapourGm3: rho }) / lin(ts, ps, rho) - 1),
      ).toBeLessThan(1e-9);
    }
    // midpoint of a table cell (15 to 20 GHz of the synthetic table) equals the mean of its two ends
    const mid = t({ frequencyGHz: 17.5 });
    expect(Math.abs(mid / ((t({ frequencyGHz: 15 }) + t({ frequencyGHz: 20 })) / 2) - 1)).toBeLessThan(1e-12);
  });
  it('rain gives 275 K for 1 to 55 GHz and rejects frequencies outside each range', () => {
    expect(meanRadiatingTemperatureP372({ ...ok, weather: 'rain' })).toBe(275);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 56, weather: 'rain' })).toThrow(RftkDomainError);
    const wide: P372TmrTable = {
      rows: [
        [1, 70, 0.6, 0.01, 0.2],
        [200, 60, 0.7, 0.01, 0.3],
      ],
    };
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 0.9, weather: 'clear', table: wide })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 200.5, weather: 'clear', table: wide })).toThrow(RftkDomainError);
    expect(meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 200, weather: 'clear', table: wide })).toBeGreaterThan(0);
  });
  it('clear weather without a table, or with a table that does not cover the frequency, throws an error naming the table', () => {
    // biome-ignore lint/suspicious/noExplicitAny: deliberately calls without the required table
    expect(() => meanRadiatingTemperatureP372({ ...ok, weather: 'clear' } as any)).toThrow(/P\.372-18 Tmr_approx table is required/);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 5, weather: 'clear', table: synTable })).toThrow(
      /P\.372-18 Tmr_approx table/,
    );
    expect(() => meanRadiatingTemperatureP372({ ...ok, weather: 'clear', table: { rows: [[10, 1, 1, 1]] } as never })).toThrow(
      /P\.372-18 Tmr_approx/,
    );
  });
  it('rejects non-positive surface temperature or pressure and negative water vapour', () => {
    const base = { ...ok, weather: 'clear' as const, table: synTable };
    expect(() => meanRadiatingTemperatureP372({ ...base, surfaceTemperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...base, surfacePressureHPa: 0 })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...base, surfaceWaterVapourGm3: -1 })).toThrow(RftkDomainError);
  });
});
