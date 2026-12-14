import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/** Clipped-Gaussian signal-to-distortion ratio by direct quadrature (independent of the closed form under test). */
function sdrByQuadrature(levelDbfs: number): number {
  const g = Math.sqrt(2 * 10 ** (-levelDbfs / 10)); // clip level over RMS, unit-variance Gaussian
  const pdf = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  // Composite Simpson on three smooth pieces split at the clip kinks +-g.
  const simpson = (f: (x: number) => number, lo: number, hi: number, n: number) => {
    const h = (hi - lo) / n;
    let s = f(lo) + f(hi);
    for (let i = 1; i < n; i++) s += f(lo + i * h) * (i % 2 === 0 ? 2 : 4);
    return (s * h) / 3;
  };
  const clip = (x: number) => Math.max(-g, Math.min(g, x));
  const pieces: Array<[number, number]> = [
    [-12, -g],
    [-g, g],
    [g, 12],
  ];
  const integrate = (f: (x: number) => number) => pieces.reduce((acc, [lo, hi]) => acc + simpson(f, lo, hi, 20_000), 0);
  const exy = integrate((x) => x * clip(x) * pdf(x)); // Bussgang gain a = E[x y] / sigma^2
  // Distortion power E[(y - a x)^2] integrated directly: a sum of squares, so no cancellation.
  const dist = integrate((x) => (clip(x) - exy * x) ** 2 * pdf(x));
  return (exy * exy) / dist;
}

describe('ADC quantisation', () => {
  it('analytical: SQNR = 10 log10(1.5 x 4^N) (sine power A^2/2 over Delta^2/12, Delta = 2A/2^N)', () => {
    for (const bits of [1, 8, 12, 16]) {
      expect(rf.adcFullScaleSineSqnrDb({ bits })).toBeCloseTo(10 * Math.log10(1.5 * 4 ** bits), 10);
    }
  });
  it('published: 6.02 N + 1.76 dB rule (N = 8: 49.92 dB; tolerance = rounding of the rule: 0.0006 N + 0.0009 = 0.0057 dB)', () => {
    expect(Math.abs(rf.adcFullScaleSineSqnrDb({ bits: 8 }) - (6.02 * 8 + 1.76))).toBeLessThan(0.0058);
    expect(Math.abs(rf.adcFullScaleSineSqnrDb({ bits: 12 }) - (6.02 * 12 + 1.76))).toBeLessThan(0.0082);
  });
  it('analytical: noise inside Rs is Rs/(fs/2) of the total: Rs = fs/2 adds 0 dB, Rs = fs/20 adds 10 dB', () => {
    const base = { carrierLevelDbfs: -8, bits: 8, sampleRateHz: 200e6 };
    const full = rf.adcQuantizationSnrInBandDb({ ...base, symbolRateHz: 100e6 });
    expect(full).toBeCloseTo(-8 + 10 * Math.log10(1.5 * 4 ** 8), 10);
    expect(rf.adcQuantizationSnrInBandDb({ ...base, symbolRateHz: 10e6 }) - full).toBeCloseTo(10, 10);
  });
  it('mutation: 10 log vs 20 log (carrier level of -8 dBFS moves the SNR by -8, not -16 or -0.4)', () => {
    const a = rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: -8, bits: 8, symbolRateHz: 1e6, sampleRateHz: 2e6 });
    const b = rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: -18, bits: 8, symbolRateHz: 1e6, sampleRateHz: 2e6 });
    expect(a - b).toBeCloseTo(10, 12);
  });
  it('invalid: symbol rate above fs/2, non-finite level, zero bits', () => {
    expect(() => rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: -8, bits: 8, symbolRateHz: 150e6, sampleRateHz: 200e6 })).toThrow(
      RangeError,
    );
    expect(() => rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: Number.NaN, bits: 8, symbolRateHz: 1e6, sampleRateHz: 200e6 })).toThrow(
      RangeError,
    );
    expect(() => rf.adcFullScaleSineSqnrDb({ bits: 0 })).toThrow(RangeError);
  });
});

