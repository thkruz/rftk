import { describe, expect, it } from 'vitest';
import * as rf from '../src';

// Printed Table 13 values (ETSI EN 302 307-1 V1.4.1, p. 36) for a spread of MODCODs, typed here. The short-frame
// allowance is the caller's number; the standard (clause 6) prints only "0.2 to 0.3 dB", so the expected value is
// the printed Es/N0 plus the allowance, one addition done in the test.
const SAMPLE: Array<[rf.Dvbs2Family, rf.Dvbs2CodeRate, number]> = [
  ['QPSK', '1/4', -2.35],
  ['QPSK', '9/10', 6.42],
  ['8PSK', '3/5', 5.5],
  ['16APSK', '2/3', 8.97],
  ['32APSK', '9/10', 16.05],
];

describe('dvbS2QefEsN0Db optional short-frame allowance (EN 302 307-1 V1.4.1 clause 6)', () => {
  it('leaves the printed value unchanged when the allowance is omitted', () => {
    for (const [family, codeRate, esN0] of SAMPLE) {
      expect(rf.dvbS2QefEsN0Db({ family, codeRate })).toBe(esN0);
    }
  });

  it('adds the caller allowance of 0.2, 0.25 and 0.3 dB to the printed value', () => {
    for (const [family, codeRate, esN0] of SAMPLE) {
      for (const allowance of [0.2, 0.25, 0.3]) {
        expect(rf.dvbS2QefEsN0Db({ family, codeRate, shortFrameAllowanceDb: allowance })).toBeCloseTo(esN0 + allowance, 12);
      }
    }
  });

  it('rejects an allowance outside the printed 0.2 to 0.3 dB range, or non-finite, and still throws for an unlisted MODCOD', () => {
    expect(() => rf.dvbS2QefEsN0Db({ family: 'QPSK', codeRate: '1/2', shortFrameAllowanceDb: 0.19 })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: 'QPSK', codeRate: '1/2', shortFrameAllowanceDb: 0.31 })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: 'QPSK', codeRate: '1/2', shortFrameAllowanceDb: 0 })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: 'QPSK', codeRate: '1/2', shortFrameAllowanceDb: Number.NaN })).toThrow(RangeError);
    expect(() => rf.dvbS2QefEsN0Db({ family: '8PSK', codeRate: '1/2', shortFrameAllowanceDb: 0.2 })).toThrow(RangeError);
  });
});
