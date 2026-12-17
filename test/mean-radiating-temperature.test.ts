import { describe, expect, it } from 'vitest';
import { meanRadiatingTemperatureP372, RftkDomainError } from '../src/index';
import { P372_TMR_COEFFICIENTS } from '../src/link/p372-18-tmr-table';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';

const ref = readPrivateJson<{
  columnSums: number[];
  everyTenthRow: number[][];
  cases: { f: number; ts: number; ps: number; rho: number; tmr: number }[];
}>('validation/reference/p372-tmr-reference.json', { columnSums: [], everyTenthRow: [], cases: [] });

describe('ITU-R P.372-18 mean radiating temperature (equations 11 and 13)', () => {
  it.skipIf(PRIVATE_ABSENT)('the embedded table equals the Tmr_approx.txt data file: 399 rows, column sums and every tenth row', () => {
    expect(P372_TMR_COEFFICIENTS.length).toBe(399);
    for (let k = 0; k < 5; k++) {
      const sum = P372_TMR_COEFFICIENTS.reduce((s, row) => s + (row[k] as number), 0);
      expect(Math.abs(sum / (ref.columnSums[k] as number) - 1), `column ${k}`).toBeLessThan(1e-12);
    }
    ref.everyTenthRow.forEach((row, n) => {
      expect([...(P372_TMR_COEFFICIENTS[n * 10] as readonly number[])]).toEqual(row);
    });
  });
  it.skipIf(PRIVATE_ABSENT)('clear-sky T_mr with frequency interpolation matches 40-digit mpmath from the data file at 64 cases', () => {
    for (const c of ref.cases) {
      const t = meanRadiatingTemperatureP372({
        frequencyGHz: c.f,
        surfaceTemperatureK: c.ts,
        surfacePressureHPa: c.ps,
        surfaceWaterVapourGm3: c.rho,
        weather: 'clear',
      });
      expect(Math.abs(t / c.tmr - 1), JSON.stringify(c)).toBeLessThan(1e-12);
    }
  });
  it('clear-sky T_mr is linear in surface temperature, pressure and water vapour (eq 11) and linear in frequency inside a table cell (eq 13), synthetic inputs', () => {
    const base = {
      frequencyGHz: 20,
      surfaceTemperatureK: 288,
      surfacePressureHPa: 1013,
      surfaceWaterVapourGm3: 8,
      weather: 'clear' as const,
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
    // midpoint of a 0.5 GHz table cell equals the mean of its two ends
    const mid = t({ frequencyGHz: 20.25 });
    expect(Math.abs(mid / ((t({ frequencyGHz: 20 }) + t({ frequencyGHz: 20.5 })) / 2) - 1)).toBeLessThan(1e-12);
  });
  it('rain gives 275 K for 1 to 55 GHz and rejects frequencies outside each range', () => {
    const ok = { frequencyGHz: 20, surfaceTemperatureK: 288, surfacePressureHPa: 1013, surfaceWaterVapourGm3: 8 };
    expect(meanRadiatingTemperatureP372({ ...ok, weather: 'rain' })).toBe(275);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 56, weather: 'rain' })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 0.9, weather: 'clear' })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 200.5, weather: 'clear' })).toThrow(RftkDomainError);
    expect(meanRadiatingTemperatureP372({ ...ok, frequencyGHz: 200, weather: 'clear' })).toBeGreaterThan(0);
  });
  it('rejects non-positive surface temperature or pressure and negative water vapour', () => {
    const ok = {
      frequencyGHz: 20,
      surfaceTemperatureK: 288,
      surfacePressureHPa: 1013,
      surfaceWaterVapourGm3: 8,
      weather: 'clear' as const,
    };
    expect(() => meanRadiatingTemperatureP372({ ...ok, surfaceTemperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...ok, surfacePressureHPa: 0 })).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureP372({ ...ok, surfaceWaterVapourGm3: -1 })).toThrow(RftkDomainError);
  });
});
