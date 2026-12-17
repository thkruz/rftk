import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

// Expected values: validation/benchmarks/gap-small-closed-forms.py (NumPy FFT of a cubic nonlinearity, exact integer
// PLFRAME lengths, 40-digit mpmath) and printed values noted per test. None come from rftk.

describe('im3ProductsDbm [benchmark: FFT of a cubic nonlinearity, gap-small-closed-forms.py]', () => {
  const c0: rf.Im3Carrier = { frequencyHz: 100e6, bandwidthHz: 1e6, powerDbm: 10 };
  const c1: rf.Im3Carrier = { frequencyHz: 130e6, bandwidthHz: 2e6, powerDbm: 3.979400086720376 };
  const c2: rf.Im3Carrier = { frequencyHz: 170e6, bandwidthHz: 4e6, powerDbm: -2.0411998265592484 };
  const carriers = [c0, c1, c2];
  const args = { carriers, perToneEquivalentDbm: 3.979400086720376, carrierToIm3Db: 68.5193746454368 };
  const expected: Array<[number, number, number, number, number]> = [
    // i, j, 2 fi - fj (MHz), 2 Bi + Bj (MHz), FFT power dBm
    [0, 1, 70, 4, -52.49877473216316],
    [0, 2, 30, 6, -58.519374645442625],
    [1, 0, 160, 5, -58.519374645447996],
    [1, 2, 90, 8, -70.56057447200489],
    [2, 0, 240, 9, -70.56057447201725],
    [2, 1, 210, 10, -76.58117438530353],
  ];
  it('unequal three-tone load: product power matches the FFT of the cubic to 1e-9 dB, frequency and width 2fi-fj, 2Bi+Bj', () => {
    // Tolerance 1e-9 dB: the cubic is exact (no higher order), FFT rounding is about 1e-13 relative on amplitudes
    // 1e-4 below the carriers; two products agree only to 1e-12 dB between runs, so 1e-9 is not widened for rftk.
    const out = rf.im3ProductsDbm(args);
    expect(out).toHaveLength(6);
    out.forEach((p, n) => {
      const [i, j, fMhz, bMhz, pDbm] = expected[n] ?? [-1, -1, 0, 0, 0];
      expect([p.i, p.j]).toEqual([i, j]);
      expect(p.frequencyHz).toBe(fMhz * 1e6);
      expect(p.bandwidthHz).toBe(bMhz * 1e6);
      expect(Math.abs(p.powerDbm - pDbm)).toBeLessThan(1e-9);
    });
  });
  it('equal tones: every product sits C/IM3 below the carrier (AN 150 ch. 6 two-tone definition), 3 dB per dB per product pair', () => {
    const eq = [0, 1, 2].map((k) => ({ frequencyHz: (100 + 30 * k) * 1e6, bandwidthHz: 1e6, powerDbm: 7 }));
    for (const p of rf.im3ProductsDbm({ carriers: eq, perToneEquivalentDbm: 7, carrierToIm3Db: 50 })) expect(p.powerDbm).toBe(-43);
    // raising all tones by x dB raises each product by 3x dB (exact: 2x + x)
    const up = eq.map((c) => ({ ...c, powerDbm: c.powerDbm + 4 }));
    for (const p of rf.im3ProductsDbm({ carriers: up, perToneEquivalentDbm: 7, carrierToIm3Db: 50 })) expect(p.powerDbm).toBe(-31);
  });
  it('one carrier gives no products, an empty load gives none', () => {
    expect(rf.im3ProductsDbm({ carriers: [c0], perToneEquivalentDbm: 0, carrierToIm3Db: 40 })).toEqual([]);
    expect(rf.im3ProductsDbm({ carriers: [], perToneEquivalentDbm: 0, carrierToIm3Db: 40 })).toEqual([]);
  });
  it('seeded property: product power is linear, +2 dB per dB of tone i and +1 dB per dB of tone j (seeded)', () => {
    fc.assert(
      fc.property(fc.double({ min: -30, max: 30, noNaN: true }), fc.double({ min: -30, max: 30, noNaN: true }), (di, dj) => {
        const base = rf.im3ProductsDbm(args).find((p) => p.i === 0 && p.j === 1);
        const shifted = rf
          .im3ProductsDbm({
            ...args,
            carriers: [{ ...c0, powerDbm: c0.powerDbm + di }, { ...c1, powerDbm: c1.powerDbm + dj }, c2],
          })
          .find((p) => p.i === 0 && p.j === 1);
        return Math.abs((shifted?.powerDbm ?? 0) - (base?.powerDbm ?? 0) - (2 * di + dj)) < 1e-9;
      }),
      { seed: 20261217, numRuns: 200 },
    );
  });
  it('invalid inputs throw: NaN or infinite power, frequency or C/IM3, negative bandwidth', () => {
    const first = { frequencyHz: 100e6, bandwidthHz: 1e6, powerDbm: 10 };
    const bad = (c: Partial<typeof first>) => ({
      ...args,
      carriers: [
        { ...first, ...c },
        { ...first, frequencyHz: 130e6 },
      ],
    });
    expect(() => rf.im3ProductsDbm(bad({ powerDbm: Number.NaN }))).toThrow(RangeError);
    expect(() => rf.im3ProductsDbm(bad({ frequencyHz: Number.POSITIVE_INFINITY }))).toThrow(RangeError);
    expect(() => rf.im3ProductsDbm(bad({ bandwidthHz: -1 }))).toThrow(RangeError);
    expect(() => rf.im3ProductsDbm({ ...args, carrierToIm3Db: Number.NaN })).toThrow(RangeError);
    expect(() => rf.im3ProductsDbm({ ...args, perToneEquivalentDbm: Number.NaN })).toThrow(RangeError);
  });
});

