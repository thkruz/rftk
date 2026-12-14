import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 1 modem precision fixes against validation/reference/modem-precision-p3.py (mpmath 50 digits, exact double inputs).
 * Nothing is taken from rftk. Derivation and error bounds: docs/validation/modem-notes.md section 6.
 */
interface Reference {
  qam: Array<{ m: number; rows: Array<{ esN0Db: number; ser: number }> }>;
  impulse: Array<{ rollOff: number; points: Array<{ family: 'rc' | 'rrc'; d: number; sign: number; x: number; value: number }> }>;
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/modem-precision-p3-reference.json', import.meta.url), 'utf8'),
) as Reference;
const relErr = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe('p3 modem precision: square M-QAM error rate at low error rates', () => {
  it('symbol error rate is within 1e-12 relative of mpmath from SER 1e-1 down to 1e-45, M = 4 to 256', () => {
    for (const { m, rows } of ref.qam) {
      for (const r of rows)
        expect(relErr(rf.squareQamSymbolErrorRate({ esN0Db: r.esN0Db, m }), r.ser), `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeLessThan(1e-12);
    }
  });
  it('bit error rate approximation equals mpmath SER / log2(M) within 1e-12 relative at the same points', () => {
    for (const { m, rows } of ref.qam) {
      for (const r of rows)
        expect(
          relErr(rf.squareQamBitErrorRateApprox({ esN0Db: r.esN0Db, m }), r.ser / Math.log2(m)),
          `M = ${m}, Es/N0 = ${r.esN0Db}`,
        ).toBeLessThan(1e-12);
    }
  });
});

describe('p3 modem precision: pulse-shaping impulses near the removable singularities', () => {
  it('raised-cosine impulse is within 1e-15 absolute of mpmath from 1e-14 to 1e-1 symbol periods and across the switch point of t = +-1/(2 a Rs), roll-off 0.01 to 1', () => {
    for (const row of ref.impulse)
      for (const p of row.points.filter((q) => q.family === 'rc')) {
        const got = rf.raisedCosineImpulse({ timeS: p.x, symbolRateHz: 1, rollOff: row.rollOff });
        expect(Math.abs(got - p.value), `a = ${row.rollOff}, x = ${p.x}, d = ${p.sign * p.d}`).toBeLessThan(1e-15);
        const neg = rf.raisedCosineImpulse({ timeS: -p.x, symbolRateHz: 1, rollOff: row.rollOff });
        expect(neg).toBe(got);
      }
  });
  it('root-raised-cosine impulse is within 1e-15 absolute of mpmath from 1e-14 to 1e-1 symbol periods and across the switch point of t = +-1/(4 a Rs), roll-off 0.01 to 1', () => {
    for (const row of ref.impulse)
      for (const p of row.points.filter((q) => q.family === 'rrc')) {
        const got = rf.rootRaisedCosineImpulse({ timeS: p.x, symbolRateHz: 1, rollOff: row.rollOff });
        expect(Math.abs(got - p.value), `a = ${row.rollOff}, x = ${p.x}, d = ${p.sign * p.d}`).toBeLessThan(1e-15);
        expect(rf.rootRaisedCosineImpulse({ timeS: -p.x, symbolRateHz: 1, rollOff: row.rollOff })).toBe(got);
      }
  });
});
