/**
 * Polarization mismatch between a receive antenna and an arriving wave.
 * Conventions: losses are positive dB; skew is the angle between the two linear polarization axes.
 * Circular efficiencies follow the polarization efficiency between two polarization ellipses for an ideal circular
 * incident wave (Stutzman, Polarization in Electromagnetic Systems, ch. 4; Ludwig 1973).
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative } from '../core/validate';

const LOG10_2_DB = 10 * Math.log10(2);

/** Linear-to-linear mismatch loss, dB: -20 log10|cos(skew)| = -10 log10(cos^2 skew). +Infinity at 90 deg (crossed). */
export function linearPolarizationLossDb(skewDeg: number): number {
  requireFinite('skewDeg', skewDeg);
  const c = Math.cos(skewDeg * DEG_TO_RAD);
  // cos(90 deg) evaluates to 6e-17 in floating point; treat the exactly crossed axes as total rejection
  if (Math.abs(skewDeg) % 180 === 90) return Number.POSITIVE_INFINITY;
  return -20 * Math.log10(Math.abs(c)) + 0; // + 0 turns -0 into 0
}

/**
 * Linear mismatch loss with a finite cross-polar isolation, dB: -10 log10(cos^2 s + L sin^2 s), L = 10^(-xpd/10).
 * The two coupling paths are added in power (no phase relation assumed), so this is an incoherent approximation:
 * it removes the infinite null at 90 deg but does not give the coherent worst or best case.
 */
export function linearPolarizationLossWithXpdDb(params: { skewDeg: number; xpdDb: number }): number {
  requireFinite('skewDeg', params.skewDeg);
  requireNonNegative('xpdDb', params.xpdDb, 'dB');
  const s = params.skewDeg * DEG_TO_RAD;
  const l = 10 ** (-params.xpdDb / 10);
  return -10 * Math.log10(Math.cos(s) ** 2 + l * Math.sin(s) ** 2) + 0;
}

/** Loss of a linear antenna receiving circular polarization, or a circular antenna receiving linear: 10 log10 2 = 3.0103 dB. */
export function linearOnCircularLossDb(): number {
  return LOG10_2_DB;
}

/** Axial ratio in dB (20 log10 r) to the linear ratio r >= 1. */
export function axialRatioDbToLinear(axialRatioDb: number): number {
  requireNonNegative('axialRatioDb', axialRatioDb, 'dB');
  return 10 ** (axialRatioDb / 20);
}

/**
 * Power efficiency (0..1) of a circularly polarized antenna of linear axial ratio `axialRatio` (>= 1, +Infinity for a
 * linear antenna) receiving an ideal circular wave of the same hand (`matched`) or the opposite hand:
 * (1 + r)^2 / (2 (1 + r^2)) or (r - 1)^2 / (2 (1 + r^2)). The two sum to 1.
 */
export function circularPolarizationEfficiency(params: { axialRatio: number; hand: 'matched' | 'opposite' }): number {
  const r = params.axialRatio;
  if (Number.isNaN(r) || r < 1) throw new RftkDomainError(`axialRatio = ${r} must be >= 1 (linear)`);
  if (params.hand !== 'matched' && params.hand !== 'opposite') throw new RftkDomainError(`unknown hand ${String(params.hand)}`);
  if (r === Number.POSITIVE_INFINITY) return 0.5;
  // Scaled by r^2 so that a huge r neither overflows nor loses (r - 1): (r +- 1)^2 / (2 (1 + r^2)) = ((r +- 1) / r)^2 / (2 (1 / r^2 + 1))
  const inv = 1 / r;
  const ratio = (params.hand === 'matched' ? r + 1 : r - 1) / r;
  return (ratio * ratio) / (2 * (inv * inv + 1));
}

/** Loss, dB (positive), of {@link circularPolarizationEfficiency}; +Infinity for the opposite hand at r = 1. */
export function circularPolarizationLossDb(params: { axialRatio: number; hand: 'matched' | 'opposite' }): number {
  return -10 * Math.log10(circularPolarizationEfficiency(params)) + 0;
}

/**
 * Linear axial ratio of a circular antenna whose opposite-hand loss for an ideal circular wave is `oppositeHandLossDb`.
 * Inverts the opposite-hand efficiency (r - 1)^2 / (2 (1 + r^2)) = rho, taking the root r >= 1. The opposite-hand loss
 * of any antenna is at least 10 log10 2 = 3.0103 dB at r -> infinity (linear); a smaller value is not a polarization
 * ellipse and throws. Exactly 3.0103 dB returns +Infinity.
 */
export function axialRatioFromOppositeHandLossDb(oppositeHandLossDb: number): number {
  if (Number.isNaN(oppositeHandLossDb)) throw new RftkDomainError('oppositeHandLossDb is NaN');
  const rho = 10 ** (-oppositeHandLossDb / 10);
  // 1 - 2 rho > 0 is the condition for a finite axial ratio; rho = 1/2 is the linear limit
  const a = 1 - 2 * rho;
  if (a < -1e-12) {
    throw new RftkDomainError(`oppositeHandLossDb = ${oppositeHandLossDb} dB is below the 3.0103 dB linear limit`);
  }
  if (a <= 0) return Number.POSITIVE_INFINITY;
  return (1 + Math.sqrt(1 - a * a)) / a;
}
