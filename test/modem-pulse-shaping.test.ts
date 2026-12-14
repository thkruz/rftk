import { describe, expect, it } from 'vitest';
import * as rf from '../src';

const RS = 1e6;
const ROLLS = [0, 0.2, 0.25, 0.35, 1];

function trapezoid(f: (x: number) => number, lo: number, hi: number, n: number): number {
  const h = (hi - lo) / n;
  let s = 0.5 * (f(lo) + f(hi));
  for (let i = 1; i < n; i++) s += f(lo + i * h);
  return s * h;
}

describe('raised cosine spectrum', () => {
  it('analytical: unit in the flat part, 0.5 at the Nyquist frequency, 0 beyond (1+a)Rs/2', () => {
    for (const a of ROLLS.filter((r) => r > 0)) {
      const s = (offsetHz: number) => rf.raisedCosineSpectrum({ offsetHz, symbolRateHz: RS, rollOff: a });
      expect(s(0)).toBe(1);
      expect(s(((1 - a) * RS) / 2)).toBe(1);
      expect(s(RS / 2)).toBeCloseTo(0.5, 12);
      expect(s(((1 + a) * RS) / 2)).toBe(0);
      expect(s(-RS / 2)).toBeCloseTo(0.5, 12);
    }
  });
  it('analytical: Nyquist criterion, sum over m of RC(f + m Rs) = 1 (zero ISI), every roll-off', () => {
    for (const a of ROLLS) {
      for (let i = 0; i <= 40; i++) {
        const f = -RS / 2 + (i / 40) * RS;
        let sum = 0;
        for (let m = -2; m <= 2; m++) {
          sum += rf.raisedCosineSpectrum({ offsetHz: f + m * RS, symbolRateHz: RS, rollOff: a });
        }
        // Float allowance: five cosines of magnitude <= 1, 1e-15 each.
        expect(Math.abs(sum - 1)).toBeLessThan(1e-14);
      }
    }
  });
  it('analytical: RRC amplitude spectrum squared is RC (power response of the matched filter)', () => {
    const p = { offsetHz: 0.55e6, symbolRateHz: RS, rollOff: 0.35 };
    expect(rf.rootRaisedCosineSpectrum(p) ** 2).toBeCloseTo(rf.raisedCosineSpectrum(p), 14);
  });
  it('analytical: unit-energy RRC spectrum integrates (|H|^2) to 1 for every roll-off above 0', () => {
    // Roll-off 0 is a discontinuous brick wall: the trapezoid error is O(step) there, so it is covered by the
    // closed-form integral test below instead.
    for (const a of ROLLS.filter((r) => r > 0)) {
      const e = trapezoid(
        (f) => rf.rootRaisedCosineUnitEnergySpectrum({ offsetHz: f, symbolRateHz: RS, rollOff: a }) ** 2,
        -RS,
        RS,
        200_000,
      );
      // Trapezoid on a C1 integrand with 1e-5 Rs steps: error well under 1e-8.
      expect(Math.abs(e - 1)).toBeLessThan(1e-8);
    }
  });
});

