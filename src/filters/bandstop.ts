/**
 * Band-stop (notch) magnitude responses of the Butterworth, Chebyshev type I, Chebyshev type II and Bessel low-pass
 * prototypes (the elliptic one is {@link ellipticBandstopPowerRatio}), by the low-pass to band-stop frequency mapping.
 *
 * Published equation: the analog mapping S = (v - u) s / (s^2 + u v) with u, v the angular edge frequencies (Chatterjee,
 * Electrical Circuit Analysis and Network Theory, AICTE 2022, section 8.4.1, printed pp. 292-293; SciPy lp2bs_zpk, Notes). On
 * the imaginary axis, with f0 = sqrt(f1 f2) and B = f2 - f1, the magnitude of the mapped prototype frequency is
 *
 *   Omega = B f / |f0^2 - f^2|,
 *
 * which is 1 at the two edges f1 and f2, 0 at DC and at infinity, and infinite at f0. The magnitude response is that of the
 * low-pass prototype at Omega (a derived equivalence: the mapping is applied to the magnitude, as the existing band-pass
 * functions do). The prototype normalisation is preserved, so the two edges are the prototype's unit frequency:
 * the -3.0103 dB points (Butterworth), the ripple edges (Chebyshev I), the stop-band edges where the attenuation first reaches
 * Rs (Chebyshev II), and the unit frequency of the chosen Bessel normalisation. Power is |H|^2, band-stop pass bands have the
 * prototype's DC gain (1; for an even-order Chebyshev I the ripple minimum 10^(-Rp/10) at DC and infinity). Amplitude only.
 *
 * At exactly f = f0 the prototype is evaluated at infinite frequency (its limit). Chebyshev II is evaluated through
 * x = 1 / Omega = |f0^2 - f^2| / (B f), so T_n(x) stays finite at the centre.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { type BesselNormalization, besselLowpassPowerRatio } from './bessel';
import { chebyshevLowpassPowerRatio } from './chebyshev';
import { bandstopOmega } from './prototype-response';

export interface ButterworthBandstopParams {
  /** Frequency at which the response is evaluated, Hz (>= 0). */
  frequencyHz: number;
  /** Frequency of the notch, Hz: the geometric centre sqrt(f1 f2) of the two -3.0103 dB edges (> 0). */
  centreHz: number;
  /** Separation of the two -3.0103 dB edges B = f2 - f1, Hz (> 0; no upper limit relative to centreHz). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
}

export interface ChebyshevBandstopParams {
  frequencyHz: number;
  /** Geometric centre sqrt(f1 f2) of the two ripple-edge frequencies, Hz (> 0). */
  centreHz: number;
  /** Separation of the two ripple-edge frequencies B = f2 - f1, Hz (> 0). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
  /** Pass-band ripple, dB (> 0). */
  rippleDb: number;
}

export interface ChebyshevIIBandstopParams {
  frequencyHz: number;
  /** Geometric centre sqrt(f1 f2) of the two stop-band edges (attenuation Rs), Hz (> 0). */
  centreHz: number;
  /** Separation of the two stop-band edges B = f2 - f1, Hz (> 0). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer >= 1). */
  order: number;
  /** Stop-band attenuation Rs at the two edges, dB (> 0). */
  stopbandDb: number;
}

export interface BesselBandstopParams {
  frequencyHz: number;
  /** Geometric centre sqrt(f1 f2) of the two unit-frequency edges of the chosen normalisation, Hz (> 0). */
  centreHz: number;
  /** Separation of the two edges B = f2 - f1, Hz (> 0). */
  bandwidthHz: number;
  /** Number of poles of the low-pass prototype (integer 1 to 12). */
  order: number;
  /** Prototype frequency normalisation; there is no default, the choice changes the response. */
  normalization: BesselNormalization;
}

function checkGeometry(frequencyHz: number, centreHz: number, bandwidthHz: number): number {
  requireFinite('frequencyHz', frequencyHz);
  if (frequencyHz < 0) throw new RftkDomainError(`frequencyHz = ${frequencyHz} must be >= 0`);
  requirePositive('centreHz', centreHz, 'Hz');
  requirePositive('bandwidthHz', bandwidthHz, 'Hz');
  return bandstopOmega(frequencyHz, centreHz, bandwidthHz);
}

function checkOrder(order: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
}

