/**
 * Forward model of time difference of arrival (TDOA) and frequency difference of arrival (FDOA) of one emitter seen by
 * two receivers, in straight-line geometry: the signal path is the straight segment from emitter to receiver at the
 * instant of reception (no light-time iteration, no atmosphere, no clock or oscillator error, no relativistic term).
 *
 * Conventions (fixed here, derivations.md#tdoa-fdoa-forward-model):
 *  - range R_k = |p_emitter - p_k| from receiver k to the emitter, metres;
 *  - range difference = R1 - R2 and TDOA = (R1 - R2) / c, so a positive TDOA means the signal reaches receiver 2 first;
 *  - range rate dR_k/dt = (p_e - p_k) . (v_e - v_k) / R_k, positive when emitter and receiver separate;
 *  - FDOA = f_D1 - f_D2 with f_D,k = -(f0 / c) dR_k/dt (the sign of dopplerShiftHz), i.e. the Doppler shift measured at
 *    receiver 1 minus that at receiver 2, for a carrier f0 received without offset.
 * The estimator that inverts these quantities, its accuracy grading and confidence regions are not part of this model.
 */
import { SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { dopplerShiftHz } from '../core/fundamentals';
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

export type Vector3 = readonly [number, number, number];

export interface KinematicState {
  /** Position in a common inertial frame, m. */
  positionM: Vector3;
  /** Velocity in the same frame, m/s. */
  velocityMPerS: Vector3;
}

function check(name: string, v: Vector3): void {
  if (!Array.isArray(v) || v.length !== 3) throw new RftkDomainError(`${name} must have three components`);
  for (const c of v) requireFinite(name, c);
}

function separation(emitter: Vector3, receiver: Vector3): { d: Vector3; r: number } {
  const d: Vector3 = [emitter[0] - receiver[0], emitter[1] - receiver[1], emitter[2] - receiver[2]];
  const r = Math.hypot(d[0], d[1], d[2]);
  if (!(r > 0)) throw new RftkDomainError('emitter and receiver positions coincide: range and range rate are undefined');
  return { d, r };
}

/** Straight-line range from a receiver to the emitter, m. */
export function emitterRangeM(emitterPositionM: Vector3, receiverPositionM: Vector3): number {
  check('emitterPositionM', emitterPositionM);
  check('receiverPositionM', receiverPositionM);
  return separation(emitterPositionM, receiverPositionM).r;
}

/** Range difference R1 - R2, m (positive when the emitter is farther from receiver 1). */
export function rangeDifferenceM(emitterPositionM: Vector3, receiver1PositionM: Vector3, receiver2PositionM: Vector3): number {
  return emitterRangeM(emitterPositionM, receiver1PositionM) - emitterRangeM(emitterPositionM, receiver2PositionM);
}

/** Time difference of arrival t1 - t2 = (R1 - R2) / c, s. */
export function tdoaS(emitterPositionM: Vector3, receiver1PositionM: Vector3, receiver2PositionM: Vector3): number {
  return rangeDifferenceM(emitterPositionM, receiver1PositionM, receiver2PositionM) / SPEED_OF_LIGHT_M_PER_S;
}

/** Range rate dR/dt = (p_e - p_r) . (v_e - v_r) / R from the analytic derivative of the range, m/s (positive: separating). */
export function emitterRangeRateMPerS(emitter: KinematicState, receiver: KinematicState): number {
  check('emitter.positionM', emitter.positionM);
  check('emitter.velocityMPerS', emitter.velocityMPerS);
  check('receiver.positionM', receiver.positionM);
  check('receiver.velocityMPerS', receiver.velocityMPerS);
  const { d, r } = separation(emitter.positionM, receiver.positionM);
  const v: Vector3 = [
    emitter.velocityMPerS[0] - receiver.velocityMPerS[0],
    emitter.velocityMPerS[1] - receiver.velocityMPerS[1],
    emitter.velocityMPerS[2] - receiver.velocityMPerS[2],
  ];
  return (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / r;
}

/** Range-rate difference dR1/dt - dR2/dt, m/s. */
export function rangeRateDifferenceMPerS(emitter: KinematicState, receiver1: KinematicState, receiver2: KinematicState): number {
  return emitterRangeRateMPerS(emitter, receiver1) - emitterRangeRateMPerS(emitter, receiver2);
}

/** Frequency difference of arrival f_D1 - f_D2 for carrier f0 (non-relativistic Doppler, sign of dopplerShiftHz), Hz. */
export function fdoaHz(carrierHz: number, emitter: KinematicState, receiver1: KinematicState, receiver2: KinematicState): number {
  requirePositive('carrierHz', carrierHz, 'Hz');
  return (
    dopplerShiftHz({ carrierHz, rangeRateMPerS: emitterRangeRateMPerS(emitter, receiver1) }) -
    dopplerShiftHz({ carrierHz, rangeRateMPerS: emitterRangeRateMPerS(emitter, receiver2) })
  );
}
