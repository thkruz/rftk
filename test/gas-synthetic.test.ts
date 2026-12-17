import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  oxygenStatisticalAttenuationP676Annex2,
  parseP676H0Table,
  parseP676LineTables,
  parseP676OxygenLines,
  parseP676WaterVapourLines,
  prepareSlantPathP676Annex1,
  RftkDomainError,
  slantPathGasAttenuationP676Annex1,
  slantPathGasAttenuationP676Annex2,
  specificGasAttenuationP676,
} from '../src/index';
import { readP676H0Table, readP676LineTableFiles, readP676LineTables } from '../src/node/itu-tables-node';
import { SYNTHETIC_P676 as ref, SYNTHETIC_H0, SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';

// SYNTHETIC tables (made-up numbers, not ITU data) and expected values: validation/reference/p676-line-synthetic.py
// (the printed equations of P.676-13 in 40-digit arithmetic). Tolerance: the library evaluates the same closed forms in
// IEEE double; a 6-term sum with exp and powers loses at most a few 1e-16 relative per term, so 1e-12 relative is
// far above rounding and far below any wrong-equation error (a wrong line-width term changes results at the 1e-3 level).
const REL = 1e-12;
const rel = (a: number, b: string) => Math.abs(a - Number(b)) / Math.max(Math.abs(Number(b)), 1e-300);

describe('P.676-13 Annex 1 line summation with caller-supplied line tables (synthetic lines)', () => {
  it('specific attenuation: e, d, N", gamma_o and gamma_w equal the 40-digit equations 1-9 at 9 synthetic cases', () => {
    for (const c of ref.specific) {
      const g = specificGasAttenuationP676({
        frequencyGHz: c.f,
        dryPressureHPa: c.p,
        temperatureK: c.T,
        waterVapourDensityGm3: c.rho,
        lines: SYNTHETIC_LINES,
      });
      expect(rel(g.vapourPressureHPa, c.e)).toBeLessThan(REL);
      expect(rel(g.debyeWidthGHz, c.d)).toBeLessThan(REL);
      expect(rel(g.nppOxygen, c.nppOxygen)).toBeLessThan(REL);
      expect(rel(g.nppWater, c.nppWater)).toBeLessThan(REL);
      expect(rel(g.oxygenDbPerKm, c.gammaO)).toBeLessThan(REL);
      expect(rel(g.waterVapourDbPerKm, c.gammaW)).toBeLessThan(REL);
    }
  });

  it('the result depends on the supplied lines: dropping a line changes gamma by that line contribution', () => {
    const c = ref.specific[2]!;
    const input = { frequencyGHz: c.f, dryPressureHPa: c.p, temperatureK: c.T, waterVapourDensityGm3: c.rho };
    const all = specificGasAttenuationP676({ ...input, lines: SYNTHETIC_LINES });
    const fewer = specificGasAttenuationP676({
      ...input,
      lines: { oxygen: SYNTHETIC_LINES.oxygen.slice(0, 2), waterVapour: SYNTHETIC_LINES.waterVapour },
    });
    expect(fewer.oxygenDbPerKm).not.toBe(all.oxygenDbPerKm);
    expect(fewer.waterVapourDbPerKm).toBe(all.waterVapourDbPerKm);
  });

  it('line order does not matter', () => {
    const c = ref.specific[3]!;
    const input = { frequencyGHz: c.f, dryPressureHPa: c.p, temperatureK: c.T, waterVapourDensityGm3: c.rho };
    const a = specificGasAttenuationP676({ ...input, lines: SYNTHETIC_LINES });
    const b = specificGasAttenuationP676({
      ...input,
      lines: { oxygen: [...SYNTHETIC_LINES.oxygen].reverse(), waterVapour: [...SYNTHETIC_LINES.waterVapour].reverse() },
    });
    expect(rel(b.totalDbPerKm, String(a.totalDbPerKm))).toBeLessThan(1e-14);
  });

  it('vacuum (p = 0, rho = 0) gives exactly zero for any line table', () => {
    const g = specificGasAttenuationP676({
      frequencyGHz: 95,
      dryPressureHPa: 0,
      temperatureK: 288.15,
      waterVapourDensityGm3: 0,
      lines: SYNTHETIC_LINES,
    });
    expect(g.totalDbPerKm).toBe(0);
  });

  it('the slant path functions accept the table and validate it before integrating', () => {
    const base = {
      frequencyGHz: 22.5,
      lowerHeightKm: 0,
      upperHeightKm: 100,
      surfaceWaterVapourDensityGm3: 7.5,
      layering: 'fixed' as const,
    };
    const one = slantPathGasAttenuationP676Annex1({ ...base, elevationDeg: 30, lines: SYNTHETIC_LINES });
    const prepared = prepareSlantPathP676Annex1({ ...base, lines: SYNTHETIC_LINES }).attenuationAt(30);
    expect(one.layers).toBe(922);
    expect(one.attenuationDb).toBeGreaterThan(0);
    expect(Object.is(one.attenuationDb, prepared.attenuationDb)).toBe(true);
    expect(() => prepareSlantPathP676Annex1({ ...base, lines: undefined as never })).toThrow(/line tables are required/);
  });
});

describe('P.676-13 Annex 2 with caller-supplied line and h0 tables (synthetic tables)', () => {
  it('instantaneous slant path: gamma_o, gamma_w, h_o (interpolated), h_w, zenith values and attenuation equal the 40-digit equations at 5 cases', () => {
    for (const c of ref.annex2) {
      const r = slantPathGasAttenuationP676Annex2({
        frequencyGHz: c.f,
        elevationDeg: c.el,
        surfacePressureHPa: c.Ps,
        surfaceTemperatureK: c.T,
        surfaceWaterVapourDensityGm3: c.rho,
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
      });
      expect(rel(r.dryPressureHPa, c.dryPressure)).toBeLessThan(REL);
      expect(rel(r.oxygenSpecificDbPerKm, c.gammaO)).toBeLessThan(REL);
      expect(rel(r.waterVapourSpecificDbPerKm, c.gammaW)).toBeLessThan(REL);
      expect(rel(r.oxygenEquivalentHeightKm, c.hO)).toBeLessThan(1e-11); // h_o is a sum of terms of both signs
      expect(rel(r.waterVapourEquivalentHeightKm, c.hW)).toBeLessThan(REL);
      expect(rel(r.oxygenZenithDb, c.oxygenZenith)).toBeLessThan(1e-11);
      expect(rel(r.waterVapourZenithDb, c.waterZenith)).toBeLessThan(REL);
      expect(rel(r.attenuationDb, c.attenuation)).toBeLessThan(1e-11);
    }
  });

  it('statistical oxygen term: gamma_o at the mean, h_o at the exceedance conditions, 3 cases', () => {
    for (const c of ref.statistical) {
      const r = oxygenStatisticalAttenuationP676Annex2({
        frequencyGHz: c.f,
        elevationDeg: c.el,
        mean: { pressureHPa: c.mean[0]!, temperatureK: c.mean[1]!, waterVapourDensityGm3: c.mean[2]! },
        atExceedance: { pressureHPa: c.exceed[0]!, temperatureK: c.exceed[1]!, waterVapourDensityGm3: c.exceed[2]! },
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
      });
      expect(rel(r.specificDbPerKm, c.gammaO)).toBeLessThan(REL);
      expect(rel(r.equivalentHeightKm, c.hO)).toBeLessThan(1e-11);
      expect(rel(r.zenithDb, c.zenith)).toBeLessThan(1e-11);
      expect(rel(r.attenuationDb, c.attenuation)).toBeLessThan(1e-11);
    }
  });

  it('h0 interpolation is linear between the supplied rows on an uneven grid and reproduces a node exactly', () => {
    const at = (f: number) =>
      slantPathGasAttenuationP676Annex2({
        frequencyGHz: f,
        elevationDeg: 90,
        surfacePressureHPa: 1013.25,
        surfaceTemperatureK: 288.15,
        surfaceWaterVapourDensityGm3: 7.5,
        lines: SYNTHETIC_LINES,
        h0Table: SYNTHETIC_H0,
      }).oxygenEquivalentHeightKm;
    const h = (row: readonly number[]) => row[1]! + row[2]! * 288.15 + row[3]! * 1013.25 + row[4]! * 7.5;
    expect(at(10)).toBeCloseTo(h(SYNTHETIC_H0.rows[1]!), 12);
    expect(at(20)).toBeCloseTo(0.5 * (h(SYNTHETIC_H0.rows[1]!) + h(SYNTHETIC_H0.rows[2]!)), 12);
  });
});

describe('P.676-13 line and h0 table provider: missing tables, parsing and loaders', () => {
  const gas = { frequencyGHz: 12, dryPressureHPa: 1000, temperatureK: 288, waterVapourDensityGm3: 7 };
  const annex2 = {
    frequencyGHz: 12,
    elevationDeg: 30,
    surfacePressureHPa: 1013,
    surfaceTemperatureK: 288,
    surfaceWaterVapourDensityGm3: 7,
  };

  it('a missing or incomplete line table throws RftkDomainError naming the table', () => {
    expect(() => specificGasAttenuationP676({ ...gas, lines: undefined as never })).toThrow(/P\.676-13 Annex 1 line tables are required/);
    expect(() => specificGasAttenuationP676({ ...gas, lines: { waterVapour: SYNTHETIC_LINES.waterVapour } as never })).toThrow(
      /oxygen line table/,
    );
    expect(() => specificGasAttenuationP676({ ...gas, lines: { oxygen: SYNTHETIC_LINES.oxygen } as never })).toThrow(
      /water vapour line table/,
    );
    expect(() =>
      specificGasAttenuationP676({ ...gas, lines: { oxygen: [[1, 2, 3]], waterVapour: SYNTHETIC_LINES.waterVapour } as never }),
    ).toThrow(RftkDomainError);
    expect(() => specificGasAttenuationP676({ ...gas, lines: { oxygen: [], waterVapour: SYNTHETIC_LINES.waterVapour } })).toThrow(
      RftkDomainError,
    );
  });

  it('a missing h0 table throws RftkDomainError naming the table; a table that does not cover the frequency throws', () => {
    expect(() => slantPathGasAttenuationP676Annex2({ ...annex2, lines: SYNTHETIC_LINES, h0Table: undefined as never })).toThrow(
      /Annex 2 h0 coefficient table is required/,
    );
    expect(() =>
      slantPathGasAttenuationP676Annex2({
        ...annex2,
        lines: SYNTHETIC_LINES,
        h0Table: {
          rows: [
            [20, 0, 0, 0, 0],
            [30, 0, 0, 0, 0],
          ],
        },
      }),
    ).toThrow(/outside the 20 to 30 GHz range covered by the supplied P\.676-13 Annex 2 h0 coefficient table/);
  });

  it('an Annex 2 call needs both tables and an Annex 1 call needs only the line tables', () => {
    expect(() => slantPathGasAttenuationP676Annex2({ ...annex2, lines: undefined as never, h0Table: SYNTHETIC_H0 })).toThrow(
      /line tables are required/,
    );
    expect(() => specificGasAttenuationP676({ ...gas, lines: SYNTHETIC_LINES })).not.toThrow();
  });

  it('parsers: combined JSON, ITU-Rpy style CSV with header, whitespace rows, JSON rows; malformed input is rejected', () => {
    const json = JSON.stringify({ schema: 'x', oxygen: SYNTHETIC_LINES.oxygen, waterVapour: SYNTHETIC_LINES.waterVapour });
    expect(parseP676LineTables(json)).toEqual(SYNTHETIC_LINES);
    const csv = (rows: readonly (readonly number[])[]) => `f0, a1, a2, a3, a4, a5, a6\r\n${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
    expect(parseP676OxygenLines(csv(SYNTHETIC_LINES.oxygen))).toEqual(SYNTHETIC_LINES.oxygen);
    expect(parseP676WaterVapourLines(SYNTHETIC_LINES.waterVapour.map((r) => r.join(' ')).join('\n'))).toEqual(SYNTHETIC_LINES.waterVapour);
    expect(parseP676OxygenLines(JSON.stringify({ rows: SYNTHETIC_LINES.oxygen }))).toEqual(SYNTHETIC_LINES.oxygen);
    expect(parseP676OxygenLines(JSON.stringify(SYNTHETIC_LINES.oxygen))).toEqual(SYNTHETIC_LINES.oxygen);
    expect(() => parseP676LineTables('not json')).toThrow(RftkDomainError);
    expect(() => parseP676LineTables(JSON.stringify({ oxygen: SYNTHETIC_LINES.oxygen }))).toThrow(/water vapour line table/);
    expect(() => parseP676OxygenLines('50.5, 1, 2, 3')).toThrow(RftkDomainError);
    expect(() => parseP676OxygenLines('50.5, 1, 2, 3, 4, 5, x')).toThrow(/non-finite/);
    const h0text = `f, a0, b0, c0, d0\n${SYNTHETIC_H0.rows.map((r) => r.join(', ')).join('\n')}\n`;
    expect(parseP676H0Table(h0text)).toEqual(SYNTHETIC_H0);
    expect(() => parseP676H0Table('1, 2, 3\n2, 3, 4')).toThrow(RftkDomainError);
    expect(() => parseP676H0Table('2, 0, 0, 0, 0\n1, 0, 0, 0, 0')).toThrow(/strictly increasing/);
  });

  it('node loaders read the combined JSON, the two native line files and the h0 file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-p676-'));
    try {
      const combined = join(dir, 'lines.json');
      const ox = join(dir, 'ox.txt');
      const wv = join(dir, 'wv.txt');
      const h0 = join(dir, 'h0.txt');
      writeFileSync(combined, JSON.stringify({ oxygen: SYNTHETIC_LINES.oxygen, waterVapour: SYNTHETIC_LINES.waterVapour }));
      writeFileSync(ox, `f0, a1, a2, a3, a4, a5, a6\n${SYNTHETIC_LINES.oxygen.map((r) => r.join(',')).join('\n')}\n`);
      writeFileSync(wv, `f0, b1, b2, b3, b4, b5, b6\n${SYNTHETIC_LINES.waterVapour.map((r) => r.join(',')).join('\n')}\n`);
      writeFileSync(h0, `f, a0, b0, c0, d0\n${SYNTHETIC_H0.rows.map((r) => r.join(',')).join('\n')}\n`);
      expect(readP676LineTables(combined)).toEqual(SYNTHETIC_LINES);
      expect(readP676LineTableFiles(ox, wv)).toEqual(SYNTHETIC_LINES);
      expect(readP676H0Table(h0)).toEqual(SYNTHETIC_H0);
      expect(() => readP676LineTables(join(dir, 'missing.json'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
