import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cascadedCylinderCorrectionFactor, cascadedCylinderDiffractionLoss } from '../src/propagation/diffraction-shapes.js';

// Expected values: validation/reference/p526-cylinder-log.py (60-digit mpmath, ITU-R P.526-16 equations 46 to 48).
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p526-cylinder-log-reference.json', import.meta.url), 'utf8')) as {
  exact80: string;
  cases: { cyl: [number, number][]; cn: string; lossDb: string }[];
};
const chain = (n: number, d: number) => Array.from({ length: n }, () => ({ s1: d, s2: d }));
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('P.526-16 cascaded cylinders: log-form evaluation (no overflow)', () => {
  it('80 identical cylinders give 9/2^40 for spans of 10 km and of 10000 m (relative 1e-12)', () => {
    const exact = 9 / 2 ** 40;
    expect(Number(ref.exact80)).toBeCloseTo(exact, 25);
    expect(rel(cascadedCylinderCorrectionFactor(chain(80, 10)), exact)).toBeLessThan(1e-12);
    expect(rel(cascadedCylinderCorrectionFactor(chain(80, 10000)), exact)).toBeLessThan(1e-12);
  });
  it('matches the 60-digit reference for long chains in several units', () => {
    for (const r of ref.cases) {
      const c = cascadedCylinderCorrectionFactor(r.cyl.map(([s1, s2]) => ({ s1, s2 })));
      expect(rel(c, Number(r.cn))).toBeLessThan(1e-12);
    }
  });
  it('is invariant to the length unit and symmetric under reversal', () => {
    const cyl = [
      { s1: 1.5, s2: 2.5 },
      { s1: 2.5, s2: 4 },
      { s1: 4, s2: 0.7 },
    ];
    const base = cascadedCylinderCorrectionFactor(cyl);
    const scaled = cascadedCylinderCorrectionFactor(cyl.map((c) => ({ s1: c.s1 * 1000, s2: c.s2 * 1000 })));
    const reversed = cascadedCylinderCorrectionFactor([...cyl].reverse().map((c) => ({ s1: c.s2, s2: c.s1 })));
    expect(rel(scaled, base)).toBeLessThan(1e-13);
    expect(rel(reversed, base)).toBeLessThan(1e-13);
  });
  it('one cylinder gives 1 and spans 2, 3, 5 give sqrt(0.75)', () => {
    expect(cascadedCylinderCorrectionFactor([{ s1: 123, s2: 456 }])).toBeCloseTo(1, 14);
    const c = cascadedCylinderCorrectionFactor([
      { s1: 2, s2: 3 },
      { s1: 3, s2: 5 },
    ]);
    expect(rel(c, Math.sqrt(0.75))).toBeLessThan(1e-14);
  });
  it('diffraction loss correction is finite and matches -20 log10 C_N for the 80-cylinder chain', () => {
    const lossDb = (d: number) =>
      cascadedCylinderDiffractionLoss({
        cylinders: chain(80, d),
        cylinderLossesDb: Array(80).fill(0),
        subPathWxDb: 0,
        subPathYzDb: Array(80).fill(0),
      });
    const expected = Number(ref.cases[0]?.lossDb);
    expect(Math.abs(lossDb(10) - expected)).toBeLessThan(1e-10);
    expect(Math.abs(lossDb(10000) - expected)).toBeLessThan(1e-10);
  });
});
