import { describe, expect, it } from 'vitest';
import {
  antennaTemperatureAtReceiverInputK,
  cascadeNoiseFigureDb,
  normalIntervalProbability,
  qFunction,
  skyNoiseTemperatureK,
} from '../src';
import { normalUpperTail } from '../src/instruments/special';

/**
 * Expected values: validation/reference/small-loss-and-normal-tail.py (mpmath, 50 digits, from the defining relations
 * 1 - 10^(-L/10), 10^(F/10) - 1, Q(z) = erfc(z/sqrt 2)/2). Nothing is taken from rftk.
 */
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);
// [loss dB, 1 - 10^(-L/10), 10^(L/10) - 1]
const cases: [number, number, number][] = [
  [1e-12, 2.3025850929937807e-13, 2.302585092994311e-13],
  [1e-9, 2.3025850927289508e-10, 2.3025850932591405e-10],
  [1e-6, 2.3025848278991606e-7, 2.3025853580889717e-7],
  [1e-3, 0.00023023200184341366, 0.00023028502082475267],
  [0.1, 0.022762779044189316, 0.02329299228075413],
  [1, 0.2056717652757185, 0.2589254117941672],
  [10, 0.9, 9.0],
  [60, 0.999999, 999999.0],
];

describe('small-loss precision (expm1 form)', () => {
  it('antennaTemperatureAtReceiverInputK with TA = 0 equals Tp (1 - 1/a) within 1e-12 relative from 1e-12 dB to 60 dB', () => {
    for (const [l, oneMinusInv] of cases) {
      const t = antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 0, feedLossDb: l, feedPhysicalTemperatureK: 290 });
      expect(rel(t, 290 * oneMinusInv), `L = ${l}`).toBeLessThan(1e-12);
    }
  });
  it('antennaTemperatureAtReceiverInputK with TA > 0 equals TA + (Tp - TA)(1 - 1/a) to 1e-15 relative at 1e-9 dB', () => {
    // 100 exp(-x) + 290 (1 - exp(-x)); at 1e-9 dB, 1 - 1/a = 2.3025850927289508e-10, 1/a = 1 - that.
    const t = antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 100, feedLossDb: 1e-9, feedPhysicalTemperatureK: 290 });
    const q = 2.3025850927289508e-10;
    expect(rel(t, 100 + 190 * q)).toBeLessThan(1e-15);
  });
  it('skyNoiseTemperatureK with background 0 equals Tm (1 - 1/A) within 1e-12 relative from 1e-12 dB to 60 dB', () => {
    for (const [l, oneMinusInv] of cases) {
      const t = skyNoiseTemperatureK({ attenuationDb: l, mediumTemperatureK: 275, backgroundTemperatureK: 0 });
      expect(rel(t, 275 * oneMinusInv), `A = ${l}`).toBeLessThan(1e-12);
    }
  });
  it('cascadeNoiseFigureDb of one stage with a tiny noise figure returns it to 1e-12 relative', () => {
    for (const nf of [1e-12, 1e-9, 1e-6, 1e-3]) {
      expect(rel(cascadeNoiseFigureDb([{ gainDb: 10, noiseFigureDb: nf }]).noiseFigureDb, nf), `NF = ${nf}`).toBeLessThan(1e-12);
    }
  });
  it('cascadeNoiseFigureDb second-stage excess (F2 - 1)/G1 is exact for tiny F2: F = F1 + (F2-1)/G1', () => {
    // F1 = 1 (0 dB) so F - 1 = (F2 - 1)/G1; F2 = 1e-9 dB gives 2.3025850932591405e-10 (from the table), G1 = 100.
    const r = cascadeNoiseFigureDb([
      { gainDb: 20, noiseFigureDb: 0 },
      { gainDb: 0, noiseFigureDb: 1e-9 },
    ]);
    const excess = 2.3025850932591406e-12;
    const expected = (10 * Math.log1p(excess)) / Math.LN10; // series: excess - excess^2/2 is exact at this size
    expect(rel(r.noiseFigureDb, expected)).toBeLessThan(1e-12);
  });
});

describe('normalUpperTail and normalIntervalProbability', () => {
  it('[regression] normalUpperTail equals qFunction for finite z and adds the infinite limits', () => {
    for (const z of [-3, -0.5, 0, 0.7, 2.5, 8]) expect(normalUpperTail(z)).toBe(qFunction(z));
  });
  it('normalUpperTail matches mpmath Q(z) within 1e-13 relative (z = -2, 0, 1, 3, 5, 6)', () => {
    const q: [number, number][] = [
      [-2, 0.9772498680518208],
      [0, 0.5],
      [1, 0.15865525393145705],
      [3, 0.0013498980316300946],
      [5, 2.866515718791939e-7],
      [6, 9.86587645037698e-10],
    ];
    for (const [z, v] of q) expect(rel(normalUpperTail(z), v), `z = ${z}`).toBeLessThan(1e-13);
  });
  it('normalUpperTail at the 97.5th percentile: Q(1.959963984540054) = 0.025 (mpmath 0.025000000000000014); limits at +-Infinity; NaN throws', () => {
    // mpmath, 50 digits: erfc(1.959963984540054 / sqrt 2) / 2 = 0.025000000000000014.
    expect(Math.abs(normalUpperTail(1.959963984540054) - 0.025)).toBeLessThan(1e-14);
    expect(normalUpperTail(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalUpperTail(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(() => normalUpperTail(Number.NaN)).toThrow(RangeError);
  });
  it('normalIntervalProbability matches mpmath within 1e-13 relative, including a far tail (4, 5)', () => {
    const p: [number, number, number][] = [
      [-1, 1, 0.6826894921370859],
      [-2, 2, 0.9544997361036416],
      [-3, 3, 0.9973002039367398],
      [1, 2, 0.13590512198327784],
      [4, 5, 0.000031384590261240726],
    ];
    for (const [a, b, v] of p) expect(rel(normalIntervalProbability(a, b), v), `[${a}, ${b}]`).toBeLessThan(1e-13);
  });
  it('normalIntervalProbability: whole line is 1, empty interval is 0, symmetric, reversed or NaN bounds throw', () => {
    expect(normalIntervalProbability(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(1);
    expect(normalIntervalProbability(0.5, 0.5)).toBe(0);
    expect(normalIntervalProbability(2, 3)).toBeCloseTo(normalIntervalProbability(-3, -2), 15);
    expect(() => normalIntervalProbability(1, 0)).toThrow(RangeError);
    expect(() => normalIntervalProbability(Number.NaN, 1)).toThrow(RangeError);
  });
});
