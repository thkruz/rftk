import { afterAll, describe, expect, it } from 'vitest';
import { rainRateExceededP837, rainRateMonthlyModelP837 } from '../src';
import { loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('rain-rate');
afterAll(() => rec.flush());

// The workbook stops its search when the probability reached is within 0.001 % of the target
// (relative error in P of 1e-5). rftk solves to the double-precision limit, so the two roots differ by
// up to 1e-5 / |d ln P / d ln R|. Over the 35 workbook rows the slope is at least 0.82 (finite difference on the annual
// mixture), so the stopping error is at most 1.22e-5 relative; 2e-5 keeps a margin.
const SHEET_STOP: Tolerance = {
  abs: 1e-6,
  rel: 2e-5,
  why: 'workbook bisection stop criterion, 1e-5 relative in P, divided by the tail slope',
};
const DOUBLE_REPRO: Tolerance = { abs: 1e-14, rel: 1e-10, why: 'double-precision reproduction of SG3 workbook formulas' };

const months = (v: Record<string, number>, prefix: string): number[] =>
  Array.from({ length: 12 }, (_, i) => v[`${prefix}${String(i + 1).padStart(2, '0')}`]!);

describe('P.837 Annex 1 rainfall rate against SG3 ValEx P.837-7 Rp (cross-edition: equations equal in P.837-8)', () => {
  const units: Record<string, string> = { p: '%', P0annual: '%', Rp: 'mm/h' };
  for (let i = 1; i <= 12; i++) {
    units[`mt${String(i).padStart(2, '0')}`] = 'mm';
    units[`t${String(i).padStart(2, '0')}`] = 'degC';
  }
  const fx = loadFixture('sg3-valex-8.3.1/p837-7-rainfall-rate.json', units, 35);

  it.skipIf(PRIVATE_ABSENT).each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const args = { monthlyRainfallMm: months(v, 'mt'), monthlyTemperatureC: months(v, 't') };
    const model = rainRateMonthlyModelP837(args);
    rec.checkRow(fx, row, 'P0annual', model.p0AnnualPercent, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Rp', rainRateExceededP837({ ...args, percent: v.p! }), SHEET_STOP);
  });

  it('returns zero when p is not below the annual probability of rain', () => {
    const args = { monthlyRainfallMm: Array.from({ length: 12 }, () => 80), monthlyTemperatureC: Array.from({ length: 12 }, () => 15) };
    const p0 = rainRateMonthlyModelP837(args).p0AnnualPercent;
    expect(rainRateExceededP837({ ...args, percent: p0 * 1.01 })).toBe(0);
  });

  it('rejects arrays that are not twelve months long', () => {
    expect(() => rainRateMonthlyModelP837({ monthlyRainfallMm: [1], monthlyTemperatureC: [1] })).toThrow(RangeError);
  });
});
