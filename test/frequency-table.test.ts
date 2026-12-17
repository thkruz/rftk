import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type FrequencyTableSpec,
  parseFrequencyTable,
  parseP372TmrTable,
  parseP676Part2KvTable,
  RftkDomainError,
  slantPathGasAttenuationStatisticalP676Annex2,
  waterVapourStatisticalAttenuationP676Annex2,
} from '../src/index';
import { readP372TmrTable, readP676Part2KvTable } from '../src/node/itu-tables-node';
import { SYNTHETIC_H0, SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';

// SYNTHETIC tables and expected values: validation/reference/frequency-table-synthetic.py (exact rational arithmetic of the
// printed equations). The numbers are made up and are not ITU data.
interface Ref {
  tmrTable: number[][];
  kvTable: number[][];
  kvCases: { f: number; t: number; p: number; rho: number; v: number; el: number; kv: number; zenith: number; slant: number }[];
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/frequency-table-synthetic-reference.json', import.meta.url), 'utf8'),
) as Ref;
const kvTable = { rows: ref.kvTable };
const spec: FrequencyTableSpec = { name: 'Test table', coefficientCount: 2 };

describe('runtime coefficient table provider (synthetic tables)', () => {
  it('K_V interpolation, zenith attenuation and slant scaling match exact rational arithmetic at 5 synthetic cases', () => {
    for (const c of ref.kvCases) {
      const w = waterVapourStatisticalAttenuationP676Annex2({
        frequencyGHz: c.f,
        elevationDeg: c.el,
        mean: { pressureHPa: c.p, temperatureK: c.t, waterVapourDensityGm3: c.rho },
        integratedWaterVapourKgM2: c.v,
        kvTable,
      });
      expect(Math.abs(w.kv / c.kv - 1), `kv ${c.f}`).toBeLessThan(1e-13);
      expect(Math.abs(w.zenithDb / c.zenith - 1), `zenith ${c.f}`).toBeLessThan(1e-13);
      expect(Math.abs(w.attenuationDb / c.slant - 1), `slant ${c.f}`).toBeLessThan(1e-13);
    }
  });

  it('the combined statistical gas function passes its K_V table to the water vapour term', () => {
    const c = ref.kvCases[2] as Ref['kvCases'][number];
    const mean = { pressureHPa: c.p, temperatureK: c.t, waterVapourDensityGm3: c.rho };
    const g = slantPathGasAttenuationStatisticalP676Annex2({
      frequencyGHz: c.f,
      elevationDeg: c.el,
      mean,
      atExceedance: mean,
      integratedWaterVapourKgM2: c.v,
      kvTable,
      lines: SYNTHETIC_LINES,
      h0Table: SYNTHETIC_H0,
    });
    expect(Math.abs(g.waterVapour.attenuationDb / c.slant - 1)).toBeLessThan(1e-13);
  });

  it('a missing K_V table throws an error naming the table, and so does a table that does not cover the frequency', () => {
    const base = {
      frequencyGHz: 5,
      elevationDeg: 30,
      mean: { pressureHPa: 1013, temperatureK: 288, waterVapourDensityGm3: 8 },
      atExceedance: { pressureHPa: 1013, temperatureK: 288, waterVapourDensityGm3: 8 },
      integratedWaterVapourKgM2: 20,
    };
    // biome-ignore lint/suspicious/noExplicitAny: deliberately calls without the required table
    expect(() => waterVapourStatisticalAttenuationP676Annex2(base as any)).toThrow(/P\.676-13 Part 2 K_V table is required/);
    expect(() => waterVapourStatisticalAttenuationP676Annex2({ ...base, frequencyGHz: 1.5, kvTable })).toThrow(
      /P\.676-13 Part 2 K_V table/,
    );
    expect(() => waterVapourStatisticalAttenuationP676Annex2({ ...base, frequencyGHz: 9.5, kvTable })).toThrow(RftkDomainError);
  });

  it('parses the ITU text layout, CRLF line endings and the JSON layout to the same rows', () => {
    const text = '  1.0  1e-3  -2e-3\r\n  2.5  3.0e-3 4e-3\r\n\r\n  4.0  5e-3  6e-3\r\n';
    const rows = [
      [1, 0.001, -0.002],
      [2.5, 0.003, 0.004],
      [4, 0.005, 0.006],
    ];
    expect(parseFrequencyTable(text, spec).rows).toEqual(rows);
    expect(parseFrequencyTable(JSON.stringify({ schema: 'x', rows }), spec).rows).toEqual(rows);
  });

  it('rejects malformed tables with an error that names the table', () => {
    const bad = (t: string) => () => parseFrequencyTable(t, spec);
    expect(bad('')).toThrow(/Test table/);
    expect(bad('1 2 3')).toThrow(/at least 2 rows/);
    expect(bad('1 2 3\n2 3')).toThrow(/row 1 must have 3 numbers/);
    expect(bad('1 2 3\n2 3 x')).toThrow(/non-finite/);
    expect(bad('2 2 3\n1 3 4')).toThrow(/strictly increasing/);
    expect(bad('1 2 3\n1 3 4')).toThrow(/strictly increasing/);
    expect(bad('{"rows": [[1,2,3]')).toThrow(/not valid JSON/);
    expect(bad('{"nothing": 1}')).toThrow(/rows/);
    expect(() => parseP372TmrTable('1 2 3 4\n2 3 4 5')).toThrow(/P\.372-18 Tmr_approx table row 0 must have 5 numbers/);
    expect(() => parseP676Part2KvTable('1 2 3\n2 3 4')).toThrow(/P\.676-13 Part 2 K_V table row 0 must have 5 numbers/);
  });

  it('the node loaders read a caller-named file and give the same rows as the text parsers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-table-'));
    try {
      const tmrText = ref.tmrTable.map((r) => r.join(' ')).join('\n');
      writeFileSync(join(dir, 'tmr.txt'), tmrText);
      writeFileSync(join(dir, 'kv.json'), JSON.stringify({ rows: ref.kvTable }));
      expect(readP372TmrTable(join(dir, 'tmr.txt')).rows).toEqual(ref.tmrTable);
      expect(readP676Part2KvTable(join(dir, 'kv.json')).rows).toEqual(ref.kvTable);
      expect(() => readP372TmrTable(join(dir, 'missing.txt'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
