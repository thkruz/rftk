import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Cross-checks of src/modem/error-rate.ts and src/modem/pulse-shaping.ts against validation/reference/modem.py
 * (mpmath 40 digits for erfc, Q, the exact error rates and the inverse Fourier transforms; SciPy 1.15.1 for the
 * agreement check on erfc and Q, for scipy.fft.irfft taps and scipy.signal.correlate; numpy for the ETSI printed
 * transfer function). SciPy and mpmath are independent implementations here, not authorities: the authoritative
 * sources are in docs/validation/matrix.json. The expected values never come from rftk.
 */
interface Reference {
  erfc: Array<{ x: number; erfc: number }>;
  q: Array<{ z: number; q: number }>;
  berps: {
    esn0_db: number[];
    psk: Record<string, { exact: number[]; approx: number[] }>;
    qam: Record<string, number[]>;
    bpsk_ebn0_db: number[];
    bpsk: number[];
    qpsk_ber: number[];
  };
  rrc_spectrum: Array<{ rollOff: number; offsets: number[]; h: number[] }>;
  rc_impulse: Array<{ rollOff: number; t: number[]; p: number[] }>;
  rrc_impulse: Array<{ rollOff: number; t: number[]; h: number[] }>;
  rrc_taps: Array<{ rollOff: number; sps: number; span: number; taps: number[]; autocorr_symbol_lags: number[]; autocorr: number[] }>;
  rc_integral: Array<{ rollOff: number; pairs: Array<[number, number]>; value: number[] }>;
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/modem-reference.json', import.meta.url), 'utf8')) as Reference;

const relErr = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe('erfc and Q against mpmath (scipy.special agreement recorded in the fixture)', () => {
  it('erfc matches mpmath 40-digit values within 1e-12 relative, x from -3 to 26 across the series/continued-fraction join at 2', () => {
    for (const { x, erfc } of ref.erfc) expect(relErr(rf.erfc(x), erfc), `x = ${x}`).toBeLessThan(1e-12);
  });
  it('Q matches mpmath normal tail within 1e-12 relative, z from 0 to 10', () => {
    for (const { z, q } of ref.q) expect(relErr(rf.qFunction(z), q), `z = ${z}`).toBeLessThan(1e-12);
  });
});

describe('uncoded error rates against independent exact forms', () => {
  const g = ref.berps.esn0_db;
  it('BPSK and QPSK bit error rates match the mpmath Gaussian tail within 1e-12 relative', () => {
    ref.berps.bpsk_ebn0_db.forEach((e, i) => {
      expect(relErr(rf.bpskBitErrorRate({ ebN0Db: e }), ref.berps.bpsk[i] as number)).toBeLessThan(1e-12);
    });
    g.forEach((e, i) => {
      expect(relErr(rf.qpskBitErrorRate({ esN0Db: e }), ref.berps.qpsk_ber[i] as number)).toBeLessThan(1e-12);
    });
  });
  it('QPSK symbol error rate equals the exact M-PSK integral of Craig for M = 4 within 1e-12 relative', () => {
    g.forEach((e, i) => {
      expect(relErr(rf.qpskSymbolErrorRate({ esN0Db: e }), (ref.berps.psk['4'] as { exact: number[] }).exact[i] as number)).toBeLessThan(
        1e-12,
      );
    });
  });
  it('M-PSK nearest-neighbour approximation equals its own formula evaluated in mpmath within 1e-12 relative', () => {
    for (const m of [4, 8, 16, 32]) {
      const row = ref.berps.psk[String(m)] as { exact: number[]; approx: number[] };
      g.forEach((e, i) => {
        expect(relErr(rf.mpskSymbolErrorRateApprox({ esN0Db: e, m }), row.approx[i] as number), `M = ${m}, Es/N0 = ${e}`).toBeLessThan(
          1e-12,
        );
      });
    }
  });
  it('M-PSK approximation is an upper bound of the exact Craig integral and within 2 percent of it once the exact SER is below 1e-2', () => {
    for (const m of [4, 8, 16, 32]) {
      const row = ref.berps.psk[String(m)] as { exact: number[]; approx: number[] };
      g.forEach((e, i) => {
        const exact = row.exact[i] as number;
        const approx = rf.mpskSymbolErrorRateApprox({ esN0Db: e, m });
        if (exact < 1e-2) {
          expect(approx, `M = ${m}, Es/N0 = ${e}`).toBeGreaterThanOrEqual(exact * (1 - 1e-12));
          expect(relErr(approx, exact), `M = ${m}, Es/N0 = ${e}`).toBeLessThan(0.02);
        }
      });
    }
  });
  it('square M-QAM symbol error rate matches the enumeration of the PAM decision regions in mpmath within 1e-12 relative, M = 4, 16, 64, 256', () => {
    for (const m of [4, 16, 64, 256]) {
      const exact = ref.berps.qam[String(m)] as number[];
      g.forEach((e, i) => {
        // 1 - (1 - pc)^2 cancels: its relative error is about 2e-16 / SER, so the allowance grows as the SER falls (finding, see matrix row)
        const want = exact[i] as number;
        expect(relErr(rf.squareQamSymbolErrorRate({ esN0Db: e, m }), want), `M = ${m}, Es/N0 = ${e}`).toBeLessThan(1e-12 + 1e-15 / want);
      });
    }
  });
});

describe('raised-cosine pulse shaping against independent transforms', () => {
  it('root-raised-cosine amplitude equals the ETSI EN 302 307-1 sec. 5.6 printed sine form within 1e-12 and its square is the raised cosine', () => {
    const rs = 2.5e6;
    for (const row of ref.rrc_spectrum) {
      row.offsets.forEach((f, i) => {
        const h = row.h[i] as number;
        for (const sign of [1, -1]) {
          const p = { offsetHz: sign * f * rs, symbolRateHz: rs, rollOff: row.rollOff };
          expect(Math.abs(rf.rootRaisedCosineSpectrum(p) - h), `a = ${row.rollOff}, f/Rs = ${f}`).toBeLessThan(1e-12);
          expect(Math.abs(rf.raisedCosineSpectrum(p) - h * h), `a = ${row.rollOff}, f/Rs = ${f}`).toBeLessThan(1e-12);
        }
      });
    }
  });
  it('raised-cosine impulse equals the numerical inverse Fourier transform of RC(f) (mpmath quadrature) within 1e-10, roll-off 0 to 1, t up to 17.5 symbols', () => {
    const rs = 3e6;
    for (const row of ref.rc_impulse) {
      row.t.forEach((t, i) => {
        const got = rf.raisedCosineImpulse({ timeS: t / rs, symbolRateHz: rs, rollOff: row.rollOff });
        expect(Math.abs(got - (row.p[i] as number)), `a = ${row.rollOff}, t = ${t}`).toBeLessThan(1e-10);
      });
    }
  });
  it('root-raised-cosine impulse equals sqrt(Rs) times the inverse Fourier transform of sqrt(RC) (mpmath quadrature) within 1e-9, roll-off 0 to 1', () => {
    const rs = 3e6;
    for (const row of ref.rrc_impulse) {
      row.t.forEach((t, i) => {
        const got = rf.rootRaisedCosineImpulse({ timeS: t / rs, symbolRateHz: rs, rollOff: row.rollOff }) / Math.sqrt(rs);
        expect(Math.abs(got - (row.h[i] as number)), `a = ${row.rollOff}, t = ${t}`).toBeLessThan(1e-9);
      });
    }
  });
  it('root-raised-cosine samples equal the scipy.fft.irfft frequency-sampled taps within 1e-7, and their autocorrelation matches scipy.signal.correlate at symbol lags', () => {
    const rs = 1e6;
    for (const row of ref.rrc_taps) {
      const n = row.taps.length;
      const half = (n - 1) / 2;
      const mine = row.taps.map(
        (_, k) =>
          rf.rootRaisedCosineImpulse({ timeS: (k - half) / (row.sps * rs), symbolRateHz: rs, rollOff: row.rollOff }) / Math.sqrt(rs),
      );
      let worst = 0;
      mine.forEach((v, k) => {
        worst = Math.max(worst, Math.abs(v - (row.taps[k] as number)));
      });
      expect(worst, `a = ${row.rollOff}`).toBeLessThan(1e-7);
      row.autocorr_symbol_lags.forEach((lag, i) => {
        let s = 0;
        const shift = lag * row.sps;
        for (let k = 0; k < n; k++) {
          const j = k + shift;
          if (j >= 0 && j < n) s += (mine[k] as number) * (mine[j] as number);
        }
        // dt = 1 / (sps Rs) with Rs = 1 in the fixture units; the fixture divides by sps
        expect(Math.abs(s / row.sps - (row.autocorr[i] as number)), `a = ${row.rollOff}, lag = ${lag}`).toBeLessThan(1e-6);
      });
    }
  });
  it('partial raised-cosine power integral equals mpmath quadrature of RC(f) within 1e-12 relative of Rs, roll-off 0 to 1', () => {
    const rs = 4e6;
    for (const row of ref.rc_integral) {
      row.pairs.forEach(([lo, hi], i) => {
        const got = rf.raisedCosinePowerIntegralHz({ lowOffsetHz: lo * rs, highOffsetHz: hi * rs, symbolRateHz: rs, rollOff: row.rollOff });
        expect(Math.abs(got / rs - (row.value[i] as number)), `a = ${row.rollOff}, [${lo}, ${hi}]`).toBeLessThan(1e-12);
      });
    }
  });
  it('matched-filter noise bandwidth is Rs: the quadrature of RC over all f is 1 Rs for every roll-off', () => {
    for (const row of ref.rc_integral) {
      const k = row.pairs.findIndex(([lo, hi]) => lo === -2 && hi === 2);
      expect(Math.abs((row.value[k] as number) - 1)).toBeLessThan(1e-12);
      expect(rf.matchedFilterNoiseBandwidthHz({ symbolRateHz: 1e6, rollOff: row.rollOff })).toBe(1e6);
    }
  });
});
