/**
 * Level bookkeeping: gain-step snapping, full scale per step (nominal or calibrated), dBm <-> dBFS, receiver floor
 * and its antenna-referred equivalent. Pure functions of the profile.
 */
import { ownNoiseExcessDbfsHz, responseDbAt } from './noise.js';
import type { GainCalibration, ReceiverProfile } from './types.js';

const ln10over10 = Math.LN10 / 10;
export const dbToLin = (db: number): number => Math.exp(db * ln10over10);
export const linToDb = (lin: number): number => 10 * Math.log10(lin);

/** Index of the gain step nearest to `requestedDb` (ties go to the lower step). */
export function gainStepIndex(profile: ReceiverProfile, requestedDb: number): number {
  if (!Number.isFinite(requestedDb)) throw new RangeError('gain must be a finite number of dB');
  const steps = profile.gainStepsDb;
  let best = 0;
  let bestErr = Number.POSITIVE_INFINITY;
  for (let i = 0; i < steps.length; i++) {
    const err = Math.abs((steps[i] as number) - requestedDb);
    if (err < bestErr) {
      best = i;
      bestErr = err;
    }
  }
  return best;
}

/** The gain step (dB) a requested gain snaps to. */
export function snapGainDb(profile: ReceiverProfile, requestedDb: number): number {
  return profile.gainStepsDb[gainStepIndex(profile, requestedDb)] as number;
}

/** Gain of step `i` relative to the lowest step, dB: the measured value when the profile has one, else the label. */
export function stepGainDb(profile: ReceiverProfile, stepIndex: number): number {
  return profile.measuredGainDb?.[stepIndex] ?? (profile.gainStepsDb[stepIndex] as number);
}

export interface FullScale {
  /** dBm at the antenna port that lands at 0 dBFS (complex tone, |y| = 1). */
  dbm: number;
  /**
   * 'nominal': profile anchor minus nominal step; 'calibrated': from calibration points (see its `kind`), including
   * steps with no point of their own, which are held relative to the nearest calibrated step (see `heldFromGainDb`).
   */
  source: 'nominal' | 'calibrated';
  /**
   * What the absolute level rests on: 'assumed' for the profile's anchor (nominal values and relative calibrations,
   * which only fix differences between steps), 'calibrated' for an absolute calibration.
   */
  anchor: 'assumed' | 'calibrated';
  /** Set when the step has no calibration point: the calibrated step it is held to, plus the nominal step difference. */
  heldFromGainDb?: number;
  /** True when the profile's frequency response was held at its end value because the tuned frequency is outside the measured range. */
  responseExtrapolated?: boolean;
}

/**
 * Full scale at a gain step and tuned frequency. A step with no calibration point takes the nearest calibrated step
 * (ties go to the lower step) plus the nominal difference between the two steps, so the curve stays monotonic and a
 * calibration never shifts uncalibrated steps against calibrated ones.
 */
export function fullScaleDbm(profile: ReceiverProfile, gainDb: number, centreHz: number, calibration?: GainCalibration): FullScale {
  const gi = gainStepIndex(profile, gainDb);
  const g = profile.gainStepsDb[gi] as number;
  const resp = profile.frequencyResponse ? responseDbAt(profile.frequencyResponse, centreHz / 1e6) : { db: 0, extrapolated: false };
  const respFlag = profile.frequencyResponse ? { responseExtrapolated: resp.extrapolated } : {};
  const nominal = (label: number) => profile.nominalFullScaleDbmAtZeroGain - stepGainDb(profile, gainStepIndex(profile, label)) - resp.db;
  if (calibration) {
    const calibrated = [...new Set(calibration.points.map((p) => snapGainDb(profile, p.gainDb)))].sort((x, y) => x - y);
    const anchor = calibration.kind === 'absolute' ? 'calibrated' : 'assumed';
    if (calibrated.length > 0) {
      let ref = calibrated[0] as number;
      for (const c of calibrated) if (Math.abs(c - g) < Math.abs(ref - g)) ref = c;
      const pts = calibration.points.filter((p) => snapGainDb(profile, p.gainDb) === ref).sort((x, y) => x.centreHz - y.centreHz);
      const dbm = interpolateHold(pts, centreHz);
      if (ref === g) return { dbm, source: 'calibrated', anchor, ...respFlag };
      return { dbm: dbm + (nominal(g) - nominal(ref)), source: 'calibrated', anchor, heldFromGainDb: ref, ...respFlag };
    }
  }
  // A profile whose own anchor, gain steps and response are measured reports them as calibrated (one unit, see its notes).
  const measured = profile.sources.fullScale === 'calibrated';
  return {
    dbm: nominal(g),
    source: measured ? 'calibrated' : 'nominal',
    anchor: measured && profile.sources.fullScaleAnchor === 'calibrated' ? 'calibrated' : 'assumed',
    ...respFlag,
  };
}

