/**
 * Chebyshev type I (equiripple pass-band, all-pole) low-pass and band-pass: power ratio, phase and group delay.
 *
 * Source: M. Steer, Microwave and RF Design IV: Modules, section 2.5 (The Chebyshev Lowpass Approximation),
 * eqs. 2.5.1 to 2.5.10 and Table 2.5.1. With the corner (ripple-edge) radian frequency of the prototype at 1:
 *   |T|^2 = 1 / (1 + eps^2 K_n(w)^2)                          (2.5.1, 2.5.6)
 *   PBR = 1 + eps^2, R_dB = 10 log10(1 + eps^2)                (2.5.2)
 *   K_n(w)^2 = cos^2(n acos w) for |w| <= 1, cosh^2(n acosh |w|) beyond   (2.5.4; same polynomial as the recursion 2.5.10)
 *   poles s_i = sin((2i - 1) pi / 2n) sinh(a) + j cos((2i - 1) pi / 2n) cosh(a), a = asinh(1 / eps) / n, i = 1 .. n   (2.5.8)
 * so the response is down by the ripple at w = 1 (insertion loss = ripple, eq. 2.5.3), not by 3 dB as for a Butterworth.
 * Eq. 2.5.8 lists the roots with the sign of the real part as printed; the transmission T(s) of a realisable (stable)
 * filter has the poles in the left half plane, so the real part is negated here (|T| is the same for either choice,
 * the phase is that of the minimum-phase, stable filter). Phase is the argument of the transmission (a delay gives negative
 * phase); group delay is -d(phase)/d(omega). The band-pass uses the exact substitution s -> (s^2 + w0^2) / (s B) as
 * {@link butterworthBandpassPhaseRad} does, with B the separation of the two ripple-edge frequencies and f0 their geometric
 * mean. Lossless prototype; no finite Q. Chebyshev II, Bessel, elliptic and band-stop are not covered.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { bandpassDelaySum, bandpassVariable, requireFeasibleOrder } from './prototype-response';

function requireOrderAndRipple(order: number, rippleDb: number): void {
  requireFinite('order', order);
  requireFeasibleOrder(order);
  requireFinite('rippleDb', rippleDb);
  requirePositive('rippleDb', rippleDb, 'dB');
}

/** Ripple factor eps from the pass-band ripple R_dB = 10 log10(1 + eps^2) (eq. 2.5.2, 2.5.3). */
function rippleFactor(rippleDb: number): number {
  return Math.sqrt(Math.expm1((rippleDb * Math.LN10) / 10));
}

/** Left-half-plane poles of the normalised prototype (corner at 1 rad/s), eq. 2.5.8. */
function poles(order: number, rippleDb: number): { sigma: number; omega: number }[] {
  const a = Math.asinh(1 / rippleFactor(rippleDb)) / order;
  const out: { sigma: number; omega: number }[] = [];
  for (let i = 1; i <= order; i++) {
    const t = ((2 * i - 1) * Math.PI) / (2 * order);
    out.push({ sigma: Math.sin(t) * Math.sinh(a), omega: Math.cos(t) * Math.cosh(a) });
  }
  return out;
}

/** |T|^2 of the normalised low-pass at radian frequency ratio w = f / f_corner (eq. 2.5.4 and 2.5.6). */
function lowpassPower(order: number, rippleDb: number, w: number): number {
  const aw = Math.abs(w);
  const eps2 = Math.expm1((rippleDb * Math.LN10) / 10);
  const k = aw <= 1 ? Math.cos(order * Math.acos(aw)) : Math.cosh(order * Math.acosh(aw));
  return 1 / (1 + eps2 * k * k);
}

/** Phase (rad) and group delay (in units of 1 / omega_corner) of the normalised low-pass at w. */
function lowpassPhaseDelay(order: number, rippleDb: number, w: number): { phase: number; delay: number } {
  let phase = 0;
  let delay = 0;
  for (const p of poles(order, rippleDb)) {
    const d = w - p.omega;
    phase -= Math.atan2(d, p.sigma);
    delay += p.sigma / (p.sigma * p.sigma + d * d);
  }
  return { phase, delay };
}

export interface ChebyshevLowpassParams {
  /** Frequency at which the response is evaluated, Hz (>= 0 for the power ratio; the phase and delay accept it too). */
  frequencyHz: number;
  /** Corner frequency: the pass-band edge at which the response is down by the ripple, Hz (> 0). */
  cornerHz: number;
  /** Number of poles (integer >= 1). */
  order: number;
  /** Pass-band ripple R_dB = 10 log10(1 + eps^2), dB (> 0). */
  rippleDb: number;
}

