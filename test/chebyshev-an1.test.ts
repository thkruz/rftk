import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: Chebyshev type I (Steer, Microwave and RF Design IV, sec. 2.5, eqs. 2.5.1 to 2.5.10, Table 2.5.1).
 * Expected values come from validation/reference/chebyshev-an1.py (scipy.signal.cheby1 / lp2bp_zpk / freqs_zpk) and from
 * the values printed in Table 2.5.1. Nothing is taken from rftk.
 */
interface Ref {
  lowpass: { n: number; rp: number; w: number; p: number; c: number; s: number; tau: number }[];
  bandpass: { n: number; rp: number; f0: number; bw: number; f: number; p: number; c: number; s: number; tau: number }[];
  down: { n: number; rp: number; down: number; w: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/chebyshev-an1-reference.json', import.meta.url), 'utf8')) as Ref;

// Steer Table 2.5.1 as printed: [ripple dB, down dB, n, frequency]
const printed: [number, number, number, number][] = [];
const t1: Record<number, number[]> = {
  0.01: [1.564, 1.192, 1.097, 1.058],
  0.1: [1.202, 1.071, 1.036, 1.022],
  0.2: [1.127, 1.045, 1.023, 1.014],
  1: [1, 1, 1, 1],
};
const t3: Record<number, number[]> = {
  0.01: [1.877, 1.291, 1.145, 1.087],
  0.1: [1.389, 1.134, 1.068, 1.041],
  0.2: [1.284, 1.099, 1.05, 1.03],
  1: [1.095, 1.0338, 1.017, 1.01],
  3: [1, 1, 1, 1],
};
for (const [rp, v] of Object.entries(t1)) {
  for (let i = 0; i < 4; i++) printed.push([Number(rp), 1, [3, 5, 7, 9][i] as number, v[i] as number]);
}
for (const [rp, v] of Object.entries(t3)) {
  for (let i = 0; i < 4; i++) printed.push([Number(rp), 3, [3, 5, 7, 9][i] as number, v[i] as number]);
}

describe('Chebyshev type I (batch AN1)', () => {
  it('low-pass power ratio, phase and group delay match scipy.signal.cheby1 (analog zpk)', () => {
    for (const c of ref.lowpass) {
      const p = { frequencyHz: c.w, cornerHz: 1, order: c.n, rippleDb: c.rp };
      expect(Math.abs(rf.chebyshevLowpassPowerRatio(p) - c.p), JSON.stringify(c)).toBeLessThan(1e-12);
      const ph = rf.chebyshevLowpassPhaseRad(p);
      expect(Math.abs(Math.cos(ph) - c.c), JSON.stringify(c)).toBeLessThan(1e-11);
      expect(Math.abs(Math.sin(ph) - c.s), JSON.stringify(c)).toBeLessThan(1e-11);
      const tau = rf.chebyshevLowpassGroupDelayS(p) * 2 * Math.PI;
      expect(Math.abs(tau - c.tau) / Math.max(1, Math.abs(c.tau)), JSON.stringify(c)).toBeLessThan(1e-11);
    }
  });

  it('low-pass response is down by exactly the ripple at the corner, and the delay scales as 1 / corner', () => {
    for (const rp of [0.01, 0.5, 3]) {
      for (const n of [1, 2, 5]) {
        const r = rf.chebyshevLowpassPowerRatio({ frequencyHz: 7e6, cornerHz: 7e6, order: n, rippleDb: rp });
        expect(Math.abs(-10 * Math.log10(r) - rp)).toBeLessThan(1e-12);
      }
    }
    const a = rf.chebyshevLowpassGroupDelayS({ frequencyHz: 1, cornerHz: 2, order: 3, rippleDb: 1 });
    const b = rf.chebyshevLowpassGroupDelayS({ frequencyHz: 5, cornerHz: 10, order: 3, rippleDb: 1 });
    expect(Math.abs(a / b - 5)).toBeLessThan(1e-12);
  });

  it('band-pass power ratio, phase and group delay match scipy lp2bp_zpk of cheby1', () => {
    for (const c of ref.bandpass) {
      const p = { frequencyHz: c.f, centreHz: c.f0, bandwidthHz: c.bw, order: c.n, rippleDb: c.rp };
      expect(Math.abs(rf.chebyshevBandpassPowerRatio(p) - c.p), JSON.stringify(c)).toBeLessThan(1e-12);
      const ph = rf.chebyshevBandpassPhaseRad(p);
      expect(Math.abs(Math.cos(ph) - c.c), JSON.stringify(c)).toBeLessThan(1e-11);
      expect(Math.abs(Math.sin(ph) - c.s), JSON.stringify(c)).toBeLessThan(1e-11);
      const tau = rf.chebyshevBandpassGroupDelayS(p);
      expect(Math.abs(tau - c.tau) / Math.max(1e-3, Math.abs(c.tau)), JSON.stringify(c)).toBeLessThan(1e-10);
    }
  });

  it('group delay is the negative frequency derivative of the phase (central difference)', () => {
    const lp = { cornerHz: 1, order: 5, rippleDb: 0.5 };
    for (const w of [0.2, 0.9, 1.2]) {
      const h = 1e-6;
      const d =
        -(rf.chebyshevLowpassPhaseRad({ ...lp, frequencyHz: w + h }) - rf.chebyshevLowpassPhaseRad({ ...lp, frequencyHz: w - h })) /
        (2 * h);
      expect(Math.abs(d / (2 * Math.PI) - rf.chebyshevLowpassGroupDelayS({ ...lp, frequencyHz: w })) / Math.abs(d)).toBeLessThan(1e-7);
    }
    const bp = { centreHz: 10, bandwidthHz: 3, order: 4, rippleDb: 1 };
    for (const f of [8, 10, 12.5]) {
      const h = 1e-6;
      const d =
        -(rf.chebyshevBandpassPhaseRad({ ...bp, frequencyHz: f + h }) - rf.chebyshevBandpassPhaseRad({ ...bp, frequencyHz: f - h })) /
        (2 * h);
      expect(Math.abs(d / (2 * Math.PI) - rf.chebyshevBandpassGroupDelayS({ ...bp, frequencyHz: f })) / Math.abs(d)).toBeLessThan(1e-7);
    }
  });

  it('chebyshevDownFrequencyRatio reproduces every entry printed in Steer Table 2.5.1 (1 dB column; 3 dB column is the 3.0103 dB half-power point) within half a printed unit (two listed print exceptions)', () => {
    for (const [rp, down, n, x] of printed) {
      // The printed '3 dB down' column is the half-power point, 10 log10 2 = 3.0103 dB (3.000 dB gives 1.8759, 1.3882, ... which do not match the print).
      const got = rf.chebyshevDownFrequencyRatio({ order: n, rippleDb: rp, downDb: down === 3 ? 10 * Math.log10(2) : down });
      // Tolerance: half of the last printed digit for every entry (printed value is rounded). Exceptions: exactly two entries,
      // recorded as suspected print rounding errors (0.1 dB ripple n = 5: printed 1.134, exact 1.13472, 0.72 unit off;
      // 0.2 dB ripple n = 3: printed 1.284, exact 1.28346, 0.64 unit off). They get one printed unit (owner-approved 2026-12-16).
      const unit = x === 1.0338 ? 1e-4 : 1e-3;
      const suspectedPrintError = (rp === 0.1 && down === 3 && n === 5) || (rp === 0.2 && down === 3 && n === 3);
      const tol = (suspectedPrintError ? 1 : 0.5) * unit;
      expect(Math.abs(got - x), `ripple ${rp} down ${down} n ${n}`).toBeLessThanOrEqual(tol);
    }
  });

  it('chebyshevDownFrequencyRatio equals the scipy response root search', () => {
    for (const c of ref.down) {
      expect(
        Math.abs(rf.chebyshevDownFrequencyRatio({ order: c.n, rippleDb: c.rp, downDb: c.down }) - c.w),
        JSON.stringify(c),
      ).toBeLessThan(1e-10);
    }
  });

  it('rejects invalid arguments', () => {
    expect(() => rf.chebyshevLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: 0, rippleDb: 1 })).toThrow();
    expect(() => rf.chebyshevLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: 3, rippleDb: 0 })).toThrow();
    expect(() => rf.chebyshevBandpassPhaseRad({ frequencyHz: 0, centreHz: 1, bandwidthHz: 1, order: 3, rippleDb: 1 })).toThrow();
    expect(() => rf.chebyshevDownFrequencyRatio({ order: 3, rippleDb: 3, downDb: 1 })).toThrow();
  });
});
