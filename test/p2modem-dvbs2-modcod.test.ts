import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 2 modem batch: DVB-S2 MODCOD rows. Table 13 values are typed from the printed ETSI EN 302 307-1 V1.4.1
 * (2014-11) Table 13 (Es/No at PER 1e-7, normal FECFRAME, decimal commas read as points). Computed numbers come
 * from validation/reference/modem-dvbs2-p2.py (docs/validation/modem-notes.md section 3). Nothing is taken from rftk.
 */
interface Reference {
  rateValues: Record<string, number>;
  requiredCn: Array<{ esN0Db: number; bHz: number; rsHz: number; cnDb: number }>;
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/modem-dvbs2-p2-reference.json', import.meta.url), 'utf8'),
) as Reference;

type Row = [rate: string, esN0Db: number, eta: number];
const QPSK: Row[] = [
  ['1/4', -2.35, 0.490243],
  ['1/3', -1.24, 0.656448],
  ['2/5', -0.3, 0.789412],
  ['1/2', 1.0, 0.988858],
  ['3/5', 2.23, 1.188304],
  ['2/3', 3.1, 1.322253],
  ['3/4', 4.03, 1.487473],
  ['4/5', 4.68, 1.587196],
  ['5/6', 5.18, 1.654663],
  ['8/9', 6.2, 1.766451],
  ['9/10', 6.42, 1.788612],
];
const PSK8: Row[] = [
  ['3/5', 5.5, 1.779991],
  ['2/3', 6.62, 1.980636],
  ['3/4', 7.91, 2.228124],
  ['5/6', 9.35, 2.478562],
  ['8/9', 10.69, 2.646012],
  ['9/10', 10.98, 2.679207],
];
const APSK16: Row[] = [
  ['2/3', 8.97, 2.637201],
  ['3/4', 10.21, 2.966728],
  ['4/5', 11.03, 3.165623],
  ['5/6', 11.61, 3.300184],
  ['8/9', 12.89, 3.523143],
  ['9/10', 13.13, 3.567342],
];
const APSK32: Row[] = [
  ['3/4', 12.73, 3.703295],
  ['4/5', 13.64, 3.951571],
  ['5/6', 14.28, 4.11954],
  ['8/9', 15.69, 4.397854],
  ['9/10', 16.05, 4.453027],
];
const FAMILY = { QPSK, '8PSK': PSK8, '16APSK': APSK16, '32APSK': APSK32 } as const;
type Fam = keyof typeof FAMILY;
const asRate = (r: string): rf.Dvbs2CodeRate => r as rf.Dvbs2CodeRate;

const tableOf = (fam: Fam): Record<string, number> => ({ ...(rf.DVB_S2_QEF_ES_N0_DB[fam] as Record<string, number>) });
const checkConst = (fam: Fam): void => {
  const got = tableOf(fam);
  expect(Object.keys(got).length, `${fam} entry count`).toBe(FAMILY[fam].length);
  for (const [rate, esn0] of FAMILY[fam]) expect(got[rate], `${fam} ${rate}`).toBe(esn0);
};
const checkFn = (fam: Fam): void => {
  for (const [rate, esn0] of FAMILY[fam]) expect(rf.dvbS2QefEsN0Db({ family: fam, codeRate: asRate(rate) }), `${fam} ${rate}`).toBe(esn0);
};

describe('p2 modem DVB-S2 Table 13 and mapping', () => {
  it('DVB_S2_QEF_ES_N0_DB QPSK holds the 11 printed Table 13 Es/N0 values, 1/4 to 9/10, and no others', () => checkConst('QPSK'));
  it('DVB_S2_QEF_ES_N0_DB 8PSK holds the 6 printed Table 13 Es/N0 values, 3/5 to 9/10, and no others', () => checkConst('8PSK'));
  it('DVB_S2_QEF_ES_N0_DB 16APSK holds the 6 printed Table 13 Es/N0 values, 2/3 to 9/10, and no others', () => checkConst('16APSK'));
  it('DVB_S2_QEF_ES_N0_DB 32APSK holds the 5 printed Table 13 Es/N0 values, 3/4 to 9/10, and no others', () => checkConst('32APSK'));
  it('dvbS2QefEsN0Db returns the printed Table 13 Es/N0 for the 11 QPSK MODCODs', () => checkFn('QPSK'));
  it('dvbS2QefEsN0Db returns the printed Table 13 Es/N0 for the 6 8PSK MODCODs', () => checkFn('8PSK'));
  it('dvbS2QefEsN0Db returns the printed Table 13 Es/N0 for the 6 16APSK MODCODs', () => checkFn('16APSK'));
  it('dvbS2QefEsN0Db returns the printed Table 13 Es/N0 for the 5 32APSK MODCODs', () => checkFn('32APSK'));
  it('dvbS2QefEsN0Db throws a RangeError for MODCODs Table 13 does not list (8PSK 1/4, 16APSK 3/5, 32APSK 2/3, 32APSK 3/5)', () => {
    expect(() => rf.dvbS2QefEsN0Db({ family: '8PSK', codeRate: '1/4' })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: '16APSK', codeRate: '3/5' })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: '32APSK', codeRate: '2/3' })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: '32APSK', codeRate: '3/5' })).toThrow(RangeError);
  });
  it('DVB_S2_BITS_PER_SYMBOL is 2, 3, 4, 5 for QPSK, 8PSK, 16APSK, 32APSK (ETSI clause 5.4 parallelism level)', () => {
    expect(rf.DVB_S2_BITS_PER_SYMBOL).toEqual({ QPSK: 2, '8PSK': 3, '16APSK': 4, '32APSK': 5 });
  });
  it('DVB_S2_BITS_PER_SYMBOL agrees with the 28 printed Table 13 spectral efficiencies: eta_tot is 0.96 to 1.0 of bits x code rate (framing overhead only)', () => {
    for (const fam of Object.keys(FAMILY) as Fam[]) {
      const m = rf.DVB_S2_BITS_PER_SYMBOL[fam];
      for (const [rate, , eta] of FAMILY[fam]) {
        const r = ref.rateValues[rate] as number;
        const ratio = eta / (m * r);
        expect(ratio, `${fam} ${rate}`).toBeGreaterThan(0.96);
        expect(ratio, `${fam} ${rate}`).toBeLessThan(1.0);
      }
    }
  });
  it('codeRateValue returns the correctly rounded ratio for all 11 DVB-S2 labels (1/4 is 0.25, 1/3 is 0.3333333333333333, 9/10 is 0.9)', () => {
    for (const [label, value] of Object.entries(ref.rateValues)) expect(rf.codeRateValue(asRate(label)), label).toBe(value);
  });
  it('requiredCnDb is Es/N0 - 10 log10(B/Rs): QPSK 3/4 (4.03 dB) in 36 MHz at 30 Msym/s is 3.2382 dB (mpmath, 6 cases)', () => {
    for (const r of ref.requiredCn) {
      expect(
        Math.abs(rf.requiredCnDb({ requiredEsN0Db: r.esN0Db, noiseBandwidthHz: r.bHz, symbolRateHz: r.rsHz }) - r.cnDb),
        `${r.esN0Db} dB`,
      ).toBeLessThan(1e-12);
    }
  });
});