describe('dvbS2PlFrameRateHz [ETSI EN 302 307-1 V1.4.1 clause 5.5, integer PLFRAME lengths from gap-small-closed-forms.py]', () => {
  // PLFRAME symbols (normal, short) per bits/symbol 2,3,4,5; frame rate = Rs / PLFRAME.
  const rows: Array<[string, 'normal' | 'short', rf.Dvbs2Family, boolean, number]> = [
    ['normal QPSK no pilots', 'normal', 'QPSK', false, 32490],
    ['normal QPSK pilots', 'normal', 'QPSK', true, 33282],
    ['normal 8PSK no pilots', 'normal', '8PSK', false, 21690],
    ['normal 8PSK pilots', 'normal', '8PSK', true, 22194],
    ['normal 16APSK no pilots', 'normal', '16APSK', false, 16290],
    ['normal 16APSK pilots', 'normal', '16APSK', true, 16686],
    ['normal 32APSK no pilots', 'normal', '32APSK', false, 13050],
    ['normal 32APSK pilots', 'normal', '32APSK', true, 13338],
    ['short QPSK no pilots', 'short', 'QPSK', false, 8190],
    ['short QPSK pilots', 'short', 'QPSK', true, 8370],
    ['short 8PSK pilots', 'short', '8PSK', true, 5598],
    ['short 16APSK no pilots', 'short', '16APSK', false, 4140],
    ['short 32APSK pilots', 'short', '32APSK', true, 3402],
  ];
  it.each(rows)('PLFRAME %s: 30 Msym/s over the printed-structure symbol count', (_name, frame, family, pilots, plframe) => {
    // Tolerance: one division of exact integers, relative 1e-15.
    const rate = rf.dvbS2PlFrameRateHz({ symbolRateHz: 30e6, family, frame, pilots });
    expect(Math.abs(rate - 30e6 / plframe) / (30e6 / plframe)).toBeLessThan(1e-15);
  });
  it('limit: the header and pilot share lowers the rate below Rs bps / n_ldpc, by 1/S (no pilots) and more with pilots', () => {
    const noPilots = rf.dvbS2PlFrameRateHz({ symbolRateHz: 1e6, family: 'QPSK' as const, frame: 'normal', pilots: false });
    const ideal = (1e6 * 2) / 64800;
    expect(noPilots / ideal).toBeCloseTo(360 / 361, 12); // S = 360 slots, one PLHEADER slot extra
    const pilots = rf.dvbS2PlFrameRateHz({ symbolRateHz: 1e6, family: 'QPSK' as const, frame: 'normal', pilots: true });
    expect(pilots).toBeLessThan(noPilots);
    expect(rf.dvbS2PlFrameRateHz({ symbolRateHz: 2e6, family: 'QPSK' as const, frame: 'normal', pilots: true })).toBeCloseTo(2 * pilots, 9);
  });
  it('invalid inputs throw: non-positive symbol rate, a family outside QPSK, 8PSK, 16APSK and 32APSK, unknown frame', () => {
    const ok = { symbolRateHz: 1e6, family: 'QPSK' as const, frame: 'normal' as const, pilots: false };
    expect(() => rf.dvbS2PlFrameRateHz({ ...ok, symbolRateHz: 0 })).toThrow(RangeError);
    expect(() => rf.dvbS2PlFrameRateHz({ ...ok, symbolRateHz: Number.NaN })).toThrow(RangeError);
    for (const bad of ['BPSK', '64APSK', '', 'qpsk']) {
      expect(() => rf.dvbS2PlFrameRateHz({ ...ok, family: bad as unknown as 'QPSK' })).toThrow(RangeError);
    }
    // a raw bits-per-symbol (1 or 6, outside the EN 302 307-1 constellations) is not a family
    expect(() => rf.dvbS2PlFrameRateHz({ ...ok, family: 1 as unknown as 'QPSK' })).toThrow(RangeError);
    expect(() => rf.dvbS2PlFrameRateHz({ ...ok, family: 6 as unknown as 'QPSK' })).toThrow(RangeError);
    expect(() => rf.dvbS2PlFrameRateHz({ ...ok, frame: 'medium' as unknown as 'normal' })).toThrow(RangeError);
  });
});