describe('ADC clipping (Bussgang)', () => {
  for (const level of [-2, -5, -8, -12]) {
    it(`analytical: clipping SDR at ${level} dBFS equals direct quadrature of the clipped Gaussian`, () => {
      // Simpson on smooth pieces, 20 000 intervals, positive integrand: relative error < 1e-9; the gain a is
      // exact to the same order, so 1e-6 is a wide float and quadrature allowance.
      const sdr = rf.adcClippingSdrLinear({ compositeLevelDbfs: level });
      expect(Math.abs(sdr / sdrByQuadrature(level) - 1)).toBeLessThan(1e-6);
    });
  }
  it('analytical: SDR falls as drive rises, and is finite at 0 dBFS', () => {
    const levels = [-30, -20, -12, -8, -4, 0];
    const sdr = levels.map((l) => rf.adcClippingSdrLinear({ compositeLevelDbfs: l }));
    for (let i = 1; i < sdr.length; i++) expect(sdr[i]).toBeLessThan(sdr[i - 1] as number);
    expect(Number.isFinite(sdr[sdr.length - 1])).toBe(true);
  });
  it('analytical: very low drive has distortion below double resolution (Infinity or astronomically high)', () => {
    expect(rf.adcClippingSdrLinear({ compositeLevelDbfs: -60 })).toBeGreaterThan(1e30);
  });
  // regression: values from SignalRange clippingSdrLinear (adc-degradation.ts:50, Numerical Recipes erfc with
  // 1.2e-7 fractional error). That error is amplified by the near-cancellation E[y^2] - a^2 by about g^4 / 2
  // (up to ~500 at -12 dBFS), so 1e-4 relative bounds the difference; observed 1.2e-6 to 4e-5.
  const SR: Array<[number, number]> = [
    [-2, 53.51017143606809],
    [-5, 456.1479780950438],
    [-8, 22355.818133456112],
    [-12, 1010419750.7811929],
  ];
  for (const [level, expected] of SR) {
    it(`regression: SignalRange clippingSdrLinear at ${level} dBFS`, () => {
      expect(Math.abs(rf.adcClippingSdrLinear({ compositeLevelDbfs: level }) / expected - 1)).toBeLessThan(1e-4);
    });
  }
});

describe('combining distortion terms', () => {
  it('analytical: two equal 10 dB terms combine to 10 - 3.0103 dB; Infinity terms drop out', () => {
    expect(rf.combineSnrDb([10, 10])).toBeCloseTo(10 - 10 * Math.log10(2), 12);
    expect(rf.combineSnrDb([10, Number.POSITIVE_INFINITY])).toBeCloseTo(10, 12);
    expect(rf.combineSnrDb([Number.POSITIVE_INFINITY])).toBe(Number.POSITIVE_INFINITY);
  });
  it('analytical: Es/N0 20 dB with a 20 dB distortion term loses 3.0103 dB; no terms loses nothing', () => {
    expect(rf.esN0PenaltyDb({ esN0Db: 20, distortionSnrDb: [20] })).toBeCloseTo(10 * Math.log10(2), 12);
    expect(rf.esN0PenaltyDb({ esN0Db: 20, distortionSnrDb: [] })).toBeCloseTo(0, 12);
    // 1/SNR adds linearly: 30 dB and 30 dB terms on 30 dB Es/N0 give 30 - 4.7712 dB (1/3 of the power).
    expect(rf.esN0PenaltyDb({ esN0Db: 30, distortionSnrDb: [30, 30] })).toBeCloseTo(10 * Math.log10(3), 12);
  });
  it('mutation: adding dB values instead of inverse linear ratios would give 20 dB, not 6.99 dB', () => {
    expect(rf.combineSnrDb([10, 10])).toBeLessThan(7);
  });
  it('regression: SignalRange calculateADCDegradation at -8 dBFS, 30 Msym/s, Es/N0 15 dB, 8 bit, 200 Msps (total 0.008782 dB)', () => {
    // SignalRange uses 6.02 N + 1.76 (not 6.0206 N + 1.7609): 0.0057 dB lower SQNR, so a 0.0057 dB shift in the
    // quantisation term; the 1/SNR sum moves by well under 1e-4 dB. Clipping term carries the NR erfc error.
    const q = rf.adcQuantizationSnrInBandDb({ carrierLevelDbfs: -8, bits: 8, symbolRateHz: 30e6, sampleRateHz: 200e6 });
    const sdrDb = 10 * Math.log10(rf.adcClippingSdrLinear({ compositeLevelDbfs: -8 }));
    expect(Math.abs(q - 47.14878745280337)).toBeLessThan(0.0058);
    expect(Math.abs(sdrDb - 43.49390567934486)).toBeLessThan(1e-3);
    expect(Math.abs(rf.esN0PenaltyDb({ esN0Db: 15, distortionSnrDb: [q, sdrDb] }) - 0.00878222579711263)).toBeLessThan(2e-4);
  });
});
