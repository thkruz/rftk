import { describe, expect, it } from 'vitest';
import {
  oxygenStatisticalAttenuationP676Annex2,
  type P676Part2KvTable,
  parseP676Part2KvTable,
  RftkDomainError,
  slantPathGasAttenuationStatisticalP676Annex2,
  waterVapourStatisticalAttenuationP676Annex2,
} from '../src/index';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';
import { PRIVATE_P676_H0, PRIVATE_P676_LINES } from './helpers/p676-private-tables';
import { SYNTHETIC_H0, SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';
import { privateRuntimeTableText } from './helpers/private-data';

// Expected values: SG3 ValEx sheet "P.676-13 A_Gas_A2_STAT" (case 1 annual, case 2 monthly statistics; the sheet prints the
// Part 1 and Part 2 data-file coefficients at f, gamma_o, h_o, K_V and every attenuation), and
// validation/reference/p676-annex2-statistical.py (40-digit mpmath, reading the two data files itself).
interface Row {
  sourceRow: number;
  values: Record<string, number>;
}
const load = (n: string): Row[] => readPrivateJson<{ rows: Row[] }>(`validation/fixtures/sg3-valex-8.3.1/${n}`, { rows: [] }).rows;
const case1 = load('p676-13-annex2-stat-case1.json');
const case2 = load('p676-13-annex2-stat-case2.json');

const input = (v: Record<string, number>, kvTable: P676Part2KvTable) => ({
  frequencyGHz: v.f as number,
  elevationDeg: v.el as number,
  mean: { pressureHPa: v.Pmean as number, temperatureK: v.Tmean as number, waterVapourDensityGm3: v.rhoMean as number },
  atExceedance: { pressureHPa: v.Pp as number, temperatureK: v.Tp as number, waterVapourDensityGm3: v.rhoP as number },
  integratedWaterVapourKgM2: v.Vp as number,
  kvTable,
  lines: PRIVATE_P676_LINES,
  h0Table: PRIVATE_P676_H0,
});
// The Part 2 K_V file is not shipped. Private runs read it (sha256 checked); the tests that need it are skipped when absent.
const privateKvText = privateRuntimeTableText('p676Part2Kv');
const privateKv: P676Part2KvTable | undefined = privateKvText === undefined ? undefined : parseP676Part2KvTable(privateKvText);
const needKv = (): P676Part2KvTable => privateKv as P676Part2KvTable;
// Made-up two-row table (not ITU data) for the synthetic public tests; rows are [f GHz, a_v, b_v, c_v, d_v].
const SYNTHETIC_KV: P676Part2KvTable = {
  rows: [
    [1, 0.001, 0.0002, 0.00001, 0.000001],
    [350, 0.5, 0.01, 0.0003, 0.00002],
  ],
};
// Synthetic public inputs (not taken from any workbook).
const SYNTHETIC = {
  frequencyGHz: 20,
  elevationDeg: 30,
  mean: { pressureHPa: 1013.25, temperatureK: 288.15, waterVapourDensityGm3: 7.5 },
  atExceedance: { pressureHPa: 1000, temperatureK: 290, waterVapourDensityGm3: 12 },
  integratedWaterVapourKgM2: 25,
  kvTable: SYNTHETIC_KV,
  lines: SYNTHETIC_LINES,
  h0Table: SYNTHETIC_H0,
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

// The sheet prints about 15 significant digits. Case 1 (annual) agrees to the print: the bounds below are the next decade above
// the observed worst relative errors (3e-16 h_o, 8e-15 K_V and A_w, 1.3e-14 gamma_o, 1.5e-14 A_o, 1.2e-14 A_gas). Case 2 (monthly) agrees for gamma_o, K_V and A_w to the same bounds, but the sheet's own
// h_o differs from a_o + b_o T + c_o P + d_o rho evaluated on the inputs and coefficients printed in the same row by up to
// 1.7e-10 (relative; 56 of 77 rows exceed 1e-14, mostly near 4e-11), so the h_o-dependent outputs (h_o, A_o and A_gas) are bounded
// at 1e-9, the next decade above that workbook-internal inconsistency. The same pattern is seen in the monthly P.840-9 sheet
// (single-precision map storage suspected, not observed). The equation itself is the same in both cases.
const TOL = { h0: 1e-13, kv: 1e-13, gamma: 1e-13, aw: 1e-13, ao: 1e-13, agas: 1e-13 };
const TOL_MONTHLY_H0 = 1e-9;

function worstErrors(rows: Row[], kvTable: P676Part2KvTable) {
  const worst = { h0: 0, kv: 0, gamma: 0, awz: 0, aw: 0, aoz: 0, ao: 0, agas: 0, sheetH0: 0 };
  for (const r of rows) {
    const v = r.values as Record<string, number>;
    const g = slantPathGasAttenuationStatisticalP676Annex2(input(v, kvTable));
    worst.h0 = Math.max(worst.h0, rel(g.oxygen.equivalentHeightKm, v.h0 as number));
    worst.kv = Math.max(worst.kv, rel(g.waterVapour.kv, v.Kv as number));
    worst.gamma = Math.max(worst.gamma, rel(g.oxygen.specificDbPerKm, v.gammaO as number));
    worst.awz = Math.max(worst.awz, rel(g.waterVapour.zenithDb, v.AwZenith as number));
    worst.aw = Math.max(worst.aw, rel(g.waterVapour.attenuationDb, v.Aw as number));
    worst.aoz = Math.max(worst.aoz, rel(g.oxygen.zenithDb, v.AoZenith as number));
    worst.ao = Math.max(worst.ao, rel(g.oxygen.attenuationDb, v.Ao as number));
    worst.agas = Math.max(worst.agas, rel(g.attenuationDb, v.Agas as number));
    const hSheet =
      (v.a0 as number) + (v.b0 as number) * (v.Tp as number) + (v.c0 as number) * (v.Pp as number) + (v.d0 as number) * (v.rhoP as number);
    worst.sheetH0 = Math.max(worst.sheetH0, rel(hSheet, v.h0 as number));
  }
  return worst;
}

describe('P.676-13 Annex 2 statistical gaseous attenuation (eq 32-34, 40-41)', () => {
  it.skipIf(PRIVATE_ABSENT)('has the 154 SG3 ValEx rows (77 annual, 77 monthly)', () => {
    expect(case1.length).toBe(77);
    expect(case2.length).toBe(77);
  });

  it.skipIf(PRIVATE_ABSENT)('matches SG3 ValEx A_Gas_A2_STAT case 1 (annual) for h_o, K_V, gamma_o and every attenuation', () => {
    const worst = worstErrors(case1, needKv());
    expect(worst.sheetH0).toBeLessThan(1e-14); // the sheet is self-consistent in case 1
    expect(worst.h0).toBeLessThan(TOL.h0);
    expect(worst.kv).toBeLessThan(TOL.kv);
    expect(worst.gamma).toBeLessThan(TOL.gamma);
    expect(worst.awz).toBeLessThan(TOL.aw);
    expect(worst.aw).toBeLessThan(TOL.aw);
    expect(worst.aoz).toBeLessThan(TOL.ao);
    expect(worst.ao).toBeLessThan(TOL.ao);
    expect(worst.agas).toBeLessThan(TOL.agas);
  });

  it.skipIf(PRIVATE_ABSENT)(
    'matches SG3 ValEx A_Gas_A2_STAT case 2 (monthly), h_o-dependent outputs within the workbook inconsistency',
    () => {
      const worst = worstErrors(case2, needKv());
      expect(worst.sheetH0).toBeGreaterThan(1e-10); // the sheet disagrees with its own printed inputs by this much
      expect(worst.sheetH0).toBeLessThan(TOL_MONTHLY_H0);
      expect(worst.kv).toBeLessThan(TOL.kv);
      expect(worst.gamma).toBeLessThan(TOL.gamma);
      expect(worst.awz).toBeLessThan(TOL.aw);
      expect(worst.aw).toBeLessThan(TOL.aw);
      expect(worst.h0).toBeLessThan(TOL_MONTHLY_H0);
      expect(worst.aoz).toBeLessThan(TOL_MONTHLY_H0);
      expect(worst.ao).toBeLessThan(TOL_MONTHLY_H0);
      expect(worst.agas).toBeLessThan(TOL_MONTHLY_H0);
    },
  );

  it.skipIf(PRIVATE_ABSENT)('matches the 40-digit reference for interpolated h_o and K_V over 72 frequencies', () => {
    const ref = readPrivateJson<{
      cases: {
        frequencyGHz: number;
        elevationDeg: number;
        mean: { pressureHPa: number; temperatureK: number; waterVapourDensityGm3: number };
        atExceedance: { pressureHPa: number; temperatureK: number; waterVapourDensityGm3: number };
        integratedWaterVapourKgM2: number;
        h0: string;
        kv: string;
        awZenith: string;
        aw: string;
        sinElevation: string;
      }[];
    }>('validation/reference/p676-annex2-statistical-reference.json', { cases: [] }).cases;
    expect(ref.length).toBe(72);
    let wh = 0;
    let wk = 0;
    let wa = 0;
    let wo = 0;
    for (const c of ref) {
      const o = oxygenStatisticalAttenuationP676Annex2({ ...c, lines: PRIVATE_P676_LINES, h0Table: PRIVATE_P676_H0 });
      const w = waterVapourStatisticalAttenuationP676Annex2({ ...c, kvTable: needKv() });
      wh = Math.max(wh, rel(o.equivalentHeightKm, Number(c.h0)));
      wk = Math.max(wk, rel(w.kv, Number(c.kv)));
      wa = Math.max(wa, rel(w.attenuationDb, Number(c.aw)));
      // oxygen: library gamma_o times the reference h_o over sin(theta)
      wo = Math.max(wo, rel(o.attenuationDb, (o.specificDbPerKm * Number(c.h0)) / Number(c.sinElevation)));
    }
    expect(wh).toBeLessThan(1e-13);
    expect(wk).toBeLessThan(1e-13);
    expect(wa).toBeLessThan(1e-13);
    expect(wo).toBeLessThan(1e-13);
  });

  it('uses the mean conditions for gamma_o and K_V and the p-exceedance conditions for h_o (eq 32-34, 41)', () => {
    const base = SYNTHETIC;
    const o0 = oxygenStatisticalAttenuationP676Annex2(base);
    const o1 = oxygenStatisticalAttenuationP676Annex2({
      ...base,
      atExceedance: { ...base.atExceedance, temperatureK: base.atExceedance.temperatureK + 5 },
    });
    expect(o1.specificDbPerKm).toBe(o0.specificDbPerKm);
    expect(o1.equivalentHeightKm).not.toBe(o0.equivalentHeightKm);
    const w1 = waterVapourStatisticalAttenuationP676Annex2({ ...base, mean: { ...base.mean, temperatureK: base.mean.temperatureK + 5 } });
    const w0 = waterVapourStatisticalAttenuationP676Annex2(base);
    expect(w1.kv).not.toBe(w0.kv);
    expect(w0.zenithDb).toBe(w0.kv * base.integratedWaterVapourKgM2);
  });

  it('slant attenuation is the zenith value over sin(elevation) for oxygen and water vapour (eq 31, 40), synthetic inputs', () => {
    for (const el of [5, 17.5, 30, 62, 90]) {
      const g = slantPathGasAttenuationStatisticalP676Annex2({ ...SYNTHETIC, elevationDeg: el });
      const sinEl = Math.sin((el * Math.PI) / 180);
      expect(Math.abs((g.waterVapour.attenuationDb * sinEl) / g.waterVapour.zenithDb - 1)).toBeLessThan(1e-13);
      expect(Math.abs((g.oxygen.attenuationDb * sinEl) / g.oxygen.zenithDb - 1)).toBeLessThan(1e-13);
      expect(Math.abs(g.attenuationDb / (g.oxygen.attenuationDb + g.waterVapour.attenuationDb) - 1)).toBeLessThan(1e-13);
    }
  });

  it('rejects frequency, elevation and surface values outside the method', () => {
    const base = SYNTHETIC;
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, frequencyGHz: 0.5 })).toThrow(RftkDomainError);
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, frequencyGHz: 351 })).toThrow(RftkDomainError);
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, elevationDeg: 4.9 })).toThrow(RftkDomainError);
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, elevationDeg: 90.1 })).toThrow(RftkDomainError);
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, integratedWaterVapourKgM2: -1 })).toThrow(RftkDomainError);
    expect(() => slantPathGasAttenuationStatisticalP676Annex2({ ...base, mean: { ...base.mean, pressureHPa: 0 } })).toThrow(
      RftkDomainError,
    );
  });
});
