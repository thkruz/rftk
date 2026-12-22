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

/*
 * Relayed (two-hop) TDOA and FDOA: the emitter's signal reaches one ground station through two relays (satellites), as in
 * adjacent-satellite interference geolocation. The path through relay k is emitter -> relay k -> station, of length
 * L_k = |p_e - p_k| + |p_k - p_s| (straight legs at the instant of reception, no light-time iteration, no atmosphere).
 * Conventions (derivations.md#relayed-tdoa-fdoa): TDOA = (L_primary - L_adjacent) / c, so a positive value means the
 * signal through the adjacent relay arrives first; FDOA = -(1 / c)[f_up (dU_primary/dt - dU_adjacent/dt)
 * + f_down (dD_primary/dt - dD_adjacent/dt)], the same sign as fdoaHz, with U_k = |p_e - p_k| the uplink leg and
 * D_k = |p_k - p_s| the downlink leg. A transponder translates the carrier, so the uplink leg Doppler scales with the
 * uplink frequency and the downlink leg Doppler with the downlink frequency. Both relays are assumed to translate by the
 * same known amount, so the translation offset itself cancels in the difference and is not an input.
 */

/** Two-hop path length emitter -> relay -> station, m. */
export function relayedPathLengthM(emitterPositionM: Vector3, relayPositionM: Vector3, stationPositionM: Vector3): number {
  return emitterRangeM(emitterPositionM, relayPositionM) + emitterRangeM(relayPositionM, stationPositionM);
}

/** Rate of change of the two-hop path length emitter -> relay -> station, m/s (positive: lengthening). */
export function relayedPathRateMPerS(emitter: KinematicState, relay: KinematicState, station: KinematicState): number {
  return emitterRangeRateMPerS(emitter, relay) + emitterRangeRateMPerS(relay, station);
}

export interface RelayedTdoaInput {
  emitterPositionM: Vector3;
  primarySatPositionM: Vector3;
  adjacentSatPositionM: Vector3;
  stationPositionM: Vector3;
}

/** Relayed TDOA (L_primary - L_adjacent) / c, s. */
export function relayedTdoaS(input: RelayedTdoaInput): number {
  const { emitterPositionM, primarySatPositionM, adjacentSatPositionM, stationPositionM } = input;
  return (
    (relayedPathLengthM(emitterPositionM, primarySatPositionM, stationPositionM) -
      relayedPathLengthM(emitterPositionM, adjacentSatPositionM, stationPositionM)) /
    SPEED_OF_LIGHT_M_PER_S
  );
}

export interface RelayedFdoaInput {
  /** Carrier frequency on the emitter-to-relay (uplink) leg, Hz. */
  uplinkCarrierHz: number;
  /** Carrier frequency on the relay-to-station (downlink) leg after translation, Hz. */
  downlinkCarrierHz: number;
  emitter: KinematicState;
  primarySat: KinematicState;
  adjacentSat: KinematicState;
  station: KinematicState;
}

/**
 * Relayed FDOA -(1/c)[f_up (dU_primary/dt - dU_adjacent/dt) + f_down (dD_primary/dt - dD_adjacent/dt)], Hz, from
 * analytic range rates (no finite-difference step). Equal uplink and downlink frequencies give -(f0/c)(dL_primary/dt - dL_adjacent/dt).
 */
export function relayedFdoaHz(input: RelayedFdoaInput): number {
  const { uplinkCarrierHz, downlinkCarrierHz, emitter, primarySat, adjacentSat, station } = input;
  requirePositive('uplinkCarrierHz', uplinkCarrierHz, 'Hz');
  requirePositive('downlinkCarrierHz', downlinkCarrierHz, 'Hz');
  const uplinkDifference = emitterRangeRateMPerS(emitter, primarySat) - emitterRangeRateMPerS(emitter, adjacentSat);
  const downlinkDifference = emitterRangeRateMPerS(primarySat, station) - emitterRangeRateMPerS(adjacentSat, station);
  return -(uplinkCarrierHz * uplinkDifference + downlinkCarrierHz * downlinkDifference) / SPEED_OF_LIGHT_M_PER_S;
}
