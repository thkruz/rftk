/**
 * Numerical audit regressions for the filter family (audit items 2, 3, 10 and 13). Expected values are independent:
 * elliptic designs from validation/reference/elliptic-mpmath.py (60-digit mpmath, own Jacobi functions and degree-equation
 * solution), the rest from exact closed forms stated beside each case. Tolerances: 1e-9 relative for power and delay,
 * 1e-9 rad for phase on the elliptic grid; 1e-12 to 1e-14 on closed forms.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bandpassEdges,
  besselBandstopPowerRatio,
  butterworthBandpassGroupDelayS,
  butterworthBandstopLc,
  butterworthBandstopPowerRatio,
  butterworthPrototypeElements,
  chebyshevBandpassGroupDelayS,
  chebyshevBandstopPowerRatio,
  chebyshevIILowpassPowerRatio,
  chebyshevLowpassPowerRatio,
  ellipticBandstopPowerRatio,
  ellipticLowpassGroupDelayS,
  ellipticLowpassPhaseRad,
  ellipticLowpassPowerRatio,
  finiteDepthNotchPowerRatio,
  notchPowerRatio,
  RftkDomainError,
} from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/elliptic-mpmath-reference.json', import.meta.url), 'utf8')) as {
  n: number;
  rp: number;
  rs: number;
  rows: { w: number; p: number; ph: number; tau: number }[];
}[];

const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);

describe('elliptic near unit modulus (audit 2)', () => {
  it('pass-band edge, nearby frequencies, phase and delay agree with mpmath for every design on the grid', () => {
    const bad: string[] = [];
    let worstP = 0;
    let worstTau = 0;
    for (const d of ref) {
      for (const r of d.rows) {
        const q = { order: d.n, rippleDb: d.rp, stopbandDb: d.rs, cornerHz: 1, frequencyHz: r.w };
        const ep = rel(ellipticLowpassPowerRatio(q), r.p);
        const et = rel(ellipticLowpassGroupDelayS(q) * 2 * Math.PI, r.tau);
        const eph = Math.abs(ellipticLowpassPhaseRad(q) - r.ph);
        worstP = Math.max(worstP, ep);
        worstTau = Math.max(worstTau, et);
        if (!(ep <= 1e-9 && et <= 1e-9 && eph <= 1e-9)) bad.push(`n=${d.n} Rp=${d.rp} Rs=${d.rs} w=${r.w} p=${ep} tau=${et} ph=${eph}`);
      }
    }
    expect(ref.length).toBeGreaterThan(1700);
    expect(bad.slice(0, 5)).toEqual([]);
    expect(worstP).toBeLessThanOrEqual(1e-9);
    expect(worstTau).toBeLessThanOrEqual(1e-9);
  });

  it('audit case: order 13, Rp 1 dB, Rs 3 dB gives exactly -Rp dB at the edge, low-pass and band-stop', () => {
    const target = 10 ** -0.1; // 0.7943282347242815
    const lp = ellipticLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order: 13, rippleDb: 1, stopbandDb: 3 });
    const bs = ellipticBandstopPowerRatio({ frequencyHz: 1, centreHz: 2, bandwidthHz: 3, order: 13, rippleDb: 1, stopbandDb: 3 });
    expect(rel(lp, target)).toBeLessThan(1e-9);
    expect(rel(bs, target)).toBeLessThan(1e-9);
  });

  it('rejects designs whose transition band is below the binary64 unit roundoff', () => {
    for (const [order, rp, rs] of [
      [30, 2, 3],
      [20, 1, 3],
    ] as const) {
      expect(() => ellipticLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order, rippleDb: rp, stopbandDb: rs })).toThrow(
        RftkDomainError,
      );
    }
  });
});

describe('elliptic low-pass far in the stop band (audit 3)', () => {
  const base = { cornerHz: 1, rippleDb: 1, stopbandDb: 60 };
  it('order 30 at 1 MHz is finite and matches mpmath (9.9999999996739294e-7)', () => {
    expect(rel(ellipticLowpassPowerRatio({ ...base, order: 30, frequencyHz: 1e6 }), 9.9999999996739294e-7)).toBeLessThan(1e-12);
  });
  it('even-order high-frequency limit is 10^(-Rs/10) and odd order decays as w^-2 (mpmath 3.2607146000787688e-17 at 1e6)', () => {
    expect(rel(ellipticLowpassPowerRatio({ ...base, order: 30, frequencyHz: 1e150 }), 1e-6)).toBeLessThan(1e-12);
    expect(rel(ellipticLowpassPowerRatio({ ...base, order: 29, frequencyHz: 1e6 }), 3.2607146000787688e-17)).toBeLessThan(1e-12);
    expect(rel(ellipticLowpassPowerRatio({ ...base, order: 29, frequencyHz: 1e150 }), 3.260714600112036e-305)).toBeLessThan(1e-12);
  });
});

describe('extreme scales (audit 13)', () => {
  it('Butterworth band-stop (f, f0, B) = (1, 2, 3) u, order 2, gives exactly 1/2 at u = 1e160 and 1e-170', () => {
    // Omega = B f / |f0^2 - f^2| = 3 / 3 = 1, so |H|^2 = 1 / (1 + 1) at every scale
    for (const u of [1e-170, 1, 1e160]) {
      expect(butterworthBandstopPowerRatio({ frequencyHz: u, centreHz: 2 * u, bandwidthHz: 3 * u, order: 2 })).toBeCloseTo(0.5, 14);
    }
  });
  it('Chebyshev and Bessel band-stop keep the scale-free value', () => {
    const at = (u: number) => chebyshevBandstopPowerRatio({ frequencyHz: u, centreHz: 2 * u, bandwidthHz: 3 * u, order: 2, rippleDb: 1 });
    expect(rel(at(1e160), at(1))).toBeLessThan(1e-13);
    expect(rel(at(1e-170), at(1))).toBeLessThan(1e-13);
    const bs = (u: number) =>
      besselBandstopPowerRatio({ frequencyHz: u, centreHz: 2 * u, bandwidthHz: 3 * u, order: 3, normalization: 'delay' });
    expect(rel(bs(1e160), bs(1))).toBeLessThan(1e-13);
  });
  it('bandpassEdges(centre = bandwidth = u) = u (sqrt 5 -+ 1) / 2 for u = 1e160 (lower 6.18034e159)', () => {
    for (const u of [1, 1e160, 1e-170]) {
      const e = bandpassEdges({ centreHz: u, bandwidthHz: u });
      expect(rel(e.lowerHz, (u * (Math.sqrt(5) - 1)) / 2)).toBeLessThan(1e-14);
      expect(rel(e.upperHz, (u * (Math.sqrt(5) + 1)) / 2)).toBeLessThan(1e-14);
    }
  });
  it('notch at twice the centre with B = f0 gives 9/13 (ideal) at every scale', () => {
    // d = f0^2 - f^2 = -3 f0^2, f f0 = 2 f0^2, Q = 1: (9) / (9 + 4)
    for (const u of [1e-170, 1, 1e90, 1e160]) {
      expect(rel(notchPowerRatio({ frequencyHz: 2 * u, centreHz: u, bandwidthHz: u }), 9 / 13)).toBeLessThan(1e-14);
      const fd = finiteDepthNotchPowerRatio({ frequencyHz: 2 * u, centreHz: u, bandwidthHz: u, depthDb: 20 });
      expect(rel(fd, finiteDepthNotchPowerRatio({ frequencyHz: 2, centreHz: 1, bandwidthHz: 1, depthDb: 20 }))).toBeLessThan(1e-14);
    }
  });
  it('band-pass group delay at f = 1e-160 (f0 = 10, B = 1, order 1) tends to sigma B / (2 pi f0^2)', () => {
    // f -> 0: Omega -> -f0^2 / (B f), (1 + (f0/f)^2) sigma / (sigma^2 + Omega^2) -> sigma B^2 / f0^2 ; delay = that / (2 pi B)
    expect(
      rel(butterworthBandpassGroupDelayS({ frequencyHz: 1e-160, centreHz: 10, bandwidthHz: 1, order: 1 }), 1 / (200 * Math.PI)),
    ).toBeLessThan(1e-13);
    const eps = Math.sqrt(10 ** 0.1 - 1);
    const sigma = 1 / eps; // order 1 Chebyshev pole -sigma, sigma = sinh(asinh(1/eps))
    expect(
      rel(
        chebyshevBandpassGroupDelayS({ frequencyHz: 1e-160, centreHz: 10, bandwidthHz: 1, order: 1, rippleDb: 1 }),
        sigma / (200 * Math.PI),
      ),
    ).toBeLessThan(1e-13);
  });
});

describe('feasible order limits (audit 10)', () => {
  it('ladder, band-pass delay, Chebyshev and Chebyshev II reject orders above 1e6 and unsafe integers', () => {
    for (const order of [1_000_001, 2 ** 53, 1e300]) {
      expect(() => butterworthPrototypeElements(order)).toThrow(RftkDomainError);
      expect(() => butterworthBandstopLc({ centreHz: 1, bandwidthHz: 0.1, impedanceOhm: 50, order })).toThrow(RftkDomainError);
      expect(() => butterworthBandpassGroupDelayS({ frequencyHz: 1, centreHz: 1, bandwidthHz: 0.1, order })).toThrow(RftkDomainError);
      expect(() => chebyshevLowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order, rippleDb: 1 })).toThrow(RftkDomainError);
      expect(() =>
        chebyshevIILowpassPowerRatio({ frequencyHz: 1, cornerHz: 1, order, stopbandDb: 40, stopbandEdgeHz: 2 } as never),
      ).toThrow(RftkDomainError);
    }
    expect(butterworthPrototypeElements(1_000_000)).toHaveLength(1_000_000);
  });
});
