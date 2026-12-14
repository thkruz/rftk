import { describe, expect, it } from 'vitest';
import * as rf from '../src';

// Transcribed from ETSI EN 302 307-1 V1.4.1 (2014-11), Table 13, page 36, column "Ideal Es/No (dB) for
// FECFRAME length = 64 800" (ETSI publishes the PDF freely). The standard prints two decimals, so the
// values are exact decimals and the comparison is exact (tolerance 0).
const TABLE_13: Array<[rf.Dvbs2Family, rf.Dvbs2CodeRate, number]> = [
  ['QPSK', '1/4', -2.35],
  ['QPSK', '1/3', -1.24],
  ['QPSK', '2/5', -0.3],
  ['QPSK', '1/2', 1.0],
  ['QPSK', '3/5', 2.23],
  ['QPSK', '2/3', 3.1],
  ['QPSK', '3/4', 4.03],
  ['QPSK', '4/5', 4.68],
  ['QPSK', '5/6', 5.18],
  ['QPSK', '8/9', 6.2],
  ['QPSK', '9/10', 6.42],
  ['8PSK', '3/5', 5.5],
  ['8PSK', '2/3', 6.62],
  ['8PSK', '3/4', 7.91],
  ['8PSK', '5/6', 9.35],
  ['8PSK', '8/9', 10.69],
  ['8PSK', '9/10', 10.98],
  ['16APSK', '2/3', 8.97],
  ['16APSK', '3/4', 10.21],
  ['16APSK', '4/5', 11.03],
  ['16APSK', '5/6', 11.61],
  ['16APSK', '8/9', 12.89],
  ['16APSK', '9/10', 13.13],
  ['32APSK', '3/4', 12.73],
  ['32APSK', '4/5', 13.64],
  ['32APSK', '5/6', 14.28],
  ['32APSK', '8/9', 15.69],
  ['32APSK', '9/10', 16.05],
];

describe('DVB-S2 Table 13', () => {
  for (const [family, codeRate, esN0] of TABLE_13) {
    it(`published: ${family} ${codeRate} QEF Es/N0 = ${esN0} dB (EN 302 307-1 V1.4.1 Table 13)`, () => {
      expect(rf.dvbS2QefEsN0Db({ family, codeRate })).toBe(esN0);
    });
  }
  it('published: the table has exactly the 28 printed MODCODs (no invented entries)', () => {
    let count = 0;
    for (const family of Object.keys(rf.DVB_S2_QEF_ES_N0_DB) as rf.Dvbs2Family[]) {
      count += Object.keys(rf.DVB_S2_QEF_ES_N0_DB[family]).length;
    }
    expect(count).toBe(TABLE_13.length);
  });
  it('analytical: threshold rises with code rate inside each family (more code = more required Es/N0)', () => {
    for (const family of Object.keys(rf.DVB_S2_QEF_ES_N0_DB) as rf.Dvbs2Family[]) {
      const rows: Array<{ rate: number; esN0: number }> = Object.entries(rf.DVB_S2_QEF_ES_N0_DB[family]).map(([r, v]) => ({
        rate: rf.codeRateValue(r as rf.Dvbs2CodeRate),
        esN0: v as number,
      }));
      rows.sort((x, y) => x.rate - y.rate);
      for (let i = 1; i < rows.length; i++) expect(rows[i]?.esN0).toBeGreaterThan(rows[i - 1]?.esN0 ?? Number.POSITIVE_INFINITY);
    }
  });
  it('analytical: code rate labels parse (9/10 = 0.9, 1/4 = 0.25)', () => {
    expect(rf.codeRateValue('9/10')).toBeCloseTo(0.9, 15);
    expect(rf.codeRateValue('1/4')).toBe(0.25);
  });
  it('analytical: required C/N = Es/N0 - 10 log10(B/Rs); QPSK 3/4 (4.03 dB) in 36 MHz at Rs = 30 MHz is 3.2382 dB', () => {
    expect(rf.requiredCnDb({ requiredEsN0Db: 4.03, noiseBandwidthHz: 36e6, symbolRateHz: 30e6 })).toBeCloseTo(4.03 - 0.791812, 5);
  });
  it('mutation: a MODCOD the standard does not list throws instead of interpolating', () => {
    expect(() => rf.dvbS2QefEsN0Db({ family: '8PSK', codeRate: '1/2' })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: '32APSK', codeRate: '2/3' })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: 'QPSK', codeRate: '7/8' as rf.Dvbs2CodeRate })).toThrow(RangeError);
  });
  it('invalid: required C/N rejects non-positive bandwidths', () => {
    expect(() => rf.requiredCnDb({ requiredEsN0Db: 1, noiseBandwidthHz: 0, symbolRateHz: 1 })).toThrow(RangeError);
  });
});
