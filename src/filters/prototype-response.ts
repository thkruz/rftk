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