describe('impulse responses', () => {
  it('analytical: RC impulse is 1 at t = 0 and 0 at every other symbol instant (zero ISI)', () => {
    for (const a of ROLLS) {
      expect(rf.raisedCosineImpulse({ timeS: 0, symbolRateHz: RS, rollOff: a })).toBe(1);
      for (const k of [1, 2, 3, 7]) {
        const v = rf.raisedCosineImpulse({ timeS: k / RS, symbolRateHz: RS, rollOff: a });
        // sinc(k) = sin(pi k)/(pi k) leaves 1e-16-level float residue; 1e-12 is generous.
        expect(Math.abs(v)).toBeLessThan(1e-12);
      }
    }
  });
  it('analytical: RC impulse is continuous through its removable singularity at t = 1/(2 a Rs)', () => {
    const a = 0.35;
    const t0 = 1 / (2 * a * RS);
    const at = rf.raisedCosineImpulse({ timeS: t0, symbolRateHz: RS, rollOff: a });
    const near1 = rf.raisedCosineImpulse({ timeS: t0 * (1 + 1e-5), symbolRateHz: RS, rollOff: a });
    const near2 = rf.raisedCosineImpulse({ timeS: t0 * (1 - 1e-5), symbolRateHz: RS, rollOff: a });
    // Slope times 1e-5 of the argument keeps the neighbours within 1e-4 of the limit.
    expect(Math.abs(near1 - at)).toBeLessThan(1e-4);
    expect(Math.abs(near2 - at)).toBeLessThan(1e-4);
  });
  it('analytical: RRC h(0) = sqrt(Rs)(1 - a + 4a/pi) and continuity at t = 1/(4 a Rs)', () => {
    for (const a of [0.2, 0.35, 1]) {
      expect(rf.rootRaisedCosineImpulse({ timeS: 0, symbolRateHz: RS, rollOff: a })).toBeCloseTo(
        Math.sqrt(RS) * (1 - a + (4 * a) / Math.PI),
        6,
      );
      const t0 = 1 / (4 * a * RS);
      const at = rf.rootRaisedCosineImpulse({ timeS: t0, symbolRateHz: RS, rollOff: a });
      const side = rf.rootRaisedCosineImpulse({ timeS: t0 * (1 + 1e-6), symbolRateHz: RS, rollOff: a });
      expect(Math.abs(side - at)).toBeLessThan(1e-3 * Math.abs(at));
    }
  });
  it('analytical: RRC has unit energy and zero autocorrelation at non-zero symbol lags (matched-filter Nyquist)', () => {
    // Integrate over +-250 symbols at 1/32-symbol steps; tail energy beyond |t| = 250 T is ~1/(3 pi^2 x^3) < 1e-8,
    // and the trapezoid rule on this band-limited integrand is exact to far below that.
    const stepsPerSymbol = 32;
    const span = 250;
    for (const a of [0.2, 0.35]) {
      const h = (t: number) => rf.rootRaisedCosineImpulse({ timeS: t / RS, symbolRateHz: RS, rollOff: a });
      for (const lag of [0, 1, 2, 3]) {
        const n = 2 * span * stepsPerSymbol;
        let s = 0;
        for (let i = 0; i <= n; i++) {
          const x = -span + i / stepsPerSymbol;
          s += h(x) * h(x - lag);
        }
        const integral = s / stepsPerSymbol / RS; // dt = dx / Rs; h carries sqrt(Rs) so h^2 dt is dimensionless
        expect(Math.abs(integral - (lag === 0 ? 1 : 0))).toBeLessThan(2e-6);
      }
    }
  });
  it('mutation: roll-off 0 RRC is the sinc pulse sqrt(Rs) sinc(x)', () => {
    const x = 0.37;
    expect(rf.rootRaisedCosineImpulse({ timeS: x / RS, symbolRateHz: RS, rollOff: 0 })).toBeCloseTo(
      Math.sqrt(RS) * (Math.sin(Math.PI * x) / (Math.PI * x)),
      9,
    );
  });
});

