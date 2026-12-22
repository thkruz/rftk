import { RftkDomainError } from '../core/validate';

/**
 * Response of a normalised analog low-pass prototype given as zeros on the imaginary axis, left-half-plane poles and a
 * positive gain, H(s) = k prod (s^2 + z^2) / prod (s - p) (zeros come in conjugate pairs +-jz, a pole list holds both
 * members of every conjugate pair). Internal to the Chebyshev II, Bessel and elliptic modules.
 *
 * With s = jw: |H|^2 = k^2 prod (z^2 - w^2)^2 / prod ((w - Im p)^2 + (Re p)^2). Phase is the unwrapped argument of
 * H(jw): each pole contributes -atan2(w - Im p, -Re p), each zero pair 0 below |z| and +-pi above it (a sign change of the
 * real factor z^2 - w^2; the phase jumps by pi at the zero, where the response is 0). Group delay is -d(phase)/dw, which
 * only the poles contribute to away from a zero.
 */
export interface Pole {
  re: number;
  im: number;
  /**
   * Optional, 1 - |im| computed without cancellation by the design routine. When a design has poles bunched within a few
   * ulp of the pass-band edge w = 1 (elliptic filters near unit modulus), the double `im` cannot resolve w - im there; the
   * distance is then formed as (w - 1) + unitOffset, with w - 1 exact for 0.5 <= w <= 2.
   */
  unitOffset?: number;
}

export interface Prototype {
  /** Positive imaginary-axis zero frequencies z (each stands for the pair +-jz). */
  zeros: number[];
  /** Optional z - 1 for every zero, computed without cancellation (same purpose as {@link Pole.unitOffset}). */
  zeroOffsets?: number[];
  poles: Pole[];
  gain: number;
}

/** w - Im p, using the unit offset where the pole is within the resolvable range of the pass-band edge. */
function poleDistance(q: Pole, w: number): number {
  if (q.unitOffset !== undefined && w >= 0.5 && w <= 2) return q.im > 0 ? w - 1 + q.unitOffset : w + 1 - q.unitOffset;
  return w - q.im;
}

/** z - w for zero number i, using the unit offset for 0.5 <= w <= 2. */
function zeroDistance(p: Prototype, i: number, w: number): number {
  const dz = p.zeroOffsets?.[i];
  if (dz !== undefined && w >= 0.5 && w <= 2) return dz - (w - 1);
  return (p.zeros[i] as number) - w;
}

/** |H|^2 at normalised frequency w. Above w = 2 the reciprocal form is used so no intermediate product overflows. */
export function prototypePower(p: Prototype, w: number): number {
  if (w > 2) return prototypePowerReciprocal(p, 1 / w);
  let num = p.gain * p.gain;
  for (let i = 0; i < p.zeros.length; i++) {
    const z = p.zeros[i] as number;
    num *= (zeroDistance(p, i, w) * (z + w)) ** 2;
  }
  let den = 1;
  for (const q of p.poles) den *= poleDistance(q, w) ** 2 + q.re * q.re;
  return num / den;
}

export function prototypePhase(p: Prototype, w: number): number {
  let phase = 0;
  for (const q of p.poles) phase -= Math.atan2(poleDistance(q, w), -q.re);
  for (let i = 0; i < p.zeros.length; i++) {
    const z = p.zeros[i] as number;
    phase += (Math.PI / 2) * (Math.sign(zeroDistance(p, i, w)) * -1 + Math.sign(w + z));
  }
  return phase;
}

export function prototypeDelay(p: Prototype, w: number): number {
  let delay = 0;
  for (const q of p.poles) {
    const d = poleDistance(q, w);
    delay += -q.re / (d * d + q.re * q.re);
  }
  return delay;
}

/**
 * Largest power of two not above x (x > 0, finite). Scaling by it is exact in binary64, so a formula evaluated on frequencies
 * divided by it gives bit-identical results wherever the unscaled formula neither overflows nor underflows. Internal.
 */
export function powerOfTwoScale(x: number): number {
  return 2 ** Math.floor(Math.log2(x));
}

