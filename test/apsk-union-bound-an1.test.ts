import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: union bound on the symbol error rate of DVB-S2 APSK constellations (Gallager 6.450 sec. 8.4.1,
 * ETSI EN 302 307-1 V1.4.1 sec. 5.4.3 and 5.4.4). Expected values come from validation/reference/apsk-union-bound-an1.py:
 * the double sum with scipy.stats.norm.sf, the exact ML SER by numerical polar integration of each Voronoi cell, and the
 * closed-form exact SER of QPSK and 16-QAM. Nothing is taken from rftk.
 */
interface Case {
  name: string;
  family: '16APSK' | '32APSK' | null;
  ratios: number[] | null;
  points: [number, number][];
  esn0Db: number;
  union: number;
  exact: number;
  closed: number | null;
}
const cases = JSON.parse(
  readFileSync(new URL('../validation/reference/apsk-union-bound-an1-reference.json', import.meta.url), 'utf8'),
) as Case[];
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe('APSK union bound (batch AN1)', () => {
  it('constellationUnionBoundSymbolErrorRate equals the double sum of Q(d / (2 sigma)) for QPSK, 16-QAM, 16APSK and 32APSK', () => {
    for (const c of cases) {
      const got = rf.constellationUnionBoundSymbolErrorRate({ points: c.points.map(([i, q]) => ({ i, q })), esN0Db: c.esn0Db });
      expect(rel(got, c.union), `${c.name} ${c.esn0Db}`).toBeLessThan(1e-11);
    }
  });

  it('dvbs2ApskPoints reproduces the points of EN 302 307-1 5.4.3 and 5.4.4 (unit mean energy)', () => {
    for (const c of cases.filter((x) => x.family !== null && x.esn0Db === 4)) {
      const pts = rf.dvbs2ApskPoints({ family: c.family as '16APSK' | '32APSK', ringRatios: c.ratios as number[] });
      expect(pts.length, c.name).toBe(c.points.length);
      pts.forEach((p, n) => {
        expect(Math.abs(p.i - (c.points[n] as [number, number])[0]), c.name).toBeLessThan(1e-14);
        expect(Math.abs(p.q - (c.points[n] as [number, number])[1]), c.name).toBeLessThan(1e-14);
      });
    }
  });

  it('the bound is at or above the exact SER (polar-integral reference) everywhere, and within 1e-3 of it at 24 dB', () => {
    for (const c of cases) {
      const got = rf.constellationUnionBoundSymbolErrorRate({ points: c.points.map(([i, q]) => ({ i, q })), esN0Db: c.esn0Db });
      expect(got, `${c.name} ${c.esn0Db}`).toBeGreaterThanOrEqual(c.exact * (1 - 1e-9));
      if (c.esn0Db === 24 && c.exact > 1e-30) expect(rel(got, c.exact), `${c.name} tight`).toBeLessThan(1e-3);
    }
  });

  it('for QPSK and 16-QAM the bound is above the closed-form exact SER and equals the closed-form edge sum', () => {
    for (const c of cases.filter((x) => x.closed !== null)) {
      const got = rf.constellationUnionBoundSymbolErrorRate({ points: c.points.map(([i, q]) => ({ i, q })), esN0Db: c.esn0Db });
      expect(got, c.name).toBeGreaterThanOrEqual((c.closed as number) * (1 - 1e-9));
    }
    // QPSK edge sum: each point has two neighbours at d = sqrt 2 (Es = 1) and one at d = 2: 2 Q(sqrt snr) + Q(sqrt 2 snr).
    for (const db of [6, 12]) {
      const snr = 10 ** (db / 10);
      const qpsk = [
        { i: 1, q: 1 },
        { i: -1, q: 1 },
        { i: -1, q: -1 },
        { i: 1, q: -1 },
      ];
      const want = 2 * rf.qFunction(Math.sqrt(snr)) + rf.qFunction(Math.sqrt(2 * snr));
      expect(rel(rf.constellationUnionBoundSymbolErrorRate({ points: qpsk, esN0Db: db }), want)).toBeLessThan(1e-13);
    }
  });

  it('rejects wrong ring-ratio counts, coincident points and fewer than two points', () => {
    expect(() => rf.dvbs2ApskPoints({ family: '16APSK', ringRatios: [2.6, 4] })).toThrow();
    expect(() => rf.dvbs2ApskPoints({ family: '32APSK', ringRatios: [2.6] })).toThrow();
    expect(() => rf.dvbs2ApskPoints({ family: '16APSK', ringRatios: [-1] })).toThrow();
    expect(() =>
      rf.constellationUnionBoundSymbolErrorRate({
        points: [
          { i: 1, q: 0 },
          { i: 1, q: 0 },
        ],
        esN0Db: 5,
      }),
    ).toThrow();
    expect(() => rf.constellationUnionBoundSymbolErrorRate({ points: [{ i: 1, q: 0 }], esN0Db: 5 })).toThrow();
  });
});