describe('noise bandwidth and Es/N0', () => {
  it('analytical: the RRC matched filter noise bandwidth is Rs: integral of RC df = Rs for every roll-off', () => {
    for (const a of ROLLS) {
      if (a > 0) {
        const numeric = trapezoid((f) => rf.raisedCosineSpectrum({ offsetHz: f, symbolRateHz: RS, rollOff: a }), -RS, RS, 400_000);
        expect(Math.abs(numeric / RS - 1)).toBeLessThan(1e-8);
      }
      expect(rf.matchedFilterNoiseBandwidthHz({ symbolRateHz: RS, rollOff: a })).toBe(RS);
      const closed = rf.raisedCosinePowerIntegralHz({ lowOffsetHz: -RS, highOffsetHz: RS, symbolRateHz: RS, rollOff: a });
      expect(Math.abs(closed / RS - 1)).toBeLessThan(1e-12);
    }
  });
  it('analytical: partial RC integral matches quadrature of the spectrum itself', () => {
    const lo = -0.2e6;
    const hi = 0.58e6;
    const a = 0.35;
    const numeric = trapezoid((f) => rf.raisedCosineSpectrum({ offsetHz: f, symbolRateHz: RS, rollOff: a }), lo, hi, 400_000);
    const closed = rf.raisedCosinePowerIntegralHz({ lowOffsetHz: lo, highOffsetHz: hi, symbolRateHz: RS, rollOff: a });
    expect(Math.abs(numeric - closed)).toBeLessThan(1e-3); // Hz; trapezoid error with 2e-3 Hz steps on a smooth skirt
    expect(() => rf.raisedCosinePowerIntegralHz({ lowOffsetHz: 1, highOffsetHz: 0, symbolRateHz: RS, rollOff: a })).toThrow(RangeError);
  });
  it('analytical: occupied bandwidth Rs(1+a) and its inverse, no universal 1.2 factor', () => {
    expect(rf.occupiedBandwidthHz({ symbolRateHz: 30e6, rollOff: 0.35 })).toBeCloseTo(40.5e6, 6);
    expect(rf.symbolRateFromOccupiedBandwidthHz({ occupiedBandwidthHz: 40.5e6, rollOff: 0.35 })).toBeCloseTo(30e6, 6);
    expect(rf.symbolRateFromOccupiedBandwidthHz({ occupiedBandwidthHz: 36e6, rollOff: 0.2 })).toBeCloseTo(30e6, 6);
  });
  it('analytical: Es/N0 = C/N + 10 log10(B/Rs); 10 dB in 36 MHz at Rs = 30 MHz is 10.7918 dB', () => {
    // 10 log10(1.2) = 0.791812 (hand: log10 1.2 = 0.0791812).
    expect(rf.esN0DbFromCnDb({ cnDb: 10, noiseBandwidthHz: 36e6, symbolRateHz: 30e6 })).toBeCloseTo(10.791812, 5);
    expect(rf.cnDbFromEsN0Db({ esN0Db: 10.791812, noiseBandwidthHz: 36e6, symbolRateHz: 30e6 })).toBeCloseTo(10, 5);
    // RRC matched-filter noise bandwidth is Rs: C/N and Es/N0 coincide whatever the roll-off.
    const b = rf.matchedFilterNoiseBandwidthHz({ symbolRateHz: 30e6, rollOff: 0.35 });
    expect(rf.esN0DbFromCnDb({ cnDb: 7, noiseBandwidthHz: b, symbolRateHz: 30e6 })).toBe(7);
  });
  it('mutation: 10 log vs 20 log, and dBW density: C = -100 dBW, N0 = -200 dBW/Hz, Rs = 1 Msym/s gives 40 dB', () => {
    expect(rf.esN0DbFromCarrierPower({ carrierPowerDbw: -100, noiseDensityDbwPerHz: -200, symbolRateHz: 1e6 })).toBeCloseTo(40, 12);
    expect(rf.esN0DbFromCnDb({ cnDb: 0, noiseBandwidthHz: 100, symbolRateHz: 1 })).toBeCloseTo(20, 12);
  });
  it('analytical: Eb/N0 = Es/N0 - 10 log10(bits x rate); QPSK 1/2 loses 0 dB, 8PSK 2/3 loses 3.0103 dB', () => {
    expect(rf.ebN0DbFromEsN0Db({ esN0Db: 1, bitsPerSymbol: 2, codeRate: 0.5 })).toBeCloseTo(1, 12);
    expect(rf.ebN0DbFromEsN0Db({ esN0Db: 6.62, bitsPerSymbol: 3, codeRate: 2 / 3 })).toBeCloseTo(6.62 - 3.0103, 4);
    expect(rf.esN0DbFromEbN0Db({ ebN0Db: 3.6097, bitsPerSymbol: 3, codeRate: 2 / 3 })).toBeCloseTo(6.62, 3);
    expect(rf.informationRateBps({ symbolRateHz: 30e6, bitsPerSymbol: 3, codeRate: 0.75 })).toBeCloseTo(67.5e6, 3);
  });
  it('published: Eb/N0 = Es/N0 - 10 log10(eta_tot) with the printed Table 13 eta_tot (QPSK 1/2 0.988858, QPSK 9/10 1.788612, 32APSK 9/10 4.453027)', () => {
    // expected from validation/benchmarks/dvbs2-framing.py: EsN0 - 10 log10(printed eta_tot)
    const tol = 1e-10;
    const eb = (esN0Db: number, spectralEfficiency: number) => rf.ebN0DbFromEsN0DbAtEfficiency({ esN0Db, spectralEfficiency });
    expect(Math.abs(eb(1.0, 0.988858) - 1.048660686092)).toBeLessThan(tol);
    expect(Math.abs(eb(6.42, 1.788612) - 3.894838598432)).toBeLessThan(tol);
    expect(Math.abs(eb(16.05, 4.453027) - 9.563446716068)).toBeLessThan(tol);
    expect(Math.abs(rf.esN0DbFromEbN0DbAtEfficiency({ ebN0Db: 1.048660686092, spectralEfficiency: 0.988858 }) - 1.0)).toBeLessThan(tol);
  });
  it('analytical: information rate with framing = Rs x eta_tot (QPSK 1/2: 0.988858 of the unframed 1.0 bit/symbol)', () => {
    expect(rf.informationRateBpsAtEfficiency({ symbolRateHz: 30e6, spectralEfficiency: 0.988858 })).toBeCloseTo(29.66574e6, 3);
    expect(() => rf.informationRateBpsAtEfficiency({ symbolRateHz: 30e6, spectralEfficiency: 0 })).toThrow(RangeError);
  });
  it('invalid inputs throw', () => {
    expect(() => rf.raisedCosineSpectrum({ offsetHz: 0, symbolRateHz: 0, rollOff: 0.2 })).toThrow(RangeError);
    expect(() => rf.raisedCosineSpectrum({ offsetHz: 0, symbolRateHz: RS, rollOff: 1.5 })).toThrow(RangeError);
    expect(() => rf.raisedCosineSpectrum({ offsetHz: 0, symbolRateHz: RS, rollOff: -0.1 })).toThrow(RangeError);
    expect(() => rf.esN0DbFromCnDb({ cnDb: Number.NaN, noiseBandwidthHz: 1, symbolRateHz: 1 })).toThrow(RangeError);
    expect(() => rf.ebN0DbFromEsN0Db({ esN0Db: 1, bitsPerSymbol: 2, codeRate: 1.2 })).toThrow(RangeError);
  });
});