/**
 * Signed low-pass to band-pass variable (f^2 - f0^2) / (B f) = (f - f0)(f + f0) / (B f) for f > 0, evaluated on f, f0 and B divided
 * by a common power of two so that neither the product nor f0^2 overflows or underflows at any representable scale. The
 * factored difference is kept, so the value near resonance is as exact as before. Internal.
 */
export function bandpassVariable(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  const s = powerOfTwoScale(Math.max(frequencyHz, centreHz));
  const a = frequencyHz / s;
  const c = centreHz / s;
  return ((a - c) * (a + c)) / ((bandwidthHz / s) * a);
}

/**
 * Low-pass to band-stop frequency mapping: the normalised prototype frequency Omega = B f / |f0^2 - f^2| (S = B s / (s^2 + f0^2),
 * magnitude taken). Omega is 0 at DC and at infinity, +Infinity at exactly f = f0. Evaluated on values divided by a common
 * power of two (exact), so it holds at every representable scale. Internal.
 */
export function bandstopOmega(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  if (frequencyHz === 0) return 0;
  const s = powerOfTwoScale(Math.max(frequencyHz, centreHz));
  const a = frequencyHz / s;
  const c = centreHz / s;
  return ((bandwidthHz / s) * a) / Math.abs((c - a) * (c + a));
}

/**
 * Sum over the poles of sigma (1 + r^2) / (sigma^2 + (omega - im)^2) for a band-pass group delay, where r = f0 / f and
 * omega is the (signed) band-pass variable: every term is formed from quotients by the largest of 1, r and |omega - im|, so
 * it neither overflows nor loses a finite limit to Infinity * 0. Internal.
 */
export function bandpassDelaySum(poles: { sigma: number; im: number }[], omega: number, ratio: number): number {
  let sum = 0;
  for (const q of poles) {
    const d = omega - q.im;
    const scale = Math.max(1, ratio, Math.abs(d));
    const r = ratio / scale;
    const e = 1 / scale;
    const dd = d / scale;
    const ss = q.sigma * e;
    sum += (q.sigma * (e * e + r * r)) / (ss * ss + dd * dd);
  }
  return sum;
}

/**
 * |H|^2 of a prototype at a large normalised frequency without overflow: with u = 1 / w, every zero factor (z^2 - w^2)^2
 * is w^4 (1 - z^2 u^2)^2 and every pole factor w^2 ((1 - Im p u)^2 + (Re p u)^2), so the powers of w combine into the single
 * integer power u^(2 P - 4 Z). u = 0 (w = Infinity, the exact notch centre) gives the limit: gain^2 when 4 Z = 2 P (even
 * order with all zeros finite), else 0. Internal.
 */
export function prototypePowerReciprocal(p: Prototype, u: number): number {
  const exponent = 2 * p.poles.length - 4 * p.zeros.length;
  let value = p.gain * p.gain;
  for (const z of p.zeros) value *= (1 - z * z * u * u) ** 2;
  for (const q of p.poles) value /= (1 - q.im * u) ** 2 + (q.re * u) ** 2;
  return exponent === 0 ? value : value * u ** exponent;
}

/**
 * Largest filter order accepted by the Butterworth, Chebyshev, Chebyshev II and ladder routines that build one entry (pole or
 * element) per order. Output and work are proportional to the order. A bounded probe (Node 24, 4 GB heap) of the ladder
 * prototype took 22 ms and 25 MB at 1e6, 1.3 s and 1.9 GB at 1e8, and failed with RangeError (Invalid array length) at 2e8;
 * larger safe integers stall or exhaust the caller. 1e6 is far beyond any realisable filter. Internal.
 */
export const MAX_FILTER_ORDER = 1_000_000;

/** Throws RftkDomainError unless order is a safe integer from 1 to {@link MAX_FILTER_ORDER}. Internal. */
export function requireFeasibleOrder(order: number): void {
  if (!Number.isSafeInteger(order) || order < 1) throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  if (order > MAX_FILTER_ORDER) {
    throw new RftkDomainError(
      `order = ${order} exceeds the supported maximum of ${MAX_FILTER_ORDER} (one pole or element is built per order)`,
    );
  }
}
