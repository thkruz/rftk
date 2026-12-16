import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch PF1: Chebyshev type II, Bessel and elliptic analog low-pass prototypes. Expected values come from
 * validation/reference/analog-prototypes-pf1.py (scipy.signal cheby2 / bessel / ellip zpk with freqs_zpk, mpmath for the
 * elliptic degree equation), from closed forms restated here, and from the hand checks of the evidence guide.
 * Nothing is taken from rftk.
 */
interface Row {
  w: number;
  p: number;
  c: number;
  s: number;
  tau: number;
}
interface Ref {
  cheb2: { n: number; rs: number; zeros: number[]; rows: Row[] }[];
  bessel: { n: number; norm: 'delay' | 'phase' | 'mag'; rows: Row[] }[];
  ellip: { n: number; rp: number; rs: number; zeros: number[]; rows: Row[] }[];
  ellip_edge: { n: number; rp: number; rs: number; edge: number }[];
  bessel_hand: { delay_n2_w1: number; mag_n2_w1: number };
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/analog-prototypes-pf1-reference.json', import.meta.url), 'utf8'),
) as Ref;

const TAU_SCALE = 2 * Math.PI; // corner 1 Hz -> delay in seconds = delay in 1/(rad/s) / 2 pi
const near = (got: number, want: number, abs: number, relTol = 0): void => {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(abs + relTol * Math.abs(want));
};
function checkRows(
  rows: Row[],
  f: (w: number) => { p: number; ph: number; tau: number },
  tolP: number,
  tolPh: number,
  tolTau: number,
): void {
  for (const r of rows) {
    const g = f(r.w);
    expect(Math.abs(g.p / r.p - 1) <= tolP || Math.abs(g.p - r.p) <= 1e-14).toBe(true);
    near(Math.cos(g.ph), r.c, tolPh);
    near(Math.sin(g.ph), r.s, tolPh);
    near(g.tau, r.tau / TAU_SCALE, tolTau, 1e-10);
  }
}

describe('Chebyshev type II (batch PF1)', () => {
  it('power ratio, phase and group delay match scipy.signal.cheby2 (analog zpk)', () => {
    for (const c of ref.cheb2) {
      checkRows(
        c.rows,
        (w) => {
          const q = { frequencyHz: w, stopbandEdgeHz: 1, order: c.n, stopbandDb: c.rs };
          return { p: rf.chebyshevIILowpassPowerRatio(q), ph: rf.chebyshevIILowpassPhaseRad(q), tau: rf.chebyshevIILowpassGroupDelayS(q) };
        },
        1e-10,
        1e-10,
        1e-11,
      );
    }
  });

  it('stop-band edge has exactly Rs of attenuation and the transmission zeros match SciPy', () => {
    for (const c of ref.cheb2) {
      const edge = rf.chebyshevIILowpassPowerRatio({ frequencyHz: 7, stopbandEdgeHz: 7, order: c.n, stopbandDb: c.rs });
      expect(Math.abs(edge * 10 ** (c.rs / 10) - 1)).toBeLessThan(1e-12);
      const z = rf.chebyshevIIZeroFrequencyRatios(c.n);
      expect(z.length).toBe(c.zeros.length);
      for (const [i, v] of z.entries()) expect(Math.abs(v / (c.zeros[i] as number) - 1)).toBeLessThan(1e-12);
      for (const v of z) {
        expect(rf.chebyshevIILowpassPowerRatio({ frequencyHz: v, stopbandEdgeHz: 1, order: c.n, stopbandDb: c.rs })).toBeLessThan(1e-20);
      }
    }
  });

  it('stop-band lobes peak at eps^2 / (1 + eps^2) and the pass-band is monotonic', () => {
    const n = 5;
    const rs = 40;
    const eps2 = 1 / (10 ** (rs / 10) - 1);
    // lobe maxima of the closed form lie midway between zeros where |T_n(1/w)| = 1, i.e. 1/w = cos(k pi / n)
    for (let k = 1; k <= Math.floor(n / 2); k++) {
      const w = 1 / Math.cos((k * Math.PI) / n);
      const pr = rf.chebyshevIILowpassPowerRatio({ frequencyHz: w, stopbandEdgeHz: 1, order: n, stopbandDb: rs });
      expect(Math.abs(pr / (eps2 / (1 + eps2)) - 1)).toBeLessThan(1e-12);
    }
    let last = 1;
    for (let w = 0.01; w < 0.99; w += 0.01) {
      const pr = rf.chebyshevIILowpassPowerRatio({ frequencyHz: w, stopbandEdgeHz: 1, order: n, stopbandDb: rs });
      expect(pr).toBeLessThanOrEqual(last);
      last = pr;
    }
  });

  it('group delay is the negative frequency derivative of the phase (central difference)', () => {
    const q = { stopbandEdgeHz: 1, order: 5, stopbandDb: 40 };
    for (const w of [0.2, 0.5, 0.9, 1.4, 3]) {
      const h = 1e-5;
      const d =
        -(rf.chebyshevIILowpassPhaseRad({ ...q, frequencyHz: w + h }) - rf.chebyshevIILowpassPhaseRad({ ...q, frequencyHz: w - h })) /
        (2 * h);
      expect(Math.abs((rf.chebyshevIILowpassGroupDelayS({ ...q, frequencyHz: w }) * TAU_SCALE) / d - 1)).toBeLessThan(1e-6);
    }
  });

  it('rejects an invalid order, attenuation or edge', () => {
    const ok = { frequencyHz: 1, stopbandEdgeHz: 1, order: 3, stopbandDb: 40 };
    expect(() => rf.chebyshevIILowpassPowerRatio({ ...ok, order: 0 })).toThrow();
    expect(() => rf.chebyshevIILowpassPowerRatio({ ...ok, order: 2.5 })).toThrow();
    expect(() => rf.chebyshevIILowpassPowerRatio({ ...ok, stopbandDb: 0 })).toThrow();
    expect(() => rf.chebyshevIILowpassPhaseRad({ ...ok, stopbandEdgeHz: 0 })).toThrow();
    expect(() => rf.chebyshevIILowpassGroupDelayS({ ...ok, frequencyHz: Number.NaN })).toThrow();
  });
});

