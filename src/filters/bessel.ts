/**
 * Bessel (Thomson, maximally flat group delay) analog low-pass prototype: power ratio, phase and group delay for three
 * explicit frequency normalisations.
 *
 * The transfer function is H(s) = theta_n(0) / theta_n(s), with theta_n the reverse Bessel polynomial
 *   theta_n(s) = sum_{k=0..n} a_k s^k,  a_k = (2n - k)! / (2^(n - k) k! (n - k)!)   (theta_2 = s^2 + 3 s + 3, theta_3 = s^3 + 6 s^2 + 15 s + 15)
 * whose roots are the poles. Analog Devices, Basic Linear Design, chapter 8 (Bessel, p. 8.23; Figure 8.32 tabulates the
 * poles) describes the family; the polynomial and the normalisations follow Thomson (1949) as used by SciPy 1.15.3
 * besselap. Normalisations (the unit frequency is `cornerHz`):
 *   'delay'     the group delay at DC is 1 / (2 pi cornerHz): H = theta_n(0) / theta_n(s) as written above;
 *   'phase'     the poles are divided by a_0^(1/n), so the asymptotic magnitude slope matches a Butterworth filter of the same
 *               order and the phase reaches half its final value n pi / 4 near the corner;
 *   'magnitude' the poles are scaled so the response is 3 dB down (|H|^2 = 1/2) at the corner (Bond's frequency normalisation),
 *               found by bisection on the monotonic magnitude.
 * Check value: n = 2, 'delay': H(s) = 3 / (s^2 + 3 s + 3), |H(j)| = 3 / sqrt 13; 'magnitude' gives 1 / sqrt 2 at 1 rad/s.
 * Orders 1 to 20 (the polynomial roots are found by Aberth iteration, then polished by Newton steps with the residual in
 * double-double arithmetic: the roots are ill-conditioned, a double-precision iteration leaves relative root errors up to 1.6e-7).
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { type Pole, type Prototype, prototypeDelay, prototypePhase, prototypePower } from './prototype-response';

export type BesselNormalization = 'delay' | 'phase' | 'magnitude';

export interface BesselLowpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Unit frequency of the chosen normalisation, Hz (> 0). */
  cornerHz: number;
  /** Number of poles (integer 1 to 20). */
  order: number;
  /** Frequency normalisation; there is no default, the choice changes the response. */
  normalization: BesselNormalization;
}

const MAX_ORDER = 20;

function coefficients(n: number): number[] {
  const a = new Array<number>(n + 1).fill(1);
  for (let k = n - 1; k >= 0; k--) a[k] = ((a[k + 1] as number) * (2 * n - k) * (k + 1)) / (2 * (n - k));
  return a;
}

type C = { re: number; im: number };
const mul = (x: C, y: C): C => ({ re: x.re * y.re - x.im * y.im, im: x.re * y.im + x.im * y.re });
const div = (x: C, y: C): C => {
  const d = y.re * y.re + y.im * y.im;
  return { re: (x.re * y.re + x.im * y.im) / d, im: (x.im * y.re - x.re * y.im) / d };
};

function polyAndDerivative(a: number[], z: C): { f: C; df: C } {
  let f: C = { re: a[a.length - 1] as number, im: 0 };
  let df: C = { re: 0, im: 0 };
  for (let k = a.length - 2; k >= 0; k--) {
    df = { re: mul(df, z).re + f.re, im: mul(df, z).im + f.im };
    f = { re: mul(f, z).re + (a[k] as number), im: mul(f, z).im };
  }
  return { f, df };
}

/** Exact integer coefficients a_k of theta_n as BigInt (the products are integers: (2n-k)! / (2^(n-k) k! (n-k)!)). */
function exactCoefficients(n: number): bigint[] {
  const a = new Array<bigint>(n + 1).fill(1n);
  for (let k = n - 1; k >= 0; k--) a[k] = ((a[k + 1] as bigint) * BigInt(2 * n - k) * BigInt(k + 1)) / BigInt(2 * (n - k));
  return a;
}

// Double-double (about 106 bit) arithmetic, used only to refine the roots: the Bessel roots are ill-conditioned, so a
// double-precision Aberth iteration stops at a relative root error up to 1.6e-7 (order 20) although its residual is at
// rounding level. Newton steps with the residual evaluated in double-double reach the correctly rounded root.
type DD = [number, number];
const SPLIT = 134217729; // 2^27 + 1
function twoSum(a: number, b: number): DD {
  const s = a + b;
  const bb = s - a;
  return [s, a - (s - bb) + (b - bb)];
}
function twoProd(a: number, b: number): DD {
  const p = a * b;
  const ca = SPLIT * a;
  const ah = ca - (ca - a);
  const al = a - ah;
  const cb = SPLIT * b;
  const bh = cb - (cb - b);
  const bl = b - bh;
  return [p, al * bl - (p - ah * bh - al * bh - ah * bl)];
}
const ddAdd = (x: DD, y: DD): DD => {
  const [s, e] = twoSum(x[0], y[0]);
  const [t, f] = twoSum(x[1], y[1]);
  const [u, g] = twoSum(s, e + t);
  return twoSum(u, g + f);
};
const ddNeg = (x: DD): DD => [-x[0], -x[1]];
const ddMul = (x: DD, y: DD): DD => {
  const [p, e] = twoProd(x[0], y[0]);
  return twoSum(p, e + (x[0] * y[1] + x[1] * y[0]));
};
type CDD = { re: DD; im: DD };
const cddMul = (x: CDD, y: CDD): CDD => ({
  re: ddAdd(ddMul(x.re, y.re), ddNeg(ddMul(x.im, y.im))),
  im: ddAdd(ddMul(x.re, y.im), ddMul(x.im, y.re)),
});
function toDD(v: bigint): DD {
  const hi = Number(v);
  return twoSum(hi, Number(v - BigInt(hi)));
}

