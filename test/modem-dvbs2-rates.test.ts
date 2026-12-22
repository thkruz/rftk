import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * DVB-S2 actual LDPC rate, FEC rate and total spectral efficiency for normal and short FECFRAMEs. Integers typed
 * from ETSI EN 302 307-1 V1.4.1 (2014-11) Table 5a (page 22) and Table 5b (page 23). Spectral-efficiency values come
 * from validation/reference/modem-dvbs2-rates.py (loop layout of the PLFRAME, not the library's closed form).
 */
interface Reference {
  rates: Record<string, { ldpc: number; fec: number; ldpcFraction: string; nominal: number }>;
  eta: Array<{
    frame: rf.Dvbs2Frame;
    family: rf.Dvbs2Family;
    codeRate: rf.Dvbs2CodeRate;
    pilots: boolean;
    slots: number;
    plframe: number;
    eta: number;
  }>;
  nominalDiffers: string[];
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/modem-dvbs2-rates-reference.json', import.meta.url), 'utf8'),
) as Reference;

type T = [rate: rf.Dvbs2CodeRate, kbch: number, kldpc: number, printedEffective?: string];
// Table 5a, nldpc = 64 800
const TABLE_5A: T[] = [
  ['1/4', 16008, 16200],
  ['1/3', 21408, 21600],
  ['2/5', 25728, 25920],
  ['1/2', 32208, 32400],
  ['3/5', 38688, 38880],
  ['2/3', 43040, 43200],
  ['3/4', 48408, 48600],
  ['4/5', 51648, 51840],
  ['5/6', 53840, 54000],
  ['8/9', 57472, 57600],
  ['9/10', 58192, 58320],
];
// Table 5b, nldpc = 16 200, with the printed "Effective LDPC Rate kldpc/16 200" column
const TABLE_5B: T[] = [
  ['1/4', 3072, 3240, '1/5'],
  ['1/3', 5232, 5400, '1/3'],
  ['2/5', 6312, 6480, '2/5'],
  ['1/2', 7032, 7200, '4/9'],
  ['3/5', 9552, 9720, '3/5'],
  ['2/3', 10632, 10800, '2/3'],
  ['3/4', 11712, 11880, '11/15'],
  ['4/5', 12432, 12600, '7/9'],
  ['5/6', 13152, 13320, '37/45'],
  ['8/9', 14232, 14400, '8/9'],
];
const frac = (s: string): number => {
  const [n = 0, d = 1] = s.split('/').map(Number);
  return n / d;
};

describe('DVB-S2 actual LDPC and FEC rates (Tables 5a, 5b)', () => {
  for (const [rate, kbch, kldpc] of TABLE_5A) {
    it(`published: normal ${rate}: kldpc ${kldpc} / 64800, Kbch ${kbch} / 64800`, () => {
      expect(rf.dvbS2LdpcRate({ frame: 'normal', codeRate: rate })).toBe(kldpc / 64800);
      expect(rf.dvbS2FecRate({ frame: 'normal', codeRate: rate })).toBe(kbch / 64800);
      expect(rf.dvbS2LdpcRate({ frame: 'normal', codeRate: rate })).toBeCloseTo(rf.codeRateValue(rate), 14);
      expect(ref.rates[`normal ${rate}`]?.ldpc).toBe(kldpc / 64800);
    });
  }
  for (const [rate, kbch, kldpc, effective] of TABLE_5B) {
    it(`published: short ${rate}: kldpc ${kldpc} / 16200 = printed effective rate ${effective}, Kbch ${kbch} / 16200`, () => {
      const ldpc = rf.dvbS2LdpcRate({ frame: 'short', codeRate: rate });
      expect(ldpc).toBe(kldpc / 16200);
      expect(Math.abs(ldpc - frac(effective ?? ''))).toBeLessThan(1e-15);
      expect(rf.dvbS2FecRate({ frame: 'short', codeRate: rate })).toBe(kbch / 16200);
      expect(ref.rates[`short ${rate}`]?.ldpc).toBe(ldpc);
      expect(ref.rates[`short ${rate}`]?.fec).toBe(rf.dvbS2FecRate({ frame: 'short', codeRate: rate }));
    });
  }
  it('published: all 21 Table 5a and 5b frame and rate combinations give kldpc/nldpc and Kbch/nldpc, with the printed short effective rates', () => {
    expect(TABLE_5A).toHaveLength(11);
    expect(TABLE_5B).toHaveLength(10);
    for (const [rate, kbch, kldpc] of TABLE_5A) {
      expect(rf.dvbS2LdpcRate({ frame: 'normal', codeRate: rate }), `normal ${rate}`).toBe(kldpc / 64800);
      expect(rf.dvbS2FecRate({ frame: 'normal', codeRate: rate }), `normal ${rate}`).toBe(kbch / 64800);
    }
    for (const [rate, kbch, kldpc, effective] of TABLE_5B) {
      expect(rf.dvbS2LdpcRate({ frame: 'short', codeRate: rate }), `short ${rate}`).toBe(kldpc / 16200);
      expect(Math.abs(kldpc / 16200 - frac(effective ?? '')), `short ${rate} printed`).toBeLessThan(1e-15);
      expect(rf.dvbS2FecRate({ frame: 'short', codeRate: rate }), `short ${rate}`).toBe(kbch / 16200);
    }
  });
  it('published: the FEC rate is below the LDPC rate for every frame and rate (BCH parity is overhead)', () => {
    for (const [frame, table] of [
      ['normal', TABLE_5A],
      ['short', TABLE_5B],
    ] as const) {
      for (const [rate] of table) {
        expect(rf.dvbS2FecRate({ frame, codeRate: rate })).toBeLessThan(rf.dvbS2LdpcRate({ frame, codeRate: rate }));
      }
    }
  });
  it('nominal differs from actual: short 1/4 is 3240/16200 = 0.2, not 0.25', () => {
    expect(rf.codeRateValue('1/4')).toBe(0.25);
    expect(rf.dvbS2LdpcRate({ frame: 'short', codeRate: '1/4' })).toBe(0.2);
    expect(rf.dvbS2LdpcRate({ frame: 'normal', codeRate: '1/4' })).toBe(0.25);
  });
  it('nominal differs from actual: exactly short 1/4, 1/2, 3/4, 4/5, 5/6 (typed list and Python reference)', () => {
    const expected = ['short 1/4', 'short 1/2', 'short 3/4', 'short 4/5', 'short 5/6'];
    const found: string[] = [];
    for (const [frame, table] of [
      ['normal', TABLE_5A],
      ['short', TABLE_5B],
    ] as const) {
      for (const [rate, , kldpc] of table) {
        const n = frame === 'normal' ? 64800 : 16200;
        if (kldpc / n !== frac(rate)) found.push(`${frame} ${rate}`);
      }
    }
    expect(found).toEqual(expected);
    expect(ref.nominalDiffers).toEqual(expected);
    const typed: Record<string, [number, number]> = {
      '1/4': [3240, 16200],
      '1/2': [7200, 16200],
      '3/4': [11880, 16200],
      '4/5': [12600, 16200],
      '5/6': [13320, 16200],
    };
    for (const [rate, [k, n]] of Object.entries(typed)) {
      const actual = rf.dvbS2LdpcRate({ frame: 'short', codeRate: rate as rf.Dvbs2CodeRate });
      expect(actual).toBe(k / n);
      expect(actual).not.toBe(rf.codeRateValue(rate as rf.Dvbs2CodeRate));
    }
  });
  it('mutation: short-frame 9/10 (NA in Table 5b) throws', () => {
    expect(() => rf.dvbS2LdpcRate({ frame: 'short', codeRate: '9/10' })).toThrow(RangeError);
    expect(() => rf.dvbS2FecRate({ frame: 'short', codeRate: '9/10' })).toThrow(RangeError);
    expect(() => rf.dvbS2TotalSpectralEfficiency({ frame: 'short', family: 'QPSK', codeRate: '9/10' })).toThrow(RangeError);
  });
  it('mutation: an unknown frame or rate label throws', () => {
    expect(() => rf.dvbS2LdpcRate({ frame: 'medium' as rf.Dvbs2Frame, codeRate: '1/2' })).toThrow(RangeError);
    expect(() => rf.dvbS2FecRate({ frame: 'normal', codeRate: '7/8' as rf.Dvbs2CodeRate })).toThrow(RangeError);
  });
  it('codeRateValue is unchanged: nominal label value', () => {
    expect(rf.codeRateValue('1/2')).toBe(0.5);
    expect(rf.codeRateValue('9/10')).toBe(0.9);
    expect(rf.codeRateValue('1/3')).toBe(1 / 3);
  });
});

describe('DVB-S2 total spectral efficiency, normal and short FECFRAME', () => {
  it('reference covers every published combination: 28 normal and 24 short MODCODs, with and without pilots', () => {
    expect(ref.eta.filter((e) => e.frame === 'normal' && !e.pilots)).toHaveLength(28);
    expect(ref.eta.filter((e) => e.frame === 'short' && !e.pilots)).toHaveLength(24);
    expect(ref.eta).toHaveLength(2 * (28 + 24));
  });
  it('analytical: every frame, modulation, rate and pilot setting matches the Python layout reference', () => {
    for (const c of ref.eta) {
      const got = rf.dvbS2TotalSpectralEfficiency({ frame: c.frame, family: c.family, codeRate: c.codeRate, pilots: c.pilots });
      expect(Math.abs(got - c.eta), `${c.frame} ${c.family} ${c.codeRate} pilots=${c.pilots}`).toBeLessThan(1e-14);
    }
  });
  it('published: slots per XFECFRAME match Table 11 (360, 240, 180, 144 normal; 90, 60, 45, 36 short)', () => {
    const slots = (frame: rf.Dvbs2Frame, family: rf.Dvbs2Family) => ref.eta.find((e) => e.frame === frame && e.family === family)?.slots;
    expect([slots('normal', 'QPSK'), slots('normal', '8PSK'), slots('normal', '16APSK'), slots('normal', '32APSK')]).toEqual([
      360, 240, 180, 144,
    ]);
    expect([slots('short', 'QPSK'), slots('short', '8PSK'), slots('short', '16APSK'), slots('short', '32APSK')]).toEqual([90, 60, 45, 36]);
  });
  it('published: PLFRAMING efficiency 90S/PLFRAME without pilots matches Table 11 (99.72, 99.59, 99.45, 99.31; 98.90, 98.36, 97.83, 97.30 %)', () => {
    const printed: Array<[rf.Dvbs2Frame, rf.Dvbs2Family, number]> = [
      ['normal', 'QPSK', 99.72],
      ['normal', '8PSK', 99.59],
      ['normal', '16APSK', 99.45],
      ['normal', '32APSK', 99.31],
      ['short', 'QPSK', 98.9],
      ['short', '8PSK', 98.36],
      ['short', '16APSK', 97.83],
      ['short', '32APSK', 97.3],
    ];
    for (const [frame, family, pct] of printed) {
      const c = ref.eta.find((e) => e.frame === frame && e.family === family && !e.pilots);
      expect(Math.abs((100 * 90 * (c?.slots ?? 0)) / (c?.plframe ?? 1) - pct), `${frame} ${family}`).toBeLessThan(0.005);
    }
  });
  it('agrees with dvbS2SpectralEfficiency (Table 13 eta_tot) for all 28 normal MODCODs, with and without pilots (no discrepancy)', () => {
    for (const c of ref.eta.filter((e) => e.frame === 'normal')) {
      const a = rf.dvbS2TotalSpectralEfficiency({ frame: 'normal', family: c.family, codeRate: c.codeRate, pilots: c.pilots });
      const b = rf.dvbS2SpectralEfficiency({ family: c.family, codeRate: c.codeRate, pilots: c.pilots });
      expect(a).toBe(b);
    }
  });
  it('hand value: short QPSK 1/4 without pilots = (3072 - 80) / (90 x 91) = 2992 / 8190', () => {
    expect(Math.abs(rf.dvbS2TotalSpectralEfficiency({ frame: 'short', family: 'QPSK', codeRate: '1/4' }) - 2992 / 8190)).toBeLessThan(
      1e-15,
    );
  });
  it('hand value: pilots, short 32APSK 3/4: S = 36, int(35/16) = 2 blocks, PLFRAME = 90 x 37 + 72 = 3402', () => {
    const v = rf.dvbS2TotalSpectralEfficiency({ frame: 'short', family: '32APSK', codeRate: '3/4', pilots: true });
    expect(Math.abs(v - (11712 - 80) / 3402)).toBeLessThan(1e-15);
  });
  it('mutation: a family and rate pair not in Tables 12/13 throws', () => {
    expect(() => rf.dvbS2TotalSpectralEfficiency({ frame: 'normal', family: '8PSK', codeRate: '1/2' })).toThrow(RangeError);
    expect(() => rf.dvbS2TotalSpectralEfficiency({ frame: 'short', family: '32APSK', codeRate: '2/3' })).toThrow(RangeError);
    expect(() => rf.dvbS2TotalSpectralEfficiency({ frame: 'long' as rf.Dvbs2Frame, family: 'QPSK', codeRate: '1/2' })).toThrow(RangeError);
  });
});