function checkLowpass(p: ChebyshevLowpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('cornerHz', p.cornerHz, 'Hz');
  requireOrderAndRipple(p.order, p.rippleDb);
  return p.frequencyHz / p.cornerHz;
}

/** Power transmission |T|^2 of the Chebyshev type I low-pass (Steer eq. 2.5.6); equals 1 / PBR at the corner. */
export function chebyshevLowpassPowerRatio(p: ChebyshevLowpassParams): number {
  return lowpassPower(p.order, p.rippleDb, checkLowpass(p));
}

/** Phase of the Chebyshev type I low-pass transmission, radians (0 at DC, goes to -n pi / 2 at high frequency). */
export function chebyshevLowpassPhaseRad(p: ChebyshevLowpassParams): number {
  return lowpassPhaseDelay(p.order, p.rippleDb, checkLowpass(p)).phase;
}

/** Group delay -d(phase)/d(omega) of the Chebyshev type I low-pass, seconds. */
export function chebyshevLowpassGroupDelayS(p: ChebyshevLowpassParams): number {
  return lowpassPhaseDelay(p.order, p.rippleDb, checkLowpass(p)).delay / (2 * Math.PI * p.cornerHz);
}

export interface ChebyshevBandpassParams {
  /** Frequency at which the response is evaluated, Hz (> 0). */
  frequencyHz: number;
  /** Geometric centre sqrt(f1 f2) of the two ripple-edge frequencies, Hz. */
  centreHz: number;
  /** Separation of the two ripple-edge frequencies B = f2 - f1, Hz. */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
  /** Pass-band ripple, dB (> 0). */
  rippleDb: number;
}

function checkBandpass(p: ChebyshevBandpassParams): number {
  requireFinite('frequencyHz', p.frequencyHz);
  requirePositive('frequencyHz', p.frequencyHz, 'Hz');
  requirePositive('centreHz', p.centreHz, 'Hz');
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requireOrderAndRipple(p.order, p.rippleDb);
  return bandpassVariable(p.frequencyHz, p.centreHz, p.bandwidthHz);
}

/** Power transmission of the Chebyshev type I band-pass (low-pass prototype at Omega = (f^2 - f0^2) / (B f)). */
export function chebyshevBandpassPowerRatio(p: ChebyshevBandpassParams): number {
  return lowpassPower(p.order, p.rippleDb, checkBandpass(p));
}

/** Phase of the Chebyshev type I band-pass transmission, radians (zero is not generally at the centre for even order). */
export function chebyshevBandpassPhaseRad(p: ChebyshevBandpassParams): number {
  return lowpassPhaseDelay(p.order, p.rippleDb, checkBandpass(p)).phase;
}

/** Group delay of the Chebyshev type I band-pass, seconds. */
export function chebyshevBandpassGroupDelayS(p: ChebyshevBandpassParams): number {
  const omega = checkBandpass(p);
  const sum = bandpassDelaySum(
    poles(p.order, p.rippleDb).map((q) => ({ sigma: q.sigma, im: q.omega })),
    omega,
    p.centreHz / p.frequencyHz,
  );
  return sum / (2 * Math.PI * p.bandwidthHz);
}

/**
 * Frequency, as a multiple of the corner (ripple-edge) frequency, at which the response of a Chebyshev type I low-pass
 * is down by `downDb` from its maximum: the entries of Steer Table 2.5.1. Solves 1 + eps^2 K_n^2 = 10^(downDb / 10) for
 * w > 1: w = cosh(acosh(sqrt(10^(downDb/10) - 1) / eps) / n). Needs downDb >= rippleDb (inside the pass-band the
 * response crosses a smaller loss many times, so the frequency is not unique; at downDb = rippleDb the result is 1).
 */
export function chebyshevDownFrequencyRatio(p: { order: number; rippleDb: number; downDb: number }): number {
  requireOrderAndRipple(p.order, p.rippleDb);
  requireFinite('downDb', p.downDb);
  if (p.downDb < p.rippleDb) {
    throw new RftkDomainError(`downDb = ${p.downDb} must be >= rippleDb = ${p.rippleDb} (the response is not monotonic below the ripple)`);
  }
  const x = Math.sqrt(Math.expm1((p.downDb * Math.LN10) / 10)) / rippleFactor(p.rippleDb);
  return Math.cosh(Math.acosh(Math.max(x, 1)) / p.order);
}
