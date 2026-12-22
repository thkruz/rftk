/**
 * Doppler shift beyond the first-order one-way form of {@link dopplerShiftHz}: relativistic, two-way, and the Doppler rate.
 *
 * Sign convention of the rest of rftk: a positive range rate (receding) gives a negative shift. beta = rangeRate / c.
 *  - One-way, first order: -f beta (NAWCWD TP 8347 section 2-6, f_D = V f / c).
 *  - Two-way (monostatic radar or a transponder coherent turn-around), first order: -2 f beta (TP 8347: f_D = 2 V f / c;
 *    its 2 (V_radar + V_target) is the closing speed of the two ends, which is the range rate here).
 *  - Relativistic one-way (source and observer in relative motion along the line of sight): the received frequency is
 *    f sqrt((1 - beta) / (1 + beta)), so the shift is f (sqrt((1 - beta) / (1 + beta)) - 1). Two-way: the reflection or
 *    turn-around applies the same factor twice (the reflector's frame is the intermediate), f ((1 - beta) / (1 + beta) - 1).
 *    TP 8347 prints only the first-order forms; the relativistic forms are the textbook special-relativity result,
 *    derived in docs/validation/derivations.md#relativistic-doppler-and-rate and checked against 50-digit arithmetic.
 *  - Doppler rate d(shift)/dt for a given range acceleration; with beta_dot = rangeAcceleration / c.
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

function beta(rangeRateMPerS: number): number {
  requireFinite('rangeRateMPerS', rangeRateMPerS);
  const b = rangeRateMPerS / SPEED_OF_LIGHT_M_PER_S;
  if (!(Math.abs(b) < 1)) throw new RftkDomainError(`|rangeRateMPerS| = ${Math.abs(rangeRateMPerS)} must be below c`);
  return b;
}

/** Exact relativistic one-way Doppler shift, Hz: f (sqrt((1 - beta) / (1 + beta)) - 1), beta = rangeRate / c, |beta| < 1. */
export function relativisticDopplerShiftHz(params: { carrierHz: number; rangeRateMPerS: number }): number {
  requirePositive('carrierHz', params.carrierHz, 'Hz');
  const b = beta(params.rangeRateMPerS);
  // sqrt((1-b)/(1+b)) - 1 = -2b / ((1+b)(1 + sqrt((1-b)/(1+b)))) avoids cancellation for small b.
  const r = Math.sqrt((1 - b) / (1 + b));
  return (params.carrierHz * -2 * b) / ((1 + b) * (1 + r));
}

/**
 * Two-way Doppler shift, Hz. First order (default): -2 f rangeRate / c. With `relativistic: true`: f ((1 - beta) / (1 + beta) - 1)
 * = -2 f beta / (1 + beta).
 */
export function twoWayDopplerShiftHz(params: { carrierHz: number; rangeRateMPerS: number; relativistic?: boolean }): number {
  requirePositive('carrierHz', params.carrierHz, 'Hz');
  const b = beta(params.rangeRateMPerS);
  if (params.relativistic) return (-2 * params.carrierHz * b) / (1 + b);
  return -2 * params.carrierHz * b;
}

/**
 * Doppler rate d(shift)/dt, Hz/s, for range acceleration `rangeAccelerationMPerS2` (positive = range rate increasing).
 * First order (default): -n f rangeAcceleration / c, n = 1 one-way, 2 two-way (`twoWay: true`). With `relativistic: true`
 * the derivative of the exact shift is used and `rangeRateMPerS` (default 0) sets beta: one-way
 * -f beta_dot / ((1 + beta)^(3/2) (1 - beta)^(1/2)); two-way -2 f beta_dot / (1 + beta)^2.
 */
export function dopplerRateHzPerS(params: {
  carrierHz: number;
  rangeAccelerationMPerS2: number;
  rangeRateMPerS?: number;
  twoWay?: boolean;
  relativistic?: boolean;
}): number {
  requirePositive('carrierHz', params.carrierHz, 'Hz');
  requireFinite('rangeAccelerationMPerS2', params.rangeAccelerationMPerS2);
  const bDot = params.rangeAccelerationMPerS2 / SPEED_OF_LIGHT_M_PER_S;
  const n = params.twoWay ? 2 : 1;
  if (!params.relativistic) return -n * params.carrierHz * bDot;
  const b = beta(params.rangeRateMPerS ?? 0);
  if (params.twoWay) return (-2 * params.carrierHz * bDot) / ((1 + b) * (1 + b));
  return (-params.carrierHz * bDot) / ((1 + b) ** 1.5 * Math.sqrt(1 - b));
}
