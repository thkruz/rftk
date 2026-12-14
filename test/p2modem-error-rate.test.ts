import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Phase 2 modem batch: error-rate rows against validation/reference/modem-error-rate-p2.py (mpmath, 60 digits;
 * SciPy 1.15.1 cross-check of the Gaussian tail). The expected values are evaluations of the forms derived in
 * docs/validation/modem-notes.md section 1, at Eb/N0 or Es/N0 values chosen so the error rate is 1e-1 to 1e-12.
 * Nothing is taken from rftk.
 */
interface Reference {
  q_check: Array<{ x: number; q: number }>;
  bpsk: Array<{ ebN0Db: number; ber: number }>;
  qpsk: Array<{ esN0Db: number; ber: number; ser: number }>;
  mpsk: Array<{ m: number; rows: Array<{ esN0Db: number; approxSer: number; exactSer: number; exactGrayBer?: number }> }>;
  qam: Array<{ m: number; rows: Array<{ esN0Db: number; ser: number; gray_ber: number }> }>;
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/modem-error-rate-p2-reference.json', import.meta.url), 'utf8'),
) as Reference;
const relErr = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe('p2 modem error rates against mpmath closed forms', () => {
  it('Q(x) equals the mpmath quadrature of the normal density within 1e-12 relative, x 0 to 8', () => {
    for (const { x, q } of ref.q_check) expect(relErr(rf.qFunction(x), q), `x = ${x}`).toBeLessThan(1e-12);
  });
  it('BPSK bit error rate equals Q(sqrt(2 Eb/N0)) within 1e-12 relative from 1e-1 down to 1e-12', () => {
    for (const { ebN0Db, ber } of ref.bpsk) expect(relErr(rf.bpskBitErrorRate({ ebN0Db }), ber), `Eb/N0 = ${ebN0Db}`).toBeLessThan(1e-12);
  });
  it('QPSK Gray bit error rate equals Q(sqrt(Es/N0)) within 1e-12 relative from 1e-1 down to 1e-12', () => {
    for (const { esN0Db, ber } of ref.qpsk) expect(relErr(rf.qpskBitErrorRate({ esN0Db }), ber), `Es/N0 = ${esN0Db}`).toBeLessThan(1e-12);
  });
  it('QPSK symbol error rate equals 1 - (1 - Q(sqrt(Es/N0)))^2 within 1e-12 relative from 1e-1 down to 1e-12', () => {
    for (const { esN0Db, ser } of ref.qpsk)
      expect(relErr(rf.qpskSymbolErrorRate({ esN0Db }), ser), `Es/N0 = ${esN0Db}`).toBeLessThan(1e-12);
  });
  it('M-PSK nearest-neighbour symbol error rate equals 2 Q(sqrt(2 Es/N0) sin(pi/M)) within 1e-12 relative, M = 4 to 64, 1e-3 down to 1e-12', () => {
    for (const { m, rows } of ref.mpsk) {
      for (const r of rows)
        expect(relErr(rf.mpskSymbolErrorRateApprox({ esN0Db: r.esN0Db, m }), r.approxSer), `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeLessThan(
          1e-12,
        );
    }
  });
  it('M-PSK nearest-neighbour symbol error rate is an upper bound of the exact Craig integral and within 1e-5 relative of it below 1e-6, M = 4 to 64', () => {
    for (const { m, rows } of ref.mpsk) {
      for (const r of rows) {
        const got = rf.mpskSymbolErrorRateApprox({ esN0Db: r.esN0Db, m });
        expect(got, `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeGreaterThanOrEqual(r.exactSer * (1 - 1e-12));
        if (r.exactSer < 1e-6) expect(relErr(got, r.exactSer), `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeLessThan(1e-5);
      }
    }
  });
  it('M-PSK Gray bit error rate approximation SER/log2(M) is within 1e-3 relative of the exact Gray bit error rate below 1e-6, M = 8 and 16', () => {
    for (const { m, rows } of ref.mpsk) {
      for (const r of rows) {
        if (r.exactGrayBer === undefined || r.exactSer >= 1e-6) continue;
        expect(relErr(rf.mpskBitErrorRateApprox({ esN0Db: r.esN0Db, m }), r.exactGrayBer), `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeLessThan(
          1e-3,
        );
      }
    }
  });
  it('square M-QAM symbol error rate equals the PAM-region enumeration within 1e-12 relative at SER 1e-3, M = 4, 16, 64, 256', () => {
    for (const { m, rows } of ref.qam) {
      const r = rows[0] as { esN0Db: number; ser: number };
      expect(relErr(rf.squareQamSymbolErrorRate({ esN0Db: r.esN0Db, m }), r.ser), `M = ${m}`).toBeLessThan(1e-12);
    }
  });
  it('square M-QAM symbol error rate stays within 1e-8 relative at SER 1e-6 and 1e-5 relative at 1e-9 (cancellation allowance, see defect)', () => {
    for (const { m, rows } of ref.qam) {
      const [, r6, r9] = rows as Array<{ esN0Db: number; ser: number }>;
      expect(
        relErr(rf.squareQamSymbolErrorRate({ esN0Db: (r6 as { esN0Db: number }).esN0Db, m }), (r6 as { ser: number }).ser),
        `M = ${m}`,
      ).toBeLessThan(1e-8);
      expect(
        relErr(rf.squareQamSymbolErrorRate({ esN0Db: (r9 as { esN0Db: number }).esN0Db, m }), (r9 as { ser: number }).ser),
        `M = ${m}`,
      ).toBeLessThan(1e-5);
    }
  });
  // Defect F7: 1 - (1 - Pc)^2 cancels. it.fails: the strict 1e-12 expectation below is the correct one and currently fails.
  it.fails('known defect F7: square M-QAM symbol error rate within 1e-12 relative at SER 1e-9, 1e-10 and 1e-12 (fails today)', () => {
    for (const { m, rows } of ref.qam) {
      for (const r of rows.slice(2))
        expect(relErr(rf.squareQamSymbolErrorRate({ esN0Db: r.esN0Db, m }), r.ser), `M = ${m}, Es/N0 = ${r.esN0Db}`).toBeLessThan(1e-12);
    }
  });
  it('square M-QAM Gray bit error rate approximation SER/log2(M) is within 1e-3 relative of the exact Gray bit error rate at SER 1e-6', () => {
    for (const { m, rows } of ref.qam) {
      const r = rows[1] as { esN0Db: number; gray_ber: number };
      expect(relErr(rf.squareQamBitErrorRateApprox({ esN0Db: r.esN0Db, m }), r.gray_ber), `M = ${m}`).toBeLessThan(1e-3);
    }
  });
});