/** theta_n(z) with the exact integer coefficients carried in double-double, for a double z. */
function thetaDD(a: DD[], z: C): C {
  const zz: CDD = { re: [z.re, 0], im: [z.im, 0] };
  let f: CDD = { re: a[a.length - 1] as DD, im: [0, 0] };
  for (let k = a.length - 2; k >= 0; k--) {
    const m = cddMul(f, zz);
    f = { re: ddAdd(m.re, a[k] as DD), im: m.im };
  }
  return { re: f.re[0] + f.re[1], im: f.im[0] + f.im[1] };
}

/** One root polished by Newton steps with the residual in double-double. */
function refine(a: number[], add: DD[], z0: C): C {
  let z = z0;
  for (let it = 0; it < 6; it++) {
    const f = thetaDD(add, z);
    const { df } = polyAndDerivative(a, z);
    const step = div(f, df);
    z = { re: z.re - step.re, im: z.im - step.im };
    if (Math.hypot(step.re, step.im) <= 1e-17 * Math.hypot(z.re, z.im)) break;
  }
  return z;
}

/** Roots of theta_n (the delay-normalised poles): Aberth-Ehrlich iteration, then double-double Newton polishing. */
function roots(n: number): Pole[] {
  const a = coefficients(n);
  const add = exactCoefficients(n).map(toDD);
  const radius = (a[0] as number) ** (1 / n);
  const z: C[] = [];
  for (let k = 0; k < n; k++) {
    const ang = (2 * Math.PI * (k + 0.25)) / n + Math.PI / 2;
    z.push({ re: radius * Math.cos(ang), im: radius * Math.sin(ang) });
  }
  for (let it = 0; it < 200; it++) {
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const zi = z[i] as C;
      const { f, df } = polyAndDerivative(a, zi);
      const ratio = div(f, df);
      let sr = 0;
      let si = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const d = div({ re: 1, im: 0 }, { re: zi.re - (z[j] as C).re, im: zi.im - (z[j] as C).im });
        sr += d.re;
        si += d.im;
      }
      const corr = div(ratio, { re: 1 - mul(ratio, { re: sr, im: si }).re, im: -mul(ratio, { re: sr, im: si }).im });
      z[i] = { re: zi.re - corr.re, im: zi.im - corr.im };
      worst = Math.max(worst, Math.hypot(corr.re, corr.im) / Math.max(1, Math.hypot(zi.re, zi.im)));
    }
    if (worst < 1e-15) break;
  }
  for (let i = 0; i < n; i++) z[i] = refine(a, add, z[i] as C);
  // Roots come in conjugate pairs (and one real root for odd n): symmetrise to remove the last rounding differences.
  return z.map((r) => {
    const mate = z.reduce(
      (best, c) => (Math.hypot(c.re - r.re, c.im + r.im) < Math.hypot(best.re - r.re, best.im + r.im) ? c : best),
      z[0] as C,
    );
    return { re: (r.re + mate.re) / 2, im: (r.im - mate.im) / 2 };
  });
}

function delayPower(poles: Pole[], gain: number, w: number): number {
  return prototypePower({ zeros: [], poles, gain }, w);
}

function prototype(order: number, normalization: BesselNormalization): Prototype {
  const base = roots(order);
  const a0 = coefficients(order)[0] as number;
  const scale = (f: number): Prototype => ({
    zeros: [],
    poles: base.map((p) => ({ re: p.re / f, im: p.im / f })),
    gain: a0 / f ** order,
  });
  if (normalization === 'delay') return scale(1);
  if (normalization === 'phase') return scale(a0 ** (1 / order));
  // magnitude: frequency w3 (delay normalisation) with |H|^2 = 1/2; |H| decreases monotonically, so bisect.
  let lo = 0;
  let hi = 1;
  while (delayPower(base, a0, hi) > 0.5) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (delayPower(base, a0, mid) > 0.5) lo = mid;
    else hi = mid;
  }
  return scale((lo + hi) / 2);
}

function check(p: BesselLowpassParams): number {
  requireFinite('order', p.order);
  if (!Number.isInteger(p.order) || p.order < 1 || p.order > MAX_ORDER) {
    throw new RftkDomainError(`order = ${p.order} must be an integer from 1 to ${MAX_ORDER}`);
  }
  if (p.normalization !== 'delay' && p.normalization !== 'phase' && p.normalization !== 'magnitude') {
    throw new RftkDomainError(`normalization must be 'delay', 'phase' or 'magnitude'`);
  }
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('cornerHz', p.cornerHz, 'Hz');
  return p.frequencyHz / p.cornerHz;
}

/** Power transmission |H|^2 of the Bessel low-pass, 1 at DC. */
export function besselLowpassPowerRatio(p: BesselLowpassParams): number {
  const w = check(p);
  return prototypePower(prototype(p.order, p.normalization), w);
}

/** Phase of the Bessel low-pass transmission, radians (0 at DC, tending to -n pi / 2 at high frequency). */
export function besselLowpassPhaseRad(p: BesselLowpassParams): number {
  const w = check(p);
  return prototypePhase(prototype(p.order, p.normalization), w);
}

/** Group delay -d(phase)/d(omega) of the Bessel low-pass, seconds. */
export function besselLowpassGroupDelayS(p: BesselLowpassParams): number {
  const w = check(p);
  return prototypeDelay(prototype(p.order, p.normalization), w) / (2 * Math.PI * p.cornerHz);
}
