/**
 * RF fundamentals: decibel conversions, wavelength, free-space path loss, impedance mismatch, Doppler.
 * Conventions: power ratios use 10 log10, field (voltage/current) ratios 20 log10. Losses are positive dB.
 * log of zero power is -Infinity (valid); negative linear power throws.
 */
import { SPEED_OF_LIGHT_M_PER_S } from './constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from './validate';

/** Power ratio to dB: 10 log10(ratio). ratio 0 gives -Infinity. */
export function powerRatioToDb(ratio: number): number {
  requireNonNegative('ratio', ratio, '');
  return 10 * Math.log10(ratio);
}
/** dB to power ratio. */
export function dbToPowerRatio(db: number): number {
  if (Number.isNaN(db)) throw new RftkDomainError('db is NaN');
  return 10 ** (db / 10);
}
/** Field (voltage) ratio magnitude to dB: 20 log10(|ratio|). */
export function fieldRatioToDb(ratio: number): number {
  requireFinite('ratio', ratio);
  return 20 * Math.log10(Math.abs(ratio));
}
export function dbToFieldRatio(db: number): number {
  if (Number.isNaN(db)) throw new RftkDomainError('db is NaN');
  return 10 ** (db / 20);
}
export const wattsToDbw = (w: number): number => powerRatioToDb(w);
export const dbwToWatts = (dbw: number): number => dbToPowerRatio(dbw);
export const wattsToDbm = (w: number): number => powerRatioToDb(w) + 30;
export const dbmToWatts = (dbm: number): number => dbToPowerRatio(dbm - 30);
export const dbmToDbw = (dbm: number): number => dbm - 30;
export const dbwToDbm = (dbw: number): number => dbw + 30;

/** Wavelength in vacuum, m, for frequency in Hz. */
export function wavelengthM(frequencyHz: number): number {
  requirePositive('frequencyHz', frequencyHz, 'Hz');
  return SPEED_OF_LIGHT_M_PER_S / frequencyHz;
}

/**
 * Free-space path loss between isotropic antennas in vacuum, dB: 20 log10(4 pi d f / c).
 * ITU-R P.525-4 equation (3), Lbf = 20 log10(4 pi d / lambda), evaluated for every positive distance and frequency.
 * Far-field assumption: the equation describes the far field of the two antennas (d much larger than the wavelength
 * and than the Fraunhofer distance 2 D^2 / lambda of either aperture). Nothing is clamped or rejected inside that
 * limit: below d = lambda / (4 pi) the expression is negative (a loss below 0 dB), which is the equation's value
 * and not a physical gain. Callers working near the antennas must check the regime themselves. Throws for d <= 0 or
 * f <= 0.
 */
export function freeSpacePathLossDb(params: { distanceM: number; frequencyHz: number }): number {
  requirePositive('distanceM', params.distanceM, 'm');
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  return 20 * Math.log10((4 * Math.PI * params.distanceM * params.frequencyHz) / SPEED_OF_LIGHT_M_PER_S);
}

export interface MismatchResult {
  /** Voltage reflection coefficient magnitude |Gamma|. */
  reflectionCoefficient: number;
  /** Fraction of incident power reflected, |Gamma|^2. */
  reflectedPowerFraction: number;
  vswr: number;
  /** Return loss, dB (positive; +Infinity for a perfect match). */
  returnLossDb: number;
  /** Mismatch loss, dB: -10 log10(1 - |Gamma|^2) (positive; +Infinity for total reflection). */
  mismatchLossDb: number;
}

/** Mismatch quantities from a voltage reflection coefficient magnitude in [0, 1]. */
export function mismatchFromReflection(gammaMagnitude: number): MismatchResult {
  requireFinite('gammaMagnitude', gammaMagnitude);
  if (gammaMagnitude < 0 || gammaMagnitude > 1) throw new RftkDomainError(`|Gamma| = ${gammaMagnitude} must be in [0, 1]`);
  const g2 = gammaMagnitude * gammaMagnitude;
  return {
    reflectionCoefficient: gammaMagnitude,
    reflectedPowerFraction: g2,
    vswr: gammaMagnitude === 1 ? Number.POSITIVE_INFINITY : (1 + gammaMagnitude) / (1 - gammaMagnitude),
    returnLossDb: -20 * Math.log10(gammaMagnitude),
    mismatchLossDb: g2 === 0 ? 0 : -10 * Math.log10(1 - g2), // avoid -0 for a perfect match
  };
}

/** Real load on a real (lossless line) characteristic impedance, measured at the load: |Gamma| = |ZL - Z0| / (ZL + Z0). */
export function mismatchForResistiveLoad(params: { loadOhms: number; characteristicOhms: number }): MismatchResult {
  requirePositive('characteristicOhms', params.characteristicOhms, 'ohm');
  if (params.loadOhms === Number.POSITIVE_INFINITY) return mismatchFromReflection(1); // open circuit
  requireNonNegative('loadOhms', params.loadOhms, 'ohm');
  return mismatchFromReflection(Math.abs(params.loadOhms - params.characteristicOhms) / (params.loadOhms + params.characteristicOhms));
}

/** |Gamma| from VSWR >= 1. */
export function reflectionFromVswr(vswr: number): number {
  if (!(vswr >= 1)) throw new RftkDomainError(`VSWR ${vswr} must be >= 1`);
  return vswr === Number.POSITIVE_INFINITY ? 1 : (vswr - 1) / (vswr + 1);
}

/**
 * Non-relativistic one-way Doppler shift for a source/observer separating at `rangeRateMPerS`.
 * Sign convention: positive range rate = receding = negative shift. Returns the shift in Hz.
 * Relative error vs the exact relativistic form sqrt((1 - b)/(1 + b)) - 1 (b = v/c) is about v/(2c): 1.7e-5 at 10 km/s
 * (v/c = 3.3e-5); checked by the exact expression in Python, not by rftk.
 */
export function dopplerShiftHz(params: { carrierHz: number; rangeRateMPerS: number }): number {
  requirePositive('carrierHz', params.carrierHz, 'Hz');
  requireFinite('rangeRateMPerS', params.rangeRateMPerS);
  return (-params.rangeRateMPerS / SPEED_OF_LIGHT_M_PER_S) * params.carrierHz;
}