describe('loFrequencyForIfHz [NEETS 12 printed heterodyne values and hand arithmetic]', () => {
  it('NEETS 12 ch. 1: 100 kHz LO with 5 kHz IF has RF 105 kHz (low-side LO) and 95 kHz (high-side LO); Fig. 1-18: RF 21 Hz, IF 11 Hz needs LO 10 Hz', () => {
    expect(rf.loFrequencyForIfHz({ rfHz: 105e3, ifHz: 5e3, injection: 'low' })).toBe(100e3);
    expect(rf.loFrequencyForIfHz({ rfHz: 95e3, ifHz: 5e3, injection: 'high' })).toBe(100e3);
    expect(rf.loFrequencyForIfHz({ rfHz: 21, ifHz: 11, injection: 'low' })).toBe(10);
  });
  it('Ku-band hand arithmetic: 14.25 GHz to a 1.1 GHz IF needs 13.15 GHz (low) or 15.35 GHz (high); an IF above RF is rejected for low-side', () => {
    expect(rf.loFrequencyForIfHz({ rfHz: 14.25e9, ifHz: 1.1e9, injection: 'low' })).toBeCloseTo(13.15e9, 0);
    expect(rf.loFrequencyForIfHz({ rfHz: 14.25e9, ifHz: 1.1e9, injection: 'high' })).toBeCloseTo(15.35e9, 0);
    expect(() => rf.loFrequencyForIfHz({ rfHz: 1e6, ifHz: 1e6, injection: 'low' })).toThrow(RangeError);
    expect(rf.loFrequencyForIfHz({ rfHz: 1e6, ifHz: 2e6, injection: 'high' })).toBe(3e6);
  });
  it('seeded property: the existing mixer functions return the wanted RF and IF from the LO found (round trip, seeded)', () => {
    fc.assert(
      fc.property(fc.double({ min: 1e6, max: 3e10, noNaN: true }), fc.double({ min: 1e3, max: 9e5, noNaN: true }), (rfHz, ifHz) => {
        const lo = rf.loFrequencyForIfHz({ rfHz, ifHz, injection: 'low' });
        const hi = rf.loFrequencyForIfHz({ rfHz, ifHz, injection: 'high' });
        return (
          Math.abs(rf.downconvertIfFrequencyHz({ rfHz, loHz: lo }) - ifHz) <= 1e-6 * ifHz &&
          Math.abs(rf.downconvertIfFrequencyHz({ rfHz, loHz: hi }) - ifHz) <= 1e-6 * ifHz &&
          Math.abs(rf.mixerSidebandFrequencyHz({ ifHz, loHz: lo, sideband: 'upper' }) - rfHz) <= 1e-9 * rfHz &&
          rf.downconvertInvertsSpectrum({ rfHz, loHz: hi }) &&
          !rf.downconvertInvertsSpectrum({ rfHz, loHz: lo })
        );
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
  it('invalid inputs throw: non-positive or NaN frequencies and an unknown injection name', () => {
    expect(() => rf.loFrequencyForIfHz({ rfHz: 0, ifHz: 1, injection: 'high' })).toThrow(RangeError);
    expect(() => rf.loFrequencyForIfHz({ rfHz: 1e9, ifHz: -1, injection: 'high' })).toThrow(RangeError);
    expect(() => rf.loFrequencyForIfHz({ rfHz: Number.NaN, ifHz: 1, injection: 'low' })).toThrow(RangeError);
    expect(() => rf.loFrequencyForIfHz({ rfHz: 1e9, ifHz: 1e6, injection: 'mid' as unknown as 'low' })).toThrow(RangeError);
  });
});

describe('impliedSeriesCarrierToNoiseDb [benchmark: 40-digit mpmath, gap-small-closed-forms.py]', () => {
  const rows: Array<[number, number, number]> = [
    [10, 12, 14.3292343333625],
    [10, 20, 10.4575749056068],
    [10, 10.001, 46.3783431034137],
    [-3, 0, 0.0206243992830041],
    [7.5, 30, 7.52449109995749],
    [20, 60, 20.0004343161981],
    [13.2, 14.9, 18.0956622550321],
  ];
  it.each(rows)('total %f dB with known term %f dB implies %f dB', (totalDb, knownDb, n) => {
    // Tolerance 1e-9 dB: expm1 form is accurate to a few ulp; the reference has 40 digits. Not widened.
    expect(Math.abs(rf.impliedSeriesCarrierToNoiseDb({ totalDb, knownDb }) - n)).toBeLessThan(1e-9);
  });
  it('limits: total equal to known gives +Infinity; equal terms (total = known - 3.0103 dB) imply the known value', () => {
    expect(rf.impliedSeriesCarrierToNoiseDb({ totalDb: 12, knownDb: 12 })).toBe(Number.POSITIVE_INFINITY);
    expect(rf.impliedSeriesCarrierToNoiseDb({ totalDb: 20 - 10 * Math.log10(2), knownDb: 20 })).toBeCloseTo(20, 9);
  });
  it('seeded property: combining the known and implied terms recovers the total (round trip, seeded)', () => {
    fc.assert(
      fc.property(fc.double({ min: -20, max: 40, noNaN: true }), fc.double({ min: 0.05, max: 30, noNaN: true }), (totalDb, gap) => {
        const knownDb = totalDb + gap;
        const n = rf.impliedSeriesCarrierToNoiseDb({ totalDb, knownDb });
        return Math.abs(rf.combineCarrierToNoiseDb([knownDb, n]) - totalDb) < 1e-9 && n >= totalDb;
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
  it('invalid inputs throw: total above known, NaN or infinite terms', () => {
    expect(() => rf.impliedSeriesCarrierToNoiseDb({ totalDb: 13, knownDb: 12 })).toThrow(RangeError);
    expect(() => rf.impliedSeriesCarrierToNoiseDb({ totalDb: Number.NaN, knownDb: 12 })).toThrow(RangeError);
    expect(() => rf.impliedSeriesCarrierToNoiseDb({ totalDb: 10, knownDb: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });
});
