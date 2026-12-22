import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/** Relative closeness helper: |a - b| <= rel |b|. */
function near(actual: number, expected: number, rel: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.abs(expected));
}

describe('erfc and Q: published high-precision values', () => {
  // erfc values to 16 digits (Abramowitz and Stegun table 7.1 extended; any CAS reproduces them). rftk's series and
  // continued fraction agree to < 1e-14 relative; tolerance 1e-12 is the float allowance for the exp/series chain.
  const table: Array<[number, number]> = [
    [0, 1],
    [0.5, 0.4795001221869535],
    [1, 0.15729920705028513],
    [2, 0.004677734981047266],
    [3, 2.209049699858544e-5],
    [5, 1.5374597944280349e-12],
    [10, 2.088487583762545e-45],
  ];
  for (const [x, expected] of table) {
    it(`published: erfc(${x}) = ${expected}`, () => near(rf.erfc(x), expected, 1e-12));
  }
  it('analytical: erfc(-x) = 2 - erfc(x)', () => near(rf.erfc(-1), 2 - 0.15729920705028513, 1e-14));
  it('published: Q at the standard normal quantiles (tolerance: quantile given to 11 digits, dQ/Q <= x dx = 4e-10)', () => {
    const q: Array<[number, number]> = [
      [1.2815515655446004, 0.1],
      [1.6448536269514722, 0.05],
      [2.3263478740408408, 0.01],
      [3.090232306167813, 1e-3],
      [3.719016485455709, 1e-4],
      [4.264890793922825, 1e-5],
      [4.753424308822899, 1e-6],
    ];
    for (const [z, p] of q) near(rf.qFunction(z), p, 1e-9);
  });
});

describe('uncoded error rates', () => {
  // Eb/N0 (dB) at which a Gaussian tail argument z gives BPSK Pb = Q(z): z = sqrt(2 Eb/N0), derived by hand.
  const ebN0ForZ = (z: number): number => 10 * Math.log10((z * z) / 2);
  it('analytical: BPSK Pb = 1e-5 at Eb/N0 = 9.5879 dB (z = 4.2648907939)', () => {
    near(rf.bpskBitErrorRate({ ebN0Db: ebN0ForZ(4.264890793922825) }), 1e-5, 1e-9);
    expect(ebN0ForZ(4.264890793922825)).toBeCloseTo(9.5879, 3);
  });
  it('analytical: BPSK Pb is 1e-5 to within the rounding of 9.59 dB (0.01 dB)', () => {
    // Tolerance: d ln Pb / d dB = -ln(10)/10 * Eb/N0 = -2.09 per dB, so 0.005 dB of rounding is 1.05%; allow 1.5%.
    near(rf.bpskBitErrorRate({ ebN0Db: 9.59 }), 1e-5, 0.015);
  });
  it('analytical: BPSK at 0 dB is Q(sqrt 2) = erfc(1)/2 = 0.0786496035', () => {
    near(rf.bpskBitErrorRate({ ebN0Db: 0 }), 0.15729920705028513 / 2, 1e-12);
  });
  it('analytical: QPSK Gray BER at Es/N0 equals BPSK at Eb/N0 = Es/N0 - 3.0103 dB', () => {
    for (const es of [3, 6, 9]) {
      near(rf.qpskBitErrorRate({ esN0Db: es }), rf.bpskBitErrorRate({ ebN0Db: es - 10 * Math.log10(2) }), 1e-12);
    }
  });
  it('analytical: QPSK SER = 2Q - Q^2 with Q = 0.1 at z = 1.2815515655 (SER 0.19, BER 0.1)', () => {
    const es = 10 * Math.log10(1.2815515655446004 ** 2);
    near(rf.qpskSymbolErrorRate({ esN0Db: es }), 0.19, 1e-9);
    near(rf.qpskBitErrorRate({ esN0Db: es }), 0.1, 1e-9);
  });
  it('analytical: 8PSK SER 2Q(sqrt(2 Es/N0) sin(pi/8)) = 2e-3 when the argument is z = 3.0902323062', () => {
    const z = 3.090232306167813;
    const es = 10 * Math.log10((z * z) / (2 * Math.sin(Math.PI / 8) ** 2));
    near(rf.mpskSymbolErrorRateApprox({ esN0Db: es, m: 8 }), 2e-3, 1e-9);
    near(rf.mpskBitErrorRateApprox({ esN0Db: es, m: 8 }), 2e-3 / 3, 1e-9);
  });
  it('analytical: 16QAM Pc = 1.5 Q(sqrt(Es/5N0)); z = 3.0902323062 gives SER = 1 - (1 - 1.5e-3)^2', () => {
    const z = 3.090232306167813;
    const es = 10 * Math.log10(5 * z * z);
    near(rf.squareQamSymbolErrorRate({ esN0Db: es, m: 16 }), 1 - (1 - 1.5e-3) ** 2, 1e-9);
    near(rf.squareQamBitErrorRateApprox({ esN0Db: es, m: 16 }), (1 - (1 - 1.5e-3) ** 2) / 4, 1e-9);
  });
  it('analytical: square QAM with M = 4 is QPSK (3 Es/(3 N0) = Es/N0)', () => {
    near(rf.squareQamSymbolErrorRate({ esN0Db: 7, m: 4 }), rf.qpskSymbolErrorRate({ esN0Db: 7 }), 1e-12);
  });
  it('mutation: 10 log vs 20 log - BPSK at Eb/N0 = 10 dB is 3.87e-6 (a 20 log10 conversion would give Q(sqrt 200) ~ 1e-45)', () => {
    // Hand value: Q(sqrt 20) = Q(4.4721) = 3.8721e-6 = erfc(sqrt 10)/2, read from a normal table to 5 digits.
    near(rf.bpskBitErrorRate({ ebN0Db: 10 }), 3.8721e-6, 1e-3);
  });
  it('mutation: BER falls monotonically with Eb/N0', () => {
    let last = 1;
    for (let db = -5; db <= 14; db += 1) {
      const p = rf.bpskBitErrorRate({ ebN0Db: db });
      expect(p).toBeLessThan(last);
      last = p;
    }
  });
  it('invalid inputs throw', () => {
    expect(() => rf.bpskBitErrorRate({ ebN0Db: Number.NaN })).toThrow(RangeError);
    expect(() => rf.mpskSymbolErrorRateApprox({ esN0Db: 5, m: 6 })).toThrow(RangeError);
    expect(() => rf.mpskSymbolErrorRateApprox({ esN0Db: 5, m: 2 })).toThrow(RangeError);
    expect(() => rf.squareQamSymbolErrorRate({ esN0Db: 5, m: 8 })).toThrow(RangeError);
    expect(() => rf.erfc(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
