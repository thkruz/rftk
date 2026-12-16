import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch PF1: exact uncoded APSK SER and BER (Loyka, Kostina and Gagnon arXiv:1304.8102 sec. II eqs. (4) to (9);
 * ETSI EN 302 307-1 V1.4.1 figures 11 and 12 for the labels). Expected values come from
 * validation/reference/apsk-exact-an1.py (angular integration with exact radial Gaussian mass, a different method from
 * the implementation), from closed forms, and from the check value printed in the evidence guide. Nothing is taken from rftk.
 */
interface Ref {
  apsk: { family: '16APSK' | '32APSK'; ratios: number[]; esn0: number; ser: number; ber: number }[];
  synthetic: { esn0: number; ser: number; ber: number; guide_ser: number; guide_ber: number };
  qpsk: { esn0: number; ser: number; ber: number; ser_closed: number; ber_closed: number }[];
  qam16: { esn0: number; ser: number; ber: number; ser_closed: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/apsk-exact-an1-reference.json', import.meta.url), 'utf8')) as Ref;

const rel = (a: number, b: number): number => Math.abs(a / b - 1);

describe('exact APSK error rates (batch PF1)', () => {
  it('DVB-S2 16APSK and 32APSK SER and BER match the angular-integration reference', () => {
    for (const r of ref.apsk) {
      const got = rf.dvbs2ApskExactErrorRates({ family: r.family, ringRatios: r.ratios, esN0Db: r.esn0 });
      expect(rel(got.symbolErrorRate, r.ser)).toBeLessThan(1e-11);
      expect(rel(got.bitErrorRate, r.ber)).toBeLessThan(1e-11);
    }
  });

  it('synthetic 4 + 12 ring constellation reproduces the printed check values at 10 dB', () => {
    const pts: rf.ConstellationPoint[] = [];
    for (const [a, n] of [
      [1, 4],
      [3, 12],
    ] as [number, number][]) {
      for (let k = 0; k < n; k++) {
        const ang = (2 * Math.PI * (k + 0.5)) / n;
        pts.push({ i: (a * Math.cos(ang)) / Math.sqrt(7), q: (a * Math.sin(ang)) / Math.sqrt(7) });
      }
    }
    const got = rf.constellationExactErrorRates({ points: pts, labels: Array.from({ length: 16 }, (_, i) => i), esN0Db: 10 });
    expect(Math.abs(got.symbolErrorRate - ref.synthetic.guide_ser)).toBeLessThan(1e-12);
    expect(Math.abs(got.bitErrorRate - ref.synthetic.guide_ber)).toBeLessThan(1e-12);
  });

  it('Gray QPSK and Gray 16-QAM agree with their closed forms', () => {
    const qpsk = [
      { i: 1, q: 1 },
      { i: -1, q: 1 },
      { i: -1, q: -1 },
      { i: 1, q: -1 },
    ];
    for (const r of ref.qpsk) {
      const got = rf.constellationExactErrorRates({ points: qpsk, labels: [0, 1, 3, 2], esN0Db: r.esn0 });
      expect(rel(got.symbolErrorRate, r.ser_closed)).toBeLessThan(1e-11);
      expect(rel(got.bitErrorRate, r.ber_closed)).toBeLessThan(1e-11);
    }
    const g4 = [0, 1, 3, 2];
    const pts: rf.ConstellationPoint[] = [];
    const labels: number[] = [];
    for (const [a, x] of [-3, -1, 1, 3].entries()) {
      for (const [c, y] of [-3, -1, 1, 3].entries()) {
        pts.push({ i: x, q: y });
        labels.push((g4[a] as number) * 4 + (g4[c] as number));
      }
    }
    for (const r of ref.qam16) {
      const got = rf.constellationExactErrorRates({ points: pts, labels, esN0Db: r.esn0 });
      expect(rel(got.symbolErrorRate, r.ser_closed)).toBeLessThan(1e-11);
    }
  });

  it('exact SER does not exceed the union bound and approaches it at high Es/N0', () => {
    for (const [family, ratios] of [
      ['16APSK', [3.15]],
      ['32APSK', [2.84, 5.27]],
    ] as ['16APSK' | '32APSK', number[]][]) {
      const points = rf.dvbs2ApskPoints({ family, ringRatios: ratios });
      let lastRatio = 0;
      for (const esN0Db of [0, 5, 10, 15, 20, 25]) {
        const exact = rf.dvbs2ApskExactErrorRates({ family, ringRatios: ratios, esN0Db }).symbolErrorRate;
        const bound = rf.constellationUnionBoundSymbolErrorRate({ points, esN0Db });
        expect(exact).toBeLessThanOrEqual(bound);
        lastRatio = exact / bound;
      }
      expect(lastRatio).toBeGreaterThan(0.99);
    }
  });

  it('printed labels are unique 4-bit and 5-bit words and BER lies between SER / b and SER', () => {
    for (const [family, bits, ratios] of [
      ['16APSK', 4, [2.7]],
      ['32APSK', 5, [2.7, 4.7]],
    ] as ['16APSK' | '32APSK', number, number[]][]) {
      const labels = rf.dvbs2ApskLabels(family);
      expect(new Set(labels).size).toBe(2 ** bits);
      expect(Math.max(...labels)).toBe(2 ** bits - 1);
      const r = rf.dvbs2ApskExactErrorRates({ family, ringRatios: ratios, esN0Db: 12 });
      expect(r.bitErrorRate).toBeGreaterThanOrEqual(r.symbolErrorRate / bits);
      expect(r.bitErrorRate).toBeLessThanOrEqual(r.symbolErrorRate);
      expect(r.bitsPerSymbol).toBe(bits);
    }
  });

  it('rejects malformed input', () => {
    const pts = rf.dvbs2ApskPoints({ family: '16APSK', ringRatios: [3] });
    expect(() => rf.constellationExactErrorRates({ points: pts, labels: [0, 0, ...Array(14).fill(1)], esN0Db: 5 })).toThrow();
    expect(() => rf.constellationExactErrorRates({ points: pts.slice(0, 3), labels: [0, 1, 2], esN0Db: 5 })).toThrow();
    expect(() => rf.constellationExactErrorRates({ points: pts, labels: [0, 1], esN0Db: 5 })).toThrow();
    expect(() => rf.constellationExactErrorRates({ points: pts, labels: rf.dvbs2ApskLabels('16APSK'), esN0Db: Number.NaN })).toThrow();
  });
});
