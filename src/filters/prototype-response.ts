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
}

export interface Prototype {
  /** Positive imaginary-axis zero frequencies z (each stands for the pair +-jz). */
  zeros: number[];
  poles: Pole[];
  gain: number;
}

export function prototypePower(p: Prototype, w: number): number {
  let num = p.gain * p.gain;
  for (const z of p.zeros) num *= (z * z - w * w) ** 2;
  let den = 1;
  for (const q of p.poles) den *= (w - q.im) ** 2 + q.re * q.re;
  return num / den;
}

export function prototypePhase(p: Prototype, w: number): number {
  let phase = 0;
  for (const q of p.poles) phase -= Math.atan2(w - q.im, -q.re);
  for (const z of p.zeros) phase += (Math.PI / 2) * (Math.sign(w - z) + Math.sign(w + z));
  return phase;
}

export function prototypeDelay(p: Prototype, w: number): number {
  let delay = 0;
  for (const q of p.poles) {
    const d = w - q.im;
    delay += -q.re / (d * d + q.re * q.re);
  }
  return delay;
}

/**
 * Low-pass to band-stop frequency mapping: the normalised prototype frequency Omega = B f / |f0^2 - f^2| (S = B s / (s^2 + f0^2),
 * magnitude taken). Omega is 0 at DC and at infinity, +Infinity at exactly f = f0. Internal.
 */
export function bandstopOmega(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  const d = Math.abs((centreHz - frequencyHz) * (centreHz + frequencyHz));
  // f^2 overflows beyond about 1e154 Hz: Omega is then B / f to within 1e-300
  return Number.isFinite(d) ? (bandwidthHz * frequencyHz) / d : bandwidthHz / frequencyHz;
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
