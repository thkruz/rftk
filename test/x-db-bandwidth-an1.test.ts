import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: x dB bandwidth, ITU-R SM.328-12 section 1.8 (beyond the lower and upper limits everything is at
 * least x dB below the 0 dB reference level). Reference: validation/reference/x-db-bandwidth-an1.py.
 */
interface Case {
  p: number[];
  spacing: number;
  xdb: number;
  ref: number | null;
  width: number;
}
const cases = JSON.parse(
  readFileSync(new URL('../validation/reference/x-db-bandwidth-an1-reference.json', import.meta.url), 'utf8'),
) as Case[];

describe('x dB bandwidth (batch AN1)', () => {
  it('equals the brute-force narrowest band on random multi-peak traces, with and without a caller reference level', () => {
    expect(cases.length).toBeGreaterThan(30);
    for (const c of cases) {
      const got = rf.xDbBandwidthHz({ binPowersDbm: c.p, binSpacingHz: c.spacing, xDb: c.xdb, referenceDbm: c.ref ?? undefined });
      expect(got).toBe(c.width);
    }
  });

  it('measures a two-peak spectrum outermost to outermost and keeps a dip inside the band', () => {
    // dB levels by cell: peak 0 dB at cells 2 and 9, a dip to -40 dB between, -50 dB elsewhere. At x = 20 dB the band
    // runs from the lower edge of cell 2 to the upper edge of cell 9: 8 cells.
    const p = [-50, -50, 0, -40, -40, -40, -40, -40, -40, 0, -50];
    expect(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: 100, xDb: 20 })).toBe(800);
    // at x = 45 dB the -40 dB cells are above the threshold too, still the same outer cells
    expect(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: 100, xDb: 45 })).toBe(800);
    // x = 60 dB takes in the whole trace
    expect(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: 100, xDb: 60 })).toBe(1100);
  });

  it('a cell exactly x dB below the reference is outside; a caller reference (x dBc) moves the threshold', () => {
    const p = [-26, 0, -26];
    expect(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: 10, xDb: 26 })).toBe(10);
    expect(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: 10, xDb: 26.5 })).toBe(30);
    // reference 5 dB above the trace maximum with x = 26: threshold -21 dB, only the peak cell remains
    expect(rf.xDbBandwidthHz({ binPowersDbm: [-24, -10, 0, -10, -24], binSpacingHz: 10, xDb: 26, referenceDbm: 5 })).toBe(30);
  });

  it('is within one bin of the analytic width of a Gaussian spectrum sampled at the cell centres', () => {
    // psd(f) = exp(-f^2 / (2 s^2)); x dB below the peak at |f| = s sqrt(2 ln(10^(x/10))), so the width is 2 s sqrt(2 x ln10 / 10).
    const s = 37.3;
    const dx = 0.5;
    const n = 4000;
    const centre = n / 2;
    const p = Array.from({ length: n }, (_, i) => {
      const f = (i + 0.5 - centre) * dx;
      return (-10 * f * f) / (2 * s * s * Math.LN10);
    });
    for (const x of [3, 10, 20, 26, 40]) {
      const analytic = 2 * s * Math.sqrt((2 * x * Math.LN10) / 10);
      expect(Math.abs(rf.xDbBandwidthHz({ binPowersDbm: p, binSpacingHz: dx, xDb: x }) - analytic), `x ${x}`).toBeLessThan(dx);
    }
  });

  it('rejects invalid arguments', () => {
    expect(() => rf.xDbBandwidthHz({ binPowersDbm: [], binSpacingHz: 1, xDb: 3 })).toThrow(rf.RftkDomainError);
    expect(() => rf.xDbBandwidthHz({ binPowersDbm: [0], binSpacingHz: 0, xDb: 3 })).toThrow(rf.RftkDomainError);
    expect(() => rf.xDbBandwidthHz({ binPowersDbm: [0], binSpacingHz: 1, xDb: 0 })).toThrow(rf.RftkDomainError);
    expect(() => rf.xDbBandwidthHz({ binPowersDbm: [0, -5], binSpacingHz: 1, xDb: 3, referenceDbm: 40 })).toThrow(rf.RftkDomainError);
    expect(() => rf.xDbBandwidthHz({ binPowersDbm: [0, Number.NaN], binSpacingHz: 1, xDb: 3 })).toThrow(rf.RftkDomainError);
  });
});