/** Butterworth band-stop power transmission |H|^2: 1 / (1 + Omega^(2n)); 1/2 at the two edges, 0 at the centre, 1 at DC. */
export function butterworthBandstopPowerRatio(p: ButterworthBandstopParams): number {
  const omega = checkGeometry(p.frequencyHz, p.centreHz, p.bandwidthHz);
  checkOrder(p.order);
  return 1 / (1 + omega ** (2 * p.order));
}

/** Butterworth band-stop attenuation, dB (>= 0): 10 log10(1 + Omega^(2n)). Infinite at the centre. */
export function butterworthBandstopAttenuationDb(p: ButterworthBandstopParams): number {
  const omega = checkGeometry(p.frequencyHz, p.centreHz, p.bandwidthHz);
  checkOrder(p.order);
  const x = omega ** (2 * p.order);
  return Number.isFinite(x) ? 10 * Math.log10(1 + x) : Number.POSITIVE_INFINITY;
}

/** Chebyshev type I band-stop power transmission: the low-pass of {@link chebyshevLowpassPowerRatio} at Omega. */
export function chebyshevBandstopPowerRatio(p: ChebyshevBandstopParams): number {
  const omega = checkGeometry(p.frequencyHz, p.centreHz, p.bandwidthHz);
  checkOrder(p.order);
  requireFinite('rippleDb', p.rippleDb);
  requirePositive('rippleDb', p.rippleDb, 'dB');
  // The all-pole response is 0 in the limit Omega -> Infinity (the exact centre).
  if (!Number.isFinite(omega)) return 0;
  return chebyshevLowpassPowerRatio({ frequencyHz: omega, cornerHz: 1, order: p.order, rippleDb: p.rippleDb });
}

/** Chebyshev type II band-stop power transmission: eps^2 T_n(x)^2 / (1 + eps^2 T_n(x)^2) with x = |f0^2 - f^2| / (B f). */
export function chebyshevIIBandstopPowerRatio(p: ChebyshevIIBandstopParams): number {
  const omega = checkGeometry(p.frequencyHz, p.centreHz, p.bandwidthHz);
  checkOrder(p.order);
  requireFinite('stopbandDb', p.stopbandDb);
  requirePositive('stopbandDb', p.stopbandDb, 'dB');
  if (omega === 0) return 1;
  let x = Math.abs((p.centreHz - p.frequencyHz) * (p.centreHz + p.frequencyHz)) / (p.bandwidthHz * p.frequencyHz);
  if (!Number.isFinite(x)) x = 1 / omega; // f^2 overflowed (f above about 1e154 Hz)
  const t = x <= 1 ? Math.cos(p.order * Math.acos(x)) : Math.cosh(p.order * Math.acosh(x));
  // eps^2 T^2 / (1 + eps^2 T^2) = 1 / (1 + (10^(Rs/10) - 1) / T^2); finite for every T, including T = Infinity far from f0
  return 1 / (1 + Math.expm1((p.stopbandDb * Math.LN10) / 10) / (t * t));
}

/**
 * Highest Bessel band-stop order accepted. The low-pass prototype accepts 20, but its double-precision roots leave the DC
 * power off by 3e-11 at order 13, 2e-9 at order 15 and 2e-7 at order 20 (it should be exactly 1), which is outside the
 * tolerance this function is verified to. Orders above 12 are therefore refused here, not returned with a larger error.
 */
const BESSEL_BANDSTOP_MAX_ORDER = 12;

/** Bessel band-stop power transmission: the low-pass of {@link besselLowpassPowerRatio} at Omega. */
export function besselBandstopPowerRatio(p: BesselBandstopParams): number {
  const omega = checkGeometry(p.frequencyHz, p.centreHz, p.bandwidthHz);
  if (Number.isInteger(p.order) && p.order > BESSEL_BANDSTOP_MAX_ORDER) {
    throw new RftkDomainError(`order = ${p.order} must be an integer from 1 to ${BESSEL_BANDSTOP_MAX_ORDER} for the Bessel band-stop`);
  }
  // Validates order and normalisation through the low-pass; the all-pole response is 0 at Omega = Infinity.
  const atInfinity = Number.isFinite(omega) ? omega : 1;
  const power = besselLowpassPowerRatio({ frequencyHz: atInfinity, cornerHz: 1, order: p.order, normalization: p.normalization });
  return Number.isFinite(omega) ? power : 0;
}