function interpolateHold(pts: ReadonlyArray<{ centreHz: number; fullScaleDbm: number }>, f: number): number {
  const first = pts[0] as { centreHz: number; fullScaleDbm: number };
  const last = pts[pts.length - 1] as { centreHz: number; fullScaleDbm: number };
  if (f <= first.centreHz) return first.fullScaleDbm;
  if (f >= last.centreHz) return last.fullScaleDbm;
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i] as { centreHz: number; fullScaleDbm: number };
    if (f <= b.centreHz) {
      const a = pts[i - 1] as { centreHz: number; fullScaleDbm: number };
      const t = (f - a.centreHz) / (b.centreHz - a.centreHz);
      return a.fullScaleDbm + t * (b.fullScaleDbm - a.fullScaleDbm);
    }
  }
  return last.fullScaleDbm;
}

/** dBFS at which a signal of `dbm` at the antenna port lands (before clipping), and whether that is nominal. */
export function dbmToDbfs(
  profile: ReceiverProfile,
  dbm: number,
  gainDb: number,
  centreHz: number,
  calibration?: GainCalibration,
): { dbfs: number; source: FullScale['source'] } {
  const fs = fullScaleDbm(profile, gainDb, centreHz, calibration);
  return { dbfs: dbm - fs.dbm, source: fs.source };
}

/** Antenna-port dBm that lands at `dbfs`. */
export function dbfsToDbm(
  profile: ReceiverProfile,
  dbfs: number,
  gainDb: number,
  centreHz: number,
  calibration?: GainCalibration,
): { dbm: number; source: FullScale['source'] } {
  const fs = fullScaleDbm(profile, gainDb, centreHz, calibration);
  return { dbm: dbfs + fs.dbm, source: fs.source };
}

/** Steps whose floor is within this many dB of the flat floor are below resolution and are extrapolated. */
export const FLOOR_RESOLUTION_DB = 1.0;

/**
 * Gain-dependent part of the output floor at a step, dBFS/Hz, at the passband reference: the measured floor minus the
 * flat floor, in power, raised by `-profile.floorWindowResponseDb` because the table was measured in a window where the
 * passband sits below its reference (without that, the model's floor in the measured window is that much low).
 * Steps where the measured floor is less than `FLOOR_RESOLUTION_DB` above the flat floor carry no resolvable excess;
 * for those the excess is extrapolated from the lowest resolvable step with the nominal step difference (ASSUMED).
 */
export function frontEndFloorDbfsHz(profile: ReceiverProfile, stepIndex: number, centreHz = 435e6): number {
  if (profile.ownNoise) return ownNoiseExcessDbfsHz(profile.ownNoise, centreHz / 1e6, stepGainDb(profile, stepIndex)).dbfsHz;
  const floors = profile.receiverFloorDbfsHz;
  const steps = profile.gainStepsDb;
  const flat = profile.adcFloorDbfsHz;
  const excess = (i: number) => linToDb(dbToLin(floors[i] as number) - dbToLin(flat)) - profile.floorWindowResponseDb;
  if ((floors[stepIndex] as number) - flat >= FLOOR_RESOLUTION_DB) return excess(stepIndex);
  let r = stepIndex;
  while (r < floors.length && (floors[r] as number) - flat < FLOOR_RESOLUTION_DB) r++;
  if (r >= floors.length) throw new RangeError('profile floor never rises above the flat floor');
  return excess(r) - ((steps[r] as number) - (steps[stepIndex] as number));
}

/** Total receiver output floor at a step, dBFS/Hz, at the passband reference (gain-dependent part plus flat part). */
export function receiverFloorDbfsHz(profile: ReceiverProfile, gainDb: number, centreHz = 435e6): number {
  const i = gainStepIndex(profile, gainDb);
  return linToDb(dbToLin(frontEndFloorDbfsHz(profile, i, centreHz)) + dbToLin(profile.adcFloorDbfsHz));
}

/**
 * Antenna-referred noise density that the model adds at a step, dBm/Hz (gain-dependent part only). Follows the
 * full scale in use, so the output floor in dBFS/Hz stays the measured one whatever the calibration.
 */
export function inputReferredNoiseDbmHz(
  profile: ReceiverProfile,
  gainDb: number,
  centreHz: number,
  calibration?: GainCalibration,
): { dbmHz: number; source: FullScale['source'] } {
  const i = gainStepIndex(profile, gainDb);
  const fs = fullScaleDbm(profile, gainDb, centreHz, calibration);
  return { dbmHz: frontEndFloorDbfsHz(profile, i, centreHz) + fs.dbm, source: fs.source };
}
