/**
 * Chebyshev type II (inverse Chebyshev: maximally flat pass-band, equiripple stop-band) analog low-pass prototype:
 * power ratio, phase, group delay and the stop-band transmission zeros.
 *
 * Construction (Analog Devices, Basic Linear Design, chapter 8, "Inverse Chebyshev", pp. 8.27 to 8.28): take the Chebyshev
 * type I response, subtract it from 1 and replace w by 1 / w. With the stop-band edge (the frequency at which the
 * attenuation first reaches Rs) at 1 rad/s, a = 10^(Rs / 10) and eps = 1 / sqrt(a - 1):
 *   |H|^2 = eps^2 T_n(1/w)^2 / (1 + eps^2 T_n(1/w)^2)                  (derivation: docs/validation/derivations.md)
 * so |H|^2 = 1 / a at w = 1 and the stop-band lobes peak at eps^2 / (1 + eps^2). (ADI Eq. 8-45 prints the lobe
 * magnitude as eps^2 / (1 - eps) with eps the type I ripple factor; that form is ambiguous and is not used.)
 * Zeros of T_n(1/w): w_i = 1 / cos((2i - 1) pi / 2n). Poles: the n unit-circle Butterworth poles -exp(j phi_m), phi_m = m pi / 2n,
 * m = -n + 1, -n + 3, ..., n - 1, warped to sinh(mu) Re + j cosh(mu) Im with mu = asinh(1 / eps) / n and inverted (the
 * same pole construction as SciPy 1.15.3 cheb2ap; the response test uses the closed form above and SciPy as the reference).
 * Lossless prototype; frequency scaling only (no band-pass or high-pass transform).
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { type Prototype, prototypeDelay, prototypePhase } from './prototype-response';

export interface ChebyshevIILowpassParams {
  /** Frequency at which the response is evaluated, Hz. */
  frequencyHz: number;
  /** Stop-band edge: the frequency at which the attenuation first reaches `stopbandDb`, Hz (> 0). */
  stopbandEdgeHz: number;
  /** Number of poles (integer >= 1). */
  order: number;
  /** Stop-band attenuation Rs, dB (> 0). */
  stopbandDb: number;
}

function check(order: number, stopbandDb: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  requireFinite('stopbandDb', stopbandDb);
  requirePositive('stopbandDb', stopbandDb, 'dB');
}

function zeroRatios(order: number): number[] {
  const out: number[] = [];
  for (let i = 1; 2 * i <= order; i++) out.push(1 / Math.cos(((2 * i - 1) * Math.PI) / (2 * order)));
  return out;
}

function prototype(order: number, stopbandDb: number): Prototype {
  const eps = 1 / Math.sqrt(Math.expm1((stopbandDb * Math.LN10) / 10));
  const mu = Math.asinh(1 / eps) / order;
  const poles: { re: number; im: number }[] = [];
  let prodPoles = 1;
  for (let m = -order + 1; m <= order - 1; m += 2) {
    const phi = (m * Math.PI) / (2 * order);
    const re = -Math.cos(phi) * Math.sinh(mu);
    const im = -Math.sin(phi) * Math.cosh(mu);
    const d = re * re + im * im;
    const p = { re: re / d, im: -im / d };
    poles.push(p);
    prodPoles *= Math.hypot(p.re, p.im);
  }
  const zeros = zeroRatios(order);
  let prodZeros = 1;
  for (const z of zeros) prodZeros *= z * z;
  return { zeros, poles, gain: prodPoles / prodZeros };
}

/** Power transmission |H|^2 of the Chebyshev type II low-pass: eps^2 T_n(1/w)^2 / (1 + eps^2 T_n(1/w)^2). */
export function chebyshevIILowpassPowerRatio(p: ChebyshevIILowpassParams): number {
  check(p.order, p.stopbandDb);
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('stopbandEdgeHz', p.stopbandEdgeHz, 'Hz');
  const w = Math.abs(p.frequencyHz / p.stopbandEdgeHz);
  if (w === 0) return 1;
  const x = 1 / w;
  const t = x <= 1 ? Math.cos(p.order * Math.acos(x)) : Math.cosh(p.order * Math.acosh(x));
  // eps^2 T^2 / (1 + eps^2 T^2) = 1 / (1 + (10^(Rs/10) - 1) / T^2). T^2 = cosh(n acosh(1/w))^2 overflows to Infinity for small w
  // (w below about 1e-155 at n = 1, 1e-77 at n = 2, 1e-31 at n = 5; first NaN observed there), where the first form is Infinity / Infinity = NaN;
  // this form gives the limit 1.
  return 1 / (1 + Math.expm1((p.stopbandDb * Math.LN10) / 10) / (t * t));
}

/** Phase of the Chebyshev type II transmission, radians (0 at DC; jumps by +-pi at each transmission zero). */
export function chebyshevIILowpassPhaseRad(p: ChebyshevIILowpassParams): number {
  check(p.order, p.stopbandDb);
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('stopbandEdgeHz', p.stopbandEdgeHz, 'Hz');
  return prototypePhase(prototype(p.order, p.stopbandDb), p.frequencyHz / p.stopbandEdgeHz);
}

/** Group delay -d(phase)/d(omega) of the Chebyshev type II low-pass, seconds (the delay of the poles; zeros on the axis add none). */
export function chebyshevIILowpassGroupDelayS(p: ChebyshevIILowpassParams): number {
  check(p.order, p.stopbandDb);
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('stopbandEdgeHz', p.stopbandEdgeHz, 'Hz');
  return prototypeDelay(prototype(p.order, p.stopbandDb), p.frequencyHz / p.stopbandEdgeHz) / (2 * Math.PI * p.stopbandEdgeHz);
}

/**
 * Finite transmission-zero frequencies of the Chebyshev type II low-pass, as multiples of the stop-band edge:
 * 1 / cos((2i - 1) pi / 2n) for i = 1 .. floor(n / 2), ascending (the zeros of T_n(1/w); an odd order has one more zero at infinity).
 */
export function chebyshevIIZeroFrequencyRatios(order: number): number[] {
  check(order, 1);
  return zeroRatios(order);
}