describe('Bessel (batch PF1)', () => {
  const normName = { delay: 'delay', phase: 'phase', mag: 'magnitude' } as const;
  it('power ratio, phase and group delay match scipy.signal.bessel (analog zpk) in all three normalisations', () => {
    for (const c of ref.bessel) {
      checkRows(
        c.rows,
        (w) => {
          const q = { frequencyHz: w, cornerHz: 1, order: c.n, normalization: normName[c.norm] };
          return { p: rf.besselLowpassPowerRatio(q), ph: rf.besselLowpassPhaseRad(q), tau: rf.besselLowpassGroupDelayS(q) };
        },
        1e-10,
        1e-9,
        1e-10,
      );
    }
  });

  it('second-order hand checks: 3 / sqrt 13 (unit delay), 1 / sqrt 2 (magnitude), unit delay at DC', () => {
    const d = rf.besselLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: 2, normalization: 'delay' });
    expect(Math.abs(Math.sqrt(d) / ref.bessel_hand.delay_n2_w1 - 1)).toBeLessThan(1e-13);
    const m = rf.besselLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: 2, normalization: 'magnitude' });
    expect(Math.abs(Math.sqrt(m) / ref.bessel_hand.mag_n2_w1 - 1)).toBeLessThan(1e-12);
    for (const n of [1, 2, 3, 5, 8]) {
      const tau0 = rf.besselLowpassGroupDelayS({ frequencyHz: 0, cornerHz: 1, order: n, normalization: 'delay' });
      expect(Math.abs(tau0 * TAU_SCALE - 1)).toBeLessThan(1e-11);
    }
  });

  it('delay is maximally flat: 1 - tau(w) scales as w^(2n) at small w', () => {
    for (const n of [2, 3, 4, 5]) {
      const dev = (w: number): number =>
        1 - rf.besselLowpassGroupDelayS({ frequencyHz: w, cornerHz: 1, order: n, normalization: 'delay' }) * TAU_SCALE;
      // phase = -w + O(w^(2n + 1)), so the delay deviation scales as w^(2n)
      const ratio = dev(0.2) / dev(0.1);
      expect(Math.abs(ratio / 2 ** (2 * n) - 1)).toBeLessThan(0.15);
    }
  });

  it('group delay is the negative frequency derivative of the phase (central difference)', () => {
    for (const normalization of ['delay', 'phase', 'magnitude'] as const) {
      const q = { cornerHz: 1, order: 6, normalization };
      for (const w of [0.3, 1, 2.5]) {
        const h = 1e-5;
        const d =
          -(rf.besselLowpassPhaseRad({ ...q, frequencyHz: w + h }) - rf.besselLowpassPhaseRad({ ...q, frequencyHz: w - h })) / (2 * h);
        expect(Math.abs((rf.besselLowpassGroupDelayS({ ...q, frequencyHz: w }) * TAU_SCALE) / d - 1)).toBeLessThan(1e-6);
      }
    }
  });

  it('rejects an invalid order, normalisation or corner', () => {
    const ok = { frequencyHz: 1, cornerHz: 1, order: 3, normalization: 'delay' as const };
    expect(() => rf.besselLowpassPowerRatio({ ...ok, order: 0 })).toThrow();
    expect(() => rf.besselLowpassPowerRatio({ ...ok, order: 21 })).toThrow();
    expect(() => rf.besselLowpassPowerRatio({ ...ok, normalization: 'x' as 'delay' })).toThrow();
    expect(() => rf.besselLowpassPhaseRad({ ...ok, cornerHz: -1 })).toThrow();
  });
});

describe('elliptic (batch PF1)', () => {
  it('power ratio, phase and group delay match scipy.signal.ellip (analog zpk)', () => {
    for (const c of ref.ellip) {
      checkRows(
        c.rows,
        (w) => {
          const q = { frequencyHz: w, cornerHz: 1, order: c.n, rippleDb: c.rp, stopbandDb: c.rs };
          return { p: rf.ellipticLowpassPowerRatio(q), ph: rf.ellipticLowpassPhaseRad(q), tau: rf.ellipticLowpassGroupDelayS(q) };
        },
        1e-9,
        1e-9,
        1e-9,
      );
    }
  });

  it('stop-band edge matches the mpmath degree-equation solution and the zeros match SciPy', () => {
    for (const e of ref.ellip_edge) {
      const g = rf.ellipticLowpassStopbandGeometry({ order: e.n, rippleDb: e.rp, stopbandDb: e.rs });
      expect(Math.abs(g.stopbandEdgeRatio / e.edge - 1)).toBeLessThan(1e-11);
    }
    for (const c of ref.ellip) {
      const g = rf.ellipticLowpassStopbandGeometry({ order: c.n, rippleDb: c.rp, stopbandDb: c.rs });
      expect(g.zeroRatios.length).toBe(c.zeros.length);
      for (const [i, v] of g.zeroRatios.entries()) expect(Math.abs(v / (c.zeros[i] as number) - 1)).toBeLessThan(1e-10);
    }
  });

  it('meets its specification: ripple band, exact -Rp at the corner, -Rs from the stop-band edge, equiripple, DC gain', () => {
    for (const c of ref.ellip) {
      if (c.n < 2) continue;
      const q = { cornerHz: 1, order: c.n, rippleDb: c.rp, stopbandDb: c.rs };
      const db = (w: number): number => 10 * Math.log10(rf.ellipticLowpassPowerRatio({ ...q, frequencyHz: w }));
      expect(Math.abs(db(0) - (c.n % 2 ? 0 : -c.rp))).toBeLessThan(1e-9);
      expect(Math.abs(db(1) + c.rp)).toBeLessThan(1e-9);
      for (let w = 0; w <= 1; w += 0.01) {
        expect(db(w)).toBeLessThanOrEqual(1e-9);
        expect(db(w)).toBeGreaterThanOrEqual(-c.rp - 1e-9);
      }
      const { stopbandEdgeRatio: edge, zeroRatios } = rf.ellipticLowpassStopbandGeometry(q);
      expect(Math.abs(db(edge) + c.rs)).toBeLessThan(1e-8);
      // every stop-band lobe peak between the zeros (and beyond the last one) stays at or below -Rs and the highest reaches it
      let peak = Number.NEGATIVE_INFINITY;
      const grid = [edge, ...zeroRatios, (zeroRatios[zeroRatios.length - 1] as number) * 3];
      for (let a = 0; a + 1 < grid.length; a++) {
        for (let i = 0; i <= 400; i++) {
          const w = (grid[a] as number) + (i / 400) * ((grid[a + 1] as number) - (grid[a] as number));
          peak = Math.max(peak, db(w));
        }
      }
      expect(peak).toBeLessThanOrEqual(-c.rs + 1e-7);
      expect(peak).toBeGreaterThan(-c.rs - 1e-3);
    }
  });

  it('group delay is the negative frequency derivative of the phase (central difference)', () => {
    const q = { cornerHz: 1, order: 5, rippleDb: 0.5, stopbandDb: 50 };
    for (const w of [0.3, 0.9, 1.1, 5]) {
      const h = 1e-5;
      const d =
        -(rf.ellipticLowpassPhaseRad({ ...q, frequencyHz: w + h }) - rf.ellipticLowpassPhaseRad({ ...q, frequencyHz: w - h })) / (2 * h);
      expect(Math.abs((rf.ellipticLowpassGroupDelayS({ ...q, frequencyHz: w }) * TAU_SCALE) / d - 1)).toBeLessThan(1e-6);
    }
  });

  it('rejects an invalid order, ripple, attenuation or corner', () => {
    const ok = { frequencyHz: 1, cornerHz: 1, order: 4, rippleDb: 1, stopbandDb: 40 };
    expect(() => rf.ellipticLowpassPowerRatio({ ...ok, order: 0 })).toThrow();
    expect(() => rf.ellipticLowpassPowerRatio({ ...ok, order: 31 })).toThrow();
    expect(() => rf.ellipticLowpassPowerRatio({ ...ok, rippleDb: 0 })).toThrow();
    expect(() => rf.ellipticLowpassPowerRatio({ ...ok, stopbandDb: 1 })).toThrow();
    expect(() => rf.ellipticLowpassPhaseRad({ ...ok, cornerHz: 0 })).toThrow();
  });
});
